"""Layout import routes (docs/LAYOUT-IMPORT.md "## API"). Owner only: every route needs the Cognito token.
The kept room photos and `POST /api/import/rooms/{id}/read` are in routes/rooms.py (docs/ROOM-PHOTOS.md)."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from aws_lambda_powertools.event_handler import Response
from aws_lambda_powertools.event_handler.router import APIGatewayHttpRouter
from pydantic import Field

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.importer import jobs, limits, outline, photos, rooms
from home_api.importer.ai import NOT_ENABLED
from home_api.importer.jobs import ai_ready, check_scan_id, expire_if_stale, scan_or_404, start_job
from home_api.importer.jpeg import jpeg_size
from home_api.importer.proposals import CEILING_CM, DEFAULT_CEILING_CM, MAX_COORD_CM
from home_api.models import MAX_ROOM_CORNERS, LayoutId, LayoutName, RoomArchetype
from home_api.routes.common import RequestBody, claims, json_response, parse_body
from home_api.services import Services, get_services

router = APIGatewayHttpRouter()

PhotoId = Annotated[str, Field(pattern=photos.ID_PATTERN.pattern)]
CmCoord = Annotated[float, Field(ge=-MAX_COORD_CM, le=MAX_COORD_CM, allow_inf_nan=False)]
CeilingCm = Annotated[float, Field(ge=CEILING_CM[0], le=CEILING_CM[1], allow_inf_nan=False)]


class UploadFile(RequestBody):
    kind: Literal["plan", "photo"]
    bytes: Annotated[int, Field(ge=1, strict=True)]


class UploadsRequest(RequestBody):
    files: Annotated[list[UploadFile], Field(min_length=1, max_length=limits.FILES_PER_UPLOAD_CALL)]


class Scale(RequestBody):
    px_length: Annotated[float, Field(gt=1, le=100_000, allow_inf_nan=False)]
    cm: Annotated[float, Field(gt=1, le=MAX_COORD_CM, allow_inf_nan=False)]


PAGE_MM = (10.0, 5000.0)  # page sizes a stated scale can use: over 1 cm, at most 5 m a side


class Page(RequestBody):
    """The plan's physical page size (a PDF page from pdf.js, or an SVG with absolute units), in millimetres.

    Any positive size is accepted; one outside PAGE_MM is ignored (the plan is read without it) rather than
    refused, so an SVG exported 1:1 in real units or a huge custom PDF page can still be read.
    """

    width_mm: Annotated[float, Field(gt=0, allow_inf_nan=False)]
    height_mm: Annotated[float, Field(gt=0, allow_inf_nan=False)]

    def usable(self) -> bool:
        return all(PAGE_MM[0] < v <= PAGE_MM[1] for v in (self.width_mm, self.height_mm))


class PlanReadRequest(RequestBody):
    photo_id: PhotoId
    # Optional: without it the scale is read from the plan (docs/LAYOUT-IMPORT.md "Scale from the plan").
    scale: Scale | None = None
    page: Page | None = None


class RoomIn(RequestBody):
    id: LayoutId
    name: LayoutName
    archetype: RoomArchetype
    polygon: Annotated[list[tuple[CmCoord, CmCoord]], Field(min_length=3, max_length=MAX_ROOM_CORNERS)]


class RoomReadRequest(RequestBody):
    room: RoomIn
    ceiling_cm: CeilingCm = DEFAULT_CEILING_CM
    photo_ids: Annotated[list[PhotoId], Field(min_length=1, max_length=limits.PHOTOS_PER_ROOM_READ)]


class UnderlayRequest(RequestBody):
    scan_id: Annotated[str, Field(pattern=photos.ID_PATTERN.pattern)]
    photo_id: PhotoId
    cm_per_px: Annotated[float, Field(gt=0, le=1000, allow_inf_nan=False)]


def _limits(svc: Services) -> dict[str, int]:
    return {
        "aiReadsPerDay": svc.settings.import_ai_reads_per_day,
        "planReadsPerScan": limits.PLAN_READS_PER_SCAN,
        "roomReadsPerScan": limits.ROOM_READS_PER_SCAN,
        "photosPerScan": limits.PHOTOS_PER_SCAN,
        "plansPerScan": limits.PLANS_PER_SCAN,
        "photosPerRoomRead": limits.PHOTOS_PER_ROOM_READ,
        "photosPerRoom": limits.PHOTOS_PER_ROOM,
        "readsPerRoomPerDay": limits.ROOM_READS_PER_ROOM_PER_DAY,
        "maxUploadBytes": limits.MAX_UPLOAD_BYTES,
    }


def _underlay(svc: Services) -> dict[str, Any] | None:
    doc = svc.imports.get_underlay()
    if doc is None:
        return None
    return {
        "url": svc.photos.view_url(photos.UNDERLAY_KEY),
        "expiresAt": iso(svc.clock.now() + limits.VIEW_URL_SECONDS),
        "widthPx": doc["widthPx"],
        "heightPx": doc["heightPx"],
        "cmPerPx": doc["cmPerPx"],
        "updatedAt": doc["updatedAt"],
    }


def require_ai(svc: Services) -> None:
    if not ai_ready(svc):
        raise ApiError(409, "ai_not_connected", NOT_ENABLED)


def _require_upload(svc: Services, object_key: str) -> None:
    size = svc.photos.size(object_key)
    if size is None:
        raise rooms.no_upload()
    if size > limits.MAX_UPLOAD_BYTES:
        raise rooms.too_big()


@router.get("/api/import")
def overview() -> dict[str, Any]:
    claims(router)
    svc = get_services()
    return {
        "aiConnected": ai_ready(svc),
        "limits": _limits(svc),
        "aiReadsToday": svc.imports.reads_today(),
        "aiReadsResetAt": iso(svc.imports.reset_at()),
        "costHint": limits.COST_HINT,
        "roomReadCostHint": limits.ROOM_READ_COST_HINT,
        "underlay": _underlay(svc),
    }


@router.post("/api/import/scans")
def create_scan() -> Response[str]:
    """Free: a scan only groups uploads and reads. The daily budget counts AI reads, not scans."""
    claims(router)
    svc = get_services()
    return json_response(201, {"scan": svc.imports.create_scan(photos.new_id("s"))})


def _start_read(
    svc: Services, scan_id: str, job_type: Literal["plan", "room"], counter: str, job_input: dict[str, Any]
) -> dict[str, Any]:
    """Hold one of today's AI reads, then start the job. Both are given back when the worker cannot be started;
    a job that fails later gives the daily read back itself only if no model call was made (importer/jobs.py)."""
    day = svc.imports.take_daily_read(svc.settings.import_ai_reads_per_day)
    if day is None:
        svc.imports.give_back(scan_id, counter, 1)
        raise jobs.daily_limit()
    try:
        return start_job(svc, scan_id, job_type, {**job_input, "day": day})
    except ApiError:
        svc.imports.give_back(scan_id, counter, 1)
        raise


@router.get("/api/import/scans/<scan_id>")
def get_scan(scan_id: str) -> dict[str, Any]:
    claims(router)
    return {"scan": scan_or_404(get_services(), scan_id)}


@router.post("/api/import/scans/<scan_id>/uploads")
def uploads(scan_id: str) -> dict[str, Any]:
    claims(router)
    svc = get_services()
    scan_or_404(svc, scan_id)
    req = parse_body(router, UploadsRequest)
    if any(f.bytes > limits.MAX_UPLOAD_BYTES for f in req.files):
        raise ApiError(413, "too_large", "A picture is too big. Lumen makes it smaller first; try again.")
    plans = sum(1 for f in req.files if f.kind == "plan")
    shots = len(req.files) - plans
    if not svc.imports.take(scan_id, "plans", plans, limits.PLANS_PER_SCAN):
        raise ApiError(429, "plan_limit", "That is enough floor plans for this scan.")
    if not svc.imports.take(scan_id, "photos", shots, limits.PHOTOS_PER_SCAN):
        if plans:
            svc.imports.give_back(scan_id, "plans", plans)
        raise ApiError(429, "photo_limit", "That is enough photos for this scan.")
    expires = iso(svc.clock.now() + limits.UPLOAD_URL_SECONDS)
    out = []
    for f in req.files:
        photo_id = photos.new_id("p")
        out.append(
            {
                "photoId": photo_id,
                "kind": f.kind,
                "method": "PUT",
                "url": svc.photos.upload_url(photos.key(scan_id, f.kind, photo_id), f.bytes),
                "headers": {"Content-Type": photos.JPEG},
                "expiresAt": expires,
            }
        )
    return {"uploads": out}


@router.post("/api/import/scans/<scan_id>/plan-read")
def plan_read(scan_id: str) -> Response[str]:
    claims(router)
    svc = get_services()
    scan_or_404(svc, scan_id)
    req = parse_body(router, PlanReadRequest)
    require_ai(svc)
    object_key = photos.key(scan_id, "plan", req.photo_id)
    _require_upload(svc, object_key)
    if not svc.imports.take(scan_id, "planReads", 1, limits.PLAN_READS_PER_SCAN):
        raise ApiError(429, "plan_read_limit", "That is enough plan reads for this scan. Start a new scan.")
    job_input: dict[str, Any] = {"keys": [object_key]}
    if req.scale is not None:
        job_input["scale"] = {"pxLength": req.scale.px_length, "cm": req.scale.cm}
    if req.page is not None and req.page.usable():
        job_input["page"] = {"widthMm": req.page.width_mm, "heightMm": req.page.height_mm}
    return json_response(202, {"job": _start_read(svc, scan_id, "plan", "planReads", job_input)})


@router.post("/api/import/scans/<scan_id>/room-read")
def room_read(scan_id: str) -> Response[str]:
    claims(router)
    svc = get_services()
    scan_or_404(svc, scan_id)
    req = parse_body(router, RoomReadRequest)
    if len(set(req.photo_ids)) != len(req.photo_ids):
        raise ApiError(400, "invalid_request", "photoIds: the same photo is listed twice.")
    poly = [[float(x), float(z)] for x, z in req.room.polygon]
    if outline.area(poly) < outline.MIN_FLOOR_AREA_CM2:
        raise ApiError(400, "invalid_request", "room.polygon: the outline has no floor area.")
    require_ai(svc)
    keys = [photos.key(scan_id, "photo", pid) for pid in req.photo_ids]
    for object_key in keys:
        _require_upload(svc, object_key)
    # Counted like plan reads, so retries and repeats of the same photos cannot run up the AI bill.
    if not svc.imports.take(scan_id, "roomReads", 1, limits.ROOM_READS_PER_SCAN):
        raise jobs.room_read_limit()
    room = {"id": req.room.id, "name": req.room.name, "archetype": req.room.archetype, "polygon": poly}
    job_input = {"keys": keys, "room": room, "ceilingCm": req.ceiling_cm}
    return json_response(202, {"job": _start_read(svc, scan_id, "room", "roomReads", job_input)})


@router.get("/api/import/jobs/<job_id>")
def get_job(job_id: str) -> dict[str, Any]:
    claims(router)
    if not photos.ID_PATTERN.match(job_id) or not job_id.startswith("j_"):
        raise ApiError(404, "no_job", "That job was not found.")
    svc = get_services()
    job = svc.imports.get_job(job_id)
    if job is None:
        raise ApiError(404, "no_job", "That job was not found.")
    return {"job": expire_if_stale(svc, job)}


@router.delete("/api/import/scans/<scan_id>/photos")
def delete_photos(scan_id: str) -> dict[str, Any]:
    claims(router)
    svc = get_services()
    check_scan_id(scan_id)  # no look-up: deleting is safe to repeat, also after the scan has expired
    params = router.current_event.query_string_parameters or {}
    keys = svc.photos.list_keys(f"scans/{scan_id}/photo/")
    if params.get("includePlan") == "true":
        keys += svc.photos.list_keys(f"scans/{scan_id}/plan/")
    return {"deleted": svc.photos.delete(keys)}


@router.put("/api/import/underlay")
def put_underlay() -> dict[str, Any]:
    claims(router)
    svc = get_services()
    req = parse_body(router, UnderlayRequest)
    if not req.scan_id.startswith("s_"):
        raise ApiError(400, "invalid_request", "scanId: not a scan id.")
    source = photos.key(req.scan_id, "plan", req.photo_id)
    _require_upload(svc, source)
    head = svc.photos.head_bytes(source)
    size = jpeg_size(head) if head else None
    if size is None:
        raise ApiError(400, "not_jpeg", "The plan picture could not be read. Upload it again.")
    svc.photos.copy(source, photos.UNDERLAY_KEY)
    svc.imports.put_underlay(
        {"widthPx": size[0], "heightPx": size[1], "cmPerPx": req.cm_per_px, "updatedAt": iso(svc.clock.now())}
    )
    return {"underlay": _underlay(svc)}


@router.delete("/api/import/underlay")
def delete_underlay() -> dict[str, Any]:
    claims(router)
    svc = get_services()
    svc.photos.delete([photos.UNDERLAY_KEY])
    svc.imports.delete_underlay()
    return {"ok": True}
