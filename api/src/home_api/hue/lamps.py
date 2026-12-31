"""Finding new lamps, naming one from its QR code and putting one in a room (CONTRACT.md v1.27 and v1.28;
docs/HUE.md "Finding new lamps").

NOT VERIFIED over Hue's cloud: the shapes come from community copies of CLIP v2, and nothing here has been sent to a
real bridge. The routes are in home_api/routes/hue.py.
"""

from __future__ import annotations

from typing import Any

import httpx

from home_api.errors import ApiError
from home_api.hue.client import HueApiError, HueClient, retry_after
from home_api.hue.commands import CommandSender
from home_api.log import logger
from home_api.models import ID_RE

DISCOVERY = "zigbee_device_discovery"
# The search service has this field on a bridge that takes a lamp's install code (the code in its QR).
INSTALL_CODES = "add_install_codes"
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


def add_install_code(sender: CommandSender, path: str, mac: str, code: str, deadline: float) -> bool:
    """Hand the bridge a lamp's install code and start a search. False: the bridge said no. Any other failure is a
    `HueApiError`. The body and Hue's answer to it are never logged: both can hold the code."""
    add: dict[str, Any] = {INSTALL_CODES: {"install_codes": [{"mac_address": mac, "ic": code}]}}
    resp = sender.put(path, add, deadline)
    if said_no(resp):
        # A bridge may want the search in the same request: once more with both.
        resp = sender.put(path, {**add, **search_body(None)}, deadline)
    elif resp.status_code < 300:
        done(resp, DISCOVERY)
        resp = sender.put(path, search_body(None), deadline)
    if said_no(resp):
        logger.info("hue refused the install code", extra={"status": resp.status_code})
        return False
    done(resp, DISCOVERY)
    return True


def said_no(resp: httpx.Response) -> bool:
    """Hue read the request and would not do it: a 4xx that is not about the link (401) or the pace (429), or errors
    with no data."""
    if 400 <= resp.status_code < 500:
        return resp.status_code not in (401, 429)
    if resp.status_code >= 300:
        return False
    try:
        body = resp.json()
        return bool(body.get("errors")) and not body.get("data")
    except (ValueError, AttributeError):
        return False


def lamp_at_address(client: HueClient, mac: str, deadline: float) -> str | None:
    """The light at a Zigbee address, asked of the bridge in two small reads (the addresses, then the devices). The one
    big read of everything can take a bridge longer than anyone waits."""
    addresses = client.get_resources("zigbee_connectivity", deadline=deadline)
    if not any(str(r.get("mac_address", "")).lower() == mac for r in addresses):
        return None
    return lamp_at([*addresses, *client.get_resources("device", deadline=deadline)], mac)


def lamp_at(everything: list[dict[str, Any]], mac: str) -> str | None:
    """The light at a Zigbee address (lower case): `zigbee_connectivity` has the address and names the device, the
    device names its light. None when no lamp Hue knows has it."""
    owners = [
        r.get("owner")
        for r in everything
        if r.get("type") == "zigbee_connectivity" and str(r.get("mac_address", "")).lower() == mac
    ]
    devices = {o.get("rid") for o in owners if isinstance(o, dict) and o.get("rtype") == "device"}
    for device in everything:
        if device.get("type") != "device" or device.get("id") not in devices:
            continue
        for service in device.get("services") or []:
            if isinstance(service, dict) and service.get("rtype") == "light":
                rid = str(service.get("rid", ""))
                if ID_RE.match(rid):
                    return rid
    return None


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


def room_changes(
    everything: list[dict[str, Any]], light_id: str, room_id: str | None
) -> list[tuple[str, dict[str, Any]]]:
    """The room PUTs that move a lamp's device into `room_id`: out of every other room first (a device is in one
    room), then into this one with all its other children. None: out of its room, into no other. A room's PUT replaces
    its whole list, so a list that was not read in full is never written: that is a `HueApiError` and nothing is
    changed."""
    rooms = [r for r in everything if r.get("type") == "room"]
    light = next((x for x in everything if x.get("type") == "light" and x.get("id") == light_id), None)
    target = next((r for r in rooms if r.get("id") == room_id), None)
    if light is None or (target is None and room_id is not None):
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
    if target is not None and not any(
        isinstance(c, dict) and c.get("rtype") == "device" and c.get("rid") == device for c in target["children"]
    ):
        changes.append((str(room_id), {"children": [*target["children"], {"rid": device, "rtype": "device"}]}))
    return changes
