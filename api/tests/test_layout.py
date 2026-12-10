from __future__ import annotations

from typing import Any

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
