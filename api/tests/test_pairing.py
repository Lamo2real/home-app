"""The phone camera for the photo tour (docs/LAYOUT-IMPORT.md "Phone camera"): pairing codes (issue, hash,
expiry, revoke, replace), the phone's narrow routes, what a code can never reach, and the caps."""

from __future__ import annotations

import hashlib
import struct
from typing import Any
from urllib.parse import urlparse

import pytest

from home_api.importer import limits, pairing, photos
from home_api.importer.jpeg import has_metadata
from home_api.routes.pairing import MAX_SHOTS_PER_ROOM, PLANNED_SHOTS_PER_ROOM
from home_api.services import Services
from tests.conftest import IMPORT_BUCKET, TABLE, USER, call, event
from tests.test_import import make_jpeg, new_scan

ROOMS = [
    {"id": "r1", "name": "Living room", "archetype": "living_room", "polygon": [[0, 0], [6, 0], [6, 4.5], [0, 4.5]]},
    {"id": "r2", "name": "Emma's room", "archetype": "kids_bedroom", "polygon": [[6, 0], [10, 0], [10, 4.5], [6, 4.5]]},
]


def shot(text: str = "Stand in the corner with the dot. Point at the far left corner.") -> dict[str, Any]:
    return {"kind": "corner", "stand": [0.4, 0.4], "look": [5.6, 4.1], "text": text}


def tour_body(shots: tuple[int, ...] = (3, 2)) -> dict[str, Any]:
    return {
        "tour": [{"roomId": ROOMS[i]["id"], "shots": [shot() for _ in range(n)]} for i, n in enumerate(shots)],
        "plan": {
            "rooms": ROOMS,
            "walls": [{"a": [0, 0], "b": [10, 0], "thickness": 0.2}, {"a": [6, 0], "b": [6, 4.5]}],
        },
        "layout": {"lights": "ignored"},
    }


