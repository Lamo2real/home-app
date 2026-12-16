"""Every room keeps its photos (docs/ROOM-PHOTOS.md): the kept set, keep, replace, delete, the captions a room read
sends with each photo, what a layout save does for deleted rooms (`reconcile`), and what a finished read writes
(`finish_read`).

New photos are always uploaded to a scan first. Keeping one copies it inside S3 to `rooms/<roomId>/<fileId>.jpg`
(nothing under `rooms/` expires) and writes its 384 px thumbnail next to it. Each kept photo has a stable slot id
(`k_<16 hex>`); replacing a photo keeps the slot (its place, its shot) and changes only the file behind it.

Every change of the set is read-modify-write on `rev`, retried a few times, then `409 room_busy`. Files of the new
set are copied before the record is written; files that leave the set are deleted only after it was written, so a
failure in between never loses a kept photo. Photos are the owner's private data: only ids, counts and sizes are
ever logged.
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, TypedDict

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.importer import images, limits, photos
from home_api.importer.jpeg import has_metadata, jpeg_size
from home_api.log import logger
from home_api.models import ID_RE

if TYPE_CHECKING:
    from home_api.services import Services

SLOT_ID = re.compile(r"^k_[0-9a-f]{16}$")
FILE_ID = re.compile(r"^p_[0-9a-f]{16}$")
RETRIES = 3
COPY_THREADS = 8


# The errors raised in more than one place, each worded once.
def not_there() -> ApiError:
    return ApiError(404, "no_photo", "That photo is not there any more.")


def no_upload() -> ApiError:
    return ApiError(404, "no_photo", "A picture has not finished uploading. Try again.")


def too_big() -> ApiError:
    return ApiError(413, "too_large", "A picture is too big.")


def not_jpeg() -> ApiError:
    return ApiError(400, "not_jpeg", "A picture could not be used. Take it again.")


def photo_limit() -> ApiError:
    return ApiError(429, "room_photo_limit", f"This room has {limits.PHOTOS_PER_ROOM} photos. Delete some first.")


def reading_now() -> ApiError:
    return ApiError(409, "room_busy", "Lumen is reading this room now. Wait for it to finish.")


def check_room_id(room_id: str) -> None:
    if not ID_RE.match(room_id):
        raise ApiError(400, "invalid_request", "That room id cannot keep photos.")


@dataclass(frozen=True)
class KeepItem:
    photo_id: str  # p_<16 hex>, uploaded to the scan as kind "photo"
    shot: dict[str, Any] | None  # {"kind", "stand", "look", "text"}, metres on the plan
    source: str  # tour | added | missing
    ask: str | None


class SlotChanges(TypedDict, total=False):
    """What a replace changes besides the file; a key left out keeps the slot's value, None clears it."""

    shot: dict[str, Any] | None
    ask: str | None


# ---- reading the set -------------------------------------------------------------------------------------------
def _live(item: dict[str, Any] | None) -> list[dict[str, Any]]:
    return list(item["photos"]) if item and item["state"] == "kept" else []


def current_read(svc: Services, room_id: str, item: dict[str, Any] | None) -> str | None:
    """The id of the read of this room still queued or running, if any. A marker whose job has ended (or lost its
    worker: `expire_if_stale`) is cleared."""
    from home_api.importer.jobs import expire_if_stale  # jobs imports this module

    if not item or not item["job"]:
        return None
    job = svc.imports.get_job(item["job"])
    job = expire_if_stale(svc, job) if job else None
    if job is not None and job["status"] in ("queued", "running"):
        return str(job["id"])
    svc.imports.clear_room_job(room_id, item["job"])
    return None


