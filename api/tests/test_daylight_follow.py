"""Which lamps Automatic sets and which are the owner's (docs/DAYLIGHT.md "Automatic", "By hand"). Pure."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

from home_api.daylight.follow import LampState, Look, Plan, decide
from home_api.daylight.plan import Command, Lamp
from tests.helpers import lamp


def look(brightness: float = 50, mirek: int = 300, **kw: Any) -> Look:
    base = Look(lambda _: (brightness, mirek), top=70, level=1.0, day=1, after_noon=True)
    return replace(base, **kw)


class House:
    """Lamps that do what they are told, and what is remembered about them."""

    def __init__(self, *lamps: Lamp) -> None:
        self.lamps = {x.id: x for x in lamps}
        self.memory: dict[str, LampState] = {}

    def run(self, at: Look | None = None, rooms: list[str] | None = None) -> list[Command]:
        plan: Plan = decide(self.lamps.values(), self.memory, at or look(), rooms)
        self.memory = plan.memory
        for c in plan.commands:
            old = self.lamps[c.light_id]
            self.lamps[c.light_id] = replace(
                old,
                on=old.on if c.on is None else c.on,
                brightness=c.brightness if c.brightness is not None else old.brightness,
                mirek=c.mirek if c.mirek is not None else old.mirek,
                color_mode="ct" if c.mirek is not None else old.color_mode,
            )
        return plan.commands

    def set(self, lid: str = "a", **kw: Any) -> None:
        self.lamps[lid] = replace(self.lamps[lid], **kw)

    def held(self, lid: str = "a") -> bool:
        return self.memory[lid].held


def on(lid: str = "a", **kw: Any) -> Lamp:
    return lamp(lid, **{"on": True, "brightness": 90.0, "mirek": 250, **kw})


def sent(commands: list[Command]) -> list[tuple[float | None, int | None]]:
    return [(c.brightness, c.mirek) for c in commands]


def test_a_lamp_that_is_on_is_taken_up_at_once() -> None:
    house = House(on())
    (cmd,) = house.run()
    assert (cmd.brightness, cmd.mirek, cmd.transition_ms, cmd.on) == (50, 300, 3000, None)
    assert house.run() == []  # nothing changed


def test_small_changes_wait_and_big_ones_come_in_steps() -> None:
    house = House(on())
    house.run()
    assert house.run(look(54, 314)) == []
    assert sent(house.run(look(55, 300))) == [(55, 300)]
    assert sent(house.run(look(90, 400))) == [(65, 330)]  # at most 10 points and 30 mirek a look
    assert house.run(look(90, 400))[0].transition_ms == 60_000


def test_a_change_of_direction_needs_twice_as_much() -> None:
    house = House(on())
    house.run()
    house.run(look(56, 320))
    assert house.run(look(48, 300)) == []  # back down: 10 points or 30 mirek
    assert sent(house.run(look(46, 300))) == [(46, 300)]


def test_the_last_small_step_to_an_end_and_coarse_steps_on_a_busy_day() -> None:
    house = House(on())
    house.run(look(67, 300))
    assert sent(house.run(look(70, 300))) == [(70, 300)]
    house.run(look(60, 300))
    assert house.run(look(65, 300, coarse=True)) == []
    assert house.run(look(70, 300, coarse=True)) != []


def test_it_says_on_or_off_to_no_lamp_outside_dusk_and_the_off_time() -> None:
    house = House(lamp("a"), on("b"))
    commands = house.run() + house.run(look(10, 454))
    assert {c.light_id for c in commands} == {"b"} and all(c.on is None for c in commands)


def test_changed_by_hand_is_held() -> None:
    for change in ({"brightness": 80.0}, {"mirek": 370}, {"color_mode": "xy"}, {"effect": True}):
        house = House(on())
        house.run()
        house.set(**change)
        assert house.run(look(70, 370)) == [], change
        assert house.held()


def test_off_and_plainly_on_again_is_followed_again() -> None:
    house = House(on())
    house.run()
    house.set(brightness=80.0)
    house.run()
    house.set(on=False)
    assert house.run() == [] and not house.held()
    house.set(on=True)
    assert sent(house.run(look(30, 400))) == [(30, 400)]


def test_a_scene_that_turns_a_lamp_on_holds_it() -> None:
    house = House(lamp("a", brightness=40.0, mirek=300))
    house.run()
    house.set(on=True, brightness=100.0, mirek=200)
    assert house.run() == [] and house.held()
    assert house.run() == []


def test_a_power_cut_is_not_a_hand_change() -> None:
    house = House(on())
    house.run()
    house.set(reachable=False)
    assert house.run() == []
    house.set(reachable=True, brightness=100.0, mirek=370)
    assert sent(house.run()) == [(50, 300)]


def test_an_effect_is_left_until_a_press_asks_for_the_lamp() -> None:
    house = House(on(effect=True))
    assert house.run() == []
    (cmd,) = house.run(look(press=5.0))
    assert cmd.stop_effect and cmd.to_contract()["effect"] == {"name": "no_effect"}


def test_a_new_day_gives_every_lamp_back() -> None:
    house = House(on())
    house.run()
    house.set(brightness=80.0)
    house.run()
    house.memory = {k: m.new_day() for k, m in house.memory.items()}
    assert sent(house.run()) == [(50, 300)]


def test_a_night_light_set_by_the_owner_is_not_raised_at_four() -> None:
    house = House(on())
    house.run()
    house.set(brightness=1.0)
    house.run()
    house.memory = {k: LampState.from_json(m.new_day().to_json()) for k, m in house.memory.items()}
    assert house.run(look(10, 454)) == [] and house.held()
    assert house.run(look(40, 300)) == [] and house.held()  # nor when the morning comes
    house.set(on=False)
    house.run()
    house.set(on=True)
    assert sent(house.run(look(40, 300))) == [(40, 300)]


def test_a_night_light_without_signal_at_four_is_still_left_alone() -> None:
    house = House(on())
    house.run()
    house.set(brightness=1.0)
    house.run()
    house.set(reachable=False)
    house.memory = {k: m.new_day() for k, m in house.memory.items()}
    house.run()
    house.set(reachable=True)
    assert house.run(look(10, 454)) == [] and house.held()


def test_a_press_reaches_each_lamp_once() -> None:
    house = House(on("a"), on("b"))
    house.run()
    house.set("a", brightness=80.0)
    house.run()
    assert [c.light_id for c in house.run(look(press=5.0))] == ["a", "b"]
    assert not house.held("a")
    assert house.run(look(press=5.0)) == []


def test_dusk_turns_a_lamp_on_once_and_ramps_it() -> None:
    house = House(lamp("a"))
    (first,) = house.run(look(70, 370, level=0.5, dusk=True))
    assert first.brightness == 40 and first.transition_ms == 60_000  # 10 + (70 - 10) * 0.5
    assert sent(house.run(look(70, 370, level=0.8, dusk=True))) == [(50, 370)]
    house.run(look(70, 370, level=1.0, dusk=True))
    assert house.lamps["a"].brightness == 60 and not house.memory["a"].ramp
    house.set(on=False)
    assert house.run(look(dusk=True)) == [] == house.run(look(dusk=True))
    assert house.run(look(dusk=True, day=2)) == []  # somebody turned it off: nor the next evening


def test_a_lamp_somebody_turned_off_stays_off_at_dusk_whenever_that_was() -> None:
    house = House(on())
    house.run()
    house.set(on=False)
    assert house.run(look(dusk=True)) == []
    morning = House(on())
    morning.run(look(after_noon=False))
    morning.set(on=False)
    assert morning.run(look(dusk=True)) == []
    morning.set(on=True)
    morning.run()
    assert not morning.memory["a"].off_by_hand  # on again: Automatic's as before


def test_plugs_come_on_half_way_and_are_not_followed() -> None:
    house = House(lamp("a", dimming=False, ct=False))
    assert house.run(look(level=0.4, dusk=True)) == []
    (cmd,) = house.run(look(level=0.5, dusk=True))
    assert cmd.on and cmd.brightness is None and cmd.mirek is None
    assert house.run(look(press=5.0)) == []


def test_only_the_chosen_rooms_and_each_lamp_within_its_reach() -> None:
    house = House(on("a", room="kitchen", mirek_range=(153, 280)), on("b", room="bedroom"))
    (cmd,) = house.run(rooms=["kitchen"])
    assert (cmd.light_id, cmd.mirek) == ("a", 280)
    assert house.memory["b"].last is None


def test_only_the_picked_lamps_even_at_dusk() -> None:
    house = House(on("a", room="kitchen"), on("b", room="bathroom", on=False), on("c", on=False))
    plan = decide(house.lamps.values(), {}, look(dusk=True, level=0.8), ["bathroom"], ["a", "c"])
    assert sorted(x.light_id for x in plan.commands) == ["a", "c"]
    assert plan.memory["b"].last is None
    assert decide(house.lamps.values(), {}, look(dusk=True, level=0.8), None, []).commands == []


def test_memory_survives_saving() -> None:
    house = House(on("a"), lamp("b", brightness=20.0, mirek=300))
    house.run()
    house.run(look(70, 370))
    for state in house.memory.values():
        assert LampState.from_json(state.to_json()) == state
    assert LampState.from_json("x") == LampState()


def test_a_colour_scene_on_a_lamp_that_was_off_is_not_taken_for_a_switch() -> None:
    house = House(on(color_mode="xy", mirek=None, xy=(0.6, 0.35), brightness=60.0))
    house.set(on=False)
    house.run()
    house.set(on=True, xy=(0.2, 0.2))  # a scene with another colour, the same brightness
    assert house.run() == []
    assert house.held()


def test_the_same_colour_switched_on_again_follows() -> None:
    house = House(on(color_mode="xy", mirek=None, xy=(0.6, 0.35), brightness=60.0))
    house.set(on=False)
    house.run()
    house.set(on=True, xy=(0.601, 0.349))
    assert sent(house.run()) == [(50, 300)]


def test_a_lost_signal_does_not_take_a_lamp_from_the_owner() -> None:
    house = House(on())
    house.run()
    house.set(brightness=5.0, mirek=450)
    house.run()
    assert house.held()
    house.set(reachable=False)
    house.run()
    house.set(reachable=True)
    assert house.run() == []
    assert house.held()
    # Back with something else (a power cut's own start): taken up again.
    house.set(reachable=False)
    house.run()
    house.set(reachable=True, brightness=100.0, mirek=366)
    assert sent(house.run()) == [(50, 300)]


def test_a_dusk_ramp_never_goes_above_what_the_hour_allows() -> None:
    house = House(lamp("a"))
    (cmd,) = house.run(look(18, 435, dusk=True, level=0.5, top=70))
    assert cmd.brightness == 18


def test_one_lamp_given_back() -> None:
    house = House(on("a"), on("b"))
    house.run()
    house.set("a", brightness=5.0)
    house.set("b", brightness=6.0)
    house.run()
    house.memory["a"] = replace(house.memory["a"], held=False, last=None, asked=True)
    assert [c.light_id for c in house.run()] == ["a"]
    assert house.held("b")
    assert not house.memory["a"].asked
    assert LampState.from_json(replace(house.memory["a"], asked=True).to_json()).asked


def test_off_at_seven_and_on_at_four_is_the_light_for_four() -> None:
    house = House(on())
    house.run(look(60, 350, after_noon=False))
    house.set(on=False)
    for _ in range(5):
        assert house.run(look(80, 230)) == []
    house.set(on=True)  # as it was at seven
    assert sent(house.run(look(70, 360))) == [(70, 360)]


def test_the_off_time_turns_lamps_off_once_also_one_set_by_hand() -> None:
    house = House(on("a"), on("b"), lamp("c"))
    house.run()
    house.set("b", brightness=95.0)
    house.run()
    off = house.run(look(off=7))
    assert [(c.light_id, c.on, c.brightness) for c in off] == [("a", False, None), ("b", False, None)]
    house.set("a", on=True)  # somebody is still up
    house.set("c", on=True)
    assert all(c.on is None for c in house.run(look(off=7)))
    assert house.lamps["a"].on and house.lamps["c"].on


def test_a_lamp_the_off_time_turned_off_comes_on_at_the_next_dusk_but_not_the_same_evening() -> None:
    house = House(on())
    house.run()
    house.run(look(off=7))
    assert house.run(look(dusk=True)) == []
    (cmd,) = house.run(look(dusk=True, day=2))
    assert cmd.on is True


def test_the_memory_of_an_off_survives_being_stored() -> None:
    house = House(on())
    house.run()
    house.set(on=False)
    house.run()
    kept = LampState.from_json(house.memory["a"].to_json())
    assert kept.off_by_hand and kept == house.memory["a"]
    assert LampState.from_json({"seen": {"brightness": 5}, "onDay": 3}).was_on()  # from before v1.35


def test_my_day_just_changed_goes_straight_there_but_not_for_a_lamp_set_by_hand() -> None:
    house = House(on("a"), on("b"))
    house.run()
    house.set("b", brightness=95.0)
    house.run()
    assert [(c.light_id, c.brightness, c.mirek) for c in house.run(look(90, 400, jump=True))] == [("a", 90, 400)]


def test_a_part_of_my_day_is_met_exactly() -> None:
    house = House(on())
    house.run(look(47, 300))
    assert house.run(look(50, 300)) == []
    assert sent(house.run(look(50, 300, settled=lambda _: True))) == [(50, 300)]


def test_a_lamp_turned_off_by_hand_is_still_that_when_it_is_picked_again() -> None:
    house = House(on("a", room="kitchen"))
    house.run()
    house.set(on=False)
    house.run()
    house.run(rooms=["bedroom"])
    assert house.run(look(dusk=True), rooms=["kitchen"]) == []
