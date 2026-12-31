"""One automation at one moment: what to send and what to remember (docs/HUE.md "Automations on the server").

Hue is reached only through a `Port` (automations/hue_port.py), so the tests never touch it, and only when something
is due or running. Nothing here makes or edits anything on the bridge: it sends the same commands the app does.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from typing import Any, Protocol

from home_api.automations.model import LATE_SECONDS, current_slot, due, end_after, missed_once, next_at
from home_api.automations.steps import (
    NIGHTLIGHT,
    Values,
    command,
    commands,
    differs,
    fit,
    offs,
    progress,
    resolve,
    sleep_values,
    wake_values,
)
from home_api.clock import iso
from home_api.daylight.worker import HueBusy, HueDown, NotLinked
from home_api.models import (
    Automation,
    AutomationStateOut,
    AutoTargets,
    DayAutomation,
    HomeState,
    HueSceneLook,
    LightCommand,
    LightOut,
    LightsLook,
    ScheduleAutomation,
    Site,
    SleepAutomation,
    StateLook,
    TimerAutomation,
    WakeAutomation,
    dump,
)

DAY_CHECK_SECONDS = 300.0  # day automations between their steps look this often, all on the same tick
STEP_SECONDS = 300.0  # a fade without a timed effect: one step in five minutes, faded to over that time
STEP_EARLY = 5.0  # a tick this much before the next step takes it: the ticks do not come to the second
# While the bridge does not answer, a day automation asks again after these, the last one from then on.
DOWN_WAITS = (60.0, 300.0, 600.0, 1200.0, 1800.0)
PUT_OFF_SECONDS = 12 * 3600.0  # a start moved this close ahead is still tonight's
DEFAULT_MS = 400
EFFECT_MS_MAX = 3_600_000
BREATHE_SECONDS = 1.5  # one breath, before the timer's look

BUSY = "Hue was busy, so this had to wait."
DOWN = "Hue didn't answer. Check that the bridge has power and internet."
NOT_LINKED = "Hue isn't connected."
CAPPED = "Lumen has asked Hue enough for today. It starts again tomorrow."
MISSED = "Lumen couldn't do this in time, so it is switched off."
# A Play press that did not reach every lamp. Pressing again starts with the ones it did not reach.
PART = "Some lamps didn't change. Check they have power, then press Play now again."

Look = StateLook | LightsLook | HueSceneLook
Pairs = list[tuple[list[str], LightCommand]]  # commands, each with the lamps it covers


class Capped(Exception):
    """The day's Hue calls are used up."""


class Port(Protocol):
    calls: int  # Hue requests made through this port

    def backing_off(self) -> bool: ...

    def read(self) -> HomeState:
        """The home now. Raises HueBusy, HueDown, NotLinked."""
        ...

    def scene(self, scene_id: str) -> dict[str, Values]:
        """What a Hue scene sets each lamp to; empty when there is no such scene."""
        ...

    def send(self, commands: list[LightCommand]) -> list[bool]:
        """Send in order; one ok flag a command. Raises HueBusy, NotLinked."""
        ...

    def recall(self, scene_id: str, transition_ms: int) -> bool:
        """Play a Hue scene. False: it would not. Raises HueBusy, HueDown, NotLinked."""
        ...

    def sleep(self, seconds: float) -> None: ...


@dataclass
class Entry:
    """What is remembered about one automation."""

    since: float = 0.0  # when it was saved: earlier times do not count
    stamp: float = 0.0  # when the app last changed this: a worker run that started before does not overwrite it
    fired: str | None = None  # the local date of the last event started
    run: dict[str, Any] | None = None  # stage fade, hold or timer
    memory: dict[str, dict[str, Any]] = field(default_factory=dict)  # day: what each lamp was last sent
    slot: str | None = None  # day: the step it is at
    checked: float = 0.0
    fails: int = 0  # day: how often in a row the bridge did not answer
    retry: float = 0.0  # day: not asked again before this
    # Saved again after it had begun: {"key": which start, "ids": the lamps switched off then}. Not a second time.
    offed: dict[str, Any] | None = None
    last_run_at: float | None = None
    last_error: str | None = None

    def to_json(self) -> dict[str, Any]:
        return {
            "since": self.since,
            "stamp": self.stamp,
            "fired": self.fired,
            "run": self.run,
            "memory": self.memory,
            "slot": self.slot,
            "checked": self.checked,
            "fails": self.fails,
            "retry": self.retry,
            "offed": self.offed,
            "lastRunAt": self.last_run_at,
            "lastError": self.last_error,
        }

    @staticmethod
    def from_json(doc: Any) -> Entry:
        if not isinstance(doc, dict):
            return Entry()
        run, memory, offed = doc.get("run"), doc.get("memory"), doc.get("offed")
        return Entry(
            since=float(doc.get("since") or 0.0),
            stamp=float(doc.get("stamp") or 0.0),
            fired=doc.get("fired"),
            run=dict(run) if isinstance(run, dict) else None,
            memory=dict(memory) if isinstance(memory, dict) else {},
            slot=doc.get("slot"),
            checked=float(doc.get("checked") or 0.0),
            fails=int(doc.get("fails") or 0),
            retry=float(doc.get("retry") or 0.0),
            offed=dict(offed) if isinstance(offed, dict) else None,
            last_run_at=doc.get("lastRunAt"),
            last_error=doc.get("lastError"),
        )


