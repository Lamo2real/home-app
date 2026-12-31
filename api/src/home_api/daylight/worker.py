"""The daylight worker: `home_api.daylight.worker.handler`, run every minute by EventBridge (docs/DAYLIGHT.md). Each
run first ticks the automations (home_api/automations/worker.py, docs/HUE.md "Automations on the server"), then, for
a home whose last daylight run is 5 minutes old, daylight.

With Automatic on (CONTRACT v1.33) every run that is due reads the lamps and sets the ones that are on by the sun,
the weather, the clock and their room's windows (`curve.py`, `rooms.py`, `follow.py`); the rest is the evening ramp.

Each evening-ramp run: read the settings and the evening's memory, work out how dark it is outside, and, only when a
lamp is due a step, read the lamps (one Hue call at most) and send the steps. Between evenings it calls neither Hue nor
Open-Meteo. Hue is reached through a `LampsPort` (home_api/daylight/hue_port.py) so the tests never touch it.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field, replace
from functools import partial
from statistics import median
from typing import Any, Protocol

from aws_lambda_powertools.utilities.typing import LambdaContext
from pydantic import ValidationError

from home_api.clock import utc_day
from home_api.daylight import curve, cycle, follow, model, rooms
from home_api.daylight.plan import Command, Lamp, decide, selected, step_due
from home_api.daylight.store import AutoState, State
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME
from home_api.log import logger
from home_api.models import DaylightSettings, Site
from home_api.services import Services, get_services

HOME_SECONDS = 40.0  # do not start another home with less left (one home sends for at most 25 s)
DAILY_HUE_CALLS = 400  # the worker's own ceiling per UTC day (Hue allows the whole app 50 000)
ARM_SECONDS = 240.0  # it must be dark enough on two runs at least this far apart before the evening starts
EVERY_SECONDS = 270.0  # the Lambda runs every minute; daylight keeps its 5 minutes (a little under, for drift)
AUTO_DAILY_CALLS = 1500  # Automatic's ceiling per home and UTC day
AUTO_COARSE_CALLS = 1000  # from here on only bigger changes are sent
FULL_READ_SECONDS = 3600.0
WEATHER_SECONDS = 1800.0  # the weather of the last look is good enough for a press of a switch
PRESS_SECONDS = 600.0  # a press is retried this long; a lamp that keeps refusing does not keep it open


class HueBusy(Exception):
    """Hue is backing off (429): do nothing this run."""


class HueDown(Exception):
    """Hue could not be reached or answered an error."""


class NotLinked(Exception):
    """Hue is not linked."""


class LampsPort(Protocol):
    calls: int

    def backing_off(self) -> bool: ...

    def read(self, newer_than: float, with_rooms: bool, full: bool = False) -> list[Lamp]:
        """The lamps now, from a reading newer than `newer_than` (epoch seconds). `full`: whether each has power must
        be that new too. Raises HueBusy, HueDown, NotLinked."""
        ...

    def send(self, commands: list[Command]) -> list[bool]:
        """Send in order; one ok flag per command. Raises NotLinked."""
        ...


SkyReader = Callable[[float, float], Mapping[str, Any] | None]


@dataclass
class Outcome:
    """What a run did, for the log line (no coordinates, no names)."""

    phase: str
    level: float = 0.0
    sent: int = 0
    failed: int = 0
    calls: int = 0
    extra: dict[str, Any] = field(default_factory=dict)


def site_of(svc: Services) -> Site | None:
    return site_in(svc.store.get_layout())


def site_in(layout: Mapping[str, Any] | None) -> Site | None:
    raw = layout.get("site") if layout else None
    if raw is None:
        return None
    try:
        return Site.model_validate(raw)
    except ValidationError:
        return None


def sky_reader(svc: Services) -> SkyReader:
    def read(lat: float, lon: float) -> Mapping[str, Any] | None:
        try:
            return svc.sky.current(lat, lon)
        except ApiError:
            return None  # no weather: the clear sky

    return read


def run_once(svc: Services, port_factory: Callable[[], LampsPort], sky: SkyReader | None = None) -> Outcome:
    store = svc.daylight
    settings = store.get_settings()
    if not settings.active:
        return Outcome("off")
    site = site_of(svc)
    if site is None:
        return Outcome("no_site")
    if svc.tokens.load() is None:
        return Outcome("no_hue")  # not linked: no lease, no weather, no Hue (docs/DAYLIGHT.md)
    if not store.take_lease():
        return Outcome("busy")
    state = store.get_state()
    if settings.auto:
        try:
            return _auto(svc, settings, state, site, port_factory, sky or sky_reader(svc))
        finally:
            state.last_run_at = svc.clock.now()
            store.save_state(state)  # gives the lease back
    key = model.evening_key(svc.clock.now(), site.lon)
    if state.evening != key:
        state = state.new_evening(key)
    try:
        used = _used_today(svc, settings, site)
        reader = sky or sky_reader(svc)
        out = _step(
            svc, state, settings.brightness, settings.room_ids, settings.light_ids, site, port_factory, reader, used
        )
    finally:
        state.last_run_at = svc.clock.now()
        store.save_state(state)
    return out


def _used_today(svc: Services, settings: DaylightSettings, site: Site) -> set[str]:
    """Lamps that were on today while Automatic was on. The evening ramp leaves them: one the owner has switched off
    must not come back because the Automatic key was turned off."""
    _, day = curve.local_time(svc.clock.now(), settings.time_zone, site.lon)
    return {k for k, m in svc.daylight.get_auto().lamps.items() if day in (m.on_day, m.dusked)}


def _step(
    svc: Services,
    state: State,
    top: int,
    room_ids: list[str] | None,
    light_ids: list[str] | None,
    site: Site,
    port_factory: Callable[[], LampsPort],
    sky: SkyReader,
    used: set[str],
) -> Outcome:
    now = svc.clock.now()
    lat, lon = site.lat, site.lon
    today = utc_day(now)
    if state.calls_day != today:
        state.calls_day, state.calls = today, 0

    elevation = model.sun_elevation(now, lat, lon)
    started = state.level > 0
    if not started:
        darkest = model.outdoor_lux_log(elevation, math.log10(model.MIN_FACTOR))
        if not model.is_evening(now, lon) or model.level_for(darkest) <= 0:
            state.armed_at = None
            return Outcome("waiting")  # not even the darkest sky would start it: no weather, no Hue
    elif state.acted_level is not None and state.acted_level >= 1.0:
        return Outcome("done", state.level)

    weather = model.weather_factor(sky(lat, lon), now, elevation)
    state.factor_log = model.smooth_factor(state.factor_log, state.factor_at, weather.factor, now)
    state.factor_at = now
    state.weather_live = weather.live
    raw = model.raw_level(now, lat, lon, state.factor_log)

    if not started:
        if raw <= 0:
            state.armed_at = None
            return Outcome("waiting")
        if elevation < model.START_MIN_ELEVATION:
            return Outcome("waiting", extra={"reason": "too_late"})  # never start in the middle of the night
        if state.armed_at is None or now - state.armed_at > 3 * ARM_SECONDS:
            state.armed_at = now
            return Outcome("waiting", extra={"reason": "arming"})
        if now - state.armed_at < ARM_SECONDS:
            return Outcome("waiting", extra={"reason": "arming"})

    state.level = max(state.level, raw)
    level = state.level
    if not step_due(level, state.acted_level, top):
        return Outcome("following", level)

    port = port_factory()
    if port.backing_off():
        return Outcome("following", level, extra={"reason": "hue_busy"})
    if state.calls + 1 > DAILY_HUE_CALLS:
        logger.warning("daylight call cap reached", extra={"calls": state.calls})
        return Outcome("following", level, extra={"reason": "cap"})
    before = port.calls
    try:
        lamps = port.read(state.last_command_at or 0.0, with_rooms=not state.rooms_read)
        state.rooms_read = True
        plan = decide([x for x in lamps if x.id not in used], state.lamps, level, float(top), room_ids, light_ids)
        commands = plan.commands[: max(0, DAILY_HUE_CALLS - state.calls - (port.calls - before))]
        oks = port.send(commands) if commands else []
    except HueBusy:
        return Outcome("following", level, calls=state.calls, extra={"reason": "hue_busy"})
    except HueDown as exc:
        logger.warning("daylight hue failed", extra={"errorType": type(exc).__name__, "reason": str(exc)})
        return Outcome("following", level, calls=state.calls, extra={"reason": "hue_down"})
    except NotLinked:
        return Outcome("no_hue", level)
    finally:
        state.calls += port.calls - before

    memory = dict(plan.memory)
    failed = 0
    for cmd, ok in zip(commands, oks, strict=True):
        if not ok:
            failed += 1
            previous = state.lamps.get(cmd.light_id)
            if previous is None:
                memory.pop(cmd.light_id, None)  # still free: try again next run
            else:
                memory[cmd.light_id] = previous
    for cmd in plan.commands[len(commands) :]:  # cut by the call cap
        failed += 1
        previous = state.lamps.get(cmd.light_id)
        if previous is None:
            memory.pop(cmd.light_id, None)
        else:
            memory[cmd.light_id] = previous
    state.lamps = memory
    if commands:
        state.last_command_at = now
    if failed == 0:
        state.acted_level = level
    in_scope = sum(1 for lamp in lamps if selected(lamp, room_ids, light_ids))
    return Outcome(
        "following" if level < 1 else "done",
        level,
        sent=len(commands) - failed,
        failed=failed,
        calls=state.calls,
        extra={"lamps": in_scope, "handsOff": len(plan.hands_off)},
    )


# ---- Automatic (CONTRACT v1.33) -----------------------------------------------------------------------
def look_at(
    memory: AutoState, sky: Mapping[str, Any] | None, now: float, site: Site, time_zone: str | None
) -> curve.Look:
    """The world now, with the weather smoothed against what was remembered. Updates the memory's weather."""
    elevation = model.sun_elevation(now, site.lat, site.lon)
    weather = model.weather_factor(sky, now, elevation)
    factor_log = model.smooth_factor(memory.factor_log, memory.weather_at, weather.factor, now)
    share = curve.smooth_share(memory.share, memory.weather_at, curve.sun_share(sky, now, elevation), now)
    memory.factor_log, memory.share, memory.weather_at = factor_log, share, now
    hour, _ = curve.local_time(now, time_zone, site.lon)
    return curve.Look(
        elevation,
        model.sun_azimuth(now, site.lat, site.lon),
        model.outdoor_lux_log(elevation, factor_log),
        share,
        hour,
    )


