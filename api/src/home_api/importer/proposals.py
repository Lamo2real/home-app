"""What the AI may answer (strict tool schemas), how the answer is validated (pydantic), and how it becomes a
proposal on Lumen's layout contract in centimetres (docs/LAYOUT-IMPORT.md "## API").

Two steps, on purpose:
1. `RawPlan` / `RawRoom` check the *shape* of the tool input. A failure here is a validation failure: the
   worker asks again, and after two failures moves to the bigger model.
2. `plan_proposal` / `room_proposal` keep every value inside the contract's ranges. Values out of range are
   clamped or the item is dropped, and each change is listed in `flags` so the review screen can show it.
   Nothing here invents a room, a piece of furniture or a lamp: items only ever get removed or moved.
   Furniture that stands or hangs on a wall and is read a few centimetres off it is moved flush against it
   (`_snap_to_wall`), so a wardrobe or a mirror never floats in front of its wall.
3. `room_check` (docs/ROOM-PHOTOS.md "Validation and clamping"): the photos Lumen still needs, how sure it is,
   and every wall and corner checked against the photos. A corrected length or angle is only ever *suggested*
   (`suggestCm`, `suggestDeg`), and only when the model was sure and the change is plausible; the owner accepts
   or declines each one in the review. Nothing here changes the layout.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal, NamedTuple, get_args

from anthropic.types import ToolParam
from pydantic import BaseModel, ConfigDict, Field

from home_api.importer import outline
from home_api.importer import scale as scale_maths
from home_api.importer.limits import (
    FURNITURE_KINDS,
    LAMP_KINDS,
    MATERIALS,
    ROOM_ARCHETYPES,
    FurnitureKind,
    Material,
)
from home_api.models import (
    FIXTURE_FIELDS,
    LENGTH_RANGE,
    MAX_COORD,
    MAX_ROOM_CORNERS,
    MAX_ROOMS,
    MAX_WALLS,
    CheckStatus,
    FixtureKind,
    RoomArchetype,
    RoomMissingKind,
)

# ---- contract limits in centimetres ----------------------------------------------------------------------
MAX_COORD_CM = MAX_COORD * 100  # 20 000 cm
MIN_WALL_CM = 10.0
WALL_THICKNESS_CM = (5.0, 60.0)
DEFAULT_THICKNESS_CM = {True: 25.0, False: 10.0}  # outer, inner
OPENING_WIDTH_CM = (30.0, 600.0)
FURNITURE_SIZE_CM = (1.0, 1000.0)
MAX_FURNITURE_PER_ROOM = 80
MAX_LAMPS_PER_ROOM = 40
LAMP_LENGTH_CM = {kind: (lo * 100, hi * 100) for kind, (lo, hi) in LENGTH_RANGE.items()}
DEFAULT_CEILING_CM = 250.0
CEILING_CM = (200.0, 500.0)

FlagCode = Literal["clamped", "dropped", "outside"]

# ---- the room check (docs/ROOM-PHOTOS.md "Validation and clamping") ------------------------------------------
MAX_MISSING = 8
MISSING_TEXT_CHARS = 160
REASON_CHARS = 120
SUGGEST_MIN_CONFIDENCE = 0.6
LENGTH_MIN_DIFF_CM = 3.0
MAX_WALL_CM = 2000.0
ANGLE_MIN_DIFF_DEG = 2.0
ANGLE_MAX_DIFF_DEG = 20.0
ANGLE_DEG = (30.0, 330.0)
RECT_PAIR_CM = 5.0
MAX_FEATURES = 12
FEATURE_MIN_CONFIDENCE = 0.5
MIN_DOOR_HEAD_CM = 150.0  # a door's top is at least this high
SILL_BELOW_CEILING_CM = 30.0  # a window's sill is at least this far under the ceiling
MIN_WINDOW_HEIGHT_CM = 20.0  # a window's top is at least this far above its sill
NOT_SURE = "Lumen sees this wall differently but is not sure enough. Measure it."
NOT_SURE_CORNER = "Lumen sees this corner differently but is not sure enough. Measure it."
DISAGREE = "The photos do not agree about this wall's length."


def length_max_diff_cm(plan_cm: float) -> float:
    """The biggest change of a wall's length Lumen will suggest: a bigger one is more likely a misread."""
    return max(60.0, 0.25 * plan_cm)


class _Raw(BaseModel):
    model_config = ConfigDict(extra="ignore")


# ---- step 1: raw tool input ------------------------------------------------------------------------------
class RawOpening(_Raw):
    kind: Literal["door", "window"]
    at_px: float = Field(allow_inf_nan=False)
    width_px: float = Field(allow_inf_nan=False)


class RawWall(_Raw):
    ax: float = Field(allow_inf_nan=False)
    ay: float = Field(allow_inf_nan=False)
    bx: float = Field(allow_inf_nan=False)
    by: float = Field(allow_inf_nan=False)
    outer: bool
    thickness_px: float | None = Field(allow_inf_nan=False)
    openings: list[RawOpening]


class RawPoint(_Raw):
    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)


class RawRoomShape(_Raw):
    name: str
    archetype: RoomArchetype
    polygon: list[RawPoint]


class RawDimension(_Raw):
    text: str
    ax: float = Field(allow_inf_nan=False)
    ay: float = Field(allow_inf_nan=False)
    bx: float = Field(allow_inf_nan=False)
    by: float = Field(allow_inf_nan=False)


class RawPlan(_Raw):
    walls: list[RawWall]
    rooms: list[RawRoomShape]
    # The printed measurements and scale: what the API works the scale out from (importer/scale.py). The strict
    # schema always sends them; the defaults only keep older answers valid.
    dimensions: list[RawDimension] = Field(default_factory=list)
    stated_scale: str | None = None
    paper_size: str | None = None
    notes: str