def pair(scan_id: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    status, out, _ = call(event("POST", f"/api/import/scans/{scan_id}/pairing", claims=USER, body=body or tour_body()))
    assert status == 201, out
    return dict(out["pairing"])


def owner_view(scan_id: str) -> tuple[int, Any]:
    status, out, _ = call(event("GET", f"/api/import/scans/{scan_id}/pairing", claims=USER))
    return status, out


def snap(route: str, code: str | None, **body: Any) -> tuple[int, Any]:
    payload = {**body, **({"code": code} if code is not None else {})}
    status, out, _ = call(event("POST", f"/api/snap/{route}", body=payload))
    return status, out


def put_photo(svc: Services, scan_id: str, photo_id: str, data: bytes) -> None:
    svc.photos._s3.put_object(
        Bucket=IMPORT_BUCKET, Key=photos.key(scan_id, "photo", photo_id), Body=data, ContentType="image/jpeg"
    )


def phone_photo(svc: Services, scan_id: str, code: str, room: int, shot_no: int, data: bytes | None = None) -> str:
    data = data or make_jpeg(1536, 2048)
    status, out = snap("uploads", code, bytes=len(data))
    assert status == 200, out
    photo_id = str(out["upload"]["photoId"])
    put_photo(svc, scan_id, photo_id, data)
    status, out = snap("photos", code, photoId=photo_id, room=room, shot=shot_no)
    assert status == 200, out
    return photo_id


def table_items(svc: Services) -> list[dict[str, Any]]:
    return list(svc.pairings._db.scan(TableName=TABLE)["Items"])


# ---- issue, hash, expiry, revoke ----------------------------------------------------------------------
def test_a_code_is_128_random_bits_and_only_its_hash_is_stored(svc: Services, clock: Any) -> None:
    scan_id = new_scan()
    p = pair(scan_id)
    code = p["code"]
    assert pairing.CODE_PATTERN.match(code)
    assert len(code) == 22  # 16 bytes, base64url
    assert p["status"] == "waiting"
    assert p["photos"] == [] and p["at"] == {"room": 0, "shot": 0}
    items = table_items(svc)
    assert code not in repr(items)
    keys = {i["pk"]["S"] for i in items}
    assert f"PAIR#{hashlib.sha256(code.encode()).hexdigest()}" in keys
    item = next(i for i in items if i["pk"]["S"].startswith("PAIR#"))
    assert int(item["expiresAt"]["N"]) == int(clock.now()) + 30 * 60
    assert int(item["ttl"]["N"]) > int(item["expiresAt"]["N"])
    # Two codes are never the same.
    assert pair(scan_id)["code"] != code


def test_the_phone_reads_the_tour_with_the_code(svc: Services) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    status, out = snap("session", code)
    assert status == 200, out
    assert [r["roomId"] for r in out["tour"]] == ["r1", "r2"]
    assert len(out["tour"][0]["shots"]) == 3
    assert out["plan"]["rooms"][1]["name"] == "Emma's room"
    assert out["plan"]["walls"][0] == {"a": [0.0, 0.0], "b": [10.0, 0.0], "thickness": 0.2}
    # Only the tour and the small plan: nothing else that was sent along, and no scan id.
    assert "layout" not in out and "lights" not in repr(out) and scan_id not in repr(out)
    assert out["at"] == {"room": 0, "shot": 0} and out["taken"] == [] and out["done"] is False
    status, view = owner_view(scan_id)
    assert view["pairing"]["status"] == "connected"


@pytest.mark.parametrize("code", [None, "", "short", "x" * 22 + "y", "!" * 22, 12345, "A" * 22])
def test_unknown_or_malformed_codes_open_nothing(svc: Services, code: Any) -> None:
    new_scan()
    for route in ("session", "uploads", "photos", "progress"):
        status, out = snap(route, code, bytes=10, photoId="p_0000000000000000", room=0, shot=0)
        assert (status, out["error"]["code"]) == (404, "no_pairing"), (route, code)


def test_a_code_stops_working_after_30_minutes(svc: Services, clock: Any) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    clock.advance(29 * 60)
    assert snap("session", code)[0] == 200
    clock.advance(60)
    status, out = snap("session", code)
    assert (status, out["error"]["code"]) == (410, "pairing_expired")
    assert "new code" in out["error"]["message"]
    assert owner_view(scan_id)[1]["pairing"]["status"] == "expired"


def test_stop_revokes_the_code_at_once(svc: Services) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    status, out, _ = call(event("DELETE", f"/api/import/scans/{scan_id}/pairing", claims=USER))
    assert (status, out) == (200, {"stopped": True})
    assert snap("session", code)[0] == 404
    for route in ("uploads", "photos", "progress"):
        assert snap(route, code, bytes=10, photoId="p_0000000000000000", room=0, shot=0)[0] == 404
    status, view = owner_view(scan_id)
    assert status == 200 and view["pairing"]["status"] == "stopped"
    status, out, _ = call(event("DELETE", f"/api/import/scans/{scan_id}/pairing", claims=USER))
    assert out == {"stopped": False}


def test_stop_keeps_the_photos_and_the_place_for_the_next_code(svc: Services) -> None:
    scan_id = new_scan()
    old = pair(scan_id)["code"]
    first = phone_photo(svc, scan_id, old, 0, 0)
    second = phone_photo(svc, scan_id, old, 0, 1)
    assert snap("progress", old, room=0, shot=2)[0] == 200
    assert call(event("DELETE", f"/api/import/scans/{scan_id}/pairing", claims=USER))[1] == {"stopped": True}
    # The computer still sees what arrived before "Stop".
    _, view = owner_view(scan_id)
    assert [p["photoId"] for p in view["pairing"]["photos"]] == [first, second]
    assert view["pairing"]["at"] == {"room": 0, "shot": 2}
    new = pair(scan_id)
    assert new["status"] == "waiting"
    assert [p["photoId"] for p in new["photos"]] == [first, second]
    assert snap("session", old)[0] == 404
    _, out = snap("session", new["code"])
    assert out["at"] == {"room": 0, "shot": 2} and out["taken"] == [{"room": 0, "shot": 0}, {"room": 0, "shot": 1}]


def test_photos_added_after_the_planned_shots_are_kept_with_their_room(svc: Services) -> None:
    """ "Add another photo of this room": the phone sends shots past the planned ones, up to MAX_SHOTS_PER_ROOM."""
    scan_id = new_scan()
    code = pair(scan_id)["code"]  # rooms with 3 and 2 shots
    planned = phone_photo(svc, scan_id, code, 0, 2)
    added = [phone_photo(svc, scan_id, code, 0, n) for n in (3, MAX_SHOTS_PER_ROOM - 1)]
    assert snap("progress", code, room=0, shot=MAX_SHOTS_PER_ROOM - 1)[0] == 200
    _, view = owner_view(scan_id)
    assert [(p["room"], p["shot"], p["photoId"]) for p in view["pairing"]["photos"]] == [
        (0, 2, planned),
        (0, 3, added[0]),
        (0, MAX_SHOTS_PER_ROOM - 1, added[1]),
    ]
    assert view["pairing"]["at"] == {"room": 0, "shot": MAX_SHOTS_PER_ROOM - 1}
    _, out = snap("session", code)
    assert {"room": 0, "shot": 3} in out["taken"]
    assert out["limits"]["maxPhotosPerRoom"] == MAX_SHOTS_PER_ROOM
    # docs/ROOM-PHOTOS.md: 150 photos of one room (planned shots stay at most 20), as many as one room read takes.
    assert MAX_SHOTS_PER_ROOM == 150 == limits.PHOTOS_PER_ROOM_READ == limits.PHOTOS_PER_ROOM
    assert PLANNED_SHOTS_PER_ROOM == 20
    status, _ = snap("progress", code, room=0, shot=MAX_SHOTS_PER_ROOM)
    assert status == 400  # the 151st photo of a room is not on the tour


def test_stop_after_expiry_keeps_the_end_time(svc: Services, clock: Any) -> None:
    scan_id = new_scan()
    pair(scan_id)
    clock.advance(40 * 60)
    before = owner_view(scan_id)[1]["pairing"]["expiresAt"]
    assert call(event("DELETE", f"/api/import/scans/{scan_id}/pairing", claims=USER))[1] == {"stopped": True}
    view = owner_view(scan_id)[1]["pairing"]
    assert view["status"] == "stopped" and view["expiresAt"] == before


def test_a_new_code_replaces_the_old_one_and_keeps_the_photos(svc: Services, clock: Any) -> None:
    scan_id = new_scan()
    old = pair(scan_id)["code"]
    first = phone_photo(svc, scan_id, old, 0, 0)
    assert snap("progress", old, room=0, shot=2)[0] == 200
    clock.advance(31 * 60)
    new = pair(scan_id)
    assert snap("session", old)[0] == 404  # gone, not just old
    assert new["status"] == "waiting"
    assert [p["photoId"] for p in new["photos"]] == [first]
    _, out = snap("session", new["code"])
    assert out["at"] == {"room": 0, "shot": 2} and out["taken"] == [{"room": 0, "shot": 0}]


def test_codes_belong_to_one_scan(svc: Services) -> None:
    a, b = new_scan(), new_scan()
    code_a = pair(a)["code"]
    pair(b)
    photo = phone_photo(svc, a, code_a, 0, 0)
    assert [p["photoId"] for p in owner_view(a)[1]["pairing"]["photos"]] == [photo]
    assert owner_view(b)[1]["pairing"]["photos"] == []
    # A photo of the other scan, even one that exists, cannot be claimed with this code.
    put_photo(svc, b, "p_00000000000000bb", make_jpeg(800, 600))
    status, out = snap("photos", code_a, photoId="p_00000000000000bb", room=0, shot=1)
    assert (status, out["error"]["code"]) == (404, "no_photo")


# ---- scope: what a pairing code can never reach ------------------------------------------------------------
OWNER_ROUTES = [
    ("GET", "/api/me"),
    ("GET", "/api/home"),
    ("GET", "/api/layout"),
    ("PUT", "/api/layout"),
    ("GET", "/api/scenes"),
    ("PUT", "/api/scenes/s1"),
    ("DELETE", "/api/scenes/s1"),
    ("POST", "/api/lights/commands"),
    ("POST", "/api/hue/scenes/x/recall"),
    ("GET", "/api/hue/authorize"),
    ("DELETE", "/api/hue/link"),
    ("GET", "/api/sky"),
    ("GET", "/api/import"),
    ("POST", "/api/import/scans"),
    ("GET", "/api/import/scans/{scan}"),
    ("POST", "/api/import/scans/{scan}/uploads"),
    ("POST", "/api/import/scans/{scan}/plan-read"),
    ("POST", "/api/import/scans/{scan}/room-read"),
    ("DELETE", "/api/import/scans/{scan}/photos"),
    ("GET", "/api/import/jobs/j_0000000000000000"),
    ("PUT", "/api/import/underlay"),
    ("DELETE", "/api/import/underlay"),
    ("POST", "/api/import/scans/{scan}/pairing"),
    ("GET", "/api/import/scans/{scan}/pairing"),
    ("DELETE", "/api/import/scans/{scan}/pairing"),
]


def test_a_code_opens_none_of_the_owner_routes(svc: Services) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    before = svc.imports.get_scan(scan_id)
    for method, path in OWNER_ROUTES:
        ev = event(method, path.format(scan=scan_id), body={"code": code, "files": [{"kind": "plan", "bytes": 10}]})
        ev["headers"]["authorization"] = f"Bearer {code}"
        ev["headers"]["x-lumen-pair"] = code
        status, out, _ = call(ev)
        assert (status, out["error"]["code"]) == (401, "unauthorized"), (method, path)
    assert svc.imports.get_scan(scan_id) == before
    assert svc.lambdas.invocations == []  # type: ignore[attr-defined]


def test_the_phone_only_gets_room_photo_uploads(svc: Services) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    status, out = snap("uploads", code, bytes=1000, kind="plan", scanId="s_0000000000000000")
    assert status == 200, out
    url = urlparse(out["upload"]["url"])
    assert url.path == f"/scans/{scan_id}/photo/{out['upload']['photoId']}.jpg"
    assert out["upload"]["headers"] == {"Content-Type": "image/jpeg"}
    assert svc.imports.get_scan(scan_id)["photos"] == 1  # type: ignore[index]
    assert svc.imports.get_scan(scan_id)["plans"] == 0  # type: ignore[index]


def test_a_whole_phone_tour_starts_no_ai_read(svc: Services) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    a = phone_photo(svc, scan_id, code, 0, 0)
    b = phone_photo(svc, scan_id, code, 0, 1)
    c = phone_photo(svc, scan_id, code, 1, 0)
    # A retake replaces the photo for that place.
    c2 = phone_photo(svc, scan_id, code, 1, 0)
    assert snap("progress", code, room=1, shot=1, done=True) == (200, {"ok": True})
    _, view = owner_view(scan_id)
    p = view["pairing"]
    assert p["status"] == "done" and p["done"] is True and p["at"] == {"room": 1, "shot": 1}
    assert [(x["room"], x["shot"], x["photoId"]) for x in p["photos"]] == [(0, 0, a), (0, 1, b), (1, 0, c2)]
    assert c != c2
    for x in p["photos"]:
        assert urlparse(x["url"]).path == f"/scans/{scan_id}/photo/{x['photoId']}.jpg"
    assert svc.lambdas.invocations == []  # type: ignore[attr-defined]
    assert svc.imports.get_scan(scan_id)["roomReads"] == 0  # type: ignore[index]


# ---- what the phone sends is checked -------------------------------------------------------------------------
def exif_jpeg() -> bytes:
    plain = make_jpeg(1600, 1200)
    exif = b"Exif\x00\x00MM\x00*GPSLatitude 59.3293N"
    return plain[:2] + b"\xff\xe1" + struct.pack(">H", len(exif) + 2) + exif + plain[2:]


@pytest.mark.parametrize(
    ("data", "why"),
    [(exif_jpeg(), "exif"), (make_jpeg(3024, 4032), "too big"), (b"\x89PNG\r\n\x1a\n" + b"\x00" * 64, "not a jpeg")],
)
def test_photos_that_are_not_clean_small_jpegs_are_refused_and_deleted(svc: Services, data: bytes, why: str) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    status, out = snap("uploads", code, bytes=len(data))
    photo_id = out["upload"]["photoId"]
    put_photo(svc, scan_id, photo_id, data)
    status, out = snap("photos", code, photoId=photo_id, room=0, shot=0)
    assert (status, out["error"]["code"]) == (400, "not_jpeg"), why
    assert svc.photos.size(photos.key(scan_id, "photo", photo_id)) is None
    assert owner_view(scan_id)[1]["pairing"]["photos"] == []


def test_photos_and_places_must_be_real(svc: Services) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]  # rooms with 3 and 2 shots
    status, out = snap("photos", code, photoId="p_0000000000000000", room=0, shot=0)
    assert (status, out["error"]["code"]) == (404, "no_photo")
    # Past the planned shots is an added photo ("Add another photo of this room"), up to MAX_SHOTS_PER_ROOM a room.
    for room, shot_no in ((2, 0), (0, MAX_SHOTS_PER_ROOM), (1, MAX_SHOTS_PER_ROOM)):
        assert snap("photos", code, photoId="p_0000000000000000", room=room, shot=shot_no)[0] == 400
        assert snap("progress", code, room=room, shot=shot_no)[0] == 400
    assert snap("progress", code, room=-1, shot=0)[0] == 400
    assert snap("progress", code, room="1", shot=0)[0] == 400
    assert snap("photos", code, photoId="../plan/p_0000000000000000", room=0, shot=0)[0] == 400


