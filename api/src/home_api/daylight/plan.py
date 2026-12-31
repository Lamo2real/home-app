"""What each lamp should get this run (docs/DAYLIGHT.md "What the lamps do" and "Never fight the owner").

Pure: lamps as Hue reports them and what the worker remembers sending in -> commands and the new memory.
The worker only ever turns lamps on and makes them brighter and warmer; it never sends `on: false`.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from typing import Any

MIN_BRIGHTNESS = 10.0  # at the very start of the evening
START_MIREK = 250  # 4000 K
DARK_MIREK = 370  # 2700 K
BRIGHTNESS_STEP = 4.0  # a smaller change is not worth a command
MIREK_STEP = 12
BRIGHTNESS_TOLERANCE = 3.0  # Hue rounds brightness (0.39 % steps) and reports it back a little off
MIREK_TOLERANCE = 8
ON_OFF_LEVEL = 0.5  # lamps without dimming come on half way into the evening
TRANSITION_MS = 60_000
FIRST_TRANSITION_MS = 60_000


@dataclass(frozen=True)
class Lamp:
    """One Hue lamp as the worker needs it (from HomeState's Light, CONTRACT section 2)."""

    id: str
    room_id: str | None
    on: bool
    brightness: float
    mirek: int | None
    color_mode: str  # "ct" | "xy" | "none"
    dimming: bool
    ct: bool
    mirek_range: tuple[int, int]
    reachable: bool
    effect: bool = False  # an effect is running (v1.33)
    xy: tuple[float, float] | None = None  # the colour, for a lamp in colour mode (v1.33)

    @staticmethod
    def from_light(light: Mapping[str, Any]) -> Lamp:
        supports = light.get("supports") or {}
        rng = light.get("mirekRange") or [153, 500]
        xy = light.get("xy")
        return Lamp(
            id=str(light["id"]),
            room_id=light.get("roomId"),
            on=bool(light.get("on")),
            brightness=float(light.get("brightness") or 0.0),
            mirek=light.get("mirek"),
            color_mode=str(light.get("colorMode") or "none"),
            dimming=bool(supports.get("dimming")),
            ct=bool(supports.get("ct")),
            mirek_range=(int(rng[0]), int(rng[1])),
            reachable=bool(light.get("reachable", True)),
            effect=bool(light.get("effect")),
            xy=(float(xy["x"]), float(xy["y"])) if xy else None,
        )


@dataclass(frozen=True)
class Sent:
    brightness: float | None
    mirek: int | None


@dataclass(frozen=True)
class Memory:
    """What the worker knows about one lamp this evening.

    owner: the lamp is the owner's until the next evening (it was on before the worker got to it, or the owner
    changed it after). Otherwise `last` is what the worker last sent and `prev` what it sent before that (the
    lamp may still be fading between the two).
    """

    owner: bool = False
    last: Sent | None = None
    prev: Sent | None = None

    def to_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {"owner": self.owner}
        for name in ("last", "prev"):
            sent = getattr(self, name)
            if sent is not None:
                out[name] = {"brightness": sent.brightness, "mirek": sent.mirek}
        return out

    @staticmethod
    def from_json(doc: Any) -> Memory:
        if not isinstance(doc, dict):
            return Memory()

        def sent(raw: Any) -> Sent | None:
            if not isinstance(raw, dict):
                return None
            b, m = raw.get("brightness"), raw.get("mirek")
            return Sent(
                float(b) if isinstance(b, int | float) else None,
                int(m) if isinstance(m, int | float) else None,
            )

        return Memory(owner=bool(doc.get("owner")), last=sent(doc.get("last")), prev=sent(doc.get("prev")))


@dataclass(frozen=True)
class Command:
    light_id: str
    on: bool | None  # None: the lamp is on; said only to switch, so a lamp turned off this moment stays off
    brightness: float | None
    mirek: int | None
    transition_ms: int
    stop_effect: bool = False  # v1.33: a press takes a lamp back from its effect

    def to_contract(self) -> dict[str, Any]:
        out: dict[str, Any] = {"target": {"type": "light", "id": self.light_id}}
        if self.on is not None:
            out["on"] = self.on
        if self.brightness is not None:
            out["brightness"] = self.brightness
        if self.mirek is not None:
            out["mirek"] = self.mirek
        out["transitionMs"] = self.transition_ms
        if self.stop_effect:
            out["effect"] = {"name": "no_effect"}
        return out


def target_brightness(level: float, top: float) -> float:
    return round(MIN_BRIGHTNESS + (max(top, MIN_BRIGHTNESS) - MIN_BRIGHTNESS) * level, 1)


def target_mirek(level: float) -> int:
    return round(START_MIREK + (DARK_MIREK - START_MIREK) * level)


def _desired(lamp: Lamp, level: float, top: float, last: Sent | None) -> Sent:
    bri = target_brightness(level, top) if lamp.dimming else None
    mirek = None
    if lamp.ct:
        lo, hi = lamp.mirek_range
        mirek = min(max(target_mirek(level), lo), hi)
    # Only ever brighter and warmer within an evening.
    if last is not None:
        if bri is not None and last.brightness is not None:
            bri = max(bri, last.brightness)
        if mirek is not None and last.mirek is not None:
            mirek = max(mirek, last.mirek)
    return Sent(bri, mirek)


def _near(value: float | None, a: float | None, b: float | None, tol: float) -> bool:
    """`value` is what the worker sent (a or b) or somewhere on the fade between them, give or take `tol`."""
    points = [p for p in (a, b) if p is not None]
    if not points or value is None:
        return True  # nothing to compare
    return min(points) - tol <= value <= max(points) + tol


def changed_by_hand(lamp: Lamp, mem: Memory) -> bool:
    """The lamp is not how the worker left it: off, in colour mode, or another brightness or white."""
    if mem.last is None:
        return False
    if not lamp.on:
        return True
    if lamp.ct and lamp.color_mode == "xy":
        return True
    prev = mem.prev or mem.last
    if lamp.dimming and not _near(lamp.brightness, prev.brightness, mem.last.brightness, BRIGHTNESS_TOLERANCE):
        return True
    if not lamp.ct or lamp.mirek is None:
        return False
    return not _near(lamp.mirek, prev.mirek, mem.last.mirek, MIREK_TOLERANCE)


def _worth_sending(want: Sent, last: Sent, level: float) -> bool:
    db = abs((want.brightness or 0) - (last.brightness or 0)) if want.brightness is not None else 0
    dm = abs((want.mirek or 0) - (last.mirek or 0)) if want.mirek is not None else 0
    if db >= BRIGHTNESS_STEP or dm >= MIREK_STEP:
        return True
    return level >= 1.0 and (db > 0 or dm > 0)  # the last small step to the end of the ramp


def selected(lamp: Lamp, room_ids: Iterable[str] | None, light_ids: Iterable[str] | None = None) -> bool:
    """`light_ids` (the lamps the owner picked), when given, decides alone."""
    if light_ids is not None:
        return lamp.id in set(light_ids)
    if room_ids is None:
        return True
    return lamp.room_id is not None and lamp.room_id in set(room_ids)


@dataclass(frozen=True)
class Plan:
    commands: list[Command]
    memory: dict[str, Memory]
    hands_off: list[str]  # lamps that became the owner's in this run


def decide(
    lamps: Iterable[Lamp],
    memory: Mapping[str, Memory],
    level: float,
    top: float,
    room_ids: Iterable[str] | None,
    light_ids: Iterable[str] | None = None,
) -> Plan:
    """Commands for this run. `memory` is not changed; the new memory assumes every command works."""
    rooms = list(room_ids) if room_ids is not None else None
    picked = set(light_ids) if light_ids is not None else None
    out = dict(memory)
    commands: list[Command] = []
    newly_owner: list[str] = []
    if level <= 0:
        return Plan([], out, [])
    for lamp in lamps:
        if not selected(lamp, rooms, picked) or not lamp.reachable:
            continue
        mem = out.get(lamp.id)
        if mem is not None and mem.owner:
            continue
        if mem is None or mem.last is None:
            if lamp.on:
                out[lamp.id] = Memory(owner=True)  # the owner's before the worker got to it
                newly_owner.append(lamp.id)
                continue
            if not lamp.dimming and level < ON_OFF_LEVEL:
                continue  # an on/off lamp waits for half way; it is still free
            want = _desired(lamp, level, top, None)
            commands.append(Command(lamp.id, True, want.brightness, want.mirek, FIRST_TRANSITION_MS))
            out[lamp.id] = Memory(last=want)
            continue
        if changed_by_hand(lamp, mem):
            out[lamp.id] = replace(mem, owner=True)
            newly_owner.append(lamp.id)
            continue
        want = _desired(lamp, level, top, mem.last)
        if _worth_sending(want, mem.last, level):
            commands.append(Command(lamp.id, None, want.brightness, want.mirek, TRANSITION_MS))
            out[lamp.id] = Memory(last=want, prev=mem.last)
    return Plan(commands, out, newly_owner)


def step_due(level: float, acted_level: float | None, top: float) -> bool:
    """Would a lamp on the ramp get a new command at `level`, compared with the last run that acted?"""
    if level <= 0:
        return False
    if acted_level is None:
        return True
    if acted_level >= 1.0:
        return False
    db = target_brightness(level, top) - target_brightness(acted_level, top)
    dm = target_mirek(level) - target_mirek(acted_level)
    return (
        db >= BRIGHTNESS_STEP
        or dm >= MIREK_STEP
        or (level >= 1.0 and (db > 0 or dm > 0))
        or (acted_level < ON_OFF_LEVEL <= level)
    )
