"""Every room keeps its photos (docs/ROOM-PHOTOS.md): keep, replace, add, delete, read the room again from the
kept photos, the per-room cost guards, and what happens to the photos of a room taken out of the layout. AWS is moto,
Bedrock is the stub from test_import, and every picture is generated (tests/test_images.py)."""

from __future__ import annotations

import base64
import json
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest

from home_api.importer import limits, photos, rooms
from home_api.importer.jpeg import jpeg_size
from home_api.services import Services
from tests.conftest import IMPORT_BUCKET, USER, call, event
from tests.test_images import photo
from tests.test_import import Stub, make_jpeg, new_scan, room_data, run, tool_answer, upload

ROOM_ID = "r1"
BASE = f"/api/import/rooms/{ROOM_ID}"
POLY_CM = [[0, 0], [420, 0], [420, 350], [0, 350]]
READ = {
    "room": {"id": ROOM_ID, "name": "Bedroom", "archetype": "bedroom", "polygon": POLY_CM},
    "ceilingCm": 250,
    "openings": [{"wall": 0, "kind": "door", "centerCm": 100, "widthCm": 90}],
    "scanId": None,
    "slotIds": None,
}
SHOT = {"kind": "corner", "stand": [0.5, 0.5], "look": [4.2, 3.5], "text": "Stand in the corner. Point at the far one."}


def pic(seed: int = 0, w: int = 640, h: int = 480) -> bytes:
    return photo(w, h, seed=seed)


def keep_body(scan_id: str, ids: list[str], **extra: Any) -> dict[str, Any]:
    return {"scanId": scan_id, "photos": [{"photoId": p, "shot": SHOT, "source": "tour", **extra} for p in ids]}


def uploads(svc: Services, scan_id: str, count: int, start: int = 0) -> list[str]:
    return [upload(svc, scan_id, "photo", pic(start + i)) for i in range(count)]


def kept(svc: Services, count: int = 3) -> tuple[str, list[str], dict[str, Any]]:
    """A scan, `count` uploaded photos, all kept for the room with PUT."""
    scan_id = new_scan()
    ids = uploads(svc, scan_id, count)
    status, body, _ = call(event("PUT", f"{BASE}/photos", claims=USER, body=keep_body(scan_id, ids)))
    assert status == 200, body
    return scan_id, ids, body


def objects(svc: Services, prefix: str) -> list[str]:
    return sorted(svc.photos.list_keys(prefix))


def get(path: str = f"{BASE}/photos") -> dict[str, Any]:
    status, body, _ = call(event("GET", path, claims=USER))
    assert status == 200, body
    return dict(body)


def check_answer(**extra: Any) -> dict[str, Any]:
    """A room answer with the v1.8 check: wall 1 (top) is 12 cm longer than the plan says, a missing photo."""
    return {
        **room_data(),
        "confidence": 0.7,
        "missing": [
            {"text": "Stand by the door and take a photo of the top of the wardrobe on wall 3.", "kind": "object",
             "wall_number": 3, "corner_number": None},
        ],
        "walls": [
            {"wall_number": 1, "status": "different", "seen_length_cm": 432, "confidence": 0.9, "reason": "tiles"},
            {"wall_number": 2, "status": "matches", "seen_length_cm": None, "confidence": 0.8, "reason": ""},
        ],
        "corners": [],
        "features": [],
        **extra,
    }  # fmt: skip


def start_read(body: dict[str, Any] | None = None) -> tuple[int, Any]:
    status, out, _ = call(event("POST", f"{BASE}/read", claims=USER, body=body or READ))
    return status, out


# ---- routes, ids ---------------------------------------------------------------------------------------------
def test_every_route_needs_sign_in_and_a_good_room_id(svc: Services) -> None:
    slot = f"{BASE}/photos/k_0123456789abcdef"
    routes = [("GET", f"{BASE}/photos"), ("PUT", f"{BASE}/photos"), ("POST", f"{BASE}/photos"),
              ("DELETE", f"{BASE}/photos"), ("PUT", slot), ("DELETE", slot), ("POST", f"{BASE}/read")]  # fmt: skip
    for method, path in routes:
        status, body, _ = call(event(method, path, body={}))
        assert (status, body["error"]["code"]) == (401, "unauthorized"), path
    for method, path in routes:
        bad = path.replace(f"/rooms/{ROOM_ID}/", "/rooms/r%2E1/")
        status, body, _ = call(event(method, bad, claims=USER, body={}))
        assert (status, body["error"]) == (
            400,
            {"code": "invalid_request", "message": "That room id cannot keep photos."},
        ), bad


