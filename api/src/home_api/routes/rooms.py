"""Room photos routes (docs/ROOM-PHOTOS.md "HTTP API", CONTRACT.md v1.8). Owner only: every route needs the Cognito
token. Every route checks the room id first (it is part of an S3 key).

- `GET    /api/import/rooms/{roomId}/photos`           the kept photos, with 15-minute links
- `PUT    /api/import/rooms/{roomId}/photos`           the whole set, from a finished tour
- `POST   /api/import/rooms/{roomId}/photos`           add photos at the end
- `DELETE /api/import/rooms/{roomId}/photos`           every photo of the room
- `PUT    /api/import/rooms/{roomId}/photos/{slotId}`  replace one photo
- `DELETE /api/import/rooms/{roomId}/photos/{slotId}`  delete one photo
- `POST   /api/import/rooms/{roomId}/read`             read the room again from its kept photos
"""

from __future__ import annotations

import math
from typing import Annotated, Any, Literal

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from home_api.errors import ApiError
from home_api.importer import limits, photos, rooms
from home_api.importer.jobs import new_id, scan_or_404, start_job
from home_api.importer.proposals import CEILING_CM, DEFAULT_CEILING_CM, MAX_COORD_CM
from home_api.models import MAX_COORD, MAX_ROOM_CORNERS, RoomPhotoSource, RoomShotKind
from home_api.routes.common import claims, json_body, json_response
from home_api.routes.hue import _first_error
from home_api.routes.importer import RoomIn, _area, _require_ai
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()

MAX_OPENINGS = 64
ScanId = Annotated[str, Field(pattern=r"^s_[0-9a-f]{16}$")]
PhotoId = Annotated[str, Field(pattern=r"^p_[0-9a-f]{16}$")]
SlotId = Annotated[str, Field(pattern=rooms.SLOT_ID.pattern)]
Metres = Annotated[float, Field(ge=-MAX_COORD, le=MAX_COORD, allow_inf_nan=False)]
AskText = Annotated[str, Field(min_length=1, max_length=160)]
Cm = Annotated[float, Field(ge=0, le=MAX_COORD_CM, allow_inf_nan=False)]


