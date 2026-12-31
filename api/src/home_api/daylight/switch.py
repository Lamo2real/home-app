"""A press of a switch in the app while Automatic is on (docs/DAYLIGHT.md "Off means off", CONTRACT v1.35).

`plan` is pure: the commands as asked, the lamps and Automatic's memory in; the commands to send and what is remembered
of each out. A plain switch on (`follow`) becomes the light for now; a switch off is remembered as the owner's. `press`
is the glue: it holds the lease, so the worker never acts on half of it. Speed comes first: a switch off is sent before
anything is written down, and a switch on waits for no weather and no reading of the lamps.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field, replace

from botocore.exceptions import BotoCoreError, ClientError

from home_api.clock import iso
from home_api.daylight import curve, follow, rooms, worker
from home_api.daylight.follow import LampState, Reading
from home_api.daylight.plan import Lamp, Sent, selected
from home_api.daylight.store import AutoState
from home_api.hue.normalise import CORE_TYPES, normalise
from home_api.log import logger
from home_api.models import XY, CommandResult, DaylightSettings, LightCommand, Target
from home_api.services import Services

LEASE_TRIES = 4
LEASE_WAIT = 0.2  # seconds

Send = Callable[[list[LightCommand]], list[CommandResult]]


@dataclass
class Part:
    """One command to send for `source` (the place of the one asked for) and what to remember once it is taken."""

    source: int
    command: LightCommand
    memory: dict[str, LampState] = field(default_factory=dict)
    lights: dict[str, Sent] = field(default_factory=dict)


def concerns(commands: Sequence[LightCommand]) -> bool:
    return any(c.on is False or (c.on and c.follow) for c in commands)


def _plain(cmd: LightCommand) -> bool:
    return bool(cmd.on and cmd.follow) and not (cmd.xy or cmd.gradient or cmd.effect or cmd.timed_effect)


def _lit(mem: LampState, want: Sent, look: follow.Look) -> LampState:
    """Switched on by the owner, in the light for now: it follows from here."""
    return LampState(
        on=True,
        last=want,
        on_day=look.day if look.after_noon else mem.on_day,
        dusked=mem.dusked,
        press=mem.press,
        # Switched on after the off time, before the worker came round: it stays on.
        off_day=mem.off_day if look.off is None else look.off,
    )


def plan(
    commands: Sequence[LightCommand],
    lamps: Mapping[str, Lamp],
    groups: Mapping[str, Sequence[str]],
    memory: Mapping[str, LampState],
    look: follow.Look,
    settings: DaylightSettings,
) -> list[Part]:
    out: list[Part] = []
    now = dict(memory)  # as it will be after the commands before this one
    for i, cmd in enumerate(commands):
        ids = [cmd.target.id] if cmd.target.type == "light" else groups.get(cmd.target.id, ())
        ours = [x for k in ids if (x := lamps.get(k)) and selected(x, settings.room_ids, settings.light_ids)]
        if cmd.on is False:
            part = Part(i, cmd)
            for lamp in ours:
                mem = now.get(lamp.id, LampState())
                if not lamp.on and mem.slept:
                    continue  # the off time had it already
                off = mem.turned_off(mem.seen or Reading.of(lamp), look.day)
                now[lamp.id] = part.memory[lamp.id] = replace(off, off_by_hand=True, slept=False)
            out.append(part)
            continue
        # The reading may be from before a switch off a moment ago; the memory knows of that one.
        off_now = [
            x for x in ours if follow.follows(x) and x.reachable and (not x.on or now.get(x.id, LampState()).seen)
        ]
        if not _plain(cmd) or not off_now:
            out.append(Part(i, cmd))
            continue
        parts = _on(i, cmd, ids, lamps, off_now, now, look)
        for part in parts:
            now.update(part.memory)
        out += parts
    return out


def _on(
    source: int,
    cmd: LightCommand,
    ids: Sequence[str],
    lamps: Mapping[str, Lamp],
    ours: Sequence[Lamp],
    memory: Mapping[str, LampState],
    look: follow.Look,
) -> list[Part]:
    aims = {x.id: look.target(x) for x in ours}

    def add(part: Part, lamp: Lamp) -> None:
        want = follow.aim(lamp, *aims[lamp.id])
        part.lights[lamp.id] = want
        part.memory[lamp.id] = _lit(memory.get(lamp.id, LampState()), want, look)

    parts: list[Part] = []
    left = list(ours)
    if cmd.target.type == "grouped_light" and len(ours) > 1:
        # One command for all with the light most of them get, then the few that differ, and any other lamp of the group
        # back to its own. A plug takes no light and a lamp without power hears nothing: neither stands in the way.
        (brightness, mirek), most = Counter(aims.values()).most_common(1)[0]
        lit = {x.id for x in ours}
        others = [x for k in ids if k not in lit and (x := lamps.get(k)) and x.reachable and follow.follows(x)]
        known = all(k in lamps for k in ids) and not any(x.effect for x in others)
        if known and 1 + len(ours) - most + len(others) < len(ours):
            whole = Part(source, cmd.model_copy(update={"follow": None, "brightness": brightness, "mirek": mirek}))
            for lamp in ours:
                if aims[lamp.id] == (brightness, mirek):
                    add(whole, lamp)
                    left.remove(lamp)
                else:  # should its own command fail, this is what it was given, and the worker takes it from there
                    given = follow.aim(lamp, brightness, mirek)
                    whole.memory[lamp.id] = _lit(memory.get(lamp.id, LampState()), given, look)
            parts.append(whole)
            parts += [Part(source, _own(cmd, x)) for x in others]
            return parts + _singly(source, cmd, left, aims, memory, look)
    parts = _singly(source, cmd, left, aims, memory, look)
    lit = {x.id for x in ours}
    if cmd.target.type == "grouped_light" and any(k not in lit and not (k in lamps and lamps[k].on) for k in ids):
        parts.append(Part(source, cmd))  # the lamps Automatic does not have; the others are on by now
    return parts


def _own(cmd: LightCommand, lamp: Lamp) -> LightCommand:
    """On in the light it had: a lamp Automatic does not have, after its group's command."""
    return LightCommand(
        target=Target(type="light", id=lamp.id),
        on=True,
        brightness=max(1.0, lamp.brightness) if lamp.dimming else None,
        mirek=lamp.mirek if lamp.color_mode == "ct" else None,
        xy=XY(x=lamp.xy[0], y=lamp.xy[1]) if lamp.color_mode == "xy" and lamp.xy else None,
        transition_ms=cmd.transition_ms,
    )