def test_a_room_with_no_photos(svc: Services) -> None:
    body = get()
    assert body["photos"] == [] and body["lastRead"] is None and body["reading"] is None
    assert body["readsToday"] == 0
    assert body["limits"] == {"photosPerRoom": 150, "photosPerRead": 150, "readsPerRoomPerDay": 6}
    status, out = start_read()
    assert (status, out["error"]) == (
        400,
        {"code": "no_photos", "message": "This room has no photos yet. Take some first."},
    )
    status, out, _ = call(event("DELETE", f"{BASE}/photos/k_0123456789abcdef", claims=USER))
    assert (status, out["error"]["code"]) == (404, "no_photo")


# ---- keeping ---------------------------------------------------------------------------------------------------
def test_put_keeps_copies_thumbnails_and_order(svc: Services, clock: Any) -> None:
    scan_id, ids, body = kept(svc, 3)
    assert [p["source"] for p in body["photos"]] == ["tour"] * 3
    files = [f"rooms/{ROOM_ID}/{p}.jpg" for p in ids]
    thumbs = [f"rooms/{ROOM_ID}/{p}.t.jpg" for p in ids]
    assert objects(svc, f"rooms/{ROOM_ID}/") == sorted(files + thumbs)
    for p, rec in zip(ids, body["photos"], strict=True):
        assert rooms.SLOT_ID.match(rec["id"])
        assert (rec["widthPx"], rec["heightPx"]) == (640, 480)
        assert rec["shot"] == SHOT and rec["ask"] is None and rec["replacedAt"] is None
        assert rec["takenAt"] == "2026-12-10T12:00:00.000Z"
        assert urlparse(rec["url"]).path.endswith(f"/rooms/{ROOM_ID}/{p}.jpg")
        assert urlparse(rec["thumbUrl"]).path.endswith(f"/rooms/{ROOM_ID}/{p}.t.jpg")
        assert parse_qs(urlparse(rec["url"]).query)["X-Amz-Expires"] == ["900"]
    thumb = svc.photos.read(thumbs[0])
    assert thumb is not None and jpeg_size(thumb) == (384, 288)
    assert svc.photos.read(files[0]) == svc.photos.read(photos.key(scan_id, "photo", ids[0]))  # the bytes as uploaded
    assert body["expiresAt"] == "2026-12-10T12:15:00.000Z"
    # A new tour of the room: the new photos take the place of the old ones, whose files go.
    new = uploads(svc, scan_id, 2, start=10)
    status, again, _ = call(event("PUT", f"{BASE}/photos", claims=USER, body=keep_body(scan_id, new[::-1])))
    assert status == 200
    assert [urlparse(p["url"]).path.rsplit("/", 1)[1] for p in again["photos"]] == [f"{new[1]}.jpg", f"{new[0]}.jpg"]
    assert objects(svc, f"rooms/{ROOM_ID}/") == sorted(
        [f"rooms/{ROOM_ID}/{p}.jpg" for p in new] + [f"rooms/{ROOM_ID}/{p}.t.jpg" for p in new]
    )
    assert svc.imports.room_index() == ({ROOM_ID}, set())


def test_a_bad_source_refuses_the_whole_call_and_copies_nothing(svc: Services) -> None:
    scan_id = new_scan()
    good = uploads(svc, scan_id, 2)
    exif = upload(svc, scan_id, "photo", photo(640, 480, exif=True))
    huge = upload(svc, scan_id, "photo", photo(2100, 1000))
    fake = upload(svc, scan_id, "photo", b"\xff\xd8not really a jpeg at all")
    big = upload(svc, scan_id, "photo", b"x")
    svc.photos._s3.put_object(  # bigger than 5 MiB (stand-in for an upload that ignored the signed size)
        Bucket=IMPORT_BUCKET, Key=photos.key(scan_id, "photo", big), Body=b"\0" * (limits.MAX_UPLOAD_BYTES + 1)
    )
    cases = [
        (["p_00000000000000aa"], 404, "no_photo"),
        ([exif], 400, "not_jpeg"),
        ([huge], 400, "not_jpeg"),
        ([fake], 400, "not_jpeg"),
        ([big], 413, "too_large"),
    ]
    for bad, code, err in cases:
        for method in ("PUT", "POST"):
            status, out, _ = call(event(method, f"{BASE}/photos", claims=USER, body=keep_body(scan_id, good + bad)))
            assert (status, out["error"]["code"]) == (code, err), (bad, method)
    assert objects(svc, "rooms/") == []
    assert get()["photos"] == []


