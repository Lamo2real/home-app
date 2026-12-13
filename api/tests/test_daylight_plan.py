"""Per-lamp decisions (docs/DAYLIGHT.md "What the lamps do", "Never fight the owner"). Pure, no Hue."""

from __future__ import annotations

from dataclasses import replace

from home_api.daylight.plan import (
    DARK_MIREK,
    MIN_BRIGHTNESS,
    START_MIREK,
    Lamp,
    Memory,
    Sent,
    changed_by_hand,
    decide,
    step_due,
    target_brightness,
)


def lamp(lid: str = "l1", **kw: object) -> Lamp:
    base = Lamp(
        id=lid,
        room_id="r1",
        on=False,
        brightness=0.0,
        mirek=None,
        color_mode="ct",
        dimming=True,
        ct=True,
        mirek_range=(153, 454),
        reachable=True,
    )
    return replace(base, **kw)  # type: ignore[arg-type]


def test_nothing_before_the_evening_starts() -> None:
    plan = decide([lamp()], {}, 0.0, 70, None)
    assert plan.commands == [] and plan.memory == {}


def test_an_off_lamp_comes_on_dim_and_cool_and_fades_in() -> None:
    plan = decide([lamp()], {}, 0.0001, 70, None)
    [cmd] = plan.commands
    assert cmd.on and cmd.brightness == MIN_BRIGHTNESS and cmd.mirek == START_MIREK
    assert cmd.transition_ms == 60_000
    assert cmd.to_contract() == {
        "target": {"type": "light", "id": "l1"},
        "on": True,
        "brightness": 10.0,
        "mirek": 250,
        "transitionMs": 60_000,
    }
    assert plan.memory["l1"] == Memory(last=Sent(10.0, 250))


def test_full_dark_is_the_owners_brightness_and_warm_white() -> None:
    [cmd] = decide([lamp()], {}, 1.0, 40, None).commands
    assert (cmd.brightness, cmd.mirek) == (40.0, DARK_MIREK)
    assert target_brightness(1.0, 100) == 100.0


def test_a_lamp_already_on_is_the_owners() -> None:
    plan = decide([lamp(on=True, brightness=30, mirek=300)], {}, 0.5, 70, None)
    assert plan.commands == []
    assert plan.memory["l1"].owner and plan.hands_off == ["l1"]
    # ...for the rest of the evening.
    assert decide([lamp(on=False)], plan.memory, 0.9, 70, None).commands == []


def ours(bri: float, mirek: int, prev: Sent | None = None) -> Memory:
    return Memory(last=Sent(bri, mirek), prev=prev)


def test_small_steps_are_skipped_and_big_ones_sent() -> None:
    mem = {"l1": ours(10.0, 250)}
    on = lamp(on=True, brightness=10.0, mirek=250)
    assert decide([on], mem, 0.03, 70, None).commands == []  # +1.8 %, +3.6 mirek
    [cmd] = decide([on], mem, 0.2, 70, None).commands
    assert cmd.brightness == 22.0 and cmd.mirek == 274
    assert decide([on], mem, 0.2, 70, None).memory["l1"] == Memory(last=Sent(22.0, 274), prev=Sent(10.0, 250))


def test_the_last_small_step_at_full_dark_is_sent() -> None:
    mem = {"l1": ours(68.0, 366)}
    [cmd] = decide([lamp(on=True, brightness=68.0, mirek=366)], mem, 1.0, 70, None).commands
    assert (cmd.brightness, cmd.mirek) == (70.0, 370)


def test_never_dimmer_or_cooler_within_an_evening() -> None:
    mem = {"l1": ours(50.0, 330)}
    plan = decide([lamp(on=True, brightness=50.0, mirek=330)], mem, 0.1, 70, None)
    assert plan.commands == []
    # The owner lowered the night brightness mid-evening: lamps keep what they have.
    plan = decide([lamp(on=True, brightness=50.0, mirek=330)], mem, 0.9, 30, None)
    assert all(c.brightness is None or c.brightness >= 50 for c in plan.commands)


