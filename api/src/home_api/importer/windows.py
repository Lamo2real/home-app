"""Views out of the windows (docs/WINDOW-VIEWS.md "Storage"): up to six photos per window, one for each time
('day', 'night') and angle ('left', 'front', 'right'), kept in the private import bucket under
`windows/<windowId>/`. The 3D view draws them outside the glass while you walk inside a room.

A new photo is always uploaded to a scan first, like a room photo. Keeping it checks the JPEG (the same rule as
room photos), copies it to the window with a 384 px thumbnail, writes the record on `rev` (retried a few times,
then `409 window_busy`), and only then deletes the file it replaced and the scan upload. A window taken out of the
layout has its files moved to `gone/.windows/` (deleted a day later by the bucket's rule) and comes back with them
when a later save has the window again (Undo). Photos are the owner's private data: only ids and counts are logged.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.importer import images, limits, photos
from home_api.importer.rooms import ROOM_ID, check_source
from home_api.log import logger
from home_api.models import AllWindowViewsOut, WindowViewAngle, WindowViewOut, WindowViewsOut, WindowViewTime

if TYPE_CHECKING:
    from home_api.services import Services

TIMES: tuple[WindowViewTime, ...] = ("day", "night")
ANGLES: tuple[WindowViewAngle, ...] = ("left", "front", "right")
RETRIES = 3

BUSY = "Someone else is changing these photos. Try again."
NOT_THERE = "That photo is not there any more."


def check_window_id(window_id: str) -> None:
    if not ROOM_ID.match(window_id):
        raise ApiError(400, "invalid_request", "That window id cannot keep photos.")


def _order(rec: dict[str, Any]) -> int:
    return TIMES.index(rec["time"]) * len(ANGLES) + ANGLES.index(rec["angle"])


def _out(svc: Services, window_id: str, views: list[dict[str, Any]]) -> WindowViewsOut:
    def one(rec: dict[str, Any]) -> WindowViewOut:
        return {
            "time": rec["time"],
            "angle": rec["angle"],
            "url": svc.photos.view_url(photos.window_key(window_id, rec["file"])),
            "thumbUrl": svc.photos.view_url(photos.window_key(window_id, rec["file"], thumb=True)),
            "widthPx": rec["widthPx"],
            "heightPx": rec["heightPx"],
            "bytes": rec["bytes"],
            "takenAt": rec["takenAt"],
        }

    return {"windowId": window_id, "views": [one(r) for r in sorted(views, key=_order)]}


def _live(item: dict[str, Any] | None) -> list[dict[str, Any]]:
    return list(item["views"]) if item and item["state"] == "kept" else []


def view(svc: Services, window_id: str) -> WindowViewsOut:
    return _out(svc, window_id, _live(svc.imports.get_window(window_id)))


def every_window(svc: Services) -> AllWindowViewsOut:
    """`GET /api/import/windows`: every window with at least one kept view, with 15-minute links."""
    return {
        "windows": [_out(svc, w["id"], w["views"]) for w in svc.imports.windows() if _live(w)],
        "expiresAt": iso(svc.clock.now() + limits.VIEW_URL_SECONDS),
    }


def _file_keys(window_id: str, files: list[str], gone: bool = False) -> list[str]:
    return [photos.window_key(window_id, f, gone, thumb) for f in files for thumb in (False, True)]


def _drop(svc: Services, keys: list[str], window_id: str) -> None:
    """Best effort: a file left behind is only a stray (`DELETE .../views` lists and removes those too)."""
    try:
        svc.photos.delete(keys)
    except Exception as exc:
        logger.warning("window view clean-up failed", extra={"errorType": type(exc).__name__, "windowId": window_id})


def _move(svc: Services, window_id: str, files: list[str], *, to_gone: bool) -> set[str]:
    """Move each photo and thumbnail between windows/ and gone/.windows/. The files now found where they went."""
    there: set[str] = set()
    for f in files:
        dest = photos.window_key(window_id, f, to_gone)
        moved = svc.photos.move(photos.window_key(window_id, f, not to_gone), dest)
        svc.photos.move(
            photos.window_key(window_id, f, not to_gone, True), photos.window_key(window_id, f, to_gone, True)
        )
        if moved or svc.photos.size(dest) is not None:
            there.add(f)
    return there


def _restore(svc: Services, window_id: str, item: dict[str, Any]) -> None:
    """The window is back (Undo, or a new view for it): files back from gone/, views whose file is lost dropped."""
    there = _move(svc, window_id, [v["file"] for v in item["views"]], to_gone=False)
    if svc.imports.put_window_views(window_id, [v for v in item["views"] if v["file"] in there], item["rev"]):
        logger.info("window views restored", extra={"windowId": window_id, "views": len(there)})


def keep(
    svc: Services, window_id: str, time: WindowViewTime, angle: WindowViewAngle, scan_id: str, photo_id: str
) -> WindowViewsOut:
    """Make an uploaded scan photo this window's view for `time` and `angle`, in place of the one there."""
    width, height, size = check_source(svc, scan_id, photo_id)
    source = photos.key(scan_id, "photo", photo_id)
    data = svc.photos.read(source)
    if data is None:
        raise ApiError(404, "no_photo", "A picture has not finished uploading. Try again.")
    try:
        thumb = images.thumbnail(data)
    except images.BadImage as exc:
        raise ApiError(400, "not_jpeg", "A picture could not be used. Take it again.") from exc
    record = {
        "time": time, "angle": angle, "file": photo_id,
        "widthPx": width, "heightPx": height, "bytes": size, "takenAt": iso(svc.clock.now()),
    }  # fmt: skip
    svc.photos.copy(source, photos.window_key(window_id, photo_id))
    svc.photos.put(photos.window_key(window_id, photo_id, thumb=True), thumb)
    for _ in range(RETRIES):
        item = svc.imports.get_window(window_id)
        if item is not None and item["state"] == "gone":
            _restore(svc, window_id, item)
            item = svc.imports.get_window(window_id)
        old = _live(item)
        replaced = [v["file"] for v in old if (v["time"], v["angle"]) == (time, angle) and v["file"] != photo_id]
        views = [v for v in old if (v["time"], v["angle"]) != (time, angle)] + [record]
        if svc.imports.put_window_views(window_id, views, None if item is None else item["rev"]):
            _drop(svc, [*_file_keys(window_id, replaced), source], window_id)
            logger.info("window view kept", extra={"windowId": window_id, "views": len(views)})
            return _out(svc, window_id, views)
    _drop(svc, _file_keys(window_id, [photo_id]), window_id)
    raise ApiError(409, "window_busy", BUSY)