def test_a_picture_pillow_cannot_open_is_refused_and_its_copies_removed(svc: Services) -> None:
    scan_id = new_scan()
    good = uploads(svc, scan_id, 3)
    broken = upload(svc, scan_id, "photo", make_jpeg(800, 600))  # a JPEG header and nothing to decode
    status, out, _ = call(event("PUT", f"{BASE}/photos", claims=USER, body=keep_body(scan_id, [*good, broken])))
    assert (status, out["error"]["code"]) == (400, "not_jpeg")
    assert objects(svc, "rooms/") == []


def test_keep_body_is_checked(svc: Services) -> None:
    scan_id = new_scan()
    [p] = uploads(svc, scan_id, 1)
    bad_bodies = [
        {"scanId": scan_id, "photos": []},
        {"scanId": scan_id, "photos": [{"photoId": p, "shot": None, "source": "tour"}] * 2},
        {"scanId": scan_id, "photos": [{"photoId": "../x", "shot": None, "source": "tour"}]},
        {"scanId": scan_id, "photos": [{"photoId": p, "shot": None, "source": "missing"}]},  # no ask
        {"scanId": scan_id, "photos": [{"photoId": p, "shot": None, "source": "tour", "ask": "Take this."}]},
        {"scanId": scan_id, "photos": [{"photoId": p, "shot": None, "source": "missing", "ask": "x" * 161}]},
        {"scanId": scan_id, "photos": [{"photoId": p, "shot": {**SHOT, "text": ""}, "source": "tour"}]},
        {"scanId": scan_id, "photos": [{"photoId": p, "shot": {**SHOT, "stand": [500, 0]}, "source": "tour"}]},
        {"scanId": scan_id, "photos": [{"photoId": p, "shot": {**SHOT, "kind": "selfie"}, "source": "tour"}]},
        {"scanId": "s_nope", "photos": [{"photoId": p, "shot": None, "source": "tour"}]},
    ]
    for body in bad_bodies:
        status, out, _ = call(event("POST", f"{BASE}/photos", claims=USER, body=body))
        assert (status, out["error"]["code"]) == (400, "invalid_request"), body
    missing_scan = {"scanId": "s_0000000000000000", "photos": [{"photoId": p, "shot": None, "source": "tour"}]}
    status, out, _ = call(event("POST", f"{BASE}/photos", claims=USER, body=missing_scan))
    assert (status, out["error"]["code"]) == (404, "no_scan")


def test_add_skips_a_photo_already_kept_and_stops_at_150(svc: Services) -> None:
    scan_id, ids, _ = kept(svc, 2)
    more = uploads(svc, scan_id, 1, start=5)
    ask = "Take a photo of the top of the wardrobe."
    body = {"scanId": scan_id, "photos": [{"photoId": p, "shot": None, "source": "added"} for p in [ids[0], *more]]}
    body["photos"].append({"photoId": uploads(svc, scan_id, 1, start=6)[0], "shot": None, "source": "missing",
                           "ask": ask})  # fmt: skip
    status, out, _ = call(event("POST", f"{BASE}/photos", claims=USER, body=body))
    assert status == 200, out
    assert [p["source"] for p in out["photos"]] == ["tour", "tour", "added", "missing"]
    assert out["photos"][3]["ask"] == ask
    # Up to 150 in all: 146 more fit, 147 do not.
    many = uploads(svc, scan_id, limits.PHOTOS_PER_ROOM - 4 + 1, start=20)
    over = {"scanId": scan_id, "photos": [{"photoId": p, "shot": None, "source": "added"} for p in many]}
    status, out, _ = call(event("POST", f"{BASE}/photos", claims=USER, body=over))
    assert (status, out["error"]) == (
        429,
        {"code": "room_photo_limit", "message": "This room has 150 photos. Delete some first."},
    )
    assert len(get()["photos"]) == 4 and len(objects(svc, f"rooms/{ROOM_ID}/")) == 8  # nothing added
    over["photos"].pop()
    status, out, _ = call(event("POST", f"{BASE}/photos", claims=USER, body=over))
    assert status == 200 and len(out["photos"]) == limits.PHOTOS_PER_ROOM


