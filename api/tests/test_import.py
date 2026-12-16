"""Layout import (docs/LAYOUT-IMPORT.md): routes, cost guards, the worker with a stubbed Bedrock client,
validation, clamping, escalation, photo deletion, the "AI isn't switched on in AWS" state, and SDK error text never
leaking. Images are generated here."""

from __future__ import annotations

import json
import logging
import struct
from types import SimpleNamespace
from typing import Any
from urllib.parse import parse_qs, urlparse

import anthropic
import httpx2
import pytest

from home_api.config import Settings
from home_api.importer import ai, limits, photos, proposals, worker
from home_api.importer.ai import Usage
from home_api.importer.jobs import run_job
from home_api.importer.jpeg import jpeg_size
from home_api.services import Services
from tests.conftest import IMPORT_BUCKET, TABLE, USER, Ctx, call, event

# Stands in for request details an SDK error message could echo (AWS ids, signed headers): never logged.
SECRET = "X-Amz-Security-Token=SYNTHETIC-never-log-me-7f3a"
FABLE = "global.anthropic.claude-fable-5-2"  # the default model for every try (owner decision 2026-12-13)
BEDROCK = "https://bedrock-runtime.eu-north-1.amazonaws.com/model/global.anthropic.claude-fable-5-2/invoke"


# ---- helpers ------------------------------------------------------------------------------------------
def make_jpeg(width: int, height: int, filler: int = 64) -> bytes:
    """A tiny synthetic JPEG: SOI, an APP0 segment, a baseline frame header with the size, padding, EOI."""
    app0 = b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    sof = struct.pack(">BHHB", 8, height, width, 3) + b"\x01\x22\x00\x02\x11\x01\x03\x11\x01"
    return (
        b"\xff\xd8"
        + b"\xff\xe0"
        + struct.pack(">H", len(app0) + 2)
        + app0
        + b"\xff\xc0"
        + struct.pack(">H", len(sof) + 2)
        + sof
        + b"\x00" * filler
        + b"\xff\xd9"
    )


def new_scan() -> str:
    status, body, _ = call(event("POST", "/api/import/scans", claims=USER, body={}))
    assert status == 201, body
    return str(body["scan"]["id"])


def upload(svc: Services, scan_id: str, kind: str, data: bytes) -> str:
    status, body, _ = call(
        event(
            "POST",
            f"/api/import/scans/{scan_id}/uploads",
            claims=USER,
            body={"files": [{"kind": kind, "bytes": len(data)}]},
        )
    )
    assert status == 200, body
    photo_id = str(body["uploads"][0]["photoId"])
    # Stand-in for the browser's PUT to the presigned URL.
    svc.photos._s3.put_object(
        Bucket=IMPORT_BUCKET, Key=photos.key(scan_id, kind, photo_id), Body=data, ContentType="image/jpeg"
    )
    return photo_id


class Stub:
    """Stands in for anthropic.AnthropicBedrock: `messages.create` returns queued answers and records calls."""

    def __init__(self, answers: list[Any]) -> None:
        self.answers = list(answers)
        self.calls: list[dict[str, Any]] = []
        self.timeouts: list[float] = []
        self.messages = SimpleNamespace(create=self._create)

    def factory(self, timeout: float) -> Stub:
        self.timeouts.append(timeout)
        return self

    def _create(self, **kwargs: Any) -> Any:
        self.calls.append(kwargs)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


def tool_answer(name: str, data: Any, stop: str = "tool_use", tokens: tuple[int, int] = (1000, 200)) -> Any:
    return SimpleNamespace(
        content=[SimpleNamespace(type="text", text="ok"), SimpleNamespace(type="tool_use", name=name, input=data)],
        stop_reason=stop,
        usage=SimpleNamespace(
            input_tokens=tokens[0], output_tokens=tokens[1], cache_creation_input_tokens=0, cache_read_input_tokens=0
        ),
        model="x",
    )


def plan_data() -> dict[str, Any]:
    # The image is 1000 x 800 px; Claude sees it unscaled. 1 px = 1 cm with the scale used below.
    return {
        "walls": [
            {
                "ax": 0, "ay": 0, "bx": 1000, "by": 0, "outer": True, "thickness_px": 25,
                "openings": [
                    {"kind": "door", "at_px": 100, "width_px": 90},
                    {"kind": "window", "at_px": 980, "width_px": 150},  # runs past the end: moved back
                    {"kind": "window", "at_px": 0, "width_px": 5000},  # wider than the wall: dropped
                ],
            },
            {"ax": 1000, "ay": 0, "bx": 1200, "by": 900, "outer": True, "thickness_px": None, "openings": []},
            {"ax": 10, "ay": 10, "bx": 12, "by": 10, "outer": False, "thickness_px": 2, "openings": []},  # too short
        ],
        "rooms": [
            {"name": "  Living   room ", "archetype": "living_room",
             "polygon": [{"x": 0, "y": 0}, {"x": 600, "y": 0}, {"x": 600, "y": 450}, {"x": 0, "y": 450}]},
            {"name": "", "archetype": "bedroom", "polygon": [{"x": 0, "y": 0}, {"x": 1, "y": 1}]},  # unreadable
        ],
        "notes": "Clear plan.",
    }  # fmt: skip


def room_data() -> dict[str, Any]:
    lamp = {"rotation_deg": None, "tilt_deg": None, "length_cm": None, "arms": None, "heads": None}
    return {
        "furniture": [
            {"kind": "bed", "label": "bed", "width_cm": 180, "height_cm": 55, "depth_cm": 210, "x_cm": 210,
             "z_cm": 175, "elevation_cm": 0, "rotation_deg": 450, "color": "#D9D4CC", "material": "fabric",
             "confidence": 0.8},
            {"kind": "wardrobe", "label": "wardrobe", "width_cm": 5000, "height_cm": 210, "depth_cm": 60,
             "x_cm": 900, "z_cm": 100, "elevation_cm": -5, "rotation_deg": 0, "color": "white",
             "material": None, "confidence": 3},
            {"kind": "other", "label": "piano", "width_cm": 150, "height_cm": 100, "depth_cm": 60, "x_cm": 50,
             "z_cm": 50, "elevation_cm": 0, "rotation_deg": 0, "color": None, "material": "wood",
             "confidence": 0.5},
        ],
        "lamps": [
            {**lamp, "kind": "pendant", "x_cm": 210, "y_cm": 170, "z_cm": 175, "rotation_deg": 45, "confidence": 0.7},
            {**lamp, "kind": "track", "x_cm": 100, "y_cm": 900, "z_cm": 50, "rotation_deg": 10, "tilt_deg": 120,
             "length_cm": 5, "heads": 12, "confidence": 0.5},
            {**lamp, "kind": "chandelier", "x_cm": 200, "y_cm": 200, "z_cm": 200, "arms": 2, "confidence": 0.4},
        ],
        "notes": "",
    }  # fmt: skip


ROOM = {"id": "r1", "name": "Bedroom", "archetype": "bedroom", "polygon": [[0, 0], [420, 0], [420, 350], [0, 350]]}


def start_plan(svc: Services, scan_id: str) -> str:
    plan = upload(svc, scan_id, "plan", make_jpeg(1000, 800))
    status, body, _ = call(
        event(
            "POST",
            f"/api/import/scans/{scan_id}/plan-read",
            claims=USER,
            body={"photoId": plan, "scale": {"pxLength": 500, "cm": 500}},
        )
    )
    assert status == 202, body
    return str(body["job"]["id"])


def run(svc: Services, job_id: str, stub: Stub, seconds: float = 300.0) -> dict[str, Any]:
    run_job(svc, job_id, lambda: seconds, stub.factory)
    status, body, _ = call(event("GET", f"/api/import/jobs/{job_id}", claims=USER))
    assert status == 200
    job: dict[str, Any] = body["job"]
    return job


# ---- overview, scans, limits ------------------------------------------------------------------------------
def test_every_route_needs_sign_in(svc: Services) -> None:
    for method, path in [
        ("GET", "/api/import"),
        ("POST", "/api/import/scans"),
        ("GET", "/api/import/scans/s_0000000000000000"),
        ("POST", "/api/import/scans/s_0000000000000000/uploads"),
        ("POST", "/api/import/scans/s_0000000000000000/plan-read"),
        ("POST", "/api/import/scans/s_0000000000000000/room-read"),
        ("GET", "/api/import/jobs/j_0000000000000000"),
        ("DELETE", "/api/import/scans/s_0000000000000000/photos"),
        ("PUT", "/api/import/underlay"),
        ("DELETE", "/api/import/underlay"),
    ]:
        status, body, _ = call(event(method, path, body={}))
        assert (status, body["error"]["code"]) == (401, "unauthorized"), path


def denied(message: str = "You don't have access to the model with the specified model ID.") -> Exception:
    """Bedrock's AccessDeniedException, as the SDK raises it (HTTP 403)."""
    req = httpx2.Request("POST", BEDROCK)
    return anthropic.PermissionDeniedError(message, response=httpx2.Response(403, request=req), body=None)


