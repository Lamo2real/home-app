"""Switches, sensors, plugs and the bridge itself (CONTRACT.md v1.29, docs/HUE.md "Writes to the bridge"): the list,
and renaming, removing, motion settings, firmware and what a lamp does after a power cut."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.hue.client import HueApiError
from home_api.hue.commands import BATCH_BUDGET, CommandSender
from home_api.hue.devices import DEVICE_REQUIRED, DEVICE_TYPES, INSTALL, devices, motion_body, power_up_body, service_id
from home_api.hue.lamps import said_no
from home_api.models import CommandResult, DeviceChange, DevicesResponse, MotionChange, PowerUpRequest
from home_api.routes.common import home, parse_body
from home_api.routes.hue_common import not_busy, not_done, path_id, read_everything, snapshot, write
from home_api.services import Services

router = APIGatewayHttpRouter()


def _rename_refused() -> ApiError:
    return ApiError(409, "hue_rename_unavailable", "Lumen couldn't rename it. Rename it in the Hue app.")


def _delete_refused() -> ApiError:
    return ApiError(409, "hue_delete_unavailable", "Lumen couldn't remove it. Remove it in the Hue app.")


def _motion_refused() -> ApiError:
    return ApiError(409, "hue_motion_unavailable", "Lumen couldn't change that sensor. Do it in the Hue app.")


def _update_refused() -> ApiError:
    return ApiError(409, "hue_update_unavailable", "Lumen couldn't start the update. Start it in the Hue app.")


def _power_refused() -> ApiError:
    return ApiError(
        409, "hue_power_unavailable", "Lumen couldn't set what happens after a power cut. Set it in the Hue app."
    )


@router.get("/api/devices")
def list_devices() -> DevicesResponse:
    reading = snapshot(home(router), DEVICE_TYPES, DEVICE_REQUIRED)
    return {"devices": devices(reading.data), "fetchedAt": iso(reading.fetched), "stale": reading.stale}


def _device(svc: Services, device_id: str) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """The device as the bridge has it now, and everything read with it."""
    everything = read_everything(svc)
    found = next((r for r in everything if r.get("type") == "device" and r.get("id") == device_id), None)
    if found is None:
        raise ApiError(404, "not_found", "No such device.")
    return found, everything


@router.put("/api/hue/devices/<device_id>")
def change_device(device_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(device_id)
    req = parse_body(router, DeviceChange)
    not_busy(svc)
    meta = {k: v for k, v in (("name", req.name), ("archetype", req.archetype)) if v is not None}
    write(svc, "PUT", f"device/{device_id}", {"metadata": meta}, _rename_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}


@router.delete("/api/hue/devices/<device_id>")
def delete_device(device_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(device_id)
    not_busy(svc)
    device, _ = _device(svc, device_id)
    if service_id(device, "bridge") is not None:
        raise _delete_refused()  # the bridge is the link itself
    write(svc, "DELETE", f"device/{device_id}", None, _delete_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}


@router.put("/api/hue/devices/<device_id>/motion")
def change_motion(device_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(device_id)
    req = parse_body(router, MotionChange)
    not_busy(svc)
    device, everything = _device(svc, device_id)
    motion_id = service_id(device, "motion")
    motion = next((r for r in everything if r.get("type") == "motion" and r.get("id") == motion_id), None)
    if motion_id is None or motion is None:
        raise ApiError(404, "not_found", "That device has no motion sensor.")
    body = motion_body(motion, req.enabled, req.sensitivity)
    if body is None:
        raise ApiError(400, "invalid_request", "That sensor doesn't go that high.")
    write(svc, "PUT", f"motion/{motion_id}", body, _motion_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}


@router.post("/api/hue/devices/<device_id>/update")
def install_update(device_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(device_id)
    not_busy(svc)
    device, _ = _device(svc, device_id)
    update_id = service_id(device, "device_software_update")
    if update_id is None:
        raise _update_refused()
    write(svc, "PUT", f"device_software_update/{update_id}", INSTALL, _update_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}


@router.put("/api/hue/power-up")
def power_up() -> dict[str, list[CommandResult]]:
    """What lamps do when their power comes back: one PUT a lamp, paced like any command."""
    svc = home(router)
    req = parse_body(router, PowerUpRequest)
    not_busy(svc)
    body = power_up_body(req.power_up)
    sender = CommandSender(svc.hue, svc.clock)
    deadline = svc.clock.monotonic() + BATCH_BUDGET
    results: list[CommandResult] = []
    refused = 0
    for light_id in req.light_ids:
        target = {"type": "light", "id": light_id}
        error = _set_power_up(svc, sender, light_id, body, deadline)
        refused += error == "rejected"
        results.append({"target": target, "ok": False, "error": error} if error else {"target": target, "ok": True})
    if refused == len(results):
        raise _power_refused()
    if any(r["ok"] for r in results):
        svc.hue_cache.mark_changed()
    return {"results": results}


def _set_power_up(
    svc: Services, sender: CommandSender, light_id: str, body: dict[str, Any], deadline: float
) -> str | None:
    """The command error word (CONTRACT.md §7), or None when the lamp took it."""
    if deadline - svc.clock.monotonic() < 1.0:
        return "timeout"
    try:
        resp = sender.request("PUT", f"light/{light_id}", body, deadline)
    except HueApiError as exc:
        return "timeout" if exc.status == 504 else "unreachable"
    if said_no(resp):
        return "rejected"
    if resp.status_code == 429:
        svc.hue_cache.rate_limited(sender.retry_after)
        return "rate_limited"
    if resp.status_code in (401, 403):
        raise not_done(svc, HueApiError(resp.status_code, "light"))
    return "unreachable" if resp.status_code >= 300 else None