def state_of(auto: Automation, entry: Entry, now: float, site: Site | None) -> AutomationStateOut:
    run = entry.run or {}
    ends = run.get("to") if run.get("stage") in ("fade", "timer") else run.get("offAt")
    upcoming = next_at(auto, now, entry.since, entry.fired, site)
    following = isinstance(auto, DayAutomation) and auto.enabled and entry.slot is not None
    return {
        "id": auto.id,
        "running": entry.run is not None or following,
        "nextAt": None if upcoming is None else iso(upcoming),
        "endsAt": None if ends is None else iso(ends),
        "lastRunAt": None if entry.last_run_at is None else iso(entry.last_run_at),
        "lastError": entry.last_error,
    }


def done_for_good(auto: Automation, entry: Entry) -> bool:
    """One without days has run its once: it switches itself off."""
    if isinstance(auto, TimerAutomation | DayAutomation):
        return False
    return auto.enabled and not auto.days and entry.fired is not None and entry.run is None


def _whole(auto: Automation) -> dict[str, Any]:
    """Every setting but the name, those left out of the request too, so that two alike compare equal."""
    data = auto.model_dump(by_alias=True, mode="json")
    data.pop("name", None)
    if not data["targets"].get("offLightIds"):
        data["targets"].pop("offLightIds", None)
    return data


def _offed(old: Automation, entry: Entry) -> dict[str, Any] | None:
    """The lamps `old` has switched off at the start it is in, so that saving it again leaves them alone."""
    begun = entry.slot if isinstance(old, DayAutomation) else (entry.run or {}).get("at")
    if begun is None:
        return entry.offed  # saved twice before a tick
    return {"key": begun, "ids": old.targets.off_light_ids} if old.targets.off_light_ids else None


def _without_colours(auto: Automation) -> dict[str, Any]:
    """What it does, without its name and without the colours taken from its scenes."""
    data = _whole(auto)
    for holder in (data, *data.get("slots", [])):
        look = holder.get("look")
        if look and look["kind"] == "lights" and look.get("sceneId"):
            look.pop("lights", None)
            look.pop("name", None)
    return data


def _off_at(auto: Automation, start: float, site: Site | None) -> float | None:
    """When what started at `start` switches off, by the settings `auto` has now. None: it does not."""
    if isinstance(auto, WakeAutomation):
        return None if auto.off_after_min is None else start + auto.off_after_min * 60
    if isinstance(auto, ScheduleAutomation):
        return end_after(auto, start, site)
    return None


