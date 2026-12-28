"""CLIP v2 resources -> HomeState (CONTRACT.md sections 2 and v1.29). Field names: docs/HUE.md (S4, S5)."""

from __future__ import annotations

from typing import Any, Literal, cast

from home_api.models import (
    CONNECTIVITY,
    GRADIENT_MODES,
    GRADIENT_POINTS_MAX,
    BridgeOut,
    GradientMode,
    GradientOut,
    HomeState,
    HueSceneOut,
    LightOut,
    RoomArchetype,
    RoomOut,
    SmartSceneOut,
    XYOut,
)

# What HomeState is made of. The v1.29 types are optional: a bridge without them, or a snapshot from before them,
# still answers.
CORE_TYPES = ("light", "room", "device", "grouped_light", "scene", "zigbee_connectivity", "bridge")
MORE_TYPES = ("zone", "bridge_home", "smart_scene")
RESOURCE_TYPES = CORE_TYPES + MORE_TYPES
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


def _xy(value: Any) -> XYOut | None:
    xy = _dict(_dict(value).get("xy"))
    return {"x": float(xy["x"]), "y": float(xy["y"])} if "x" in xy and "y" in xy else None


def _name(resource: dict[str, Any], fallback: str) -> str:
    return str(_dict(resource.get("metadata")).get("name") or fallback)


def _gradient(light: dict[str, Any]) -> GradientOut | None:
    raw = _dict(light.get("gradient"))
    if not raw:
        return None
    modes = [m for m in GRADIENT_MODES if m in (raw.get("mode_values") or GRADIENT_MODES)]
    mode = cast(GradientMode, raw.get("mode")) if raw.get("mode") in GRADIENT_MODES else GRADIENT_MODES[0]
    points = [xy for p in raw.get("points") or [] if (xy := _xy(_dict(p).get("color")))]
    capable = raw.get("points_capable")
    most = int(capable) if isinstance(capable, int) else GRADIENT_POINTS_MAX
    return {"points": points, "mode": mode, "modes": modes, "maxPoints": min(GRADIENT_POINTS_MAX, max(2, most))}


def _names(values: Any) -> list[str]:
    return [str(v) for v in values or [] if v != "no_effect"]


def _effects(light: dict[str, Any]) -> tuple[list[str], dict[str, Any] | None]:
    """The effects a lamp offers and the one running, from `effects_v2` when it has it, else from `effects`."""
    v2 = _dict(light.get("effects_v2"))
    if v2:
        offered = _names(_dict(v2.get("action")).get("effect_values"))
        status = _dict(v2.get("status"))
        name, parameters = status.get("effect"), _dict(status.get("parameters"))
    else:
        old = _dict(light.get("effects"))
        offered, name, parameters = _names(old.get("effect_values")), old.get("status"), {}
    if not name or name == "no_effect":
        return offered, None
    running: dict[str, Any] = {"name": str(name)}
    if xy := _xy(parameters.get("color")):
        running["xy"] = xy
    mirek = _dict(parameters.get("color_temperature")).get("mirek")
    if isinstance(mirek, int):
        running["mirek"] = mirek
    speed = parameters.get("speed")
    if isinstance(speed, int | float):
        running["speed"] = float(speed)
    return offered, running


_POWER_PRESETS = ("safety", "powerfail", "last_on_state", "custom")


def _power_up(light: dict[str, Any]) -> dict[str, Any] | None:
    """CLIP's `powerup` as the contract's PowerUp."""
    raw = _dict(light.get("powerup"))
    preset = raw.get("preset")
    if preset not in _POWER_PRESETS:
        return None
    out: dict[str, Any] = {"preset": preset}
    if preset != "custom":
        return out
    on = _dict(raw.get("on"))
    if on.get("mode") == "on":
        out["on"] = "on" if _dict(on.get("on")).get("on", True) else "off"
    elif on.get("mode") in ("toggle", "previous"):
        out["on"] = on["mode"]
    dimming = _dict(raw.get("dimming"))
    brightness = _dict(dimming.get("dimming")).get("brightness")
    if dimming.get("mode") == "dimming" and isinstance(brightness, int | float):
        out["brightness"] = float(brightness)
    color = _dict(raw.get("color"))
    if color.get("mode") == "color_temperature":
        mirek = _dict(color.get("color_temperature")).get("mirek")
        if isinstance(mirek, int):
            out["mirek"] = mirek
    elif color.get("mode") == "color" and (xy := _xy(color.get("color"))):
        out["xy"] = xy
    return out


