"""The automations engine and the worker's tick (docs/HUE.md "Automations on the server"), against a made-up port:
no test talks to Hue, mocked or not."""

from __future__ import annotations

from typing import Any

import pytest

from home_api.automations.run import (
    BUSY,
    CAPPED,
    DOWN,
    MISSED,
    PART,
    Engine,
    Entry,
    done_for_good,
    saved_again,
    state_of,
)
from home_api.automations.worker import DAILY_HUE_CALLS, ENDING_HUE_CALLS, run_home
from home_api.daylight.worker import HueBusy, HueDown, daylight_due
from home_api.models import LightCommand
from home_api.services import Services

from .conftest import USER, FakeClock, call, event
from .test_automation_model import home, lamp, make, ts


class FakePort:
    """A home of made-up lamps that does what it is told."""

    def __init__(self, *lamps: Any) -> None:
        self.state = home(*lamps)
        self.sent: list[dict[str, Any]] = []
        self.recalled: list[tuple[str, int]] = []
        self.slept: list[float] = []
        self.calls = 0
        self.busy = False

    def backing_off(self) -> bool:
        return self.busy

    def read(self) -> Any:
        if self.busy:
            raise HueBusy
        self.calls += 1
        return {**self.state, "lights": [dict(x) for x in self.state["lights"]]}

    def scene(self, scene_id: str) -> dict[str, Any]:
        return {"a": {"on": True, "brightness": 10}}

    def send(self, commands: list[LightCommand]) -> list[bool]:
        for cmd in commands:
            self.calls += 1
            values = cmd.model_dump(by_alias=True, exclude_none=True, exclude={"target"})
            self.sent.append({"to": cmd.target.id, **values})
            for one in self.state["lights"]:
                if cmd.target.type == "grouped_light" or one["id"] == cmd.target.id:
                    one.update({k: v for k, v in values.items() if k in ("on", "brightness", "mirek")})
        return [True] * len(commands)

    def recall(self, scene_id: str, transition_ms: int) -> bool:
        self.calls += 1
        self.recalled.append((scene_id, transition_ms))
        return True

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)


def engine(port: FakePort, now: float, **extra: Any) -> Engine:
    return Engine(port, now, None, {}, **extra)


def test_a_wake_up_uses_the_sunrise_of_a_lamp_that_has_one_and_steps_the_others() -> None:
    port = FakePort(lamp("a", on=False, timedEffects=["sunrise"]), lamp("b", on=False))
    wake, entry = make("wake", days=["mon"], offAfterMin=60), Entry()
    engine(port, ts(3, 2, 6, 30)).tick(wake, entry)
    first = {c["to"]: c for c in port.sent}
    assert first["a"]["timedEffect"] == {"name": "sunrise", "durationMs": 1_800_000}
    assert first["b"] == {"to": "b", "on": True, "brightness": 1.0, "mirek": 400, "transitionMs": 400}
    assert entry.fired == "2026-03-02" and entry.run is not None

    port.sent.clear()
    engine(port, ts(3, 2, 6, 45)).tick(wake, entry)
    assert [c["to"] for c in port.sent] == ["b"]  # the other rises by itself
    assert 53 < port.sent[0]["brightness"] < 55  # where it is to be in five minutes
    assert port.sent[0]["transitionMs"] == 300_000  # and it fades all the way there

    port.sent.clear()
    engine(port, ts(3, 2, 7)).tick(wake, entry)
    assert [(c["to"], c["brightness"]) for c in port.sent] == [("all", 80.0)]  # one command for the home
    assert entry.run == {"stage": "hold", "at": ts(3, 2, 7), "offAt": ts(3, 2, 8), "manual": None}

    port.sent.clear()
    engine(port, ts(3, 2, 8)).tick(wake, entry)
    assert port.sent == [{"to": "all", "on": False, "transitionMs": 400}]
    assert entry.run is None


def test_a_lamp_switched_off_during_a_wake_up_stays_off() -> None:
    port = FakePort(lamp("a", on=False), lamp("b", on=False))
    wake, entry = make("wake"), Entry()
    engine(port, ts(3, 2, 6, 30)).tick(wake, entry)
    port.state["lights"][0]["on"] = False
    port.sent.clear()
    engine(port, ts(3, 2, 6, 40)).tick(wake, entry)
    engine(port, ts(3, 2, 7)).tick(wake, entry)
    assert {c["to"] for c in port.sent} == {"b"}


def test_going_to_sleep_never_switches_a_lamp_on() -> None:
    port = FakePort(lamp("a", brightness=60.0), lamp("b", on=False))
    sleep, entry = make("sleep", end="nightlight"), Entry()
    engine(port, ts(3, 2, 23)).tick(sleep, entry)
    engine(port, ts(3, 2, 23, 15)).tick(sleep, entry)
    engine(port, ts(3, 2, 23, 29)).tick(sleep, entry)  # closed a tick early
    assert {c["to"] for c in port.sent} == {"a"}
    assert port.sent[-1]["brightness"] == 5.0 and port.sent[-1]["mirek"] == 400
    assert entry.run is None
    assert done_for_good(sleep, entry)  # no days: once


def test_a_schedule_switches_on_and_off_again() -> None:
    port = FakePort(lamp("a", on=False))
    schedule, entry = make("schedule", end={"at": "clock", "time": "19:00"}, fadeMin=5), Entry()
    engine(port, ts(3, 2, 18)).tick(schedule, entry)
    assert port.sent == [{"to": "a", "on": True, "transitionMs": 300_000}]
    assert not done_for_good(schedule, entry)
    engine(port, ts(3, 2, 19)).tick(schedule, entry)
    assert port.sent[-1]["on"] is False
    assert done_for_good(schedule, entry)


def test_a_hue_scene_is_recalled() -> None:
    port = FakePort(lamp("a"))
    schedule = make("schedule", look={"kind": "hueScene", "sceneId": "s9"})
    engine(port, ts(3, 2, 18)).tick(schedule, Entry())
    assert port.recalled == [("s9", 400)] and port.sent == []


