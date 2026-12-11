from __future__ import annotations

from typing import Any

import respx

from home_api.hue.normalise import RESOURCE_TYPES, normalise, room_archetype
from home_api.services import Services
from tests.conftest import USER, FakeClock, call, event, fixture, ids, mock_clip, set_client, set_linked


def resources() -> dict[str, list[dict[str, Any]]]:
    return {r: fixture(f"clip_{r}.json")["data"] for r in RESOURCE_TYPES}


def by_id(items: list[Any]) -> dict[str, Any]:
    return {i["id"]: i for i in items}


def test_normalise_synthetic_home() -> None:
    i = ids()
    state = normalise(resources(), "2026-12-10T12:00:00.000Z")
    assert state["source"] == "hue"
    assert state["bridge"] == {"id": "001788fffe0000aa", "name": "Synthetic Bridge"}
    assert state["fetchedAt"] == "2026-12-10T12:00:00.000Z"

    rooms = by_id(state["rooms"])
    assert rooms[i["room_living"]] == {
        "id": i["room_living"],
        "name": "Living room",
        "archetype": "living_room",
        "lightIds": [i["l_pendant"], i["l_floor"]],
        "groupedLightId": i["gl_living"],
    }
    assert rooms[i["room_guest"]]["archetype"] == "bedroom"  # guest_room -> bedroom
    assert rooms[i["room_attic"]]["archetype"] == "other"  # man_cave -> other
    assert rooms[i["room_attic"]]["lightIds"] == []

    lights = by_id(state["lights"])
    pendant = lights[i["l_pendant"]]
    assert pendant["colorMode"] == "xy"
    assert pendant["mirek"] is None
    assert pendant["xy"] == {"x": 0.4573, "y": 0.41}
    assert pendant["brightness"] == 62.5
    assert pendant["archetype"] == "pendant_round"
    assert pendant["supports"] == {"dimming": True, "ct": True, "color": True}
    assert pendant["mirekRange"] == [153, 454]
    assert pendant["roomId"] == i["room_living"]
    assert pendant["reachable"] is True

    floor = lights[i["l_floor"]]
    assert (floor["colorMode"], floor["mirek"]) == ("ct", 366)

    kitchen = lights[i["l_kitchen"]]
    assert kitchen["colorMode"] == "none"
    assert kitchen["on"] is False
    assert kitchen["supports"] == {"dimming": True, "ct": False, "color": False}
    assert kitchen["mirekRange"] == [153, 500]

    plug = lights[i["l_plug"]]
    assert plug["supports"]["dimming"] is False
    assert plug["brightness"] == 100.0

    hall = lights[i["l_hall"]]
    assert hall["roomId"] is None
    assert hall["reachable"] is False  # zigbee_connectivity: connectivity_issue
    assert hall["mirekRange"] == [153, 500]  # no mirek_schema -> default

    scenes = by_id(state["hueScenes"])
    assert scenes[i["scene_relax"]] == {"id": i["scene_relax"], "name": "Relax", "roomId": i["room_living"]}
    assert scenes[i["scene_zone"]]["roomId"] is None


def test_room_archetype_mapping() -> None:
    assert room_archetype("kitchen") == "kitchen"
    assert room_archetype("nursery") == "kids_bedroom"
    assert room_archetype("garage") == "other"
    assert room_archetype(None) == "other"


def test_get_home_fetches_all_resources_with_both_headers(
    svc: Services, clock: FakeClock, hue: respx.MockRouter
) -> None:
    set_client(svc)
    set_linked(svc, clock)
    mock_clip(hue)
    status, body, _ = call(event("GET", "/api/home", claims=USER))
    assert status == 200
    assert len(body["lights"]) == 5
    # A first load is ONE call to Hue (GET /resource): several at once make the Hue cloud answer 429.
    every = "/route/clip/v2/resource"
    assert [c.request.url.path for c in hue.calls if c.request.url.path == every] == [every]
    for c in hue.calls:
        assert c.request.headers["authorization"] == "Bearer synthetic-access-token-AAAA"
        assert c.request.headers["hue-application-key"] == "synthetic-app-key-CCCC"


def test_get_home_maps_hue_429_to_503(svc: Services, clock: FakeClock, hue: respx.MockRouter) -> None:
    set_client(svc)
    set_linked(svc, clock)
    mock_clip(hue)
    hue.get("/route/clip/v2/resource/scene").respond(429)
    status, body, _ = call(event("GET", "/api/home", claims=USER))
    assert status == 503
    assert body["error"]["code"] == "hue_rate_limited"
