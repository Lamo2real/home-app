"""The phone's side of the photo tour (docs/LAYOUT-IMPORT.md "Phone camera"): `/snap` on the phone, no sign-in.

These four routes are the only import routes API Gateway lets through without the Cognito token. Each one takes
the pairing code in the JSON body (never in the URL, so it is not in any access log) and can only:

- `POST /api/snap/session`   read the scan's shot list and small plan, and where the tour got to
- `POST /api/snap/uploads`   get one presigned upload for one room photo of that scan (the scan's photo cap counts)
- `POST /api/snap/photos`    say a photo finished uploading (it must be a clean JPEG of at most 2048 px); its shot is
                             one on the tour or one the owner added after a room's planned shots
- `POST /api/snap/progress`  say where the phone is in the tour, or that it is done

Nothing here reads or writes the layout, lights, scenes, settings, plans, jobs or any other scan, and nothing
starts an AI read: the owner's computer starts the room reads. Every call is counted against the code
(pairing.CALLS_PER_PAIRING), and API Gateway throttles these routes on their own (infra/api.tf; that throttle is
shared by all callers, so the phone tries again after its 429).
"""

from __future__ import annotations

from typing import Annotated, Any

from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.importer import limits, pairing, photos
from home_api.importer.jobs import new_id, scan_or_404
from home_api.importer.jpeg import jpeg_size
from home_api.routes.common import json_body
from home_api.routes.hue import _first_error
from home_api.routes.pairing import MAX_SHOTS_PER_ROOM
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()

MAX_SIDE = 2048  # the browser re-encodes every photo to at most this on the long side
Index = Annotated[int, Field(ge=0, le=1000, strict=True)]


class _Body(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class UploadRequest(_Body):
    bytes: Annotated[int, Field(ge=1, strict=True)]


class PhotoDone(_Body):
    photo_id: Annotated[str, Field(pattern=photos.ID_PATTERN.pattern, alias="photoId")]
    room: Index
    shot: Index


class Progress(_Body):
    room: Index
    shot: Index
    done: bool = False


def _open() -> tuple[Services, pairing.Pairing, dict[str, Any]]:
    """The pairing for the code in the body (one call counted), and the body."""
    body = json_body(router)
    if not isinstance(body, dict):
        raise ApiError(400, "invalid_request", "A JSON object is required.")
    svc = get_services()
    return svc, svc.pairings.use(body.get("code")), body


def _parse[M: BaseModel](model: type[M], body: dict[str, Any]) -> M:
    try:
        return model.model_validate(body)
    except ValidationError as exc:
        raise ApiError(400, "invalid_request", _first_error(exc)) from exc


def _check_place(p: pairing.Pairing, room: int, shot: int) -> None:
    """A room on the tour, and a planned shot of it or one the owner added after them (MAX_SHOTS_PER_ROOM in all)."""
    tour = p.tour()["tour"]
    if room >= len(tour) or shot >= max(MAX_SHOTS_PER_ROOM, len(tour[room]["shots"])):
        raise ApiError(400, "invalid_request", "That photo is not on the tour.")


def jpeg_metadata(data: bytes) -> bool:
    """True when a JPEG carries any APP1..APP15 segment (EXIF, GPS, XMP, ICC) or a comment before its image data."""
    i = 2
    while i + 4 <= len(data) and data[i] == 0xFF:
        marker = data[i + 1]
        if marker == 0xFF:
            i += 1
            continue
        if marker in (0xDA, 0xD9):
            return False
        if 0xE1 <= marker <= 0xEF or marker == 0xFE:
            return True
        if 0xD0 <= marker <= 0xD7 or marker == 0x01:
            i += 2
            continue
        i += 2 + int.from_bytes(data[i + 2 : i + 4], "big")
    return False


@router.post("/api/snap/session")
def session() -> dict[str, Any]:
    _, p, _ = _open()
    data = p.tour()
    return {
        "tour": data["tour"],
        "plan": data["plan"],
        "at": {"room": p.room, "shot": p.shot},
        "done": p.done,
        "taken": [{"room": ph["room"], "shot": ph["shot"]} for ph in p.photos],
        "expiresAt": iso(p.expires_at),
        "limits": {"maxUploadBytes": limits.MAX_UPLOAD_BYTES, "maxSide": MAX_SIDE},
    }


@router.post("/api/snap/uploads")
def upload() -> dict[str, Any]:
    svc, p, body = _open()
    req = _parse(UploadRequest, body)
    if req.bytes > limits.MAX_UPLOAD_BYTES:
        raise ApiError(413, "too_large", "That photo is too big. Try again.")
    scan_or_404(svc, p.scan_id)
    # The same cap as photos from the computer: both count on the scan.
    if not svc.imports.take(p.scan_id, "photos", 1, limits.PHOTOS_PER_SCAN):
        raise ApiError(429, "photo_limit", "That is enough photos for this scan.")
    photo_id = new_id("p")
    return {
        "upload": {
            "photoId": photo_id,
            "method": "PUT",
            "url": svc.photos.upload_url(photos.key(p.scan_id, "photo", photo_id), req.bytes),
            "headers": {"Content-Type": photos.JPEG},
            "expiresAt": iso(svc.clock.now() + limits.UPLOAD_URL_SECONDS),
        }
    }


@router.post("/api/snap/photos")
def photo_done() -> dict[str, Any]:
    svc, p, body = _open()
    req = _parse(PhotoDone, body)
    _check_place(p, req.room, req.shot)
    object_key = photos.key(p.scan_id, "photo", req.photo_id)
    size = svc.photos.size(object_key)
    if size is None:
        raise ApiError(404, "no_photo", "The photo has not finished uploading. Try again.")
    head = svc.photos.head_bytes(object_key) or b""
    dims = jpeg_size(head)
    if size > limits.MAX_UPLOAD_BYTES or dims is None or max(dims) > MAX_SIDE or jpeg_metadata(head):
        # Not what Lumen's page sends: gone at once, never read.
        svc.photos.delete([object_key])
        raise ApiError(400, "not_jpeg", "That photo could not be used. Take it again.")
    svc.pairings.add_photo(p, req.room, req.shot, req.photo_id)
    return {"ok": True}


@router.post("/api/snap/progress")
def progress() -> dict[str, Any]:
    svc, p, body = _open()
    req = _parse(Progress, body)
    _check_place(p, req.room, req.shot)
    svc.pairings.move(p, req.room, req.shot, req.done)
    return {"ok": True}