def saved_again(old: Automation, new: Automation, entry: Entry, now: float, site: Site | None) -> tuple[bool, Entry]:
    """What is remembered once `old` is saved again as `new`. True: only its name or its scenes' colours changed, so
    what is running goes on. False: it starts afresh, and lamps it switched on are still switched off when the new
    settings say so. A sunset under way goes on with the new end and fade length."""
    if entry.since and _without_colours(old) == _without_colours(new):
        kept = replace(entry, stamp=now)
        if isinstance(new, DayAutomation) and _whole(old) != _whole(new):
            # The new colours go out at the next tick, to the lamps nobody has changed by hand.
            kept.memory = {light_id: m for light_id, m in entry.memory.items() if m.get("hands")}
            kept.checked = 0.0
        return True, kept
    fresh = Entry(since=now, stamp=now, offed=_offed(old, entry))
    run = entry.run or {}
    if new.enabled and old.kind == new.kind and run.get("offAt") is not None and run.get("at") is not None:
        off_at = _off_at(new, run["at"], site)
        if off_at is not None:
            fresh.run = {
                "stage": "hold",
                "at": run["at"],
                "offAt": max(off_at, now),  # passed already: at the next tick
                "manual": run.get("manual"),
                "targets": run.get("targets") or dump(old.targets),  # the lamps it switched on
            }
    dimming = run.get("stage") == "fade" and old.enabled and new.enabled
    if dimming and isinstance(old, SleepAutomation) and isinstance(new, SleepAutomation):
        fresh.run = None if _put_off(old, new, run, now, site) else _sunset_goes_on(old, new, run, now)
    same_start = all(getattr(old, name, None) == getattr(new, name, None) for name in ("time", "days"))
    # A wake up still getting light starts over with the new settings at the next tick.
    rising = isinstance(new, WakeAutomation) and run.get("stage") == "fade" and run["to"] > now
    if old.enabled and new.enabled and same_start and not rising:
        fresh.fired = entry.fired  # it has had its time today, or its once
    return False, fresh


def _put_off(old: SleepAutomation, new: SleepAutomation, run: dict[str, Any], now: float, site: Site | None) -> bool:
    """A sunset under way whose start is moved to later tonight waits for the new time, unless somebody pressed
    Play. Moved earlier, its next time is tomorrow, so it goes on: the lamps are not left on all night."""
    if run.get("manual") or old.time == new.time:
        return False
    due = next_at(new, now, now, None, site)
    return due is not None and due - now < PUT_OFF_SECONDS


def _sunset_goes_on(old: SleepAutomation, new: SleepAutomation, run: dict[str, Any], now: float) -> dict[str, Any]:
    """A sunset under way when its settings are saved: the same lamps go on from where they are, to the new end over
    the new length. The save stops the bridge's own sunsets, so those are started again with the time left."""
    p = progress(run["from"], run["to"] - 60.0, now)
    lamps: dict[str, dict[str, Any]] = {}
    for light_id, was in run["lamps"].items():
        lamp = {k: v for k, v in was.items() if k not in ("todo", "missed")}
        if lamp["fx"]:
            lamp["todo"] = True
        elif not lamp.get("still"):
            here = sleep_values(p, lamp["b"], lamp["m"], old.end == "nightlight")
            lamp["b"], lamp["m"] = here["brightness"], here["mirek"]
        lamps[light_id] = lamp
    at = run.get("at", run["from"])
    return {
        "stage": "fade",
        "at": at,
        "from": now,
        "to": max(now + 60.0, at + new.fade_min * 60),
        "end": new.end,
        "manual": run.get("manual"),
        "targets": run.get("targets") or dump(old.targets),  # the lamps it was dimming
        "lamps": lamps,
    }


def _meant(auto: WakeAutomation | SleepAutomation, run: dict[str, Any]) -> AutoTargets:
    """Whom a fade is for: those it started with, where a save has changed them since."""
    targets = run.get("targets")
    return AutoTargets.model_validate(targets) if targets else auto.targets


def _unshown_first(values: dict[str, Values], lamps: list[LightOut]) -> dict[str, Values]:
    """The lamps that do not show it yet go first, so a second Play reaches those the first had no time for."""
    shows = {
        lamp["id"]
        for lamp in lamps
        if (wanted := values.get(lamp["id"])) is not None
        and lamp["on"] == wanted.get("on", lamp["on"])
        and not differs(lamp, wanted)
    }
    return dict(sorted(values.items(), key=lambda item: item[0] in shows))


def _turns_off(look: Look) -> bool:
    if isinstance(look, StateLook):
        return not look.state.on
    return isinstance(look, LightsLook) and not any(target.on for target in look.lights.values())