def world_now(memory: AutoState, sky: SkyReader, now: float, site: Site, time_zone: str | None) -> curve.Look:
    """The world for a press of a switch: with the weather of the worker's last look, so nobody waits for a new one."""
    if memory.factor_log is None or memory.weather_at is None or not 0 <= now - memory.weather_at < WEATHER_SECONDS:
        return look_at(memory, sky(site.lat, site.lon), now, site, time_zone)
    elevation = model.sun_elevation(now, site.lat, site.lon)
    return curve.Look(
        elevation,
        model.sun_azimuth(now, site.lat, site.lon),
        model.outdoor_lux_log(elevation, memory.factor_log),
        memory.share or 0.0,
        curve.local_time(now, time_zone, site.lon)[0],
    )


def lamp_look(settings: DaylightSettings, look: curve.Look, home: rooms.Home, now: float, site: Site) -> follow.Look:
    """What each lamp should be now: by the owner's day, or by the built-in curve."""
    day = curve.local_time(now, settings.time_zone, site.lon)[1]
    after_noon = look.hour >= 12 or look.hour < curve.NIGHT_ENDS
    mine = settings.cycle
    if mine is None:
        top = float(settings.brightness)
        return follow.Look(
            lambda lamp: curve.target(look, home.room_for(lamp.id, lamp.room_id), top), top, look.level, day, after_noon
        )
    noon = cycle.noon_hour(look.hour, now, site.lon)

    def aim(lamp: Lamp) -> tuple[float, int, bool]:
        return cycle.target(mine, look, home.room_for(lamp.id, lamp.room_id), lamp.id, noon)

    return follow.Look(lambda lamp: aim(lamp)[:2], None, look.level, day, after_noon, settled=lambda lamp: aim(lamp)[2])


