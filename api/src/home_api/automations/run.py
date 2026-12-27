"""One automation at one moment: what to send and what to remember (docs/HUE.md "Automations on the server").

Hue is reached only through a `Port` (automations/hue_port.py), so the tests never touch it, and only when something
is due or running. Nothing here makes or edits anything on the bridge: it sends the same commands the app does.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any, Protocol

from home_api.automations.model import LATE_SECONDS, current_slot, due, end_after, next_at
from home_api.automations.steps import (
    NIGHTLIGHT,
    Values,
    command,
    commands,
    differs,
    fit,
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

DAY_CHECK_SECONDS = 300.0  # a day automation between its steps looks this often
STEP_MS = 60_000  # a fade without a timed effect: one step a tick
DEFAULT_MS = 400
EFFECT_MS_MAX = 3_600_000
BREATHE_SECONDS = 1.5  # one breath, before the timer's look

BUSY = "Hue was busy, so this had to wait."
DOWN = "Hue didn't answer. Check that the bridge has power and internet."
NOT_LINKED = "Hue isn't connected."
CAPPED = "Lumen has asked Hue enough for today. It starts again after midnight (UTC)."

Look = StateLook | LightsLook | HueSceneLook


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
            "lastRunAt": self.last_run_at,
            "lastError": self.last_error,
        }

    @staticmethod
    def from_json(doc: Any) -> Entry:
        if not isinstance(doc, dict):
            return Entry()
        run, memory = doc.get("run"), doc.get("memory")
        return Entry(
            since=float(doc.get("since") or 0.0),
            stamp=float(doc.get("stamp") or 0.0),
            fired=doc.get("fired"),
            run=dict(run) if isinstance(run, dict) else None,
            memory=dict(memory) if isinstance(memory, dict) else {},
            slot=doc.get("slot"),
            checked=float(doc.get("checked") or 0.0),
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


class Engine:
    def __init__(
        self,
        port: Port,
        now: float,
        site: Site | None,
        zones: dict[str, list[str]],
        used: int = 0,
        limit: int | None = None,
    ) -> None:
        self.port = port
        self.now = now
        self.site = site
        self.zones = zones
        self._used = used  # Hue calls already made today
        self._limit = limit  # None: somebody is asking, no ceiling
        self._home: HomeState | None = None

    # ---- Hue, counted -------------------------------------------------------------------------------
    def _ask(self, calls: int) -> None:
        if self.port.backing_off():
            raise HueBusy
        if self._limit is not None and self._used + self.port.calls + calls > self._limit:
            raise Capped

    def _read(self) -> HomeState:
        if self._home is None:
            self._ask(1)
            self._home = self.port.read()
        return self._home

    def _lamps(self, targets: AutoTargets) -> list[LightOut]:
        return resolve(self._read(), self.zones, targets)

    def _send(self, pairs: list[tuple[list[str], LightCommand]]) -> set[str]:
        """The lamps that took their command. None at all: `HueDown`, so the event is tried again."""
        if not pairs:
            return set()
        self._ask(len(pairs))
        oks = self.port.send([cmd for _, cmd in pairs])
        if not any(oks):
            raise HueDown("commands failed")
        return {light_id for (ids, _), ok in zip(pairs, oks, strict=True) if ok for light_id in ids}

    # ---- looks ----------------------------------------------------------------------------------------
    def _look_values(self, look: Look, lamps: list[LightOut]) -> dict[str, Values]:
        wanted: dict[str, Values]
        if isinstance(look, StateLook):
            wanted = {lamp["id"]: dump(look.state) for lamp in lamps}
        elif isinstance(look, LightsLook):
            wanted = {light_id: dump(target) for light_id, target in look.lights.items()}
        else:
            self._ask(1)
            wanted = self.port.scene(look.scene_id)
        return {
            lamp["id"]: values
            for lamp in lamps
            if lamp["id"] in wanted and (values := fit(lamp, wanted[lamp["id"]])) is not None
        }

    def _apply(self, look: Look, targets: AutoTargets, transition_ms: int) -> None:
        if isinstance(look, HueSceneLook):
            self._ask(1)
            if not self.port.recall(look.scene_id, transition_ms):
                raise HueDown("scene refused")
            return
        values = self._look_values(look, self._lamps(targets))
        self._send(commands(self._read(), targets, values, transition_ms))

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
            self._day(auto, entry)
            return
        if entry.run is not None:
            self._advance(auto, entry)
        if isinstance(auto, TimerAutomation):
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
            self._start_sleep(auto, entry, at)
        else:
            self._apply(auto.look, auto.targets, auto.fade_min * 60_000 or DEFAULT_MS)
            off_at = end_after(auto, at, self.site)
            entry.run = None if off_at is None else {"stage": "hold", "offAt": off_at}
        self._did(entry)

    def _start_wake(self, auto: WakeAutomation, entry: Entry, at: float) -> None:
        off_at = None if auto.off_after_min is None else at + auto.off_after_min * 60
        end = max(at, self.now)
        fade_ms = min(EFFECT_MS_MAX, int((end - self.now) * 1000))
        lamps = self._lamps(auto.targets)
        pairs: list[tuple[list[str], LightCommand]] = []
        fx: set[str] = set()
        for lamp in lamps:
            if fade_ms >= 1000 and "sunrise" in lamp.get("timedEffects", []):
                fx.add(lamp["id"])
                values: Values | None = {"on": True, "timedEffect": {"name": "sunrise", "durationMs": fade_ms}}
                transition = None
            else:
                p = 0.0 if fade_ms else 1.0
                values = fit(lamp, wake_values(p, auto.brightness, auto.mirek))
                transition = DEFAULT_MS
            if values:
                pairs.append(([lamp["id"]], command(lamp["id"], values, transition)))
        sent = self._send(pairs)
        if fade_ms < 1000:
            entry.run = None if off_at is None else {"stage": "hold", "offAt": off_at}
            return
        entry.run = {
            "stage": "fade",
            "from": self.now,
            "to": end,
            "offAt": off_at,
            "lamps": {light_id: {"fx": light_id in fx} for light_id in sorted(sent)},
        }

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
        if pairs:
            self._send(pairs)
        entry.run = None
        if fading:
            entry.run = {"stage": "fade", "from": self.now, "to": end, "end": auto.end, "lamps": fading}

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
                self._finish(auto, run)
                off_at = run.get("offAt")
                entry.run = None if off_at is None else {"stage": "hold", "offAt": off_at, "manual": run.get("manual")}
                self._did(entry)
            else:
                self._step(auto, entry, run)
        elif stage == "hold":
            if self.now >= run["offAt"]:
                if self.now - run["offAt"] <= LATE_SECONDS:
                    self._switch_off(auto.targets)
                    self._did(entry)
                entry.run = None
        elif stage == "timer" and isinstance(auto, TimerAutomation):
            if self.now >= run["to"]:
                if self.now - run["to"] <= LATE_SECONDS:
                    self._ring(auto)
                    self._did(entry)
                entry.run = None
        else:
            entry.run = None  # the automation changed its kind under the run

    def _still_on(self, auto: WakeAutomation | SleepAutomation, ids: set[str]) -> list[LightOut]:
        return [lamp for lamp in self._lamps(auto.targets) if lamp["id"] in ids and lamp["on"]]

    def _step(self, auto: WakeAutomation | SleepAutomation, entry: Entry, run: dict[str, Any]) -> None:
        """One step of a fade for the lamps without a timed effect. One somebody switched off is left alone."""
        stepped = {light_id for light_id, lamp in run["lamps"].items() if not lamp["fx"]}
        if not stepped:
            return  # the lamps fade by themselves: Hue is not asked
        lamps = self._still_on(auto, stepped)
        for gone in stepped - {lamp["id"] for lamp in lamps}:
            del run["lamps"][gone]
        p = progress(run["from"], run["to"], self.now + STEP_MS / 1000)
        values: dict[str, Values] = {}
        for lamp in lamps:
            if isinstance(auto, WakeAutomation):
                wanted = wake_values(p, auto.brightness, auto.mirek)
            else:
                start = run["lamps"][lamp["id"]]
                wanted = sleep_values(p, start["b"], start["m"], auto.end == "nightlight")
            if fitted := fit(lamp, wanted):
                values[lamp["id"]] = fitted
        transition = min(STEP_MS, int((run["to"] - self.now) * 1000))
        self._send(commands(self._read(), None, values, transition))
        entry.last_error = None

    def _finish(self, auto: WakeAutomation | SleepAutomation, run: dict[str, Any]) -> None:
        values: dict[str, Values] = {}
        for lamp in self._still_on(auto, set(run["lamps"])):
            if isinstance(auto, WakeAutomation):
                wanted: Values = wake_values(1.0, auto.brightness, auto.mirek)
            elif auto.end == "nightlight":
                wanted = {"on": True, **NIGHTLIGHT}
            else:
                wanted = {"on": False}
            if fitted := fit(lamp, wanted):
                values[lamp["id"]] = fitted
        self._send(commands(self._read(), auto.targets, values, DEFAULT_MS))

    def _ring(self, auto: TimerAutomation) -> None:
        """The timer is up: one breath, then its look."""
        if auto.flash:
            breathe = [
                ([lamp["id"]], command(lamp["id"], {"alert": "breathe"}, None))
                for lamp in self._lamps(auto.targets)
                if lamp["on"]
            ]
            if breathe:
                self._send(breathe)
                self.port.sleep(BREATHE_SECONDS)
        self._apply(auto.look, auto.targets, DEFAULT_MS)

    # ---- the day's light --------------------------------------------------------------------------------
    def _day(self, auto: DayAutomation, entry: Entry, any_day: bool = False) -> None:
        """Set the lamps that are on to the step of this hour; never switch one on or off; leave one somebody else
        changed until the next step, or until it was off and on again."""
        current = current_slot(auto, self.now, self.site, any_day)
        if current is None:
            entry.slot, entry.memory = None, {}
            return
        key, slot = current
        changed = key != entry.slot
        if not changed and self.now - entry.checked < DAY_CHECK_SECONDS:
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
        # Lamp by lamp: a group command would not leave out the lamps that are off.
        taken = self._send(commands(self._read(), None, send, transition))
        for light_id in taken:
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
