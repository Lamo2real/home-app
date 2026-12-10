"""docs/LAYOUT-EDITOR.md "Validation": the API rejects (400) only what cannot be drawn or stored."""

from __future__ import annotations

import copy
import json
import random
import uuid
import zlib
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from home_api.models import (
    MAX_FIXTURES,
    MAX_FURNITURE,
    MAX_OPENINGS_PER_WALL,
    MAX_ROOM_CORNERS,
    MAX_ROOMS,
    MAX_WALLS,
)
from home_api.services import Services
from home_api.store import HOME_PK, MAX_LAYOUT_STORED_BYTES
from tests.conftest import TABLE, USER, call, event

DEMO_LAYOUT = Path(__file__).resolve().parents[2] / "web" / "src" / "engine" / "demo-layout.json"


def base() -> dict[str, Any]:
    return {
        "version": 0,
        "name": "Flat",
        "placeholder": False,
        "rooms": [{"id": "r1", "name": "Living", "archetype": "living_room", "polygon": [[0, 0], [4, 0], [4, 3]]}],
        "walls": [
            {
                "a": [0, 0],
                "b": [4, 0],
                "height": 2.6,
                "thickness": 0.12,
                "openings": [{"at": 1.2, "width": 0.9, "kind": "window", "sill": 0.9, "head": 2.1}],
            }
        ],
        "fixtures": [{"id": "f1", "kind": "pendant", "roomId": "r1", "position": [2, 2.1, 1.5], "hueLightId": "l1"}],
        "furniture": [
            {"id": "u1", "kind": "sofa", "roomId": "r1", "position": [1, 0, 1], "rotation": 1.57, "size": [2, 0.8, 0.9]}
        ],
    }


