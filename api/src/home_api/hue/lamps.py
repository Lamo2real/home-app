"""Finding new lamps and putting one in a room (CONTRACT.md v1.27; docs/HUE.md "Finding new lamps").

NOT VERIFIED over Hue's cloud: the shapes come from community copies of CLIP v2, and nothing here has been sent to a
real bridge. The routes are in home_api/routes/hue.py.
"""

from __future__ import annotations

from typing import Any

import httpx

from home_api.errors import ApiError
from home_api.hue.client import HueApiError, HueClient, retry_after
from home_api.models import ID_RE

DISCOVERY = "zigbee_device_discovery"
# What Hue answers when a call is not there, or not allowed, through the cloud.
NOT_OFFERED = frozenset({403, 404, 405})


def discovery(client: HueClient) -> dict[str, Any] | None:
    """The bridge's search service, or None on a bridge without one (old firmware)."""
    return next((d for d in client.get_resources(DISCOVERY) if ID_RE.match(str(d.get("id", "")))), None)


def search_body(code: str | None) -> dict[str, Any]:
    """Start a search, with a lamp's printed code when there is one. `search_allow_default_link_key` is never sent:
    it lets lamps join with a key everybody knows."""
    action: dict[str, Any] = {"action_type": "search"}
    if code:
        action["search_codes"] = [code]
    return {"action": action}


def done(resp: httpx.Response, path: str) -> None:
    """Raise `HueApiError` when Hue did not do what a PUT asked. Errors beside data are warnings (207)."""
    if resp.status_code >= 300:
        wait = retry_after(resp) if resp.status_code == 429 else None
        raise HueApiError(resp.status_code, path, wait)
    try:
        body = resp.json()
        refused = bool(body.get("errors")) and not body.get("data")
    except (ValueError, AttributeError) as exc:
        raise HueApiError(502, path) from exc
    if refused:
        raise HueApiError(502, path)


def room_changes(everything: list[dict[str, Any]], light_id: str, room_id: str) -> list[tuple[str, dict[str, Any]]]:
    """The room PUTs that move a lamp's device into `room_id`: out of every other room first (a device is in one
    room), then into this one with all its other children. A room's PUT replaces its whole list, so a list that
    was not read in full is never written: that is a `HueApiError` and nothing is changed."""
    rooms = [r for r in everything if r.get("type") == "room"]
    light = next((x for x in everything if x.get("type") == "light" and x.get("id") == light_id), None)
    target = next((r for r in rooms if r.get("id") == room_id), None)
    if light is None or target is None:
        raise ApiError(404, "not_found", "That lamp or room is not there any more.")
    owner = light.get("owner")
    device = owner.get("rid") if isinstance(owner, dict) and owner.get("rtype") == "device" else None
    if not device or any(
        not isinstance(r.get("children"), list) or not ID_RE.match(str(r.get("id", ""))) for r in rooms
    ):
        raise HueApiError(502, "room")

    def this_lamp(child: Any) -> bool:
        return isinstance(child, dict) and child.get("rid") in (device, light_id)

    changes: list[tuple[str, dict[str, Any]]] = []
    for room in rooms:
        if room is not target and any(this_lamp(c) for c in room["children"]):
            changes.append((str(room["id"]), {"children": [c for c in room["children"] if not this_lamp(c)]}))
    if not any(
        isinstance(c, dict) and c.get("rtype") == "device" and c.get("rid") == device for c in target["children"]
    ):
        changes.append((room_id, {"children": [*target["children"], {"rid": device, "rtype": "device"}]}))
    return changes
