"""Window views routes (docs/WINDOW-VIEWS.md "HTTP API", CONTRACT.md v1.12). Owner only: every route needs the
Cognito token. Every route checks the window id first (it is part of an S3 key).

- `GET    /api/import/windows`                             every window's views, with 15-minute links
- `PUT    /api/import/windows/{windowId}/views/{time}/{angle}` keep an uploaded scan photo as one view
- `DELETE /api/import/windows/{windowId}/views/{time}/{angle}` delete one view
- `DELETE /api/import/windows/{windowId}/views`               delete every view of the window
"""

from __future__ import annotations

from typing import Annotated, Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from home_api.errors import ApiError
from home_api.importer import windows
from home_api.importer.jobs import scan_or_404
from home_api.models import AllWindowViewsOut, WindowViewAngle, WindowViewsOut, WindowViewTime
from home_api.routes.common import claims, json_body
from home_api.routes.hue import _first_error
from home_api.routes.rooms import PhotoId, ScanId
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()


class KeepViewRequest(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)
    scan_id: Annotated[ScanId, Field(alias="scanId")]
    photo_id: Annotated[PhotoId, Field(alias="photoId")]


def _window(window_id: str) -> Services:
    claims(router)
    windows.check_window_id(window_id)
    return get_services()


def _slot(time: str, angle: str) -> tuple[WindowViewTime, WindowViewAngle]:
    if time not in windows.TIMES or angle not in windows.ANGLES:
        raise ApiError(400, "invalid_request", "A view is 'day' or 'night', and 'left', 'front' or 'right'.")
    return time, angle


@router.get("/api/import/windows")
def get_windows() -> AllWindowViewsOut:
    claims(router)
    return windows.every_window(get_services())


@router.put("/api/import/windows/<window_id>/views/<time>/<angle>")
def keep_view(window_id: str, time: str, angle: str) -> WindowViewsOut:
    svc = _window(window_id)
    slot = _slot(time, angle)
    try:
        req = KeepViewRequest.model_validate(json_body(router))
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", _first_error(exc)) from exc
    scan_or_404(svc, req.scan_id)
    return windows.keep(svc, window_id, *slot, req.scan_id, req.photo_id)


@router.delete("/api/import/windows/<window_id>/views/<time>/<angle>")
def delete_view(window_id: str, time: str, angle: str) -> WindowViewsOut:
    svc = _window(window_id)
    return windows.delete_one(svc, window_id, *_slot(time, angle))


@router.delete("/api/import/windows/<window_id>/views")
def delete_views(window_id: str) -> dict[str, Any]:
    svc = _window(window_id)
    return {"deleted": windows.delete_all(svc, window_id)}