def put(body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
    status, out, _ = call(event("PUT", "/api/layout", claims=USER, body=body))
    return status, out


def assert_rejected(body: dict[str, Any], code: str = "invalid_request") -> str:
    status, out = put(body)
    assert status == 400, out
    assert out["error"]["code"] == code
    message: str = out["error"]["message"]
    return message


def test_demo_layout_is_accepted(svc: Services) -> None:
    demo = json.loads(DEMO_LAYOUT.read_text())
    demo["version"] = 0
    status, saved = put(demo)
    assert status == 200, saved
    assert saved == {**demo, "version": 1}


def test_boundary_values_are_accepted(svc: Services) -> None:
    body = base()
    body["rooms"][0]["polygon"] = [[-200, -200], [200, -200], [200, 200]]
    body["walls"][0].update(a=[-200, 200], b=[200, 200], height=50, thickness=0.01)
    body["walls"][0]["openings"][0].update(at=-200, width=50, sill=0, head=50)
    body["fixtures"][0]["position"] = [200, -200, 200]
    body["furniture"][0].update(kind="a" * 32, rotation=-1e6, size=[50, 0.001, 50])
    body["furniture"][0]["id"] = "x" * 64
    body["name"] = "n" * 80
    body["rooms"][0]["name"] = "n" * 80
    status, saved = put(body)
    assert status == 200, saved
    assert saved["furniture"][0]["size"] == [50, 0.001, 50]


def test_door_far_along_a_long_wall_is_accepted(svc: Services) -> None:
    """A wall from corner to corner of the coordinate range is longer than 200 m; its doors still save."""
    body = base()
    body["walls"][0].update(a=[-200, -200], b=[200, 200])
    body["walls"][0]["openings"][0].update(at=565, width=0.9)
    status, saved = put(body)
    assert status == 200, saved
    assert saved["walls"][0]["openings"][0]["at"] == 565


def _set(path: str, value: Any) -> Callable[[dict[str, Any]], None]:
    def apply(body: dict[str, Any]) -> None:
        *head, last = path.split(".")
        node: Any = body
        for key in head:
            node = node[int(key)] if isinstance(node, list) else node[key]
        if isinstance(node, list):
            node[int(last)] = value
        else:
            node[last] = value

    return apply


@pytest.mark.parametrize(
    ("change", "where"),
    [
        (_set("rooms.0.polygon.1.0", 200.01), "rooms.0.polygon.1.0"),
        (_set("walls.0.a.1", -200.5), "walls.0.a.1"),
        (_set("fixtures.0.position.2", 1e9), "fixtures.0.position.2"),
        (_set("furniture.0.position.0", -201), "furniture.0.position.0"),
        (_set("walls.0.openings.0.at", 566), "walls.0.openings.0.at"),
        (_set("walls.0.openings.0.at", -200.5), "walls.0.openings.0.at"),
        (_set("walls.0.height", 0), "walls.0.height"),
        (_set("walls.0.thickness", -0.1), "walls.0.thickness"),
        (_set("walls.0.height", 50.01), "walls.0.height"),
        (_set("walls.0.openings.0.width", 0), "walls.0.openings.0.width"),
        (_set("walls.0.openings.0.head", 0), "walls.0.openings.0.head"),
        (_set("walls.0.openings.0.sill", -0.01), "walls.0.openings.0.sill"),
        (_set("walls.0.openings.0.sill", 51), "walls.0.openings.0.sill"),
        (_set("furniture.0.size.1", 0), "furniture.0.size.1"),
        (_set("furniture.0.size.0", 60), "furniture.0.size.0"),
        (_set("furniture.0.size", [1, 1]), "furniture.0.size"),
        (_set("rooms.0.polygon", [[0, 0], [1, 0]]), "rooms.0.polygon"),
        (_set("rooms.0.polygon", [[0, 0]] * (MAX_ROOM_CORNERS + 1)), "rooms.0.polygon"),
        (_set("rooms.0.polygon.0", [0, 0, 0]), "rooms.0.polygon.0"),
        (_set("rooms.0.id", ""), "rooms.0.id"),
        (_set("rooms.0.id", "r" * 65), "rooms.0.id"),
        (_set("rooms.0.name", "n" * 81), "rooms.0.name"),
        (_set("rooms.0.hueRoomId", "h" * 65), "rooms.0.hueRoomId"),
        (_set("name", "n" * 81), "name"),
        (_set("fixtures.0.id", "f" * 65), "fixtures.0.id"),
        (_set("fixtures.0.roomId", ""), "fixtures.0.roomId"),
        (_set("fixtures.0.hueLightId", "l" * 65), "fixtures.0.hueLightId"),
        (_set("furniture.0.roomId", "r" * 65), "furniture.0.roomId"),
        (_set("furniture.0.kind", "Sofa"), "furniture.0.kind"),
        (_set("furniture.0.kind", "sofa-2"), "furniture.0.kind"),
        (_set("furniture.0.kind", ""), "furniture.0.kind"),
        (_set("furniture.0.kind", "a" * 33), "furniture.0.kind"),
        (_set("walls.0.openings", [{"at": 0.1, "width": 0.1, "kind": "door"}] * (MAX_OPENINGS_PER_WALL + 1)), "walls"),
    ],
)
def test_out_of_bounds_is_rejected(svc: Services, change: Callable[[dict[str, Any]], None], where: str) -> None:
    body = base()
    change(body)
    assert assert_rejected(body).startswith(where)


@pytest.mark.parametrize("token", ["NaN", "Infinity", "-Infinity", "1e400"])
@pytest.mark.parametrize(
    "path",
    ["rooms.0.polygon.0.0", "walls.0.b.0", "walls.0.height", "furniture.0.rotation", "fixtures.0.position.1"],
)
def test_non_finite_numbers_are_rejected(svc: Services, token: str, path: str) -> None:
    body = base()
    marker = 123456.789
    _set(path, marker)(body)
    raw = json.dumps(body).replace(str(marker), token)
    status, out, _ = call(event("PUT", "/api/layout", claims=USER, raw_body=raw))
    assert status == 400, out
    assert out["error"]["code"] == "invalid_request"
    assert out["error"]["message"].startswith(path)


@pytest.mark.parametrize("kind", ["rooms", "fixtures", "furniture"])
def test_duplicate_ids_are_rejected(svc: Services, kind: str) -> None:
    body = base()
    body[kind].append(copy.deepcopy(body[kind][0]))
    message = assert_rejected(body)
    assert f"duplicate id {body[kind][0]['id']!r} in {kind}" in message


def test_same_id_in_different_lists_is_allowed(svc: Services) -> None:
    body = base()
    body["fixtures"][0]["id"] = "r1"
    body["furniture"][0]["id"] = "r1"
    assert put(body)[0] == 200


def _room(n: int) -> dict[str, Any]:
    return {"id": f"r{n}", "name": "Room", "archetype": "other", "polygon": [[0, 0], [1, 0], [1, 1]]}


def _wall(n: int) -> dict[str, Any]:
    return {"a": [0, 0], "b": [1, 0]}


def _fixture(n: int) -> dict[str, Any]:
    return {"id": f"f{n}", "kind": "spot", "roomId": "r1", "position": [0, 2, 0]}


def _furniture(n: int) -> dict[str, Any]:
    return {"id": f"u{n}", "kind": "chair", "roomId": "r1", "position": [0, 0, 0]}


@pytest.mark.parametrize(
    ("key", "cap", "make"),
    [
        ("walls", MAX_WALLS, _wall),
        ("rooms", MAX_ROOMS, _room),
        ("fixtures", MAX_FIXTURES, _fixture),
        ("furniture", MAX_FURNITURE, _furniture),
    ],
)
def test_list_caps(svc: Services, key: str, cap: int, make: Callable[[int], dict[str, Any]]) -> None:
    body = base()
    body[key] = [make(n) for n in range(cap + 1)]
    assert assert_rejected(body).startswith(key)
    body[key].pop()
    status, saved = put(body)
    assert status == 200, saved
    assert len(saved[key]) == cap


def _full_caps_layout() -> dict[str, Any]:
    """Every list at its cap, UUID ids and centimetre values: the largest layout a real home plausibly has."""
    rng = random.Random(7)  # noqa: S311 - deterministic test data

    def cm(lo: float, hi: float) -> float:
        return rng.randint(round(lo * 100), round(hi * 100)) / 100

    def uid() -> str:
        return str(uuid.UUID(int=rng.getrandbits(128), version=4))

    rooms = [uid() for _ in range(MAX_ROOMS)]
    return {
        "version": 0,
        "name": "Full house",
        "placeholder": False,
        "rooms": [
            {
                "id": rid,
                "name": f"Room {n}",
                "archetype": "bedroom",
                "polygon": [[cm(-50, 50), cm(-50, 50)] for _ in range(8)],
                "hueRoomId": uid(),
                "floor": "wood",
            }
            for n, rid in enumerate(rooms)
        ],
        "walls": [
            {
                "a": [cm(-50, 50), cm(-50, 50)],
                "b": [cm(-50, 50), cm(-50, 50)],
                "height": 2.6,
                "thickness": cm(0.08, 0.3),
                "openings": [{"at": cm(0, 5), "width": cm(0.6, 2), "kind": "window", "sill": cm(0, 1.2)}] * 2,
            }
            for _ in range(MAX_WALLS)
        ],
        "fixtures": [
            {
                "id": uid(),
                "kind": "table_lamp",
                "roomId": rng.choice(rooms),
                "position": [cm(-50, 50), cm(0, 3), cm(-50, 50)],
                "hueLightId": uid(),
            }
            for _ in range(MAX_FIXTURES)
        ],
        "furniture": [
            {
                "id": uid(),
                "kind": "dining_table",
                "roomId": rng.choice(rooms),
                "position": [cm(-50, 50), cm(0, 3), cm(-50, 50)],
                "rotation": rng.random() * 6.283185307179586,
                "size": [cm(0.1, 3), cm(0.1, 3), cm(0.1, 3)],
            }
            for _ in range(MAX_FURNITURE)
        ],
    }


def test_full_caps_layout_fits_in_one_dynamodb_item(svc: Services) -> None:
    body = _full_caps_layout()
    assert len(json.dumps(body, separators=(",", ":"))) > 400 * 1024  # would not fit uncompressed
    status, saved = put(body)
    assert status == 200, saved
    status, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, got) == (200, saved)