# ---- replace and delete -----------------------------------------------------------------------------------------
def test_replace_keeps_the_slot_and_deletes_the_old_file(svc: Services, clock: Any) -> None:
    scan_id, ids, body = kept(svc, 3)
    slot = body["photos"][1]
    clock.advance(3 * 86400)  # Monday the wall was empty, Thursday a TV is on it
    [new] = uploads(svc, scan_id, 1, start=9)
    path = f"{BASE}/photos/{slot['id']}"
    status, out, _ = call(event("PUT", path, claims=USER, body={"scanId": scan_id, "photoId": new}))
    assert status == 200, out
    after = out["photos"][1]
    assert after["id"] == slot["id"] and after["takenAt"] == slot["takenAt"]
    assert after["shot"] == SHOT and after["source"] == "tour"
    assert after["replacedAt"] == "2026-12-13T12:00:00.000Z"
    assert [p["id"] for p in out["photos"]] == [p["id"] for p in body["photos"]]  # same order
    assert urlparse(after["url"]).path.endswith(f"/{new}.jpg")
    keys = objects(svc, f"rooms/{ROOM_ID}/")
    assert f"rooms/{ROOM_ID}/{ids[1]}.jpg" not in keys and f"rooms/{ROOM_ID}/{ids[1]}.t.jpg" not in keys
    assert f"rooms/{ROOM_ID}/{new}.t.jpg" in keys and len(keys) == 6
    # The shot and ask can be changed with the photo.
    [newer] = uploads(svc, scan_id, 1, start=10)
    body2 = {"scanId": scan_id, "photoId": newer, "shot": None, "ask": "Take the TV wall again."}
    out = call(event("PUT", path, claims=USER, body=body2))[1]
    assert (out["photos"][1]["shot"], out["photos"][1]["ask"]) == (None, "Take the TV wall again.")
    # An unknown slot, a photo already kept in another slot.
    status, err, _ = call(event("PUT", f"{BASE}/photos/k_ffffffffffffffff", claims=USER, body=body2))
    assert (status, err["error"]) == (404, {"code": "no_photo", "message": "That photo is not there any more."})
    status, err, _ = call(event("PUT", path, claims=USER, body={"scanId": scan_id, "photoId": ids[0]}))
    assert (status, err["error"]["code"]) == (400, "invalid_request")


def test_delete_one_and_all(svc: Services) -> None:
    _, _, body = kept(svc, 3)
    status, out, _ = call(event("DELETE", f"{BASE}/photos/{body['photos'][0]['id']}", claims=USER))
    assert status == 200 and [p["id"] for p in out["photos"]] == [p["id"] for p in body["photos"][1:]]
    assert len(objects(svc, f"rooms/{ROOM_ID}/")) == 4
    status, out, _ = call(event("DELETE", f"{BASE}/photos/{body['photos'][0]['id']}", claims=USER))
    assert (status, out["error"]["code"]) == (404, "no_photo")
    svc.photos.put(f"rooms/{ROOM_ID}/p_00000000000000ee.jpg", b"stray")
    status, out, _ = call(event("DELETE", f"{BASE}/photos", claims=USER))
    assert (status, out) == (200, {"deleted": 3})  # two kept photos and the stray
    assert objects(svc, f"rooms/{ROOM_ID}/") == []
    assert get()["photos"] == [] and svc.imports.get_room(ROOM_ID) is None
    assert svc.imports.room_index() == (set(), set())


def test_a_photo_that_leaves_the_room_takes_its_scan_upload_with_it(svc: Services) -> None:
    """Deleted, replaced or all deleted: the scan upload it was copied from goes too (no 30-day wait)."""
    scan_id, ids, body = kept(svc, 3)
    slots = [p["id"] for p in body["photos"]]
    assert len(objects(svc, f"scans/{scan_id}/photo/")) == 3
    status, _, _ = call(event("DELETE", f"{BASE}/photos/{slots[0]}", claims=USER))
    assert status == 200
    assert objects(svc, f"scans/{scan_id}/photo/") == sorted(f"scans/{scan_id}/photo/{p}.jpg" for p in ids[1:])
    new = uploads(svc, scan_id, 1, start=9)[0]
    status, _, _ = call(
        event("PUT", f"{BASE}/photos/{slots[1]}", claims=USER, body={"scanId": scan_id, "photoId": new})
    )
    assert status == 200
    assert objects(svc, f"scans/{scan_id}/photo/") == sorted(f"scans/{scan_id}/photo/{p}.jpg" for p in (ids[2], new))
    status, _, _ = call(event("DELETE", f"{BASE}/photos", claims=USER))
    assert status == 200 and objects(svc, f"scans/{scan_id}/photo/") == []


