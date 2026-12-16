"""The saved layout and the owner's own light modes (CONTRACT.md section 7: `/api/layout`, `/api/scenes`)."""

from __future__ import annotations

from typing import Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import ValidationError

from home_api.errors import ApiError
from home_api.importer import rooms, windows
from home_api.log import logger
from home_api.models import FIELD_NOT_FOR_KIND, ID_RE, MAX_SCENES, AppScene, HomeLayout, dump
from home_api.routes.common import claims, error_text, first_error, json_body, parse_body
from home_api.services import get_services

router = APIGatewayHttpRouter()


@router.get("/api/layout")
def get_layout() -> dict[str, Any]:
    claims(router)
    layout = get_services().store.get_layout()
    if layout is None:
        raise ApiError(404, "no_layout", "No layout has been saved yet.")
    return layout


@router.put("/api/layout")
def put_layout() -> dict[str, Any]:
    claims(router)
    try:
        layout = HomeLayout.model_validate(json_body(router))
    except ValidationError as exc:
        # CONTRACT v1.5: a light field on a kind it does not apply to is 422 invalid_layout.
        for err in exc.errors(include_input=False, include_url=False):
            if err.get("type") == FIELD_NOT_FOR_KIND:
                raise ApiError(422, "invalid_layout", error_text(err)) from exc
        raise ApiError(400, "invalid_request", first_error(exc)) from exc
    svc = get_services()
    saved = svc.store.put_layout(dump(layout))
    # docs/ROOM-PHOTOS.md "Room deleted": photos of rooms that left the layout go a day later (Undo brings them
    # back). Never fails the save.
    try:
        rooms.reconcile(svc, {str(r["id"]) for r in saved.get("rooms", [])})
    except Exception as exc:
        logger.warning("room photos reconcile failed", extra={"errorType": type(exc).__name__})
    # docs/WINDOW-VIEWS.md "Window deleted": the same for the views of windows that left the layout.
    try:
        windows.reconcile(svc, layout.window_ids())
    except Exception as exc:
        logger.warning("window views reconcile failed", extra={"errorType": type(exc).__name__})
    return saved


@router.get("/api/scenes")
def list_scenes() -> dict[str, Any]:
    claims(router)
    return {"scenes": get_services().store.list_scenes()}


@router.put("/api/scenes/<scene_id>")
def put_scene(scene_id: str) -> dict[str, Any]:
    claims(router)
    scene = parse_body(router, AppScene)
    if scene.id != scene_id:
        raise ApiError(400, "id_mismatch", "The scene id in the path and the body differ.")
    store = get_services().store
    ids = {s.get("id") for s in store.list_scenes()}
    if scene_id not in ids and len(ids) >= MAX_SCENES:
        raise ApiError(409, "too_many_scenes", f"You can keep at most {MAX_SCENES} modes. Delete one first.")
    return store.put_scene(dump(scene))


@router.delete("/api/scenes/<scene_id>")
def delete_scene(scene_id: str) -> dict[str, Any]:
    claims(router)
    if not ID_RE.match(scene_id):
        raise ApiError(400, "invalid_request", "Invalid scene id.")
    get_services().store.delete_scene(scene_id)
    return {"ok": True}
