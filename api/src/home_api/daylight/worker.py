"""The daylight worker: `home_api.daylight.worker.handler`, run every minute by EventBridge (docs/DAYLIGHT.md). Each
run first ticks the automations (home_api/automations/worker.py, docs/HUE.md "Automations on the server"), then, for
a home whose last daylight run is 5 minutes old, daylight.

Each run: read the settings and the evening's memory, work out how dark it is outside, and, only when a lamp is
due a step, read the lamps (one Hue call at most) and send the steps. Between evenings it calls neither Hue nor
Open-Meteo. Hue is reached through a `LampsPort` (home_api/daylight/hue_port.py) so the tests never touch it.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from functools import partial
from typing import Any, Protocol

from aws_lambda_powertools.utilities.typing import LambdaContext
from pydantic import ValidationError

from home_api.clock import utc_day
from home_api.daylight import model
from home_api.daylight.plan import Command, Lamp, decide, selected, step_due
from home_api.daylight.store import State
from home_api.errors import ApiError
from home_api.homes import DEFAULT_HOME
from home_api.log import logger
from home_api.models import Site
from home_api.services import Services, get_services

HOME_SECONDS = 40.0  # do not start another home with less left (one home sends for at most 25 s)
DAILY_HUE_CALLS = 400  # the worker's own ceiling per UTC day (Hue allows the whole app 50 000)
ARM_SECONDS = 240.0  # it must be dark enough on two runs at least this far apart before the evening starts
EVERY_SECONDS = 270.0  # the Lambda runs every minute; daylight keeps its 5 minutes (a little under, for drift)


class HueBusy(Exception):
    """Hue is backing off (429): do nothing this run."""


class HueDown(Exception):
    """Hue could not be reached or answered an error."""


class NotLinked(Exception):
    """Hue is not linked."""


class LampsPort(Protocol):
    calls: int

    def backing_off(self) -> bool: ...

    def read(self, newer_than: float, with_rooms: bool) -> list[Lamp]:
        """The lamps now, from a reading newer than `newer_than` (epoch seconds). Raises HueBusy, HueDown, NotLinked."""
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
    layout = svc.store.get_layout()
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
    if not settings.enabled:
        return Outcome("off")
    site = site_of(svc)
    if site is None:
        return Outcome("no_site")
    if svc.tokens.load() is None:
        return Outcome("no_hue")  # not linked: no lease, no weather, no Hue (docs/DAYLIGHT.md)
    if not store.take_lease():
        return Outcome("busy")
    state = store.get_state()
    key = model.evening_key(svc.clock.now(), site.lon)
    if state.evening != key:
        state = state.new_evening(key)
    try:
        out = _step(svc, state, settings.brightness, settings.room_ids, site, port_factory, sky or sky_reader(svc))
    finally:
        state.last_run_at = svc.clock.now()
        store.save_state(state)
    return out


def _step(
    svc: Services,
    state: State,
    top: int,
    room_ids: list[str] | None,
    site: Site,
    port_factory: Callable[[], LampsPort],
    sky: SkyReader,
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
        plan = decide(lamps, state.lamps, level, float(top), room_ids)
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
    in_scope = sum(1 for lamp in lamps if selected(lamp, room_ids))
    return Outcome(
        "following" if level < 1 else "done",
        level,
        sent=len(commands) - failed,
        failed=failed,
        calls=state.calls,
        extra={"lamps": in_scope, "handsOff": len(plan.hands_off)},
    )


def daylight_due(svc: Services) -> bool:
    last = svc.daylight.get_state().last_run_at
    return last is None or svc.clock.now() - last >= EVERY_SECONDS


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