# ---- reading the room again -------------------------------------------------------------------------------------
def test_read_the_room_from_its_kept_photos(svc: Services) -> None:
    _, ids, _ = kept(svc, 3)
    status, out = start_read()
    assert status == 202, out
    job = out["job"]
    assert (job["scanId"], job["roomId"], job["type"], job["status"]) == (None, ROOM_ID, "room", "queued")
    job_input = svc.imports.get_job_input(job["id"])
    assert job_input is not None
    assert job_input["keys"] == [f"rooms/{ROOM_ID}/{p}.jpg" for p in ids]
    assert job_input["source"] == "room" and job_input["openings"] == READ["openings"]
    view = get()
    assert view["reading"] == {"jobId": job["id"]} and view["readsToday"] == 1
    # One read of a room at a time.
    status, busy = start_read()
    assert (status, busy["error"]) == (
        409,
        {"code": "room_busy", "message": "Lumen is reading this room now. Wait for it to finish."},
    )
    stub = Stub([tool_answer("submit_room", check_answer(), tokens=(5000, 900))])
    done = run(svc, job["id"], stub)
    assert done["status"] == "done", done
    check = done["result"]["check"]
    assert check["confidence"] == 0.7 and check["walls"][0]["suggestCm"] == 432.0
    content = stub.calls[0]["messages"][0]["content"]
    kinds = [c["type"] for c in content]
    assert kinds == ["text", "image"] * 3 + ["text"]  # each caption just before its photo
    assert content[0]["text"] == (
        "Photo 1 of 3. Taken standing at (50 cm, 50 cm), looking towards (420 cm, 350 cm): "
        '"Stand in the corner. Point at the far one."'
    )
    prompt = content[-1]["text"]
    assert "Wall 1: corner 1 (0, 0) to corner 2 (420, 0), 420 cm." in prompt
    assert "1. A door on wall 1, its middle 100 cm from corner 1, 90 cm wide." in prompt
    # The kept photos stay; the summary and the usage are on the room.
    assert len(objects(svc, f"rooms/{ROOM_ID}/")) == 6
    view = get()
    assert view["reading"] is None
    last = view["lastRead"]
    assert (last["jobId"], last["status"], last["confidence"], last["photosRead"]) == (job["id"], "done", 0.7, 3)
    assert last["missing"][0]["wall"] == 2 and last["missing"][0]["id"] == "m1"
    item = svc.imports.get_room(ROOM_ID)
    assert item is not None and item["usage"] == {"inputTokens": 5000, "outputTokens": 900, "calls": 1}
    assert item["job"] is None
    # Another read may start now.
    assert start_read()[0] == 202


def test_read_body_is_checked(svc: Services) -> None:
    kept(svc, 1)
    for body in [
        {**READ, "room": {**READ["room"], "id": "r2"}},
        {**READ, "room": {**READ["room"], "polygon": [[0, 0], [1, 0], [0, 1]]}},
        {**READ, "openings": [{"wall": 4, "kind": "door", "centerCm": 10, "widthCm": 90}]},
        {**READ, "openings": [{"wall": 0, "kind": "door", "centerCm": -1, "widthCm": 90}]},
        {**READ, "openings": [{"wall": 0, "kind": "arch", "centerCm": 10, "widthCm": 90}]},
        {**READ, "slotIds": ["k_0123456789abcdef", "k_0123456789abcdef"]},
        {**READ, "ceilingCm": 900},
    ]:
        status, out = start_read(body)
        assert (status, out["error"]["code"]) == (400, "invalid_request"), body
    status, out = start_read({**READ, "slotIds": ["k_0123456789abcdef"]})
    assert (status, out["error"]["code"]) == (404, "no_photo")
    assert get()["readsToday"] == 0  # nothing was counted


def test_slot_ids_pick_photos_in_order(svc: Services) -> None:
    _, ids, body = kept(svc, 3)
    slots = [body["photos"][2]["id"], body["photos"][0]["id"]]
    status, out = start_read({**READ, "slotIds": slots})
    assert status == 202
    job_input = svc.imports.get_job_input(out["job"]["id"])
    assert job_input is not None and job_input["keys"] == [
        f"rooms/{ROOM_ID}/{ids[2]}.jpg",
        f"rooms/{ROOM_ID}/{ids[0]}.jpg",
    ]


def test_six_reads_of_a_room_a_day(svc: Services, clock: Any) -> None:
    kept(svc, 1)
    for _ in range(limits.ROOM_READS_PER_ROOM_PER_DAY):
        status, out = start_read()
        assert status == 202, out
        run(svc, out["job"]["id"], Stub([tool_answer("submit_room", check_answer())]))
    status, out = start_read()
    assert (status, out["error"]) == (
        429,
        {"code": "room_daily_limit", "message": "Lumen has read this room 6 times today. Try again tomorrow."},
    )
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    assert over["aiReadsToday"] == 6  # the refused read took nothing
    clock.advance(86400)
    assert get()["readsToday"] == 0
    assert start_read()[0] == 202


