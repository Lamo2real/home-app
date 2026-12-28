"""The bodies that change the bridge's rooms and zones (docs/HUE.md "Writes to the bridge"). Pure.

A room holds devices and a device is in one room; a zone holds lights and a light can be in several. A PUT replaces a
group's whole list, so a list is always built from a fresh read, and what Lumen does not choose (a switch or a sensor
placed in a room) stays in it.
"""

from __future__ import annotations

from typing import Any

from home_api.hue.client import HueApiError

Ref = dict[str, str]


def _refs(group: dict[str, Any]) -> list[Ref]:
    """A group's children. A list that was not read in full is never written back: that is a `HueApiError`."""
    if not isinstance(group.get("id"), str) or not isinstance(group.get("children"), list):
        raise HueApiError(502, str(group.get("type") or "room"))
    return [c for c in group["children"] if isinstance(c, dict)]


def owners(everything: list[dict[str, Any]]) -> dict[str, str]:
    """Light id -> the device it is part of."""
    return {
        str(r["id"]): str(owner["rid"])
        for r in everything
        if r.get("type") == "light" and "id" in r and isinstance(owner := r.get("owner"), dict) and "rid" in owner
    }


def devices_of(everything: list[dict[str, Any]], light_ids: list[str]) -> list[str] | None:
    """The devices of these lamps, once each, in order. None: a lamp the bridge does not have."""
    owner = owners(everything)
    if any(light_id not in owner for light_id in light_ids):
        return None
    return list(dict.fromkeys(owner[light_id] for light_id in light_ids))


def roomless(everything: list[dict[str, Any]], devices: list[str]) -> list[str]:
    taken = {
        c.get("rid")
        for room in everything
        if room.get("type") == "room"
        for c in _refs(room)
        if c.get("rtype") == "device"
    }
    return [d for d in devices if d not in taken]


def leave_rooms(everything: list[dict[str, Any]], devices: list[str], keep: str) -> list[tuple[str, dict[str, Any]]]:
    """The room PUTs that take `devices` out of every room but `keep`."""
    changes: list[tuple[str, dict[str, Any]]] = []
    for room in everything:
        if room.get("type") != "room":
            continue
        children = _refs(room)
        rest = [c for c in children if not (c.get("rtype") == "device" and c.get("rid") in devices)]
        if str(room["id"]) != keep and len(rest) != len(children):
            changes.append((str(room["id"]), {"children": rest}))
    return changes


def room_children(everything: list[dict[str, Any]], room: dict[str, Any], devices: list[str]) -> list[Ref]:
    """What the room holds once its lamps are `devices`: what has no lamp stays."""
    with_lamps = set(owners(everything).values())
    kept = [c for c in _refs(room) if not (c.get("rtype") == "device" and c.get("rid") in with_lamps)]
    return kept + [{"rid": d, "rtype": "device"} for d in devices]


def zone_children(light_ids: list[str]) -> list[Ref]:
    return [{"rid": light_id, "rtype": "light"} for light_id in dict.fromkeys(light_ids)]
