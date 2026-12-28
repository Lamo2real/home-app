"""Making, changing and removing the bridge's rooms and zones (CONTRACT.md v1.29, docs/HUE.md "Writes to the
bridge"). One change at a time in a home; a change of several rooms is not all-or-nothing (as v1.27)."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.errors import ApiError
from home_api.hue import groups
from home_api.hue.client import HueApiError
from home_api.hue.commands import BATCH_BUDGET, CommandSender
from home_api.models import GroupChange, RoomCreate
from home_api.routes.common import home, json_response, parse_body
from home_api.routes.hue_common import not_busy, not_done, path_id, read_everything, rooms_lock, write
from home_api.services import Services

router = APIGatewayHttpRouter()


def _room_refused() -> ApiError:
    return ApiError(409, "hue_room_unavailable", "Lumen couldn't change that room. Do it in the Hue app.")


def _partly() -> ApiError:
    return ApiError(409, "hue_room_partly", "Only part of this was saved. Check the room and press Save again.")


def _zone_refused() -> ApiError:
    return ApiError(409, "hue_zone_unavailable", "Lumen couldn't change that group of lamps. Do it in the Hue app.")


def _delete_refused() -> ApiError:
    return ApiError(409, "hue_delete_unavailable", "Lumen couldn't remove it. Remove it in the Hue app.")


def _no_lamp() -> ApiError:
    return ApiError(404, "not_found", "No such lamp.")


class _Writes:
    """The writes of one change: paced together, inside one deadline."""

    def __init__(self, svc: Services, refusal: ApiError) -> None:
        self._svc = svc
        self._refusal = refusal
        self._sender = CommandSender(svc.hue, svc.clock)
        self._deadline = svc.clock.monotonic() + BATCH_BUDGET
        self.sent = False
        self.done = 0  # the writes the bridge took

    def __call__(self, method: str, path: str, body: dict[str, Any] | None) -> list[dict[str, Any]]:
        self.sent = True
        data = write(self._svc, method, path, body, self._refusal, sender=self._sender, deadline=self._deadline)
        self.done += 1
        return data


def _group(everything: list[dict[str, Any]], rtype: str, group_id: str) -> dict[str, Any]:
    found = next((r for r in everything if r.get("type") == rtype and r.get("id") == group_id), None)
    if found is None:
        raise ApiError(404, "not_found", f"No such {rtype}.")
    return found


def _metadata(req: GroupChange, current: dict[str, Any]) -> dict[str, Any]:
    """Name and archetype as one object, so changing one keeps the other."""
    old = current.get("metadata")
    old = old if isinstance(old, dict) else {}
    name = req.name if req.name is not None else old.get("name")
    archetype = req.archetype if req.archetype is not None else old.get("archetype")
    return {k: v for k, v in (("name", name), ("archetype", archetype)) if v is not None}


@router.post("/api/hue/rooms")
def create_room() -> Response[str]:
    svc = home(router)
    req = parse_body(router, RoomCreate)
    not_busy(svc)
    with rooms_lock(svc):
        try:
            everything = read_everything(svc)
            devices = groups.devices_of(everything, req.light_ids or [])
            if devices is None:
                raise _no_lamp()
            free = groups.roomless(everything, devices)
            put = _Writes(svc, _room_refused())
            partial = False
            try:
                # Lamps in no room go in with the room itself; the others move once it exists, so a bridge that
                # will not make rooms takes no lamp out of the one it is in.
                made = put(
                    "POST",
                    "room",
                    {
                        "type": "room",
                        "metadata": {"name": req.name, "archetype": req.archetype},
                        "children": [{"rid": d, "rtype": "device"} for d in free],
                    },
                )
                room_id = str(made[0].get("rid")) if made else ""
                if not room_id:
                    raise not_done(svc, HueApiError(502, "room"))
                if len(free) != len(devices):
                    try:
                        for other, body in groups.leave_rooms(everything, devices, room_id):
                            put("PUT", f"room/{other}", body)
                        put("PUT", f"room/{room_id}", {"children": [{"rid": d, "rtype": "device"} for d in devices]})
                    except (ApiError, HueApiError):
                        partial = True  # the room is made: its id goes back, so Save again does not make a second one
            finally:
                if put.sent:
                    svc.hue_cache.mark_changed()
        except HueApiError as exc:
            raise not_done(svc, exc) from exc
    return json_response(201, {"id": room_id, "partial": True} if partial else {"id": room_id})


@router.put("/api/hue/rooms/<room_id>")
def change_room(room_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(room_id)
    req = parse_body(router, GroupChange)
    not_busy(svc)
    with rooms_lock(svc):
        try:
            everything = read_everything(svc)
            room = _group(everything, "room", room_id)
            body: dict[str, Any] = {}
            moves: list[tuple[str, dict[str, Any]]] = []
            if req.name is not None or req.archetype is not None:
                body["metadata"] = _metadata(req, room)
            if req.light_ids is not None:
                devices = groups.devices_of(everything, req.light_ids)
                if devices is None:
                    raise _no_lamp()
                moves = groups.leave_rooms(everything, devices, room_id)
                body["children"] = groups.room_children(everything, room, devices)
            put = _Writes(svc, _room_refused())
            try:
                for other, change in moves:
                    put("PUT", f"room/{other}", change)
                put("PUT", f"room/{room_id}", body)
            except ApiError as exc:
                if put.done:
                    raise _partly() from exc  # lamps have moved already: "couldn't change" would not be true
                raise
            finally:
                if put.sent:
                    svc.hue_cache.mark_changed()  # also after a half-done change: the app shows what Hue now says
        except HueApiError as exc:
            raise not_done(svc, exc) from exc
    return {"ok": True}


def _remove(rtype: str, group_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(group_id)
    not_busy(svc)
    with rooms_lock(svc):
        write(svc, "DELETE", f"{rtype}/{group_id}", None, _delete_refused())
        svc.hue_cache.mark_changed()
    return {"ok": True}


@router.delete("/api/hue/rooms/<room_id>")
def delete_room(room_id: str) -> dict[str, bool]:
    return _remove("room", room_id)


@router.put("/api/hue/zones/<zone_id>")
def change_zone(zone_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(zone_id)
    req = parse_body(router, GroupChange)
    not_busy(svc)
    with rooms_lock(svc):
        try:
            everything = read_everything(svc)
            zone = _group(everything, "zone", zone_id)
            body: dict[str, Any] = {}
            if req.name is not None or req.archetype is not None:
                body["metadata"] = _metadata(req, zone)
            if req.light_ids is not None:
                if groups.devices_of(everything, req.light_ids) is None:
                    raise _no_lamp()
                body["children"] = groups.zone_children(req.light_ids)
            write(svc, "PUT", f"zone/{zone_id}", body, _zone_refused())
            svc.hue_cache.mark_changed()
        except HueApiError as exc:
            raise not_done(svc, exc) from exc
    return {"ok": True}


@router.delete("/api/hue/zones/<zone_id>")
def delete_zone(zone_id: str) -> dict[str, bool]:
    return _remove("zone", zone_id)