def test_a_timer_counts_breathes_once_and_applies_its_look() -> None:
    port = FakePort(lamp("a"))
    timer, entry = make("timer"), Entry()
    engine(port, ts(3, 2, 12)).play(timer, entry)
    assert port.calls == 0  # counting asks nothing of Hue
    assert state_of(timer, entry, ts(3, 2, 12), None)["endsAt"] == "2026-03-02T11:05:00.000Z"
    engine(port, ts(3, 2, 12, 4)).tick(timer, entry)
    assert port.calls == 0
    engine(port, ts(3, 2, 12, 5)).tick(timer, entry)
    assert [c.get("alert") for c in port.sent] == ["breathe", None]
    assert port.sent[-1]["on"] is False and port.slept == [1.5]
    assert entry.run is None


def test_the_days_light_leaves_alone_what_somebody_else_changed() -> None:
    port = FakePort(lamp("a"), lamp("b", on=False))
    look = {"kind": "state", "state": {"on": True, "brightness": 70}}
    slots = [{"time": {"at": "clock", "time": t}, "look": look, "fadeMin": 0} for t in ("07:00", "20:00")]
    day, entry = make("day", slots=slots), Entry()
    engine(port, ts(3, 2, 12)).tick(day, entry)
    assert port.sent == [{"to": "a", "brightness": 70.0, "transitionMs": 400}]  # never on or off

    engine(port, ts(3, 2, 12, 1)).tick(day, entry)
    assert port.calls == 2  # nothing is asked between the five-minute looks
    port.state["lights"][0]["brightness"] = 20.0
    port.sent.clear()
    engine(port, ts(3, 2, 12, 6)).tick(day, entry)
    assert port.sent == [] and entry.memory["a"]["hands"] is True
    engine(port, ts(3, 2, 20)).tick(day, entry)  # the next step takes it back
    assert port.sent == [{"to": "a", "brightness": 70.0, "transitionMs": 400}]

    port.state["lights"][1]["on"] = True
    port.sent.clear()
    engine(port, ts(3, 2, 20, 6)).tick(day, entry)
    assert [c["to"] for c in port.sent] == ["b"]


def test_busy_is_tried_again_and_the_day_has_a_ceiling() -> None:
    port = FakePort(lamp("a", on=False))
    wake, entry = make("wake"), Entry()
    port.busy = True
    engine(port, ts(3, 2, 6, 30)).tick(wake, entry)
    assert entry.fired is None and entry.last_error == BUSY
    port.busy = False
    engine(port, ts(3, 2, 6, 31), used=600, limit=600).tick(wake, entry)
    assert entry.last_error == CAPPED and port.calls == 0
    engine(port, ts(3, 2, 6, 32), used=0, limit=600).tick(wake, entry)
    assert entry.fired == "2026-03-02" and entry.last_error is None


def test_stop_ends_the_sunrise_and_switches_nothing_off() -> None:
    port = FakePort(lamp("a", on=False, timedEffects=["sunrise"]))
    wake, entry = make("wake", enabled=False), Entry()
    engine(port, ts(3, 2, 12)).play(wake, entry)
    assert entry.run is not None and entry.run["manual"] is True
    engine(port, ts(3, 2, 12, 1)).tick(wake, entry)
    assert entry.run is not None  # switched off, but Play was pressed
    port.sent.clear()
    engine(port, ts(3, 2, 12, 2)).stop(wake, entry)
    assert port.sent == [{"to": "a", "timedEffect": {"name": "no_effect"}}]
    assert entry.run is None


# ---- what a day costs, and what it may never cost -------------------------------------------------------------


def minutes(port: FakePort, auto: Any, entry: Entry, start: float, count: int, used: int = 0) -> int:
    """The worker's round, one tick a minute, with its real ceiling and reserve. The Hue calls made."""
    before = port.calls
    for minute in range(count):
        port.calls = 0
        e = engine(port, start + minute * 60, used=used, limit=DAILY_HUE_CALLS, reserve=ENDING_HUE_CALLS)
        e.tick(auto, entry)
        used += port.calls
    total, port.calls = used, before
    return total


def many(count: int, **extra: Any) -> FakePort:
    """Lamps with no timed effect, each at its own brightness: nothing can be grouped."""
    return FakePort(*[lamp(f"l{i}", brightness=30.0 + i, **extra) for i in range(count)])


@pytest.mark.parametrize(("lamps", "fade"), [(20, 30), (12, 60), (30, 20)])
def test_a_long_fade_is_cheap_and_ends_with_the_lamps_off(lamps: int, fade: int) -> None:
    port, entry = many(lamps), Entry()
    sleep = make("sleep", fadeMin=fade)
    used = minutes(port, sleep, entry, ts(3, 2, 23), fade + 12)
    assert used <= 200
    assert not any(x["on"] for x in port.state["lights"]) and entry.run is None and entry.last_error is None


def test_a_whole_room_that_gets_the_same_is_one_command() -> None:
    port = FakePort(*[lamp(f"l{i}", on=False) for i in range(20)])
    wake, entry = make("wake"), Entry()
    used = minutes(port, wake, entry, ts(3, 2, 6, 30), 42)
    assert {c["to"] for c in port.sent} == {"all"}
    assert used <= 16  # a half-hour wake up of 20 lamps: the start, five steps and the end, each one read and one send


def test_a_plug_is_not_switched_on_again_and_again() -> None:
    plug = lamp("p", on=False, supports={"dimming": False, "ct": False, "color": False})
    port, entry = FakePort(plug), Entry()
    minutes(port, make("wake"), entry, ts(3, 2, 6, 30), 30)
    assert len(port.sent) == 1 and port.calls == 0