def _group(resource: dict[str, Any]) -> RoomOut:
    """A room or a zone, without its lights yet."""
    meta = _dict(resource.get("metadata"))
    out: RoomOut = {
        "id": str(resource.get("id", "")),
        "name": str(meta.get("name") or "Room"),
        "archetype": room_archetype(meta.get("archetype")),
        "lightIds": [],
    }
    grouped = _grouped(resource)
    if grouped:
        out["groupedLightId"] = grouped
    return out


def _grouped(resource: dict[str, Any]) -> str | None:
    services = resource.get("services", []) or []
    return next((rid for s in services if (rid := _rid(s, "grouped_light"))), None)


def _scene(scene: dict[str, Any]) -> HueSceneOut:
    group = scene.get("group")
    out: HueSceneOut = {
        "id": str(scene["id"]),
        "name": _name(scene, "Scene"),
        "roomId": _rid(group, "room"),
    }
    if zone := _rid(group, "zone"):
        out["zoneId"] = zone
    palette = _dict(scene.get("palette"))
    if palette:
        out["dynamic"] = bool(palette.get("color") or palette.get("color_temperature"))
    speed = scene.get("speed")
    if isinstance(speed, int | float):
        out["speed"] = float(speed)
    if isinstance(scene.get("auto_dynamic"), bool):
        out["autoDynamic"] = scene["auto_dynamic"]
    active = _dict(scene.get("status")).get("active")
    if active == "dynamic_palette":
        out["status"] = "dynamic"
    elif active in ("inactive", "static"):
        out["status"] = cast(Literal["inactive", "static"], active)
    return out


def scene_of(scene: dict[str, Any]) -> HueSceneOut:
    """One `scene` resource as HomeState lists it (the scene detail route adds its lamps)."""
    return _scene(scene)


def xy_of(value: Any) -> XYOut | None:
    """`{"xy": {...}}` as CLIP writes a colour."""
    return _xy(value)


def normalise(resources: dict[str, list[dict[str, Any]]], fetched_at: str) -> HomeState:
    devices = {str(d["id"]): d for d in resources.get("device", []) if "id" in d}

    # zigbee_connectivity is owned by the device; a light without one is assumed reachable.
    connectivity: dict[str, str] = {}
    for zc in resources.get("zigbee_connectivity", []):
        owner = _rid(zc.get("owner"))
        if owner:
            connectivity[owner] = str(zc.get("status"))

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
        rooms_out.append(_group(room))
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

        xy = _xy(color)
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

        out: LightOut = {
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
            "reachable": connectivity.get(owner or "", "connected") == "connected",
        }
        if owner:
            out["deviceId"] = owner
            status = connectivity.get(owner)
            if status in CONNECTIVITY:
                out["connectivity"] = status
        if gradient := _gradient(light):
            out["gradient"] = gradient
        offered, running = _effects(light)
        if offered:
            out["effects"], out["effect"] = offered, running
            if _dict(light.get("effects_v2")):
                out["effectColour"] = True
        if timed := _names(_dict(light.get("timed_effects")).get("effect_values")):
            out["timedEffects"] = timed
        if power := _power_up(light):
            out["powerUp"] = power
        lights_out.append(out)
        if light_room and light_room in rooms_by_id:
            rooms_by_id[light_room]["lightIds"].append(light_id)

    light_ids = {light["id"] for light in lights_out}
    zones_out: list[RoomOut] = []
    for zone in resources.get("zone", []):
        if not zone.get("id"):
            continue
        group = _group(zone)
        children = [rid for c in zone.get("children", []) or [] if (rid := _rid(c, "light"))]
        group["lightIds"] = [rid for rid in children if rid in light_ids]
        zones_out.append(group)

    scenes_out = [_scene(scene) for scene in resources.get("scene", []) if "id" in scene]

    smart_out: list[SmartSceneOut] = [
        {
            "id": str(smart["id"]),
            "name": _name(smart, "Scene"),
            "roomId": _rid(smart.get("group"), "room"),
            "zoneId": _rid(smart.get("group"), "zone"),
            "active": smart.get("state") == "active",
        }
        for smart in resources.get("smart_scene", [])
        if "id" in smart
    ]

    state: HomeState = {
        "source": "hue",
        "rooms": rooms_out,
        "lights": lights_out,
        "hueScenes": scenes_out,
        "fetchedAt": fetched_at,
        "stale": False,
        "hueZones": zones_out,
        "smartScenes": smart_out,
    }
    every = next((g for home in resources.get("bridge_home", []) if (g := _grouped(home))), None)
    if every:
        state["allGroupedLightId"] = every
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