class RawFurniture(_Raw):
    kind: FurnitureKind | Literal["other"]
    label: str
    width_cm: float = Field(allow_inf_nan=False)
    height_cm: float = Field(allow_inf_nan=False)
    depth_cm: float = Field(allow_inf_nan=False)
    x_cm: float = Field(allow_inf_nan=False)
    z_cm: float = Field(allow_inf_nan=False)
    elevation_cm: float = Field(allow_inf_nan=False)
    rotation_deg: float = Field(allow_inf_nan=False)
    color: str | None
    material: Material | None
    confidence: float = Field(allow_inf_nan=False)


class RawLamp(_Raw):
    kind: FixtureKind
    x_cm: float = Field(allow_inf_nan=False)
    y_cm: float = Field(allow_inf_nan=False)
    z_cm: float = Field(allow_inf_nan=False)
    rotation_deg: float | None = Field(allow_inf_nan=False)
    tilt_deg: float | None = Field(allow_inf_nan=False)
    length_cm: float | None = Field(allow_inf_nan=False)
    arms: int | None
    heads: int | None
    confidence: float = Field(allow_inf_nan=False)


class RawMissing(_Raw):
    text: str
    kind: RoomMissingKind
    wall_number: int | None
    corner_number: int | None


class RawWallCheck(_Raw):
    wall_number: int
    status: CheckStatus
    seen_length_cm: float | None = Field(allow_inf_nan=False)
    confidence: float = Field(allow_inf_nan=False)
    reason: str


class RawCornerCheck(_Raw):
    corner_number: int
    status: CheckStatus
    seen_angle_deg: float | None = Field(allow_inf_nan=False)
    confidence: float = Field(allow_inf_nan=False)


class RawFeature(_Raw):
    wall_number: int
    kind: Literal["door", "window", "niche"]
    center_cm: float = Field(allow_inf_nan=False)
    width_cm: float = Field(allow_inf_nan=False)
    sill_cm: float | None = Field(allow_inf_nan=False)
    head_cm: float | None = Field(allow_inf_nan=False)
    plan_opening: int | None
    confidence: float = Field(allow_inf_nan=False)


class RawRoom(_Raw):
    furniture: list[RawFurniture]
    lamps: list[RawLamp]
    # The strict schema always sends these (docs/ROOM-PHOTOS.md); the defaults only keep older answers valid.
    confidence: float | None = Field(default=None, allow_inf_nan=False)
    missing: list[RawMissing] = Field(default_factory=list)
    walls: list[RawWallCheck] = Field(default_factory=list)
    corners: list[RawCornerCheck] = Field(default_factory=list)
    features: list[RawFeature] = Field(default_factory=list)
    notes: str


