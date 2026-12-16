"""Views out of the windows (docs/WINDOW-VIEWS.md): keep, replace and delete the six views of a window, the JPEG
checks, the list the 3D view reads, and what happens to the views of a window taken out of the layout. AWS is moto
and every picture is generated (tests/test_images.py)."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

import pytest

from home_api.services import Services
from tests.conftest import USER, call, event
from tests.test_images import photo
from tests.test_import import make_jpeg, new_scan, upload

WINDOW = "win-1"
BASE = f"/api/import/windows/{WINDOW}/views"


def objects(svc: Services, prefix: str) -> list[str]:
    return sorted(svc.photos.list_keys(prefix))


def keep(svc: Services, scan_id: str, time: str, angle: str, seed: int = 0) -> tuple[str, dict[str, Any]]:
    photo_id = upload(svc, scan_id, "photo", photo(640, 480, seed=seed))
    status, body, _ = call(
        event("PUT", f"{BASE}/{time}/{angle}", claims=USER, body={"scanId": scan_id, "photoId": photo_id})
    )
    assert status == 200, body
    return photo_id, dict(body)


def listed() -> list[dict[str, Any]]:
    status, body, _ = call(event("GET", "/api/import/windows", claims=USER))
    assert status == 200, body
    assert body["expiresAt"]
    return list(body["windows"])


def file_of(view: dict[str, Any]) -> str:
    return urlparse(view["url"]).path.rsplit("/", 1)[1]


def test_every_route_needs_sign_in_and_a_good_window_id(svc: Services) -> None:
    routes = [("GET", "/api/import/windows"), ("PUT", f"{BASE}/day/left"), ("DELETE", f"{BASE}/day/left"),
              ("DELETE", BASE)]  # fmt: skip
    for method, path in routes:
        status, body, _ = call(event(method, path, body={}))
        assert (status, body["error"]["code"]) == (401, "unauthorized"), path
    for method, path in routes[1:]:
        status, body, _ = call(event(method, path.replace(WINDOW, "w%2E1"), claims=USER, body={}))
        assert (status, body["error"]["message"]) == (400, "That window id cannot keep photos."), path


def test_a_view_is_day_or_night_and_left_front_or_right(svc: Services) -> None:
    for slot in ("noon/left", "day/up"):
        status, body, _ = call(event("PUT", f"{BASE}/{slot}", claims=USER, body={}))
        assert (status, body["error"]["code"]) == (400, "invalid_request"), slot


def test_six_views_in_order_and_a_replaced_one_leaves_no_file_behind(svc: Services) -> None:
    assert listed() == []
    scan_id = new_scan()
    seeds = iter(range(10))
    for time in ("night", "day"):
        for angle in ("right", "front", "left"):
            keep(svc, scan_id, time, angle, next(seeds))
    _, body = keep(svc, scan_id, "day", "front", next(seeds))  # taken again
    assert [(v["time"], v["angle"]) for v in body["views"]] == [
        ("day", "left"), ("day", "front"), ("day", "right"), ("night", "left"), ("night", "front"), ("night", "right"),
    ]  # fmt: skip
    assert {v["widthPx"] for v in body["views"]} == {640} and all(v["thumbUrl"].count(".t.jpg") for v in body["views"])
    assert len(objects(svc, f"windows/{WINDOW}/")) == 12  # six photos and six thumbnails, nothing more
    assert objects(svc, f"scans/{scan_id}/photo/") == []  # each upload goes once it is kept
    assert [w["windowId"] for w in listed()] == [WINDOW]


def test_a_bad_picture_is_refused_and_nothing_is_kept(svc: Services) -> None:
    scan_id = new_scan()
    cases = [
        ("p_00000000000000aa", 404, "no_photo"),
        (upload(svc, scan_id, "photo", photo(640, 480, exif=True)), 400, "not_jpeg"),
        (upload(svc, scan_id, "photo", photo(2100, 1000)), 400, "not_jpeg"),
        (upload(svc, scan_id, "photo", make_jpeg(800, 600)), 400, "not_jpeg"),  # a header and nothing to decode
    ]
    for photo_id, code, err in cases:
        status, out, _ = call(
            event("PUT", f"{BASE}/day/left", claims=USER, body={"scanId": scan_id, "photoId": photo_id})
        )
        assert (status, out["error"]["code"]) == (code, err), photo_id
    status, out, _ = call(
        event(
            "PUT",
            f"{BASE}/day/left",
            claims=USER,
            body={"scanId": "s_0000000000000000", "photoId": "p_00000000000000aa"},
        )
    )
    assert (status, out["error"]["code"]) == (404, "no_scan")
    assert objects(svc, "windows/") == [] and listed() == []


def test_delete_one_view_then_all(svc: Services) -> None:
    scan_id = new_scan()
    keep(svc, scan_id, "day", "left")
    keep(svc, scan_id, "night", "left", 1)
    status, body, _ = call(event("DELETE", f"{BASE}/day/left", claims=USER))
    assert status == 200 and [(v["time"], v["angle"]) for v in body["views"]] == [("night", "left")]
    assert len(objects(svc, f"windows/{WINDOW}/")) == 2
    status, body, _ = call(event("DELETE", f"{BASE}/day/left", claims=USER))
    assert (status, body["error"]["code"]) == (404, "no_photo")
    status, body, _ = call(event("DELETE", BASE, claims=USER))
    assert (status, body) == (200, {"deleted": 1})
    assert objects(svc, "windows/") == [] and listed() == []


def test_a_change_under_another_is_tried_again_then_busy(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    scan_id = new_scan()
    monkeypatch.setattr(svc.imports, "put_window_views", lambda *_: False)
    photo_id = upload(svc, scan_id, "photo", photo(640, 480))
    status, body, _ = call(event("PUT", f"{BASE}/day/left", claims=USER, body={"scanId": scan_id, "photoId": photo_id}))
    assert (status, body["error"]["code"]) == (409, "window_busy")
    assert objects(svc, "windows/") == []  # the copy is taken back
    assert objects(svc, f"scans/{scan_id}/photo/") != []  # and the upload kept, to try again


# ---- a window taken out of the layout ------------------------------------------------------------------------------
def save(version: int, window_ids: list[str]) -> int:
    openings = [
        {"id": w, "at": 1.5 + 2 * i, "width": 1.2, "kind": "window", "sill": 0.9, "head": 2.1}
        for i, w in enumerate(window_ids)
    ]
    wall = {"a": [0, 0], "b": [8, 0], "openings": openings}
    body = {
        "version": version,
        "name": "Flat",
        "placeholder": False,
        "rooms": [],
        "walls": [wall],
        "fixtures": [],
        "furniture": [],
    }
    status, out, _ = call(event("PUT", "/api/layout", claims=USER, body=body))
    assert status == 200, out
    return int(out["version"])


def test_a_deleted_window_s_views_go_and_undo_brings_them_back(svc: Services, clock: Any) -> None:
    v = save(0, [WINDOW, "win-2"])
    scan_id = new_scan()
    kept_id, _ = keep(svc, scan_id, "day", "front")
    v = save(v, [WINDOW, "win-2"])  # still there: nothing moves
    assert len(objects(svc, f"windows/{WINDOW}/")) == 2
    v = save(v, ["win-2"])  # the window is deleted
    assert objects(svc, f"windows/{WINDOW}/") == [] and len(objects(svc, f"gone/.windows/{WINDOW}/")) == 2
    item = svc.imports.get_window(WINDOW)
    assert item is not None and item["state"] == "gone" and listed() == []
    raw = svc.imports._db.get_item(TableName=svc.imports._table, Key={"pk": {"S": "HOME#default"},
                                   "sk": {"S": f"WINDOWVIEWS#{WINDOW}"}})["Item"]  # fmt: skip
    assert int(raw["ttl"]["N"]) == int(clock.now()) + 3 * 86400
    v = save(v, [WINDOW, "win-2"])  # Undo
    assert objects(svc, f"gone/.windows/{WINDOW}/") == []
    assert [file_of(view) for w in listed() for view in w["views"]] == [f"{kept_id}.jpg"]
    assert "ttl" not in svc.imports._db.get_item(TableName=svc.imports._table, Key={"pk": {"S": "HOME#default"},
                                                 "sk": {"S": f"WINDOWVIEWS#{WINDOW}"}})["Item"]  # fmt: skip


def test_a_room_called_windows_never_takes_a_gone_window_s_views(svc: Services) -> None:
    v = save(0, [WINDOW])
    keep(svc, new_scan(), "day", "front")
    save(v, [])
    status, _, _ = call(event("DELETE", "/api/import/rooms/windows/photos", claims=USER))
    assert status == 200
    assert len(objects(svc, f"gone/.windows/{WINDOW}/")) == 2


def test_a_door_is_not_a_window(svc: Services) -> None:
    v = save(0, [WINDOW])
    keep(svc, new_scan(), "day", "front")
    wall = {"a": [0, 0], "b": [8, 0], "openings": [{"id": WINDOW, "at": 1.5, "width": 0.9, "kind": "door"}]}
    body = {
        "version": v,
        "name": "Flat",
        "placeholder": False,
        "rooms": [],
        "walls": [wall],
        "fixtures": [],
        "furniture": [],
    }
    assert call(event("PUT", "/api/layout", claims=USER, body=body))[0] == 200
    assert svc.imports.get_window(WINDOW)["state"] == "gone"  # type: ignore[index]


def test_a_new_view_for_a_gone_window_brings_the_others_back(svc: Services) -> None:
    v = save(0, [WINDOW])
    scan_id = new_scan()
    keep(svc, scan_id, "day", "left")
    save(v, [])
    _, body = keep(svc, scan_id, "night", "left", 1)
    assert [(x["time"], x["angle"]) for x in body["views"]] == [("day", "left"), ("night", "left")]
    assert objects(svc, f"gone/.windows/{WINDOW}/") == []


def test_window_ids_are_unique_in_a_layout(svc: Services) -> None:
    wall = {"a": [0, 0], "b": [8, 0], "openings": [
        {"id": "w", "at": 1.5, "width": 1, "kind": "window"}, {"id": "w", "at": 4, "width": 1, "kind": "window"},
    ]}  # fmt: skip
    body = {
        "version": 0,
        "name": "Flat",
        "placeholder": False,
        "rooms": [],
        "walls": [wall],
        "fixtures": [],
        "furniture": [],
    }
    status, out, _ = call(event("PUT", "/api/layout", claims=USER, body=body))
    assert (status, out["error"]["code"]) == (400, "invalid_request")
    assert "duplicate id" in out["error"]["message"]


def test_a_layout_save_never_fails_because_of_the_views(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(*_: Any) -> Any:
        raise RuntimeError("DynamoDB down")

    monkeypatch.setattr(svc.imports, "windows", broken)
    assert save(0, [WINDOW]) == 1


def test_logs_carry_ids_and_counts_only(svc: Services, caplog: pytest.LogCaptureFixture) -> None:
    import logging

    caplog.set_level(logging.INFO)
    scan_id = new_scan()
    keep(svc, scan_id, "day", "left")
    text = caplog.text
    assert "window view kept" in text and scan_id not in text and "X-Amz" not in text