def view(svc: Services, room_id: str) -> dict[str, Any]:
    """`RoomPhotos` (CONTRACT.md v1.9): every kept photo with two 15-minute links, the last read, a read now."""
    item = svc.imports.get_room(room_id)
    now = svc.clock.now()
    job_id = current_read(svc, room_id, item)
    reading = {"jobId": job_id} if job_id else None
    if item and item["job"] and not job_id:
        item = svc.imports.get_room(room_id)  # the ended job may have given back this room's count
    out = []
    for rec in _live(item):
        out.append(
            {
                "id": rec["id"],
                "url": svc.photos.view_url(photos.room_key(room_id, rec["file"])),
                "thumbUrl": svc.photos.view_url(photos.thumb_key(room_id, rec["file"])),
                "widthPx": rec["widthPx"],
                "heightPx": rec["heightPx"],
                "bytes": rec["bytes"],
                "takenAt": rec["takenAt"],
                "replacedAt": rec.get("replacedAt"),
                "source": rec["source"],
                "shot": rec.get("shot"),
                "ask": rec.get("ask"),
            }
        )
    today = svc.imports.day()
    return {
        "roomId": room_id,
        "photos": out,
        "expiresAt": iso(now + limits.VIEW_URL_SECONDS),
        "lastRead": item["lastRead"] if item and item["state"] == "kept" else None,
        "reading": reading,
        "readsToday": item["reads"] if item and item["readDay"] == today else 0,
        "limits": {
            "photosPerRoom": limits.PHOTOS_PER_ROOM,
            "photosPerRead": limits.PHOTOS_PER_ROOM_READ,
            "readsPerRoomPerDay": limits.ROOM_READS_PER_ROOM_PER_DAY,
        },
    }


# ---- keeping new photos ------------------------------------------------------------------------------------------
def _check_source(svc: Services, scan_id: str, photo_id: str) -> tuple[int, int, int]:
    """(width, height, bytes) of an uploaded scan photo that may be kept; else the error for it."""
    source = photos.key(scan_id, "photo", photo_id)
    size = svc.photos.size(source)
    if size is None:
        raise no_upload()
    if size > limits.MAX_UPLOAD_BYTES:
        raise too_big()
    head = svc.photos.head_bytes(source) or b""
    dims = jpeg_size(head)
    if dims is None or max(dims) > limits.MAX_PHOTO_SIDE or has_metadata(head):
        raise not_jpeg()
    return dims[0], dims[1], size


def _copy_in(svc: Services, room_id: str, scan_id: str, photo_id: str) -> None:
    """Copy one scan photo into the room and write its thumbnail."""
    source = photos.key(scan_id, "photo", photo_id)
    data = svc.photos.read(source)
    if data is None:
        raise no_upload()
    try:
        thumb = images.thumbnail(data)
    except images.BadImage as exc:
        raise not_jpeg() from exc
    svc.photos.copy(source, photos.room_key(room_id, photo_id))
    svc.photos.put(photos.thumb_key(room_id, photo_id), thumb)


def _file_keys(room_id: str, file_ids: Sequence[str], place: photos.Place = "rooms") -> list[str]:
    return [k for f in file_ids for k in (photos.room_key(room_id, f, place), photos.thumb_key(room_id, f, place))]


def _copy_all(svc: Services, room_id: str, scan_id: str, photo_ids: Sequence[str]) -> None:
    """Copy every photo (8 at a time). On any failure the copies made are deleted again and the error raised."""
    if not photo_ids:
        return
    with ThreadPoolExecutor(max_workers=COPY_THREADS) as pool:
        futures = [pool.submit(_copy_in, svc, room_id, scan_id, pid) for pid in photo_ids]
        errors = [f.exception() for f in futures]
    failed = next((e for e in errors if e is not None), None)
    if failed is not None:
        _drop_files(svc, room_id, photo_ids)
        raise failed


def _drop_files(svc: Services, room_id: str, file_ids: Sequence[str]) -> None:
    """Best effort: a file left behind is only a stray (DELETE .../photos lists and removes those too)."""
    try:
        svc.photos.delete(_file_keys(room_id, file_ids))
    except Exception as exc:
        logger.warning("room photo clean-up failed", extra={"errorType": type(exc).__name__, "roomId": room_id})


def _drop_sources(svc: Services, room_id: str, recs: Sequence[dict[str, Any]]) -> None:
    """Best effort: the scan uploads that kept photos were copied from, once those photos leave the room (deleted,
    replaced, or their room deleted), so a deleted photo does not wait up to 30 days under scans/."""
    keys = [
        photos.key(r["scan"], "photo", r["file"])
        for r in recs
        if isinstance(r.get("scan"), str) and photos.ID_PATTERN.match(r["scan"]) and FILE_ID.match(str(r["file"]))
    ]
    if not keys:
        return
    try:
        svc.photos.delete(keys)
    except Exception as exc:
        logger.warning("scan photo clean-up failed", extra={"errorType": type(exc).__name__, "roomId": room_id})


