"""The layout's `building` (docs/BUILDING.md "The data", CONTRACT v1.13): kept as sent, limits enforced."""

from __future__ import annotations

import json
from typing import Any

import pytest

from home_api.models import BUILDING_MAX_HOLES, BUILDING_MAX_POINTS
from home_api.services import Services
from tests.conftest import USER, call, event


def building(**change: Any) -> dict[str, Any]:
    return {
        "footprint": [[-10, -6], [14, -6], [14, 8], [-10, 8]],
        "holes": [[[-2, -1], [4, -1], [4, 3], [-2, 3]]],
        "levels": 6,
        "levelHeight": 3.1,
        "floor": 3,
        "roof": "pitched",
        "roofHeight": 2.5,
        "origin": [1.5, 0.25],
        "osmId": "way/123456",
        **change,
    }


def put(b: Any) -> tuple[int, dict[str, Any]]:
    body = {"version": 0, "name": "Flat", "placeholder": False, "rooms": [], "walls": [], "fixtures": [],
            "furniture": [], "building": b}  # fmt: skip
    status, out, _ = call(event("PUT", "/api/layout", claims=USER, body=body))
    return status, out


def test_building_is_kept_and_read_back(svc: Services) -> None:
    status, saved = put(building())
    assert status == 200, saved
    assert saved["building"] == building()
    status, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, got["building"]) == (200, saved["building"])


def test_optional_parts_may_be_left_out(svc: Services) -> None:
    b = building(roof="flat")
    for key in ("holes", "roofHeight", "osmId"):
        del b[key]
    status, saved = put(b)
    assert status == 200, saved
    assert saved["building"] == b


def test_other_keys_are_dropped_never_stored(svc: Services) -> None:
    status, saved = put(building(name="Example Street 12", address={"street": "Example Street"}))
    assert status == 200, saved
    assert saved["building"] == building()


def test_largest_building_is_accepted(svc: Services) -> None:
    ring = [[999.0 * (i % 2), float(i)] for i in range(BUILDING_MAX_POINTS)]
    status, saved = put(building(footprint=ring, holes=[ring[:3]] * BUILDING_MAX_HOLES, levels=200, floor=199))
    assert status == 200, saved


def test_the_walls_colour_is_kept(svc: Services) -> None:
    status, _ = put(building(colour="#8c4a38"))
    assert status == 200
    _, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert got["building"]["colour"] == "#8c4a38"


@pytest.mark.parametrize("bad", ["red", "#FFF", "#8C4A38", "#8c4a3"])
def test_a_colour_that_is_not_one_is_rejected(svc: Services, bad: str) -> None:
    status, _ = put(building(colour=bad))
    assert status == 400


@pytest.mark.parametrize(
    ("change", "where"),
    [
        ({"footprint": [[0, 0], [1, 0]]}, "building.footprint"),
        ({"footprint": [[0, 0]] * (BUILDING_MAX_POINTS + 1)}, "building.footprint"),
        ({"footprint": [[1000.5, 0], [0, 1], [1, 1]]}, "building.footprint"),
        ({"holes": [[[0, 0], [1, 0], [1, 1]]] * (BUILDING_MAX_HOLES + 1)}, "building.holes"),
        ({"levels": 0}, "building.levels"),
        ({"levels": 201}, "building.levels"),
        ({"levels": 6.5}, "building.levels"),
        ({"levels": "6"}, "building.levels"),
        ({"levelHeight": 1.9}, "building.levelHeight"),
        ({"levelHeight": 10.5}, "building.levelHeight"),
        ({"floor": -1}, "building.floor"),
        ({"floor": 6}, "building"),
        ({"roof": "dome"}, "building.roof"),
        ({"roofHeight": 31}, "building.roofHeight"),
        ({"roof": "flat"}, "building"),
        ({"origin": [0, 1001]}, "building.origin"),
        ({"osmId": "node/1"}, "building.osmId"),
        ({"osmId": "way/12; drop"}, "building.osmId"),
    ],
)
def test_out_of_range_is_rejected(svc: Services, change: dict[str, Any], where: str) -> None:
    status, out = put(building(**change))
    assert status == 400, out
    assert out["error"]["code"] == "invalid_request"
    assert out["error"]["message"].startswith(where), out["error"]["message"]


@pytest.mark.parametrize("bad", ["NaN", "Infinity"])
def test_non_finite_numbers_are_rejected(svc: Services, bad: str) -> None:
    body = {"version": 0, "name": "Flat", "placeholder": False, "rooms": [], "walls": [], "fixtures": [],
            "furniture": [], "building": building(levelHeight="BAD")}  # fmt: skip
    raw = json.dumps(body).replace('"BAD"', bad)
    status, out, _ = call(event("PUT", "/api/layout", claims=USER, raw_body=raw))
    assert status == 400, out
    assert out["error"]["message"].startswith("building.levelHeight")


@pytest.mark.parametrize("answer", [True, False])
def test_the_answer_about_the_street_is_kept(svc: Services, answer: bool) -> None:
    status, saved = put(building(streetOk=answer))
    assert status == 200, saved
    assert saved["building"]["streetOk"] is answer
    status, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, got["building"]["streetOk"]) == (200, answer)


@pytest.mark.parametrize("bad", ["yes", 1, 0, "way/1"])
def test_an_answer_about_the_street_that_is_not_one_is_rejected(svc: Services, bad: Any) -> None:
    status, out = put(building(streetOk=bad))
    assert status == 400, out
    assert out["error"]["code"] == "invalid_request"