def test_overview(svc: Services) -> None:
    status, body, _ = call(event("GET", "/api/import", claims=USER))
    assert status == 200
    assert body["aiConnected"] is True  # nothing to set up in the app: the worker's IAM role is the credential
    assert body["underlay"] is None
    assert body["limits"]["aiReadsPerDay"] == limits.AI_READS_PER_DAY == 40
    assert body["aiReadsToday"] == 0
    assert body["aiReadsResetAt"] == "2026-12-11T00:00:00.000Z"
    assert body["limits"]["photosPerScan"] == 1000
    assert (body["limits"]["photosPerRoomRead"], body["limits"]["photosPerRoom"]) == (150, 150)
    assert body["limits"]["readsPerRoomPerDay"] == 6
    assert body["roomReadCostHint"] == "About $1\u20135 a room read"
    assert body["limits"]["planReadsPerScan"] == 3
    assert body["limits"]["roomReadsPerScan"] == limits.ROOM_READS_PER_SCAN
    assert body["costHint"] == "About $2\u20138 per home scan"


def test_ai_not_switched_on_in_aws(svc: Services, clock: Any) -> None:
    """Bedrock refuses (models not switched on yet): the job says so, the overview shows it and plan reads wait;
    after the recheck time the owner can try again, and a call that reaches a model clears it."""
    scan_id = new_scan()
    job = run(svc, start_plan(svc, scan_id), Stub([denied()]))
    assert (job["status"], job["error"]) == (
        "failed",
        {"code": "ai_not_connected", "message": "The AI isn't switched on in AWS yet."},
    )
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    assert over["aiConnected"] is False
    plan = upload(svc, scan_id, "plan", make_jpeg(1000, 800))
    path = f"/api/import/scans/{scan_id}/plan-read"
    body = {"photoId": plan, "scale": {"pxLength": 500, "cm": 500}}
    status, out, _ = call(event("POST", path, claims=USER, body=body))
    assert (status, out["error"]) == (
        409,
        {"code": "ai_not_connected", "message": "The AI isn't switched on in AWS yet."},
    )
    clock.advance(limits.AI_OFF_RECHECK_SECONDS)
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    assert over["aiConnected"] is True
    job = run(svc, start_plan(svc, scan_id), Stub([tool_answer("submit_plan", plan_data())]))
    assert job["status"] == "done"
    assert svc.imports.ai_off_at() is None
    # A later refusal marks it again; a job that never reached a model leaves the mark alone.
    run(svc, start_plan(svc, new_scan()), Stub([denied()]))
    assert svc.imports.ai_off_at() == clock.now()


def reads_today() -> int:
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    return int(over["aiReadsToday"])


def test_creating_scans_is_free(svc: Services) -> None:
    """The owner was locked out by "That is all the home scans for today" after a few page visits: creating a
    scan no longer takes anything from the day."""
    for _ in range(limits.AI_READS_PER_DAY + 5):
        new_scan()
    assert reads_today() == 0


def test_a_read_holds_a_daily_slot_and_keeps_it_when_done(svc: Services) -> None:
    scan_id = new_scan()
    job_id = start_plan(svc, scan_id)
    assert reads_today() == 1  # held from the start of the read
    assert run(svc, job_id, Stub([tool_answer("submit_plan", plan_data())]))["status"] == "done"
    assert reads_today() == 1
    room_job, _ = start_room(svc, scan_id, count=1)
    assert reads_today() == 2
    assert run(svc, room_job, Stub([tool_answer("submit_room", room_data())]))["status"] == "done"
    assert reads_today() == 2


