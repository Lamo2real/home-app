"""My day (docs/DAYLIGHT.md "My day", CONTRACT v1.35): the four parts, the off time, and a switch pressed in the app.
Pure, or on a fake lamp port: nothing here talks to Hue. Made-up places only."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
import respx
from pydantic import ValidationError

from home_api.daylight import curve, cycle, switch, worker
from home_api.daylight.follow import LampState, Look
from home_api.daylight.plan import Lamp, Sent
from home_api.daylight.rooms import TYPICAL, Room
from home_api.daylight.worker import daylight_due, run_once
from home_api.models import CommandResult, DayCycle, DaylightSettings, LightCommand
from home_api.routes import daylight as routes
from home_api.services import Services
from home_api.sky import OPEN_METEO_URL
from tests.conftest import USER, FakeClock, call, event
from tests.helpers import lamp, ts
from tests.test_daylight_worker import FakeLamps, clear_sky, setup

DAY: dict[str, Any] = {
    "parts": {
        "morning": {"brightness": 60, "mirek": 357},
        "day": {"brightness": 80, "mirek": 233},
        "evening": {"brightness": 70, "mirek": 370},
        "night": {"brightness": 10, "mirek": 454},
    },
    "morningAt": "06:30", "nightAt": "22:30", "sunDims": True,
}  # fmt: skip
DARK_ROOM = Room((), 16.0)


def day(**kw: Any) -> DayCycle:
    return DayCycle.model_validate({**DAY, **kw})


def at(hour: float, lux_log: float = 0.0) -> curve.Look:
    return curve.Look(elevation=20 if lux_log > 3 else -10, azimuth=180, lux_log=lux_log, share=0.5, hour=hour)


# ---- the parts -----------------------------------------------------------------------------------------
@pytest.mark.parametrize("dark", [0.0, 0.4, 1.0])
def test_the_parts_always_add_up_and_never_jump(dark: float) -> None:
    before = cycle.shares(day(), 23.95, dark, 12.0)
    for i in range(24 * 60 // 5):
        now = cycle.shares(day(), i / 12, dark, 12.0)
        assert sum(now.values()) == pytest.approx(1) and min(now.values()) >= 0
        assert all(abs(now[k] - before[k]) < 0.17 for k in now), i / 12
        before = now


def test_each_part_is_what_was_chosen_at_its_time() -> None:
    aim = [cycle.target(day(), at(h, lux), DARK_ROOM, "a", 12.0) for h, lux in ((6.75, 0), (13, 4.5), (19, 0), (1, 0))]
    assert aim == [(60, 357, True), (80, 233, True), (70, 370, True), (10, 454, True)]


def test_a_lamp_with_its_own_light_gets_it_and_the_others_do_not() -> None:
    mine = day(lamps={"a": {"evening": {"brightness": 25, "mirek": 454}}})
    assert cycle.target(mine, at(19), DARK_ROOM, "a", 12.0)[:2] == (25, 454)
    assert cycle.target(mine, at(19), DARK_ROOM, "b", 12.0)[:2] == (70, 370)
    assert cycle.target(mine, at(1), DARK_ROOM, "a", 12.0)[:2] == (10, 454)


def test_a_sunny_room_gets_less_by_day_unless_told_not_to() -> None:
    noon = at(13, 4.8)
    assert cycle.target(day(), noon, TYPICAL, "a", 12.0)[0] < 80
    assert cycle.target(day(sunDims=False), noon, TYPICAL, "a", 12.0) == (80, 233, True)


@pytest.mark.parametrize("bad", [
    {"morningAt": "22:00"}, {"nightAt": "08:00"}, {"offAt": "24:00"}, {"offAt": "7:00"}, {"sunDims": 1}, {"more": 1},
    {"parts": {k: v for k, v in DAY["parts"].items() if k != "night"}},
    {"lamps": {"a": {"noon": {"brightness": 5, "mirek": 300}}}},
    {"parts": {**DAY["parts"], "day": {"brightness": 0, "mirek": 300}}},
])  # fmt: skip
def test_a_day_that_makes_no_sense_is_refused(bad: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        day(**bad)


# ---- the off time --------------------------------------------------------------------------------------
def test_the_off_time_is_due_for_half_an_hour_once_a_day_and_not_when_it_was_just_saved() -> None:
    zone, eleven = "Europe/Stockholm", ts("2026-12-13T22:00:00")
    due = lambda now, since=0.0: cycle.off_due("23:00", now, zone, 18.0, since)  # noqa: E731
    first = due(eleven)
    assert first is not None and due(eleven + 1799) == first
    assert due(eleven - 1) is None and due(eleven + 1800) is None
    assert due(eleven + 60, since=eleven + 30) is None
    assert due(eleven + 86_400) == first + 1
    assert cycle.off_due("00:15", ts("2026-12-13T23:20:00"), zone, 18.0, 0) is not None


def my_home(svc: Services, **kw: Any) -> None:
    setup(svc, enabled=False, auto=True, timeZone="Europe/Stockholm", lightIds=["a", "b"], cycle={**DAY, **kw})


def test_a_night_with_an_off_time_every_picked_lamp_goes_off_once(svc: Services, clock: FakeClock) -> None:
    my_home(svc, offAt="23:00")
    port = FakeLamps([lamp("a", on=True), lamp("b", on=True), lamp("other", on=True)])
    port.may_turn_off = True
    clock.t = ts("2026-12-13T21:50:00")
    run_once(svc, lambda: port, clear_sky)
    clock.t = ts("2026-12-13T21:59:30")
    run_once(svc, lambda: port, clear_sky)
    clock.advance(60)
    assert daylight_due(svc)  # not 5 minutes later
    run_once(svc, lambda: port, clear_sky)
    assert [port.lamps[k].on for k in ("a", "b", "other")] == [False, False, True]
    port.owner("a", on=True)
    clock.advance(60)
    assert not daylight_due(svc)
    for _ in range(12):
        clock.advance(300)
        run_once(svc, lambda: port, clear_sky)
    assert port.lamps["a"].on and not port.lamps["b"].on


def test_without_an_off_time_nothing_goes_off(svc: Services, clock: FakeClock) -> None:
    my_home(svc)
    port = FakeLamps([lamp("a", on=True)])
    clock.t = ts("2026-12-13T20:00:00")
    for _ in range(100):
        run_once(svc, lambda: port, clear_sky)
        clock.advance(300)
    assert port.lamps["a"].on


def test_a_refusing_lamp_is_tried_again_and_the_others_are_not_touched(svc: Services, clock: FakeClock) -> None:
    my_home(svc, offAt="23:00")
    port = FakeLamps([lamp("a", on=True), lamp("b", on=True)])
    port.may_turn_off, port.refuse = True, {"b"}
    clock.t = ts("2026-12-13T22:00:10")
    run_once(svc, lambda: port, clear_sky)
    assert not port.lamps["a"].on and daylight_due(svc)
    port.refuse = set()
    clock.advance(60)
    run_once(svc, lambda: port, clear_sky)
    assert not port.lamps["b"].on and not daylight_due(svc)


# ---- saving -------------------------------------------------------------------------------------------
def test_saving_my_day_changes_the_lamps_at_once_and_an_old_app_keeps_it(
    svc: Services, clock: FakeClock, meteo: respx.MockRouter, monkeypatch: pytest.MonkeyPatch
) -> None:
    meteo.get(url__startswith=OPEN_METEO_URL).mock(return_value=httpx.Response(503))
    my_home(svc)
    clock.t = ts("2026-12-13T18:00:00")
    port = FakeLamps([lamp("a", on=True), lamp("b", on=True)])
    monkeypatch.setattr(routes, "_port", lambda _svc: port)
    run_once(svc, lambda: port, clear_sky)
    port.owner("b", brightness=95.0)
    clock.advance(300)
    run_once(svc, lambda: port, clear_sky)
    parts = {**DAY["parts"], "evening": {"brightness": 30, "mirek": 420}}
    body = {**svc.daylight.get_settings().out(), "cycle": {**DAY, "parts": parts}}
    status, out, _ = call(event("PUT", "/api/daylight", claims=USER, body=body))
    assert status == 200 and out["settings"]["cycle"]["parts"]["evening"]["brightness"] == 30
    assert (port.lamps["a"].brightness, port.lamps["a"].mirek) == (30, 420)
    assert port.lamps["b"].brightness == 95.0
    old = {k: v for k, v in body.items() if k != "cycle"}
    assert call(event("PUT", "/api/daylight", claims=USER, body=old))[1]["settings"]["cycle"]["parts"] == parts
    assert "cycle" not in call(event("PUT", "/api/daylight", claims=USER, body={**old, "cycle": None}))[1]["settings"]


# ---- a switch pressed in the app ----------------------------------------------------------------------
LOOK = Look(lambda _: (70, 360), None, 1.0, 5, True)
PICKED = DaylightSettings.model_validate({"auto": True, "lightIds": ["a", "b"]})


def on(target: str = "a", kind: str = "light", **kw: Any) -> LightCommand:
    return LightCommand.model_validate({"target": {"type": kind, "id": target}, "on": True, "follow": True, **kw})


def planned(cmd: LightCommand, lamps: list[Lamp], memory: dict[str, LampState] | None = None, look: Look = LOOK) -> Any:
    return switch.plan([cmd], {x.id: x for x in lamps}, {"g": [x.id for x in lamps]}, memory or {}, look, PICKED)


def test_on_is_the_light_for_now_and_follows_from_there() -> None:
    held = {"a": LampState(held=True, seen=None)}
    (part,) = planned(on(brightness=95), [lamp("a")], held)
    assert (part.command.brightness, part.command.mirek, part.command.follow) == (70, 360, None)
    assert part.memory["a"].last == Sent(70, 360) and not part.memory["a"].held


@pytest.mark.parametrize("cmd", [
    LightCommand.model_validate({"target": {"type": "light", "id": "a"}, "on": True, "brightness": 95}),
    on("other", brightness=95), on(xy={"x": 0.3, "y": 0.3}),
])  # fmt: skip
def test_a_wanted_light_a_lamp_not_picked_and_a_colour_go_as_they_are(cmd: LightCommand) -> None:
    (part,) = planned(cmd, [lamp("a"), lamp("other")])
    assert part.command == cmd and not part.memory


def test_a_room_of_followed_lamps_is_one_command_and_a_mixed_one_is_not() -> None:
    (whole,) = planned(on("g", "grouped_light"), [lamp("a"), lamp("b")])
    assert whole.command.target.type == "grouped_light" and whole.command.brightness == 70
    assert set(whole.memory) == {"a", "b"}
    own = Look(lambda x: (20, 454) if x.id == "b" else (70, 360), None, 1.0, 5, True)
    each = planned(on("g", "grouped_light"), [lamp("a"), lamp("b")], look=own)
    assert [(p.command.target.id, p.command.brightness) for p in each] == [("a", 70), ("b", 20)]
    mixed = planned(on("g", "grouped_light"), [lamp("a"), lamp("other")])
    assert [p.command.target.id for p in mixed] == ["a", "g"] and mixed[1].command.brightness is None


def test_off_is_the_owners_and_off_and_on_at_once_still_gets_the_light_for_now() -> None:
    off = LightCommand.model_validate({"target": {"type": "light", "id": "a"}, "on": False})
    lit = lamp("a", on=True, brightness=40.0)
    (part,) = planned(off, [lit], {"a": LampState(on=True, last=Sent(40, 300))})
    assert part.memory["a"].off_by_hand and part.command == off
    # Hue's own report still says on.
    (again,) = planned(on(brightness=40), [lit], part.memory)
    assert again.command.brightness == 70


def test_a_press_goes_out_as_it_is_when_automatic_is_off_and_off_never_waits(svc: Services, clock: FakeClock) -> None:
    sent: list[list[LightCommand]] = []

    def send(commands: list[LightCommand]) -> list[CommandResult]:
        sent.append(commands)
        return [{"target": {"type": c.target.type, "id": c.target.id}, "ok": True} for c in commands]

    my_home(svc)
    mine = svc.daylight.get_settings()
    svc.daylight.put_settings(mine.model_copy(update={"auto": False}))
    assert switch.press(svc, [on(brightness=95)], send)[0] == {"target": {"type": "light", "id": "a"}, "ok": True}
    assert sent[-1][0].brightness == 95
    svc.daylight.put_settings(mine)
    svc.daylight.take_lease()  # the worker is at it
    before = clock.monotonic()
    switch.press(svc, [LightCommand.model_validate({"target": {"type": "light", "id": "a"}, "on": False})], send)
    assert sent[-1][0].on is False and clock.monotonic() - before <= switch.LEASE_TRIES * switch.LEASE_WAIT


def test_the_worker_module_has_one_place_that_says_what_a_lamp_gets(svc: Services) -> None:
    my_home(svc)
    settings = svc.daylight.get_settings()
    site = worker.site_of(svc)
    assert site is not None
    assert worker.typical(settings, at(1), ts("2026-12-13T00:00:00"), site) == (10, 454)


def test_exactly_four_hours_awake_is_enough_at_every_time() -> None:
    for m in range(0, 1440, 5):
        hhmm = [f"{t // 60 % 24:02d}:{t % 60:02d}" for t in (m, m + 240)]
        day(morningAt=hhmm[0], nightAt=hhmm[1])


def test_one_lamp_without_power_or_a_plug_keeps_the_room_one_command() -> None:
    settings = PICKED.model_copy(update={"light_ids": [*"abcdefgh"]})
    lamps = {x: lamp(x) for x in "abcdefgh"}
    lamps["c"] = lamp("c", reachable=False)
    lamps["d"] = lamp("d", dimming=False, ct=False)
    lamps["z"] = lamp("z", brightness=30.0, mirek=400, color_mode="ct")  # not picked
    parts = switch.plan([on("g", "grouped_light")], lamps, {"g": list(lamps)}, {}, LOOK, settings)
    assert [p.command.target.id for p in parts] == ["g", "z"]
    assert (parts[1].command.brightness, parts[1].command.mirek) == (30, 400) and not parts[1].memory
    assert "c" not in parts[0].memory


def test_a_lamp_whose_own_command_fails_is_still_automatics() -> None:
    own = Look(lambda x: (20, 454) if x.id == "b" else (70, 360), None, 1.0, 5, True)
    settings = PICKED.model_copy(update={"light_ids": [*"abc"]})
    lamps = {x: lamp(x) for x in "abc"}
    whole, _ = switch.plan([on("g", "grouped_light")], lamps, {"g": [*"abc"]}, {}, own, settings)
    assert whole.memory["b"].last == Sent(70, 360) and "b" not in whole.lights


def test_switched_on_just_after_the_off_time_it_stays_on() -> None:
    late = Look(lambda _: (10, 454), None, 1.0, 5, True, off=9)
    (part,) = planned(on(), [lamp("a")], look=late)
    assert part.memory["a"].off_day == 9


def test_a_change_while_the_worker_is_busy_is_on_the_lamps_within_a_minute(svc: Services, clock: FakeClock) -> None:
    my_home(svc, sunDims=False)
    clock.t = ts("2026-12-13T18:00:00")
    port = FakeLamps([lamp("a", on=True)])
    run_once(svc, lambda: port, clear_sky)
    parts = {**DAY["parts"], "evening": {"brightness": 10, "mirek": 370}}
    new = svc.daylight.get_settings().model_copy(update={"cycle": day(parts=parts)})
    svc.daylight.put_settings(new, cycle_saved=clock.now())
    clock.advance(60)
    assert daylight_due(svc)
    run_once(svc, lambda: port, clear_sky)
    assert port.lamps["a"].brightness == 10 and not daylight_due(svc)


def test_busy_a_switch_on_says_no_light_of_its_own(svc: Services) -> None:
    cmd = switch._as_it_was(on(brightness=30), PICKED)
    assert cmd.on and cmd.brightness is None
    assert switch._as_it_was(on("other", brightness=30), PICKED).brightness == 30


def test_trouble_with_what_is_remembered_never_fails_a_press(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(*_: Any, **__: Any) -> None:
        raise ValueError("no database")

    sent: list[list[LightCommand]] = []

    def send(commands: list[LightCommand]) -> list[CommandResult]:
        sent.append(commands)
        return [{"target": {"type": "light", "id": "a"}, "ok": True} for _ in commands]

    monkeypatch.setattr(svc.daylight, "get_settings", broken)
    off = LightCommand.model_validate({"target": {"type": "light", "id": "a"}, "on": False})
    assert switch.press(svc, [off], send)[0]["ok"] and switch.press(svc, [on()], send)[0]["ok"]
    assert len(sent) == 2