def _singly(
    source: int,
    cmd: LightCommand,
    lamps: Sequence[Lamp],
    aims: Mapping[str, tuple[float, int]],
    memory: Mapping[str, LampState],
    look: follow.Look,
) -> list[Part]:
    parts: list[Part] = []
    for lamp in lamps:
        want = follow.aim(lamp, *aims[lamp.id])
        one = cmd.model_copy(
            update={
                "target": Target(type="light", id=lamp.id),
                "follow": None,
                "brightness": want.brightness,
                "mirek": want.mirek,
            }
        )
        mem = _lit(memory.get(lamp.id, LampState()), want, look)
        parts.append(Part(source, one, {lamp.id: mem}, {lamp.id: want}))
    return parts


def press(svc: Services, commands: list[LightCommand], send: Send) -> list[CommandResult]:
    """Send the commands, as Automatic has them when it is on. The lamps come first: a switch off goes out before
    anything is read, and whatever goes wrong in what is remembered never fails a press."""
    if not concerns(commands):
        return send(commands)
    if all(c.on is False for c in commands):
        results = send(commands)
        _quietly(lambda: _remember_off(svc, commands, results))
        return results
    sent: list[list[CommandResult]] = []

    def once(cmds: list[LightCommand]) -> list[CommandResult]:
        sent.append([])  # from here on nothing is sent a second time
        sent[-1] = send(cmds)
        return sent[-1]

    try:
        return _press_on(svc, commands, once)
    except (ClientError, BotoCoreError, ValueError, KeyError) as exc:
        if sent:
            raise
        logger.warning("daylight switch failed", extra={"errorType": type(exc).__name__})
        return send(commands)


def _quietly(what: Callable[[], None]) -> None:
    try:
        what()
    except Exception as exc:  # the lamps have done what was asked; the worker sees the rest at its next look
        logger.warning("daylight switch not remembered", extra={"errorType": type(exc).__name__})


