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

from home_api.clock import iso
from home_api.daylight import follow, rooms, worker
from home_api.daylight.follow import LampState, Reading
from home_api.daylight.plan import Lamp, Sent, selected
from home_api.hue.normalise import CORE_TYPES, normalise
from home_api.models import CommandResult, DaylightSettings, LightCommand, Target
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
        off_day=mem.off_day,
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
    if cmd.target.type == "grouped_light" and len(ours) > 1 and len(ours) == len(ids):
        # All of the group: one command with the light most of them get, then the few that differ.
        (brightness, mirek), _ = Counter(aims.values()).most_common(1)[0]
        whole = Part(source, cmd.model_copy(update={"follow": None, "brightness": brightness, "mirek": mirek}))
        for lamp in ours:
            if aims[lamp.id] == (brightness, mirek):
                add(whole, lamp)
                left.remove(lamp)
        parts.append(whole)
    for lamp in left:
        want = follow.aim(lamp, *aims[lamp.id])
        one = cmd.model_copy(
            update={
                "target": Target(type="light", id=lamp.id),
                "follow": None,
                "brightness": want.brightness,
                "mirek": want.mirek,
            }
        )
        part = Part(source, one)
        add(part, lamp)
        parts.append(part)
    lit = {x.id for x in ours}
    if cmd.target.type == "grouped_light" and any(k not in lit and not (k in lamps and lamps[k].on) for k in ids):
        parts.append(Part(source, cmd))  # the lamps Automatic does not have; the others are on by now
    return parts


def press(svc: Services, commands: list[LightCommand], send: Send) -> list[CommandResult]:
    """Send the commands, as Automatic has them when it is on. Whatever is missing for that: as they are."""
    if not concerns(commands):
        return send(commands)
    settings = svc.daylight.get_settings()
    site = worker.site_of(svc) if settings.auto else None
    entries = svc.hue_cache.mem.entries
    if site is not None:
        svc.hue_cache.sync()
    if site is None or any(t not in entries for t in CORE_TYPES if t != "bridge"):
        return send(commands)
    # Off goes to the lamps first, and is written down after: nothing in the light for now depends on it.
    early = send(commands) if all(c.on is False for c in commands) else None
    if not _lease(svc):
        return early if early is not None else send(commands)
    state = svc.daylight.get_state()
    try:
        home = normalise({k: e.data for k, e in entries.items()}, iso(svc.clock.now()))
        lamps = {str(x["id"]): Lamp.from_light(x) for x in home["lights"]}
        groups = {
            g["groupedLightId"]: g["lightIds"]
            for g in [*home["rooms"], *home.get("hueZones", [])]
            if "groupedLightId" in g
        }
        if every := home.get("allGroupedLightId"):
            groups[every] = list(lamps)
        memory = svc.daylight.get_auto()
        world = worker.world_now(memory, worker.sky_reader(svc), svc.clock.now(), site, settings.time_zone)
        windows = rooms.read(svc.store.get_layout(), site.north_deg)
        look = worker.lamp_look(settings, world, windows, svc.clock.now(), site)
        parts = plan(commands, lamps, groups, memory.lamps, look, settings)
        results = early if early is not None else send([p.command for p in parts])
        for part, result in zip(parts, results, strict=True):
            if result["ok"]:
                memory.lamps.update(part.memory)
        memory.last_command_at = svc.clock.now()
        svc.daylight.save_auto(memory)
        return _answers(commands, parts, results)
    finally:
        svc.daylight.save_state(state)  # gives the lease back


def _lease(svc: Services) -> bool:
    for i in range(LEASE_TRIES):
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