def test_layout_over_the_item_limit_is_refused_cleanly(svc: Services) -> None:
    rng = random.Random(11)  # noqa: S311 - deterministic test data
    body = base()
    # Random full-precision floats barely compress: ~1 MB compressed, well over the item limit.
    body["walls"] = [
        {
            "a": [rng.uniform(-200, 200), rng.uniform(-200, 200)],
            "b": [rng.uniform(-200, 200), rng.uniform(-200, 200)],
            "openings": [
                {"at": rng.uniform(-200, 200), "width": rng.uniform(0.1, 50), "kind": "door"}
                for _ in range(MAX_OPENINGS_PER_WALL)
            ],
        }
        for _ in range(MAX_WALLS)
    ]
    assert len(zlib.compress(json.dumps(body).encode(), 9)) > MAX_LAYOUT_STORED_BYTES
    message = assert_rejected(body, "layout_too_large")
    assert "too large" in message
    status, out, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, out["error"]["code"]) == (404, "no_layout")


def test_layout_stored_as_plain_json_still_loads(svc: Services, aws: dict[str, Any]) -> None:
    legacy = base()
    aws["ddb"].put_item(
        TableName=TABLE,
        Item={
            "pk": {"S": HOME_PK},
            "sk": {"S": "LAYOUT"},
            "version": {"N": "4"},
            "doc": {"S": json.dumps({**legacy, "version": 4})},
        },
    )
    status, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, got) == (200, {**legacy, "version": 4})
    status, saved = put({**legacy, "version": 4})
    assert (status, saved["version"]) == (200, 5)
    item = aws["ddb"].get_item(TableName=TABLE, Key={"pk": {"S": HOME_PK}, "sk": {"S": "LAYOUT"}})["Item"]
    assert "doc" not in item
    assert json.loads(zlib.decompress(item["docz"]["B"])) == saved
