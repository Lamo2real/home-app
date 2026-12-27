"""The bridge's own scenes, timed scenes and automations (CONTRACT.md v1.29, docs/HUE.md "Writes to the bridge").
Recalling a scene stays in routes/hue.py."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter

from home_api.errors import ApiError
from home_api.hue import scene_changes
from home_api.hue.normalise import scene_of
from home_api.models import EnabledRequest, HueSceneChange, SmartSceneRequest
from home_api.routes.common import home, parse_body
from home_api.routes.hue_common import not_busy, path_id, snapshot, write
from home_api.services import Services

router = APIGatewayHttpRouter()


def _scene_refused() -> ApiError:
    return ApiError(409, "hue_scene_unavailable", "Lumen couldn't change that scene. Change it in the Hue app.")


def _automation_refused() -> ApiError:
    return ApiError(
        409, "hue_automation_unavailable", "Lumen couldn't change that automation. Change it in the Hue app."
    )


def _delete_refused() -> ApiError:
    return ApiError(409, "hue_delete_unavailable", "Lumen couldn't remove it. Remove it in the Hue app.")


def _scene(svc: Services, scene_id: str) -> dict[str, Any]:
    scenes = snapshot(svc, ("scene",)).data["scene"]
    found = next((s for s in scenes if s.get("id") == scene_id), None)
    if found is None:
        raise ApiError(404, "not_found", "No such Hue scene.")
    return found


@router.get("/api/hue/scenes/<scene_id>")
def scene_detail(scene_id: str) -> dict[str, Any]:
    svc = home(router)
    path_id(scene_id)
    scene = _scene(svc, scene_id)
    return {**scene_of(scene), "lights": scene_changes.targets(scene), "palette": scene_changes.palette(scene)}


@router.put("/api/hue/scenes/<scene_id>")
def change_scene(scene_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(scene_id)
    req = parse_body(router, HueSceneChange)
    not_busy(svc)
    body: dict[str, Any] = {}
    if req.name is not None:
        body["metadata"] = {"name": req.name}
    if req.speed is not None:
        body["speed"] = req.speed
    if req.auto_dynamic is not None:
        body["auto_dynamic"] = req.auto_dynamic
    if req.lights is not None:
        lamps = snapshot(svc, ("light",)).data["light"]
        known = {str(light.get("id")) for light in lamps}
        if any(light_id not in known for light_id in req.lights):
            raise ApiError(404, "not_found", "No such lamp.")
        newer = {str(light.get("id")) for light in lamps if "effects_v2" in light}
        body["actions"] = scene_changes.actions(req.lights, newer)
    write(svc, "PUT", f"scene/{scene_id}", body, _scene_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}


@router.delete("/api/hue/scenes/<scene_id>")
def delete_scene(scene_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(scene_id)
    not_busy(svc)
    write(svc, "DELETE", f"scene/{scene_id}", None, _delete_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}


@router.put("/api/hue/smart-scenes/<scene_id>")
def switch_smart_scene(scene_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(scene_id)
    req = parse_body(router, SmartSceneRequest)
    not_busy(svc)
    action = "activate" if req.on else "deactivate"
    write(svc, "PUT", f"smart_scene/{scene_id}", {"recall": {"action": action}}, _scene_refused())
    svc.hue_cache.mark_changed()
    svc.hue_cache.mark_lights_dirty()
    return {"ok": True}


@router.put("/api/hue/automations/<automation_id>")
def switch_automation(automation_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(automation_id)
    req = parse_body(router, EnabledRequest)
    not_busy(svc)
    write(svc, "PUT", f"behavior_instance/{automation_id}", {"enabled": req.enabled}, _automation_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}


@router.delete("/api/hue/automations/<automation_id>")
def delete_automation(automation_id: str) -> dict[str, bool]:
    svc = home(router)
    path_id(automation_id)
    not_busy(svc)
    write(svc, "DELETE", f"behavior_instance/{automation_id}", None, _delete_refused())
    svc.hue_cache.mark_changed()
    return {"ok": True}