def typical(settings: DaylightSettings, look: curve.Look, now: float, site: Site) -> tuple[float, int]:
    """What a lamp in an ordinary room gets."""
    if settings.cycle is None:
        return curve.target(look, rooms.TYPICAL, float(settings.brightness))
    noon = cycle.noon_hour(look.hour, now, site.lon)
    return cycle.target(settings.cycle, look, rooms.TYPICAL, "", noon)[:2]


def _open(mark: float | None, taken: float | None, now: float) -> bool:
    """A press or a change that has not reached every lamp yet, and is not too old to go on with."""
    return mark is not None and mark != taken and now - mark < PRESS_SECONDS


def off_due(
    settings: DaylightSettings, pressed: float | None, saved: float | None, now: float, site: Site
) -> int | None:
    if not settings.auto or settings.cycle is None or settings.cycle.off_at is None:
        return None
    since = max(pressed or 0.0, saved or 0.0)
    return cycle.off_due(settings.cycle.off_at, now, settings.time_zone, site.lon, since)


def _dusk(memory: AutoState, look: curve.Look, now: float, lon: float, day: int) -> bool:
    """May lamps that are off come on now? Dark enough on two looks, the sun going down, and not at night."""
    fits = (
        look.level > 0
        and model.is_evening(now, lon)
        and look.elevation >= model.START_MIN_ELEVATION
        and 12 <= look.hour < 23
    )
    if not fits:
        memory.armed_at = None
        return False
    if memory.dusk_day == day:
        return True
    if memory.armed_at is None or now - memory.armed_at > 3 * ARM_SECONDS:
        memory.armed_at = now
    elif now - memory.armed_at >= ARM_SECONDS:
        memory.dusk_day = day
        return True
    return False


