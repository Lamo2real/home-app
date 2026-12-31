"""Which lamps Automatic sets, and which are set by the owner (docs/DAYLIGHT.md "Automatic", "By hand").

Pure: the lamps as Hue reports them and what was remembered in; commands and the new memory out. It turns a lamp on only
at dusk, never one somebody turned off (v1.35 "Off means off"), and off only at the owner's off time.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, replace
from typing import Any

from home_api.daylight.plan import (
    BRIGHTNESS_TOLERANCE,
    MIN_BRIGHTNESS,
    MIREK_TOLERANCE,
    ON_OFF_LEVEL,
    TRANSITION_MS,
    Command,
    Lamp,
    Memory,
    Sent,
    changed_by_hand,
    selected,
)

ADOPT_MS = 3_000
OFF_MS = 5_000
BRIGHTNESS_STEP = 5.0  # a smaller change is not worth a command
MIREK_STEP = 15
END_STEP = 2.0  # the last small step to 10 % or to the top
MAX_BRIGHTNESS_STEP = 10.0  # per look
MAX_MIREK_STEP = 30
XY_TOLERANCE = 0.01  # Hue reports a colour back a little off


@dataclass(frozen=True)
class Reading:
    """A lamp as it was while off, or before it lost its power or signal."""

    brightness: float
    mirek: int | None
    mode: str
    xy: tuple[float, float] | None = None

    @staticmethod
    def of(lamp: Lamp) -> Reading:
        return Reading(lamp.brightness, lamp.mirek, lamp.color_mode, lamp.xy)

    def to_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {"brightness": self.brightness, "mirek": self.mirek, "mode": self.mode}
        if self.xy is not None:
            out["xy"] = list(self.xy)
        return out

    @staticmethod
    def from_json(doc: Any) -> Reading | None:
        if not isinstance(doc, dict):
            return None
        mirek, xy = doc.get("mirek"), doc.get("xy")
        return Reading(
            float(doc.get("brightness") or 0.0),
            int(mirek) if isinstance(mirek, int | float) else None,
            str(doc.get("mode") or "none"),
            (float(xy[0]), float(xy[1])) if isinstance(xy, list) and len(xy) == 2 else None,
        )


@dataclass(frozen=True)
class LampState:
    held: bool = False  # set by the owner
    on: bool = False  # it was on at the last look
    overnight: bool = False  # set by the owner before 04:00: the next look gives it back, or leaves a night light
    last: Sent | None = None
    prev: Sent | None = None
    seen: Reading | None = None  # the reading while it was off; None: it was on, or never looked at
    gone: bool = False  # it had no power or no signal
    lost: Reading | None = None  # how it was when it went
    asked: bool = False  # the owner gave this one lamp back: take it up at the next look
    on_day: int | None = None  # the day it was last on after noon
    dusked: int | None = None  # the day it may not be turned on again
    ramp: bool = False  # turned on at dusk and still on its way up
    up_b: int = 0  # which way the last change went
    up_m: int = 0
    press: float | None = None  # the last press that reached it
    slept: bool = False  # off because of the off time, not by hand
    off_by_hand: bool = False  # somebody turned it off: only somebody turns it on again
    off_day: int | None = None  # the off time that has been done for it

    def to_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for name, flag in (
            ("held", self.held),
            ("on", self.on),
            ("overnight", self.overnight),
            ("gone", self.gone),
            ("ramp", self.ramp),
            ("asked", self.asked),
            ("slept", self.slept),
            ("offByHand", self.off_by_hand),
        ):
            if flag:
                out[name] = True
        for name, sent in (("last", self.last), ("prev", self.prev)):
            if sent is not None:
                out[name] = {"brightness": sent.brightness, "mirek": sent.mirek}
        for name, reading in (("seen", self.seen), ("lost", self.lost)):
            if reading is not None:
                out[name] = reading.to_json()
        days = (("onDay", self.on_day), ("dusked", self.dusked), ("press", self.press), ("offDay", self.off_day))
        for name, value in days:
            if value is not None:
                out[name] = value
        if self.up_b:
            out["upB"] = self.up_b
        if self.up_m:
            out["upM"] = self.up_m
        return out

    @staticmethod
    def from_json(doc: Any) -> LampState:
        if not isinstance(doc, dict):
            return LampState()
        sent = Memory.from_json(doc)

        def whole(key: str) -> int | None:
            v = doc.get(key)
            return int(v) if isinstance(v, int | float) else None

        press = doc.get("press")
        return LampState(
            held=bool(doc.get("held")),
            on=bool(doc.get("on")),
            overnight=bool(doc.get("overnight")),
            last=sent.last,
            prev=sent.prev,
            seen=Reading.from_json(doc.get("seen")),
            gone=bool(doc.get("gone")),
            lost=Reading.from_json(doc.get("lost")),
            asked=bool(doc.get("asked")),
            on_day=whole("onDay"),
            dusked=whole("dusked"),
            ramp=bool(doc.get("ramp")),
            up_b=whole("upB") or 0,
            up_m=whole("upM") or 0,
            press=float(press) if isinstance(press, int | float) else None,
            slept=bool(doc.get("slept")),
            off_by_hand=bool(doc.get("offByHand")),
            off_day=whole("offDay"),
        )

    def was_on(self) -> bool:
        """It was on at the last look, or (from before v1.35) has been on some afternoon."""
        return self.on or self.on_day is not None or self.last is not None or self.held or self.press is not None

    def turned_off(self, seen: Reading, day: int) -> LampState:
        """Off now. By whom is remembered: by the off time (`slept`), else by hand if it was ever seen on."""
        return replace(
            self,
            held=False,
            on=False,
            overnight=False,
            last=None,
            prev=None,
            ramp=False,
            up_b=0,
            up_m=0,
            gone=False,
            lost=None,
            asked=False,
            seen=seen,
            off_by_hand=self.off_by_hand or (not self.slept and self.was_on()),
            dusked=day if self.on_day == day else self.dusked,
        )

    def new_day(self) -> LampState:
        """04:00: every lamp that is on is taken up afresh, but for a night light the owner set (`_night_light`)."""
        return replace(self, overnight=self.held, last=None, prev=None, ramp=False, up_b=0, up_m=0)


@dataclass(frozen=True)
class Look:
    """This look, as far as the lamps are concerned."""

    target: Callable[[Lamp], tuple[float, int]]  # brightness and mirek for a lamp, by its room
    top: float | None  # the owner's "How bright?"; None: My day says it lamp by lamp
    level: float  # how dark it is outside, 0..1
    day: int
    after_noon: bool
    dusk: bool = False  # lamps that are off may come on now
    press: float | None = None  # a press that has not reached every lamp yet
    coarse: bool = False  # many calls today: double the thresholds
    settled: Callable[[Lamp], bool] = lambda _: False  # My day: one part alone decides, so go all the way there
    jump: bool = False  # My day was just changed: no small steps
    off: int | None = None  # the off time that is due (`cycle.off_due`)


@dataclass(frozen=True)
class Plan:
    commands: list[Command]
    memory: dict[str, LampState]  # assumes every command works
    targets: list[tuple[float | None, int | None]]  # of the lamps that follow


def follows(lamp: Lamp) -> bool:
    return lamp.dimming or lamp.ct


def _want(lamp: Lamp, look: Look, ramp: bool) -> Sent:
    brightness, mirek = look.target(lamp)
    if ramp:  # at dusk it comes up with the darkness, and never above what the hour allows
        top = max(MIN_BRIGHTNESS, brightness if look.top is None else look.top)
        brightness = min(brightness, round(MIN_BRIGHTNESS + (top - MIN_BRIGHTNESS) * look.level))
    return aim(lamp, brightness, mirek)


def aim(lamp: Lamp, brightness: float, mirek: int) -> Sent:
    """What the lamp can do of it."""
    lo, hi = lamp.mirek_range
    return Sent(float(brightness) if lamp.dimming else None, min(max(mirek, lo), hi) if lamp.ct else None)


def _sign(value: float) -> int:
    return (value > 0) - (value < 0)


def _night_light(lamp: Lamp) -> bool:
    """As dim as the night or dimmer: raising it, or turning it white, would wake somebody."""
    return lamp.dimming and lamp.brightness <= MIN_BRIGHTNESS + BRIGHTNESS_TOLERANCE


def _as_before(lamp: Lamp, seen: Reading) -> bool:
    """On just as it was: a switch or a lost signal, not a scene, an app or a slider."""
    if lamp.effect or lamp.color_mode != seen.mode:
        return False
    if lamp.dimming and abs(lamp.brightness - seen.brightness) > BRIGHTNESS_TOLERANCE:
        return False
    if lamp.color_mode == "xy" and lamp.xy is not None and seen.xy is not None:
        return all(abs(a - b) <= XY_TOLERANCE for a, b in zip(lamp.xy, seen.xy, strict=True))
    if lamp.ct and lamp.mirek is not None and seen.mirek is not None:
        return abs(lamp.mirek - seen.mirek) <= MIREK_TOLERANCE
    return True


def _step(want: Sent, mem: LampState, look: Look, settled: bool = False) -> Sent | None:
    """What to send a lamp that is following, or None when it is near enough."""
    assert mem.last is not None
    last = mem.last
    double = 2 if look.coarse else 1
    db = want.brightness - last.brightness if want.brightness is not None and last.brightness is not None else 0.0
    dm = want.mirek - last.mirek if want.mirek is not None and last.mirek is not None else 0
    th_b = BRIGHTNESS_STEP * double * (2 if db and mem.up_b and _sign(db) != mem.up_b else 1)
    th_m = MIREK_STEP * double * (2 if dm and mem.up_m and _sign(dm) != mem.up_m else 1)
    end = (settled or want.brightness in (MIN_BRIGHTNESS, look.top)) and abs(db) >= END_STEP * double
    if look.jump:
        return want if db or dm else None
    if not (abs(db) >= th_b or abs(dm) >= th_m or end or (settled and abs(dm) >= MIREK_TOLERANCE * double)):
        return None
    brightness, mirek = want.brightness, want.mirek
    if brightness is not None and last.brightness is not None:
        brightness = last.brightness + max(-MAX_BRIGHTNESS_STEP, min(MAX_BRIGHTNESS_STEP, db))
    if mirek is not None and last.mirek is not None:
        mirek = last.mirek + max(-MAX_MIREK_STEP, min(MAX_MIREK_STEP, dm))
    return Sent(brightness, mirek)


def _command(lamp: Lamp, sent: Sent, ms: int, stop_effect: bool = False) -> Command:
    return Command(lamp.id, None if lamp.on else True, sent.brightness, sent.mirek, ms, stop_effect)


def _go_off(lamp: Lamp, mem: LampState, look: Look) -> tuple[Command, LampState]:
    """The owner's off time: once a day, whoever set the lamp. Turned on again after it, it stays on."""
    asleep = replace(mem, slept=True, off_by_hand=False).turned_off(Reading.of(lamp), look.day)
    dusked = look.day if look.after_noon else asleep.dusked  # not on again the same evening
    return Command(lamp.id, False, None, None, OFF_MS), replace(asleep, off_day=look.off, dusked=dusked)