def test_a_read_that_was_free_gives_the_rooms_count_back(svc: Services) -> None:
    kept(svc, 1)
    svc.lambdas.fail = True  # type: ignore[attr-defined]
    status, out = start_read()
    assert (status, out["error"]["code"]) == (503, "worker_unavailable")
    view = get()
    assert view["readsToday"] == 0 and view["reading"] is None
    svc.lambdas.fail = False  # type: ignore[attr-defined]
    status, out = start_read()
    assert status == 202
    # The AI is not switched on: nothing billed, so the day's counts go back too.
    from tests.test_import import denied

    job = run(svc, out["job"]["id"], Stub([denied()]))
    assert job["error"]["code"] == "ai_not_connected"
    view = get()
    assert view["readsToday"] == 0 and view["reading"] is None
    assert view["lastRead"]["status"] == "failed"


def test_daily_ai_budget_still_counts(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    from dataclasses import replace

    monkeypatch.setattr(svc, "settings", replace(svc.settings, import_ai_reads_per_day=1))
    kept(svc, 1)
    assert start_read()[0] == 202
    run(svc, svc.imports.get_room(ROOM_ID)["job"], Stub([tool_answer("submit_room", check_answer())]))  # type: ignore[index]
    status, out = start_read()
    assert (status, out["error"]["code"]) == (429, "daily_limit")
    assert get()["readsToday"] == 1  # the room's count for the refused read was given back
    assert svc.imports.get_room(ROOM_ID)["job"] is None  # type: ignore[index]


def test_a_read_inside_an_import_flow_counts_on_its_scan(svc: Services) -> None:
    scan_id, _, _ = kept(svc, 1)
    status, out = start_read({**READ, "scanId": scan_id})
    assert status == 202 and out["job"]["scanId"] == scan_id
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert scan["scan"]["roomReads"] == 1
    run(svc, out["job"]["id"], Stub([tool_answer("submit_room", check_answer(), tokens=(100, 10))]))
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert scan["scan"]["usage"] == {"inputTokens": 100, "outputTokens": 10, "calls": 1}
    status, out = start_read({**READ, "scanId": "s_0000000000000000"})
    assert (status, out["error"]["code"]) == (404, "no_scan")
    assert svc.imports.get_room(ROOM_ID)["job"] is None  # type: ignore[index]


def test_a_photo_deleted_while_the_read_waits_is_left_out(svc: Services) -> None:
    _, _, body = kept(svc, 3)
    status, out = start_read()
    assert status == 202
    call(event("DELETE", f"{BASE}/photos/{body['photos'][0]['id']}", claims=USER))
    stub = Stub([tool_answer("submit_room", check_answer())])
    job = run(svc, out["job"]["id"], stub)
    assert job["status"] == "done"
    content = stub.calls[0]["messages"][0]["content"]
    assert [c["type"] for c in content].count("image") == 2
    assert content[0]["text"].startswith("Photo 1 of 2.") and content[2]["text"].startswith("Photo 2 of 2.")
    assert get()["lastRead"]["photosRead"] == 2
    # All of them gone: the read fails as free.
    status, out = start_read()
    call(event("DELETE", f"{BASE}/photos", claims=USER))
    job = run(svc, out["job"]["id"], Stub([]))
    assert (job["status"], job["error"]["code"]) == ("failed", "no_photo")


def test_many_kept_photos_are_made_smaller_for_the_read(svc: Services) -> None:
    scan_id = new_scan()
    ids = [upload(svc, scan_id, "photo", photo(2048, 1536, seed=i % 3)) for i in range(limits.READ_BIG_COUNT + 2)]
    assert call(event("PUT", f"{BASE}/photos", claims=USER, body=keep_body(scan_id, ids)))[0] == 200
    status, out = start_read()
    assert status == 202
    stub = Stub([tool_answer("submit_room", check_answer())])
    assert run(svc, out["job"]["id"], stub)["status"] == "done"
    sent = [
        base64.b64decode(c["source"]["data"]) for c in stub.calls[0]["messages"][0]["content"] if c["type"] == "image"
    ]
    assert len(sent) == 22
    assert all(max(jpeg_size(s) or (9999, 9999)) <= 1600 for s in sent)
    assert sum(len(s) for s in sent) <= limits.READ_BYTES_BUDGET


def images_of(request: dict[str, Any]) -> list[dict[str, Any]]:
    return [c for c in request["messages"][0]["content"] if c["type"] == "image"]


def texts_of(request: dict[str, Any]) -> list[str]:
    return [c["text"] for c in request["messages"][0]["content"] if c["type"] == "text"]


def test_a_read_of_150_photos_goes_in_two_passes(svc: Services) -> None:
    kept(svc, limits.PHOTOS_PER_ROOM_READ)
    status, out = start_read()
    assert status == 202
    stub = Stub([tool_answer("submit_room", check_answer()), tool_answer("submit_room", check_answer(confidence=0.9))])
    job = run(svc, out["job"]["id"], stub, seconds=900.0)
    assert job["status"] == "done"
    first, second = stub.calls
    # Claude takes at most 100 images a request: 75 + 75, dealt out in turn, each pass within the byte budget.
    assert [len(images_of(c)) for c in stub.calls] == [75, 75]
    for request in stub.calls:
        assert sum(len(base64.b64decode(i["source"]["data"])) for i in images_of(request)) <= limits.READ_BYTES_BUDGET
    # Captions keep the numbers of the whole read: pass 1 has photos 1, 3, 5 …, pass 2 has 2, 4, 6 …
    assert texts_of(first)[0].startswith("Photo 1 of 150.") and texts_of(first)[1].startswith("Photo 3 of 150.")
    assert texts_of(second)[0].startswith("Photo 2 of 150.")
    # Pass 1 is a plain room read; pass 2 checks and completes its answer.
    assert "You already looked at" not in texts_of(first)[-1]
    prompt = texts_of(second)[-1]
    assert prompt.startswith("These 75 photos all show one room")
    assert "You already looked at 75 other photos of this same room" in prompt
    assert '"confidence":0.7' in prompt and '"label":"bed"' in prompt
    assert "Your answer replaces the earlier one" in prompt
    # The time is split over the passes: pass 1 keeps half for pass 2 (880 s / 2 = 440 s, a call 220 s).
    assert stub.timeouts == [220.0, limits.CALL_TIMEOUT_SECONDS]
    # The usage of both passes, and the last answer is the read.
    assert job["usage"] == {"inputTokens": 2000, "outputTokens": 400, "calls": 2}
    assert job["attempts"] == 2
    assert job["result"]["check"]["confidence"] == 0.9
    last = get()["lastRead"]
    assert (last["status"], last["photosRead"], last["confidence"]) == ("done", 150, 0.9)


def test_a_failed_later_pass_keeps_the_answer_so_far(svc: Services) -> None:
    kept(svc, limits.IMAGES_PER_CALL + 1)
    _, out = start_read()
    bad = tool_answer("submit_room", {"furniture": 1})
    stub = Stub([tool_answer("submit_room", check_answer()), bad, bad, bad])
    job = run(svc, out["job"]["id"], stub, seconds=900.0)
    assert [len(images_of(c)) for c in stub.calls] == [51, 50, 50, 50]  # 101: 51 + 50, the second tried 3 times
    assert job["status"] == "done" and job["result"]["check"]["confidence"] == 0.7
    assert job["usage"]["calls"] == 4 and job["attempts"] == 4
    assert get()["lastRead"]["photosRead"] == 51  # what the answer has seen


def test_a_failed_first_pass_fails_the_read(svc: Services) -> None:
    kept(svc, limits.IMAGES_PER_CALL + 1)
    _, out = start_read()
    bad = tool_answer("submit_room", {"furniture": 1})
    stub = Stub([bad, bad, bad])
    job = run(svc, out["job"]["id"], stub, seconds=900.0)
    assert (job["status"], job["error"]["code"]) == ("failed", "ai_unreadable")
    assert len(stub.calls) == 3 and job["usage"]["calls"] == 3  # pass 2 never starts
    assert get()["lastRead"]["status"] == "failed"


def test_a_failed_read_keeps_the_last_finished_one(svc: Services) -> None:
    kept(svc, 1)
    _, out = start_read()
    run(svc, out["job"]["id"], Stub([tool_answer("submit_room", check_answer())]))
    first = get()["lastRead"]
    bad = tool_answer("submit_room", {"furniture": 1})
    _, out = start_read()
    job = run(svc, out["job"]["id"], Stub([bad, bad, bad]))
    assert job["status"] == "failed"
    view = get()
    assert view["lastRead"] == first and view["reading"] is None  # "take these photos" are still there


def test_a_read_that_lost_its_worker_frees_the_room(svc: Services, clock: Any) -> None:
    kept(svc, 1)
    start_read()
    clock.advance(limits.JOB_STALE_SECONDS + 1)
    view = get()
    assert view["reading"] is None and view["readsToday"] == 0  # never picked up: given back
    assert start_read()[0] == 202


def test_old_answers_without_a_check_still_read(svc: Services) -> None:
    kept(svc, 1)
    _, out = start_read()
    job = run(svc, out["job"]["id"], Stub([tool_answer("submit_room", room_data())]))
    assert job["status"] == "done"
    check = job["result"]["check"]
    assert check["confidence"] is None and check["missing"] == [] and len(check["walls"]) == 4
    assert {w["status"] for w in check["walls"]} == {"not_seen"}


# ---- a room taken out of the layout --------------------------------------------------------------------------------
def layout(version: int, room_ids: list[str]) -> dict[str, Any]:
    return {
        "version": version,
        "name": "Flat",
        "placeholder": False,
        "rooms": [
            {"id": r, "name": r, "archetype": "bedroom", "polygon": [[0, 0], [4, 0], [4, 3.5], [0, 3.5]]}
            for r in room_ids
        ],
        "walls": [],
        "fixtures": [],
        "furniture": [],
    }


def save(version: int, room_ids: list[str]) -> int:
    status, body, _ = call(event("PUT", "/api/layout", claims=USER, body=layout(version, room_ids)))
    assert status == 200, body
    return int(body["version"])


def test_a_deleted_room_s_photos_go_and_undo_brings_them_back(svc: Services, clock: Any) -> None:
    v = save(0, [ROOM_ID, "r2"])
    _, ids, _ = kept(svc, 2)
    v = save(v, [ROOM_ID, "r2"])  # still there: nothing moves
    assert len(objects(svc, f"rooms/{ROOM_ID}/")) == 4
    v = save(v, ["r2"])  # the room is deleted
    assert objects(svc, f"rooms/{ROOM_ID}/") == []
    assert len(objects(svc, f"gone/{ROOM_ID}/")) == 4
    item = svc.imports.get_room(ROOM_ID)
    assert item is not None and item["state"] == "gone" and item["moved"] is True
    raw = svc.imports._db.get_item(TableName=svc.imports._table, Key={"pk": {"S": "HOME#default"},
                                   "sk": {"S": f"ROOMPHOTOS#{ROOM_ID}"}})["Item"]  # fmt: skip
    assert int(raw["ttl"]["N"]) == int(clock.now()) + 3 * 86400
    assert get()["photos"] == []
    assert svc.imports.room_index() == ({ROOM_ID}, {ROOM_ID})
    v = save(v, ["r2"])  # another save moves nothing
    v = save(v, [ROOM_ID, "r2"])  # Undo
    assert objects(svc, f"gone/{ROOM_ID}/") == []
    assert [urlparse(p["url"]).path.rsplit("/", 1)[1] for p in get()["photos"]] == [f"{p}.jpg" for p in ids]
    assert svc.imports.room_index() == ({ROOM_ID}, set())


def test_a_failed_move_is_tried_again_on_the_next_save(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    v = save(0, [ROOM_ID])
    kept(svc, 2)
    real_move = svc.photos.move
    calls = {"n": 0}

    def flaky(src: str, dst: str) -> bool:
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("S3 hiccup")
        return real_move(src, dst)

    monkeypatch.setattr(svc.photos, "move", flaky)
    v = save(v, [])  # the save itself works
    item = svc.imports.get_room(ROOM_ID)
    assert item is not None and item["state"] == "gone" and item["moved"] is False
    assert objects(svc, f"rooms/{ROOM_ID}/") != []
    save(v, [])
    assert objects(svc, f"rooms/{ROOM_ID}/") == [] and len(objects(svc, f"gone/{ROOM_ID}/")) == 4
    assert svc.imports.get_room(ROOM_ID)["moved"] is True  # type: ignore[index]


def test_a_layout_save_never_fails_because_of_the_photos(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(*_: Any) -> Any:
        raise RuntimeError("DynamoDB down")

    monkeypatch.setattr(svc.imports, "room_index", broken)
    assert save(0, [ROOM_ID]) == 1


def test_photos_of_a_room_whose_item_expired_leave_the_index(svc: Services) -> None:
    svc.imports.room_index_update("old", ids=True, gone=True)
    save(0, [ROOM_ID])
    assert svc.imports.room_index() == (set(), set())


def test_keeping_photos_for_a_gone_room_brings_its_photos_back(svc: Services) -> None:
    v = save(0, [ROOM_ID])
    scan_id, _, _ = kept(svc, 2)
    save(v, [])
    more = uploads(svc, scan_id, 1, start=7)
    status, out, _ = call(event("POST", f"{BASE}/photos", claims=USER, body=keep_body(scan_id, more)))
    assert status == 200 and len(out["photos"]) == 3
    assert objects(svc, f"gone/{ROOM_ID}/") == []


def test_logs_never_carry_captions_or_answers(svc: Services, caplog: pytest.LogCaptureFixture) -> None:
    import logging

    caplog.set_level(logging.INFO)
    _, _, _ = kept(svc, 1)
    _, out = start_read()
    run(svc, out["job"]["id"], Stub([tool_answer("submit_room", check_answer())]))
    text = " ".join(json.dumps(r.__dict__, default=str) for r in caplog.records)
    assert "Stand in the corner" not in text and "wardrobe on wall 3" not in text