def _show(memory: AutoState, targets: list[tuple[float | None, int | None]], now: float) -> None:
    brightness = [b for b, _ in targets if b is not None]
    mirek = [m for _, m in targets if m is not None]
    if brightness:
        memory.shown_brightness = round(median(brightness))
    if mirek:
        memory.shown_mirek = round(median(mirek))
    memory.shown_at = now


def _remember_ramp(memory: AutoState, evening: State, now: float, time_zone: str | None, lon: float) -> None:
    """The lamps tonight's evening ramp already had are not turned on again: one switched off stays off."""
    hour, day = curve.local_time(now, time_zone, lon)
    tonight = model.is_evening(now, lon) or hour < curve.NIGHT_ENDS
    if not tonight or evening.evening != model.evening_key(now, lon):
        return
    for light_id in evening.lamps:
        memory.lamps[light_id] = replace(memory.lamps.get(light_id, follow.LampState()), dusked=day)


def _auto(
    svc: Services,
    settings: DaylightSettings,
    evening: State,
    site: Site,
    port_factory: Callable[[], LampsPort],
    sky: SkyReader,
) -> Outcome:
    memory = svc.daylight.get_auto()
    _remember_ramp(memory, evening, svc.clock.now(), settings.time_zone, site.lon)
    try:
        return _auto_look(svc, memory, settings, site, port_factory, sky)
    finally:
        svc.daylight.save_auto(memory)


