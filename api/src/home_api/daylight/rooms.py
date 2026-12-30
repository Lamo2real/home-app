"""Which daylight reaches which lamp, read from the stored floor plan (docs/DAYLIGHT.md "Automatic", "Rooms").

Pure. The plan is the stored dict (CONTRACT section 5); anything missing or odd in it is left out rather than
trusted. Plan up is (0, -1), and `site.northDeg` turns plan bearings into compass bearings.
"""

from __future__ import annotations

import itertools
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

Point = tuple[float, float]

WALL_THICKNESS = 0.15
WALL_HEIGHT = 2.6
SILL, HEAD = 0.9, 2.15
TYPICAL_WINDOW, TYPICAL_FLOOR = 1.5, 16.0  # m2: a room we know nothing about
NEAREST_HIT = 2.5  # m: anything nearer is the home's own wall, placed inexactly


@dataclass(frozen=True)
class Window:
    area: float
    bearing: float | None  # compass degrees it faces; None: not known, so no direct sun
    origin: Point = (0.0, 0.0)  # a little outside, on the plan
    north: float = 0.0
    edges: tuple[tuple[Point, Point], ...] = ()  # the building's own walls
    height: float = 0.0  # how far the building rises above the window


@dataclass(frozen=True)
class Room:
    windows: tuple[Window, ...]
    floor: float  # m2


TYPICAL = Room((Window(TYPICAL_WINDOW, None),), TYPICAL_FLOOR)


@dataclass(frozen=True)
class Home:
    rooms: Mapping[str, Room] = field(default_factory=dict)
    lamps: Mapping[str, str] = field(default_factory=dict)  # Hue light id -> plan room id
    hue_rooms: Mapping[str, str] = field(default_factory=dict)  # Hue room id -> plan room id

    def room_for(self, light_id: str, hue_room_id: str | None) -> Room:
        room_id = self.lamps.get(light_id) or self.hue_rooms.get(hue_room_id or "")
        return self.rooms.get(room_id or "", TYPICAL)


def shade(window: Window, azimuth: float, elevation: float) -> float:
    """How much of the direct sun gets past the home's own building, 0..1."""
    if not window.edges:
        return 1.0
    angle = math.radians(window.north + azimuth)
    ray = (math.sin(angle), -math.cos(angle))
    near: float | None = None
    for a, b in window.edges:
        hit = _ray_hit(window.origin, ray, a, b)
        if hit is not None and hit >= NEAREST_HIT and (near is None or hit < near):
            near = hit
    if near is None:
        return 1.0
    edge = math.degrees(math.atan(window.height / near))
    return min(1.0, max(0.0, (elevation - edge) / 4 + 0.5))


def _ray_hit(origin: Point, ray: Point, a: Point, b: Point) -> float | None:
    ex, ey = b[0] - a[0], b[1] - a[1]
    cross = ray[0] * ey - ray[1] * ex
    if abs(cross) < 1e-12:
        return None
    ox, oy = a[0] - origin[0], a[1] - origin[1]
    along = (ox * ey - oy * ex) / cross
    on_edge = (ox * ray[1] - oy * ray[0]) / cross
    return along if along > 0 and 0 <= on_edge <= 1 else None


def _number(value: Any, fallback: float) -> float:
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else fallback


def _point(value: Any) -> Point | None:
    if not isinstance(value, list | tuple) or len(value) != 2:
        return None
    x, y = _number(value[0], math.nan), _number(value[1], math.nan)
    return (x, y) if math.isfinite(x) and math.isfinite(y) else None


def _ring(value: Any) -> list[Point]:
    points = [p for raw in value if (p := _point(raw)) is not None] if isinstance(value, list) else []
    return points if len(points) >= 3 else []


def _edges(ring: Sequence[Point]) -> list[tuple[Point, Point]]:
    return list(itertools.pairwise([*ring, ring[0]])) if ring else []


def _dicts(value: Any) -> list[dict[str, Any]]:
    return [v for v in value if isinstance(v, dict)] if isinstance(value, list) else []


def area(ring: Sequence[Point]) -> float:
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in _edges(ring))) / 2