def decide(
    lamps: Iterable[Lamp],
    memory: Mapping[str, LampState],
    look: Look,
    room_ids: Iterable[str] | None,
    light_ids: Iterable[str] | None = None,
) -> Plan:
    """Commands for this look. `memory` is not changed; of a lamp that is not picked, only who
    turned it off is remembered: picked again, it is still off by hand."""
    rooms = list(room_ids) if room_ids is not None else None
    picked = set(light_ids) if light_ids is not None else None
    out: dict[str, LampState] = dict(memory)
    commands: list[Command] = []
    targets: list[tuple[float | None, int | None]] = []
    for lamp in lamps:
        if not selected(lamp, rooms, picked):
            was = out.get(lamp.id, LampState())
            out[lamp.id] = LampState(on=lamp.on, off_by_hand=not lamp.on and (was.off_by_hand or was.on))
            continue
        mem = out.get(lamp.id, LampState())
        if not lamp.reachable:
            out[lamp.id] = replace(mem, gone=True, lost=mem.lost or Reading.of(lamp))
            continue
        if mem.overnight and lamp.on:
            # Without what was last sent, a lamp given back is taken up at once.
            mem = replace(mem, overnight=False, held=_night_light(lamp))
        if not lamp.on:
            out[lamp.id] = off = replace(
                mem.turned_off(Reading.of(lamp), look.day), off_day=mem.off_day if look.off is None else look.off
            )
            stays = off.off_by_hand or off.dusked == look.day
            if not look.dusk or stays or (not follows(lamp) and look.level < ON_OFF_LEVEL):
                continue
            want = _want(lamp, look, ramp=look.level < 1)
            commands.append(_command(lamp, want, TRANSITION_MS))
            out[lamp.id] = replace(
                off, on=True, last=want, seen=None, slept=False, dusked=look.day, ramp=look.level < 1
            )
            if follows(lamp):
                targets.append((want.brightness, want.mirek))
            continue

        if look.off is not None and mem.off_day != look.off:
            command, out[lamp.id] = _go_off(lamp, mem, look)
            commands.append(command)
            continue
        now_on = replace(
            mem,
            on=True,
            seen=None,
            gone=False,
            lost=None,
            slept=False,
            off_by_hand=False,
            on_day=look.day if look.after_noon else mem.on_day,
        )
        out[lamp.id] = now_on
        if not follows(lamp):
            continue
        pressed = mem.asked or (look.press is not None and mem.press != look.press)
        # Back after a lost signal just as the owner set it: still theirs. Anything else back is taken up again.
        same = mem.held and mem.lost is not None and _as_before(lamp, mem.lost)
        adopt = pressed or (mem.gone and not same)
        if not adopt:
            if mem.held:
                continue
            if mem.seen is not None:
                adopt = _as_before(lamp, mem.seen)
                if not adopt:
                    out[lamp.id] = replace(now_on, held=True)
                    continue
            elif lamp.effect or (mem.last is not None and changed_by_hand(lamp, Memory(last=mem.last, prev=mem.prev))):
                out[lamp.id] = replace(now_on, held=True, ramp=False)
                continue
            else:
                adopt = mem.last is None
        ramp = now_on.ramp and look.level < 1 and not adopt
        want = _want(lamp, look, ramp)
        targets.append((want.brightness, want.mirek))
        if adopt:
            commands.append(_command(lamp, want, ADOPT_MS, stop_effect=pressed and lamp.effect))
            out[lamp.id] = replace(
                now_on, held=False, asked=False, last=want, prev=None, ramp=False, up_b=0, up_m=0, press=look.press
            )
            continue
        sent = _step(want, now_on, look, look.settled(lamp))
        if sent is None:
            out[lamp.id] = replace(now_on, ramp=ramp)
            continue
        last = now_on.last
        assert last is not None
        commands.append(_command(lamp, sent, TRANSITION_MS))
        out[lamp.id] = replace(
            now_on,
            last=sent,
            prev=last,
            ramp=ramp,
            up_b=_sign((sent.brightness or 0) - (last.brightness or 0)) or now_on.up_b,
            up_m=_sign((sent.mirek or 0) - (last.mirek or 0)) or now_on.up_m,
        )
    return Plan(commands, out, targets)