def test_the_ceiling_never_keeps_a_lamp_on() -> None:
    port = FakePort(lamp("a", on=False))
    schedule, entry = make("schedule", end={"at": "clock", "time": "19:00"}), Entry()
    engine(port, ts(3, 2, 18)).tick(schedule, entry)
    full = {"used": DAILY_HUE_CALLS, "limit": DAILY_HUE_CALLS, "reserve": ENDING_HUE_CALLS}
    engine(port, ts(3, 2, 19), **full).tick(schedule, entry)
    assert port.sent[-1]["on"] is False and entry.run is None

    port.state["lights"][0]["on"] = True
    timer, rung = make("timer", flash=False), Entry(run={"stage": "timer", "to": ts(3, 2, 20)})
    engine(port, ts(3, 2, 20), **full).tick(timer, rung)
    assert port.sent[-1]["on"] is False and rung.run is None

    fading, night = make("sleep"), Entry()
    port.state["lights"][0]["on"] = True
    engine(port, ts(3, 2, 23), **full).tick(fading, night)
    port.sent.clear()
    engine(port, ts(3, 2, 23, 10), **full).tick(fading, night)
    assert night.last_error == CAPPED and port.sent == []  # the steps wait
    engine(port, ts(3, 2, 23, 29), **full).tick(fading, night)
    assert port.sent[-1]["on"] is False and night.run is None  # the end does not

    on = make("schedule", time={"at": "clock", "time": "18:00"})
    late = Entry()
    engine(port, ts(3, 3, 18), **full).tick(on, late)
    assert late.last_error == CAPPED  # switching on is routine
    gone = {"used": DAILY_HUE_CALLS + ENDING_HUE_CALLS, "limit": DAILY_HUE_CALLS, "reserve": ENDING_HUE_CALLS}
    hold = Entry(run={"stage": "hold", "offAt": ts(3, 3, 19)})
    engine(port, ts(3, 3, 19), **gone).tick(on, hold)
    assert hold.last_error == CAPPED  # the reserve has an end too


class Unplugged(FakePort):
    """A bridge that never answers: the call is made and counted, then fails."""

    down = True

    def read(self) -> Any:
        if not self.down:
            return super().read()
        self.calls += 1
        raise HueDown("stale")


def day_light(**extra: Any) -> Any:
    look = {"kind": "state", "state": {"on": True, "brightness": 70}}
    slots = [{"time": {"at": "clock", "time": t}, "look": look, "fadeMin": 0} for t in ("07:00", "20:00")]
    return make("day", slots=slots, **extra)


def test_a_bridge_off_for_a_whole_day_is_asked_less_and_less() -> None:
    port, entry = Unplugged(lamp("a")), Entry()
    day = day_light()
    used = minutes(port, day, entry, ts(3, 2, 8), 1440)
    assert used <= 60 and entry.last_error == DOWN
    port.down = False
    minutes(port, day, entry, ts(3, 3, 8), 31)  # within half an hour of the bridge coming back
    assert port.sent and entry.fails == 0 and entry.last_error is None


def test_one_tick_asks_a_silent_bridge_once() -> None:
    port = Unplugged(lamp("a"))
    e = engine(port, ts(3, 2, 12))
    for _ in range(5):
        entry = Entry()
        e.tick(day_light(), entry)
        assert entry.last_error == DOWN
    assert port.calls == 1


def test_a_once_automation_that_could_not_run_does_not_run_tomorrow() -> None:
    port = Unplugged(lamp("a", on=False))
    wake, entry = make("wake"), Entry(since=ts(3, 1, 20))
    minutes(port, wake, entry, ts(3, 2, 6, 30), 45)
    assert entry.fired == "2026-03-02" and entry.last_error == DOWN and done_for_good(wake, entry)

    port = FakePort(lamp("a", on=False))  # the worker did not run at all
    entry = Entry(since=ts(3, 1, 20))
    engine(port, ts(3, 3, 6, 30)).tick(wake, entry)
    assert port.sent == [] and entry.last_error == MISSED and done_for_good(wake, entry)

    entry = Entry(since=ts(3, 2, 12))  # saved after today's time: tomorrow is its time
    engine(port, ts(3, 3, 6, 30)).tick(wake, entry)
    assert entry.fired == "2026-03-03" and port.sent


def test_a_timer_that_has_to_try_again_does_not_blink_again() -> None:
    class Refuses(FakePort):
        def send(self, commands: list[LightCommand]) -> list[bool]:
            ok = super().send(commands)
            return ok if commands[0].alert else [False] * len(commands)

    port = Refuses(lamp("a"))
    timer, entry = make("timer"), Entry(run={"stage": "timer", "to": ts(3, 2, 12)})
    for minute in range(12):
        engine(port, ts(3, 2, 12, minute)).tick(timer, entry)
    assert [c.get("alert") for c in port.sent].count("breathe") == 1
    assert len(port.sent) > 2  # the look itself was tried again


def test_lamps_not_reached_in_time_are_started_by_the_next_tick() -> None:
    class Slow(FakePort):
        reach = 1

        def send(self, commands: list[LightCommand]) -> list[bool]:
            done = super().send(commands[: self.reach])
            return done + [False] * (len(commands) - len(done))

    port = Slow(*[lamp(i, on=False, timedEffects=["sunrise"]) for i in "abc"])
    wake, entry = make("wake", enabled=False), Entry()
    engine(port, ts(3, 2, 12)).play(wake, entry)
    assert entry.run is not None and sorted(entry.run["lamps"]) == ["a", "b", "c"]
    port.reach = 9
    port.sent.clear()
    engine(port, ts(3, 2, 12, 1)).tick(wake, entry)
    assert [(c["to"], c["timedEffect"]["name"]) for c in port.sent] == [("b", "sunrise"), ("c", "sunrise")]
    assert not any(one.get("todo") for one in entry.run["lamps"].values())
    port.sent.clear()
    engine(port, ts(3, 2, 12, 2)).tick(wake, entry)
    assert port.sent == []  # they rise by themselves


