"""The place pack (docs/PLACE.md): one private file per home that says what the real building and the street around it
look like, with its pictures. The browser gets it at run time, so none of it is ever in the public code.

Adding one: the browser asks for upload links, sends the JSON and each picture straight to S3 (to `gone/.place/`,
where anything unfinished goes within a day), then asks to keep it. Keeping checks every file, copies it to a new
folder under `place/`, writes the record on `rev`, and only then deletes the pack that was there. A change by another
device in between makes that write fail (`409 place_busy`), so a kept record never points at files that are gone.

`house` and `street` are opaque here: size, depth, texts and numbers are checked, what they mean is up to the web app.
They describe where somebody lives: only ids, counts and sizes are logged, and never a name.
"""

from __future__ import annotations

import json
from collections.abc import Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from typing import TYPE_CHECKING, Any

from botocore.exceptions import ClientError

from home_api.clock import iso
from home_api.errors import ApiError
from home_api.importer import limits, photos
from home_api.importer.jpeg import has_metadata, jpeg_size
from home_api.importer.webp import webp_size
from home_api.log import logger

if TYPE_CHECKING:
    from home_api.models import PlaceResponse, PlaceUploadOut
    from home_api.services import Services

RETRIES = 3
COPY_THREADS = 8
FORBIDDEN_FIELDS = {"__proto__", "constructor", "prototype"}  # they mean something else to JavaScript

BUSY = "Your place is being changed on another device. Try again."
NOT_SENT = "A file did not arrive. Add your place file again."


# ---- the JSON ------------------------------------------------------------------------------------------------
def _bad(why: str) -> ApiError:
    return ApiError(400, "place_data", f"Lumen can't use this place file. {why}")


def _not_a_number(word: str) -> float:
    raise ValueError(word)  # NaN and Infinity: Python reads them, JSON does not have them


def _check_values(doc: dict[str, Any]) -> None:
    """Every value inside `doc`: how many, how deep, how long and how big. A loop, so depth can't overflow it."""
    count = 0
    todo: list[tuple[Any, int]] = [(doc, 1)]
    while todo:
        box, depth = todo.pop()
        count += len(box)
        if count > limits.PLACE_VALUES:
            raise _bad("It has too many values.")
        if depth > limits.PLACE_DEPTH:
            raise _bad("It is nested too deep.")
        if isinstance(box, dict):
            if any(len(k) > limits.PLACE_FIELD or k in FORBIDDEN_FIELDS for k in box):
                raise _bad("A field name in it is not allowed.")
            box = box.values()
        for value in box:
            if isinstance(value, (dict, list)):
                todo.append((value, depth + 1))
            elif isinstance(value, str):
                if len(value) > limits.PLACE_TEXT:
                    raise _bad("A text in it is too long.")
            elif value is not None and not abs(value) <= limits.PLACE_NUMBER:
                raise _bad("A number in it is too big.")


