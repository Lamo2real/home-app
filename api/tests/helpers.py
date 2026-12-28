"""What several test files share. Import (docs/LAYOUT-IMPORT.md, docs/ROOM-PHOTOS.md): made-up pictures, a stubbed
Bedrock client that answers with real SDK messages, the model answers, and the route calls a test needs to get a job
going. Also the routes that need sign-in (CONTRACT.md section 7), a bare layout, and daylight lamps and times
(docs/DAYLIGHT.md). Every picture is generated here: nothing from a real home."""

from __future__ import annotations

import io
import re
import struct
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import anthropic
import httpx2
from anthropic.types import ContentBlock, Message, StopReason, TextBlock, ToolUseBlock
from anthropic.types import Usage as ApiUsage
from PIL import Image, ImageDraw

from home_api.app import app
from home_api.daylight.plan import Lamp
from home_api.importer import photos
from home_api.importer.jobs import run_job
from home_api.services import Services
from tests.conftest import IMPORT_BUCKET, USER, call, event

BEDROCK = "https://bedrock-runtime.eu-north-1.amazonaws.com/model/global.anthropic.claude-fable-5-2/invoke"


# ---- pictures --------------------------------------------------------------------------------------------
def header_jpeg(width: int, height: int, filler: int = 64) -> bytes:
    """A tiny JPEG that is only headers: SOI, an APP0 segment, a baseline frame header with the size, padding, EOI.
    Cheap, and enough for the size checks; Pillow cannot decode it (use `photo` for that)."""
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