class Refuses(FakePort):
    """Lamp 'a' answers every command with an error."""

    def send(self, commands: list[LightCommand]) -> list[bool]:
        done = super().send([c for c in commands if c.target.id != "a"])
        oks = iter(done)
        return [c.target.id != "a" and next(oks) for c in commands]


def night(**extra: Any) -> Any:
    return make("sleep", fadeMin=30, time={"at": "clock", "time": "23:00"}, **extra)


def test_one_lamp_that_refuses_does_not_freeze_the_others() -> None:
    port = Refuses(
        lamp("a", on=False, timedEffects=["sunrise"]), lamp("b", on=False), lamp("c", on=False, brightness=9)
    )
    wake, entry = make("wake"), Entry()
    seen = []
    for minute in range(31):
        engine(port, ts(3, 2, 6, 30 + minute) if minute < 30 else ts(3, 2, 7)).tick(wake, entry)
        seen.append(port.state["lights"][1]["brightness"])
        assert entry.last_error is None
    assert seen[1] < seen[6] < seen[11] < seen[30] == 80.0  # it rose step by step

    # Sunsets that all refuse do not hold back the lamps dimmed step by step.
    port = Refuses(lamp("a", timedEffects=["sunset"]), lamp("b", brightness=80))
    entry = Entry()
    engine(port, ts(3, 2, 23)).tick(night(), entry)
    engine(port, ts(3, 2, 23, 1)).tick(night(), entry)
    assert entry.fired == "2026-03-02" and port.state["lights"][1]["brightness"] < 80


def test_a_lamp_that_misses_both_tries_is_still_part_of_the_end() -> None:
    class Flaky(FakePort):
        skip: tuple[str, ...] = ()

        def send(self, commands: list[LightCommand]) -> list[bool]:
            oks = iter(super().send([c for c in commands if c.target.id not in self.skip]))
            return [c.target.id not in self.skip and next(oks) for c in commands]

    port = Flaky(*[lamp(i, timedEffects=["sunset"]) for i in "abc"])
    entry = Entry()
    port.skip = ("b", "c")
    engine(port, ts(3, 2, 23)).tick(night(), entry)
    port.skip = ("c",)
    engine(port, ts(3, 2, 23, 1)).tick(night(), entry)
    port.skip = ()
    assert entry.run is not None and sorted(entry.run["lamps"]) == ["a", "b", "c"]
    engine(port, ts(3, 2, 23, 29)).tick(night(), entry)
    assert not any(x["on"] for x in port.state["lights"])

    for fx in (["sunrise"], []):  # a wake up gives it its light too
        port = Flaky(lamp("a", on=False, timedEffects=fx), lamp("b", on=False, timedEffects=["sunrise"]))
        wake, entry = make("wake"), Entry()
        port.skip = ("a",)
        engine(port, ts(3, 2, 6, 30)).tick(wake, entry)
        engine(port, ts(3, 2, 6, 31)).tick(wake, entry)
        port.skip = ()
        engine(port, ts(3, 2, 7)).tick(wake, entry)
        assert port.state["lights"][0]["on"] and port.state["lights"][0]["brightness"] == 80.0


@pytest.mark.parametrize("extra", [{"fadeMin": 45}, {"end": "nightlight"}, {"targets": {"lightIds": ["z"]}}])
def test_a_sunset_changed_while_it_runs_goes_on(extra: dict[str, Any]) -> None:
    port = FakePort(lamp("a", timedEffects=["sunset"]), lamp("b", brightness=80))
    old, entry = night(), Entry(since=ts(3, 1, 12))
    engine(port, ts(3, 2, 23)).tick(old, entry)
    engine(port, ts(3, 2, 23, 5)).tick(old, entry)
    dimmed = port.state["lights"][1]["brightness"]
    targets = (
        {"groupIds": [], **extra.get("targets", {})} if "targets" in extra else {"groupIds": ["home"], "lightIds": []}
    )
    new = make("sleep", **{"fadeMin": 30, **extra, "targets": targets, "time": {"at": "clock", "time": "23:00"}})
    goes_on, saved = saved_again(old, new, entry, ts(3, 2, 23, 10), None)
    assert not goes_on and saved.run is not None and saved.fired == entry.fired
    port.sent.clear()
    engine(port, ts(3, 2, 23, 11)).tick(new, saved)
    sent = {c["to"]: c for c in port.sent}
    assert sent["a"]["timedEffect"]["name"] == "sunset" and sent["b"]["brightness"] < dimmed  # never brighter again
    for minute in range(12, 60):
        engine(port, ts(3, 2, 23, minute)).tick(new, saved)
    ends = [(x["on"], x["brightness"]) for x in port.state["lights"]]
    assert ends == ([(True, 5.0)] * 2 if extra.get("end") == "nightlight" else [(False, x[1]) for x in ends])
    assert saved.run is None


def test_a_plug_that_misses_the_first_command_of_a_wake_up_is_switched_on_at_the_next_tick() -> None:
    class Once(FakePort):
        refused = False

        def send(self, commands: list[LightCommand]) -> list[bool]:
            if not self.refused and any(c.target.id == "p" for c in commands):
                self.refused = True
                done = super().send([c for c in commands if c.target.id != "p"])
                oks = iter(done)
                return [c.target.id != "p" and next(oks) for c in commands]
            return super().send(commands)

    plug = lamp("p", on=False, supports={"dimming": False, "ct": False, "color": False})
    port = Once(lamp("a", on=False), plug)
    wake, entry = make("wake"), Entry(since=ts(3, 1, 20))
    engine(port, ts(3, 2, 6, 30)).tick(wake, entry)
    assert not port.state["lights"][1]["on"]
    engine(port, ts(3, 2, 6, 31)).tick(wake, entry)
    assert port.state["lights"][1]["on"]