def _record(svc: Services, item: KeepItem, dims: tuple[int, int, int], scan_id: str) -> dict[str, Any]:
    return {
        "id": photos.new_id("k"),
        "file": item.photo_id,
        "scan": scan_id,
        "widthPx": dims[0],
        "heightPx": dims[1],
        "bytes": dims[2],
        "takenAt": iso(svc.clock.now()),
        "replacedAt": None,
        "source": item.source,
        "shot": item.shot,
        "ask": item.ask,
    }


def _write(
    svc: Services,
    room_id: str,
    change: Callable[[list[dict[str, Any]]], list[dict[str, Any]]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Read the set, apply `change`, write it on `rev`; retried on a conflict. (old set, new set)."""
    for _ in range(RETRIES):
        item = _ensure_kept(svc, room_id)
        old = _live(item)
        new = change(old)
        if item is None:
            svc.imports.room_index_update(room_id, ids=True)  # before the item, so the index never misses one
        if svc.imports.put_room_photos(room_id, new, None if item is None else item["rev"]):
            return old, new
    raise ApiError(409, "room_busy", "Someone else is changing these photos. Try again.")


def _ensure_kept(svc: Services, room_id: str) -> dict[str, Any] | None:
    """The room's item, its photos brought back first when the room had been taken out of the layout."""
    item = svc.imports.get_room(room_id)
    if item is not None and item["state"] == "gone":
        _restore(svc, room_id, item)
        item = svc.imports.get_room(room_id)
    return item


def keep(svc: Services, room_id: str, scan_id: str, items: Sequence[KeepItem], *, whole: bool) -> dict[str, Any]:
    """Keep uploaded scan photos as this room's photos. `whole`: they become the whole set (a finished tour), in
    this order; else they are added at the end (a photo already kept here is skipped)."""
    _ensure_kept(svc, room_id)
    # All pass before any copy; checked 8 at a time (60 photos one by one is too slow for the API's time limit).
    with ThreadPoolExecutor(max_workers=COPY_THREADS) as pool:
        checked = list(pool.map(lambda it: _check_source(svc, scan_id, it.photo_id), items))
    dims = {it.photo_id: d for it, d in zip(items, checked, strict=True)}
    current = {rec["file"] for rec in _live(svc.imports.get_room(room_id))}
    to_copy = [it.photo_id for it in items if whole or it.photo_id not in current]
    if not whole and len(current) + len(to_copy) > limits.PHOTOS_PER_ROOM:
        raise photo_limit()
    _copy_all(svc, room_id, scan_id, to_copy)

    def change(old: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if whole:
            return [_record(svc, it, dims[it.photo_id], scan_id) for it in items]
        files = {rec["file"] for rec in old}
        added = [_record(svc, it, dims[it.photo_id], scan_id) for it in items if it.photo_id not in files]
        if len(old) + len(added) > limits.PHOTOS_PER_ROOM:
            raise photo_limit()
        return [*old, *added]

    try:
        old, new = _write(svc, room_id, change)
    except ApiError:
        _drop_files(svc, room_id, [f for f in to_copy if f not in current])
        raise
    kept_files = {rec["file"] for rec in new}
    _drop_files(svc, room_id, [rec["file"] for rec in old if rec["file"] not in kept_files])
    _drop_sources(svc, room_id, [rec for rec in old if rec["file"] not in kept_files])
    logger.info("room photos kept", extra={"roomId": room_id, "photos": len(new), "copied": len(to_copy)})
    return view(svc, room_id)


def replace(
    svc: Services, room_id: str, slot_id: str, scan_id: str, photo_id: str, changes: SlotChanges
) -> dict[str, Any]:
    """Put a new photo in one slot: same id, place, takenAt and source; shot and ask too, unless in `changes`."""
    old_set = _live(_ensure_kept(svc, room_id))
    slot = next((r for r in old_set if r["id"] == slot_id), None)
    if slot is None:
        raise not_there()
    if slot["file"] == photo_id:
        return view(svc, room_id)
    if any(r["file"] == photo_id for r in old_set):
        raise ApiError(400, "invalid_request", "That picture is already one of this room's photos.")
    w, h, size = _check_source(svc, scan_id, photo_id)
    _copy_all(svc, room_id, scan_id, [photo_id])
    replaced: dict[str, Any] = {}

    def change(old: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out = []
        for rec in old:
            if rec["id"] == slot_id:
                replaced["file"] = rec["file"]
                replaced["rec"] = rec
                rec = {
                    **rec,
                    "file": photo_id,
                    "scan": scan_id,
                    "widthPx": w,
                    "heightPx": h,
                    "bytes": size,
                    "replacedAt": iso(svc.clock.now()),
                    **changes,
                }
            out.append(rec)
        if "file" not in replaced:
            raise not_there()
        return out

    try:
        _write(svc, room_id, change)
    except ApiError:
        _drop_files(svc, room_id, [photo_id])
        raise
    _drop_files(svc, room_id, [replaced["file"]])
    _drop_sources(svc, room_id, [replaced["rec"]])
    return view(svc, room_id)


def delete_one(svc: Services, room_id: str, slot_id: str) -> dict[str, Any]:
    gone: dict[str, Any] = {}

    def change(old: list[dict[str, Any]]) -> list[dict[str, Any]]:
        keep_ = [r for r in old if r["id"] != slot_id]
        if len(keep_) == len(old):
            raise not_there()
        gone["rec"] = next(r for r in old if r["id"] == slot_id)
        gone["file"] = gone["rec"]["file"]
        return keep_

    if _ensure_kept(svc, room_id) is None:
        raise not_there()
    _write(svc, room_id, change)
    _drop_files(svc, room_id, [gone["file"]])
    _drop_sources(svc, room_id, [gone["rec"]])
    return view(svc, room_id)


def delete_all(svc: Services, room_id: str) -> int:
    """Every file of the room (listed, so strays go too), its record and its index entry. The layout stays."""
    item = svc.imports.get_room(room_id)
    keys = svc.photos.list_keys(f"rooms/{room_id}/") + svc.photos.list_keys(f"gone/{room_id}/")
    deleted = svc.photos.delete(keys)
    _drop_sources(svc, room_id, item["photos"] if item else [])
    svc.imports.delete_room(room_id)
    svc.imports.room_index_update(room_id, ids=False, gone=False)
    logger.info("room photos deleted", extra={"roomId": room_id, "objects": deleted})
    return sum(1 for k in keys if not k.endswith(".t.jpg"))


# ---- a room read -------------------------------------------------------------------------------------------------
def records_for_read(svc: Services, room_id: str, slot_ids: Sequence[str] | None) -> list[dict[str, Any]]:
    kept = _live(svc.imports.get_room(room_id))
    if slot_ids is None:
        chosen = kept
    else:
        by_id = {r["id"]: r for r in kept}
        if any(s not in by_id for s in slot_ids):
            raise not_there()
        chosen = [by_id[s] for s in slot_ids]
    if not chosen:
        raise ApiError(400, "no_photos", "This room has no photos yet. Take some first.")
    if len(chosen) > limits.PHOTOS_PER_ROOM_READ:
        raise ApiError(400, "invalid_request", f"At most {limits.PHOTOS_PER_ROOM_READ} photos in one read.")
    return chosen


def _cm(point: Any) -> str:
    return f"({round(float(point[0]) * 100)} cm, {round(float(point[1]) * 100)} cm)"


def note(rec: dict[str, Any]) -> str:
    """What is known about a kept photo for a room read: where it was taken, and why. Empty when nothing is."""
    if rec.get("source") == "missing" and rec.get("ask"):
        return f'This photo answers your request: "{rec["ask"]}"'
    shot = rec.get("shot") or None
    if not shot:
        return ""
    text = shot.get("text") or ""
    if shot.get("stand") is not None and shot.get("look") is not None:
        return f'Taken standing at {_cm(shot["stand"])}, looking towards {_cm(shot["look"])}: "{text}"'
    return f'"{text}"' if text else ""


def caption(words: str, index: int, count: int) -> str:
    """The words put before photo `index` (0-based) of the `count` a room read sends."""
    head = f"Photo {index + 1} of {count}."
    return f"{head} {words}" if words else head


def _finite(value: Any) -> float | None:
    return float(value) if isinstance(value, int | float) and math.isfinite(value) else None


def finish_read(svc: Services, job: dict[str, Any], job_input: dict[str, Any], *, refund: bool = False) -> None:
    """After a room read through `POST /api/import/rooms/{id}/read` ended (done or failed): `lastRead`, the usage,
    and the room's `job` marker. A failed read never hides the asks of the last finished one. `refund`: the read's
    daily AI read was given back, so this room's count for the day goes back too."""
    room_id = job_input.get("roomId")
    if job_input.get("source") != "room" or not isinstance(room_id, str):
        return
    try:
        if refund and isinstance(job_input.get("day"), str):
            svc.imports.give_back_room_read(room_id, job_input["day"])
        check = (job.get("result") or {}).get("check") or {}
        last: dict[str, Any] | None = {
            "jobId": job["id"],
            "at": job["updatedAt"],
            "status": "done" if job["status"] == "done" else "failed",
            "confidence": _finite(check.get("confidence")),
            "missing": list(check.get("missing") or []),
            "photosRead": int(job_input.get("photosRead") or len(job_input.get("keys") or [])),
        }
        if job["status"] != "done":
            item = svc.imports.get_room(room_id)
            if item and (item.get("lastRead") or {}).get("status") == "done":
                last = None  # keep the last finished read and its "take these photos"
        svc.imports.finish_room_read(room_id, job["id"], last, job.get("usage") or {})
    except Exception as exc:  # never fail the job because of the summary
        logger.warning("room read summary failed", extra={"errorType": type(exc).__name__, "roomId": room_id})


# ---- a room left the layout ------------------------------------------------------------------------------------
def _move_files(svc: Services, room_id: str, file_ids: Sequence[str], to: photos.Place) -> set[str]:
    """Move each photo and thumbnail between rooms/ and gone/. The file ids now found at `to`."""
    src: photos.Place = "gone" if to == "rooms" else "rooms"
    there: set[str] = set()
    for f in file_ids:
        moved = svc.photos.move(photos.room_key(room_id, f, src), photos.room_key(room_id, f, to))
        svc.photos.move(photos.thumb_key(room_id, f, src), photos.thumb_key(room_id, f, to))
        if moved or svc.photos.size(photos.room_key(room_id, f, to)) is not None:
            there.add(f)
    return there


def _restore(svc: Services, room_id: str, item: dict[str, Any]) -> None:
    """The room is back (Undo, or a keep for it): files back to rooms/, records whose file is lost dropped."""
    there = _move_files(svc, room_id, [r["file"] for r in item["photos"]], "rooms")
    kept = [r for r in item["photos"] if r["file"] in there]
    if svc.imports.put_room_photos(room_id, kept, item["rev"]):
        svc.imports.room_index_update(room_id, gone=False)
        logger.info("room photos restored", extra={"roomId": room_id, "photos": len(kept)})


def _send_away(svc: Services, room_id: str, item: dict[str, Any]) -> None:
    if item["state"] == "kept":
        svc.imports.room_index_update(room_id, gone=True)
        if not svc.imports.set_room_gone(room_id, item["rev"]):
            return  # changed meanwhile: the next save looks again
    _move_files(svc, room_id, [r["file"] for r in item["photos"]], "gone")
    _drop_sources(svc, room_id, item["photos"])  # Undo brings the room back from gone/, never from a scan
    svc.imports.set_room_moved(room_id)
    logger.info("room photos gone", extra={"roomId": room_id, "photos": len(item["photos"])})


def reconcile(svc: Services, room_ids: set[str]) -> None:
    """After `PUT /api/layout`: photos of rooms no longer in the layout go to gone/ (deleted a day later); a room
    that is back gets them back. Best effort; the caller never fails the save because of it."""
    ids, gone = svc.imports.room_index()
    for room_id in sorted(ids | gone):
        try:
            present = room_id in room_ids
            if present and room_id not in gone:
                continue
            item = svc.imports.get_room(room_id)
            if item is None:
                svc.imports.room_index_update(room_id, ids=False, gone=False)
            elif present and item["state"] == "gone":
                _restore(svc, room_id, item)
            elif present:
                svc.imports.room_index_update(room_id, gone=False)
            elif item["state"] == "kept" or not item["moved"]:
                _send_away(svc, room_id, item)
        except Exception as exc:
            logger.warning("room photos reconcile failed", extra={"errorType": type(exc).__name__, "roomId": room_id})
