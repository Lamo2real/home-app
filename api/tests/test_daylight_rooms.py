"""Which daylight reaches which room (docs/DAYLIGHT.md "Automatic", "Rooms"). Pure; made-up floor plans."""

from __future__ import annotations

from typing import Any

import pytest

from home_api.daylight import rooms


def room(rid: str, x: float, z: float, **kw: Any) -> dict[str, Any]:
    polygon = [[x, z], [x + 4, z], [x + 4, z + 4], [x, z + 4]]
    return {"id": rid, "archetype": "other", "polygon": polygon, **kw}


def wall(a: list[float], b: list[float], *openings: dict[str, Any], **kw: Any) -> dict[str, Any]:
    return {"a": a, "b": b, "openings": list(openings), **kw}


WINDOW = {"kind": "window", "at": 2, "width": 1.2}


def plan(*walls: dict[str, Any], **kw: Any) -> dict[str, Any]:
    return {"placeholder": False, "rooms": [room("a", 0, 0)], "walls": list(walls), "fixtures": [], **kw}


NORTH_WALL = wall([0, 0], [4, 0], WINDOW)
SOUTH_WALL = wall([0, 4], [4, 4], WINDOW)


def bearings(home: rooms.Home, rid: str = "a") -> list[float]:
    return [round(w.bearing or 0.0, 3) for w in home.rooms[rid].windows]


def test_windows_face_out_and_north_turns_them() -> None:
    home = rooms.read(plan(NORTH_WALL, SOUTH_WALL), 0)
    assert bearings(home) == [0, 180]
    assert home.rooms["a"].floor == 16
    assert home.rooms["a"].windows[0].area == 1.5  # 1.2 wide, from 0.9 to 2.15
    assert bearings(rooms.read(plan(NORTH_WALL, SOUTH_WALL), 90)) == [270, 90]


def test_a_low_wall_and_a_sill_above_the_head() -> None:
    low = wall([0, 0], [4, 0], WINDOW, height=1.9)
    high = wall([0, 4], [4, 4], {**WINDOW, "sill": 2.5})
    assert [w.area for w in rooms.read(plan(low, high), 0).rooms["a"].windows] == pytest.approx([1.2, 0.0])


def test_a_window_into_another_room_counts_only_onto_a_balcony() -> None:
    between = wall([4, 0], [4, 4], WINDOW)
    two = plan(between, rooms=[room("a", 0, 0), room("b", 4, 0)])
    assert rooms.read(two, 0).rooms["a"].windows == () == rooms.read(two, 0).rooms["b"].windows
    balcony = plan(between, rooms=[room("a", 0, 0), room("b", 4, 0, archetype="balcony")])
    assert bearings(rooms.read(balcony, 0)) == [90]


def test_a_lamp_finds_its_room() -> None:
    layout = plan(
        NORTH_WALL,
        rooms=[room("a", 0, 0, hueRoomId="h1"), room("b", 10, 0)],
        fixtures=[{"hueLightId": "l1", "roomId": "b"}],
    )
    home = rooms.read(layout, 0)
    assert home.room_for("l1", "h1") is home.rooms["b"]  # where it stands on the plan
    assert home.room_for("l2", "h1") is home.rooms["a"]  # by its Hue room
    assert home.room_for("l3", "h9") is rooms.TYPICAL
    assert home.room_for("l3", None) is rooms.TYPICAL
    assert home.rooms["b"].windows == ()  # a real room with no window, on a plan that has windows


def test_an_example_plan_or_one_without_windows_is_a_typical_room() -> None:
    for layout in (None, {}, plan(), plan(NORTH_WALL, placeholder=True)):
        assert rooms.read(layout, 0).room_for("l1", "h1") is rooms.TYPICAL


def test_the_own_building_shades_the_sun() -> None:
    def south_window(footprint: list[list[float]]) -> rooms.Window:
        building = {"footprint": footprint, "levels": 5, "levelHeight": 3, "floor": 0}
        return rooms.read(plan(SOUTH_WALL, building=building), 0).rooms["a"].windows[0]

    # A wing 10 m further south, 13.5 m above the window: the sun must stand above about 53 degrees.
    wing = south_window([[-20, 14.3], [20, 14.3], [20, 20], [-20, 20]])
    assert rooms.shade(wing, 180, 20) == 0
    assert rooms.shade(wing, 180, 70) == 1
    assert 0 < rooms.shade(wing, 180, 53.5) < 1
    assert rooms.shade(wing, 0, 20) == 1  # nothing that way
    # The home's own wall drawn a little off is not a neighbour.
    own = south_window([[-20, -5], [20, -5], [20, 5], [-20, 5]])
    assert rooms.shade(own, 180, 5) == 1


def test_an_odd_plan_is_read_past() -> None:
    layout = plan(NORTH_WALL, {"a": "x", "b": [0, 0]}, rooms=[room("a", 0, 0), {"id": "bad", "polygon": [[1, 2]]}])
    assert list(rooms.read(layout, 0).rooms) == ["a"]


def test_every_bulb_of_a_lamp_is_in_its_room() -> None:
    home = rooms.read(
        plan(
            wall([0, 0], [4, 0], {"kind": "window", "at": 2, "width": 1}),
            fixtures=[{"hueLightId": "l1", "bulbs": ["l2", "l3"], "roomId": "a"}],
        ),
        0,
    )
    assert home.lamps == {"l1": "a", "l2": "a", "l3": "a"}