def test_a_sunset_moved_to_later_tonight_waits_and_one_moved_earlier_goes_on() -> None:
    port = FakePort(lamp("a", timedEffects=["sunset"]), lamp("b", brightness=80))
    old, entry = night(), Entry(since=ts(3, 2, 12))
    engine(port, ts(3, 2, 23)).tick(old, entry)
    assert entry.run is not None and entry.run["stage"] == "fade"
    later = make("sleep", fadeMin=30, time={"at": "clock", "time": "23:45"})
    _, saved = saved_again(old, later, entry, ts(3, 2, 23, 6), None)
    assert saved.run is None and saved.fired is None
    for minute in range(7, 45):
        engine(port, ts(3, 2, 23, minute)).tick(later, saved)
    assert [x["on"] for x in port.state["lights"]] == [True, True]  # past the old end, still on
    engine(port, ts(3, 2, 23, 45)).tick(later, saved)
    assert saved.run is not None and saved.run["stage"] == "fade"
    earlier = make("sleep", fadeMin=30, time={"at": "clock", "time": "22:00"})
    _, again = saved_again(later, earlier, saved, ts(3, 2, 23, 50), None)
    assert again.run is not None


def test_play_says_when_not_every_lamp_was_reached_and_the_next_press_starts_with_those() -> None:
    class Slow(FakePort):
        reach = 2

        def send(self, commands: list[LightCommand]) -> list[bool]:
            done = super().send(commands[: self.reach])
            return done + [False] * (len(commands) - len(done))

    port = Slow(*[lamp(i, on=False) for i in "abcd"])
    lights = {i: {"on": True, "brightness": 20 + n} for n, i in enumerate("abcd")}  # each its own: no group command
    look = {"kind": "lights", "name": "Mine", "lights": lights}
    schedule, entry = make("schedule", look=look), Entry()
    engine(port, ts(3, 2, 12)).play(schedule, entry)
    assert entry.last_error == PART and [x["on"] for x in port.state["lights"]] == [True, True, False, False]
    engine(port, ts(3, 2, 12, 1)).play(schedule, entry)
    assert all(x["on"] for x in port.state["lights"])
    port.reach = 9
    engine(port, ts(3, 2, 12, 2)).play(schedule, entry)
    assert entry.last_error is None


# ---- saving one again while its lamps are on ----------------------------------------------------------------------


def on_at_six(**extra: Any) -> tuple[Any, Entry]:
    """A schedule 18:00 to 23:00 that has switched its lamp on."""
    old = make("schedule", end={"at": "clock", "time": "23:00"}, **extra)
    entry = Entry(since=ts(3, 2, 12))
    engine(FakePort(lamp("a", on=False)), ts(3, 2, 18)).tick(old, entry)
    return old, entry


def test_a_new_stop_time_is_kept_while_the_lamps_are_on() -> None:
    old, entry = on_at_six()
    new = make("schedule", end={"at": "clock", "time": "22:00"})
    goes_on, saved = saved_again(old, new, entry, ts(3, 2, 20), None)
    assert not goes_on and saved.run is not None and saved.run["offAt"] == ts(3, 2, 22)
    port = FakePort(lamp("a"))
    engine(port, ts(3, 2, 22)).tick(new, saved)
    assert port.sent == [{"to": "a", "on": False, "transitionMs": 400}]
    assert done_for_good(new, saved)  # it had its once: not again tomorrow

    passed = make("schedule", end={"at": "clock", "time": "19:00"})
    _, saved = saved_again(old, passed, entry, ts(3, 2, 20), None)
    assert saved.run is not None and saved.run["offAt"] == ts(3, 2, 20)  # at the next tick


def test_no_stop_time_any_more_or_switched_off_leaves_the_lamps() -> None:
    old, entry = on_at_six()
    assert saved_again(old, make("schedule"), entry, ts(3, 2, 20), None)[1].run is None
    off = make("schedule", enabled=False, end={"at": "clock", "time": "23:00"})
    assert saved_again(old, off, entry, ts(3, 2, 20), None)[1].run is None


def test_another_room_switches_off_the_lamps_that_were_switched_on() -> None:
    old, entry = on_at_six()
    new = make("schedule", end={"at": "clock", "time": "23:00"}, targets={"groupIds": [], "lightIds": ["b"]})
    _, saved = saved_again(old, new, entry, ts(3, 2, 20), None)
    port = FakePort(lamp("a"), lamp("b"))
    engine(port, ts(3, 2, 23)).tick(new, saved)
    assert not any(x["on"] for x in port.state["lights"])  # "home", as it was when they went on


def test_a_changed_off_after_counts_from_the_wake_up() -> None:
    old, entry = make("wake", days=["mon"], offAfterMin=120), Entry()
    engine(FakePort(lamp("a", on=False)), ts(3, 2, 6, 30)).tick(old, entry)  # still getting light
    new = make("wake", days=["mon"], offAfterMin=30)
    _, saved = saved_again(old, new, entry, ts(3, 2, 6, 40), None)
    assert saved.run is not None and saved.run["stage"] == "hold" and saved.run["offAt"] == ts(3, 2, 7, 30)


def test_a_wake_up_changed_while_it_gets_light_starts_over_with_the_new_settings() -> None:
    old, entry = make("wake"), Entry(since=ts(3, 1, 20))
    engine(FakePort(lamp("a", on=False)), ts(3, 2, 6, 30)).tick(old, entry)
    new = make("wake", brightness=40)
    _, saved = saved_again(old, new, entry, ts(3, 2, 6, 40), None)
    port = FakePort(lamp("a"))
    engine(port, ts(3, 2, 6, 41)).tick(new, saved)
    engine(port, ts(3, 2, 7)).tick(new, saved)
    assert port.sent[-1]["brightness"] == 40.0 and done_for_good(new, saved)


def scene_look(brightness: int, scene_id: str = "s1") -> dict[str, Any]:
    lights = {"a": {"on": True, "brightness": brightness}}
    return {"kind": "lights", "name": "Mine", "sceneId": scene_id, "lights": lights}