def photo(width: int = 2048, height: int = 1536, seed: int = 0, quality: int = 92, exif: bool = False) -> bytes:
    """A made-up "photo": a gradient with noise and coloured boxes, so it compresses about like a real one."""
    base = Image.linear_gradient("L").resize((width, height)).convert("RGB")
    noise = Image.effect_noise((width, height), 40 + seed % 7).convert("RGB")
    img = Image.blend(base, noise, 0.35)
    draw = ImageDraw.Draw(img)
    for k in range(12):
        x, y = (k * 137 + seed * 31) % width, (k * 89 + seed * 7) % height
        draw.rectangle([x, y, x + width // 16, y + height // 18], fill=((k * 20) % 255, 90, 200 - k * 10))
    out = io.BytesIO()
    if exif:
        tags = Image.Exif()
        tags[0x0110] = "Made-up camera"  # Model
        img.save(out, format="JPEG", quality=quality, exif=tags.tobytes())
    else:
        img.save(out, format="JPEG", quality=quality)
    return out.getvalue()


# ---- the model ---------------------------------------------------------------------------------------------
class Stub:
    """Stands in for anthropic.AnthropicBedrock: `messages.create` returns queued answers and records calls."""

    def __init__(self, answers: list[Message | Exception]) -> None:
        self.answers = list(answers)
        self.calls: list[dict[str, Any]] = []
        self.timeouts: list[float] = []
        self.retries: list[int] = []
        self.messages = self

    def factory(self, timeout: float, max_retries: int = 1) -> Stub:
        self.timeouts.append(timeout)
        self.retries.append(max_retries)
        return self

    def create(self, **kwargs: Any) -> Message:
        self.calls.append(kwargs)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


def answer(content: list[ContentBlock], stop: StopReason, tokens: tuple[int, int] = (1000, 200)) -> Message:
    return Message(
        id="msg_test",
        type="message",
        role="assistant",
        model="x",
        content=content,
        stop_reason=stop,
        usage=ApiUsage(input_tokens=tokens[0], output_tokens=tokens[1]),
    )


def tool_answer(name: str, data: Any, stop: StopReason = "tool_use", tokens: tuple[int, int] = (1000, 200)) -> Message:
    tool = ToolUseBlock(type="tool_use", id="toolu_test", name=name, input=data)
    return answer([TextBlock(type="text", text="ok"), tool], stop, tokens)


def text_answer(text: str) -> Message:
    """An answer with no tool call."""
    return answer([TextBlock(type="text", text=text)], "end_turn", (0, 0))


def denied(message: str = "You don't have access to the model with the specified model ID.") -> Exception:
    """Bedrock's AccessDeniedException, as the SDK raises it (HTTP 403)."""
    req = httpx2.Request("POST", BEDROCK)
    return anthropic.PermissionDeniedError(message, response=httpx2.Response(403, request=req), body=None)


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


# ---- routes ------------------------------------------------------------------------------------------------
def new_scan() -> str:
    status, body, _ = call(event("POST", "/api/import/scans", claims=USER, body={}))
    assert status == 201, body
    return str(body["scan"]["id"])


def upload(svc: Services, scan_id: str, kind: photos.Kind, data: bytes) -> str:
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


def start_plan(svc: Services, scan_id: str) -> str:
    plan = upload(svc, scan_id, "plan", header_jpeg(1000, 800))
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


# ---- what is stored ----------------------------------------------------------------------------------------
def stored_scan(svc: Services, scan_id: str) -> dict[str, Any]:
    scan = svc.imports.get_scan(scan_id)
    assert scan is not None, scan_id
    return scan


def stored_job(svc: Services, job_id: str) -> dict[str, Any]:
    job = svc.imports.get_job(job_id)
    assert job is not None, job_id
    return job


def stored_room(svc: Services, room_id: str) -> dict[str, Any]:
    item = svc.imports.get_room(room_id)
    assert item is not None, room_id
    return item


# ---- routes that need sign-in ------------------------------------------------------------------------------
PUBLIC_ROUTES = {
    ("GET", "/api/health"),
    ("GET", "/api/hue/callback"),  # Hue's redirect: the state parameter is the check
    ("POST", "/api/snap/session"),  # the phone page: the pairing code is the check
    ("POST", "/api/snap/uploads"),
    ("POST", "/api/snap/photos"),
    ("POST", "/api/snap/progress"),
    ("POST", "/api/unsubscribe"),  # an email's one-click link: the signed token is the check
}
# A well-formed value for each path parameter, so a route fails on sign-in and not on a bad id.
_PARAMS = {
    "person_id": "p1",
    "scene_id": "s1",
    "light_id": "l1",
    "scan_id": "s_0000000000000000",
    "job_id": "j_0000000000000000",
    "room_id": "r1",
    "slot_id": "k_0123456789abcdef",
    "window_id": "win-1",
    "time": "day",
    "angle": "left",
    "device_id": "d1",
    "zone_id": "z1",
    "automation_id": "a1",
}


def owner_routes() -> list[tuple[str, str]]:
    """Every route the app mounts except the public ones, read from the router so a new route is covered too.
    `{scan}` stays in scan paths for tests that fill in a real scan."""
    routes = [(r.method, r.path) for r in app._static_routes + app._dynamic_routes]
    fill = {**_PARAMS, "scan_id": "{scan}"}
    out = [(m, re.sub(r"<(\w+)>", lambda g: fill[g[1]], p)) for m, p in routes if (m, p) not in PUBLIC_ROUTES]
    assert len(out) + len(PUBLIC_ROUTES) == len(routes), "a public route was renamed"
    return out


def with_ids(path: str) -> str:
    """An `owner_routes()` path with a made-up scan id."""
    return path.format(scan=_PARAMS["scan_id"])


# ---- layouts -----------------------------------------------------------------------------------------------
def bare_layout(version: int = 0, rooms: Sequence[str] = (), **extra: Any) -> dict[str, Any]:
    """A layout with only the named bedrooms (4 x 3.5 m) and nothing else."""
    return {
        "version": version,
        "name": "Flat",
        "placeholder": False,
        "rooms": [
            {"id": r, "name": r, "archetype": "bedroom", "polygon": [[0, 0], [4, 0], [4, 3.5], [0, 3.5]]} for r in rooms
        ],
        "walls": [],
        "fixtures": [],
        "furniture": [],
        **extra,
    }


# ---- daylight ----------------------------------------------------------------------------------------------
def lamp(lid: str = "l1", room: str = "r1", **kw: Any) -> Lamp:
    """An off, reachable white-ambiance lamp; `kw` changes any field."""
    base = Lamp(lid, room, False, 0.0, None, "ct", True, True, (153, 454), True)
    return replace(base, **kw)


def ts(text: str) -> float:
    """Seconds since the epoch for an ISO time without a zone, read as UTC."""
    return datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp()