def test_tour_validation(svc: Services) -> None:
    scan_id = new_scan()

    def post(body: Any) -> tuple[int, Any]:
        status, out, _ = call(event("POST", f"/api/import/scans/{scan_id}/pairing", claims=USER, body=body))
        return status, out

    bad_room = tour_body()
    bad_room["tour"][0]["roomId"] = "nope"
    assert post(bad_room)[0] == 400
    per_scan = limits.PHOTOS_PER_SCAN // PLANNED_SHOTS_PER_ROOM
    too_many = {**tour_body(), "tour": [{"roomId": "r1", "shots": [shot()] * 20} for _ in range(per_scan + 1)]}
    assert post(too_many)[0] == 400  # 1020 photos > 1000
    one_room = {**tour_body(), "tour": [{"roomId": "r1", "shots": [shot()] * (PLANNED_SHOTS_PER_ROOM + 1)}]}
    assert post(one_room)[0] == 400  # 21 planned shots in one room
    kinds = {**tour_body(), "tour": [{"roomId": "r1", "shots": [{**shot(), "kind": k} for k in ("closeup", "wall")]}]}
    assert post(kinds)[0] == 201
    # "extra": the room photos page's asks (docs/ROOM-PHOTOS.md "Phone camera").
    assert post({**tour_body(), "tour": [{"roomId": "r1", "shots": [{**shot(), "kind": "extra"}]}]})[0] == 201
    assert post({**tour_body(), "tour": [{"roomId": "r1", "shots": [{**shot(), "kind": "selfie"}]}]})[0] == 400
    assert post({**tour_body(), "tour": []})[0] == 400
    long_text = tour_body()
    long_text["tour"][0]["shots"][0]["text"] = "x" * 201
    assert post(long_text)[0] == 400
    far = tour_body()
    far["tour"][0]["shots"][0]["stand"] = [1e9, 0]
    assert post(far)[0] == 400
    assert post(tour_body())[0] == 201
    status, out, _ = call(event("POST", "/api/import/scans/s_0000000000000000/pairing", claims=USER, body=tour_body()))
    assert (status, out["error"]["code"]) == (404, "no_scan")


