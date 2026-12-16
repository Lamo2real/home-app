"""A room outline's walls and corners (docs/ROOM-PHOTOS.md "Words used here"): wall i runs from corner i to corner
i + 1 (the last one back to corner 0). Indexes are 0-based here; the prompt and the UI say "wall 1", "corner 1".
Coordinates are centimetres on the plan."""

from __future__ import annotations

import math
from collections.abc import Sequence

Poly = Sequence[Sequence[float]]

RIGHT_ANGLE_SLACK_DEG = 0.5  # as web/src/lib/layout-edit.ts isRectRoom
MIN_FLOOR_AREA_CM2 = 1000.0  # under 0.1 m²: not a room


def wall_lengths(poly: Poly) -> list[float]:
    n = len(poly)
    return [math.dist(poly[i], poly[(i + 1) % n]) for i in range(n)]


def _signed_area(poly: Poly) -> float:
    n = len(poly)
    return sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n)) / 2


def area(poly: Poly) -> float:
    """The floor area inside the outline, in cm²."""
    return abs(_signed_area(poly))


def corner_angles(poly: Poly) -> list[float]:
    """The angle inside the room at each corner, 0..360 degrees (over 180 at an inward corner of an L)."""
    n = len(poly)
    sign = 1.0 if _signed_area(poly) >= 0 else -1.0
    out = []
    for i in range(n):
        px, pz = poly[i - 1]
        cx, cz = poly[i]
        nx, nz = poly[(i + 1) % n]
        d1 = (cx - px, cz - pz)
        d2 = (nx - cx, nz - cz)
        turn = math.degrees(math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1]))
        out.append((180.0 - sign * turn) % 360.0)
    return out


def is_rectangle(poly: Poly) -> bool:
    return len(poly) == 4 and all(abs(a - 90.0) <= RIGHT_ANGLE_SLACK_DEG for a in corner_angles(poly))
