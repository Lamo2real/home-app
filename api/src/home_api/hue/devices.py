"""CLIP v2 resources -> the Device list and back (docs/HUE.md "Wire facts": switches, sensors, batteries, firmware).
Pure. What a motion sensor sees is never read, kept or shown: only whether it is on and how sensitive it is."""

from __future__ import annotations

from typing import Any, Literal

from home_api.models import CONNECTIVITY, DeviceOut, PowerUp

DEVICE_TYPES = (
    "device",
    "light",
    "room",
    "zigbee_connectivity",
    "device_power",
    "motion",
    "device_software_update",
)
# Without these there is no list at all; the rest a bridge may not offer.
DEVICE_REQUIRED = ("device", "light", "room", "zigbee_connectivity")
_SENSORS = {"motion", "camera_motion", "contact", "temperature", "light_level", "tamper"}
_SWITCHES = {"button", "relative_rotary"}
_BATTERY_STATES = ("normal", "low", "critical")
_UPDATE_STATES = ("no_update", "update_pending", "ready_to_install", "installing")
INSTALL = {"install": {"install_state": "install"}}


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _by_owner(resources: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for item in resources:
        owner = _dict(item.get("owner")).get("rid")
        if isinstance(owner, str):
            out.setdefault(owner, item)
    return out


def service_types(device: dict[str, Any]) -> list[str]:
    return [str(_dict(s).get("rtype")) for s in device.get("services") or []]


def service_id(device: dict[str, Any], rtype: str) -> str | None:
    for service in device.get("services") or []:
        ref = _dict(service)
        if ref.get("rtype") == rtype and isinstance(ref.get("rid"), str):
            return str(ref["rid"])
    return None


Category = Literal["light", "plug", "switch", "sensor", "bridge", "other"]


def category(device: dict[str, Any]) -> Category:
    types = set(service_types(device))
    if "bridge" in types:
        return "bridge"
    if "light" in types:
        kinds = (
            _dict(device.get("product_data")).get("product_archetype"),
            _dict(device.get("metadata")).get("archetype"),
        )
        return "plug" if "plug" in kinds else "light"
    if types & _SWITCHES:
        return "switch"
    if types & _SENSORS:
        return "sensor"
    return "other"


def _battery(power: dict[str, Any]) -> dict[str, Any] | None:
    state = _dict(power.get("power_state"))
    if not power:
        return None
    level, word = state.get("battery_level"), state.get("battery_state")
    return {
        "level": int(level) if isinstance(level, int | float) else None,
        "state": word if word in _BATTERY_STATES else None,
    }


def _motion(motion: dict[str, Any]) -> dict[str, Any] | None:
    """Enabled and sensitivity only: the `motion` report is never touched."""
    if not motion:
        return None
    sensitivity = _dict(motion.get("sensitivity"))
    value, most = sensitivity.get("sensitivity"), sensitivity.get("sensitivity_max")
    return {
        "enabled": bool(motion.get("enabled", True)),
        "sensitivity": value if isinstance(value, int) else None,
        "maxSensitivity": most if isinstance(most, int) else None,
    }


def motion_body(motion: dict[str, Any], enabled: bool | None, sensitivity: int | None) -> dict[str, Any] | None:
    """The PUT for `motion/{id}`. None: the sensitivity is more than this sensor has."""
    body: dict[str, Any] = {}
    if enabled is not None:
        body["enabled"] = enabled
    if sensitivity is not None:
        most = _dict(motion.get("sensitivity")).get("sensitivity_max")
        if isinstance(most, int) and sensitivity > most:
            return None
        body["sensitivity"] = {"sensitivity": sensitivity}
    return body


def power_up_body(power: PowerUp) -> dict[str, Any]:
    """The contract's PowerUp -> CLIP's `powerup` object."""
    out: dict[str, Any] = {"preset": power.preset}
    if power.preset == "custom":
        if power.on == "toggle":
            out["on"] = {"mode": "toggle"}
        elif power.on == "previous":
            out["on"] = {"mode": "previous"}
        elif power.on is not None:
            out["on"] = {"mode": "on", "on": {"on": power.on == "on"}}
        if power.brightness is not None:
            out["dimming"] = {"mode": "dimming", "dimming": {"brightness": power.brightness}}
        if power.mirek is not None:
            out["color"] = {"mode": "color_temperature", "color_temperature": {"mirek": power.mirek}}
        elif power.xy is not None:
            out["color"] = {"mode": "color", "color": {"xy": {"x": power.xy.x, "y": power.xy.y}}}
    return {"powerup": out}


def devices(resources: dict[str, list[dict[str, Any]]]) -> list[DeviceOut]:
    """One row per device the bridge lists, lamps included."""
    zigbee = _by_owner(resources.get("zigbee_connectivity", []))
    power = _by_owner(resources.get("device_power", []))
    motion = _by_owner(resources.get("motion", []))
    updates = _by_owner(resources.get("device_software_update", []))
    lights: dict[str, list[str]] = {}
    for light in resources.get("light", []):
        owner = _dict(light.get("owner")).get("rid")
        if isinstance(owner, str) and "id" in light:
            lights.setdefault(owner, []).append(str(light["id"]))
    rooms: dict[str, str] = {}
    for room in resources.get("room", []):
        for child in room.get("children") or []:
            ref = _dict(child)
            if ref.get("rtype") == "device" and room.get("id"):
                rooms[str(ref.get("rid"))] = str(room["id"])

    out: list[DeviceOut] = []
    for device in resources.get("device", []):
        device_id = device.get("id")
        if not isinstance(device_id, str):
            continue
        meta = _dict(device.get("metadata"))
        product = _dict(device.get("product_data"))
        row: DeviceOut = {
            "id": device_id,
            "name": str(meta.get("name") or product.get("product_name") or "Device"),
            "category": category(device),
            "archetype": str(meta.get("archetype") or product.get("product_archetype") or "unknown_archetype"),
            "roomId": rooms.get(device_id),
            "lightIds": lights.get(device_id, []),
            "productName": str(product.get("product_name") or ""),
            "modelId": str(product.get("model_id") or ""),
            "manufacturer": str(product.get("manufacturer_name") or ""),
            "firmware": str(product.get("software_version") or ""),
        }
        link = zigbee.get(device_id, {})
        if address := link.get("mac_address"):
            row["zigbeeAddress"] = str(address)
        status = link.get("status")
        if status in CONNECTIVITY:
            row["connectivity"] = status
        if battery := _battery(power.get(device_id, {})):
            row["battery"] = battery
        if sensor := _motion(motion.get(device_id, {})):
            row["motion"] = sensor
        if buttons := service_types(device).count("button"):
            row["buttons"] = buttons
        if state := updates.get(device_id, {}).get("state"):
            row["update"] = state if state in _UPDATE_STATES else "unknown"
        out.append(row)
    return out