# ---- caps ------------------------------------------------------------------------------------------------------
def test_phone_photos_count_on_the_scans_photo_cap(svc: Services) -> None:
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    assert svc.imports.take(scan_id, "photos", limits.PHOTOS_PER_SCAN - 1, limits.PHOTOS_PER_SCAN)
    assert snap("uploads", code, bytes=1000)[0] == 200
    status, out = snap("uploads", code, bytes=1000)
    assert (status, out["error"]["code"]) == (429, "photo_limit")
    status, out = snap("uploads", code, bytes=limits.MAX_UPLOAD_BYTES + 1)
    assert (status, out["error"]["code"]) == (413, "too_large")
    assert snap("uploads", code, bytes=0)[0] == 400


def test_each_code_has_a_call_budget(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(pairing, "CALLS_PER_PAIRING", 3)
    scan_id = new_scan()
    code = pair(scan_id)["code"]
    for _ in range(3):
        assert snap("session", code)[0] == 200
    status, out = snap("session", code)
    assert (status, out["error"]["code"]) == (429, "pairing_busy")


def test_codes_per_scan_are_capped(svc: Services) -> None:
    scan_id = new_scan()
    for _ in range(pairing.PAIRINGS_PER_SCAN):
        pair(scan_id)
    status, out, _ = call(event("POST", f"/api/import/scans/{scan_id}/pairing", claims=USER, body=tour_body()))
    assert (status, out["error"]["code"]) == (429, "pairing_limit")


def test_has_metadata() -> None:
    assert has_metadata(make_jpeg(10, 10)) is False
    assert has_metadata(exif_jpeg()) is True
    comment = make_jpeg(10, 10)
    assert has_metadata(comment[:2] + b"\xff\xfe\x00\x05hi!" + comment[2:]) is True