def test_a_scene_that_gets_new_colours_keeps_what_is_running() -> None:
    old, new = make("timer", look=scene_look(50)), make("timer", look=scene_look(80), name="Other words")
    entry = Entry(since=ts(3, 2, 12), run={"stage": "timer", "to": ts(3, 2, 13)})
    goes_on, saved = saved_again(old, new, entry, ts(3, 2, 12, 10), None)
    assert goes_on and saved.run == entry.run and saved.since == entry.since and saved.stamp == ts(3, 2, 12, 10)
    assert not saved_again(old, make("timer", look=scene_look(50, "s2")), entry, ts(3, 2, 12, 10), None)[0]
    assert not saved_again(old, make("timer", look=scene_look(50), minutes=9), entry, ts(3, 2, 12, 10), None)[0]


def test_new_colours_for_the_days_light_leave_the_hand_changed_lamps() -> None:
    def day(brightness: int) -> Any:
        slots = [
            {"time": {"at": "clock", "time": t}, "look": scene_look(brightness), "fadeMin": 0}
            for t in ("07:00", "20:00")
        ]
        return make("day", slots=slots)

    memory = {"a": {"hands": False, "slot": "x"}, "b": {"hands": True, "slot": "x"}}
    entry = Entry(since=ts(3, 2, 12), slot="x", memory=memory, checked=ts(3, 2, 12))
    goes_on, saved = saved_again(day(50), day(80), entry, ts(3, 2, 12, 1), None)
    assert goes_on and list(saved.memory) == ["b"] and saved.checked == 0.0
    renamed = make("day", slots=day(50).model_dump(by_alias=True)["slots"], name="Other words")
    assert saved_again(day(50), renamed, entry, ts(3, 2, 12, 1), None)[1].memory == memory


# ---- lamps that go off when it starts (CONTRACT.md v1.36) -----------------------------------------------------------
OFF_B: dict[str, Any] = {"groupIds": ["home"], "lightIds": [], "offLightIds": ["b"]}


def shown(port: FakePort) -> dict[str, bool]:
    return {x["id"]: x["on"] for x in port.state["lights"]}


def switch(port: FakePort, light_id: str, on: bool) -> None:
    next(x for x in port.state["lights"] if x["id"] == light_id)["on"] = on


def test_a_schedule_switches_the_chosen_lamps_off_once_and_its_end_leaves_them_alone() -> None:
    port = FakePort(lamp("a", on=False), lamp("b"), lamp("c", on=False))
    schedule, entry = make("schedule", targets=OFF_B, end={"at": "clock", "time": "19:00"}, fadeMin=5), Entry()
    engine(port, ts(3, 2, 18)).tick(schedule, entry)
    assert port.sent == [
        {"to": "b", "on": False, "transitionMs": 400},
        {"to": "a", "on": True, "transitionMs": 300_000},
        {"to": "c", "on": True, "transitionMs": 300_000},
    ]
    switch(port, "b", True)  # somebody wants it after all
    engine(port, ts(3, 2, 18, 5)).tick(schedule, entry)
    engine(port, ts(3, 2, 19)).tick(schedule, entry)
    assert shown(port) == {"a": False, "b": True, "c": False}


def test_a_lamp_that_is_off_already_is_not_asked() -> None:
    port = FakePort(lamp("a", on=False), lamp("b", on=False))
    engine(port, ts(3, 2, 18)).tick(make("schedule", targets=OFF_B), Entry())
    assert [c["to"] for c in port.sent] == ["a"]


def test_an_off_lamp_without_power_holds_nothing_up() -> None:
    port = FakePort(lamp("a", on=False), lamp("b", reachable=False))
    slots = [
        {
            "time": {"at": "clock", "time": at},
            "look": {"kind": "state", "state": {"on": True, "brightness": b}},
            "fadeMin": 0,
        }
        for at, b in (("12:00", 50), ("20:00", 20))
    ]
    entry = Entry()
    engine(port, ts(3, 2, 12)).tick(make("day", slots=slots, targets=OFF_B), entry)
    assert port.sent == [] and entry.last_error is None and entry.slot is not None


def test_a_schedule_that_only_switches_off_whatever_its_look() -> None:
    only = {"groupIds": [], "lightIds": [], "offLightIds": ["a", "b"]}
    for look in ({"kind": "state", "state": {"on": True}}, {"kind": "hueScene", "sceneId": "s9"}):
        port, entry = FakePort(lamp("a"), lamp("b"), lamp("c")), Entry()
        # It may use what is kept for switching off: the ceiling never leaves a lamp on.
        engine(port, ts(3, 2, 18), used=600, limit=600, reserve=10).tick(
            make("schedule", targets=only, look=look), entry
        )
        assert shown(port) == {"a": False, "b": False, "c": True} and port.recalled == []
        assert entry.last_error is None and entry.fired == "2026-03-02"


def test_a_wake_up_switches_them_off_as_it_begins_and_never_again() -> None:
    port = FakePort(lamp("a", on=False), lamp("b"))
    wake, entry = make("wake", targets=OFF_B, offAfterMin=60), Entry()
    engine(port, ts(3, 2, 6, 30)).tick(wake, entry)
    assert [c["to"] for c in port.sent] == ["b", "a"] and shown(port) == {"a": True, "b": False}
    assert entry.run is not None and list(entry.run["lamps"]) == ["a"]
    switch(port, "b", True)
    for hour, minute in ((6, 45), (7, 0), (8, 0)):
        engine(port, ts(3, 2, hour, minute)).tick(wake, entry)
    assert shown(port) == {"a": False, "b": True} and [c["to"] for c in port.sent].count("b") == 1


