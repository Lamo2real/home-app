"""Room photos routes (docs/ROOM-PHOTOS.md "HTTP API", CONTRACT.md v1.9). Owner only: every route needs the Cognito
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

from typing import Annotated, Any, Literal

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import Field, model_validator

from home_api.errors import ApiError
from home_api.importer import jobs, limits, outline, photos, rooms
from home_api.importer.jobs import scan_or_404, start_job
from home_api.importer.proposals import DEFAULT_CEILING_CM, MAX_COORD_CM
from home_api.models import MAX_COORD, MAX_ROOM_CORNERS, RoomPhotoSource, RoomShotKind
from home_api.routes.common import RequestBody, claims, json_response, parse_body
from home_api.routes.importer import CeilingCm, RoomIn, require_ai
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()

MAX_OPENINGS = 64
ScanId = Annotated[str, Field(pattern=r"^s_[0-9a-f]{16}$")]
PhotoId = Annotated[str, Field(pattern=r"^p_[0-9a-f]{16}$")]
SlotId = Annotated[str, Field(pattern=rooms.SLOT_ID.pattern)]
Metres = Annotated[float, Field(ge=-MAX_COORD, le=MAX_COORD, allow_inf_nan=False)]
AskText = Annotated[str, Field(min_length=1, max_length=160)]
Cm = Annotated[float, Field(ge=0, le=MAX_COORD_CM, allow_inf_nan=False)]


class ShotIn(RequestBody):
    kind: RoomShotKind
    stand: tuple[Metres, Metres] | None = None
    look: tuple[Metres, Metres] | None = None
    text: Annotated[str, Field(min_length=1, max_length=200)]

    def stored(self) -> dict[str, Any]:
        def pt(p: tuple[float, float] | None) -> list[float] | None:
            return None if p is None else [round(p[0], 3), round(p[1], 3)]

        return {"kind": self.kind, "stand": pt(self.stand), "look": pt(self.look), "text": self.text}


class KeepPhotoIn(RequestBody):
    photo_id: PhotoId
    shot: ShotIn | None = None
    source: RoomPhotoSource
    ask: AskText | None = None

    @model_validator(mode="after")
    def _ask_only_when_missing(self) -> KeepPhotoIn:
        if (self.source == "missing") != (self.ask is not None):
            raise ValueError("ask: give it exactly when source is 'missing'")
        return self


class KeepRequest(RequestBody):
    scan_id: ScanId
    photos: Annotated[list[KeepPhotoIn], Field(min_length=1, max_length=limits.KEEP_PER_CALL)]

    @model_validator(mode="after")
    def _once_each(self) -> KeepRequest:
        if len({p.photo_id for p in self.photos}) != len(self.photos):
            raise ValueError("photos: the same photo is listed twice")
        return self


class ReplaceRequest(RequestBody):
    scan_id: ScanId
    photo_id: PhotoId
    shot: ShotIn | None = None
    ask: AskText | None = None


class OpeningIn(RequestBody):
    wall: Annotated[int, Field(ge=0, lt=MAX_ROOM_CORNERS, strict=True)]
    kind: Literal["door", "window"]
    center_cm: Cm
    width_cm: Cm


class ReadRequest(RequestBody):
    room: RoomIn
    ceiling_cm: CeilingCm = DEFAULT_CEILING_CM
    openings: Annotated[list[OpeningIn], Field(max_length=MAX_OPENINGS, default_factory=list)]
    scan_id: ScanId | None = None
    slot_ids: Annotated[list[SlotId] | None, Field(max_length=limits.PHOTOS_PER_ROOM_READ)] = None

    @model_validator(mode="after")
    def _fits(self) -> ReadRequest:
        if self.slot_ids is not None and len(set(self.slot_ids)) != len(self.slot_ids):
            raise ValueError("slotIds: the same photo is listed twice")
        if any(o.wall >= len(self.room.polygon) for o in self.openings):
            raise ValueError("openings: a wall number is not one of the room's walls")
        return self


def _room(room_id: str) -> Services:
    claims(router)
    rooms.check_room_id(room_id)
    return get_services()


def _slot(slot_id: str) -> None:
    if not rooms.SLOT_ID.match(slot_id):
        raise rooms.not_there()


def _items(req: KeepRequest) -> list[rooms.KeepItem]:
    return [rooms.KeepItem(p.photo_id, p.shot.stored() if p.shot else None, p.source, p.ask) for p in req.photos]


@router.get("/api/import/rooms/<room_id>/photos")
def get_photos(room_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    return rooms.view(svc, room_id)


@router.put("/api/import/rooms/<room_id>/photos")
def set_photos(room_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    req = parse_body(router, KeepRequest)
    scan_or_404(svc, req.scan_id)
    return rooms.keep(svc, room_id, req.scan_id, _items(req), whole=True)


@router.post("/api/import/rooms/<room_id>/photos")
def add_photos(room_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    req = parse_body(router, KeepRequest)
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
    req = parse_body(router, ReplaceRequest)
    scan_or_404(svc, req.scan_id)
    given = req.model_fields_set
    changes: rooms.SlotChanges = {}
    if "shot" in given:
        changes["shot"] = req.shot.stored() if req.shot else None
    if "ask" in given:
        changes["ask"] = req.ask
    return rooms.replace(svc, room_id, slot_id, req.scan_id, req.photo_id, changes)


@router.delete("/api/import/rooms/<room_id>/photos/<slot_id>")
def delete_photo(room_id: str, slot_id: str) -> dict[str, Any]:
    svc = _room(room_id)
    _slot(slot_id)
    return rooms.delete_one(svc, room_id, slot_id)


@router.post("/api/import/rooms/<room_id>/read")
def read_room(room_id: str) -> Response[str]:
    svc = _room(room_id)
    req = parse_body(router, ReadRequest)
    if req.room.id != room_id:
        raise ApiError(400, "invalid_request", "room.id: not the room in the path.")
    poly = [[float(x), float(z)] for x, z in req.room.polygon]
    if outline.area(poly) < outline.MIN_FLOOR_AREA_CM2:
        raise ApiError(400, "invalid_request", "room.polygon: the outline has no floor area.")
    lengths = outline.wall_lengths(poly)
    recs = rooms.records_for_read(svc, room_id, req.slot_ids)
    require_ai(svc)
    item = svc.imports.get_room(room_id)
    if rooms.current_read(svc, room_id, item) is not None:
        raise rooms.reading_now()
    job_id = photos.new_id("j")
    # `seen`: a marker of an ended job may still be there if clearing it raced; it may be taken over.
    if not svc.imports.claim_room_job(room_id, job_id, item["job"] if item else None):
        raise rooms.reading_now()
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
        "photoNotes": [rooms.note(r) for r in recs],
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
                raise jobs.room_read_limit()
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
            raise jobs.daily_limit()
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
