"""The owner's side of the phone camera (docs/LAYOUT-IMPORT.md "Phone camera"). Every route needs the Cognito token.

- `POST   /api/import/scans/{id}/pairing`  a new code for this scan, with the shot list the phone will show
- `GET    /api/import/scans/{id}/pairing`  where the phone is and the photos it sent (the computer polls this)
- `DELETE /api/import/scans/{id}/pairing`  "Stop": the code stops working at once (photos and place are kept)
"""

from __future__ import annotations

from typing import Annotated, Any

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.importer import limits, pairing, photos
from home_api.importer.jobs import scan_or_404
from home_api.models import (
    MAX_COORD,
    MAX_ROOM_CORNERS,
    MAX_ROOMS,
    MAX_SIZE,
    MAX_WALLS,
    LayoutId,
    LayoutName,
    RoomArchetype,
    RoomShotKind,
)
from home_api.routes.common import claims, json_body, json_response
from home_api.routes.hue import _first_error
from home_api.services import get_services

router = APIGatewayHttpRouter()

Metres = Annotated[float, Field(ge=-MAX_COORD, le=MAX_COORD, allow_inf_nan=False)]
Point = tuple[Metres, Metres]
# Planned shots of one room on a tour, and the most photos the phone may send of one room (added ones included,
# docs/ROOM-PHOTOS.md "Phone camera").
PLANNED_SHOTS_PER_ROOM = 20
MAX_SHOTS_PER_ROOM = limits.PHOTOS_PER_ROOM


class _Body(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class Shot(_Body):
    kind: RoomShotKind  # "extra": an ask from the room photos page (a missing photo, or "take this one again")
    stand: Point
    look: Point
    text: Annotated[str, Field(min_length=1, max_length=200)]


class TourRoom(_Body):
    room_id: Annotated[LayoutId, Field(alias="roomId")]
    shots: Annotated[list[Shot], Field(min_length=1, max_length=PLANNED_SHOTS_PER_ROOM)]


class PlanRoom(_Body):
    id: LayoutId
    name: LayoutName
    archetype: RoomArchetype
    polygon: Annotated[list[Point], Field(min_length=3, max_length=MAX_ROOM_CORNERS)]


class PlanWall(_Body):
    a: Point
    b: Point
    thickness: Annotated[float, Field(gt=0, le=MAX_SIZE, allow_inf_nan=False)] | None = None


class SmallPlan(_Body):
    """Only what the phone needs to draw the small plan: room outlines and names, and wall lines."""

    rooms: Annotated[list[PlanRoom], Field(min_length=1, max_length=MAX_ROOMS)]
    walls: Annotated[list[PlanWall], Field(max_length=MAX_WALLS)] = []


class PairingRequest(_Body):
    tour: Annotated[list[TourRoom], Field(min_length=1, max_length=limits.PHOTOS_PER_SCAN)]
    plan: SmallPlan

    @model_validator(mode="after")
    def _fits(self) -> PairingRequest:
        if sum(len(r.shots) for r in self.tour) > limits.PHOTOS_PER_SCAN:
            raise ValueError(f"at most {limits.PHOTOS_PER_SCAN} photos in one tour")
        ids = {r.id for r in self.plan.rooms}
        if any(r.room_id not in ids for r in self.tour):
            raise ValueError("every room in the tour must be on the plan")
        return self


def _r(v: float) -> float:
    return round(v, 3)


def _pt(p: tuple[float, float]) -> list[float]:
    return [_r(p[0]), _r(p[1])]


def stored_tour(req: PairingRequest) -> dict[str, Any]:
    """The tour as the phone gets it back: exactly the validated fields, coordinates to the millimetre."""
    return {
        "tour": [
            {
                "roomId": r.room_id,
                "shots": [
                    {"kind": s.kind, "stand": _pt(s.stand), "look": _pt(s.look), "text": s.text} for s in r.shots
                ],
            }
            for r in req.tour
        ],
        "plan": {
            "rooms": [
                {"id": r.id, "name": r.name, "archetype": r.archetype, "polygon": [_pt(p) for p in r.polygon]}
                for r in req.plan.rooms
            ],
            "walls": [
                {"a": _pt(w.a), "b": _pt(w.b), **({"thickness": _r(w.thickness)} if w.thickness else {})}
                for w in req.plan.walls
            ],
        },
    }


def _view(scan_id: str, p: pairing.Pairing) -> dict[str, Any]:
    svc = get_services()
    view = p.view(svc.clock.now())
    # Each photo with a short-lived link, so the computer shows it as it arrives.
    view["photos"] = [
        {**ph, "url": svc.photos.view_url(photos.key(scan_id, "photo", ph["photoId"]))} for ph in view["photos"]
    ]
    return view


@router.post("/api/import/scans/<scan_id>/pairing")
def create_pairing(scan_id: str) -> Response[str]:
    claims(router)
    svc = get_services()
    scan_or_404(svc, scan_id)
    try:
        req = PairingRequest.model_validate(json_body(router))
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", _first_error(exc)) from exc
    if not svc.imports.take(scan_id, "pairings", 1, pairing.PAIRINGS_PER_SCAN):
        raise ApiError(429, "pairing_limit", "That is a lot of codes for one scan. Use this computer's camera.")
    code, p = svc.pairings.create(scan_id, stored_tour(req))
    return json_response(201, {"pairing": {"code": code, **_view(scan_id, p)}})


@router.get("/api/import/scans/<scan_id>/pairing")
def get_pairing(scan_id: str) -> dict[str, Any]:
    claims(router)
    svc = get_services()
    scan_or_404(svc, scan_id)
    p = svc.pairings.for_scan(scan_id)
    if p is None:
        raise ApiError(404, "no_pairing", "There is no phone code for this scan.")
    return {"pairing": _view(scan_id, p), "now": iso(svc.clock.now())}


@router.delete("/api/import/scans/<scan_id>/pairing")
def delete_pairing(scan_id: str) -> dict[str, Any]:
    claims(router)
    svc = get_services()
    if not photos.ID_PATTERN.match(scan_id) or not scan_id.startswith("s_"):
        raise ApiError(404, "no_scan", "That scan was not found.")
    return {"stopped": svc.pairings.revoke(scan_id)}