class Engine:
    def __init__(
        self,
        port: Port,
        now: float,
        site: Site | None,
        zones: dict[str, list[str]],
        used: int = 0,
        limit: int | None = None,
        reserve: int = 0,
    ) -> None:
        self.port = port
        self.now = now
        self.site = site
        self.zones = zones
        self._used = used  # Hue calls already made today
        self._limit = limit  # None: somebody is asking, no ceiling
        self._reserve = reserve  # calls above the ceiling, for switching lamps off and for timers only
        self._ending = False
        self._home: HomeState | None = None
        self._down: Exception | None = None  # the bridge did not answer: not asked again in this tick
        self._unreached: set[str] = set()  # lamps whose command was not taken

    # ---- Hue, counted -------------------------------------------------------------------------------
    def _ask(self, calls: int) -> None:
        if self._down is not None:
            raise self._down
        if self.port.backing_off():
            raise HueBusy
        ceiling = None if self._limit is None else self._limit + (self._reserve if self._ending else 0)
        if ceiling is not None and self._used + self.port.calls + calls > ceiling:
            raise Capped

    @contextmanager
    def _spare(self, ending: bool = True) -> Iterator[None]:
        """What is asked inside may use the reserve: the day's ceiling never keeps a lamp on."""
        before = self._ending
        self._ending = before or ending
        try:
            yield
        finally:
            self._ending = before

    @contextmanager
    def _reading(self) -> Iterator[None]:
        self._ask(1)
        try:
            yield
        except (HueDown, NotLinked) as exc:
            self._down = exc
            raise

    def _read(self) -> HomeState:
        if self._home is None:
            with self._reading():
                self._home = self.port.read()
        return self._home

    def _lamps(self, targets: AutoTargets) -> list[LightOut]:
        return resolve(self._read(), self.zones, targets)

    def _send(self, pairs: Pairs, must: bool = True, first: Pairs | None = None) -> set[str]:
        """The lamps that took their command. None at all: `HueDown`, so the event is tried again, unless not `must`.
        `first`: the lamps that go off. They are sent before the others, and one of them that answers does not make
        up for `pairs` that all refused."""
        first = first or []
        every = [*first, *pairs]
        if not every:
            return set()
        try:
            self._ask(len(every))
        except Capped:
            if first and pairs:  # the day's ceiling never keeps a lamp on: what goes off still does
                with self._spare():
                    self._send([], must=False, first=first)
            raise
        oks = self.port.send([cmd for _, cmd in every])
        if must and not any(oks[len(first) :] if pairs else oks):
            raise HueDown("commands failed")
        taken = {light_id for (ids, _), ok in zip(every, oks, strict=True) if ok for light_id in ids}
        self._unreached |= {light_id for ids, _ in every for light_id in ids} - taken
        return taken

    def _offs(self, auto: Automation, entry: Entry, key: float | str | None = None) -> Pairs:
        """The commands for the lamps that go off as `auto` starts. `key`: which start this is (`Entry.offed`)."""
        if not auto.targets.off_light_ids:
            return []
        was = entry.offed or {}
        return offs(self._read(), auto.targets, was.get("ids", ()) if key is not None and was.get("key") == key else ())

    # ---- looks ----------------------------------------------------------------------------------------
    def _look_values(self, look: Look, lamps: list[LightOut]) -> dict[str, Values]:
        wanted: dict[str, Values]
        if isinstance(look, StateLook):
            wanted = {lamp["id"]: dump(look.state) for lamp in lamps}
        elif isinstance(look, LightsLook):
            wanted = {light_id: dump(target) for light_id, target in look.lights.items()}
        else:
            wanted = self._scene(look) if lamps else {}
        return self._fitted(wanted, lamps)

    def _scene(self, look: HueSceneLook) -> dict[str, Values]:
        with self._reading():
            return self.port.scene(look.scene_id)

    @staticmethod
    def _fitted(wanted: dict[str, Values], lamps: list[LightOut]) -> dict[str, Values]:
        return {
            lamp["id"]: values
            for lamp in lamps
            if lamp["id"] in wanted and (values := fit(lamp, wanted[lamp["id"]])) is not None
        }

    def _apply(self, look: Look, targets: AutoTargets, transition_ms: int, first: Pairs) -> None:
        """`first`: the commands for the lamps that go off (`_offs`)."""
        if isinstance(look, HueSceneLook):
            wanted = self._part_of_scene(look, targets)
            if wanted is None:
                self._send([], must=False, first=first)
                self._ask(1)
                if not self.port.recall(look.scene_id, transition_ms):
                    raise HueDown("scene refused")
                return
            values = self._fitted(wanted, self._lamps(targets))
        else:
            values = self._look_values(look, self._lamps(targets))
        values = _unshown_first(values, self._lamps(targets))
        self._send(commands(self._read(), targets, values, transition_ms), first=first)

    def _part_of_scene(self, look: HueSceneLook, targets: AutoTargets) -> dict[str, Values] | None:
        """None: the bridge may play the scene, as every lamp in it is meant. Else what it sets, to send lamp by lamp:
        playing it would light lamps that are to go off or to be left alone."""
        if not targets.light_ids and not targets.off_light_ids:
            return None  # whole rooms: a scene is of one
        lamps = self._lamps(targets)
        if not lamps:
            return {}
        wanted = self._scene(look)
        return None if wanted.keys() <= {lamp["id"] for lamp in lamps} else wanted

    def _switch_off(self, targets: AutoTargets) -> None:
        values: dict[str, Values] = {lamp["id"]: {"on": False} for lamp in self._lamps(targets) if lamp["on"]}
        self._send(commands(self._read(), targets, values, DEFAULT_MS))

    # ---- one tick ---------------------------------------------------------------------------------------
    def tick(self, auto: Automation, entry: Entry) -> None:
        self._guard(entry, lambda: self._tick(auto, entry))

    def _guard(self, entry: Entry, work: Callable[[], None]) -> None:
        try:
            work()
        except HueBusy:
            entry.last_error = BUSY
        except HueDown:
            entry.last_error = DOWN
        except NotLinked:
            entry.last_error = NOT_LINKED
        except Capped:
            entry.last_error = CAPPED

    def _tick(self, auto: Automation, entry: Entry) -> None:
        if not auto.enabled:
            # Switched off: stop what it had started by itself. A run somebody pressed Play for goes on.
            if entry.run is not None and not entry.run.get("manual"):
                self.stop(auto, entry)
            elif entry.run is not None:
                self._advance(auto, entry)
            return
        if isinstance(auto, DayAutomation):
            self._day_when_due(auto, entry)
            return
        if entry.run is not None:
            self._advance(auto, entry)
        if isinstance(auto, TimerAutomation):
            return
        if entry.fired is None and entry.run is None:
            missed = missed_once(auto, self.now, entry.since, self.site)
            if missed is not None:
                entry.fired = missed  # done_for_good: not tomorrow instead
                if entry.last_error not in (DOWN, NOT_LINKED):
                    entry.last_error = MISSED
                return
        event = due(auto, self.now, entry.since, entry.fired, self.site)
        if event is not None:
            self._start(auto, entry, event.at)
            entry.fired = event.day

    def _did(self, entry: Entry) -> None:
        entry.last_run_at = self.now
        entry.last_error = None

    # ---- starting -------------------------------------------------------------------------------------
    def _start(self, auto: WakeAutomation | SleepAutomation | ScheduleAutomation, entry: Entry, at: float) -> None:
        """Begin the event set for `at`."""
        if isinstance(auto, WakeAutomation):
            self._start_wake(auto, entry, at)
        elif isinstance(auto, SleepAutomation):
            with self._spare():
                self._start_sleep(auto, entry, at)
        else:
            only_off = not auto.targets.group_ids and not auto.targets.light_ids
            with self._spare(only_off or _turns_off(auto.look)):
                self._apply(auto.look, auto.targets, auto.fade_min * 60_000 or DEFAULT_MS, self._offs(auto, entry, at))
            off_at = end_after(auto, at, self.site)
            entry.run = None if off_at is None else {"stage": "hold", "at": at, "offAt": off_at}
        self._did(entry)

    def _start_wake(self, auto: WakeAutomation, entry: Entry, at: float) -> None:
        off_at = _off_at(auto, at, self.site)
        end = max(at, self.now)
        fade_ms = min(EFFECT_MS_MAX, int((end - self.now) * 1000))
        lamps = self._lamps(auto.targets)
        pairs: list[tuple[list[str], LightCommand]] = []
        plain: dict[str, Values] = {}
        fx: set[str] = set()
        for lamp in lamps:
            if fade_ms >= 1000 and "sunrise" in lamp.get("timedEffects", []):
                fx.add(lamp["id"])
                values: Values = {"on": True, "timedEffect": {"name": "sunrise", "durationMs": fade_ms}}
                pairs.append(([lamp["id"]], command(lamp["id"], values, None)))
            elif fitted := fit(lamp, wake_values(0.0 if fade_ms else 1.0, auto.brightness, auto.mirek)):
                plain[lamp["id"]] = fitted
        if plain:  # a whole room that gets the same is one group command
            pairs.extend(commands(self._read(), auto.targets, plain, DEFAULT_MS))
        sent = self._send(pairs, first=self._offs(auto, entry, at))
        if fade_ms < 1000:
            entry.run = None if off_at is None else {"stage": "hold", "at": at, "offAt": off_at}
            return
        fading: dict[str, dict[str, Any]] = {}
        for light_id in sorted(fx | set(plain)):
            fading[light_id] = {"fx": light_id in fx}
            if light_id in plain and set(plain[light_id]) <= {"on"}:
                fading[light_id]["still"] = True  # a plug: nothing to fade
            if light_id not in sent:
                fading[light_id]["todo"] = True  # not reached in time: the next tick starts it
        entry.run = None  # it only switched lamps off
        if fading:
            entry.run = {"stage": "fade", "at": at, "from": self.now, "to": end, "offAt": off_at, "lamps": fading}

    def _start_sleep(self, auto: SleepAutomation, entry: Entry, at: float) -> None:
        end = max(self.now + 60.0, at + auto.fade_min * 60)
        fade_ms = min(EFFECT_MS_MAX, int((end - self.now) * 1000))
        lamps = [lamp for lamp in self._lamps(auto.targets) if lamp["on"]]  # it never switches a lamp on to dim it
        fading: dict[str, dict[str, Any]] = {}
        pairs: list[tuple[list[str], LightCommand]] = []
        for lamp in lamps:
            fx = "sunset" in lamp.get("timedEffects", [])
            if fx:
                values: Values = {"timedEffect": {"name": "sunset", "durationMs": fade_ms}}
                pairs.append(([lamp["id"]], command(lamp["id"], values, None)))
            fading[lamp["id"]] = {"fx": fx, "b": lamp["brightness"], "m": lamp["mirek"]}
            if not fx and not lamp["supports"]["dimming"] and not lamp["supports"]["ct"]:
                fading[lamp["id"]]["still"] = True
        first = self._offs(auto, entry, at)
        if pairs or first:
            # Where other lamps are dimmed step by step, sunsets that all refuse do not hold those back.
            stepped = any(not one["fx"] and not one.get("still") for one in fading.values())
            sent = self._send(pairs, must=not stepped, first=first)
            for light_id, one in fading.items():
                if one["fx"] and light_id not in sent:
                    one["todo"] = True
        entry.run = None
        if fading:
            entry.run = {"stage": "fade", "at": at, "from": self.now, "to": end, "end": auto.end, "lamps": fading}

    # ---- running ------------------------------------------------------------------------------------------
    def _advance(self, auto: Automation, entry: Entry) -> None:
        run = entry.run
        assert run is not None
        stage = run.get("stage")
        if stage == "fade" and isinstance(auto, WakeAutomation | SleepAutomation):
            # A sunset is closed a tick early, while its lamps are still on to take the nightlight.
            close = run["to"] - (60.0 if isinstance(auto, SleepAutomation) else 0.0)
            if self.now > run["to"] + LATE_SECONDS:
                entry.run = None
            elif self.now >= close:
                with self._spare():
                    self._finish(auto, run)
                off_at = run.get("offAt")
                entry.run = None
                if off_at is not None:
                    entry.run = {"stage": "hold", "at": run.get("at"), "offAt": off_at, "manual": run.get("manual")}
                self._did(entry)
            else:
                if self._catch_up(auto, run):
                    entry.last_error = None
                self._step(auto, entry, run, close)
        elif stage == "hold":
            if self.now >= run["offAt"]:
                if self.now - run["offAt"] <= LATE_SECONDS:
                    targets = run.get("targets")
                    with self._spare():
                        self._switch_off(AutoTargets.model_validate(targets) if targets else auto.targets)
                    self._did(entry)
                entry.run = None
        elif stage == "timer" and isinstance(auto, TimerAutomation):
            if self.now >= run["to"]:
                if self.now - run["to"] <= LATE_SECONDS:
                    with self._spare():
                        self._ring(auto, run)
                    self._did(entry)
                entry.run = None
        else:
            entry.run = None  # the automation changed its kind under the run

    def _catch_up(self, auto: WakeAutomation | SleepAutomation, run: dict[str, Any]) -> bool:
        """One more try for the lamps the first go did not reach. Whatever they answer, the fade goes on: one that
        refuses again stays in the run for its end. Sunrises and sunsets are started here, and a wake up's plugs are
        switched on; the other lamps are the step's that follows. False: there was nothing to try."""
        todo = {light_id for light_id, lamp in run["lamps"].items() if lamp.get("todo")}
        if not todo:
            return False
        wake = isinstance(auto, WakeAutomation)
        left_ms = max(1000, min(EFFECT_MS_MAX, int((run["to"] - self.now) * 1000)))
        pairs: list[tuple[list[str], LightCommand]] = []
        for lamp in self._lamps(_meant(auto, run)):
            if lamp["id"] in todo and run["lamps"][lamp["id"]]["fx"] and (wake or lamp["on"]):
                effect = {"name": "sunrise" if wake else "sunset", "durationMs": left_ms}
                values: Values = {"on": True, "timedEffect": effect} if wake else {"timedEffect": effect}
                pairs.append(([lamp["id"]], command(lamp["id"], values, None)))
            elif lamp["id"] in todo and wake and run["lamps"][lamp["id"]].get("still"):
                pairs.append(([lamp["id"]], command(lamp["id"], {"on": True}, None)))  # a plug: no step comes to it
        taken = self._send(pairs, must=False)
        for light_id in todo:
            del run["lamps"][light_id]["todo"]
            if light_id not in taken:
                run["lamps"][light_id]["missed"] = True
        return True

    def _step(self, auto: WakeAutomation | SleepAutomation, entry: Entry, run: dict[str, Any], close: float) -> None:
        """One step of a fade for the lamps without a timed effect. One somebody switched off is left alone."""
        if self.now < run.get("next", 0.0):
            return  # still on its way to the last step
        stepped = {light_id for light_id, lamp in run["lamps"].items() if not lamp["fx"] and not lamp.get("still")}
        if not stepped:
            return  # the lamps fade by themselves: Hue is not asked
        targets = _meant(auto, run)
        # A wake up lamp never reached yet is off because it was never switched on, not because somebody did.
        rising = isinstance(auto, WakeAutomation)
        lamps = [
            lamp
            for lamp in self._lamps(targets)
            if lamp["id"] in stepped and (lamp["on"] or (rising and run["lamps"][lamp["id"]].get("missed")))
        ]
        for gone in stepped - {lamp["id"] for lamp in lamps}:
            del run["lamps"][gone]
        until = min(self.now + STEP_SECONDS, close)
        p = progress(run["from"], close, until)
        values: dict[str, Values] = {}
        for lamp in lamps:
            if isinstance(auto, WakeAutomation):
                wanted = wake_values(p, auto.brightness, auto.mirek)
            else:
                start = run["lamps"][lamp["id"]]
                wanted = sleep_values(p, start["b"], start["m"], auto.end == "nightlight")
            if fitted := fit(lamp, wanted):
                values[lamp["id"]] = fitted
        # Only lamps that already refused are left: their no does not count as a silent bridge.
        must = any(not run["lamps"][light_id].get("missed") for light_id in values)
        for light_id in self._send(commands(self._read(), targets, values, int((until - self.now) * 1000)), must):
            run["lamps"][light_id].pop("missed", None)
        run["next"] = until - STEP_EARLY
        entry.last_error = None

    def _finish(self, auto: WakeAutomation | SleepAutomation, run: dict[str, Any]) -> None:
        values: dict[str, Values] = {}
        wake = isinstance(auto, WakeAutomation)
        targets = _meant(auto, run)
        for lamp in self._lamps(targets):
            mine = run["lamps"].get(lamp["id"])
            if mine is None or not (lamp["on"] or (wake and (mine.get("todo") or mine.get("missed")))):
                continue
            if isinstance(auto, WakeAutomation):
                wanted: Values = wake_values(1.0, auto.brightness, auto.mirek)
            elif auto.end == "nightlight":
                wanted = {"on": True, **NIGHTLIGHT}
            else:
                wanted = {"on": False}
            if fitted := fit(lamp, wanted):
                values[lamp["id"]] = fitted
        self._send(commands(self._read(), targets, values, DEFAULT_MS))

    def _ring(self, auto: TimerAutomation, run: dict[str, Any]) -> None:
        """The timer is up: one breath, then its look. A second try only applies the look."""
        if auto.flash and not run.get("breathed"):
            run["breathed"] = True  # first: whatever fails next, the lamps do not blink again
            breathe = [
                ([lamp["id"]], command(lamp["id"], {"alert": "breathe"}, None))
                for lamp in self._lamps(auto.targets)
                if lamp["on"]
            ]
            if breathe:
                self._send(breathe)
                self.port.sleep(BREATHE_SECONDS)
        self._apply(auto.look, auto.targets, DEFAULT_MS, self._offs(auto, Entry()))

    # ---- the day's light --------------------------------------------------------------------------------
    def _day_when_due(self, auto: DayAutomation, entry: Entry) -> None:
        """A bridge that does not answer is asked less and less often, not every minute."""
        if self.now < entry.retry - STEP_EARLY:
            return
        try:
            self._day(auto, entry)
        except (HueDown, NotLinked):
            entry.retry = self.now + DOWN_WAITS[min(entry.fails, len(DOWN_WAITS) - 1)]
            entry.fails += 1
            raise
        entry.fails, entry.retry = 0, 0.0

    def _day(self, auto: DayAutomation, entry: Entry, any_day: bool = False) -> None:
        """Set the lamps that are on to the step of this hour; never switch one on, or off but for those chosen to
        go off as the step begins; leave one somebody else changed until the next step, or until it was off and on
        again."""
        current = current_slot(auto, self.now, self.site, any_day)
        if current is None:
            entry.slot, entry.memory = None, {}
            return
        key, slot = current
        changed = key != entry.slot
        if not changed and self.now // DAY_CHECK_SECONDS == entry.checked // DAY_CHECK_SECONDS:
            return
        lamps = self._lamps(auto.targets)
        wanted = self._look_values(slot.look, lamps)
        fade_ms = slot.fade_min * 60_000 or DEFAULT_MS
        memory: dict[str, dict[str, Any]] = {}
        send: dict[str, Values] = {}
        for lamp in lamps:
            values = wanted.get(lamp["id"])
            if not lamp["on"] or not lamp["reachable"] or values is None or values.get("on") is False:
                continue
            values = {k: v for k, v in values.items() if k != "on"}
            if not values:
                continue
            old = entry.memory.get(lamp["id"])
            if old is None or old["slot"] != key:
                send[lamp["id"]] = values
                continue
            if not old["hands"] and self.now >= old["at"] + old["fade"] and differs(lamp, old["sent"]):
                old = {**old, "hands": True}
            memory[lamp["id"]] = old
        transition = fade_ms if changed else DEFAULT_MS
        send = _unshown_first(send, lamps)
        # A group command only where every lamp of the group gets the same: one that is off is never in `send`.
        first = self._offs(auto, entry, key) if changed else []
        taken = self._send(commands(self._read(), auto.targets, send, transition), first=first)
        for light_id in taken & send.keys():
            memory[light_id] = {
                "slot": key,
                "sent": send[light_id],
                "at": self.now,
                "fade": transition / 1000,
                "hands": False,
            }
        entry.memory, entry.slot, entry.checked = memory, key, self.now
        if taken:
            self._did(entry)
        else:
            entry.last_error = None

    # ---- play and stop --------------------------------------------------------------------------------
    def play(self, auto: Automation, entry: Entry) -> None:
        """Run: the first step now, so the lamps answer at once. Raises HueBusy, HueDown, NotLinked."""
        entry.offed = None  # somebody asks for it: a start of its own
        if isinstance(auto, TimerAutomation):
            entry.run = {"stage": "timer", "to": self.now + auto.minutes * 60}
            self._did(entry)
        elif isinstance(auto, DayAutomation):
            entry.slot, entry.memory = None, {}
            self._day(auto, entry, any_day=True)
        else:
            at = self.now + auto.fade_min * 60 if isinstance(auto, WakeAutomation) else self.now
            self._start(auto, entry, at)
        if entry.run is not None:
            entry.run["manual"] = True
        # A sunrise or sunset is carried on by the worker; a look or the day's step is not sent again soon: say so.
        if self._unreached and isinstance(auto, ScheduleAutomation | DayAutomation):
            entry.last_error = PART

    def stop(self, auto: Automation, entry: Entry) -> None:
        """End the fade, the sunrise or the countdown. Nothing is switched off. Raises HueBusy, HueDown,
        NotLinked."""
        run = entry.run
        if run is not None and run.get("stage") == "fade":
            effects = [light_id for light_id, lamp in run.get("lamps", {}).items() if lamp.get("fx")]
            values: Values = {"timedEffect": {"name": "no_effect"}}
            self._send([([light_id], command(light_id, values, None)) for light_id in effects])
        entry.run = None
        entry.last_error = None
