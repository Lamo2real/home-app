"""`/api/layout` and `/api/scenes` (CONTRACT.md sections 4, 5 and 7, docs/MODES.md): save, conflict, validation."""

from __future__ import annotations

from typing import Any

import pytest

from home_api.services import Services
from tests.conftest import USER, call, event


def layout(version: int, **extra: Any) -> dict[str, Any]:
    return {
        "version": version,
        "name": "Flat",
        "placeholder": True,
        "rooms": [
            {"id": "r1", "name": "Living", "archetype": "living_room", "polygon": [[0, 0], [4, 0], [4, 3.5], [0, 3.5]]}
        ],
        "walls": [{"a": [0, 0], "b": [4, 0], "openings": [{"at": 1.2, "width": 0.9, "kind": "door"}]}],
        "fixtures": [{"id": "f1", "kind": "pendant", "roomId": "r1", "position": [2, 2.1, 1.75], "hueLightId": "l1"}],
        "furniture": [],
        **extra,
    }


def test_layout_404_then_save_and_conflict(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, body["error"]["code"]) == (404, "no_layout")

    status, saved, _ = call(event("PUT", "/api/layout", claims=USER, body=layout(1, futureField={"keep": True})))
    assert status == 200
    assert saved["version"] == 2
    assert saved["futureField"] == {"keep": True}  # unknown fields survive (CONTRACT.md: never remove)
    assert saved["fixtures"][0]["roomId"] == "r1"

    status, got, _ = call(event("GET", "/api/layout", claims=USER))
    assert (status, got) == (200, saved)

    status, body, _ = call(event("PUT", "/api/layout", claims=USER, body=layout(1)))
    assert status == 409
    assert body["error"]["code"] == "version_conflict"

    status, again, _ = call(event("PUT", "/api/layout", claims=USER, body=layout(2)))
    assert (status, again["version"]) == (200, 3)


def test_layout_validation(svc: Services) -> None:
    bad = layout(1)
    bad["fixtures"][0]["kind"] = "lantern"  # not a light type (chandelier is one since v1.5)
    status, body, _ = call(event("PUT", "/api/layout", claims=USER, body=bad))
    assert status == 400
    assert body["error"]["code"] == "invalid_request"


def test_locked_and_grouped_things_round_trip(svc: Services) -> None:
    """v1.19: rooms, walls, lamps and furniture can be locked; lamps and furniture can share a group."""
    body = layout(1)
    body["rooms"][0]["locked"] = True
    body["walls"][0]["locked"] = True
    body["fixtures"][0] |= {"locked": True, "group": "g1"}
    body["furniture"] = [{"id": "s1", "kind": "sofa", "roomId": "r1", "position": [1, 0, 1], "group": "g1"}]
    status, saved, _ = call(event("PUT", "/api/layout", claims=USER, body=body))
    assert status == 200
    assert saved["rooms"][0]["locked"] is True
    assert saved["walls"][0]["locked"] is True
    assert (saved["fixtures"][0]["locked"], saved["fixtures"][0]["group"]) == (True, "g1")
    assert saved["furniture"][0]["group"] == "g1"
    assert "locked" not in saved["furniture"][0]  # absent stays absent

    body = layout(2)
    body["furniture"] = [{"id": "s1", "kind": "sofa", "roomId": "r1", "position": [1, 0, 1], "group": ""}]
    status, err, _ = call(event("PUT", "/api/layout", claims=USER, body=body))
    assert (status, err["error"]["code"]) == (400, "invalid_request")


def scene(scene_id: str = "cosy") -> dict[str, Any]:
    return {
        "id": scene_id,
        "name": "Cosy",
        "builtIn": False,
        "swatch": "#f5a35c",
        "timeOfDay": "sunset",
        "default": {"on": True, "brightness": 35, "mirek": 400},
        "archetypes": {"kitchen": {"on": False}},
    }


def test_scene_crud(svc: Services) -> None:
    assert call(event("GET", "/api/scenes", claims=USER))[1] == {"scenes": []}
    status, saved, _ = call(event("PUT", "/api/scenes/cosy", claims=USER, body=scene()))
    assert (status, saved) == (200, scene())
    assert call(event("GET", "/api/scenes", claims=USER))[1] == {"scenes": [scene()]}
    assert call(event("DELETE", "/api/scenes/cosy", claims=USER))[:2] == (200, {"ok": True})
    assert call(event("GET", "/api/scenes", claims=USER))[1] == {"scenes": []}


def test_scene_id_mismatch_and_bad_archetype(svc: Services) -> None:
    status, body, _ = call(event("PUT", "/api/scenes/other", claims=USER, body=scene()))
    assert (status, body["error"]["code"]) == (400, "id_mismatch")
    bad = scene()
    bad["archetypes"] = {"garage": {"on": True}}
    status, body, _ = call(event("PUT", "/api/scenes/cosy", claims=USER, body=bad))
    assert (status, body["error"]["code"]) == (400, "invalid_request")


# ---- CONTRACT v1.8: light modes (docs/MODES.md) ----------------------------------------------------
def mode(mode_id: str = "cinema", name: str = "Cinema") -> dict[str, Any]:
    return {
        "id": mode_id,
        "name": name,
        "builtIn": False,
        "swatch": "#ff9a3c",
        "default": {"on": True, "brightness": 10, "mirek": 455},
        "rooms": {"room-1": {"on": True, "brightness": 40, "mirek": 370}},
        "lights": {"light-tv": {"on": False}},
    }


def test_mode_round_trips_and_renames(svc: Services) -> None:
    assert call(event("PUT", "/api/scenes/cinema", claims=USER, body=mode()))[:2] == (200, mode())
    renamed = mode(name="  Film night  ")
    status, saved, _ = call(event("PUT", "/api/scenes/cinema", claims=USER, body=renamed))
    assert (status, saved["name"]) == (200, "Film night")  # trimmed
    assert call(event("GET", "/api/scenes", claims=USER))[1] == {"scenes": [{**mode(), "name": "Film night"}]}


@pytest.mark.parametrize(
    "change",
    [
        {"builtIn": True},
        {"name": "   "},
        {"name": "x" * 41},
        {"default": {"on": True, "brightness": 101}},
        {"default": {"on": True, "mirek": 152}},
        {"lights": {"": {"on": False}}},
        {"lights": {f"l{i}": {"on": False} for i in range(501)}},
    ],
)
def test_mode_refuses_what_it_cannot_store(svc: Services, change: dict[str, Any]) -> None:
    status, body, _ = call(event("PUT", "/api/scenes/cinema", claims=USER, body={**mode(), **change}))
    assert (status, body["error"]["code"]) == (400, "invalid_request")
    assert call(event("GET", "/api/scenes", claims=USER))[1] == {"scenes": []}


def test_at_most_100_modes_but_edits_still_save(svc: Services) -> None:
    for i in range(100):
        svc.store.put_scene(mode(f"m{i}", f"Mode {i}"))
    status, body, _ = call(event("PUT", "/api/scenes/one-more", claims=USER, body=mode("one-more")))
    assert (status, body["error"]["code"]) == (409, "too_many_scenes")
    assert call(event("PUT", "/api/scenes/m7", claims=USER, body=mode("m7", "Seven")))[0] == 200