def _press_on(svc: Services, commands: list[LightCommand], send: Send) -> list[CommandResult]:
    settings = svc.daylight.get_settings()
    if not settings.auto:
        return send(commands)
    layout = svc.store.get_layout()
    site = worker.site_in(layout)
    svc.hue_cache.sync()
    home = _home(svc)
    if site is None or home is None:
        return send(commands)
    if not _lease(svc):
        return send([_as_it_was(c, settings) for c in commands])
    try:
        now = svc.clock.now()
        memory = svc.daylight.get_auto()
        world = worker.world_now(memory, worker.sky_reader(svc), now, site, settings.time_zone)
        look = worker.lamp_look(settings, world, rooms.read(layout, site.north_deg), now, site)
        if settings.cycle is not None and settings.cycle.off_at is not None:
            pressed, saved, _ = svc.daylight.get_marks()
            look = replace(look, off=worker.off_due(settings, pressed, saved, now, site))
        parts = plan(commands, *home, memory.lamps, look, settings)
        results = send([p.command for p in parts])
        _quietly(lambda: _keep(svc, memory, parts, results))
    finally:
        _quietly(svc.daylight.release_lease)
    return _answers(commands, parts, results)


def _remember_off(svc: Services, commands: list[LightCommand], results: list[CommandResult]) -> None:
    settings = svc.daylight.get_settings()
    home = _home(svc) if settings.auto else None
    if home is None or not _lease(svc, tries=1):  # busy: the worker sees it off, and by whose hand, by itself
        return
    try:
        memory = svc.daylight.get_auto()
        day = curve.local_time(svc.clock.now(), settings.time_zone, 0.0)[1]
        look = follow.Look(lambda _: (0.0, 0), None, 0.0, day, False)
        _keep(svc, memory, plan(commands, *home, memory.lamps, look, settings), results)
    finally:
        svc.daylight.release_lease()


def _keep(svc: Services, memory: AutoState, parts: Sequence[Part], results: Sequence[CommandResult]) -> None:
    for part, result in zip(parts, results, strict=True):
        if result["ok"]:
            memory.lamps.update(part.memory)
    memory.last_command_at = svc.clock.now()
    svc.daylight.save_auto(memory)


def _as_it_was(cmd: LightCommand, settings: DaylightSettings) -> LightCommand:
    """The worker is busy. On as it was when it went off: any other light would say somebody chose it, and the next look
    gives it the light for now."""
    if not _plain(cmd) or cmd.target.type != "light":
        return cmd
    if settings.light_ids is not None and cmd.target.id not in settings.light_ids:
        return cmd
    return cmd.model_copy(update={"brightness": None, "mirek": None})


def _home(svc: Services) -> tuple[dict[str, Lamp], dict[str, Sequence[str]]] | None:
    """The lamps and Hue's groups as last read; None before the first reading."""
    entries = svc.hue_cache.mem.entries
    if any(t not in entries for t in CORE_TYPES if t != "bridge"):
        svc.hue_cache.sync()
        entries = svc.hue_cache.mem.entries
        if any(t not in entries for t in CORE_TYPES if t != "bridge"):
            return None
    home = normalise({k: e.data for k, e in entries.items()}, iso(svc.clock.now()))
    lamps = {str(x["id"]): Lamp.from_light(x) for x in home["lights"]}
    groups: dict[str, Sequence[str]] = {
        g["groupedLightId"]: g["lightIds"] for g in [*home["rooms"], *home.get("hueZones", [])] if "groupedLightId" in g
    }
    if every := home.get("allGroupedLightId"):
        groups[every] = list(lamps)
    return lamps, groups


def _lease(svc: Services, tries: int = LEASE_TRIES) -> bool:
    for i in range(tries):
        if i:
            svc.clock.sleep(LEASE_WAIT)
        if svc.daylight.take_lease():
            return True
    return False


def _answers(
    commands: Sequence[LightCommand], parts: Sequence[Part], results: Sequence[CommandResult]
) -> list[CommandResult]:
    """One answer for each command asked for. Taken when any part of it was: a lamp that did not get its own is told by
    the next reading of the home."""
    out: list[CommandResult] = []
    for i, cmd in enumerate(commands):
        mine = [(p, r) for p, r in zip(parts, results, strict=True) if p.source == i]
        answer: CommandResult = {"target": {"type": cmd.target.type, "id": cmd.target.id}, "ok": False}
        if any(r["ok"] for _, r in mine):
            answer["ok"] = True
        elif error := next((r["error"] for _, r in mine if "error" in r), None):
            answer["error"] = error
        lights: dict[str, dict[str, float]] = {}
        for part, result in mine:
            if result["ok"]:
                for light_id, want in part.lights.items():
                    said = {"brightness": want.brightness, "mirek": want.mirek}
                    lights[light_id] = {k: v for k, v in said.items() if v is not None}
        if lights:
            answer["lights"] = lights
        out.append(answer)
    return out