def test_hand_changes_are_left_alone() -> None:
    mem = ours(40.0, 320, prev=Sent(30.0, 300))
    assert changed_by_hand(lamp(on=False), mem)  # turned off
    assert changed_by_hand(lamp(on=True, brightness=40, mirek=None, color_mode="xy"), mem)  # a colour
    assert changed_by_hand(lamp(on=True, brightness=80, mirek=320), mem)  # brighter by hand
    assert changed_by_hand(lamp(on=True, brightness=40, mirek=200), mem)  # cooler by hand
    # Still fading from the previous step, or Hue's rounding: not a hand change.
    assert not changed_by_hand(lamp(on=True, brightness=34.5, mirek=310), mem)
    assert not changed_by_hand(lamp(on=True, brightness=41.9, mirek=325), mem)
    plan = decide([lamp(on=True, brightness=80, mirek=320)], {"l1": mem}, 1.0, 70, None)
    assert plan.commands == [] and plan.memory["l1"].owner and plan.hands_off == ["l1"]


def test_unreachable_lamps_are_skipped_not_taken() -> None:
    plan = decide([lamp(reachable=False)], {}, 0.5, 70, None)
    assert plan.commands == [] and "l1" not in plan.memory


def test_only_the_chosen_rooms() -> None:
    lamps = [lamp("a", room_id="r1"), lamp("b", room_id="r2"), lamp("c", room_id=None)]
    assert [c.light_id for c in decide(lamps, {}, 0.5, 70, ["r2"]).commands] == ["b"]
    assert [c.light_id for c in decide(lamps, {}, 0.5, 70, None).commands] == ["a", "b", "c"]
    assert decide(lamps, {}, 0.5, 70, []).commands == []


def test_what_each_lamp_can_do() -> None:
    white = lamp("w", ct=False)
    plain = lamp("p", ct=False, dimming=False)
    narrow = lamp("n", mirek_range=(153, 300))
    plan = decide([white, plain, narrow], {}, 0.3, 70, None)
    by_id = {c.light_id: c for c in plan.commands}
    assert by_id["w"].mirek is None and by_id["w"].brightness is not None
    assert "p" not in by_id  # on/off lamps wait for half way
    assert by_id["n"].mirek is not None and by_id["n"].mirek <= 300
    [cmd] = decide([plain], {}, 0.6, 70, None).commands
    assert cmd.on and cmd.brightness is None and cmd.mirek is None
    assert cmd.to_contract() == {"target": {"type": "light", "id": "p"}, "on": True, "transitionMs": 60_000}


def test_the_worker_never_turns_a_lamp_off() -> None:
    lamps = [lamp(f"l{i}", on=i % 2 == 0, brightness=float(i)) for i in range(10)]
    mem: dict[str, Memory] = {}
    for step in range(1, 21):
        plan = decide(lamps, mem, step / 20, 70, None)
        mem = plan.memory
        assert all(c.on for c in plan.commands)


def test_a_step_is_due_only_when_a_lamp_would_change() -> None:
    assert not step_due(0.0, None, 70)
    assert step_due(0.01, None, 70)  # the first run of the evening
    assert not step_due(0.05, 0.01, 70)
    assert step_due(0.2, 0.01, 70)
    assert step_due(1.0, 0.99, 70)
    assert not step_due(1.0, 1.0, 70)
    assert step_due(0.5, 0.48, 20)  # on/off lamps come on at half way


def test_memory_round_trips_through_json() -> None:
    mem = Memory(owner=False, last=Sent(20.0, 280), prev=Sent(None, 250))
    assert Memory.from_json(mem.to_json()) == mem
    assert Memory.from_json("junk") == Memory()
    assert Memory.from_json({"owner": True}) == Memory(owner=True)