def _auto_look(
    svc: Services,
    memory: AutoState,
    settings: DaylightSettings,
    site: Site,
    port_factory: Callable[[], LampsPort],
    sky: SkyReader,
) -> Outcome:
    now = svc.clock.now()
    today = utc_day(now)
    if memory.calls_day != today:
        memory.calls_day, memory.calls = today, 0
    day = curve.local_time(now, settings.time_zone, site.lon)[1]
    if memory.day != day:
        memory.day = day
        memory.lamps = {k: m.new_day() for k, m in memory.lamps.items()}
    press, off_saved, cycle_saved = svc.daylight.get_marks()
    off = off_due(settings, press, off_saved, now, site)
    # My day was just changed: the lamps that follow go straight there, until it has reached them all.
    jump = _open(cycle_saved, memory.taken_cycle, now)
    if press is not None and (press == memory.taken_press or now - press >= PRESS_SECONDS):
        memory.taken_press, press = press, None

    look = look_at(memory, sky(site.lat, site.lon), now, site, settings.time_zone)
    home = rooms.read(svc.store.get_layout(), site.north_deg)
    level = look.level
    dusk = settings.enabled and _dusk(memory, look, now, site.lon, day)

    port = port_factory()
    if port.backing_off():
        return Outcome("auto", level, calls=memory.calls, extra={"reason": "hue_busy"})
    if memory.calls + 1 > AUTO_DAILY_CALLS:
        logger.warning("daylight call cap reached", extra={"calls": memory.calls})
        return Outcome("auto", level, calls=memory.calls, extra={"reason": "cap"})
    before = port.calls
    with_rooms = memory.last_full_read is None or now - memory.last_full_read >= FULL_READ_SECONDS
    try:
        lamps = port.read(memory.last_command_at or 0.0, with_rooms=with_rooms, full=True)
        if with_rooms:
            memory.last_full_read = now
        plan = follow.decide(
            lamps,
            memory.lamps,
            replace(
                lamp_look(settings, look, home, now, site),
                dusk=dusk,
                press=press,
                coarse=memory.calls > AUTO_COARSE_CALLS,
                jump=jump,
                off=off if off != memory.off_done else None,
            ),
            settings.room_ids,
            settings.light_ids,
        )
        commands = plan.commands[: max(0, AUTO_DAILY_CALLS - memory.calls - (port.calls - before))]
        oks = port.send(commands) if commands else []
    except HueBusy:
        return Outcome("auto", level, calls=memory.calls, extra={"reason": "hue_busy"})
    except HueDown as exc:
        logger.warning("daylight hue failed", extra={"errorType": type(exc).__name__, "reason": str(exc)})
        return Outcome("auto", level, calls=memory.calls, extra={"reason": "hue_down"})
    except NotLinked:
        return Outcome("no_hue", level)
    finally:
        memory.calls += port.calls - before

    new = dict(plan.memory)
    # What was refused, or cut by the cap, is remembered as before and tried at the next look.
    lost = [c.light_id for c, ok in zip(commands, oks, strict=True) if not ok]
    lost += [c.light_id for c in plan.commands[len(commands) :]]
    for light_id in lost:
        previous = memory.lamps.get(light_id)
        if previous is None:
            new.pop(light_id, None)
        else:
            new[light_id] = previous
    memory.lamps = new
    if commands:
        memory.last_command_at = now
    if press is not None and not lost:
        memory.taken_press = press
    if jump and not lost:
        memory.taken_cycle = cycle_saved
    if off is not None and not lost:
        memory.off_done = off
    _show(memory, plan.targets or [typical(settings, look, now, site)], now)
    return Outcome(
        "auto",
        level,
        sent=len(plan.commands) - len(lost),
        failed=len(lost),
        calls=memory.calls,
        extra={
            "lamps": sum(1 for lamp in lamps if selected(lamp, settings.room_ids, settings.light_ids)),
            "handsOff": len(memory.held()),
        },
    )


def daylight_due(svc: Services) -> bool:
    last = svc.daylight.get_state().last_run_at
    now = svc.clock.now()
    if last is None or now - last >= EVERY_SECONDS:
        return True
    # A press that has not reached every lamp yet (Hue busy, another run had the lease) is finished within a minute.
    settings = svc.daylight.get_settings()
    if not settings.auto:
        return False
    pressed, saved, cycle_saved = svc.daylight.get_marks()
    memory = svc.daylight.get_auto()
    if _open(pressed, memory.taken_press, now) or _open(cycle_saved, memory.taken_cycle, now):
        return True
    # So is the off time.
    if settings.cycle is None or settings.cycle.off_at is None:
        return False
    site = site_of(svc)
    off = off_due(settings, pressed, saved, now, site) if site is not None else None
    return off is not None and memory.off_done != off


# Never log the event; it carries nothing but EventBridge's envelope anyway.
@logger.inject_lambda_context(log_event=False, clear_state=True)
def handler(event: dict[str, Any], context: LambdaContext) -> dict[str, Any]:
    from home_api.automations import worker as automations
    from home_api.automations.hue_port import HueAutomationPort
    from home_api.daylight.hue_port import HueLampsPort

    shared = get_services()
    automations.tick(shared, context, HueAutomationPort)
    homes = shared.for_home(DEFAULT_HOME).daylight.homes()
    phases: dict[str, str] = {}
    for home in homes:
        if context.get_remaining_time_in_millis() < HOME_SECONDS * 1000:
            logger.warning("daylight ran out of time", extra={"homes": len(homes), "done": len(phases)})
            break
        svc = shared.for_home(home)
        try:  # one home's trouble never stops the others
            if not daylight_due(svc):
                phases[home] = "resting"
                continue
            out = run_once(svc, partial(HueLampsPort, svc))
        except Exception as exc:
            logger.exception("daylight home failed", extra={"errorType": type(exc).__name__, "home": home})
            phases[home] = "failed"
            continue
        phases[home] = out.phase
        logger.info(
            "daylight run",
            extra={
                "home": home,
                "phase": out.phase,
                "level": round(out.level, 3),
                "sent": out.sent,
                "failed": out.failed,
                "callsToday": out.calls,
                **out.extra,
            },
        )
    return {"ok": True, "phase": phases.get(DEFAULT_HOME, "failed")}