def test_going_to_sleep_switches_them_off_at_once_and_stop_leaves_them() -> None:
    port = FakePort(lamp("a", timedEffects=["sunset"]), lamp("b"))
    sleep, entry = make("sleep", targets=OFF_B), Entry()
    engine(port, ts(3, 2, 23)).tick(sleep, entry)
    assert port.sent[0] == {"to": "b", "on": False, "transitionMs": 400} and port.sent[1]["to"] == "a"
    switch(port, "b", True)
    port.sent.clear()
    engine(port, ts(3, 2, 23, 5)).stop(sleep, entry)
    assert [c["to"] for c in port.sent] == ["a"]
    # With no lamp on to dim, the others still go off.
    port, entry = FakePort(lamp("a", on=False), lamp("b")), Entry()
    engine(port, ts(3, 2, 23)).tick(sleep, entry)
    assert shown(port) == {"a": False, "b": False} and entry.run is None


def test_the_day_switches_them_off_at_each_of_its_times_only() -> None:
    port = FakePort(lamp("a"), lamp("b"))
    day, entry = make("day", targets=OFF_B), Entry()
    engine(port, ts(3, 2, 12)).tick(day, entry)
    assert shown(port)["b"] is False and "b" not in entry.memory
    switch(port, "b", True)
    engine(port, ts(3, 2, 12, 6)).tick(day, entry)  # its look every five minutes
    assert shown(port)["b"] is True
    engine(port, ts(3, 2, 20)).tick(day, entry)
    assert shown(port)["b"] is False


@pytest.mark.parametrize(
    ("kind", "change", "start", "later"),
    [
        ("wake", {"brightness": 40}, ts(3, 2, 6, 30), ts(3, 2, 6, 41)),
        ("day", {"days": ["mon"]}, ts(3, 2, 12), ts(3, 2, 12, 2)),
    ],
)
def test_saving_again_under_way_does_not_switch_them_off_twice(
    kind: str, change: dict[str, Any], start: float, later: float
) -> None:
    port = FakePort(lamp("a"), lamp("b"), lamp("c"))
    old, entry = make(kind, targets=OFF_B), Entry()
    engine(port, start).tick(old, entry)
    switch(port, "b", True)
    new = make(kind, targets={**OFF_B, "offLightIds": ["b", "c"]}, **change)
    _, saved = saved_again(old, new, entry, later - 60, None)
    _, saved = saved_again(new, new.model_copy(update={"days": ["mon", "tue"]}), saved, later - 30, None)
    saved = Entry.from_json(saved.to_json())
    engine(port, later).tick(new, saved)
    assert shown(port)["b"] is True and shown(port)["c"] is False  # the newly chosen one does go off
    engine(port, later).play(new, saved)  # somebody presses Play: a start of its own
    assert shown(port)["b"] is False


def test_a_lamp_that_went_off_does_not_make_up_for_the_lights_that_all_refused() -> None:
    class Deaf(FakePort):
        def send(self, commands: list[LightCommand]) -> list[bool]:
            super().send([c for c in commands if c.on is False])
            return [c.on is False for c in commands]

    entry = Entry()
    engine(Deaf(lamp("a", on=False), lamp("b")), ts(3, 2, 18)).tick(make("schedule", targets=OFF_B), entry)
    assert entry.last_error == DOWN and entry.fired is None  # tried again at the next tick


def test_a_hue_scene_is_sent_lamp_by_lamp_when_it_would_light_a_lamp_that_is_not_meant() -> None:
    look = {"kind": "hueScene", "sceneId": "s9"}  # it sets lamp a

    def played(targets: dict[str, Any]) -> FakePort:
        port = FakePort(lamp("a", on=False), lamp("b"))
        engine(port, ts(3, 2, 18)).tick(make("schedule", look=look, targets=targets), Entry())
        return port

    whole = played(OFF_B)
    assert whole.recalled == [("s9", 400)] and [c["to"] for c in whole.sent] == ["b"]
    without = played({"groupIds": ["home"], "lightIds": [], "offLightIds": ["a"]})
    assert without.recalled == [] and without.sent == []
    left_alone = played({"groupIds": [], "lightIds": ["b"]})
    assert left_alone.recalled == [] and shown(left_alone)["a"] is False


def test_a_timer_switches_them_off_when_it_is_up() -> None:
    port = FakePort(lamp("a"), lamp("b"))
    look = {"kind": "state", "state": {"on": True, "brightness": 20}}
    timer, entry = make("timer", targets=OFF_B, look=look), Entry()
    engine(port, ts(3, 2, 12)).play(timer, entry)
    assert port.sent == []
    engine(port, ts(3, 2, 12, 5)).tick(timer, entry)
    assert [(c["to"], c.get("alert")) for c in port.sent] == [("a", "breathe"), ("b", None), ("a", None)]
    assert shown(port) == {"a": True, "b": False}


# ---- the worker and the routes ----------------------------------------------------------------------------------
def put(automation_id: str, body: Any) -> tuple[int, Any]:
    status, answer, _ = call(event("PUT", f"/api/automations/{automation_id}", body=body, claims=USER))
    return status, answer


def body_of(kind: str, **extra: Any) -> dict[str, Any]:
    return make(kind, **extra).model_dump(by_alias=True, exclude_unset=True, mode="json")


def test_saving_listing_and_removing(svc: Services, clock: FakeClock) -> None:
    status, saved = put("a1", body_of("wake"))
    assert status == 200 and saved["state"]["running"] is False
    assert saved["state"]["nextAt"] == "2026-12-11T06:00:00.000Z"
    status, listed, _ = call(event("GET", "/api/automations", claims=USER))
    assert status == 200 and [a["id"] for a in listed["automations"]] == ["a1"]
    assert listed["bridge"] == []  # Hue is not linked
    status, _, _ = call(event("DELETE", "/api/automations/a1", claims=USER))
    assert status == 200 and svc.automations.load() == []
    assert svc.automations.state()["entries"] == {}


def test_lamps_that_go_off_are_kept_and_an_empty_list_is_not_sent_back(svc: Services) -> None:
    _, saved = put("a1", body_of("schedule", targets=OFF_B))
    assert saved["automation"]["targets"] == OFF_B
    _, saved = put("a1", body_of("schedule", targets={**OFF_B, "offLightIds": []}))
    assert saved["automation"]["targets"] == {"groupIds": ["home"], "lightIds": []}
    _, listed, _ = call(event("GET", "/api/automations", claims=USER))
    assert "offLightIds" not in listed["automations"][0]["targets"]