def delete_one(svc: Services, window_id: str, time: WindowViewTime, angle: WindowViewAngle) -> WindowViewsOut:
    for _ in range(RETRIES):
        item = svc.imports.get_window(window_id)
        old = _live(item)
        gone = [v["file"] for v in old if (v["time"], v["angle"]) == (time, angle)]
        if item is None or not gone:
            raise ApiError(404, "no_photo", NOT_THERE)
        views = [v for v in old if (v["time"], v["angle"]) != (time, angle)]
        if svc.imports.put_window_views(window_id, views, item["rev"]):
            _drop(svc, _file_keys(window_id, gone), window_id)
            return _out(svc, window_id, views)
    raise ApiError(409, "window_busy", BUSY)


def delete_all(svc: Services, window_id: str) -> int:
    """Every file of the window (listed, so strays go too) and its record. The window stays in the layout."""
    keys = svc.photos.list_keys(f"windows/{window_id}/") + svc.photos.list_keys(f"gone/.windows/{window_id}/")
    svc.photos.delete(keys)
    svc.imports.delete_window(window_id)
    logger.info("window views deleted", extra={"windowId": window_id, "objects": len(keys)})
    return sum(1 for k in keys if not k.endswith(".t.jpg"))


def reconcile(svc: Services, window_ids: set[str]) -> None:
    """After `PUT /api/layout`: views of windows no longer in the layout go to gone/ (deleted a day later); a window
    that is back gets them back. Best effort, window by window; the caller never fails the save because of it."""
    for item in svc.imports.windows():
        window_id = item["id"]
        try:
            present = window_id in window_ids
            if present and item["state"] == "gone":
                _restore(svc, window_id, item)
            elif not present and item["state"] == "kept":
                # Files first: a failure leaves the views kept, and the next save moves the rest.
                _move(svc, window_id, [v["file"] for v in item["views"]], to_gone=True)
                if svc.imports.set_window_gone(window_id, item["rev"]):
                    logger.info("window views gone", extra={"windowId": window_id, "views": len(item["views"])})
        except Exception as exc:
            logger.warning(
                "window views reconcile failed", extra={"errorType": type(exc).__name__, "windowId": window_id}
            )