class _Body(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class ShotIn(_Body):
    kind: RoomShotKind
    stand: tuple[Metres, Metres] | None = None
    look: tuple[Metres, Metres] | None = None
    text: Annotated[str, Field(min_length=1, max_length=200)]

    def stored(self) -> dict[str, Any]:
        def pt(p: tuple[float, float] | None) -> list[float] | None:
            return None if p is None else [round(p[0], 3), round(p[1], 3)]

        return {"kind": self.kind, "stand": pt(self.stand), "look": pt(self.look), "text": self.text}


class KeepPhotoIn(_Body):
    photo_id: Annotated[PhotoId, Field(alias="photoId")]
    shot: ShotIn | None = None
    source: RoomPhotoSource
    ask: AskText | None = None

    @model_validator(mode="after")
    def _ask_only_when_missing(self) -> KeepPhotoIn:
        if (self.source == "missing") != (self.ask is not None):
            raise ValueError("ask: give it exactly when source is 'missing'")
        return self


class KeepRequest(_Body):
    scan_id: Annotated[ScanId, Field(alias="scanId")]
    photos: Annotated[list[KeepPhotoIn], Field(min_length=1, max_length=limits.KEEP_PER_CALL)]

    @model_validator(mode="after")
    def _once_each(self) -> KeepRequest:
        if len({p.photo_id for p in self.photos}) != len(self.photos):
            raise ValueError("photos: the same photo is listed twice")
        return self


class ReplaceRequest(_Body):
    scan_id: Annotated[ScanId, Field(alias="scanId")]
    photo_id: Annotated[PhotoId, Field(alias="photoId")]
    shot: ShotIn | None = None
    ask: AskText | None = None


class OpeningIn(_Body):
    wall: Annotated[int, Field(ge=0, lt=MAX_ROOM_CORNERS, strict=True)]
    kind: Literal["door", "window"]
    center_cm: Annotated[Cm, Field(alias="centerCm")]
    width_cm: Annotated[Cm, Field(alias="widthCm")]


class ReadRequest(_Body):
    room: RoomIn
    ceiling_cm: Annotated[float, Field(ge=CEILING_CM[0], le=CEILING_CM[1], allow_inf_nan=False, alias="ceilingCm")] = (
        DEFAULT_CEILING_CM
    )
    openings: Annotated[list[OpeningIn], Field(max_length=MAX_OPENINGS)] = []
    scan_id: Annotated[ScanId | None, Field(alias="scanId")] = None
    slot_ids: Annotated[list[SlotId] | None, Field(alias="slotIds", max_length=limits.PHOTOS_PER_ROOM_READ)] = None

    @model_validator(mode="after")
    def _fits(self) -> ReadRequest:
        if self.slot_ids is not None and len(set(self.slot_ids)) != len(self.slot_ids):
            raise ValueError("slotIds: the same photo is listed twice")
        if any(o.wall >= len(self.room.polygon) for o in self.openings):
            raise ValueError("openings: a wall number is not one of the room's walls")
        return self


def _parse[M: BaseModel](model: type[M]) -> M:
    try:
        return model.model_validate(json_body(router))
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", _first_error(exc)) from exc


def _room(room_id: str) -> Services:
    claims(router)
    rooms.check_room_id(room_id)
    return get_services()


def _slot(slot_id: str) -> None:
    if not rooms.SLOT_ID.match(slot_id):
        raise ApiError(404, "no_photo", rooms.NOT_THERE)


def _items(req: KeepRequest) -> list[rooms.KeepItem]:
    return [rooms.KeepItem(p.photo_id, p.shot.stored() if p.shot else None, p.source, p.ask) for p in req.photos]


@router.get("/api/import/rooms/<room_id>/photos")
def get_photos(room_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    return rooms.view(svc, room_id)


@router.put("/api/import/rooms/<room_id>/photos")
def set_photos(room_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    req = _parse(KeepRequest)
    scan_or_404(svc, req.scan_id)
    return rooms.keep(svc, room_id, req.scan_id, _items(req), whole=True)


@router.post("/api/import/rooms/<room_id>/photos")
def add_photos(room_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    req = _parse(KeepRequest)
    scan_or_404(svc, req.scan_id)
    return rooms.keep(svc, room_id, req.scan_id, _items(req), whole=False)


@router.delete("/api/import/rooms/<room_id>/photos")
def delete_photos(room_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    return {"deleted": rooms.delete_all(svc, room_id)}


@router.put("/api/import/rooms/<room_id>/photos/<slot_id>")
def replace_photo(room_id: str, slot_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    _slot(slot_id)
    req = _parse(ReplaceRequest)
    scan_or_404(svc, req.scan_id)
    given = req.model_fields_set
    extra: dict[str, Any] = {}
    if "shot" in given:
        extra["shot"] = req.shot.stored() if req.shot else None
    if "ask" in given:
        extra["ask"] = req.ask
    return rooms.replace(svc, room_id, slot_id, req.scan_id, req.photo_id, **extra)


@router.delete("/api/import/rooms/<room_id>/photos/<slot_id>")
def delete_photo(room_id: str, slot_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    _slot(slot_id)
    return rooms.delete_one(svc, room_id, slot_id)


@router.post("/api/import/rooms/<room_id>/read")
def read_room(room_id: str) -> Response[str]:
    svc = _room(room_id)
    req = _parse(ReadRequest)
    if req.room.id != room_id:
        raise ApiError(400, "invalid_request", "room.id: not the room in the path.")
    poly = [[float(x), float(z)] for x, z in req.room.polygon]
    if _area(poly) < 1000.0:
        raise ApiError(400, "invalid_request", "room.polygon: the outline has no floor area.")
    lengths = [math.dist(poly[i], poly[(i + 1) % len(poly)]) for i in range(len(poly))]
    recs = rooms.records_for_read(svc, room_id, req.slot_ids)
    _require_ai(svc)
    item = svc.imports.get_room(room_id)
    if rooms.current_read(svc, room_id, item) is not None:
        raise ApiError(409, "room_busy", "Lumen is reading this room now. Wait for it to finish.")
    job_id = new_id("j")
    # `seen`: a marker of an ended job may still be there if clearing it raced; it may be taken over.
    if not svc.imports.claim_room_job(room_id, job_id, item["job"] if item else None):
        raise ApiError(409, "room_busy", "Lumen is reading this room now. Wait for it to finish.")
    openings = [
        {
            "wall": o.wall,
            "kind": o.kind,
            "centerCm": round(min(o.center_cm, lengths[o.wall]), 1),
            "widthCm": round(o.width_cm, 1),
        }
        for o in req.openings
    ]
    room = {"id": req.room.id, "name": req.room.name, "archetype": req.room.archetype, "polygon": poly}
    job_input: dict[str, Any] = {
        "source": "room",
        "roomId": room_id,
        "keys": [photos.room_key(room_id, r["file"]) for r in recs],
        "captions": rooms.captions(recs),
        "room": room,
        "ceilingCm": req.ceiling_cm,
        "openings": openings,
    }
    return json_response(202, {"job": _start(svc, room_id, job_id, req.scan_id, job_input)})


def _start(svc: Services, room_id: str, job_id: str, scan_id: str | None, job_input: dict[str, Any]) -> dict[str, Any]:
    """Take what a read costs, in order: the scan's room reads (inside an import flow), this room's reads today,
    then one of today's AI reads. A refusal gives back what was taken before it; once the job exists, a failure
    gives back what it may (importer/jobs.py, rooms.finish_read)."""
    scan_taken = False
    room_day: str | None = None
    try:
        if scan_id is not None:
            scan_or_404(svc, scan_id)
            if not svc.imports.take(scan_id, "roomReads", 1, limits.ROOM_READS_PER_SCAN):
                raise ApiError(429, "room_read_limit", "That is enough room reads for this scan. Start a new scan.")
            scan_taken = True
        room_day = svc.imports.take_room_read(room_id, limits.ROOM_READS_PER_ROOM_PER_DAY)
        if room_day is None:
            raise ApiError(
                429,
                "room_daily_limit",
                f"Lumen has read this room {limits.ROOM_READS_PER_ROOM_PER_DAY} times today. Try again tomorrow.",
            )
        day = svc.imports.take_daily_read(svc.settings.import_ai_reads_per_day)
        if day is None:
            raise ApiError(429, "daily_limit", "That is all the AI reads for today. More after midnight (UTC).")
    except ApiError:
        if room_day is not None:
            svc.imports.give_back_room_read(room_id, room_day)
        if scan_taken and scan_id is not None:
            svc.imports.give_back(scan_id, "roomReads", 1)
        svc.imports.clear_room_job(room_id, job_id)
        raise
    try:
        # A start failure fails the job, which gives back the daily read and this room's count for the day and
        # clears the room's marker (jobs._fail, rooms.finish_read).
        return start_job(svc, scan_id, "room", {**job_input, "day": day}, job_id=job_id)
    except ApiError:
        if scan_taken and scan_id is not None:
            svc.imports.give_back(scan_id, "roomReads", 1)
        raise