def test_the_daily_budget(svc: Services, clock: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    from dataclasses import replace

    monkeypatch.setattr(svc, "settings", replace(svc.settings, import_ai_reads_per_day=2))
    scan_id = new_scan()
    for _ in range(2):
        run(svc, start_plan(svc, scan_id), Stub([tool_answer("submit_plan", plan_data())]))
    other = new_scan()  # a new scan does not get around it
    plan = upload(svc, other, "plan", make_jpeg(1000, 800))
    path = f"/api/import/scans/{other}/plan-read"
    status, out, _ = call(event("POST", path, claims=USER, body={"photoId": plan}))
    assert (status, out["error"]["code"]) == (429, "daily_limit")
    _, scan, _ = call(event("GET", f"/api/import/scans/{other}", claims=USER))
    assert scan["scan"]["planReads"] == 0  # the scan's own read was given back
    photo = upload(svc, other, "photo", make_jpeg(100, 80))
    status, out, _ = call(
        event("POST", f"/api/import/scans/{other}/room-read", claims=USER, body={"room": ROOM, "photoIds": [photo]})
    )
    assert (status, out["error"]["code"]) == (429, "daily_limit")
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    assert (over["aiReadsToday"], over["limits"]["aiReadsPerDay"]) == (2, 2)
    # Midnight UTC: a new day.
    clock.advance(86400)
    assert reads_today() == 0
    assert call(event("POST", path, claims=USER, body={"photoId": plan}))[0] == 202


def test_reads_per_day_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TABLE_NAME", TABLE)
    for value, want in [("25", 25), (None, 40), ("", 40), ("0", 40), ("abc", 40), ("100000", 40), ("1000", 1000)]:
        if value is None:
            monkeypatch.delenv("IMPORT_AI_READS_PER_DAY", raising=False)
        else:
            monkeypatch.setenv("IMPORT_AI_READS_PER_DAY", value)
        assert Settings.from_env().import_ai_reads_per_day == want, value


def test_a_read_that_may_have_called_the_model_stays_counted(svc: Services) -> None:
    """Timed out, throttled, unreachable, unreadable, a crash after a call: Bedrock may have billed them, so the
    read stays counted and the daily budget stays a hard ceiling on paid reads."""
    req = httpx2.Request("POST", BEDROCK)
    bad = tool_answer("submit_plan", {"walls": "nope"})
    cases: list[tuple[list[Any], str]] = [
        ([anthropic.APITimeoutError(request=req)], "ai_timeout"),
        ([anthropic.RateLimitError("ThrottlingException", response=httpx2.Response(429, request=req), body=None)],
         "ai_busy"),
        ([anthropic.APIConnectionError(request=req)], "ai_unavailable"),
        ([bad, bad, bad], "ai_unreadable"),
        ([RuntimeError("boom")], "internal_error"),
        ([bad, denied()], "ai_not_connected"),  # the escalation model refused after a paid answer
    ]  # fmt: skip
    for n, (answers, code) in enumerate(cases, start=1):
        job = run(svc, start_plan(svc, new_scan()), Stub(answers))
        assert (job["status"], job["error"]["code"]) == ("failed", code)
        assert reads_today() == n, code


def test_ai_not_switched_on_gives_the_slot_back(svc: Services) -> None:
    """Bedrock refused the first call outright: nothing was billed."""
    job = run(svc, start_plan(svc, new_scan()), Stub([denied()]))
    assert (job["error"]["code"], reads_today()) == ("ai_not_connected", 0)


def test_a_read_that_keeps_failing_cannot_call_the_model_past_the_daily_budget(
    svc: Services, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Try again in a loop on a plan the AI cannot read: the day's budget stops it, with no model calls after."""
    from dataclasses import replace

    monkeypatch.setattr(svc, "settings", replace(svc.settings, import_ai_reads_per_day=3))
    bad = tool_answer("submit_plan", {"walls": "nope"})
    calls = 0
    for _ in range(3):
        stub = Stub([bad, bad, bad])
        run(svc, start_plan(svc, new_scan()), stub)
        calls += len(stub.calls)
    scan_id = new_scan()
    plan = upload(svc, scan_id, "plan", make_jpeg(1000, 800))
    status, out, _ = call(event("POST", f"/api/import/scans/{scan_id}/plan-read", claims=USER, body={"photoId": plan}))
    assert (status, out["error"]["code"], calls, reads_today()) == (429, "daily_limit", 9, 3)


def test_no_time_left_gives_the_slot_back(svc: Services) -> None:
    job = run(svc, start_plan(svc, new_scan()), Stub([]), seconds=30)
    assert (job["error"]["code"], reads_today()) == ("ai_timeout", 0)


def test_missing_or_broken_upload_gives_the_slot_back(svc: Services) -> None:
    scan_id = new_scan()
    job_id, ids = start_room(svc, scan_id, count=1)
    svc.photos.delete([photos.key(scan_id, "photo", ids[0])])
    assert (run(svc, job_id, Stub([]))["error"]["code"], reads_today()) == ("no_photo", 0)
    job_id, ids = start_room(svc, scan_id, count=1)
    svc.photos._s3.put_object(Bucket=IMPORT_BUCKET, Key=photos.key(scan_id, "photo", ids[0]), Body=b"not a jpeg")
    assert (run(svc, job_id, Stub([]))["error"]["code"], reads_today()) == ("bad_photo", 0)


def test_worker_start_failure_gives_the_slot_back(svc: Services) -> None:
    scan_id = new_scan()
    plan = upload(svc, scan_id, "plan", make_jpeg(100, 80))
    svc.lambdas.fail = True  # type: ignore[attr-defined]
    status, out, _ = call(event("POST", f"/api/import/scans/{scan_id}/plan-read", claims=USER, body={"photoId": plan}))
    assert (status, out["error"]["code"]) == (503, "worker_unavailable")
    assert reads_today() == 0
    # The job is stored failed with its reason, not left queued.
    job_id = next(iter(_job_ids(svc)))
    assert svc.imports.get_job(job_id)["error"]["code"] == "worker_unavailable"  # type: ignore[index]


def _job_ids(svc: Services) -> list[str]:
    items = svc.imports._db.scan(TableName=TABLE)["Items"]
    return [i["pk"]["S"].removeprefix("JOB#") for i in items if i["pk"]["S"].startswith("JOB#")]


def test_a_job_that_lost_its_worker_fails_and_gives_the_slot_back(svc: Services, clock: Any) -> None:
    job_id = start_plan(svc, new_scan())
    clock.advance(limits.JOB_STALE_SECONDS - 1)
    _, body, _ = call(event("GET", f"/api/import/jobs/{job_id}", claims=USER))
    assert body["job"]["status"] == "queued" and reads_today() == 1
    clock.advance(1)
    _, body, _ = call(event("GET", f"/api/import/jobs/{job_id}", claims=USER))
    assert (body["job"]["status"], body["job"]["error"]["code"]) == ("failed", "worker_timeout")
    assert reads_today() == 0
    call(event("GET", f"/api/import/jobs/{job_id}", claims=USER))
    assert reads_today() == 0  # given back once
    # A late worker does nothing with it.
    stub = Stub([tool_answer("submit_plan", plan_data())])
    assert run(svc, job_id, stub)["status"] == "failed" and stub.calls == []


def test_a_running_job_that_lost_its_worker_keeps_its_slot(svc: Services, clock: Any) -> None:
    """Lambda stopped the worker mid-read: it may already have called the model, so the read stays counted."""
    job_id = start_plan(svc, new_scan())
    job = svc.imports.get_job(job_id)
    assert job is not None
    job["status"] = "running"
    assert svc.imports.save_job(job, expect="queued")
    clock.advance(limits.JOB_STALE_SECONDS)
    _, body, _ = call(event("GET", f"/api/import/jobs/{job_id}", claims=USER))
    assert (body["job"]["status"], body["job"]["error"]["code"]) == ("failed", "worker_timeout")
    assert reads_today() == 1


def test_a_slot_given_back_on_a_new_day_stays_on_its_own_day(svc: Services, clock: Any) -> None:
    """A read started just before midnight that fails after it gives back yesterday's slot, not today's."""
    clock.advance(86400 - (clock.now() % 86400) - 10)
    job_id = start_plan(svc, new_scan())
    clock.advance(20)
    run(svc, start_plan(svc, new_scan()), Stub([tool_answer("submit_plan", plan_data())]))
    assert reads_today() == 1
    run(svc, job_id, Stub([denied()]))
    assert reads_today() == 1


def test_upload_urls_are_presigned_for_jpeg_and_exact_size(svc: Services) -> None:
    scan_id = new_scan()
    status, body, _ = call(
        event(
            "POST",
            f"/api/import/scans/{scan_id}/uploads",
            claims=USER,
            body={"files": [{"kind": "plan", "bytes": 4000}, {"kind": "photo", "bytes": 3000}]},
        )
    )
    assert status == 200
    first = body["uploads"][0]
    assert first["method"] == "PUT" and first["headers"] == {"Content-Type": "image/jpeg"}
    url = urlparse(first["url"])
    assert url.netloc == f"{IMPORT_BUCKET}.s3.eu-north-1.amazonaws.com"
    assert url.path == f"/scans/{scan_id}/plan/{first['photoId']}.jpg"
    q = parse_qs(url.query)
    assert q["X-Amz-SignedHeaders"] == ["content-length;content-type;host"]
    assert q["X-Amz-Expires"] == ["600"]
    assert urlparse(body["uploads"][1]["url"]).path.startswith(f"/scans/{scan_id}/photo/")
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert (scan["scan"]["plans"], scan["scan"]["photos"]) == (1, 1)


def test_upload_limits(svc: Services) -> None:
    scan_id = new_scan()
    path = f"/api/import/scans/{scan_id}/uploads"
    too_big = {"files": [{"kind": "photo", "bytes": limits.MAX_UPLOAD_BYTES + 1}]}
    status, body, _ = call(event("POST", path, claims=USER, body=too_big))
    assert (status, body["error"]["code"]) == (413, "too_large")
    status, body, _ = call(event("POST", path, claims=USER, body={"files": [{"kind": "video", "bytes": 10}]}))
    assert (status, body["error"]["code"]) == (400, "invalid_request")
    ten = {"files": [{"kind": "photo", "bytes": 100}] * 10}
    for _ in range(limits.PHOTOS_PER_SCAN // 10):
        assert call(event("POST", path, claims=USER, body=ten))[0] == 200
    status, body, _ = call(event("POST", path, claims=USER, body={"files": [{"kind": "photo", "bytes": 100}]}))
    assert (status, body["error"]["code"]) == (429, "photo_limit")
    three = {"files": [{"kind": "plan", "bytes": 100}] * 3}
    assert call(event("POST", path, claims=USER, body=three))[0] == 200
    status, body, _ = call(event("POST", path, claims=USER, body={"files": [{"kind": "plan", "bytes": 100}]}))
    assert (status, body["error"]["code"]) == (429, "plan_limit")
    status, body, _ = call(event("POST", "/api/import/scans/s_0123456789abcdef/uploads", claims=USER, body=ten))
    assert (status, body["error"]["code"]) == (404, "no_scan")


def test_plan_and_photo_limits_do_not_leak_when_one_fails(svc: Services) -> None:
    scan_id = new_scan()
    path = f"/api/import/scans/{scan_id}/uploads"
    for _ in range(limits.PHOTOS_PER_SCAN // 10):
        call(event("POST", path, claims=USER, body={"files": [{"kind": "photo", "bytes": 100}] * 10}))
    status, _, _ = call(
        event(
            "POST", path, claims=USER, body={"files": [{"kind": "plan", "bytes": 100}, {"kind": "photo", "bytes": 1}]}
        )
    )
    assert status == 429
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert scan["scan"]["plans"] == 0  # given back


# ---- plan read --------------------------------------------------------------------------------------------
def test_plan_read_needs_the_upload(svc: Services) -> None:
    scan_id = new_scan()
    plan = upload(svc, scan_id, "plan", make_jpeg(1000, 800))
    body = {"photoId": plan, "scale": {"pxLength": 500, "cm": 500}}
    path = f"/api/import/scans/{scan_id}/plan-read"
    status, out, _ = call(event("POST", path, claims=USER, body={**body, "photoId": "p_0123456789abcdef"}))
    assert (status, out["error"]["code"]) == (404, "no_photo")
    status, out, _ = call(event("POST", path, claims=USER, body={**body, "scale": {"pxLength": 0, "cm": 500}}))
    assert (status, out["error"]["code"]) == (400, "invalid_request")
    status, out, _ = call(event("POST", path, claims=USER, body=body))
    assert status == 202
    job = out["job"]
    assert (job["status"], job["type"], job["result"]) == ("queued", "plan", None)
    inv = svc.lambdas.invocations  # type: ignore[attr-defined]
    assert inv == [
        {"FunctionName": "home-app-import", "InvocationType": "Event", "Payload": {"importJobId": job["id"]}}
    ]


def test_three_plan_reads_per_scan(svc: Services) -> None:
    scan_id = new_scan()
    for _ in range(3):
        start_plan(svc, scan_id)
    plan = upload(svc, scan_id, "photo", make_jpeg(10, 10))  # any uploaded key; the limit is checked first
    path = f"/api/import/scans/{scan_id}/plan-read"
    status, out, _ = call(event("POST", path, claims=USER, body={"photoId": plan, "scale": {"pxLength": 5, "cm": 5}}))
    assert status in (404, 429)
    uploaded = svc.photos.list_keys(f"scans/{scan_id}/plan/")
    plan_id = uploaded[0].rsplit("/", 1)[1].removesuffix(".jpg")
    status, out, _ = call(
        event("POST", path, claims=USER, body={"photoId": plan_id, "scale": {"pxLength": 5, "cm": 5}})
    )
    assert (status, out["error"]["code"]) == (429, "plan_read_limit")


def test_worker_unavailable_gives_the_plan_read_back(svc: Services) -> None:
    scan_id = new_scan()
    plan = upload(svc, scan_id, "plan", make_jpeg(100, 80))
    svc.lambdas.fail = True  # type: ignore[attr-defined]
    path = f"/api/import/scans/{scan_id}/plan-read"
    status, out, _ = call(event("POST", path, claims=USER, body={"photoId": plan, "scale": {"pxLength": 5, "cm": 5}}))
    assert (status, out["error"]["code"]) == (503, "worker_unavailable")
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert scan["scan"]["planReads"] == 0


def test_plan_read_success_is_validated_clamped_and_in_cm(svc: Services) -> None:
    scan_id = new_scan()
    job_id = start_plan(svc, scan_id)
    stub = Stub([tool_answer("submit_plan", plan_data())])
    job = run(svc, job_id, stub)
    assert job["status"] == "done", job
    assert (job["model"], job["attempts"]) == (FABLE, 1)
    assert job["usage"] == {"inputTokens": 1000, "outputTokens": 200, "calls": 1}
    r = job["result"]
    assert (r["kind"], r["units"], r["image"], r["cmPerPx"]) == ("plan", "cm", {"widthPx": 1000, "heightPx": 800}, 1.0)
    assert [w["id"] for w in r["walls"]] == ["w1", "w2"]
    w1 = r["walls"][0]
    assert (w1["a"], w1["b"], w1["thicknessCm"], w1["outer"]) == ([0.0, 0.0], [1000.0, 0.0], 25.0, True)
    assert w1["openings"] == [
        {"kind": "door", "atCm": 100.0, "widthCm": 90.0},
        {"kind": "window", "atCm": 850.0, "widthCm": 150.0},
    ]
    assert r["walls"][1]["b"] == [1000.0, 800.0]  # x and y clamped to the image
    assert r["walls"][1]["thicknessCm"] == 25.0  # unknown thickness: outer-wall default, marked as such
    assert r["walls"][1]["thicknessDefault"] is True and "thicknessDefault" not in w1
    assert r["rooms"] == [
        {"id": "r1", "name": "Living room", "archetype": "living_room",
         "polygon": [[0.0, 0.0], [600.0, 0.0], [600.0, 450.0], [0.0, 450.0]]}
    ]  # fmt: skip
    codes = {(f["path"], f["code"]) for f in r["flags"]}
    assert ("walls[0].openings[1].atCm", "clamped") in codes
    assert ("walls[0].openings[2]", "dropped") in codes
    assert ("walls[1].b", "clamped") in codes
    assert ("walls[2]", "dropped") in codes
    assert ("rooms[1]", "dropped") in codes
    # The request: Fable 5.2's EU inference profile, images as base64 JPEG, one strict tool, auto tool choice,
    # no Anthropic-only parameters (Bedrock has no server-side fallbacks).
    req = stub.calls[0]
    assert req["model"] == FABLE
    assert req["tools"][0]["strict"] is True and req["tools"][0]["name"] == "submit_plan"
    assert req["tool_choice"] == {"type": "auto"}
    assert req["output_config"] == {"effort": "high"}
    assert "thinking" not in req  # thinking is always on for Fable; an explicit setting would be refused
    assert "fallbacks" not in req and "betas" not in req
    img = req["messages"][0]["content"][0]
    assert img["type"] == "image" and img["source"]["media_type"] == "image/jpeg"
    # Scan totals and the plan file is kept (only room photos are deleted).
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert scan["scan"]["usage"] == {"inputTokens": 1000, "outputTokens": 200, "calls": 1}
    assert len(svc.photos.list_keys(f"scans/{scan_id}/plan/")) == 1


def test_two_validation_failures_get_a_third_try(svc: Services) -> None:
    job_id = start_plan(svc, new_scan())
    stub = Stub(
        [
            tool_answer("submit_plan", {"walls": "nope"}),
            SimpleNamespace(content=[SimpleNamespace(type="text", text="hi")], stop_reason="end_turn", usage=None),
            tool_answer("submit_plan", plan_data(), tokens=(3000, 900)),
        ]
    )
    job = run(svc, job_id, stub)
    assert [c["model"] for c in stub.calls] == [FABLE, FABLE, FABLE]  # Fable for every try, the third one too
    assert (job["status"], job["model"], job["attempts"]) == ("done", FABLE, 3)
    assert job["usage"] == {"inputTokens": 4000, "outputTokens": 1100, "calls": 3}
    retry_text = stub.calls[1]["messages"][0]["content"][-1]["text"]
    assert "could not be used" in retry_text


def test_three_failures_fail_the_job_and_still_record_usage(svc: Services) -> None:
    job_id = start_plan(svc, new_scan())
    bad = [tool_answer("submit_plan", {"walls": []}), tool_answer("submit_plan", {}, stop="max_tokens")]
    stub = Stub([*bad, tool_answer("submit_plan", {}, stop="refusal")])
    job = run(svc, job_id, stub)
    assert job["status"] == "failed"
    assert job["error"]["code"] == "ai_unreadable"
    assert job["result"] is None
    assert job["usage"]["calls"] == 3


def test_api_errors_fail_without_escalating(svc: Services, clock: Any) -> None:
    req = httpx2.Request("POST", BEDROCK)

    def res(status: int) -> httpx2.Response:
        return httpx2.Response(status, request=req)

    cases: list[tuple[Exception, str]] = [
        (denied(), "ai_not_connected"),
        (anthropic.AuthenticationError("signature", response=res(401), body=None), "ai_not_connected"),
        (anthropic.NotFoundError("no such model", response=res(404), body=None), "ai_not_connected"),
        (
            anthropic.BadRequestError("on-demand throughput isn't supported", response=res(400), body=None),
            "ai_unavailable",
        ),
        (anthropic.RateLimitError("ThrottlingException", response=res(429), body=None), "ai_busy"),
        (anthropic.InternalServerError("boom", response=res(503), body=None), "ai_unavailable"),
        (anthropic.APITimeoutError(request=req), "ai_timeout"),
    ]
    for exc, code in cases:
        clock.advance(86400)  # the AI is on again
        job_id = start_plan(svc, new_scan())
        stub = Stub([exc])
        job = run(svc, job_id, stub)
        assert (job["status"], job["error"]["code"], len(stub.calls)) == ("failed", code, 1), exc


def test_no_time_left_fails_without_calling(svc: Services) -> None:
    job_id = start_plan(svc, new_scan())
    stub = Stub([])
    job = run(svc, job_id, stub, seconds=30)
    assert (job["status"], job["error"]["code"], stub.calls) == ("failed", "ai_timeout", [])


def test_call_timeouts_stay_inside_the_worker_limit(svc: Services) -> None:
    job_id = start_plan(svc, new_scan())
    stub = Stub([tool_answer("submit_plan", plan_data())])
    run(svc, job_id, stub, seconds=200)
    assert stub.timeouts[0] * (limits.SDK_MAX_RETRIES + 1) <= 200 - limits.WORKER_RESERVE_SECONDS


def test_model_ids_are_config(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TABLE_NAME", TABLE)
    monkeypatch.setenv("BEDROCK_PRIMARY_MODEL", "eu.anthropic.claude-sonnet-9")
    monkeypatch.setenv("BEDROCK_ESCALATION_MODEL", "eu.anthropic.claude-opus-9")
    settings = Settings.from_env()
    assert (settings.bedrock_primary_model, settings.bedrock_escalation_model) == (
        "eu.anthropic.claude-sonnet-9",
        "eu.anthropic.claude-opus-9",
    )
    monkeypatch.setattr(svc, "settings", settings)
    job_id = start_plan(svc, new_scan())
    bad = tool_answer("submit_plan", {"walls": "nope"})
    stub = Stub([bad, bad, tool_answer("submit_plan", plan_data())])
    job = run(svc, job_id, stub)
    assert [c["model"] for c in stub.calls] == [
        "eu.anthropic.claude-sonnet-9", "eu.anthropic.claude-sonnet-9", "eu.anthropic.claude-opus-9"
    ]  # fmt: skip
    assert job["model"] == "eu.anthropic.claude-opus-9"
    monkeypatch.delenv("BEDROCK_PRIMARY_MODEL")
    monkeypatch.delenv("BEDROCK_ESCALATION_MODEL")
    assert Settings.from_env().bedrock_primary_model == FABLE
    assert Settings.from_env().bedrock_escalation_model == FABLE


def test_default_client_is_bedrock_with_the_lambda_role(monkeypatch: pytest.MonkeyPatch) -> None:
    """No API key: the SDK's Bedrock client signs with the AWS credential chain (the worker's role)."""
    monkeypatch.setenv("AWS_REGION", "eu-north-1")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    client = ai.default_client_factory(42.0)
    assert isinstance(client, anthropic.AnthropicBedrock)
    assert str(client.base_url).rstrip("/") == "https://bedrock-runtime.eu-north-1.amazonaws.com"
    assert (client.aws_region, client.timeout, client.max_retries) == ("eu-north-1", 42.0, limits.SDK_MAX_RETRIES)


def test_job_runs_once(svc: Services) -> None:
    job_id = start_plan(svc, new_scan())
    stub = Stub([tool_answer("submit_plan", plan_data())])
    run(svc, job_id, stub)
    run(svc, job_id, stub)  # a duplicate async delivery
    assert len(stub.calls) == 1


def test_worker_handler(svc: Services, monkeypatch: pytest.MonkeyPatch) -> None:
    job_id = start_plan(svc, new_scan())
    stub = Stub([tool_answer("submit_plan", plan_data())])
    monkeypatch.setattr(worker, "client_factory", stub.factory)

    class WorkerCtx(Ctx):
        function_name = "home-app-import"

        def get_remaining_time_in_millis(self) -> int:
            return 290_000

    assert worker.handler({"importJobId": job_id}, WorkerCtx()) == {"ok": True}  # type: ignore[arg-type]
    assert worker.handler({"importJobId": 5}, WorkerCtx()) == {"ok": False}  # type: ignore[arg-type]
    _, body, _ = call(event("GET", f"/api/import/jobs/{job_id}", claims=USER))
    assert body["job"]["status"] == "done"
    status, body, _ = call(event("GET", "/api/import/jobs/j_0123456789abcdef", claims=USER))
    assert (status, body["error"]["code"]) == (404, "no_job")


# ---- room read ------------------------------------------------------------------------------------------
def start_room(svc: Services, scan_id: str, count: int = 2) -> tuple[str, list[str]]:
    ids = [upload(svc, scan_id, "photo", make_jpeg(800, 600, filler=i)) for i in range(count)]
    status, body, _ = call(
        event(
            "POST",
            f"/api/import/scans/{scan_id}/room-read",
            claims=USER,
            body={"room": ROOM, "ceilingCm": 250, "photoIds": ids},
        )
    )
    assert status == 202, body
    return str(body["job"]["id"]), ids


def test_room_read_validation(svc: Services) -> None:
    scan_id = new_scan()
    path = f"/api/import/scans/{scan_id}/room-read"
    too_many = [f"p_{i:016x}" for i in range(limits.PHOTOS_PER_ROOM_READ + 1)]
    for body in [
        {"room": ROOM, "photoIds": []},
        {"room": ROOM, "photoIds": too_many},
        {"room": ROOM, "photoIds": ["p_0000000000000001", "p_0000000000000001"]},
        {"room": {**ROOM, "polygon": [[0, 0], [1, 0], [0, 1]]}, "photoIds": ["p_0000000000000001"]},
        {"room": {**ROOM, "archetype": "dungeon"}, "photoIds": ["p_0000000000000001"]},
        {"room": ROOM, "ceilingCm": 50, "photoIds": ["p_0000000000000001"]},
        {"room": ROOM, "photoIds": ["../../etc/passwd"]},
    ]:
        status, out, _ = call(event("POST", path, claims=USER, body=body))
        assert (status, out["error"]["code"]) == (400, "invalid_request"), body
    status, out, _ = call(event("POST", path, claims=USER, body={"room": ROOM, "photoIds": ["p_0000000000000001"]}))
    assert (status, out["error"]["code"]) == (404, "no_photo")


def test_room_read_clamps_maps_and_deletes_photos(svc: Services) -> None:
    scan_id = new_scan()
    job_id, _ = start_room(svc, scan_id)
    stub = Stub([tool_answer("submit_room", room_data())])
    job = run(svc, job_id, stub)
    assert job["status"] == "done", job
    r = job["result"]
    assert (r["kind"], r["units"], r["roomId"]) == ("room", "cm", "r1")
    bed, wardrobe = r["furniture"]
    assert bed == {
        "id": "f1", "kind": "bed", "sizeCm": [180.0, 55.0, 210.0], "position": [210.0, 0.0, 175.0],
        "rotation": 270.0, "color": "#d9d4cc", "material": "fabric", "confidence": 0.8,
    }  # fmt: skip
    assert wardrobe["sizeCm"][0] == 1000.0  # clamped
    x, y, z = wardrobe["position"]
    assert 0 < x < 420 and 0 < z < 350 and y == 0.0  # moved inside the room, onto the floor
    assert (wardrobe["color"], wardrobe["confidence"]) == (None, 1.0)
    assert all(f["kind"] in limits.FURNITURE_KINDS for f in r["furniture"])
    pendant, track, chandelier = r["lamps"]
    assert pendant == {"id": "l1", "kind": "pendant", "position": [210.0, 170.0, 175.0], "confidence": 0.7}
    assert track == {
        "id": "l2", "kind": "track", "position": [100.0, 250.0, 50.0], "rotation": 10.0, "tilt": 90.0,
        "lengthCm": 30.0, "heads": 8, "confidence": 0.5,
    }  # fmt: skip
    assert chandelier["arms"] == 3 and "rotation" not in chandelier
    codes = {(f["path"], f["code"]) for f in r["flags"]}
    assert ("furniture", "dropped") in codes  # the piano: not in the result, so a flag for the whole room
    assert ("furniture[1].position", "outside") in codes
    assert ("furniture[1].sizeCm", "clamped") in codes
    assert ("furniture[1].color", "dropped") in codes
    assert ("lamps[1].lengthCm", "clamped") in codes
    assert any("piano" in f["message"] for f in r["flags"])
    # Photos are gone as soon as the room is read.
    assert svc.photos.list_keys(f"scans/{scan_id}/photo/") == []
    prompt = stub.calls[0]["messages"][0]["content"][-1]["text"]
    assert "(420, 350)" in prompt and "bedroom" in prompt
    assert len([c for c in stub.calls[0]["messages"][0]["content"] if c["type"] == "image"]) == 2


def test_room_reads_per_scan_are_capped_even_for_the_same_photos(svc: Services) -> None:
    scan_id = new_scan()
    _, ids = start_room(svc, scan_id, count=1)
    path = f"/api/import/scans/{scan_id}/room-read"
    body = {"room": ROOM, "photoIds": ids}
    for _ in range(limits.ROOM_READS_PER_SCAN - 1):  # the same photo, again and again
        status, out, _ = call(event("POST", path, claims=USER, body=body))
        assert status == 202, out
    status, out, _ = call(event("POST", path, claims=USER, body=body))
    assert (status, out["error"]["code"]) == (429, "room_read_limit")
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert scan["scan"]["roomReads"] == limits.ROOM_READS_PER_SCAN


def test_worker_unavailable_gives_the_room_read_back(svc: Services) -> None:
    scan_id = new_scan()
    photo = upload(svc, scan_id, "photo", make_jpeg(100, 80))
    svc.lambdas.fail = True  # type: ignore[attr-defined]
    path = f"/api/import/scans/{scan_id}/room-read"
    status, out, _ = call(event("POST", path, claims=USER, body={"room": ROOM, "photoIds": [photo]}))
    assert (status, out["error"]["code"]) == (503, "worker_unavailable")
    _, scan, _ = call(event("GET", f"/api/import/scans/{scan_id}", claims=USER))
    assert scan["scan"]["roomReads"] == 0


def test_room_flags_use_the_result_index_when_an_earlier_item_is_left_out() -> None:
    data = room_data()
    piano, bed = data["furniture"][2], {**data["furniture"][0], "x_cm": 900}  # the bed is outside the room
    track = data["lamps"][1]
    raw = proposals.RawRoom.model_validate(
        {"furniture": [piano, bed], "lamps": [track] * (proposals.MAX_LAMPS_PER_ROOM + 1), "notes": ""}
    )
    r = proposals.room_proposal(raw, "r1", ROOM["polygon"], 250.0)
    assert [f["kind"] for f in r["furniture"]] == ["bed"]
    by_path: dict[str, list[str]] = {}
    for f in r["flags"]:
        by_path.setdefault(f["path"], []).append(f["code"])
    assert by_path["furniture"] == ["dropped"]  # the piano, shown for the whole room
    assert by_path["furniture[0].position"] == ["outside"]  # next to the bed, which is result item 0
    assert "furniture[1].position" not in by_path
    assert by_path["lamps"] == ["dropped"]  # the 41st lamp
    assert len(r["lamps"]) == proposals.MAX_LAMPS_PER_ROOM
    assert all(p.startswith(("furniture", "lamps")) for p in by_path)
    assert not any(p.startswith(f"lamps[{proposals.MAX_LAMPS_PER_ROOM}]") for p in by_path)


def test_failed_room_read_keeps_photos_for_a_retry(svc: Services) -> None:
    scan_id = new_scan()
    job_id, _ = start_room(svc, scan_id, count=1)
    bad = tool_answer("submit_room", {"furniture": 1})
    run(svc, job_id, Stub([bad, bad, bad]))
    assert len(svc.photos.list_keys(f"scans/{scan_id}/photo/")) == 1


def test_missing_photo_at_run_time(svc: Services) -> None:
    scan_id = new_scan()
    job_id, ids = start_room(svc, scan_id, count=1)
    svc.photos.delete([photos.key(scan_id, "photo", ids[0])])
    job = run(svc, job_id, Stub([]))
    assert (job["status"], job["error"]["code"]) == ("failed", "no_photo")


# ---- deleting, underlay ------------------------------------------------------------------------------------
def test_delete_photos_and_plan(svc: Services) -> None:
    scan_id = new_scan()
    upload(svc, scan_id, "photo", make_jpeg(10, 10))
    upload(svc, scan_id, "photo", make_jpeg(10, 10))
    upload(svc, scan_id, "plan", make_jpeg(10, 10))
    status, body, _ = call(event("DELETE", f"/api/import/scans/{scan_id}/photos", claims=USER))
    assert (status, body) == (200, {"deleted": 2})
    assert len(svc.photos.list_keys(f"scans/{scan_id}/")) == 1
    status, body, _ = call(
        event("DELETE", f"/api/import/scans/{scan_id}/photos", claims=USER, query={"includePlan": "true"})
    )
    assert (status, body) == (200, {"deleted": 1})
    assert svc.photos.list_keys(f"scans/{scan_id}/") == []


def test_underlay_keep_show_delete(svc: Services) -> None:
    scan_id = new_scan()
    plan = upload(svc, scan_id, "plan", make_jpeg(2048, 1448))
    status, body, _ = call(
        event("PUT", "/api/import/underlay", claims=USER, body={"scanId": scan_id, "photoId": plan, "cmPerPx": 0.66})
    )
    assert status == 200, body
    u = body["underlay"]
    assert (u["widthPx"], u["heightPx"], u["cmPerPx"]) == (2048, 1448, 0.66)
    assert urlparse(u["url"]).path == "/underlay/plan.jpg"
    assert svc.photos.size("underlay/plan.jpg") is not None
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    assert over["underlay"]["widthPx"] == 2048
    # Deleting the scan's files leaves the kept copy alone.
    call(event("DELETE", f"/api/import/scans/{scan_id}/photos", claims=USER, query={"includePlan": "true"}))
    assert svc.photos.size("underlay/plan.jpg") is not None
    status, body, _ = call(event("DELETE", "/api/import/underlay", claims=USER))
    assert (status, body) == (200, {"ok": True})
    assert svc.photos.size("underlay/plan.jpg") is None
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    assert over["underlay"] is None


def test_underlay_refuses_a_non_jpeg(svc: Services) -> None:
    scan_id = new_scan()
    plan = upload(svc, scan_id, "plan", b"GIF89a not a jpeg")
    status, body, _ = call(
        event("PUT", "/api/import/underlay", claims=USER, body={"scanId": scan_id, "photoId": plan, "cmPerPx": 1})
    )
    assert (status, body["error"]["code"]) == (400, "not_jpeg")


# ---- request details in SDK errors never leak ------------------------------------------------------------
def test_error_text_never_logged_stored_or_returned(
    svc: Services,
    aws: dict[str, Any],
    clock: Any,
    capsys: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    # botocore's own DEBUG wire dump is off in Lambda (POWERTOOLS_LOG_LEVEL=INFO) and would show signed headers.
    caplog.set_level(logging.INFO, logger="botocore")
    req = httpx2.Request("POST", BEDROCK, headers={"x-amz-security-token": SECRET})
    scan_id = new_scan()
    answers: list[Any] = [
        tool_answer("submit_plan", plan_data()),
        denied(f"User is not authorized to perform bedrock:InvokeModel ({SECRET})"),
        tool_answer("submit_plan", {"bad": SECRET}),
        tool_answer("submit_plan", {"bad": SECRET}),
        anthropic.APIConnectionError(message=f"failed {SECRET}", request=req),
        RuntimeError(f"unexpected {SECRET}"),
    ]
    stub = Stub(answers)
    responses = []
    for _ in range(4):
        clock.advance(limits.AI_OFF_RECHECK_SECONDS)  # past the "not switched on" pause after the 403
        job_id = start_plan(svc, scan_id) if len(responses) < 3 else start_plan(svc, new_scan())
        responses.append(run(svc, job_id, stub))
    # The unexpected error is logged with where it happened: its message must not appear either.
    assert [r["status"] for r in responses] == ["done", "failed", "failed", "failed"]
    out = capsys.readouterr()
    logs = out.out + out.err + caplog.text
    assert "ai call failed" in logs and "import job failed" in logs
    assert SECRET not in logs
    assert SECRET not in json.dumps(responses)
    for item in aws["ddb"].scan(TableName=TABLE)["Items"]:
        assert SECRET not in json.dumps(item, default=str)
    _, over, _ = call(event("GET", "/api/import", claims=USER))
    assert SECRET not in json.dumps(over)


# ---- units ----------------------------------------------------------------------------------------------
def test_jpeg_size() -> None:
    assert jpeg_size(make_jpeg(2048, 1448)) == (2048, 1448)
    assert jpeg_size(b"\x89PNG\r\n") is None
    assert jpeg_size(b"\xff\xd8\xff\xda\x00\x02") is None
    assert jpeg_size(make_jpeg(1, 1)[:24]) is None


def test_resized_size_matches_the_api() -> None:
    assert proposals.resized_size(2048, 1536) == (2048, 1536)  # fits: 74 x 55 = 4070 tokens
    w, h = proposals.resized_size(2048, 2048)
    assert w == h and (w + 27) // 28 * ((h + 27) // 28) <= 4784


def test_plan_coordinates_scale_back_from_a_resized_image() -> None:
    w, _ = proposals.resized_size(2048, 2048)
    raw = proposals.RawPlan.model_validate(
        {
            "walls": [{"ax": 0, "ay": 0, "bx": w, "by": 0, "outer": True, "thickness_px": None, "openings": []}],
            "rooms": [],
            "notes": "",
        }
    )
    result = proposals.plan_proposal(raw, 2048, 2048, 0.5)
    assert result["walls"][0]["b"] == [1024.0, 0.0]


def _strict_ok(schema: dict[str, Any], path: str = "$") -> None:
    if schema.get("type") == "object" or "properties" in schema:
        assert schema["additionalProperties"] is False, path
        assert sorted(schema["required"]) == sorted(schema["properties"]), path
        for name, sub in schema["properties"].items():
            _strict_ok(sub, f"{path}.{name}")
    if "items" in schema:
        _strict_ok(schema["items"], f"{path}[]")
    for i, option in enumerate(schema.get("anyOf", [])):
        _strict_ok(option, f"{path}|{i}")
    if "enum" in schema:
        # Bedrock refuses the whole tool when an enum value is not of the declared type: a type list like
        # ["string", "null"] next to an enum is checked against the first type only, so None is refused.
        # A nullable enum must be anyOf [enum of strings, null].
        assert schema.get("type") == "string", f"{path}: an enum must be a plain string type"
        assert all(isinstance(v, str) for v in schema["enum"]), f"{path}: enum values must be strings"
    for banned in ("minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems"):
        assert banned not in schema, f"{path}: {banned}"


def test_tool_schemas_are_strict() -> None:
    for tool in (proposals.PLAN_TOOL, proposals.ROOM_TOOL):
        assert tool["strict"] is True
        _strict_ok(tool["input_schema"])
    kinds = proposals.ROOM_TOOL["input_schema"]["properties"]["lamps"]["items"]["properties"]["kind"]["enum"]
    assert len(kinds) == 11


def test_catalog_matches_the_web() -> None:
    from pathlib import Path

    catalog = (Path(__file__).parents[2] / "web/src/lib/catalog.ts").read_text()
    section = catalog.split("FURNITURE_CATALOG")[1].split("];")[0]
    web_kinds = [part.split("'")[0] for part in section.split("kind: '")[1:]]
    assert tuple(web_kinds) == limits.FURNITURE_KINDS


def test_usage_counts_cache_tokens() -> None:
    u = Usage()
    u.add(SimpleNamespace(input_tokens=10, cache_creation_input_tokens=5, cache_read_input_tokens=7, output_tokens=3))
    u.add(None)
    assert u.as_dict() == {"inputTokens": 22, "outputTokens": 3, "calls": 2}


# ---- Claude Fable 5.2, its limits, the room prompt and wall snapping ---------------------------------------
def test_fable_at_high_effort_with_room_for_it() -> None:
    assert limits.PRIMARY_MODEL == limits.ESCALATION_MODEL == FABLE
    assert limits.model_plan() == (FABLE, FABLE, FABLE)
    assert limits.EFFORT == "high"
    assert limits.CALL_TIMEOUT_SECONDS == 300.0
    assert limits.SDK_MAX_RETRIES == 1
    assert limits.PHOTOS_PER_ROOM_READ == 150 <= limits.PHOTOS_PER_SCAN == 1000
    assert limits.IMAGES_PER_CALL == 100  # Claude's most images in one request: more go in passes
    assert limits.MAX_OUTPUT_TOKENS == 24_000
    assert limits.ROOM_READS_PER_SCAN == 30
    # A fresh worker: one call and its SDK retry, at the longest, still end before the worker's 900 s.
    tries = limits.SDK_MAX_RETRIES + 1
    per_call = min(limits.CALL_TIMEOUT_SECONDS, (900 - limits.WORKER_RESERVE_SECONDS) / tries)
    assert per_call == 300 and per_call * tries <= 900 - limits.WORKER_RESERVE_SECONDS
    # A read in two passes: each pass gets half the time, a call of it about 220 s.
    assert (900 - limits.WORKER_RESERVE_SECONDS) / 2 / tries == 220
    # The worker Lambda stops at 900 s (infra/import.tf); a job is only called stale after that.
    assert limits.JOB_STALE_SECONDS == 960 > 900
    for kind in ("mirror", "shower", "cabinet", "shelf", "washing_machine"):
        assert kind in limits.FURNITURE_KINDS
    kinds = limits.FURNITURE_KINDS
    assert kinds.index("toilet") + 1 == kinds.index("mirror") and kinds.index("washing_machine") + 1 == kinds.index(
        "rug"
    )
    enum = proposals.ROOM_TOOL["input_schema"]["properties"]["furniture"]["items"]["properties"]["kind"]["enum"]
    assert enum == [*kinds, "other"]


def test_room_read_takes_up_to_150_photos(svc: Services) -> None:
    scan_id = new_scan()
    _, photo_ids = start_room(svc, scan_id, count=limits.PHOTOS_PER_ROOM_READ)
    assert len(photo_ids) == 150
    body = {"room": ROOM, "ceilingCm": 250, "photoIds": [*photo_ids, "p_00000000000000ff"]}
    status, _, _ = call(event("POST", f"/api/import/scans/{scan_id}/room-read", claims=USER, body=body))
    assert status == 400  # 151 photos


def test_reads_above_a_hundred_photos_are_dealt_out_into_passes() -> None:
    assert ai.passes(0) == [[]]
    assert ai.passes(1) == [[0]]
    assert ai.passes(limits.IMAGES_PER_CALL) == [list(range(100))]  # as one request, exactly as before
    two = ai.passes(limits.IMAGES_PER_CALL + 1)
    assert [len(p) for p in two] == [51, 50] and two[0][:3] == [0, 2, 4] and two[1][:3] == [1, 3, 5]
    full = ai.passes(limits.PHOTOS_PER_ROOM_READ)
    assert [len(p) for p in full] == [75, 75]
    assert sorted(i for p in full for i in p) == list(range(150))  # every photo once
    assert all(len(p) <= limits.IMAGES_PER_CALL for n in range(1, 401) for p in ai.passes(n))


def test_a_later_pass_gets_the_answer_so_far() -> None:
    raw = proposals.RawRoom.model_validate({**room_data(), "confidence": 0.6})
    text = ai.refine_prompt(raw, 75, 74)
    assert "You already looked at 75 other photos" in text and "these 74 photos" in text
    sent = json.loads(text.split("\n")[1])  # the earlier answer, as the submit_room fields
    assert proposals.RawRoom.model_validate(sent) == raw
    for rule in ("Keep what they agree with", "Correct what they clearly show differently", "Add what only they show",
                 "Remove a piece only when", "one object", "give every field in full", "neither set"):  # fmt: skip
        assert rule in text, rule


def test_room_prompt_asks_for_the_built_ins_and_how_to_measure() -> None:
    prompt = ai.room_prompt("Hall", "hallway", ROOM["polygon"], 250, 10).lower()
    assert "list it once" in prompt  # one room from several spots
    for word in ("wardrobe", "gap", "ceiling", "cabinet", "shelf", "marble", "mirror", "reflect", "shower",
                 "glass", "washing machine", "sink", "toilet", "bathtub", "door", "counter", "tiles"):  # fmt: skip
        assert word in prompt, word
    assert "never stretch it to the ceiling" in prompt
    assert "0 = +y" in prompt and "90 = +x" in prompt and "counter-clockwise" in prompt
    assert "elevation_cm" in prompt and "never invent" in prompt
    assert "(420, 350)" in prompt and "250 cm" in prompt


def _one(kind: str, x: float, z: float, rotation: float, depth: float = 60.0) -> dict[str, Any]:
    item = {"kind": kind, "label": kind, "width_cm": 120, "height_cm": 200, "depth_cm": depth, "x_cm": x,
            "z_cm": z, "elevation_cm": 0, "rotation_deg": rotation, "color": None, "material": None,
            "confidence": 0.9}  # fmt: skip
    raw = proposals.RawRoom.model_validate({"furniture": [item], "lamps": [], "notes": ""})
    out = proposals.room_proposal(raw, "r1", ROOM["polygon"], 250.0)["furniture"][0]
    assert isinstance(out, dict)
    return out


def test_front_follows_the_engine() -> None:
    # The engine turns furniture by rotation.y = rotation and its front is local +z (build.ts facingOf):
    # 0 faces +z (down the plan), 90 faces +x.
    assert proposals._front(0) == pytest.approx((0.0, 1.0))
    assert proposals._front(90) == pytest.approx((1.0, 0.0))
    assert proposals._front(180) == pytest.approx((0.0, -1.0))
    assert proposals._front(270) == pytest.approx((-1.0, 0.0))


def test_a_wardrobe_just_off_the_wall_snaps_flush() -> None:
    # Against the wall at z = 0, facing +z (0): its back is 8 cm off the wall.
    w = _one("wardrobe", 200, 38, 0)
    assert w["position"] == [200.0, 0.0, 30.0] and w["rotation"] == 0.0
    # Against the wall at x = 420, facing -x (270), 3° off and its back 5 cm into the wall: flush and square.
    w = _one("wardrobe", 395, 100, 267)
    assert w["position"] == [390.0, 0.0, 100.0] and w["rotation"] == 270.0
    # A mirror 3 cm deep on the wall at z = 350, facing -z (180).
    m = _one("mirror", 100, 340, 180, depth=3)
    assert m["position"] == [100.0, 0.0, 348.5] and m["rotation"] == 180.0


def test_a_bed_and_a_desk_get_their_wall_side_on_the_wall() -> None:
    # The engine draws a bed's headboard and a desk's screen at local +z. A bed against the wall at z = 0 with
    # its foot facing +z (0, as the AI reads it) snaps flush and is turned half round, so the headboard is on
    # the wall.
    bed = _one("bed", 200, 110, 0, depth=210)
    assert bed["position"] == [200.0, 0.0, 105.0] and bed["rotation"] == 180.0
    desk = _one("desk", 200, 40, 0, depth=70)
    assert desk["position"] == [200.0, 0.0, 35.0] and desk["rotation"] == 180.0


def test_items_far_from_a_wall_free_standing_or_turned_stay() -> None:
    assert _one("wardrobe", 200, 70, 0)["position"] == [200.0, 0.0, 70.0]  # back 40 cm off the wall
    rug = _one("rug", 200, 38, 0)
    assert (rug["position"], rug["rotation"]) == ([200.0, 0.0, 38.0], 0.0)  # rugs are never moved
    turned = _one("wardrobe", 200, 30, 45)  # 45° to the wall
    assert (turned["position"], turned["rotation"]) == ([200.0, 0.0, 30.0], 45.0)
    backwards = _one("wardrobe", 200, 38, 180)  # facing the wall, not out of it
    assert (backwards["position"], backwards["rotation"]) == ([200.0, 0.0, 38.0], 180.0)


# ---- the room check (docs/ROOM-PHOTOS.md "Validation and clamping") ------------------------------------------------
def _raw_room(**check: Any) -> proposals.RawRoom:
    return proposals.RawRoom.model_validate(
        {
            "furniture": [],
            "lamps": [],
            "notes": "",
            "confidence": 0.9,
            "missing": [],
            "walls": [],
            "corners": [],
            "features": [],
            **check,
        }
    )


def _wall(n: int, status: str = "matches", seen: float | None = None, conf: float = 0.9) -> dict[str, Any]:
    return {"wall_number": n, "status": status, "seen_length_cm": seen, "confidence": conf, "reason": " tiles  "}


def _corner(n: int, status: str = "matches", seen: float | None = None, conf: float = 0.9) -> dict[str, Any]:
    return {"corner_number": n, "status": status, "seen_angle_deg": seen, "confidence": conf}


L_ROOM = [[0, 0], [600, 0], [600, 300], [300, 300], [300, 500], [0, 500]]  # an L: one corner of 270


def _check(raw: proposals.RawRoom, poly: list[list[float]] | None = None, openings: Any = None) -> Any:
    r = proposals.room_proposal(raw, "r1", poly or ROOM["polygon"], 250.0, openings or [])
    return r["check"], [(f["path"], f["message"]) for f in r["flags"]]


def test_room_check_walls_match_or_get_a_suggestion() -> None:
    check, flags = _check(_raw_room(walls=[_wall(1), _wall(2, "different", 362.4), _wall(3)]))
    assert [w["planCm"] for w in check["walls"]] == [420.0, 350.0, 420.0, 350.0]
    assert check["walls"][0] == {"wall": 0, "planCm": 420.0, "status": "matches", "seenCm": None, "suggestCm": None,
                                 "confidence": 0.9, "reason": "tiles"}  # fmt: skip
    assert check["walls"][1]["seenCm"] == 362.0 and check["walls"][1]["suggestCm"] == 362.0  # 12 cm off: suggested
    assert check["walls"][3]["status"] == "not_seen" and not flags
    # Its opposite wall says, as surely, that it matches: not suggested.
    check, flags = _check(_raw_room(walls=[_wall(2, "different", 362.4), _wall(4, conf=0.95)]))
    assert check["walls"][1]["suggestCm"] is None and ("walls[1]", proposals.DISAGREE) in flags
    check, _ = _check(_raw_room(walls=[_wall(2, "different", 362.4), _wall(4, "different", 360)]))
    assert check["walls"][1]["suggestCm"] == check["walls"][3]["suggestCm"] == 361.0  # a rectangle: averaged


def test_room_check_rectangle_walls_that_disagree() -> None:
    raw = _raw_room(walls=[_wall(1, "different", 440, 0.7), _wall(3, "different", 400, 0.95)])
    check, flags = _check(raw)
    assert check["walls"][0]["suggestCm"] is None and check["walls"][2]["suggestCm"] == 400.0
    assert ("walls[0]", proposals.DISAGREE) in flags


def test_room_check_never_suggests_unsure_or_wild_changes() -> None:
    raw = _raw_room(
        walls=[
            _wall(1, "different", 900),
            _wall(2, "different", 340, conf=0.5),
            _wall(3, "different", 301),
            _wall(4, "different", 2),
        ]
    )
    check, flags = _check(raw, poly=L_ROOM)
    assert check["walls"][0]["seenCm"] == 900.0 and check["walls"][0]["suggestCm"] is None  # 3 m off on 6 m: no
    assert ("walls[0]", proposals.NOT_SURE) in flags
    assert check["walls"][1]["suggestCm"] is None and ("walls[1]", proposals.NOT_SURE) in flags  # not sure enough
    assert check["walls"][2]["suggestCm"] is None and not any(p == "walls[2]" for p, _ in flags)  # 1 cm: matches
    assert check["walls"][3]["seenCm"] == proposals.MIN_WALL_CM  # clamped
    assert [w["status"] for w in check["walls"][4:]] == ["not_seen", "not_seen"]  # no entry: not seen
    assert len(check["walls"]) == 6 and len(check["corners"]) == 6


def test_room_check_drops_wall_numbers_out_of_range_and_twice() -> None:
    raw = _raw_room(walls=[_wall(0), _wall(5), _wall(2, "different", 370), _wall(2, "different", 330)])
    check, flags = _check(raw)
    assert [w["status"] for w in check["walls"]] == ["not_seen", "different", "not_seen", "not_seen"]
    assert check["walls"][1]["seenCm"] == 370.0
    assert sum(1 for p, _ in flags if p == "walls") == 3


def test_room_check_corners() -> None:
    angles = proposals.room_proposal(_raw_room(), "r1", L_ROOM, 250.0)["check"]["corners"]
    assert [c["planDeg"] for c in angles] == [90.0, 90.0, 90.0, 270.0, 90.0, 90.0]
    assert [
        c["planDeg"] for c in proposals.room_proposal(_raw_room(), "r1", L_ROOM[::-1], 250.0)["check"]["corners"]
    ] == [90.0, 90.0, 270.0, 90.0, 90.0, 90.0]  # either winding
    raw = _raw_room(corners=[_corner(2, "different", 93), _corner(3, "different", 120), _corner(4, "different", 400)])
    check, flags = _check(raw, poly=L_ROOM)
    assert check["corners"][1]["suggestDeg"] == 93.0
    assert check["corners"][2]["suggestDeg"] is None and ("corners[2]", proposals.NOT_SURE_CORNER) in flags  # 30° off
    assert check["corners"][3]["seenDeg"] == 330.0  # clamped
    # A rectangle: one corner alone is not suggested.
    check, _ = _check(_raw_room(corners=[_corner(1, "different", 93)]))
    assert check["corners"][0]["suggestDeg"] is None and check["corners"][0]["seenDeg"] == 93.0
    check, _ = _check(_raw_room(corners=[_corner(1, "different", 93), _corner(2, "different", 87)]))
    assert [c["suggestDeg"] for c in check["corners"][:2]] == [93.0, 87.0]


def test_room_check_missing_photos_are_deduped_cut_and_numbered() -> None:
    long = "Stand by the window " + "and look carefully " * 20
    items = [{"text": "  Take the  top of the wardrobe. ", "kind": "object", "wall_number": 3, "corner_number": 9},
             {"text": "take the top of the WARDROBE.", "kind": "object", "wall_number": None, "corner_number": None},
             {"text": "   ", "kind": "wall", "wall_number": 1, "corner_number": None},
             {"text": long, "kind": "window", "wall_number": 7, "corner_number": 2}]  # fmt: skip
    items += [{"text": f"Photo {i}", "kind": "closeup", "wall_number": None, "corner_number": None} for i in range(9)]
    check, flags = _check(_raw_room(missing=items, confidence=1.7))
    missing = check["missing"]
    assert len(missing) == proposals.MAX_MISSING == 8
    assert missing[0] == {"id": "m1", "text": "Take the top of the wardrobe.", "kind": "object", "wall": 2,
                          "corner": None}  # fmt: skip
    assert missing[1]["text"].startswith("Stand by the window") and missing[1]["text"].endswith("…")
    assert len(missing[1]["text"]) <= 160 and (missing[1]["wall"], missing[1]["corner"]) == (None, 1)
    assert [m["id"] for m in missing] == [f"m{i}" for i in range(1, 9)]
    assert any(p == "missing" for p, _ in flags)
    assert check["confidence"] == 1.0
    assert _check(_raw_room(confidence=None))[0]["confidence"] is None


def test_room_check_features_are_clamped_and_mapped_to_the_plan() -> None:
    openings = [{"wall": 0, "kind": "door", "centerCm": 100, "widthCm": 90},
                {"wall": 1, "kind": "window", "centerCm": 175, "widthCm": 120}]  # fmt: skip
    base = {"sill_cm": None, "head_cm": None, "plan_opening": None, "confidence": 0.8}
    feats = [
        {**base, "wall_number": 1, "kind": "door", "center_cm": 120, "width_cm": 90, "head_cm": 500, "sill_cm": 4,
         "plan_opening": 1},
        {**base, "wall_number": 2, "kind": "window", "center_cm": 900, "width_cm": 10, "sill_cm": 240,
         "head_cm": 100, "plan_opening": 1},  # wall 2 but names the door on wall 1: not that one
        {**base, "wall_number": 3, "kind": "niche", "center_cm": 50, "width_cm": 40, "plan_opening": 7},
        {**base, "wall_number": 9, "kind": "window", "center_cm": 50, "width_cm": 40},
        {**base, "wall_number": 4, "kind": "window", "center_cm": 50, "width_cm": 40, "confidence": 0.3},
    ]  # fmt: skip
    check, flags = _check(_raw_room(features=feats), openings=openings)
    door, window, niche = check["features"]
    assert door == {"id": "x1", "wall": 0, "kind": "door", "centerCm": 120.0, "widthCm": 90.0, "sillCm": None,
                    "headCm": 250.0, "planOpening": 0, "confidence": 0.8}  # fmt: skip
    assert (window["centerCm"], window["widthCm"], window["sillCm"], window["headCm"]) == (350.0, 30.0, 220.0, 240.0)
    assert window["planOpening"] is None
    assert niche["planOpening"] is None and niche["id"] == "x3"
    assert any(p == "features" for p, _ in flags)  # the one on wall 9
    many = [{**base, "wall_number": 1, "kind": "window", "center_cm": 10, "width_cm": 40}] * 13
    assert len(_check(_raw_room(features=many))[0]["features"]) == proposals.MAX_FEATURES == 12


def test_room_tool_schema_has_the_check_and_stays_strict() -> None:
    props = proposals.ROOM_TOOL["input_schema"]["properties"]
    for key in ("confidence", "missing", "walls", "corners", "features"):
        assert key in props and key in proposals.ROOM_TOOL["input_schema"]["required"]
    assert list(props)[-1] == "notes"
    assert props["missing"]["items"]["properties"]["wall_number"]["type"] == ["integer", "null"]
    assert props["walls"]["items"]["properties"]["status"] == {
        "type": "string", "enum": ["matches", "different", "not_seen"]
    }  # fmt: skip
    _strict_ok(proposals.ROOM_TOOL["input_schema"])


def test_room_prompt_lists_walls_angles_openings_and_asks_what_is_missing() -> None:
    openings = [{"wall": 1, "kind": "window", "centerCm": 175, "widthCm": 120}]
    prompt = ai.room_prompt("Bedroom", "bedroom", L_ROOM, 250, 30, openings, captioned=True)
    assert "Wall 1: corner 1 (0, 0) to corner 2 (600, 0), 600 cm." in prompt
    assert "Wall 6: corner 6 (0, 500) to corner 1 (0, 0), 500 cm." in prompt
    assert "Corner angles inside the room: corner 1 90°, corner 2 90°, corner 3 90°, corner 4 270°" in prompt
    assert "1. A window on wall 2, its middle 175 cm from corner 2, 120 cm wide." in prompt
    assert '"missing", at most 8' in prompt and "7-year-old" in prompt and "Below 0.85" in prompt
    assert 'Only say "different" when the photos clearly show it' in prompt
    assert "Each photo comes after a line" in prompt
    plain = ai.room_prompt("Bedroom", "bedroom", ROOM["polygon"], 250, 3)
    assert "Doors and windows on the plan: none." in plain and "Each photo comes after a line" not in plain


def test_the_scan_route_read_also_returns_the_check(svc: Services) -> None:
    job_id, _ = start_room(svc, new_scan(), count=1)
    job = run(svc, job_id, Stub([tool_answer("submit_room", {**room_data(), "confidence": 0.5})]))
    assert job["result"]["check"]["confidence"] == 0.5 and job["roomId"] == "r1"
