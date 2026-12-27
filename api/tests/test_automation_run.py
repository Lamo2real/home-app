"""The automations engine and the worker's tick (docs/HUE.md "Automations on the server"), against a made-up port:
no test talks to Hue, mocked or not."""

from __future__ import annotations

from typing import Any

from home_api.automations.run import BUSY, CAPPED, Engine, Entry, done_for_good, state_of
from home_api.automations.worker import run_home
from home_api.daylight.worker import HueBusy, daylight_due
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
    assert 40 < port.sent[0]["brightness"] < 45

    port.sent.clear()
    engine(port, ts(3, 2, 7)).tick(wake, entry)
    assert [(c["to"], c["brightness"]) for c in port.sent] == [("all", 80.0)]  # one command for the home
    assert entry.run == {"stage": "hold", "offAt": ts(3, 2, 8), "manual": None}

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
