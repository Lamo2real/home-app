"""When automations are due, and what they send (docs/HUE.md "Automations on the server"). Pure."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from home_api.automations import model, steps
from home_api.daylight.model import sun_times
from home_api.models import AUTOMATION, Automation, AutoTargets, Site

STOCKHOLM = ZoneInfo("Europe/Stockholm")
SITE = Site(lat=59.0, lon=18.0)  # a made-up spot


def make(kind: str, **extra: Any) -> Any:
    base: dict[str, Any] = {
        "id": "a1",
        "name": "A",
        "enabled": True,
        "timeZone": "Europe/Stockholm",
        "targets": {"groupIds": ["home"], "lightIds": []},
        "kind": kind,
    }
    defaults: dict[str, dict[str, Any]] = {
        "wake": {"time": {"at": "clock", "time": "07:00"}, "days": [], "fadeMin": 30, "brightness": 80},
        "sleep": {"time": {"at": "clock", "time": "23:00"}, "days": [], "fadeMin": 30, "end": "off"},
        "schedule": {
            "time": {"at": "clock", "time": "18:00"},
            "days": [],
            "look": {"kind": "state", "state": {"on": True}},
            "fadeMin": 0,
        },
        "timer": {"minutes": 5, "flash": True, "look": {"kind": "state", "state": {"on": False}}},
        "day": {
            "days": ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
            "slots": [
                {
                    "time": {"at": "clock", "time": "07:00"},
                    "look": {"kind": "state", "state": {"on": True}},
                    "fadeMin": 0,
                },
                {
                    "time": {"at": "clock", "time": "20:00"},
                    "look": {"kind": "state", "state": {"on": True}},
                    "fadeMin": 10,
                },
            ],
        },
    }
    return AUTOMATION.validate_python({**base, **defaults[kind], **extra})


def ts(month: int, day: int, hour: int, minute: int = 0) -> float:
    """A Stockholm wall-clock time."""
    return datetime(2026, month, day, hour, minute, tzinfo=STOCKHOLM).timestamp()


@pytest.mark.parametrize(
    "change",
    [
        {"timeZone": "Mars/Olympus"},
        {"timeZone": "../etc/passwd"},
        {"targets": {"groupIds": [], "lightIds": []}},
        {"time": {"at": "clock", "time": "24:00"}},
        {"time": {"at": "sunrise", "offsetMin": 181}},
        {"fadeMin": 0},
        {"name": " "},
    ],
)
def test_automations_that_are_refused(change: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        make("wake", **change)


def test_a_clock_time_follows_the_wall_clock_through_the_time_change() -> None:
    spec = make("sleep", time={"at": "clock", "time": "07:00"}).time
    winter = model.occurrence(spec, date(2026, 12, 10), STOCKHOLM, None)
    summer = model.occurrence(spec, date(2026, 6, 10), STOCKHOLM, None)
    assert winter == datetime(2026, 12, 10, 6, 0, tzinfo=UTC).timestamp()
    assert summer == datetime(2026, 6, 10, 5, 0, tzinfo=UTC).timestamp()


def test_sunrise_and_sunset() -> None:
    midnight = datetime(2026, 3, 20, tzinfo=UTC).timestamp()
    rise, sets = sun_times(midnight, 59.0, 18.0)
    assert rise is not None and sets is not None
    assert 4.4 < (rise - midnight) / 3600 < 5.1  # about 05:45 in Stockholm (04:45 UTC) at the equinox
    assert 11.9 < (sets - rise) / 3600 < 12.5
    assert sun_times(datetime(2026, 6, 21, tzinfo=UTC).timestamp(), 78.0, 15.0) == (None, None)
    spec = make("sleep", time={"at": "sunset", "offsetMin": -30}).time
    assert model.occurrence(spec, date(2026, 3, 20), STOCKHOLM, SITE) == pytest.approx(sets - 1800, abs=60)
    assert model.occurrence(spec, date(2026, 3, 20), STOCKHOLM, None) is None


def test_a_wake_starts_before_its_time_and_fires_once_a_day() -> None:
    wake = make("wake")
    assert model.due(wake, ts(3, 2, 6, 29), 0, None, None) is None
    found = model.due(wake, ts(3, 2, 6, 30), 0, None, None)
    assert found == model.Due(ts(3, 2, 7), "2026-03-02")
    assert model.due(wake, ts(3, 2, 6, 40), 0, "2026-03-02", None) is None


def test_more_than_ten_minutes_late_is_left_out_and_so_is_a_time_before_saving() -> None:
    sleep = make("sleep")
    assert model.due(sleep, ts(3, 2, 23, 10), 0, None, None) is not None
    assert model.due(sleep, ts(3, 2, 23, 11), 0, None, None) is None
    assert model.due(sleep, ts(3, 2, 23, 1), ts(3, 2, 23, 0) + 30, None, None) is None


def test_just_after_midnight_counts_the_day_it_was_set_for() -> None:
    late = make("sleep", time={"at": "clock", "time": "23:55"}, days=["mon"])
    found = model.due(late, ts(3, 3, 0, 2), 0, None, None)  # Tuesday, two minutes past
    assert found is not None and found.day == "2026-03-02"
    assert model.due(late, ts(3, 3, 23, 56), 0, None, None) is None  # Tuesday is not a chosen day


def test_next_time() -> None:
    schedule = make("schedule", days=["fri"])
    assert model.next_at(schedule, ts(3, 2, 12), 0, None, None) == ts(3, 6, 18)
    assert model.next_at(make("timer"), ts(3, 2, 12), 0, None, None) is None
    assert model.next_at(make("day"), ts(3, 2, 12), 0, None, None) == ts(3, 2, 20)
    assert model.next_at(make("sleep", enabled=False), ts(3, 2, 12), 0, None, None) is None


def test_a_schedule_that_ends_after_midnight() -> None:
    schedule = make("schedule", end={"at": "clock", "time": "01:00"})
    assert model.end_after(schedule, ts(3, 2, 18), None) == ts(3, 3, 1)


def test_the_step_of_this_hour() -> None:
    day = make("day", days=["mon"])
    before = model.current_slot(day, ts(3, 2, 6), None)
    assert before is not None and before[0] == "2026-03-01:1"  # yesterday's evening still holds
    noon = model.current_slot(day, ts(3, 2, 12), None)
    assert noon is not None and noon[0] == "2026-03-02:0"
    assert model.current_slot(day, ts(3, 3, 12), None) is None
    assert model.current_slot(day, ts(3, 3, 12), None, any_day=True) is not None


def test_only_sun_times_need_a_site() -> None:
    assert not model.needs_site(make("wake"))
    assert not model.needs_site(make("timer"))
    sunny: Automation = make("schedule", end={"at": "sunrise", "offsetMin": 0})
    assert model.needs_site(sunny)


# ---- what is sent -----------------------------------------------------------------------------------------------
def lamp(lamp_id: str, **extra: Any) -> Any:
    return {
        "id": lamp_id,
        "on": True,
        "brightness": 50.0,
        "mirek": 300,
        "xy": None,
        "supports": {"dimming": True, "ct": True, "color": False},
        "mirekRange": [200, 400],
        "reachable": True,
        "roomId": "r1",
        **extra,
    }


def home(*lamps: Any) -> Any:
    ids = [x["id"] for x in lamps]
    room = {"id": "r1", "name": "R", "archetype": "other", "lightIds": ids, "groupedLightId": "g1"}
    return {"lights": list(lamps), "rooms": [room], "hueZones": [], "allGroupedLightId": "all"}


def test_fades() -> None:
    assert steps.wake_values(0, 80, None) == {"on": True, "brightness": 1.0, "mirek": 454}
    assert steps.wake_values(1, 80, 250) == {"on": True, "brightness": 80.0, "mirek": 250}
    assert steps.sleep_values(1, 60, 300, nightlight=False) == {"brightness": 1.0, "mirek": 454}
    assert steps.sleep_values(1, 60, 300, nightlight=True)["brightness"] == 5.0
    assert steps.sleep_values(1, 2, 300, nightlight=True)["brightness"] == 2.0  # never brighter than it was
    assert steps.progress(10, 10, 5) == 1.0


def test_a_lamp_gets_only_what_it_can_do() -> None:
    plug = lamp("p", supports={"dimming": False, "ct": False, "color": False})
    wanted = {"on": True, "brightness": 40, "mirek": 500, "xy": {"x": 0.5, "y": 0.4}}
    assert steps.fit(plug, wanted) == {"on": True}
    assert steps.fit(lamp("a"), wanted) == {"on": True, "brightness": 40, "mirek": 400}
    assert steps.fit(plug, {"brightness": 40}) is None


def test_targets_are_rooms_lumen_zones_home_and_lamps() -> None:
    state = home(lamp("a"), lamp("b"), lamp("c"))
    zones = {"z_1": ["c", "gone"]}
    found = steps.resolve(state, zones, AutoTargets(group_ids=["z_1"], light_ids=["a", "c"]))
    assert [x["id"] for x in found] == ["c", "a"]
    assert len(steps.resolve(state, zones, AutoTargets(group_ids=["home"], light_ids=[]))) == 3


def test_a_whole_room_with_one_state_is_one_group_command() -> None:
    state = home(lamp("a"), lamp("b"))
    targets = AutoTargets(group_ids=["r1"], light_ids=[])
    off = {"on": False}
    one = steps.commands(state, targets, {"a": off, "b": off}, 400)
    assert [(c.target.type, c.target.id, ids) for ids, c in one] == [("grouped_light", "g1", ["a", "b"])]
    two = steps.commands(state, targets, {"a": off, "b": {"on": True}}, 400)
    assert [c.target.type for _, c in two] == ["light", "light"]


def two_rooms() -> Any:
    """Kitchen a, b, c and hall d, e, all on."""
    state = home(*[lamp(i) for i in "abcde"])
    state["rooms"] = [
        {"id": "kitchen", "name": "K", "archetype": "other", "lightIds": ["a", "b", "c"], "groupedLightId": "gk"},
        {"id": "hall", "name": "H", "archetype": "other", "lightIds": ["d", "e"], "groupedLightId": "gh"},
    ]
    return state


def off_targets(*off: str, groups: tuple[str, ...] = ("home",)) -> AutoTargets:
    return AutoTargets(group_ids=list(groups), light_ids=[], off_light_ids=list(off))


def test_a_lamp_that_goes_off_is_never_one_of_the_lamps_meant() -> None:
    state = two_rooms()
    assert [x["id"] for x in steps.resolve(state, {}, off_targets("b", "gone"))] == ["a", "c", "d", "e"]
    named = AutoTargets(group_ids=[], light_ids=["a", "b"], off_light_ids=["b"])
    assert [x["id"] for x in steps.resolve(state, {}, named)] == ["a"]
    # Its room is no group command any more; the other room still is.
    targets = off_targets("b", groups=("kitchen", "hall"))
    values = {x["id"]: {"on": True} for x in steps.resolve(state, {}, targets)}
    sent = steps.commands(state, targets, values, 400)
    assert [(ids, c.target.id) for ids, c in sent] == [(["d", "e"], "gh"), (["a"], "a"), (["c"], "c")]


def test_lamps_go_off_with_the_fewest_commands_and_only_when_they_are_on() -> None:
    def sent(state: Any, targets: AutoTargets, done: tuple[str, ...] = ()) -> list[tuple[list[str], str]]:
        return [(ids, cmd.target.id) for ids, cmd in steps.offs(state, targets, done)]

    state = two_rooms()
    assert sent(state, off_targets()) == [] and sent(state, off_targets("gone")) == []
    assert sent(state, off_targets("a", "d")) == [(["a"], "a"), (["d"], "d")]
    assert sent(state, off_targets("a", "d", "e")) == [(["d", "e"], "gh"), (["a"], "a")]
    assert sent(state, off_targets(*"abcde")) == [(list("abcde"), "all")]
    assert sent(state, off_targets("a", "d", "e"), done=("d",)) == [(["a"], "a"), (["e"], "e")]
    state["lights"][3]["on"] = False
    assert sent(state, off_targets("d", "e")) == [(["e"], "e")]  # one lamp left on: its own command
    state["lights"][4]["on"] = False
    assert sent(state, off_targets("d", "e")) == []


def test_only_lamps_that_go_off_is_enough_to_save() -> None:
    only = make("schedule", targets={"groupIds": [], "lightIds": [], "offLightIds": ["a"]})
    assert only.targets.off_light_ids == ["a"]
    with pytest.raises(ValidationError):
        make("schedule", targets={"groupIds": [], "lightIds": [], "offLightIds": []})


def test_a_long_fade_and_a_change_somebody_else_made() -> None:
    assert steps.command("a", {"on": True}, 1_800_000).transition_ms == 1_800_000
    sent = {"brightness": 50, "mirek": 300}
    assert not steps.differs(lamp("a"), sent)
    assert steps.differs(lamp("a", brightness=80.0), sent)
    assert steps.differs(lamp("a", mirek=None), sent)