def _inside(p: Point, ring: Sequence[Point]) -> bool:
    inside = False
    for a, b in _edges(ring):
        if (a[1] > p[1]) != (b[1] > p[1]) and p[0] < a[0] + (p[1] - a[1]) * (b[0] - a[0]) / (b[1] - a[1]):
            inside = not inside
    return inside


def _distance(p: Point, a: Point, b: Point) -> float:
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = dx * dx + dy * dy
    t = 0.0 if length == 0 else min(1.0, max(0.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)


def _building(layout: Mapping[str, Any]) -> tuple[tuple[tuple[Point, Point], ...], float]:
    """The building's walls, and how far it rises above a window on the home's floor."""
    raw = layout.get("building")
    if not isinstance(raw, dict):
        return (), 0.0
    holes = raw.get("holes")
    rings = [_ring(raw.get("footprint")), *(_ring(h) for h in (holes if isinstance(holes, list) else []))]
    edges = tuple(edge for ring in rings for edge in _edges(ring))
    floors = _number(raw.get("levels"), 1) - _number(raw.get("floor"), 0)
    return edges, max(0.0, floors * _number(raw.get("levelHeight"), 3) - 1.5)


def read(layout: Mapping[str, Any] | None, north: float) -> Home:
    """The plan as Automatic needs it. An example plan, or one with no window at all, tells it nothing."""
    if not layout or layout.get("placeholder"):
        return Home()
    polygons = {str(r.get("id")): ring for r in _dicts(layout.get("rooms")) if (ring := _ring(r.get("polygon")))}
    balconies = {str(r.get("id")) for r in _dicts(layout.get("rooms")) if r.get("archetype") == "balcony"}
    walls = _dicts(layout.get("walls"))
    if not any(o.get("kind") == "window" for w in walls for o in _dicts(w.get("openings"))):
        return Home()
    edges, height = _building(layout)
    windows: dict[str, list[Window]] = {room_id: [] for room_id in polygons}
    for wall in walls:
        a, b = _point(wall.get("a")), _point(wall.get("b"))
        if a is None or b is None or a == b:
            continue
        length = math.dist(a, b)
        unit = ((b[0] - a[0]) / length, (b[1] - a[1]) / length)
        reach = _number(wall.get("thickness"), WALL_THICKNESS) + 0.15
        for opening in _dicts(wall.get("openings")):
            if opening.get("kind") != "window":
                continue
            at = _number(opening.get("at"), 0.0)
            p = (a[0] + unit[0] * at, a[1] + unit[1] * at)
            top = min(_number(opening.get("head"), HEAD), _number(wall.get("height"), WALL_HEIGHT))
            size = max(0.0, _number(opening.get("width"), 0.0) * (top - _number(opening.get("sill"), SILL)))
            for room_id, ring in polygons.items():
                if min(_distance(p, c, d) for c, d in _edges(ring)) > reach:
                    continue
                sides = [(-unit[1], unit[0]), (unit[1], -unit[0])]
                out = [n for n in sides if not _inside((p[0] + n[0] * 0.4, p[1] + n[1] * 0.4), ring)]
                if len(out) != 1:
                    continue
                n = out[0]
                beyond = (p[0] + n[0] * 0.4, p[1] + n[1] * 0.4)
                if any(
                    other != room_id and other not in balconies and _inside(beyond, polygon)
                    for other, polygon in polygons.items()
                ):
                    continue  # a window into another room
                bearing = (math.degrees(math.atan2(n[0], -n[1])) - north) % 360
                origin = (p[0] + n[0] * 0.3, p[1] + n[1] * 0.3)
                windows[room_id].append(Window(size, bearing, origin, north, edges, height))
    rooms = {room_id: Room(tuple(windows[room_id]), area(ring)) for room_id, ring in polygons.items()}
    lamps = {
        str(light): str(f.get("roomId"))
        for f in _dicts(layout.get("fixtures"))
        if f.get("hueLightId") and str(f.get("roomId")) in rooms
        for light in (f["hueLightId"], *(f["bulbs"] if isinstance(f.get("bulbs"), list) else []))
    }
    hue_rooms: dict[str, str] = {}
    for room in _dicts(layout.get("rooms")):
        if room.get("hueRoomId") and str(room.get("id")) in rooms:
            hue_rooms.setdefault(str(room["hueRoomId"]), str(room.get("id")))
    return Home(rooms, lamps, hue_rooms)
