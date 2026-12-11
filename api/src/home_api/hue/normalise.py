"""CLIP v2 resources -> HomeState (CONTRACT.md section 2). Field names: docs/HUE.md (S4, S5)."""

from __future__ import annotations

from typing import Any, Literal, cast

from home_api.models import (
    BridgeOut,
    HomeState,
    HueSceneOut,
    LightOut,
    RoomArchetype,
    RoomOut,
    XYOut,
)

RESOURCE_TYPES = ("light", "room", "device", "grouped_light", "scene", "zigbee_connectivity", "bridge")
DEFAULT_MIREK_RANGE = (153, 500)

_CONTRACT_ARCHETYPES: set[str] = {
    "living_room", "kitchen", "dining", "bedroom", "kids_bedroom", "bathroom",
    "office", "hallway", "toilet", "balcony", "closet", "storage", "other",
}  # fmt: skip
# Hue has 40 room archetypes (S4 RoomArchetype.yaml); the close ones map onto the contract's 13.
_ARCHETYPE_ALIASES: dict[str, str] = {
    "nursery": "kids_bedroom",
    "guest_room": "bedroom",
    "lounge": "living_room",
    "tv": "living_room",
    "computer": "office",
    "studio": "office",
    "staircase": "hallway",
    "front_door": "hallway",
    "terrace": "balcony",
    "porch": "balcony",
    "laundry_room": "storage",
    "attic": "storage",
}


def room_archetype(value: Any) -> RoomArchetype:
    name = str(value or "other")
    name = _ARCHETYPE_ALIASES.get(name, name)
    return cast(RoomArchetype, name if name in _CONTRACT_ARCHETYPES else "other")


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _rid(ref: Any, rtype: str | None = None) -> str | None:
    ref = _dict(ref)
    if rtype is not None and ref.get("rtype") != rtype:
        return None
    rid = ref.get("rid")
    return str(rid) if rid else None


def normalise(resources: dict[str, list[dict[str, Any]]], fetched_at: str) -> HomeState:
    devices = {str(d["id"]): d for d in resources.get("device", []) if "id" in d}

    # zigbee_connectivity is owned by the device; a light without one is assumed reachable.
    connectivity: dict[str, bool] = {}
    for zc in resources.get("zigbee_connectivity", []):
        owner = _rid(zc.get("owner"))
        if owner:
            connectivity[owner] = zc.get("status") == "connected"

    # Rooms list devices as children; a light belongs to the room that lists its owning device.
    device_room: dict[str, str] = {}
    light_room_direct: dict[str, str] = {}
    rooms_out: list[RoomOut] = []
    for room in resources.get("room", []):
        room_id = str(room.get("id", ""))
        if not room_id:
            continue
        for child in room.get("children", []) or []:
            child = _dict(child)
            if child.get("rtype") == "device" and child.get("rid"):
                device_room.setdefault(str(child["rid"]), room_id)
            elif child.get("rtype") == "light" and child.get("rid"):
                light_room_direct.setdefault(str(child["rid"]), room_id)
        meta = _dict(room.get("metadata"))
        out: RoomOut = {
            "id": room_id,
            "name": str(meta.get("name") or "Room"),
            "archetype": room_archetype(meta.get("archetype")),
            "lightIds": [],
        }
        grouped = next(
            (_rid(s, "grouped_light") for s in room.get("services", []) or [] if _rid(s, "grouped_light")),
            None,
        )
        if grouped:
            out["groupedLightId"] = grouped
        rooms_out.append(out)
    rooms_by_id = {r["id"]: r for r in rooms_out}

    lights_out: list[LightOut] = []
    for light in resources.get("light", []):
        light_id = str(light.get("id", ""))
        if not light_id:
            continue
        owner = _rid(light.get("owner"))
        device = devices.get(owner or "", {})
        meta = _dict(light.get("metadata"))
        device_meta = _dict(device.get("metadata"))
        light_room = light_room_direct.get(light_id) or (device_room.get(owner) if owner else None)

        dimming = _dict(light.get("dimming")) if "dimming" in light else None
        ct = _dict(light.get("color_temperature")) if "color_temperature" in light else None
        color = _dict(light.get("color")) if "color" in light else None

        xy_raw = _dict(color.get("xy")) if color else {}
        xy: XYOut | None = (
            {"x": float(xy_raw["x"]), "y": float(xy_raw["y"])} if "x" in xy_raw and "y" in xy_raw else None
        )
        ct_valid = bool(ct and ct.get("mirek_valid") is True)
        mode: Literal["ct", "xy", "none"]
        if color is not None and (ct is None or not ct_valid):
            mode = "xy"
        elif ct is not None and ct_valid:
            mode = "ct"
        else:
            mode = "none"

        schema = _dict(ct.get("mirek_schema")) if ct else {}
        mirek_range = [
            int(schema.get("mirek_minimum", DEFAULT_MIREK_RANGE[0])),
            int(schema.get("mirek_maximum", DEFAULT_MIREK_RANGE[1])),
        ]
        mirek_raw = ct.get("mirek") if ct else None
        on = bool(_dict(light.get("on")).get("on", False))
        brightness = float(dimming.get("brightness", 100.0)) if dimming is not None else (100.0 if on else 0.0)

        lights_out.append(
            {
                "id": light_id,
                "name": str(meta.get("name") or device_meta.get("name") or "Light"),
                "archetype": str(meta.get("archetype") or device_meta.get("archetype") or "classic_bulb"),
                "roomId": light_room,
                "on": on,
                "brightness": round(brightness, 2),
                "mirek": int(mirek_raw) if mode == "ct" and isinstance(mirek_raw, (int, float)) else None,
                "xy": xy,
                "colorMode": mode,
                "supports": {
                    "dimming": dimming is not None,
                    "ct": ct is not None,
                    "color": color is not None,
                },
                "mirekRange": mirek_range,
                "reachable": connectivity.get(owner or "", True),
            }
        )
        if light_room and light_room in rooms_by_id:
            rooms_by_id[light_room]["lightIds"].append(light_id)

    scenes_out: list[HueSceneOut] = []
    for scene in resources.get("scene", []):
        if "id" not in scene:
            continue
        scenes_out.append(
            {
                "id": str(scene["id"]),
                "name": str(_dict(scene.get("metadata")).get("name") or "Scene"),
                "roomId": _rid(scene.get("group"), "room"),
            }
        )

    state: HomeState = {
        "source": "hue",
        "rooms": rooms_out,
        "lights": lights_out,
        "hueScenes": scenes_out,
        "fetchedAt": fetched_at,
        "stale": False,
    }
    bridges = resources.get("bridge", [])
    if bridges:
        bridge = bridges[0]
        # The bridge resource has no name; it lives on the owning device's metadata (S4 BridgeGet).
        bridge_device = devices.get(_rid(bridge.get("owner")) or "", {})
        bridge_out: BridgeOut = {
            "id": str(bridge.get("bridge_id") or bridge.get("id") or ""),
            "name": str(_dict(bridge_device.get("metadata")).get("name") or "Hue Bridge"),
        }
        state["bridge"] = bridge_out
    return state