def test_a_save_keeps_what_the_worker_wrote_while_it_was_being_saved(
    svc: Services, clock: FakeClock, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert put("a1", body_of("wake"))[0] == 200
    change = svc.automations.change

    def change_as_the_worker_fires(edit: Any) -> Any:
        result = change(edit)

        def fired(doc: dict[str, Any]) -> None:
            doc["entries"]["a1"]["fired"] = "2026-12-11"

        svc.automations.update_state(fired)
        return result

    monkeypatch.setattr(svc.automations, "change", change_as_the_worker_fires)
    assert put("a1", body_of("wake", name="Other words"))[0] == 200
    assert svc.automations.state()["entries"]["a1"]["fired"] == "2026-12-11"


def test_what_is_not_saved(svc: Services) -> None:
    status, answer = put("a1", body_of("sleep", time={"at": "sunset", "offsetMin": 0}))
    assert status == 409 and answer["error"]["code"] == "no_site"
    status, answer = put("other", body_of("sleep"))
    assert status == 400 and answer["error"]["code"] == "invalid_request"
    for i in range(40):
        assert put(f"a{i}", {**body_of("sleep"), "id": f"a{i}"})[0] == 200
    status, answer = put("more", {**body_of("sleep"), "id": "more"})
    assert status == 409 and answer["error"]["code"] == "too_many_automations"
    assert put("a0", {**body_of("sleep"), "id": "a0"})[0] == 200  # changing one is not one more


def test_the_tick_keeps_its_memory_and_switches_a_once_automation_off(svc: Services, clock: FakeClock) -> None:
    clock.t = ts(12, 10, 17, 59)
    assert put("a1", body_of("schedule"))[0] == 200
    port = FakePort(lamp("a", on=False))
    svc.tokens.load = lambda *a, **k: object()  # type: ignore[method-assign, assignment, return-value]
    clock.t = ts(12, 10, 18)
    assert run_home(svc, lambda: port) == "ran"
    assert port.sent == [{"to": "a", "on": True, "transitionMs": 400}]
    state = svc.automations.state()
    assert state["entries"]["a1"]["fired"] == "2026-12-10"
    assert state["calls"] == {"day": "2026-12-10", "n": 2}
    assert svc.automations.load()[0].enabled is False
    assert run_home(svc, lambda: port) == "off"


def test_a_change_made_while_the_tick_ran_stands(svc: Services, clock: FakeClock) -> None:
    clock.t = ts(12, 10, 17, 59)
    assert put("a1", body_of("schedule", days=["thu"]))[0] == 200
    svc.tokens.load = lambda *a, **k: object()  # type: ignore[method-assign, assignment, return-value]
    clock.t = ts(12, 10, 18)

    class SavedMeanwhile(FakePort):
        def send(self, commands: list[LightCommand]) -> list[bool]:
            clock.advance(1)
            assert put("a1", body_of("schedule", days=["fri"]))[0] == 200
            return super().send(commands)

    run_home(svc, lambda: SavedMeanwhile(lamp("a", on=False)))
    entry = svc.automations.state()["entries"]["a1"]
    assert entry["fired"] is None and entry["stamp"] == clock.now()


def test_changing_the_stop_time_through_the_api_still_switches_off(svc: Services, clock: FakeClock) -> None:
    svc.tokens.load = lambda *a, **k: object()  # type: ignore[method-assign, assignment, return-value]
    clock.t = ts(12, 10, 17, 59)
    end = {"at": "clock", "time": "23:00"}
    assert put("a1", body_of("schedule", end=end))[0] == 200
    port = FakePort(lamp("a", on=False))
    clock.t = ts(12, 10, 18)
    run_home(svc, lambda: port)
    clock.t = ts(12, 10, 20)
    status, saved = put("a1", body_of("schedule", end={"at": "clock", "time": "22:00"}))
    assert status == 200 and saved["state"]["running"] is True
    assert saved["state"]["endsAt"] == "2026-12-10T21:00:00.000Z"
    clock.t = ts(12, 10, 22)
    run_home(svc, lambda: port)
    assert port.sent[-1]["on"] is False and svc.automations.load()[0].enabled is False


def test_a_step_of_a_fade_is_remembered(svc: Services, clock: FakeClock) -> None:
    svc.tokens.load = lambda *a, **k: object()  # type: ignore[method-assign, assignment, return-value]
    clock.t = ts(12, 10, 6)
    assert put("a1", body_of("wake"))[0] == 200
    port = FakePort(lamp("a", on=False))
    for minute in (30, 31, 32):
        clock.t = ts(12, 10, 6, minute)
        run_home(svc, lambda: port)
    assert len(port.sent) == 2  # the start and one step: the next is five minutes on
    assert svc.automations.state()["entries"]["a1"]["run"]["next"] > clock.now()


def test_a_run_holds_the_home(svc: Services) -> None:
    assert svc.automations.take_lease()
    assert not svc.automations.take_lease()
    svc.automations.release_lease()
    assert svc.automations.take_lease()


def test_only_homes_with_one_switched_on_are_visited(svc: Services) -> None:
    other = svc.for_home("22222222-2222-4333-8444-555555555555")
    other.automations.change(lambda _: [make("sleep")])
    assert svc.automations.homes() == ["default", "22222222-2222-4333-8444-555555555555"]
    other.automations.change(lambda current: [a.model_copy(update={"enabled": False}) for a in current])
    assert svc.automations.homes() == ["default"]


def test_daylight_keeps_its_five_minutes(svc: Services, clock: FakeClock) -> None:
    assert daylight_due(svc)
    state = svc.daylight.get_state()
    state.last_run_at = clock.now()
    svc.daylight.save_state(state)
    clock.advance(120)
    assert not daylight_due(svc)
    clock.advance(180)
    assert daylight_due(svc)