# ---- the strict tool schemas (structured outputs: no numeric/string bounds, every key required) ----------
def _obj(props: dict[str, Any]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": list(props), "additionalProperties": False}


_NUM = {"type": "number"}
_NUM_OR_NULL = {"type": ["number", "null"]}

PLAN_TOOL: ToolParam = {
    "name": "submit_plan",
    "description": (
        "Submit the walls, doors, windows and rooms you read from the floor plan image. All coordinates are "
        "pixels of the image as you see it, origin top-left, x to the right, y down. Call this exactly once."
    ),
    "strict": True,
    "input_schema": _obj(
        {
            "walls": {
                "type": "array",
                "description": "Every wall as a straight segment along its centre line, from end a to end b.",
                "items": _obj(
                    {
                        "ax": _NUM,
                        "ay": _NUM,
                        "bx": _NUM,
                        "by": _NUM,
                        "outer": {"type": "boolean", "description": "True for an outside wall of the home."},
                        "thickness_px": {**_NUM_OR_NULL, "description": "Wall thickness in pixels, null if unclear."},
                        "openings": {
                            "type": "array",
                            "items": _obj(
                                {
                                    "kind": {"type": "string", "enum": ["door", "window"]},
                                    "at_px": {**_NUM, "description": "Distance from end a to the opening's start."},
                                    "width_px": _NUM,
                                }
                            ),
                        },
                    }
                ),
            },
            "rooms": {
                "type": "array",
                "items": _obj(
                    {
                        "name": {"type": "string", "description": "The room's name as written, or a plain name."},
                        "archetype": {"type": "string", "enum": list(ROOM_ARCHETYPES)},
                        "polygon": {
                            "type": "array",
                            "description": "Floor outline corners in order (inside face of the walls).",
                            "items": _obj({"x": _NUM, "y": _NUM}),
                        },
                    }
                ),
            },
            "dimensions": {
                "type": "array",
                "description": (
                    "Every printed measurement you can read clearly (e.g. '4.20', '420', '4,2 m', '4200', '13' 6\"'), "
                    "with the two ends of the dimension line it belongs to (the tick marks or arrow heads), in "
                    "pixels. Leave out any you are not sure of, and room areas like '12 m²'."
                ),
                "items": _obj(
                    {
                        "text": {"type": "string", "description": "Exactly as printed, with its unit if one is shown."},
                        "ax": _NUM,
                        "ay": _NUM,
                        "bx": _NUM,
                        "by": _NUM,
                    }
                ),
            },
            "stated_scale": {
                "type": ["string", "null"],
                "description": "A scale printed on the plan, e.g. '1:100', or null.",
            },
            "paper_size": {
                "type": ["string", "null"],
                "description": "A paper size printed on the plan (e.g. 'A3'), or null.",
            },
            "notes": {"type": "string", "description": "One short plain sentence about anything unclear, or empty."},
        }
    ),
}

ROOM_TOOL: ToolParam = {
    "name": "submit_room",
    "description": (
        "Submit the furniture, built-ins and lamps you can actually see in the photos of this one room, each "
        "real object once even when several photos show it. Positions are centimetres in the room's plan "
        "coordinates given in the prompt. Call this exactly once."
    ),
    # Not strict (2026-12-17): with the room check (walls, corners, features, missing) Bedrock refuses the strict
    # form of this schema, "The compiled grammar is too large", before the model sees a photo. The schema keeps the
    # strict shape, and room_proposal validates every answer and the read asks again when one does not fit.
    "strict": False,
    "input_schema": _obj(
        {
            "furniture": {
                "type": "array",
                "items": _obj(
                    {
                        "kind": {"type": "string", "enum": [*FURNITURE_KINDS, "other"]},
                        "label": {"type": "string", "description": "Plain name, e.g. 'grey sofa', 'hall wardrobe'."},
                        "width_cm": {**_NUM, "description": "Along the item's front, left to right."},
                        "height_cm": {**_NUM, "description": "The item itself, bottom to top (not up to the ceiling)."},
                        "depth_cm": {**_NUM, "description": "Front to back."},
                        "x_cm": {**_NUM, "description": "Centre of the item, plan x."},
                        "z_cm": {**_NUM, "description": "Centre of the item, plan y (down the plan)."},
                        "elevation_cm": {
                            **_NUM,
                            "description": "Underside above the floor: 0 when it stands; a mirror's bottom edge; a "
                            "shelf's underside (the cabinet's height when it lies on a cabinet).",
                        },
                        "rotation_deg": {
                            **_NUM,
                            "description": "Way the front faces, counter-clockwise on the plan: 0 = +y (down the "
                            "plan), 90 = +x, 180 = -y, 270 = -x.",
                        },
                        "color": {"type": ["string", "null"], "description": "Main colour as #rrggbb, or null."},
                        "material": {"anyOf": [{"type": "string", "enum": list(MATERIALS)}, {"type": "null"}]},
                        "confidence": {**_NUM, "description": "0 to 1."},
                    }
                ),
            },
            "lamps": {
                "type": "array",
                "items": _obj(
                    {
                        "kind": {"type": "string", "enum": list(LAMP_KINDS)},
                        "x_cm": _NUM,
                        "y_cm": {**_NUM, "description": "Mount height above the floor."},
                        "z_cm": _NUM,
                        "rotation_deg": {**_NUM_OR_NULL, "description": "wall, spot, track, strip only; else null."},
                        "tilt_deg": {**_NUM_OR_NULL, "description": "spot, track only (90 = straight down)."},
                        "length_cm": {**_NUM_OR_NULL, "description": "track, strip only."},
                        "arms": {"type": ["integer", "null"], "description": "chandelier only."},
                        "heads": {"type": ["integer", "null"], "description": "track only."},
                        "confidence": _NUM,
                    }
                ),
            },
            "confidence": {
                **_NUM,
                "description": "0 to 1: how sure you are that the furniture, sizes and walls are exact.",
            },
            "missing": {
                "type": "array",
                "description": "Extra photos you need to be exact, at most 8. Empty when you need none.",
                "items": _obj(
                    {
                        "text": {
                            "type": "string",
                            "description": "One plain sentence: where to stand, what to photograph, and why.",
                        },
                        "kind": {"type": "string", "enum": list(get_args(RoomMissingKind))},
                        "wall_number": {
                            "type": ["integer", "null"],
                            "description": "Wall it is about (wall 1 runs from corner 1 to corner 2), or null.",
                        },
                        "corner_number": {"type": ["integer", "null"], "description": "Corner it is about, or null."},
                    }
                ),
            },
            "walls": {
                "type": "array",
                "description": "One entry for every wall of the outline.",
                "items": _obj(
                    {
                        "wall_number": {"type": "integer"},
                        "status": {"type": "string", "enum": list(get_args(CheckStatus))},
                        "seen_length_cm": {**_NUM_OR_NULL, "description": "Inside length you measured, or null."},
                        "confidence": {**_NUM, "description": "0 to 1."},
                        "reason": {
                            "type": "string",
                            "description": "What you measured it against, short. Empty when it matches.",
                        },
                    }
                ),
            },
            "corners": {
                "type": "array",
                "description": "One entry for every corner of the outline.",
                "items": _obj(
                    {
                        "corner_number": {"type": "integer"},
                        "status": {"type": "string", "enum": list(get_args(CheckStatus))},
                        "seen_angle_deg": {
                            **_NUM_OR_NULL,
                            "description": "Angle inside the room you measured, or null.",
                        },
                        "confidence": _NUM,
                    }
                ),
            },
            "features": {
                "type": "array",
                "description": "Doors, windows and niches the plan does not have or has wrong.",
                "items": _obj(
                    {
                        "wall_number": {"type": "integer"},
                        "kind": {"type": "string", "enum": ["door", "window", "niche"]},
                        "center_cm": {**_NUM, "description": "Along the wall from its first corner to the middle."},
                        "width_cm": _NUM,
                        "sill_cm": {
                            **_NUM_OR_NULL,
                            "description": "Windows and niches: bottom edge above the floor.",
                        },
                        "head_cm": {**_NUM_OR_NULL, "description": "Top edge above the floor."},
                        "plan_opening": {
                            "type": ["integer", "null"],
                            "description": "Its number in the plan's list when it corrects one; null when the plan "
                            "lacks it.",
                        },
                        "confidence": _NUM,
                    }
                ),
            },
            "notes": {"type": "string"},
        }
    ),
}


# ---- step 2: clamp into the contract --------------------------------------------------------------------
class Flags:
    def __init__(self) -> None:
        self.items: list[dict[str, str]] = []

    def add(self, path: str, code: FlagCode, message: str) -> None:
        self.items.append({"path": path, "code": code, "message": message})


def _clamp(value: float, lo: float, hi: float, flags: Flags, path: str, what: str) -> float:
    if value < lo or value > hi:
        flags.add(path, "clamped", f"{what} was out of range and was changed.")
        return min(hi, max(lo, value))
    return value


def _round1(value: float) -> float:
    """To one decimal (whole millimetres for centimetres, a tenth of a degree for angles); also turns -0.0 into 0.0."""
    return round(value, 1) + 0.0


def _rotation(value: float) -> float:
    deg = math.fmod(value, 360.0)
    return _round1(deg)


def resized_size(width: int, height: int, max_edge: int = 2576, max_tokens: int = 4784) -> tuple[int, int]:
    """The size Claude reads an image at (high-resolution tier, Claude 4.7 and later), so pixel answers can be
    scaled back to the uploaded image. Python's round() matches the API's rounding."""

    def fits(w: int, h: int) -> bool:
        return (
            math.ceil(w / 28) * 28 <= max_edge
            and math.ceil(h / 28) * 28 <= max_edge
            and math.ceil(w / 28) * math.ceil(h / 28) <= max_tokens
        )

    if fits(width, height):
        return width, height
    if height > width:
        h, w = resized_size(height, width, max_edge, max_tokens)
        return w, h
    aspect = width / height
    lo, hi = 1, width
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if fits(mid, max(round(mid / aspect), 1)):
            lo = mid
        else:
            hi = mid
    return lo, max(round(lo / aspect), 1)


def plan_scale(
    raw: RawPlan, width_px: int, height_px: int, page_mm: tuple[float, float] | None = None
) -> dict[str, Any]:
    """The plan result's `scale` block from what Claude read: printed dimensions (in the pixels Claude saw, moved
    back to the uploaded image), a stated scale and the page's physical size."""
    seen_w, seen_h = resized_size(width_px, height_px)
    kx, ky = width_px / seen_w, height_px / seen_h
    readings = [
        scale_maths.Reading(d.text, (d.ax * kx, d.ay * ky), (d.bx * kx, d.by * ky)) for d in raw.dimensions[:200]
    ]
    doors = [o.width_px * (kx + ky) / 2 for w in raw.walls for o in w.openings if o.kind == "door"]
    return scale_maths.find_scale(
        readings=readings,
        stated=raw.stated_scale,
        paper=raw.paper_size,
        page_mm=page_mm,
        width_px=width_px,
        height_px=height_px,
        door_widths_px=doors,
    )


def plan_proposal(
    raw: RawPlan, width_px: int, height_px: int, cm_per_px: float, scale: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Pixels of the image Claude saw → centimetres of the uploaded plan, clamped and flagged.

    With `scale.source == "none"` the scale is only a first guess and the web always rescales the proposal with
    the owner's line (`rescalePlan`), which applies the length ranges itself. So lengths that depend on the
    scale (wall thickness, door and window widths, short walls) are left unclamped and not dropped here:
    clamping at the guess and scaling afterwards would bend them for good. A wall whose thickness Claude did not
    give is marked `thicknessDefault`: that thickness is not measured from the picture, so it is never rescaled.
    """
    flags = Flags()
    provisional = scale is not None and scale.get("source") == "none"
    seen_w, seen_h = resized_size(width_px, height_px)
    sx = width_px / seen_w * cm_per_px
    sy = height_px / seen_h * cm_per_px
    s_len = (sx + sy) / 2  # lengths along a wall: the scale is the same both ways for an unstretched image
    max_x, max_z = min(width_px * cm_per_px, MAX_COORD_CM), min(height_px * cm_per_px, MAX_COORD_CM)

    def point(x: float, y: float, path: str) -> list[float]:
        cx = _clamp(x * sx, 0.0, max_x, flags, path, "A corner")
        cz = _clamp(y * sy, 0.0, max_z, flags, path, "A corner")
        return [_round1(cx), _round1(cz)]

    walls: list[dict[str, Any]] = []
    for i, w in enumerate(raw.walls):
        path = f"walls[{i}]"
        if len(walls) >= MAX_WALLS:
            flags.add(path, "dropped", "There were too many walls; the extra ones were left out.")
            continue
        a = point(w.ax, w.ay, f"{path}.a")
        b = point(w.bx, w.by, f"{path}.b")
        length = math.dist(a, b)
        if length < (1.0 if provisional else MIN_WALL_CM):
            flags.add(path, "dropped", "A wall was too short to be real.")
            continue
        thickness = DEFAULT_THICKNESS_CM[w.outer] if w.thickness_px is None else w.thickness_px * s_len
        if not provisional:
            thickness = _clamp(thickness, *WALL_THICKNESS_CM, flags, f"{path}.thicknessCm", "A wall thickness")
        openings: list[dict[str, Any]] = []
        for j, o in enumerate(w.openings):
            opath = f"{path}.openings[{j}]"
            width = o.width_px * s_len
            if width > length or (not provisional and width < OPENING_WIDTH_CM[0] / 2):
                flags.add(opath, "dropped", f"A {o.kind} did not fit its wall.")
                continue
            if not provisional:
                width = _clamp(
                    width, OPENING_WIDTH_CM[0], min(OPENING_WIDTH_CM[1], length), flags, opath, f"A {o.kind}"
                )
            at = _clamp(o.at_px * s_len, 0.0, length - width, flags, f"{opath}.atCm", f"A {o.kind} position")
            openings.append({"kind": o.kind, "atCm": _round1(at), "widthCm": _round1(width)})
        walls.append(
            {
                "id": f"w{len(walls) + 1}",
                "a": a,
                "b": b,
                "outer": w.outer,
                "thicknessCm": _round1(thickness),
                **({"thicknessDefault": True} if w.thickness_px is None else {}),
                "openings": openings,
            }
        )

    rooms: list[dict[str, Any]] = []
    for i, r in enumerate(raw.rooms):
        path = f"rooms[{i}]"
        if len(rooms) >= MAX_ROOMS:
            flags.add(path, "dropped", "There were too many rooms; the extra ones were left out.")
            continue
        corners: list[list[float]] = []
        for k, p in enumerate(r.polygon):
            c = point(p.x, p.y, f"{path}.polygon[{k}]")
            if not corners or math.dist(c, corners[-1]) >= 1.0:
                corners.append(c)
        if len(corners) > 1 and math.dist(corners[0], corners[-1]) < 1.0:
            corners.pop()
        if len(corners) < 3 or outline.area(corners) < outline.MIN_FLOOR_AREA_CM2:
            flags.add(path, "dropped", "A room's outline could not be read.")
            continue
        if len(corners) > MAX_ROOM_CORNERS:
            flags.add(path, "dropped", "A room's outline had too many corners.")
            continue
        name = " ".join(r.name.split())[:80] or r.archetype.replace("_", " ").capitalize()
        rooms.append({"id": f"r{len(rooms) + 1}", "name": name, "archetype": r.archetype, "polygon": corners})

    return {
        "kind": "plan",
        "units": "cm",
        "image": {"widthPx": width_px, "heightPx": height_px},
        "cmPerPx": round(cm_per_px, 6),
        "scale": scale or scale_maths.owner_scale(cm_per_px),
        "walls": walls,
        "rooms": rooms,
        "flags": flags.items,
        "notes": " ".join(raw.notes.split())[:300],
    }


def _inside(x: float, z: float, poly: list[list[float]]) -> bool:
    inside = False
    for (x1, z1), (x2, z2) in zip(poly, poly[1:] + poly[:1], strict=True):
        if (z1 > z) != (z2 > z) and x < (x2 - x1) * (z - z1) / (z2 - z1) + x1:
            inside = not inside
    return inside


def _nearest_inside(x: float, z: float, poly: list[list[float]]) -> tuple[float, float]:
    """The closest point on the outline, nudged 1 cm towards the room's middle."""
    best = (math.inf, x, z)
    for (x1, z1), (x2, z2) in zip(poly, poly[1:] + poly[:1], strict=True):
        dx, dz = x2 - x1, z2 - z1
        seg = dx * dx + dz * dz
        t = 0.0 if seg == 0 else max(0.0, min(1.0, ((x - x1) * dx + (z - z1) * dz) / seg))
        px, pz = x1 + t * dx, z1 + t * dz
        d = math.hypot(px - x, pz - z)
        if d < best[0]:
            best = (d, px, pz)
    cx = sum(p[0] for p in poly) / len(poly)
    cz = sum(p[1] for p in poly) / len(poly)
    _, px, pz = best
    d = math.hypot(cx - px, cz - pz) or 1.0
    return px + (cx - px) / d, pz + (cz - pz) / d


def _place(x: float, z: float, poly: list[list[float]], flags: Flags, path: str) -> tuple[float, float]:
    if not (-MAX_COORD_CM <= x <= MAX_COORD_CM and -MAX_COORD_CM <= z <= MAX_COORD_CM) or not _inside(x, z, poly):
        flags.add(path, "outside", "It was outside the room and was moved inside.")
        x, z = _nearest_inside(max(-MAX_COORD_CM, min(MAX_COORD_CM, x)), max(-MAX_COORD_CM, min(MAX_COORD_CM, z)), poly)
    return x, z


# Kinds that stand or hang with their back against a wall. Free-standing kinds (rug, table, chair, sofa,
# island, plant, ...) are never moved.
WALL_KINDS = frozenset(
    {
        "wardrobe", "cabinet", "shelf", "mirror", "bookshelf", "tv_console", "counter", "fridge",
        "washing_machine", "sink", "toilet", "bathtub", "shower", "bed", "desk", "nightstand", "tv",
    }
)  # fmt: skip
SNAP_CM = 15.0  # a back face this close to a wall (either side) is moved flush with it
SNAP_DEG = 10.0  # only when the front faces this close to straight out of the wall
# The engine draws these with their wall side (headboard, desk screen) at local +z, the opposite of every other
# kind (web/src/engine/build.ts `bed`, `desk`), so the turn the AI reads (front = foot of the bed, the side you
# sit at) is turned half round for them after snapping.
BACK_AT_FRONT_KINDS = frozenset({"bed", "desk"})


def _front(rotation_deg: float) -> tuple[float, float]:
    """The plan [x, z] a piece of furniture's front faces: the engine turns it by `rotation.y = rotation` and
    its front is local +z (web/src/engine/build.ts `placeFurniture`, `facingOf`), so 0 faces +z (down the plan)
    and 90 faces +x. Its depth runs along this direction, its width across it."""
    t = math.radians(rotation_deg)
    return math.sin(t), math.cos(t)


def _snap_to_wall(
    x: float, z: float, rotation_deg: float, depth_cm: float, poly: list[list[float]]
) -> tuple[float, float, float]:
    """Move an item whose back is within `SNAP_CM` of an outline edge, facing within `SNAP_DEG` of straight out
    of it, so its back is flush with the edge (the inside face of the wall) and it faces straight out. The
    closest such edge wins. Anything else is left as it is."""
    fx, fz = _front(rotation_deg)
    bx, bz = x - fx * depth_cm / 2, z - fz * depth_cm / 2  # middle of the back face
    best: tuple[float, int] | None = None  # (|distance| of the back from the edge, edge index)
    normals: list[tuple[float, float]] = []
    for i, ((x1, z1), (x2, z2)) in enumerate(zip(poly, poly[1:] + poly[:1], strict=True)):
        dx, dz = x2 - x1, z2 - z1
        length = math.hypot(dx, dz)
        if length < 1.0:
            normals.append((0.0, 0.0))
            continue
        nx, nz = -dz / length, dx / length
        mx, mz = (x1 + x2) / 2, (z1 + z2) / 2
        if not _inside(mx + nx, mz + nz, poly):  # point the normal into the room
            nx, nz = -nx, -nz
        normals.append((nx, nz))
        if fx * nx + fz * nz < math.cos(math.radians(SNAP_DEG)):
            continue
        along = ((bx - x1) * dx + (bz - z1) * dz) / length
        if not 0.0 <= along <= length:
            continue
        distance = (bx - x1) * nx + (bz - z1) * nz  # > 0: in front of the wall, < 0: behind it
        if abs(distance) <= SNAP_CM and (best is None or abs(distance) < best[0]):
            best = (abs(distance), i)
    if best is None:
        return x, z, rotation_deg
    i = best[1]
    nx, nz = normals[i]
    x1, z1 = poly[i]
    # Face straight out of the wall (the turn nearest to the one read), and slide the centre straight out
    # from the wall to depth / 2, so the back is on the edge and the item keeps its place along the wall.
    target = math.degrees(math.atan2(nx, nz))
    rotation = rotation_deg + (target - rotation_deg + 180.0) % 360.0 - 180.0
    move = depth_cm / 2 - ((x - x1) * nx + (z - z1) * nz)
    new_x, new_z = x + move * nx, z + move * nz
    if not _inside(new_x, new_z, poly):
        return x, z, rotation_deg
    return new_x, new_z, rotation


_HEX = "0123456789abcdef"


def _color(value: str | None, flags: Flags, path: str) -> str | None:
    if value is None:
        return None
    v = value.strip().lower()
    if len(v) == 7 and v[0] == "#" and all(c in _HEX for c in v[1:]):
        return v
    flags.add(path, "dropped", "A colour could not be read.")
    return None


def room_proposal(
    raw: RawRoom,
    room_id: str,
    polygon: list[list[float]],
    ceiling_cm: float,
    openings: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    # Flag paths use the index in the *result* lists (`furniture[i]` is the i-th item the owner sees), so a
    # flag always sits next to its own item. An item that was left out has no place in the result: its flag
    # goes on the list itself (`furniture`, `lamps`) and the review shows it for the whole room.
    flags = Flags()
    furniture: list[dict[str, Any]] = []
    for f in raw.furniture:
        if f.kind == "other":
            label = " ".join(f.label.split())[:40] or "this item"
            flags.add("furniture", "dropped", f'"{label}" is not in Lumen\'s furniture list.')
            continue
        if len(furniture) >= MAX_FURNITURE_PER_ROOM:
            flags.add("furniture", "dropped", "There was too much furniture; the extra pieces were left out.")
            continue
        path = f"furniture[{len(furniture)}]"
        size = [
            _round1(_clamp(v, *FURNITURE_SIZE_CM, flags, f"{path}.sizeCm", "A size"))
            for v in (f.width_cm, f.height_cm, f.depth_cm)
        ]
        x, z = _place(f.x_cm, f.z_cm, polygon, flags, f"{path}.position")
        rotation = f.rotation_deg
        if f.kind in WALL_KINDS:
            x, z, rotation = _snap_to_wall(x, z, rotation, size[2], polygon)
        if f.kind in BACK_AT_FRONT_KINDS:
            rotation += 180.0
        y = _clamp(f.elevation_cm, 0.0, max(0.0, ceiling_cm - size[1]), flags, f"{path}.position", "A height")
        furniture.append(
            {
                "id": f"f{len(furniture) + 1}",
                "kind": f.kind,
                "sizeCm": size,
                "position": [_round1(x), _round1(y), _round1(z)],
                "rotation": _rotation(rotation),
                "color": _color(f.color, flags, f"{path}.color"),
                "material": f.material,
                "confidence": round(min(1.0, max(0.0, f.confidence)), 2),
            }
        )

    lamps: list[dict[str, Any]] = []
    for lamp in raw.lamps:
        if len(lamps) >= MAX_LAMPS_PER_ROOM:
            flags.add("lamps", "dropped", "There were too many lamps; the extra ones were left out.")
            continue
        path = f"lamps[{len(lamps)}]"
        x, z = _place(lamp.x_cm, lamp.z_cm, polygon, flags, f"{path}.position")
        y = _clamp(lamp.y_cm, 0.0, ceiling_cm, flags, f"{path}.position", "A lamp height")
        out: dict[str, Any] = {
            "id": f"l{len(lamps) + 1}",
            "kind": lamp.kind,
            "position": [_round1(x), _round1(y), _round1(z)],
        }
        kind = lamp.kind
        if kind in FIXTURE_FIELDS["rotation"]:
            out["rotation"] = _rotation(lamp.rotation_deg or 0.0)
        if kind in FIXTURE_FIELDS["tilt"] and lamp.tilt_deg is not None:
            out["tilt"] = _round1(_clamp(lamp.tilt_deg, 0.0, 90.0, flags, f"{path}.tilt", "A tilt"))
        if kind in FIXTURE_FIELDS["length"] and lamp.length_cm is not None:
            lo, hi = LAMP_LENGTH_CM[kind]
            out["lengthCm"] = _round1(_clamp(lamp.length_cm, lo, hi, flags, f"{path}.lengthCm", "A length"))
        if kind in FIXTURE_FIELDS["arms"] and lamp.arms is not None:
            out["arms"] = int(_clamp(lamp.arms, 3, 16, flags, f"{path}.arms", "The number of arms"))
        if kind in FIXTURE_FIELDS["heads"] and lamp.heads is not None:
            out["heads"] = int(_clamp(lamp.heads, 1, 8, flags, f"{path}.heads", "The number of heads"))
        out["confidence"] = round(min(1.0, max(0.0, lamp.confidence)), 2)
        lamps.append(out)

    check = room_check(raw, polygon, ceiling_cm, openings or [], flags)
    return {
        "kind": "room",
        "units": "cm",
        "roomId": room_id,
        "furniture": furniture,
        "lamps": lamps,
        "check": check,
        "flags": flags.items,
        "notes": " ".join(raw.notes.split())[:300],
    }


def short_text(text: str, limit: int) -> str:
    """Whitespace collapsed; when longer than `limit`, cut at the last space before it and '…' added."""
    t = " ".join(text.split())
    if len(t) <= limit:
        return t
    cut = t[: limit - 1]
    space = cut.rfind(" ")
    if space > limit // 2:
        cut = cut[:space]
    return cut.rstrip(" ,.;:-") + "\u2026"


def _unit(value: float) -> float:
    return round(min(1.0, max(0.0, value)), 2)


def _index(number: int | None, count: int) -> int | None:
    """A 1-based number from the answer as a 0-based index, or None when it is not one of `count`."""
    return number - 1 if number is not None and 1 <= number <= count else None


def room_check(
    raw: RawRoom, polygon: list[list[float]], ceiling_cm: float, openings: list[dict[str, Any]], flags: Flags
) -> dict[str, Any]:
    """The room result's `check` block (CONTRACT.md v1.9 `RoomCheck`): indexes are 0-based, lengths in cm."""
    n = len(polygon)
    plan_cm = [round(v, 1) for v in outline.wall_lengths(polygon)]
    plan_deg = [round(v, 1) for v in outline.corner_angles(polygon)]
    missing = _missing(raw.missing, n, flags)  # first: its flags come before the walls' and corners'
    walls = _checks(
        _WALLS,
        [_Seen(w.wall_number, w.status, w.seen_length_cm, w.confidence, w.reason) for w in raw.walls],
        plan_cm,
        flags,
    )
    corners = _checks(
        _CORNERS,
        [_Seen(c.corner_number, c.status, c.seen_angle_deg, c.confidence) for c in raw.corners],
        plan_deg,
        flags,
    )
    if outline.is_rectangle(polygon):
        _rectangle_rules(walls, corners, flags)
    return {
        "confidence": None if raw.confidence is None else _unit(raw.confidence),
        "missing": missing,
        "walls": walls,
        "corners": corners,
        "features": _features(raw.features, plan_cm, ceiling_cm, openings, flags),
    }


def _missing(asked: list[RawMissing], n: int, flags: Flags) -> list[dict[str, Any]]:
    """The photos Lumen still needs: texts cut short, repeats dropped, at most MAX_MISSING."""
    missing: list[dict[str, Any]] = []
    seen: set[str] = set()
    over = False
    for m in asked:
        text = short_text(m.text, MISSING_TEXT_CHARS)
        key = text.casefold()
        if not text or key in seen:
            continue
        if len(missing) >= MAX_MISSING:
            over = True
            continue
        seen.add(key)
        missing.append(
            {
                "id": f"m{len(missing) + 1}",
                "text": text,
                "kind": m.kind,
                "wall": _index(m.wall_number, n),
                "corner": _index(m.corner_number, n),
            }
        )
    if over:
        flags.add("missing", "dropped", f"Lumen asked for more than {MAX_MISSING} photos; the first ones are shown.")
    return missing


class _Seen(NamedTuple):
    """One wall's or corner's answer from the model, before it is checked."""

    number: int  # 1-based, as the prompt numbers them
    status: CheckStatus
    value: float | None  # the length or angle the model measured
    confidence: float
    reason: str | None = None  # walls only


@dataclass(frozen=True)
class _Measure:
    """How the walls' lengths or the corners' angles are checked against the plan."""

    name: str  # "wall" or "corner": the entry's index key and the flag path
    unit: str  # "Cm" or "Deg": planCm, seenCm, suggestCm
    seen_range: tuple[float, float]
    what: str
    digits: int  # a measured value is rounded to this many decimals
    min_diff: float  # closer to the plan than this: no suggestion, nothing to say
    max_diff: Callable[[float], float]  # further from the plan than this (given the plan value): not trusted
    not_sure: str
    reasons: bool = False  # the entry carries the model's `reason`


_WALLS = _Measure(
    "wall",
    "Cm",
    (MIN_WALL_CM, MAX_WALL_CM),
    "A length",
    0,
    LENGTH_MIN_DIFF_CM,
    length_max_diff_cm,
    NOT_SURE,
    reasons=True,
)
_CORNERS = _Measure(
    "corner", "Deg", ANGLE_DEG, "An angle", 1, ANGLE_MIN_DIFF_DEG, lambda _plan: ANGLE_MAX_DIFF_DEG, NOT_SURE_CORNER
)


def _checks(m: _Measure, answers: list[_Seen], plan: list[float], flags: Flags) -> list[dict[str, Any]]:
    """One entry per wall (or corner) of the plan: `not_seen` unless the model checked it. A measured value that
    differs enough is suggested only when the model is sure enough and the difference is believable."""
    n = len(plan)
    by_index: dict[int, _Seen] = {}
    for given in answers:
        i = _index(given.number, n)
        if i is None or i in by_index:
            flags.add(f"{m.name}s", "dropped", f"Lumen's check named a {m.name} twice or one that is not there.")
            continue
        by_index[i] = given
    out: list[dict[str, Any]] = []
    for i in range(n):
        entry: dict[str, Any] = {
            m.name: i,
            f"plan{m.unit}": plan[i],
            "status": "not_seen",
            f"seen{m.unit}": None,
            f"suggest{m.unit}": None,
            "confidence": 0.0,
        }
        if m.reasons:
            entry["reason"] = ""
        answer = by_index.get(i)
        if answer is not None:
            entry["status"] = answer.status
            entry["confidence"] = _unit(answer.confidence)
            if m.reasons:
                entry["reason"] = short_text(answer.reason or "", REASON_CHARS)
            if answer.status == "different" and answer.value is not None:
                path = f"{m.name}s[{i}]"
                seen = float(round(_clamp(answer.value, *m.seen_range, flags, path, m.what), m.digits))
                entry[f"seen{m.unit}"] = seen
                diff = abs(seen - plan[i])
                if diff >= m.min_diff:
                    if entry["confidence"] >= SUGGEST_MIN_CONFIDENCE and diff <= m.max_diff(plan[i]):
                        entry[f"suggest{m.unit}"] = seen
                    else:
                        flags.add(path, "dropped", m.not_sure)
        out.append(entry)
    return out


def _features(
    found: list[RawFeature], plan_cm: list[float], ceiling_cm: float, openings: list[dict[str, Any]], flags: Flags
) -> list[dict[str, Any]]:
    """Doors, windows and niches the plan does not have (or has elsewhere), placed on the plan's walls."""
    features: list[dict[str, Any]] = []
    too_many = False
    for f in found:
        i = _index(f.wall_number, len(plan_cm))
        if f.confidence < FEATURE_MIN_CONFIDENCE:
            continue  # not sure enough to show the owner
        if i is None:
            flags.add("features", "dropped", "Lumen saw a door or window on a wall that is not there.")
            continue
        if len(features) >= MAX_FEATURES:
            too_many = True
            continue
        path = f"features[{len(features)}]"
        length = plan_cm[i]
        center = _clamp(f.center_cm, 0.0, length, flags, path, "A position")
        lo = min(OPENING_WIDTH_CM[0], length)
        width = _clamp(f.width_cm, lo, min(OPENING_WIDTH_CM[1], length), flags, path, "A width")
        sill: float | None
        head: float | None
        if f.kind == "door":
            sill = None
            head = (
                None if f.head_cm is None else _clamp(f.head_cm, MIN_DOOR_HEAD_CM, ceiling_cm, flags, path, "A height")
            )
        else:
            top = ceiling_cm - SILL_BELOW_CEILING_CM
            sill = None if f.sill_cm is None else _clamp(f.sill_cm, 0.0, top, flags, path, "A height")
            low = (sill or 0.0) + MIN_WINDOW_HEIGHT_CM
            head = None if f.head_cm is None else _clamp(f.head_cm, low, ceiling_cm, flags, path, "A height")
        k = _index(f.plan_opening, len(openings))
        if k is not None and int(openings[k].get("wall", -1)) != i:
            k = None
        features.append(
            {
                "id": f"x{len(features) + 1}",
                "wall": i,
                "kind": f.kind,
                "centerCm": _round1(center),
                "widthCm": _round1(width),
                "sillCm": None if sill is None else _round1(sill),
                "headCm": None if head is None else _round1(head),
                "planOpening": k,
                "confidence": _unit(f.confidence),
            }
        )
    if too_many:
        flags.add("features", "dropped", "Lumen saw more doors and windows than it can show; the rest were left out.")
    return features


def _rectangle_rules(walls: list[dict[str, Any]], corners: list[dict[str, Any]], flags: Flags) -> None:
    """A rectangle stays a rectangle: opposite walls (0/2, 1/3) are one length, so their suggestions must agree;
    a single corner suggestion is dropped (a real rectangle that is a little off shows in its walls)."""
    for a, b in ((0, 2), (1, 3)):
        wa, wb = walls[a], walls[b]
        sa, sb = wa["suggestCm"], wb["suggestCm"]
        if sa is not None and sb is not None:
            if abs(sa - sb) <= RECT_PAIR_CM:
                both = float(round((sa + sb) / 2))
                wa["suggestCm"] = wb["suggestCm"] = both
            else:
                loser = wa if wa["confidence"] < wb["confidence"] else wb
                loser["suggestCm"] = None
                flags.add(f"walls[{loser['wall']}]", "dropped", DISAGREE)
        elif sa is not None or sb is not None:
            # One wall suggests a change its opposite wall's check says is not there.
            sure, other = (wa, wb) if sa is not None else (wb, wa)
            if other["status"] == "matches" and other["confidence"] >= sure["confidence"]:
                sure["suggestCm"] = None
                flags.add(f"walls[{sure['wall']}]", "dropped", DISAGREE)
    suggesting = [c for c in corners if c["suggestDeg"] is not None]
    if len(suggesting) < 2:
        for c in suggesting:
            c["suggestDeg"] = None