def check_data(raw: bytes, names: Sequence[str]) -> bytes:
    """The place pack's JSON as it is kept: checked, and only the fields of CONTRACT.md v1.22."""
    try:
        doc = json.loads(raw.decode("utf-8"), parse_constant=_not_a_number)
    except (ValueError, RecursionError) as exc:
        raise _bad("It is not proper JSON.") from exc
    if not isinstance(doc, dict) or doc.get("v") is True or doc.get("v") != 1:
        raise _bad("It is made for another version of Lumen.")
    _check_values(doc)
    parts = {k: doc[k] for k in ("house", "street") if doc.get(k) is not None}
    if not parts or not all(isinstance(p, dict) for p in parts.values()):
        raise _bad("It has no house and no street in it.")
    files = doc.get("files")
    if not isinstance(files, list) or {str(f) for f in files} != set(names) or len(files) != len(names):
        raise _bad("Its list of pictures does not match the pictures.")
    try:
        out = json.dumps({"v": 1, **parts, "files": files}, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    except UnicodeEncodeError as exc:  # half of a character
        raise _bad("A text in it is broken.") from exc
    if len(out) > limits.PLACE_DATA_BYTES:
        raise _bad("It is too big.")
    return out


# ---- the pictures --------------------------------------------------------------------------------------------
def picture_size(head: bytes, ending: str) -> tuple[int, int] | None:
    """(width, height) from the first 64 KB of a picture Lumen may keep, else None: the kind its name says, not too
    many pixels, and nothing about the camera, the time or the spot it was taken at."""
    if ending != "webp" and has_metadata(head, colour_ok=True):
        return None
    dims = webp_size(head) if ending == "webp" else jpeg_size(head)
    if dims is None or max(dims) > limits.PLACE_PICTURE_SIDE or dims[0] * dims[1] > limits.PLACE_PICTURE_PIXELS:
        return None
    return dims


def _check_picture(svc: Services, upload_id: str, picture: dict[str, Any]) -> dict[str, Any]:
    head = svc.photos.head_bytes(photos.place_upload_key(upload_id, picture["file"]))
    if head is None:
        raise _not_sent()
    dims = picture_size(head, picture["file"].rsplit(".", 1)[1])
    if dims is None:
        raise ApiError(400, "place_picture", f"Lumen can't use the picture {picture['name']}.")
    return {**picture, "widthPx": dims[0], "heightPx": dims[1]}


# ---- what was sent -------------------------------------------------------------------------------------------
def _not_sent() -> ApiError:
    return ApiError(409, "place_not_sent", NOT_SENT)


def _all_there(svc: Services, upload_id: str, draft: dict[str, Any]) -> bool:
    """Whether every file of an upload arrived, each in the size that was promised."""
    there = svc.photos.list_sizes(photos.place_upload_key(upload_id, ""))
    files = (draft["data"], *draft["pictures"])
    return all(there.get(photos.place_upload_key(upload_id, f["file"])) == f["bytes"] for f in files)


@contextmanager
def _while_sent(svc: Services, upload_id: str, draft: dict[str, Any]) -> Iterator[None]:
    """A file that goes while it is used (Remove on another device) is `place_not_sent` too. S3 says 403 for it, so
    the list decides: with every file still there, the refusal is a real one and stays an error."""
    try:
        yield
    except ClientError as exc:
        if _all_there(svc, upload_id, draft):
            raise
        raise _not_sent() from exc


# ---- what the routes do -------------------------------------------------------------------------------------
def _out(svc: Services, doc: dict[str, Any] | None) -> PlaceResponse:
    def link(file: str) -> str:
        assert doc is not None
        return svc.photos.view_url(photos.place_key(doc["id"], file), no_store=True)

    expires = iso(svc.clock.now() + limits.VIEW_URL_SECONDS)
    if doc is None:
        return {"place": None, "expiresAt": expires}
    return {
        "place": {
            "id": doc["id"],
            "savedAt": doc["savedAt"],
            "bytes": doc["data"]["bytes"] + sum(p["bytes"] for p in doc["pictures"]),
            "dataUrl": link(doc["data"]["file"]),
            "dataBytes": doc["data"]["bytes"],
            "files": [
                {
                    "name": p["name"],
                    "url": link(p["file"]),
                    "bytes": p["bytes"],
                    "widthPx": p["widthPx"],
                    "heightPx": p["heightPx"],
                }
                for p in doc["pictures"]
            ],
        },
        "expiresAt": expires,
    }


def _ending(name: str) -> str:
    return "webp" if name.lower().endswith(".webp") else "jpg"


def view(svc: Services) -> PlaceResponse:
    return _out(svc, svc.imports.get_place()[0])


def start_upload(svc: Services, data_bytes: int, pictures: Sequence[tuple[str, int]]) -> PlaceUploadOut:
    """Links to send one pack's files to, each for one name, one kind and one exact size."""
    if len({name.casefold() for name, _ in pictures}) != len(pictures):
        raise ApiError(400, "invalid_request", "Two pictures have the same name.")
    if data_bytes + sum(size for _, size in pictures) > limits.PLACE_BYTES:
        raise ApiError(400, "place_too_big", "Your place file is too big. It can be 40 MB at most.")
    if not svc.imports.take_place_upload(limits.PLACE_UPLOADS_PER_DAY):
        raise ApiError(429, "place_daily_limit", "You have added many place files today. Try again tomorrow.")
    upload_id = photos.new_id("u")
    draft: dict[str, Any] = {
        "data": {"file": f"{photos.new_id('f')}.json", "bytes": data_bytes},
        "pictures": [
            {"name": name, "file": f"{photos.new_id('f')}.{_ending(name)}", "bytes": size} for name, size in pictures
        ],
    }
    svc.imports.put_place_upload(upload_id, draft)
    logger.info("place upload started", extra={"uploadId": upload_id, "pictures": len(pictures)})

    def link(file: dict[str, Any]) -> str:
        key = photos.place_upload_key(upload_id, file["file"])
        return svc.photos.upload_url(key, file["bytes"], limits.PLACE_UPLOAD_SECONDS)

    return {
        "id": upload_id,
        "dataUrl": link(draft["data"]),
        "files": [{"name": p["name"], "url": link(p)} for p in draft["pictures"]],
        "expiresAt": iso(svc.clock.now() + limits.PLACE_UPLOAD_SECONDS),
    }


def save(svc: Services, upload_id: str) -> PlaceResponse:
    """Check what was sent and make it the home's place pack, in place of the one there."""
    current, rev = svc.imports.get_place()  # first: any change from here on makes the write below fail
    if current is not None and current["from"] == upload_id:
        return _out(svc, current)  # asked again because the first answer got lost
    draft = svc.imports.get_place_upload(upload_id)
    if draft is None:
        raise ApiError(404, "no_place_upload", NOT_SENT)
    if not _all_there(svc, upload_id, draft):
        raise _not_sent()
    before = svc.photos.list_keys(photos.PLACE_PREFIX)  # the pack to replace, and any copy that was never finished

    with _while_sent(svc, upload_id, draft):
        raw = svc.photos.read(photos.place_upload_key(upload_id, draft["data"]["file"]), limits.PLACE_DATA_BYTES)
        if raw is None:
            raise _not_sent()
        data = check_data(raw, [p["name"] for p in draft["pictures"]])
        with ThreadPoolExecutor(max_workers=COPY_THREADS) as pool:
            pictures = list(pool.map(lambda p: _check_picture(svc, upload_id, p), draft["pictures"]))

    pack_id = photos.new_id("l")
    doc: dict[str, Any] = {
        "id": pack_id,
        "from": upload_id,
        "savedAt": iso(svc.clock.now()),
        "data": {"file": draft["data"]["file"], "bytes": len(data)},
        "pictures": pictures,
    }

    def copy(file: str) -> None:
        svc.photos.copy(photos.place_upload_key(upload_id, file), photos.place_key(pack_id, file))

    try:
        svc.photos.put(photos.place_key(pack_id, draft["data"]["file"]), data)
        with _while_sent(svc, upload_id, draft), ThreadPoolExecutor(max_workers=COPY_THREADS) as pool:
            list(pool.map(copy, [p["file"] for p in pictures]))
        if not svc.imports.put_place(doc, rev):
            raise ApiError(409, "place_busy", BUSY)
    except Exception:
        _drop(svc, [photos.place_key(pack_id, f["file"]) for f in (doc["data"], *pictures)])
        raise
    if svc.accounts.blocked(str(svc.home)):
        # Turned off or deleted while this ran, and people.purge may have been here already: leave nothing behind.
        _drop(svc, svc.photos.list_keys(photos.PLACE_PREFIX) + svc.photos.list_keys(photos.PLACE_UPLOAD_PREFIX))
        svc.imports.forget_place()
        raise ApiError(401, "account_off", "This account is turned off.")
    _drop(svc, before + [photos.place_upload_key(upload_id, f["file"]) for f in (doc["data"], *pictures)])
    svc.imports.delete_place_upload(upload_id)
    logger.info("place kept", extra={"packId": pack_id, "pictures": len(pictures), "replaced": current is not None})
    return _out(svc, doc)


def _drop(svc: Services, keys: list[str]) -> None:
    """Best effort: what is left behind goes when the next pack is kept, on Remove, or with the person."""
    try:
        svc.photos.delete(keys)
    except Exception as exc:
        logger.warning("place clean-up failed", extra={"errorType": type(exc).__name__, "files": len(keys)})


def remove(svc: Services) -> int:
    """Every file of the home's place packs, kept or half sent. The record goes first (as `doc` null, so its `rev`
    stops a save that is running); when a file can't be deleted the caller is told, and asking again gets the rest."""
    for _ in range(RETRIES):
        _, rev = svc.imports.get_place()
        keys = svc.photos.list_keys(photos.PLACE_PREFIX) + svc.photos.list_keys(photos.PLACE_UPLOAD_PREFIX)
        if svc.imports.put_place(None, rev):
            deleted = svc.photos.delete(keys)
            logger.info("place removed", extra={"objects": deleted})
            if deleted < len(keys):
                raise ApiError(500, "place_not_removed", "Some of it could not be removed. Try again.")
            return deleted
    raise ApiError(409, "place_busy", BUSY)
