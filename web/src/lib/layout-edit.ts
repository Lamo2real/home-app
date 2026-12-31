/**
 * Pure editing operations on a HomeLayout (docs/LAYOUT-EDITOR.md).
 *
 * Every operation takes a layout and returns a new one; the input is never mutated, and the
 * parts that did not change are shared with it. An operation that cannot apply (unknown id,
 * out-of-range index, a shape that cannot be drawn, a limit reached) returns the same layout
 * object, so callers can tell "nothing happened" by identity. Every change sets
 * `placeholder: false`.
 *
 * Units: metres. Plan x = layout x, plan y = layout z; heights are the layout y.
 */
import type {
  Building, Fixture, FixtureKind, Furniture, HomeLayout, LayoutRoom, Opening, RoomArchetype, Shade, Site, Wall,
} from '../../../shared/contract';
import { followSite, homeMiddle } from './building';
import { bulbsOf, joinedName, MAX_BULBS, NAME_MAX } from './bulbs';
import {
  archetypeLabel, catalogItem, defaultFloor, defaultShade, FIXTURE_FIELDS, FIXTURE_RANGES, furnitureLabel, furnitureSize, isFixtureKind, lampKind, lengthRange,
  resolveFixture, SHADE_STYLES, TOPS, UNKNOWN_FURNITURE_SIZE, type FixtureField, type FloorKind,
} from './catalog';
import { clashes, clashWords, thingKey } from './clash';
import { clamp } from './math';

export type Point = [number, number];

export type ElementRef =
  | { type: 'wall'; index: number }
  | { type: 'opening'; wall: number; index: number }
  | { type: 'room'; id: string }
  | { type: 'furniture'; id: string }
  | { type: 'fixture'; id: string };

export type LayoutWarning = { ref: ElementRef; message: string };

/** What the API accepts (api/src/home_api/models.py); edits stay inside these. */
export const LIMITS = {
  coord: 200,
  size: 50,
  walls: 500,
  rooms: 200,
  furniture: 1000,
  fixtures: 500,
  openingsPerWall: 40,
  roomCorners: 100,
  name: 80,
} as const;

export const WALL_DEFAULTS = { thickness: 0.12, height: 2.5 } as const;
export const DOOR_DEFAULTS = { width: 0.9, head: 2.1 } as const;
export const WINDOW_DEFAULTS = { width: 1.2, sill: 0.9, head: 2.15 } as const;
/** Ends closer than this are one joint and move together. */
export const JOIN_TOLERANCE = 0.001;
/** Wall ends snap to other wall ends within this distance. */
export const END_SNAP_RADIUS = 0.15;
/** Offset of a duplicate from its original, on both axes. */
const DUPLICATE_OFFSET = 0.2;

const MIN_SIZE = 0.01;
const MIN_OPENING = 0.1;

// ---------- numbers ----------

/** Rounds to a micrometre, so repeated edits don't accumulate float noise (3.47 stays 3.47). */
export const r6 = (v: number) => {
  const out = Math.round(v * 1e6) / 1e6;
  return Object.is(out, -0) ? 0 : out;
};
const coord = (v: number) => r6(clamp(Number.isFinite(v) ? v : 0, -LIMITS.coord, LIMITS.coord));
const size = (v: number) => r6(clamp(Number.isFinite(v) ? v : MIN_SIZE, MIN_SIZE, LIMITS.size));
const elevation = (v: number) => r6(clamp(Number.isFinite(v) ? v : 0, 0, LIMITS.size));
const pt = (p: Point): Point => [coord(p[0]), coord(p[1])];
const finitePoint = (p: Point) => Number.isFinite(p[0]) && Number.isFinite(p[1]);

/** Rounds `v` to the nearest multiple of `step` (metres); a step of 0 or less leaves it as is. */
export function snap(v: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(v)) return v;
  return r6(Math.round(v / step) * step);
}

export function snapPoint(p: Point, step: number): Point {
  return [snap(p[0], step), snap(p[1], step)];
}

/** Angle in degrees in (-180, 180], one decimal place at most kept as typed. */
export function normalizeDegrees(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let d = deg % 360;
  if (d <= -180) d += 360;
  if (d > 180) d -= 360;
  return r6(d);
}

let idCounter = 0;
/** A new id, unique on this device and very unlikely to collide with another's. */
export function newId(prefix: string): string {
  idCounter = (idCounter + 1) % 1296;
  // randomUUID exists only in secure contexts: the dev server opened over plain http on the LAN lacks it.
  const rand = 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  const clean = prefix.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'el';
  return `${clean}-${Date.now().toString(36)}${idCounter.toString(36).padStart(2, '0')}${rand}`;
}

// ---------- geometry ----------

export const distance = (p: Point, q: Point) => Math.hypot(q[0] - p[0], q[1] - p[1]);

/** Shoelace area; positive for the winding the demo layout uses (CONTRACT §5 "counter-clockwise"). */
export function signedArea(poly: Point[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, z0] = poly[i]!;
    const [x1, z1] = poly[(i + 1) % poly.length]!;
    s += x0 * z1 - x1 * z0;
  }
  return s / 2;
}

export function polygonArea(poly: Point[]): number {
  return Math.abs(signedArea(poly));
}

export function roomArea(room: LayoutRoom): number {
  return polygonArea(room.polygon);
}

/** Mean of the corners (what lib/placement.ts uses for a room's centre). */
export function polygonCentroid(poly: Point[]): Point {
  let x = 0, z = 0;
  for (const [px, pz] of poly) { x += px; z += pz; }
  return poly.length ? [x / poly.length, z / poly.length] : [0, 0];
}

export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  const [x, z] = p;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const onSegment = (p: Point, q: Point, r: Point) =>
  Math.min(p[0], r[0]) - 1e-9 <= q[0] && q[0] <= Math.max(p[0], r[0]) + 1e-9
  && Math.min(p[1], r[1]) - 1e-9 <= q[1] && q[1] <= Math.max(p[1], r[1]) + 1e-9;

/** True when segments p1-p2 and q1-q2 touch or cross. */
function segmentsIntersect(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const d1 = cross(q1, q2, p1), d2 = cross(q1, q2, p2), d3 = cross(p1, p2, q1), d4 = cross(p1, p2, q2);
  const eps = 1e-12;
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
  if (Math.abs(d1) <= eps && onSegment(q1, p1, q2)) return true;
  if (Math.abs(d2) <= eps && onSegment(q1, p2, q2)) return true;
  if (Math.abs(d3) <= eps && onSegment(p1, q1, p2)) return true;
  if (Math.abs(d4) <= eps && onSegment(p1, q2, p2)) return true;
  return false;
}

/** True when the outline crosses or touches itself (edges that are not neighbours meet). */
export function isSelfIntersecting(poly: Point[]): boolean {
  const n = poly.length;
  if (n < 4) return n === 3 && polygonArea(poly) < 1e-9;
  for (let i = 0; i < n; i++) {
    const a1 = poly[i]!, a2 = poly[(i + 1) % n]!;
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbours share a corner
      if (segmentsIntersect(a1, a2, poly[j]!, poly[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

export function wallLength(w: Wall): number {
  return distance(w.a, w.b);
}

/** Direction from a to b in degrees, counter-clockwise on the plan (plan y points down), in (-180, 180]. */
export function wallAngle(w: Wall): number {
  const deg = (Math.atan2(-(w.b[1] - w.a[1]), w.b[0] - w.a[0]) * 180) / Math.PI;
  return normalizeDegrees(deg);
}

/** Point `at` metres along the wall from its start. */
export function pointOnWall(w: Wall, at: number): Point {
  const len = wallLength(w);
  if (len === 0) return [w.a[0], w.a[1]];
  const t = at / len;
  return [w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t];
}

/** Distance along the wall of the point on it nearest `p` (not clamped). */
export function projectOnWall(w: Wall, p: Point): number {
  const len = wallLength(w);
  if (len === 0) return 0;
  return ((p[0] - w.a[0]) * (w.b[0] - w.a[0]) + (p[1] - w.a[1]) * (w.b[1] - w.a[1])) / len;
}

/** Shortest distance from `p` to the wall's centre line. */
export function distanceToWall(w: Wall, p: Point): number {
  const len = wallLength(w);
  const at = clamp(projectOnWall(w, p), 0, len);
  return distance(p, pointOnWall(w, at));
}

/** The room the point stands in (the smallest one when rooms overlap), else null. */
export function roomAt(layout: HomeLayout, p: Point): LayoutRoom | null {
  let best: LayoutRoom | null = null;
  let bestArea = Infinity;
  for (const r of layout.rooms) {
    if (r.polygon.length < 3 || !pointInPolygon(p, r.polygon)) continue;
    const a = polygonArea(r.polygon);
    if (a < bestArea) { best = r; bestArea = a; }
  }
  return best;
}

/** The room whose centre is closest to the point, else null when there are no rooms. */
function nearestRoom(layout: HomeLayout, p: Point): LayoutRoom | null {
  let best: LayoutRoom | null = null;
  let bestD = Infinity;
  for (const r of layout.rooms) {
    const d = distance(p, polygonCentroid(r.polygon));
    if (d < bestD) { best = r; bestD = d; }
  }
  return best;
}

/**
 * Nearest wall end to `p` within `radius`, else `p` unchanged. `ignore` lists ends that must not
 * snap to themselves (the end being dragged and the ends joined to it).
 */
export function snapToWallEnds(
  layout: HomeLayout, p: Point, radius = END_SNAP_RADIUS, ignore: { wall: number; end: 'a' | 'b' }[] = [],
): Point {
  let best: Point | null = null;
  let bestD = radius;
  layout.walls.forEach((w, i) => {
    for (const end of ['a', 'b'] as const) {
      if (ignore.some((x) => x.wall === i && x.end === end)) continue;
      const q = w[end];
      const d = distance(p, q);
      if (d <= bestD) { best = [q[0], q[1]]; bestD = d; }
    }
  });
  return best ?? p;
}

/** One end of one wall. */
export type WallEndRef = { wall: number; end: 'a' | 'b' };

/** Ends of every wall at the same point as `p` (within JOIN_TOLERANCE). */
export function wallEndsAt(layout: HomeLayout, p: Point): WallEndRef[] {
  const out: WallEndRef[] = [];
  layout.walls.forEach((w, i) => {
    if (distance(w.a, p) <= JOIN_TOLERANCE) out.push({ wall: i, end: 'a' });
    if (distance(w.b, p) <= JOIN_TOLERANCE) out.push({ wall: i, end: 'b' });
  });
  return out;
}

type WallDistances = { left: number | null; right: number | null; up: number | null; down: number | null };

/**
 * Distance in metres from `p` to the nearest wall face in each plan direction (left = -x,
 * right = +x, up = -z, down = +z), for the dimension guides while dragging. `half` is the
 * dragged item's half extent on x and z, so distances run from its edges. Null: no wall that way.
 */
export function nearestWallDistances(layout: HomeLayout, p: Point, half: Point = [0, 0]): WallDistances {
  const dirs = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
  const out: WallDistances = { left: null, right: null, up: null, down: null };
  for (const key of Object.keys(dirs) as (keyof WallDistances)[]) {
    const [dx, dz] = dirs[key];
    const extent = dx !== 0 ? half[0] : half[1];
    let best = Infinity;
    for (const w of layout.walls) {
      const ex = w.b[0] - w.a[0], ez = w.b[1] - w.a[1];
      const len = Math.hypot(ex, ez);
      if (len === 0) continue;
      const denom = dx * ez - dz * ex;
      if (Math.abs(denom) < 1e-12) continue; // parallel to the ray
      const ox = w.a[0] - p[0], oz = w.a[1] - p[1];
      const t = (ox * ez - oz * ex) / denom; // along the ray
      const u = (ox * dz - oz * dx) / denom; // along the wall, 0..1
      if (t < -1e-9 || u < -1e-9 || u > 1 + 1e-9) continue;
      // The face is half a thickness closer, measured along the ray.
      const sin = Math.abs(denom) / len;
      const face = ((w.thickness ?? WALL_DEFAULTS.thickness) / 2) / sin;
      const d = Math.max(0, t - face - extent);
      if (d < best) best = d;
    }
    out[key] = best === Infinity ? null : r6(best);
  }
  return out;
}

// ---------- layout basics ----------

const touch = (l: HomeLayout, patch: Partial<HomeLayout>): HomeLayout => ({ ...l, ...patch, placeholder: false });
const clipName = (s: string) => s.slice(0, LIMITS.name);

/** A layout with nothing in it, ready to draw on. */
export function emptyLayout(name = 'My home'): HomeLayout {
  return { version: 0, name: clipName(name), placeholder: false, rooms: [], walls: [], fixtures: [], furniture: [] };
}

export function renameLayout(l: HomeLayout, name: string): HomeLayout {
  const n = clipName(name.trim());
  return n === l.name ? l : touch(l, { name: n });
}

// ---------- site (docs/LIVE-SUN.md) ----------

/** Decimals kept for latitude and longitude (~10 m), as the API stores them. */
export const SITE_DECIMALS = 4;
const roundTo = (v: number, decimals: number) => {
  const k = 10 ** decimals;
  const out = Math.round(v * k) / k;
  return Object.is(out, -0) ? 0 : out;
};

/** A compass angle in [0, 360), one decimal (359.96 wraps to 0). */
export function normalizeNorth(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const d = roundTo(((deg % 360) + 360) % 360, 1);
  return d >= 360 ? 0 : d;
}

export const validLatitude = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -90 && v <= 90;
export const validLongitude = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= -180 && v <= 180;

/**
 * Sets where the home is and which way it faces (CONTRACT v1.4 `site`). `patch` changes only the
 * fields it names; a new site needs both `lat` and `lon` (`northDeg` defaults to 0). Coordinates
 * are kept to 4 decimals, north to one decimal in [0, 360). `null` removes the site. A value out of
 * range, or a patch that changes nothing, returns the same layout.
 */
export function setSite(l: HomeLayout, patch: Partial<Site> | null): HomeLayout {
  if (patch === null) {
    if (!l.site) return l;
    const { site: _gone, ...rest } = l;
    return touch(rest as HomeLayout, {});
  }
  const cur = l.site;
  const lat = patch.lat !== undefined ? patch.lat : cur?.lat;
  const lon = patch.lon !== undefined ? patch.lon : cur?.lon;
  const north = patch.northDeg !== undefined ? patch.northDeg : cur?.northDeg ?? 0;
  if (!validLatitude(lat) || !validLongitude(lon) || !Number.isFinite(north)) return l;
  const site: Site = { lat: roundTo(lat, SITE_DECIMALS), lon: roundTo(lon, SITE_DECIMALS), northDeg: normalizeNorth(north) };
  if (cur && cur.lat === site.lat && cur.lon === site.lon && cur.northDeg === site.northDeg) return l;
  // The building stays put in the world (docs/BUILDING.md "Keeping things in step").
  if (cur && l.building) return touch(l, { site, building: followSite(l.building, cur, site, homeMiddle(l.rooms)) });
  return touch(l, { site });
}

/**
 * Sets the building the home is in (CONTRACT v1.13), with the north it was placed by: both change together, and
 * the building is not turned again by the new north. `null` removes it. Needs a site to set one.
 */
export function setBuilding(l: HomeLayout, building: Building | null, northDeg?: number): HomeLayout {
  if (building === null) {
    if (!l.building) return l;
    const { building: _gone, ...rest } = l;
    return touch(rest as HomeLayout, {});
  }
  if (!l.site) return l;
  const site = northDeg === undefined ? l.site : { ...l.site, northDeg: normalizeNorth(northDeg) };
  // The answer about the street (CONTRACT v1.32) goes with that building on the map: the one the home has now counts,
  // not what a draft still holds, and another building is asked about anew.
  const next = structuredClone(building), had = l.building?.osmId === next.osmId ? l.building?.streetOk : undefined;
  if (had === undefined) delete next.streetOk; else next.streetOk = had;
  return touch(l, { site, building: next });
}

/** `l` with the answer about the street round its building `osmId` (CONTRACT v1.32); `l` itself when nothing changes. */
export function withStreetAnswer(l: HomeLayout, osmId: string, ok: boolean): HomeLayout {
  return l.building?.osmId === osmId && l.building.streetOk !== ok ? { ...l, building: { ...l.building, streetOk: ok } } : l;
}

/** Which way is north on the plan (clockwise from plan up). Needs a site: without one, nothing changes. */
export function setNorth(l: HomeLayout, deg: number): HomeLayout {
  return l.site ? setSite(l, { northDeg: deg }) : l;
}

/** True when the element the ref names exists in the layout. */
export function elementExists(l: HomeLayout, ref: ElementRef): boolean {
  switch (ref.type) {
    case 'wall': return !!l.walls[ref.index];
    case 'opening': return !!l.walls[ref.wall]?.openings?.[ref.index];
    case 'room': return l.rooms.some((r) => r.id === ref.id);
    case 'furniture': return l.furniture.some((f) => f.id === ref.id);
    case 'fixture': return l.fixtures.some((f) => f.id === ref.id);
  }
}

export function sameRef(a: ElementRef | null, b: ElementRef | null): boolean {
  if (!a || !b) return a === b;
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'wall': return a.index === (b as typeof a).index;
    case 'opening': return a.wall === (b as typeof a).wall && a.index === (b as typeof a).index;
    default: return a.id === (b as { id: string }).id;
  }
}

/** Room an item at `p` belongs to: the one it stands in, else the nearest, else `fallback`. */
function roomIdFor(l: HomeLayout, p: Point, fallback: string): string {
  return roomAt(l, p)?.id ?? nearestRoom(l, p)?.id ?? fallback;
}

/** On a move: the room it now stands in; outside every room it keeps the one it had. */
function roomIdAfterMove(l: HomeLayout, p: Point, current: string): string {
  const inside = roomAt(l, p)?.id;
  if (inside) return inside;
  if (l.rooms.some((r) => r.id === current)) return current;
  return nearestRoom(l, p)?.id ?? current;
}

// ---------- walls ----------

function setWall(l: HomeLayout, index: number, wall: Wall): HomeLayout {
  const walls = l.walls.slice();
  walls[index] = wall;
  return touch(l, { walls });
}

/** A new wall from a to b. Walls shorter than 1 cm or longer than 50 m are not added. */
export function addWall(l: HomeLayout, a: Point, b: Point, opts: { thickness?: number; height?: number } = {}): HomeLayout {
  if (!finitePoint(a) || !finitePoint(b) || l.walls.length >= LIMITS.walls) return l;
  const pa = pt(a), pb = pt(b);
  if (distance(pa, pb) < MIN_SIZE || distance(pa, pb) > LIMITS.size + 1e-9) return l;
  const wall: Wall = {
    a: pa, b: pb,
    thickness: size(opts.thickness ?? WALL_DEFAULTS.thickness),
    height: size(opts.height ?? WALL_DEFAULTS.height),
  };
  return touch(l, { walls: [...l.walls, wall] });
}

/** True when a wall would come out longer than the API accepts and longer than it was. */
const tooLong = (before: Wall, after: Wall) => wallLength(after) > LIMITS.size + 1e-9 && wallLength(after) > wallLength(before) + 1e-9;

/**
 * Moves one end of a wall to `p`. `joined` says which other wall ends go with it:
 * - true (default): every end that is at the same point (within 1 mm) now, so corners stay closed;
 * - false: none;
 * - a list: exactly those ends. A drag works the list out once, when it starts, so passing over
 *   another wall's end on the way never picks that wall up.
 * Refused (same layout) when a wall would collapse, or grow past 50 m.
 */
export function moveWallEnd(l: HomeLayout, index: number, end: 'a' | 'b', p: Point, joined: boolean | WallEndRef[] = true): HomeLayout {
  const w = l.walls[index];
  if (!w || !finitePoint(p)) return l;
  const from = w[end];
  const to = pt(p);
  const other = end === 'a' ? w.b : w.a;
  if (distance(to, other) < MIN_SIZE) return l; // would collapse the wall
  if (to[0] === from[0] && to[1] === from[1]) return l;
  const moving = joined === true ? wallEndsAt(l, from) : joined === false ? [] : joined.filter((m) => !!l.walls[m.wall]);
  if (!moving.some((m) => m.wall === index && m.end === end)) moving.push({ wall: index, end });
  const walls = l.walls.slice();
  for (const m of moving) {
    const cur = walls[m.wall]!;
    const keep = m.end === 'a' ? cur.b : cur.a;
    if (m.wall !== index && distance(to, keep) < MIN_SIZE) continue; // never collapse a joined wall
    const next = { ...cur, [m.end]: to };
    if (tooLong(l.walls[m.wall]!, next)) return l;
    walls[m.wall] = next;
  }
  return touch(l, { walls });
}

/** The ends joined to each end of a wall (not counting the wall itself), as moveWall uses them. */
export function wallJoints(l: HomeLayout, index: number): { a: WallEndRef[]; b: WallEndRef[] } {
  const w = l.walls[index];
  if (!w) return { a: [], b: [] };
  return {
    a: wallEndsAt(l, w.a).filter((m) => m.wall !== index),
    b: wallEndsAt(l, w.b).filter((m) => m.wall !== index),
  };
}

/**
 * Moves a whole wall; the ends joined to it follow, stretching the neighbouring walls. `joined`:
 * true (default) works out the joined ends from where the wall is now; false moves it alone; or
 * pass the ends to move with each of its ends (a drag passes what was joined when it started).
 */
export function moveWall(
  l: HomeLayout, index: number, dx: number, dz: number, joined: boolean | { a: WallEndRef[]; b: WallEndRef[] } = true,
): HomeLayout {
  const w = l.walls[index];
  if (!w || !Number.isFinite(dx) || !Number.isFinite(dz) || (dx === 0 && dz === 0)) return l;
  const na = pt([w.a[0] + dx, w.a[1] + dz]);
  const nb = pt([w.b[0] + dx, w.b[1] + dz]);
  const walls = l.walls.slice();
  if (joined !== false) {
    const j = joined === true ? wallJoints(l, index) : joined;
    const atA = j.a.filter((m) => m.wall !== index && !!l.walls[m.wall]);
    const atB = j.b.filter((m) => m.wall !== index && !!l.walls[m.wall]);
    for (const [ends, to] of [[atA, na], [atB, nb]] as const) {
      for (const m of ends) {
        const cur = walls[m.wall]!;
        const keep = m.end === 'a' ? cur.b : cur.a;
        // A wall joined at both ends moves along; otherwise it stretches, unless that would collapse it.
        if (distance(to, keep) < MIN_SIZE && !(atA.some((x) => x.wall === m.wall) && atB.some((x) => x.wall === m.wall))) continue;
        const next = { ...cur, [m.end]: to };
        if (tooLong(l.walls[m.wall]!, next)) return l;
        walls[m.wall] = next;
      }
    }
  }
  walls[index] = { ...w, a: na, b: nb };
  return touch(l, { walls });
}

type WallPatch = { a?: Point; b?: Point; thickness?: number; height?: number };

/**
 * Exact fields from the inspector. Ends move their joined ends too, like a drag: those at the
 * same point now, or exactly `joints` when given (the inspector keeps what was joined before its
 * own edits, so typing x then y never passes through, and picks up, another wall's end).
 */
export function updateWall(l: HomeLayout, index: number, patch: WallPatch, joints?: { a?: WallEndRef[]; b?: WallEndRef[] }): HomeLayout {
  const w = l.walls[index];
  if (!w) return l;
  let out = l;
  if (patch.a) out = moveWallEnd(out, index, 'a', patch.a, joints?.a ?? true);
  if (patch.b) out = moveWallEnd(out, index, 'b', patch.b, joints?.b ?? true);
  const cur = out.walls[index]!;
  const next: Wall = { ...cur };
  let changed = false;
  if (patch.thickness !== undefined && Number.isFinite(patch.thickness)) {
    next.thickness = size(patch.thickness); changed ||= next.thickness !== cur.thickness;
  }
  if (patch.height !== undefined && Number.isFinite(patch.height)) {
    next.height = size(patch.height); changed ||= next.height !== cur.height;
    if (next.openings) {
      const h = next.height;
      next.openings = next.openings.map((o) => fitOpening(o, wallLength(next), h));
    }
  }
  return changed ? setWall(out, index, next) : out;
}

/** Keeps the start and direction; moves the end (and what is joined to it). */
export function setWallLength(l: HomeLayout, index: number, length: number): HomeLayout {
  const w = l.walls[index];
  if (!w || !Number.isFinite(length)) return l;
  const len = clamp(length, MIN_SIZE, LIMITS.size);
  const cur = wallLength(w);
  const ux = cur > 0 ? (w.b[0] - w.a[0]) / cur : 1;
  const uz = cur > 0 ? (w.b[1] - w.a[1]) / cur : 0;
  return moveWallEnd(l, index, 'b', [w.a[0] + ux * len, w.a[1] + uz * len]);
}

/** Keeps the start and length; turns the wall to `degrees` (same convention as wallAngle). */
export function setWallAngle(l: HomeLayout, index: number, degrees: number): HomeLayout {
  const w = l.walls[index];
  if (!w || !Number.isFinite(degrees)) return l;
  const len = wallLength(w);
  const rad = (normalizeDegrees(degrees) * Math.PI) / 180;
  return moveWallEnd(l, index, 'b', [w.a[0] + Math.cos(rad) * len, w.a[1] - Math.sin(rad) * len]);
}

/** Removes the wall and its doors and windows. */
export function deleteWall(l: HomeLayout, index: number): HomeLayout {
  if (!l.walls[index]) return l;
  return touch(l, { walls: l.walls.filter((_, i) => i !== index) });
}

// ---------- openings ----------

/** Fits an opening inside a wall of length `len` and height `wallHeight`. */
function fitOpening(o: Opening, len: number, wallHeight: number = WALL_DEFAULTS.height): Opening {
  const width = r6(clamp(o.width, Math.min(MIN_OPENING, len), Math.max(Math.min(len, LIMITS.size), MIN_SIZE)));
  const at = r6(clamp(o.at, width / 2, Math.max(width / 2, len - width / 2)));
  const out: Opening = { ...o, at, width };
  const headDefault = o.kind === 'door' ? DOOR_DEFAULTS.head : WINDOW_DEFAULTS.head;
  const head = r6(clamp(o.head ?? headDefault, MIN_OPENING, Math.max(MIN_OPENING, wallHeight)));
  if (o.head !== undefined) out.head = head;
  if (o.kind === 'door') delete out.sill;
  else if (o.sill !== undefined) out.sill = r6(clamp(o.sill, 0, Math.max(0, head - MIN_OPENING)));
  return out;
}

function setOpenings(l: HomeLayout, wall: number, openings: Opening[]): HomeLayout {
  const w = l.walls[wall]!;
  const next: Wall = { ...w };
  if (openings.length) next.openings = openings; else delete next.openings;
  return setWall(l, wall, next);
}

/** A door or window centred `at` metres from the wall's start, kept inside the wall. */
export function addOpening(
  l: HomeLayout, wall: number, kind: Opening['kind'], at: number,
  opts: { width?: number; sill?: number; head?: number } = {},
): HomeLayout {
  const w = l.walls[wall];
  if (!w || !Number.isFinite(at)) return l;
  const len = wallLength(w);
  const list = w.openings ?? [];
  if (len < MIN_OPENING || list.length >= LIMITS.openingsPerWall) return l;
  const o: Opening = kind === 'door'
    ? { at, width: opts.width ?? DOOR_DEFAULTS.width, kind, head: opts.head ?? DOOR_DEFAULTS.head }
    : { at, width: opts.width ?? WINDOW_DEFAULTS.width, kind, sill: opts.sill ?? WINDOW_DEFAULTS.sill, head: opts.head ?? WINDOW_DEFAULTS.head };
  return setOpenings(l, wall, [...list, fitOpening(o, len, w.height ?? WALL_DEFAULTS.height)]);
}

/** Exact fields. Pass `sill: null` to fall back to the default sill. */
export function updateOpening(
  l: HomeLayout, wall: number, index: number,
  patch: { at?: number; width?: number; kind?: Opening['kind']; sill?: number | null; head?: number | null },
): HomeLayout {
  const w = l.walls[wall];
  const o = w?.openings?.[index];
  if (!w || !o) return l;
  const next: Opening = { ...o };
  if (patch.at !== undefined && Number.isFinite(patch.at)) next.at = patch.at;
  if (patch.width !== undefined && Number.isFinite(patch.width)) next.width = patch.width;
  if (patch.kind) next.kind = patch.kind;
  if (patch.sill === null) delete next.sill;
  else if (patch.sill !== undefined && Number.isFinite(patch.sill)) next.sill = patch.sill;
  if (patch.head === null) delete next.head;
  else if (patch.head !== undefined && Number.isFinite(patch.head)) next.head = patch.head;
  if (next.kind === 'window' && next.sill === undefined && o.kind === 'door') next.sill = WINDOW_DEFAULTS.sill;
  const fitted = fitOpening(next, wallLength(w), w.height ?? WALL_DEFAULTS.height);
  if (JSON.stringify(fitted) === JSON.stringify(o)) return l;
  const openings = w.openings!.slice();
  openings[index] = fitted;
  return setOpenings(l, wall, openings);
}

/** Slides an opening along its wall to `at` (clamped inside the wall). */
export function moveOpening(l: HomeLayout, wall: number, index: number, at: number): HomeLayout {
  return updateOpening(l, wall, index, { at });
}

export function deleteOpening(l: HomeLayout, wall: number, index: number): HomeLayout {
  const w = l.walls[wall];
  if (!w?.openings?.[index]) return l;
  return setOpenings(l, wall, w.openings.filter((_, i) => i !== index));
}

/**
 * Every window with an id, unique in the layout (CONTRACT v1.12, docs/WINDOW-VIEWS.md "Window ids"): its views are
 * kept under it. A window without one, or with one another opening already uses, gets a new one. The same layout
 * when every window has its own; unlike the edits, this never touches `placeholder`.
 */
export function withWindowIds(l: HomeLayout, makeId: () => string = () => newId('win')): HomeLayout {
  const seen = new Set<string>();
  let changed = false;
  const walls = l.walls.map((w) => {
    let mine = false;
    const openings = w.openings?.map((o) => {
      if (o.kind !== 'window' && !o.id) return o;
      if (o.id && !seen.has(o.id)) { seen.add(o.id); return o; }
      if (o.kind !== 'window') { mine = true; const { id: _dup, ...door } = o; return door; }
      let id = makeId();
      while (seen.has(id)) id = makeId();
      seen.add(id);
      mine = true;
      return { ...o, id };
    });
    if (!mine) return w;
    changed = true;
    return { ...w, openings };
  });
  return changed ? { ...l, walls } : l;
}

// ---------- rooms ----------

type RoomProps = {
  id?: string;
  name?: string;
  archetype?: RoomArchetype;
  floor?: FloorKind;
  hueRoomId?: string;
};

function cleanPolygon(points: Point[]): Point[] | null {
  if (points.length < 3 || points.length > LIMITS.roomCorners || !points.every(finitePoint)) return null;
  const poly: Point[] = [];
  for (const p of points.map(pt)) {
    const prev = poly[poly.length - 1];
    if (!prev || distance(prev, p) >= JOIN_TOLERANCE) poly.push(p);
  }
  if (poly.length > 1 && distance(poly[0]!, poly[poly.length - 1]!) < JOIN_TOLERANCE) poly.pop();
  if (poly.length < 3 || polygonArea(poly) < MIN_SIZE * MIN_SIZE) return null;
  return signedArea(poly) < 0 ? poly.reverse() : poly;
}

/** Items whose room no longer exists and that stand inside `room` move into it. */
function adoptOrphans(l: HomeLayout, room: LayoutRoom): HomeLayout {
  const ids = new Set(l.rooms.map((r) => r.id));
  const adopt = <T extends { roomId: string; position: [number, number, number] }>(items: T[]) => {
    let changed = false;
    const out = items.map((it) => {
      if (ids.has(it.roomId) || !pointInPolygon([it.position[0], it.position[2]], room.polygon)) return it;
      changed = true;
      return { ...it, roomId: room.id };
    });
    return changed ? out : items;
  };
  return { ...l, furniture: adopt(l.furniture), fixtures: adopt(l.fixtures) };
}

/** A room from a closed outline (at least 3 corners). Wound the way CONTRACT §5 expects. */
export function addRoomPolygon(l: HomeLayout, points: Point[], props: RoomProps = {}): HomeLayout {
  if (l.rooms.length >= LIMITS.rooms) return l;
  const polygon = cleanPolygon(points);
  if (!polygon) return l;
  const archetype = props.archetype ?? 'other';
  const id = props.id ?? newId('room');
  if (l.rooms.some((r) => r.id === id)) return l;
  const room: LayoutRoom = {
    id,
    name: clipName(props.name?.trim() || archetypeLabel(archetype)),
    archetype,
    polygon,
    floor: props.floor ?? defaultFloor(archetype),
  };
  let rooms = [...l.rooms, room];
  if (props.hueRoomId) {
    rooms = rooms.map((r) => (r !== room && r.hueRoomId === props.hueRoomId ? withoutHueRoom(r) : r));
    room.hueRoomId = props.hueRoomId;
  }
  return adoptOrphans(touch(l, { rooms }), room);
}

/** A rectangular room spanning two opposite corners. */
export function addRoomRect(l: HomeLayout, a: Point, b: Point, props: RoomProps = {}): HomeLayout {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]);
  const z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
  if (x1 - x0 < MIN_SIZE || z1 - z0 < MIN_SIZE) return l;
  return addRoomPolygon(l, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], props);
}

function withoutHueRoom(r: LayoutRoom): LayoutRoom {
  const { hueRoomId: _drop, ...rest } = r;
  return rest;
}

function setRoom(l: HomeLayout, id: string, fn: (r: LayoutRoom) => LayoutRoom | null): HomeLayout {
  const i = l.rooms.findIndex((r) => r.id === id);
  if (i < 0) return l;
  const next = fn(l.rooms[i]!);
  if (!next || next === l.rooms[i]) return l;
  const rooms = l.rooms.slice();
  rooms[i] = next;
  return touch(l, { rooms });
}

/**
 * Name, type, floor and Hue room link. `null` clears floor or link. Linking a Hue room
 * unlinks it from any other layout room (one model room per Hue room).
 */
export function updateRoom(
  l: HomeLayout, id: string,
  patch: { name?: string; archetype?: RoomArchetype; floor?: FloorKind | null; hueRoomId?: string | null },
): HomeLayout {
  const room = l.rooms.find((r) => r.id === id);
  if (!room) return l;
  let next: LayoutRoom = { ...room };
  if (patch.name !== undefined) next.name = clipName(patch.name.trim() || room.name);
  if (patch.archetype) next.archetype = patch.archetype;
  if (patch.floor === null) delete next.floor;
  else if (patch.floor) next.floor = patch.floor;
  if (patch.hueRoomId === null) next = withoutHueRoom(next);
  else if (patch.hueRoomId) next.hueRoomId = patch.hueRoomId;
  if (JSON.stringify(next) === JSON.stringify(room)) return l;
  const rooms = l.rooms.map((r) => {
    if (r.id === id) return next;
    if (patch.hueRoomId && r.hueRoomId === patch.hueRoomId) return withoutHueRoom(r);
    return r;
  });
  return touch(l, { rooms });
}

/** Replaces every corner at once (the inspector's corner list). */
export function setRoomPolygon(l: HomeLayout, id: string, points: Point[]): HomeLayout {
  if (points.length < 3 || points.length > LIMITS.roomCorners || !points.every(finitePoint)) return l;
  return setRoom(l, id, (r) => ({ ...r, polygon: points.map(pt) }));
}

/** Moves the outline. Furniture and lamps stay where they are (they are placed in the home, not the room). */
export function moveRoom(l: HomeLayout, id: string, dx: number, dz: number): HomeLayout {
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || (dx === 0 && dz === 0)) return l;
  return setRoom(l, id, (r) => ({ ...r, polygon: r.polygon.map(([x, z]) => pt([x + dx, z + dz])) }));
}

export function moveVertex(l: HomeLayout, id: string, index: number, p: Point): HomeLayout {
  if (!finitePoint(p)) return l;
  return setRoom(l, id, (r) => {
    const cur = r.polygon[index];
    if (!cur) return null;
    const to = pt(p);
    if (to[0] === cur[0] && to[1] === cur[1]) return null;
    const polygon = r.polygon.slice();
    polygon[index] = to;
    return { ...r, polygon };
  });
}

/** Adds a corner after `edge` (on the edge from corner `edge` to the next), at `p` or the edge's midpoint. */
export function insertVertex(l: HomeLayout, id: string, edge: number, p?: Point): HomeLayout {
  if (p && !finitePoint(p)) return l;
  return setRoom(l, id, (r) => {
    const a = r.polygon[edge];
    if (!a || r.polygon.length >= LIMITS.roomCorners) return null;
    const b = r.polygon[(edge + 1) % r.polygon.length]!;
    const at = pt(p ?? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    const polygon = r.polygon.slice();
    polygon.splice(edge + 1, 0, at);
    return { ...r, polygon };
  });
}

/** Removes a corner; a room keeps at least 3. */
export function removeVertex(l: HomeLayout, id: string, index: number): HomeLayout {
  return setRoom(l, id, (r) => {
    if (r.polygon.length <= 3 || !r.polygon[index]) return null;
    return { ...r, polygon: r.polygon.filter((_, i) => i !== index) };
  });
}

/**
 * Removes a room. Its furniture and lamps are kept: each moves to the room it now stands in,
 * else the nearest remaining room. With no rooms left they keep their old room id (outside
 * every room, which validate() reports).
 */
export function deleteRoom(l: HomeLayout, id: string): HomeLayout {
  if (!l.rooms.some((r) => r.id === id)) return l;
  const rest: HomeLayout = { ...l, rooms: l.rooms.filter((r) => r.id !== id) };
  const reassign = <T extends { roomId: string; position: [number, number, number] }>(items: T[]) => {
    if (!items.some((it) => it.roomId === id)) return items;
    return items.map((it) => (it.roomId === id ? { ...it, roomId: roomIdFor(rest, [it.position[0], it.position[2]], id) } : it));
  };
  return touch(rest, { furniture: reassign(l.furniture), fixtures: reassign(l.fixtures) });
}

// ---------- on the table (CONTRACT v1.28, docs/LAYOUT-EDITOR.md "On the table") ----------

/** How far past an edge still counts as on the top, m: a lamp clamped to an edge of a turned piece stays on it. */
const EDGE = 1e-5;

/** A plan place in a piece's own frame: x along it, z towards its front. */
function toPiece(f: Furniture, [px, pz]: Point): Point {
  const t = ((f.rotation ?? 0) * Math.PI) / 180, dx = px - f.position[0], dz = pz - f.position[2];
  return [dx * Math.cos(t) - dz * Math.sin(t), dx * Math.sin(t) + dz * Math.cos(t)];
}

/** The other way: a place in the piece's own frame, on the plan. */
export function fromPiece(f: Furniture, [x, z]: Point): Point {
  const t = ((f.rotation ?? 0) * Math.PI) / 180;
  return pt([f.position[0] + x * Math.cos(t) + z * Math.sin(t), f.position[2] - x * Math.sin(t) + z * Math.cos(t)]);
}

/** Half a piece's width and depth. */
function halfTop(f: Furniture): Point {
  const [w, , d] = furnitureSize(f);
  return [Math.abs(w) / 2, Math.abs(d) / 2];
}

/** How high the top of a piece stands above the floor, m. */
const topHeight = (f: Furniture) => elevation(f.position[1] + furnitureSize(f)[1]);

/** `p` is over this piece's flat top, `slack` metres of its edge included. */
function over(f: Furniture, p: Point, slack = EDGE): boolean {
  if (!TOPS.has(f.kind)) return false;
  const [x, z] = toPiece(f, p), [hw, hd] = halfTop(f);
  return Math.abs(x) <= hw + slack && Math.abs(z) <= hd + slack;
}

/** The piece whose flat top is under `p`; with one over another, the highest. Null: there is only floor. */
export function topAt(l: Pick<HomeLayout, 'furniture'>, p: Point): Furniture | null {
  let best: Furniture | null = null;
  for (const f of l.furniture) if (over(f, p) && (!best || topHeight(f) > topHeight(best))) best = f;
  return best;
}

/** How far inside an edge a lamp put beside a table is set down, m. */
const INSET = 0.05;

/** A finger that just misses a table means the table: `p`, or the nearest spot on a flat top within `reach` metres. */
export function nearTop(l: Pick<HomeLayout, 'furniture'>, p: Point, reach: number): Point {
  if (topAt(l, p)) return p;
  let best: { to: Point; d: number } | null = null;
  for (const f of l.furniture) {
    if (!TOPS.has(f.kind)) continue;
    const [x, z] = toPiece(f, p), [hw, hd] = halfTop(f);
    const d = Math.hypot(Math.max(0, Math.abs(x) - hw), Math.max(0, Math.abs(z) - hd));
    if (d > reach || (best && d >= best.d)) continue;
    const w = Math.max(0, hw - INSET), deep = Math.max(0, hd - INSET);
    best = { to: fromPiece(f, [clamp(x, -w, w), clamp(z, -deep, deep)]), d };
  }
  return best?.to ?? p;
}

/**
 * Where a table lamp held in the 3D view is: `at(y)` is the spot the pointer's ray meets at height y. The highest flat
 * top the ray meets wins over the floor behind it.
 */
export function spotUnderRay(l: Pick<HomeLayout, 'furniture'>, at: (y: number) => Point | null): { p: Point; y: number } | null {
  const tops = [...new Set(l.furniture.filter((f) => TOPS.has(f.kind)).map(topHeight))].sort((a, b) => b - a);
  for (const y of tops) {
    const p = at(y);
    const on = p && topAt(l, p);
    if (p && on && topHeight(on) === y) return { p, y };
  }
  const p = at(0);
  return p && { p, y: 0 };
}

/** Off whatever it stood on and down on the floor. */
function onFloor(x: Fixture): Fixture {
  const { standsOn: _drop, ...rest } = x;
  return { ...rest, position: [x.position[0], 0, x.position[2]] };
}

/**
 * A lamp where it now is: a table lamp over a flat top stands on it, else on the floor. Every other kind stands on
 * nothing and keeps its height.
 */
export function standLamp(l: Pick<HomeLayout, 'furniture'>, x: Fixture): Fixture {
  if (x.kind !== 'table_lamp') {
    if (x.standsOn === undefined) return x;
    const { standsOn: _drop, ...rest } = x;
    return rest;
  }
  const on = topAt(l, [x.position[0], x.position[2]]);
  return on ? { ...x, standsOn: on.id, position: [x.position[0], topHeight(on), x.position[2]] } : onFloor(x);
}

/** The lamp `id` on what is under it now, as `standLamp` says. */
export function restand(l: HomeLayout, id: string): HomeLayout {
  return setFixture(l, id, (x) => standLamp(l, x));
}

/** A lamp standing on the piece that changed from `was` to `now`. */
function carried(l: HomeLayout, x: Fixture, was: Furniture, now: Furniture, how: 'ride' | 'keep'): Fixture {
  if (!TOPS.has(now.kind)) return onFloor(x);
  const at: Point = [x.position[0], x.position[2]];
  let to = at;
  if (how === 'ride') {
    to = (now.rotation ?? 0) === (was.rotation ?? 0)
      ? pt([at[0] + now.position[0] - was.position[0], at[1] + now.position[2] - was.position[2]])
      : fromPiece(now, toPiece(was, at));
  } else {
    const [px, pz] = toPiece(now, at), [hw, hd] = halfTop(now);
    if (Math.abs(px) > hw + EDGE || Math.abs(pz) > hd + EDGE) to = fromPiece(now, [clamp(px, -hw, hw), clamp(pz, -hd, hd)]);
  }
  const moved = to[0] !== at[0] || to[1] !== at[1];
  return { ...x, position: [to[0], topHeight(now), to[1]], roomId: moved ? roomIdAfterMove(l, to, x.roomId) : x.roomId };
}

/** A link or a height this far out is a rounding, not another spot, m. */
const SLACK = 0.01;
/** A table lamp saved with no link, this near a top's height, stood on it, m. */
const NEAR_TOP = 0.03;

/**
 * Puts right what a plan changed on two devices, saved by an older app or changed by another program can hold. A link
 * no lamp can have (not a table lamp, the piece gone or with no flat top, the lamp beside it or not at its height) is
 * dropped, and the table lamp stands on what is under it. A table lamp with no link at the height of the top under it
 * (saved before lamps could stand on tables) stands on that piece, where it is. The same object when all is sound.
 */
export function settleLamps(l: HomeLayout): HomeLayout {
  let changed = false;
  const fixtures = l.fixtures.map((x) => {
    const at: Point = [x.position[0], x.position[2]];
    if (x.standsOn !== undefined) {
      const on = x.kind === 'table_lamp' ? l.furniture.find((f) => f.id === x.standsOn) : undefined;
      if (on && over(on, at, SLACK) && Math.abs(x.position[1] - topHeight(on)) <= SLACK) return x;
      changed = true;
      return standLamp(l, x);
    }
    const on = x.kind === 'table_lamp' ? topAt(l, at) : null;
    if (!on || Math.abs(x.position[1] - topHeight(on)) > NEAR_TOP) return x;
    changed = true;
    return { ...x, standsOn: on.id, position: [at[0], topHeight(on), at[1]] as Fixture['position'] };
  });
  return changed ? { ...l, fixtures } : l;
}

/**
 * A lamp whose link and spot were made while its piece was `from` (the other device's copy, say) goes the way the piece
 * went to where it is in `l`: moved or turned, the lamp rides along; resized, it keeps its spot on the new top.
 */
export function followPiece(l: HomeLayout, x: Fixture, from: Furniture): Fixture {
  const now = l.furniture.find((f) => f.id === from.id);
  if (!now || x.kind !== 'table_lamp') return x;
  const same = furnitureSize(now).join() === furnitureSize(from).join() && now.kind === from.kind;
  return carried(l, x, from, now, same ? 'ride' : 'keep');
}

/**
 * Table lamps on the floor under a piece that has just been drawn, moved or changed over them stand on it. Run when an
 * edit is done, never on each step of a drag: a table dragged across the room picks up no lamps on its way.
 */
export function gatherLamps(before: HomeLayout, after: HomeLayout): HomeLayout {
  if (before.furniture === after.furniture) return after;
  const was = new Map(before.furniture.map((f) => [f.id, f]));
  const changed = after.furniture.filter((f) => was.get(f.id) !== f);
  let gathered = false;
  const fixtures = after.fixtures.map((x) => {
    if (x.kind !== 'table_lamp' || x.standsOn !== undefined || x.position[1] !== 0) return x;
    const at: Point = [x.position[0], x.position[2]];
    // Only a piece that has newly come over it: one that was over it already leaves it where it was put.
    if (!changed.some((f) => over(f, at) && !(was.has(f.id) && over(was.get(f.id)!, at)))) return x;
    gathered = true;
    return standLamp(after, x);
  });
  return gathered ? { ...after, fixtures } : after;
}

/** A piece's name inside a sentence: "coffee table", "TV console". */
const pieceWords = (kind: string) => furnitureLabel(kind).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

/** What the Plan says when an edit put a table lamp on something or took it off; null when it did neither. */
export function standWords(before: HomeLayout, after: HomeLayout): string | null {
  if (before.fixtures === after.fixtures) return null;
  const was = new Map(before.fixtures.map((x) => [x.id, x]));
  const down: string[] = [];
  let gone: Furniture | undefined;
  for (const x of after.fixtures) {
    if (x.kind !== 'table_lamp') continue;
    const old = was.get(x.id)?.standsOn;
    if (x.standsOn && x.standsOn !== old) {
      // A lamp that came along with a new or returned piece was not put there by itself.
      const on = before.furniture.some((f) => f.id === x.standsOn) && after.furniture.find((f) => f.id === x.standsOn);
      if (on) return `On the ${pieceWords(on.kind)}. Move the ${pieceWords(on.kind)} and the lamp comes too.`;
    } else if (old && !x.standsOn && x.position[1] === 0) {
      down.push(x.id);
      if (!after.furniture.some((f) => f.id === old)) gone ??= before.furniture.find((f) => f.id === old);
    }
  }
  if (!down.length) {
    // One table lamp put down by itself with no table under it: said, or it looks to be on the table beside it.
    const added = after.fixtures.filter((x) => !was.has(x.id));
    const lone = added.length === 1 && before.furniture === after.furniture ? added[0]! : null;
    return lone?.kind === 'table_lamp' && !lone.standsOn && lone.position[1] === 0 ? 'On the floor.' : null;
  }
  if (!gone) return 'Now on the floor.';
  return `The ${pieceWords(gone.kind)} is gone. ${down.length > 1 ? 'The lamps are' : 'The lamp is'} on the floor now.`;
}

// ---------- furniture ----------

/** A lamp stands on `ride`: it goes with the piece. `keep`: it stays where it is, inside the piece's new top. */
function setFurniture(l: HomeLayout, id: string, fn: (f: Furniture) => Furniture | null, how: 'ride' | 'keep' = 'ride'): HomeLayout {
  const i = l.furniture.findIndex((f) => f.id === id);
  if (i < 0) return l;
  const was = l.furniture[i]!, next = fn(was);
  if (!next || JSON.stringify(next) === JSON.stringify(was)) return l;
  const furniture = l.furniture.slice();
  furniture[i] = next;
  const out = touch(l, { furniture });
  if (!l.fixtures.some((x) => x.standsOn === id)) return out;
  return { ...out, fixtures: l.fixtures.map((x) => (x.standsOn === id && x.kind === 'table_lamp' ? carried(out, x, was, next, how) : x)) };
}

type FurnitureOpts = {
  id?: string;
  rotation?: number;
  size?: [number, number, number];
  elevation?: number;
  roomId?: string;
};

/** Places a catalogue item at `p` (plan point) at its default size. */
export function addFurniture(l: HomeLayout, kind: string, p: Point, opts: FurnitureOpts = {}): HomeLayout {
  if (!finitePoint(p) || !/^[a-z_]{1,32}$/.test(kind) || l.furniture.length >= LIMITS.furniture) return l;
  const id = opts.id ?? newId('fu');
  if (l.furniture.some((f) => f.id === id)) return l;
  const item = catalogItem(kind);
  const at = pt(p);
  const s = opts.size ?? item?.size ?? UNKNOWN_FURNITURE_SIZE;
  const f: Furniture = {
    id, kind,
    roomId: opts.roomId ?? roomIdFor(l, at, l.rooms[0]?.id ?? 'unassigned'),
    position: [at[0], elevation(opts.elevation ?? item?.elevation ?? 0), at[1]],
    rotation: normalizeDegrees(opts.rotation ?? 0),
    size: [size(s[0]), size(s[1]), size(s[2])],
  };
  return touch(l, { furniture: [...l.furniture, f] });
}

/** Moves on the floor plan, keeping its elevation; the room follows where it now stands. */
export function moveFurniture(l: HomeLayout, id: string, p: Point): HomeLayout {
  if (!finitePoint(p)) return l;
  const to = pt(p);
  return setFurniture(l, id, (f) => ({
    ...f, position: [to[0], f.position[1], to[1]], roomId: roomIdAfterMove(l, to, f.roomId),
  }));
}

/**
 * A piece's size and middle in one step (dragging a side of it on the Plan): the far side stays where it was, and so do
 * the lamps standing on it, unless the new top no longer reaches under them. `riders`: its lamps as they stood when the
 * drag began, so one pulled in by a smaller top goes back when the top grows again in the same drag.
 */
export function resizeFurnitureAt(l: HomeLayout, id: string, s: [number, number, number], p: Point, riders: Fixture[] = []): HomeLayout {
  if (!s.every(Number.isFinite) || !finitePoint(p)) return l;
  const to = pt(p);
  const began = new Map(riders.map((x) => [x.id, x]));
  const from = riders.length ? { ...l, fixtures: l.fixtures.map((x) => (x.standsOn === id ? began.get(x.id) ?? x : x)) } : l;
  const out = setFurniture(from, id, (f) => ({
    ...f, size: [size(s[0]), size(s[1]), size(s[2])], position: [to[0], f.position[1], to[1]], roomId: roomIdAfterMove(l, to, f.roomId),
  }), 'keep');
  return out === from ? l : out;
}

export function setFurnitureElevation(l: HomeLayout, id: string, y: number): HomeLayout {
  if (!Number.isFinite(y)) return l;
  return setFurniture(l, id, (f) => ({ ...f, position: [f.position[0], elevation(y), f.position[2]] }));
}

/** Rotation in degrees (absolute), stored in (-180, 180]. */
export function rotateFurniture(l: HomeLayout, id: string, degrees: number): HomeLayout {
  if (!Number.isFinite(degrees)) return l;
  return setFurniture(l, id, (f) => ({ ...f, rotation: normalizeDegrees(degrees) }));
}

/** Width (x), height (y), depth (z) in metres, each kept in (0, 50]. */
export function resizeFurniture(l: HomeLayout, id: string, s: [number, number, number]): HomeLayout {
  if (!s.every(Number.isFinite)) return l;
  return setFurniture(l, id, (f) => ({ ...f, size: [size(s[0]), size(s[1]), size(s[2])] }), 'keep');
}

export function setFurnitureKind(l: HomeLayout, id: string, kind: string): HomeLayout {
  if (!/^[a-z_]{1,32}$/.test(kind)) return l;
  return setFurniture(l, id, (f) => ({ ...f, kind }), 'keep');
}

/** A copy offset 20 cm on both axes, with copies of the lamps standing on it (not linked to any Hue light). */
export function duplicateFurniture(l: HomeLayout, id: string, copyId = newId('fu')): HomeLayout {
  const f = l.furniture.find((x) => x.id === id);
  if (!f || l.furniture.length >= LIMITS.furniture || l.furniture.some((x) => x.id === copyId)) return l;
  const p = pt([f.position[0] + DUPLICATE_OFFSET, f.position[2] + DUPLICATE_OFFSET]);
  const copy: Furniture = { ...structuredClone(f), id: copyId, position: [p[0], f.position[1], p[1]], roomId: roomIdAfterMove(l, p, f.roomId) };
  const out = touch(l, { furniture: [...l.furniture, copy] });
  const riders = l.fixtures.filter((x) => x.standsOn === id).slice(0, Math.max(0, LIMITS.fixtures - l.fixtures.length));
  if (!riders.length) return out;
  const lamps = riders.map((x): Fixture => {
    const at = pt([x.position[0] + p[0] - f.position[0], x.position[2] + p[1] - f.position[2]]);
    return { ...unlinked(structuredClone(x)), id: newId('fx'), standsOn: copyId, position: [at[0], x.position[1], at[1]], roomId: roomIdAfterMove(l, at, x.roomId) };
  });
  return { ...out, fixtures: [...l.fixtures, ...lamps] };
}

export function deleteFurniture(l: HomeLayout, id: string): HomeLayout {
  if (!l.furniture.some((f) => f.id === id)) return l;
  const out = touch(l, { furniture: l.furniture.filter((f) => f.id !== id) });
  // Its lamps stay, on the floor: a lamp is never deleted with its table.
  return l.fixtures.some((x) => x.standsOn === id) ? { ...out, fixtures: l.fixtures.map((x) => (x.standsOn === id ? onFloor(x) : x)) } : out;
}

// ---------- fixtures (lamps) ----------

function setFixture(l: HomeLayout, id: string, fn: (f: Fixture) => Fixture | null): HomeLayout {
  const i = l.fixtures.findIndex((f) => f.id === id);
  if (i < 0) return l;
  const next = fn(l.fixtures[i]!);
  if (!next || JSON.stringify(next) === JSON.stringify(l.fixtures[i])) return l;
  const fixtures = l.fixtures.slice();
  fixtures[i] = next;
  return touch(l, { fixtures });
}

/** The v1.5 fields of a lamp (CONTRACT v1.5); `shade: null` means "no shade". */
export type FixtureProps = Partial<Pick<Fixture, 'rotation' | 'tilt' | 'length' | 'arms' | 'heads' | 'shade'>>;

const SHADE_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const inRange = (v: unknown, [lo, hi]: readonly [number, number]): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo - 1e-9 && v <= hi + 1e-9;
const wholeInRange = (v: unknown, r: readonly [number, number]): v is number => inRange(v, r) && Number.isInteger(v);
const SHADE_STYLE_IDS = new Set<string>(SHADE_STYLES.map((s) => s.id));

/** Why a shade cannot be stored, or null when it can. */
function shadeProblem(s: Shade): string | null {
  if (!s || typeof s !== 'object') return 'A shade needs a style, colour, diameter and height.';
  if (!SHADE_STYLE_IDS.has(s.style)) return `Shade style must be one of ${[...SHADE_STYLE_IDS].join(', ')}.`;
  if (typeof s.color !== 'string' || !SHADE_COLOR_RE.test(s.color)) return 'Shade colour must be #rrggbb.';
  const [dLo, dHi] = FIXTURE_RANGES.shadeDiameter, [hLo, hHi] = FIXTURE_RANGES.shadeHeight;
  if (!inRange(s.diameter, FIXTURE_RANGES.shadeDiameter)) return `Shade diameter must be ${cmOf(dLo)} to ${cmOf(dHi)} cm.`;
  if (!inRange(s.height, FIXTURE_RANGES.shadeHeight)) return `Shade height must be ${cmOf(hLo)} to ${cmOf(hHi)} cm.`;
  return null;
}
const cmOf = (m: number) => Math.round(m * 100);

/**
 * Why `value` cannot be the lamp's `field` on a `kind` (it does not apply, or is out of range), or
 * null when it can. `undefined` is always fine (the default).
 */
function fixtureFieldProblem(kind: FixtureKind, field: FixtureField, value: unknown): string | null {
  if (value === undefined) return null;
  const k = lampKind(kind);
  if (!k.fields.includes(field)) return `A ${k.label.toLowerCase()} has no ${field}.`;
  switch (field) {
    case 'rotation': return inRange(value, FIXTURE_RANGES.rotation) ? null : 'Rotation must be -360 to 360 degrees.';
    case 'tilt': return inRange(value, FIXTURE_RANGES.tilt) ? null : 'Tilt must be 0 to 90 degrees.';
    case 'length': {
      const r = lengthRange(kind)!;
      return inRange(value, r) ? null : `Length must be ${cmOf(r[0])} to ${cmOf(r[1])} cm.`;
    }
    case 'arms': return wholeInRange(value, FIXTURE_RANGES.arms) ? null : 'Arms must be a whole number from 3 to 16.';
    case 'heads': return wholeInRange(value, FIXTURE_RANGES.heads) ? null : 'Heads must be a whole number from 1 to 8.';
    case 'shade': return value === null ? null : shadeProblem(value as Shade);
  }
}

/** Every problem with a lamp's v1.5 fields (fields its kind does not use, values out of range). */
export function fixtureProblems(f: Fixture): string[] {
  const out: string[] = [];
  for (const field of FIXTURE_FIELDS) {
    const p = fixtureFieldProblem(f.kind, field, f[field]);
    if (p) out.push(p);
  }
  return out;
}

/** A value as stored: angles and lengths to a micrometre, rotation in (-180, 180], colours lower case. */
function storedValue(field: FixtureField, value: unknown): unknown {
  if (value === undefined || value === null) return value;
  switch (field) {
    case 'rotation': return normalizeDegrees(value as number);
    case 'tilt': case 'length': return r6(value as number);
    case 'arms': case 'heads': return value;
    case 'shade': {
      const s = value as Shade;
      return { style: s.style, color: s.color.toLowerCase(), diameter: r6(s.diameter), height: r6(s.height) } satisfies Shade;
    }
  }
}

/** Applies `props` to `f` when every value applies to its kind and is in range; else null. */
function withProps(f: Fixture, props: FixtureProps): Fixture | null {
  const next: Fixture = { ...f };
  for (const field of FIXTURE_FIELDS) {
    if (!(field in props)) continue;
    const v = props[field];
    if (v === undefined) { delete next[field]; continue; }
    if (fixtureFieldProblem(f.kind, field, v)) return null;
    (next as Record<string, unknown>)[field] = storedValue(field, v);
  }
  return next;
}

/**
 * Places a lamp of `kind` at `p`, at the kind's default height; a table lamp on the flat top under it, else on the floor
 * (or at the height said, when one is). Optional v1.5 fields (a strip's
 * length and rotation from a click-drag, say) must apply to the kind and be in range, else
 * nothing is added; fields not given stay absent (the kind's defaults).
 */
export function addFixture(
  l: HomeLayout, kind: FixtureKind, p: Point,
  opts: { id?: string; height?: number; roomId?: string; hueLightId?: string } & FixtureProps = {},
): HomeLayout {
  if (!finitePoint(p) || l.fixtures.length >= LIMITS.fixtures || !isFixtureKind(kind)) return l;
  const id = opts.id ?? newId('fx');
  if (l.fixtures.some((f) => f.id === id)) return l;
  const at = pt(p);
  const props: FixtureProps = {};
  for (const field of FIXTURE_FIELDS) if (opts[field] !== undefined) (props as Record<string, unknown>)[field] = opts[field];
  const made = withProps({
    id, kind,
    roomId: opts.roomId ?? roomIdFor(l, at, l.rooms[0]?.id ?? 'unassigned'),
    position: [at[0], elevation(opts.height ?? lampKind(kind).height), at[1]],
  }, props);
  if (!made) return l;
  const stood = standLamp(l, made);
  // A height said outright (read from a photo) stays where nothing is under the lamp.
  const f = stood.standsOn || opts.height === undefined ? stood : made;
  let fixtures = [...l.fixtures, f];
  if (opts.hueLightId) {
    fixtures = fixtures.map((x) => releaseLight(x, opts.hueLightId!));
    f.hueLightId = opts.hueLightId;
  }
  return touch(l, { fixtures });
}

function unlinked(f: Fixture): Fixture {
  const { hueLightId: _drop, bulbs: _bulbs, name: _name, ...rest } = f;
  return rest;
}

/** The lamp with these Hue lights and no others, the first one first. Its own name goes with the last bulb beside the first. */
function withBulbs(f: Fixture, ids: readonly string[]): Fixture {
  if (!ids.length) return unlinked(f);
  const { bulbs: _drop, name: _name, ...rest } = f, name = joinedName(f);
  return { ...rest, hueLightId: ids[0]!, ...(ids.length > 1 ? { bulbs: ids.slice(1), ...(name ? { name } : {}) } : {}) };
}

/** The lamp without this Hue light; the same lamp when it did not hold it. */
function releaseLight(f: Fixture, lightId: string): Fixture {
  const ids = bulbsOf(f);
  return ids.includes(lightId) ? withBulbs(f, ids.filter((x) => x !== lightId)) : f;
}

/** A light sits in one lamp only: a second place for it is dropped (first links win over bulbs). For merged plans. */
export function oneLampEach(fixtures: readonly Fixture[]): Fixture[] {
  const taken = new Set(fixtures.map((f) => f.hueLightId));
  return fixtures.map((f) => {
    if (!f.bulbs) return f;
    const more = f.hueLightId ? bulbsOf(f).slice(1).filter((id) => !taken.has(id)) : [];
    for (const id of more) taken.add(id);
    return more.length === f.bulbs.length ? f : withBulbs(f, f.hueLightId ? [f.hueLightId, ...more] : []);
  });
}

/**
 * Puts the Hue light in this lamp too (docs/HUE.md "One lamp, several bulbs"). It leaves any other lamp; one left with no
 * bulb in the same room is the same lamp drawn twice, so it goes from the plan.
 */
export function addBulb(l: HomeLayout, fixtureId: string, lightId: string): HomeLayout {
  const lamp = l.fixtures.find((f) => f.id === fixtureId);
  if (!lamp || !lightId) return l;
  const ids = bulbsOf(lamp);
  if (ids.includes(lightId) || ids.length >= MAX_BULBS) return l;
  const fixtures = l.fixtures.flatMap((f) => {
    if (f === lamp) return [headed(withBulbs(f, [...ids, lightId]), ids.length)];
    const left = releaseLight(f, lightId);
    return left !== f && !left.hueLightId && f.roomId === lamp.roomId ? [] : [left];
  });
  return touch(l, { fixtures });
}

/** Takes the Hue light out of this lamp; the light itself stays on the bridge. */
export function removeBulb(l: HomeLayout, fixtureId: string, lightId: string): HomeLayout {
  const lamp = l.fixtures.find((f) => f.id === fixtureId);
  if (!lamp || !bulbsOf(lamp).includes(lightId)) return l;
  const had = bulbsOf(lamp).length;
  return touch(l, { fixtures: l.fixtures.map((f) => (f === lamp ? headed(releaseLight(f, lightId), had) : f)) });
}

// ---------- lamps joined as one ----------

/** As many heads as a rail can have for so many lamps. */
const headsFor = (lamps: number) => Math.min(FIXTURE_RANGES.heads[1], Math.max(FIXTURE_RANGES.heads[0], lamps));

/** A rail that had one head for each of its `had` lamps still does, now that it holds one more or one less. */
function headed(f: Fixture, had: number): Fixture {
  const n = bulbsOf(f).length;
  return f.kind === 'track' && had > 1 && n && f.heads === headsFor(had) ? { ...f, heads: headsFor(n) } : f;
}

/** A name as it is kept: no space round it, at most 60 characters. Empty: none. */
export const cleanName = (name: unknown): string => (typeof name === 'string' ? [...name.trim()].slice(0, NAME_MAX).join('').trim() : '');

/** Gives a joined lamp the owner's own name; an empty one takes it away. A lamp with one bulb has none. */
export function nameFixture(l: HomeLayout, id: string, name: string): HomeLayout {
  return setFixture(l, id, (f) => {
    if (!f.bulbs?.length) return null;
    const { name: _drop, ...rest } = f, own = cleanName(name);
    return own ? { ...rest, name: own } : rest;
  });
}

/** Rails and lamps keep this far from the outline of their room, metres. */
const RAIL_CLEAR = 0.1;
/** Between two spots of a rail nobody measured, metres. */
const RAIL_STEP = 0.35;

/**
 * Where a rail for these lamps goes: along the line they stood in; where they stood in none, along the room's longer
 * side. As long as they stood apart, half a gap past the outer ones, and never out of its room.
 */
function railFor(l: HomeLayout, roomId: string, stood: readonly Point[], heads: number): { at: Point; rotation: number; length: number } {
  const room = l.rooms.find((r) => r.id === roomId), [lo, hi] = FIXTURE_RANGES.length.track;
  const mean: Point = [stood.reduce((a, p) => a + p[0], 0) / stood.length, stood.reduce((a, p) => a + p[1], 0) / stood.length];
  let xx = 0, zz = 0, xz = 0;
  for (const [x, z] of stood) { xx += (x - mean[0]) ** 2; zz += (z - mean[1]) ** 2; xz += (x - mean[0]) * (z - mean[1]); }
  let turn = Math.atan2(2 * xz, xx - zz) / 2;
  // Nearly straight along a wall is meant to be straight.
  const square = Math.round(turn / (Math.PI / 2)) * (Math.PI / 2);
  if (Math.abs(turn - square) < 0.14) turn = square;
  let way: Point = [Math.cos(turn), Math.sin(turn)];
  const along = stood.map((p) => (p[0] - mean[0]) * way[0] + (p[1] - mean[1]) * way[1]);
  const aside = Math.max(...stood.map((p) => Math.abs((p[1] - mean[1]) * way[0] - (p[0] - mean[0]) * way[1])));
  const first = Math.min(...along), span = Math.max(...along) - first;
  let at = mean, want = Math.max(0.6, heads * RAIL_STEP);
  if (span >= lo && aside <= Math.max(0.15, span * 0.15)) {
    at = [mean[0] + way[0] * (first + span / 2), mean[1] + way[1] * (first + span / 2)];
    want = (span * stood.length) / (stood.length - 1);
  } else if (room) {
    const xs = room.polygon.map((p) => p[0]), zs = room.polygon.map((p) => p[1]);
    way = Math.max(...xs) - Math.min(...xs) >= Math.max(...zs) - Math.min(...zs) ? [1, 0] : [0, 1];
  }
  want = Math.min(hi, Math.max(lo, want));
  const inside = (c: Point, d: Point, length: number) => {
    const half = length / 2 + RAIL_CLEAR, steps = Math.ceil(half / 0.1);
    for (let i = -steps; i <= steps; i++) if (!pointInPolygon([c[0] + (d[0] * half * i) / steps, c[1] + (d[1] * half * i) / steps], room!.polygon)) return false;
    return true;
  };
  let best = { at, way, length: want };
  if (room) {
    best = { at, way, length: 0 };
    const across: Point = [-way[1], way[0]];
    for (const c of [at, stood[0]!, polygonCentroid(room.polygon)]) {
      for (const d of [way, across]) {
        let length = want;
        while (length >= lo && !inside(c, d, length)) length -= 0.1;
        if (length >= lo && length > best.length + 0.05) best = { at: c, way: d, length };
      }
      if (best.length >= want * 0.7) break;
    }
    if (!best.length) best.length = lo;
  }
  return { at: best.at, rotation: normalizeDegrees(Math.round((Math.atan2(-best.way[1], best.way[0]) * 1800) / Math.PI) / 10), length: Math.round(best.length * 100) / 100 };
}

/**
 * Joins these Hue lights into one lamp with a name (docs/HUE.md "One lamp, several bulbs"). The first of them that is on
 * the plan is the lamp that stays (a locked one before the others); the lamps the others sat in let go of them, and one
 * left with none goes from the plan. `kind` 'track': it becomes a rail with a spot for each, where they stood; a locked
 * lamp stays as it is. The same layout when there are fewer than two lights, more than 12, or none is on the plan
 * (lib/join-lamps.ts puts one there first).
 */
export function joinLamps(l: HomeLayout, lightIds: readonly string[], opts: { name: string; kind?: FixtureKind }): HomeLayout {
  const ids = [...new Set(lightIds)], name = cleanName(opts.name);
  if (ids.length < 2 || ids.length > MAX_BULBS) return l;
  const holds = (f: Fixture) => bulbsOf(f).some((id) => ids.includes(id));
  const placed = [...new Set(ids.flatMap((id) => l.fixtures.filter((f) => bulbsOf(f).includes(id))))];
  const lamp = placed.find((f) => f.locked) ?? placed[0];
  if (!lamp) return l;
  // Bulbs of the lamp that stays and were not asked for go out of it.
  const { name: _old, ...bare } = lamp;
  let joined: Fixture = { ...withBulbs(bare, ids), ...(name ? { name } : {}) };
  if (opts.kind && isFixtureKind(opts.kind) && !lamp.locked) {
    if (opts.kind !== lamp.kind) joined = withFixtureKind(joined, opts.kind);
    if (opts.kind === 'track') {
      const heads = headsFor(ids.length);
      const stood = [lamp, ...placed.filter((f) => f !== lamp && f.roomId === lamp.roomId)].map((f): Point => [f.position[0], f.position[2]]);
      const rail = lamp.kind === 'track' && stood.length === 1 ? null : railFor(l, lamp.roomId, stood, heads);
      joined = { ...joined, heads, ...(rail ? { rotation: rail.rotation, length: rail.length, position: [coord(rail.at[0]), joined.position[1], coord(rail.at[1])] } : {}) };
    }
  }
  const fixtures = l.fixtures.flatMap((f) => {
    if (f === lamp) return [joined];
    if (!holds(f)) return [f];
    const left = ids.reduce(releaseLight, f);
    return left.hueLightId ? [headed(left, bulbsOf(f).length)] : [];
  });
  return touch(l, { fixtures });
}

/**
 * Takes a joined lamp apart: a rail becomes a spot for each lamp, side by side where the rail was; any other lamp keeps
 * its first light and lets go of the rest. `kindOf`: how each light alone is drawn.
 */
export function partLamps(l: HomeLayout, fixtureId: string, kindOf: (lightId: string) => FixtureKind = () => 'spot'): HomeLayout {
  const lamp = l.fixtures.find((f) => f.id === fixtureId), ids = lamp ? bulbsOf(lamp) : [];
  if (!lamp || ids.length < 2) return l;
  if (lamp.kind !== 'track' || l.fixtures.length + ids.length - 1 > LIMITS.fixtures) {
    return touch(l, { fixtures: l.fixtures.map((f) => (f === lamp ? withBulbs(f, ids.slice(0, 1)) : f)) });
  }
  const { length, rotation } = resolveFixture(lamp), way = lineDir(rotation), step = length / ids.length;
  const spots = ids.map((id, i): Fixture => {
    const t = step * (i + 0.5) - length / 2, own = kindOf(id);
    const at: Point = [coord(lamp.position[0] + way[0] * t), coord(lamp.position[2] + way[1] * t)];
    // A round ceiling lamp is wider than a spot: only where there is room for it.
    const kind = own === 'recessed' || (own === 'ceiling' && step > 0.45) ? own : 'spot';
    return { id: i ? newId('fx') : lamp.id, kind, roomId: roomIdFor(l, at, lamp.roomId), position: [at[0], lamp.position[1], at[1]], hueLightId: id };
  });
  return touch(l, { fixtures: l.fixtures.flatMap((f) => (f === lamp ? spots : [f])) });
}

/** Moves on the floor plan, keeping its height; the room follows where it now stands. */
export function moveFixture(l: HomeLayout, id: string, p: Point): HomeLayout {
  if (!finitePoint(p)) return l;
  const to = pt(p);
  return setFixture(l, id, (f) => {
    const next: Fixture = { ...f, position: [to[0], f.position[1], to[1]], roomId: roomIdAfterMove(l, to, f.roomId) };
    // A table lamp moved to another spot stands on what is under it there.
    return f.kind === 'table_lamp' && (to[0] !== f.position[0] || to[1] !== f.position[2]) ? standLamp(l, next) : next;
  });
}

/** Height above the floor in metres. Another height takes a lamp off its table. */
export function setFixtureHeight(l: HomeLayout, id: string, height: number): HomeLayout {
  if (!Number.isFinite(height)) return l;
  return setFixture(l, id, (f) => {
    const y = elevation(height);
    if (y === f.position[1]) return null;
    const { standsOn: _drop, ...rest } = f;
    return { ...rest, position: [f.position[0], y, f.position[2]] };
  });
}

/**
 * Sets v1.5 fields of a lamp (`undefined` puts a field back to its default by removing it). The
 * whole patch is refused (same layout) when any value does not apply to the lamp's kind or is out
 * of range; nothing is ever clamped.
 */
export function updateFixture(l: HomeLayout, id: string, props: FixtureProps): HomeLayout {
  return setFixture(l, id, (f) => withProps(f, props));
}

/** Degrees about the vertical axis (wall, spot, track, strip), -360..360; stored in (-180, 180]. */
export function setFixtureRotation(l: HomeLayout, id: string, degrees: number): HomeLayout {
  return updateFixture(l, id, { rotation: degrees });
}

/** Degrees down from horizontal (spot, track), 0..90. */
export function setFixtureTilt(l: HomeLayout, id: string, degrees: number): HomeLayout {
  return updateFixture(l, id, { tilt: degrees });
}

/** Metres: track 0.3..8, strip 0.1..20. */
export function setFixtureLength(l: HomeLayout, id: string, metres: number): HomeLayout {
  return updateFixture(l, id, { length: metres });
}

/**
 * A strip or track laid from its start `a`, turned by `rotation` and `length` long: what dragging
 * one of its ends gives (docs/LAYOUT-EDITOR.md "Line lamps"). A strip's position is its start, a
 * track's the middle of its rail. One edit; refused (same layout) when the length is out of range.
 */
export function setFixtureLine(l: HomeLayout, id: string, a: Point, rotation: number, length: number): HomeLayout {
  const f = l.fixtures.find((x) => x.id === id);
  if (!f || (f.kind !== 'strip' && f.kind !== 'track') || !finitePoint(a) || !Number.isFinite(rotation) || !Number.isFinite(length)) return l;
  const t = (rotation * Math.PI) / 180;
  const at: Point = f.kind === 'strip' ? a : [a[0] + (Math.cos(t) * length) / 2, a[1] - (Math.sin(t) * length) / 2];
  const moved = moveFixture(l, id, at);
  const out = updateFixture(moved, id, { rotation, length });
  return out === moved ? l : out;
}

/** A chandelier's arms, whole number 3..16. */
export function setFixtureArms(l: HomeLayout, id: string, arms: number): HomeLayout {
  return updateFixture(l, id, { arms });
}

/** A track's heads, whole number 1..8. */
export function setFixtureHeads(l: HomeLayout, id: string, heads: number): HomeLayout {
  return updateFixture(l, id, { heads });
}

/**
 * What a lamp's height (`position[1]`) measures, by kind (docs/LIGHT-TYPES.md "`position` is the
 * mount point"): the ceiling it is flush on, the bulb of a hanging lamp, a point on a wall, the
 * floor, a table top, or anywhere (a strip or a bare bulb).
 */
type Mount = 'ceiling' | 'hanging' | 'wall' | 'floor' | 'table' | 'free';
const MOUNT: Record<FixtureKind, Mount> = {
  ceiling: 'ceiling', recessed: 'ceiling', spot: 'ceiling', track: 'ceiling',
  pendant: 'hanging', chandelier: 'hanging', wall: 'wall', floor_lamp: 'floor', table_lamp: 'table',
  strip: 'free', bulb: 'free',
};

/** Plan direction a strip or a track rail runs at `rotation` degrees (ui/plan/lamps.tsx `along`). */
const lineDir = (deg: number): Point => [Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180)];

/**
 * The lamp as it would be with `kind` (docs/LIGHT-TYPES.md "Fields"): fields the new kind does not
 * use are dropped; fields it uses that were absent get its defaults written in; a shade is kept
 * when both kinds carry one (an absent shade becomes the new kind's built-in one). The Hue link stays.
 *
 * The lamp stays where it was on the plan: a strip's position is its start and a track's its centre,
 * so a lamp turned into or out of a strip moves its anchor by half the length to keep its middle in
 * place. Height means something different per kind, so when the new kind is mounted differently
 * (a ceiling light turned into a floor lamp, say) the height becomes the new kind's usual one; a
 * strip or a bare bulb keeps whatever height the lamp had.
 */
function withFixtureKind(f: Fixture, kind: FixtureKind): Fixture {
  const k = lampKind(kind);
  const next = cleanFixture({ ...f, kind });
  for (const field of k.fields) {
    if (next[field] !== undefined) continue;
    if (field === 'shade') next.shade = defaultShade(kind);
    else (next as Record<string, unknown>)[field] = k.defaults[field];
  }
  let [x, y, z] = f.position;
  const fromMount = isFixtureKind(f.kind) ? MOUNT[f.kind] : 'free';
  if (MOUNT[kind] !== 'free' && MOUNT[kind] !== fromMount) y = k.height;
  // The middle of the lamp on the plan, then the new kind's anchor from it.
  if (f.kind === 'strip') {
    const r = resolveFixture(f);
    const d = lineDir(r.rotation);
    x += (d[0] * r.length) / 2;
    z += (d[1] * r.length) / 2;
  }
  if (kind === 'strip') {
    const r = resolveFixture(next);
    const d = lineDir(r.rotation);
    x -= (d[0] * r.length) / 2;
    z -= (d[1] * r.length) / 2;
  }
  next.position = [coord(x), elevation(y), coord(z)];
  delete next.standsOn;
  return next;
}

/** Where a wall light mounts: a point on a wall face, the rotation that faces it away from the wall, and the wall's index. */
export type WallMount = { at: Point; rotation: number; wall: number };

/**
 * Where a wall light near `p` mounts (docs/LIGHT-TYPES.md "In the Plan"): on a face of the nearest
 * wall, facing into the room. The face is the one with a room in front of it; on an inner wall,
 * with rooms on both sides, it is the face on `p`'s side, and so it is when neither face has a
 * room. So a tap on an outside wall never puts the lamp outdoors, whichever side of the wall's
 * centre line it landed. `snapAlong` rounds the distance along the wall. Null when there are no walls.
 *
 * The rotation is the one whose facing direction on the plan, (sin θ, cos θ), points away from the
 * wall (ui/plan/lamps.tsx `facing`), to a tenth of a degree.
 */
export function wallMount(l: HomeLayout, p: Point, snapAlong: (m: number) => number = (m) => m): WallMount | null {
  let best: { wall: number; along: number; d: number } | null = null;
  l.walls.forEach((w, i) => {
    const len = wallLength(w);
    if (len < 0.1) return;
    const t = Math.min(len, Math.max(0, projectOnWall(w, p)));
    const d = distance(p, pointOnWall(w, t));
    if (!best || d < best.d) best = { wall: i, along: t, d };
  });
  if (!best) return null;
  const { wall, along: t0 } = best as { wall: number; along: number; d: number };
  const w = l.walls[wall]!;
  const len = wallLength(w);
  const foot = pointOnWall(w, Math.min(len, Math.max(0, snapAlong(t0))));
  const n: Point = [-(w.b[1] - w.a[1]) / len, (w.b[0] - w.a[0]) / len];
  const half = (w.thickness ?? WALL_DEFAULTS.thickness) / 2;
  // A centimetre past the face, so a room drawn to the face itself still counts as in front of it.
  const hasRoom = (s: number) => roomAt(l, [foot[0] + n[0] * s * (half + 0.01), foot[1] + n[1] * s * (half + 0.01)]) !== null;
  const clicked = (p[0] - foot[0]) * n[0] + (p[1] - foot[1]) * n[1] < 0 ? -1 : 1;
  const side = hasRoom(clicked) || !hasRoom(-clicked) ? clicked : -clicked;
  const out: Point = [n[0] * side, n[1] * side];
  const rotation = normalizeDegrees(Math.round((Math.atan2(out[0], out[1]) * 1800) / Math.PI) / 10);
  return { at: [r6(foot[0] + out[0] * half), r6(foot[1] + out[1] * half)], rotation, wall };
}

/** How a lamp turned into a wall light finds its place: `wallMount`, or a stand-in for it. */
type WallMounter = (l: HomeLayout, p: Point) => { at: Point; rotation: number } | null;

/**
 * Changes a lamp's type (see `withFixtureKind`). An unknown kind, or the same kind, changes nothing.
 * A lamp turned into a wall light is moved onto the nearest wall face, facing into the room, by
 * `wallMount` (when there is a wall).
 */
export function changeFixtureKind(l: HomeLayout, id: string, kind: FixtureKind, wallMount?: WallMounter): HomeLayout {
  if (!isFixtureKind(kind)) return l;
  return setFixture(l, id, (f) => {
    if (f.kind === kind) return null;
    const next = withFixtureKind(f, kind);
    const m = kind === 'wall' && wallMount ? wallMount(l, [next.position[0], next.position[2]]) : null;
    if (m) {
      next.position = [coord(m.at[0]), next.position[1], coord(m.at[1])];
      next.rotation = m.rotation;
    }
    return kind === 'table_lamp' ? standLamp(l, next) : next;
  });
}

/** Same as `changeFixtureKind` (kept for callers from before v1.5). */
export function setFixtureKind(l: HomeLayout, id: string, kind: FixtureKind): HomeLayout {
  return changeFixtureKind(l, id, kind);
}

/**
 * Drops every v1.5 field the lamp's kind does not use, and any value that is out of range (so it
 * reads as its default). Returns the same object when there is nothing to drop.
 */
export function cleanFixture(f: Fixture): Fixture {
  let next: Fixture | null = null;
  for (const field of FIXTURE_FIELDS) {
    if (field in f && fixtureFieldProblem(f.kind, field, f[field]) !== null) {
      next ??= { ...f };
      delete next[field];
    } else if (field in f && f[field] === undefined) {
      next ??= { ...f };
      delete next[field];
    }
  }
  if (f.standsOn !== undefined && f.kind !== 'table_lamp') {
    next ??= { ...f };
    delete next.standsOn;
  }
  if (f.bulbs !== undefined && (!f.hueLightId || !f.bulbs.length)) {
    next ??= { ...f };
    delete next.bulbs;
  }
  if (f.name !== undefined) {
    // Only lamps joined as one have a name of their own.
    const name = (next ?? f).bulbs ? cleanName(f.name) : '';
    if (name !== f.name) {
      next ??= { ...f };
      if (name) next.name = name; else delete next.name;
    }
  }
  return next ?? f;
}

/**
 * Gives a lamp that can carry one an explicit shade: `shade` over the current one (or the kind's
 * built-in one when it has none). Refused when the kind carries no shade or the result is invalid.
 */
export function addShade(l: HomeLayout, id: string, shade: Partial<Shade> = {}): HomeLayout {
  return setFixture(l, id, (f) => {
    const base = f.shade ?? defaultShade(f.kind);
    if (!base) return null;
    return withProps(f, { shade: { ...base, ...shade } });
  });
}

/** Changes the lamp's shade (style, colour, diameter, height). Refused when it has none, or out of range. */
export function updateShade(l: HomeLayout, id: string, patch: Partial<Shade>): HomeLayout {
  return setFixture(l, id, (f) => {
    const cur = f.shade === undefined ? defaultShade(f.kind) : f.shade;
    if (!cur) return null;
    return withProps(f, { shade: { ...cur, ...patch } });
  });
}

/** Takes the shade off ("no shade" is stored as `shade: null`). */
export function removeShade(l: HomeLayout, id: string): HomeLayout {
  return setFixture(l, id, (f) => (lampKind(f.kind).fields.includes('shade') ? { ...f, shade: null } : null));
}

/**
 * Shows the Hue light `hueLightId` with this lamp (null: unlink). A light is shown by one lamp
 * only, so any other lamp showing it is unlinked.
 */
export function linkFixture(l: HomeLayout, id: string, hueLightId: string | null): HomeLayout {
  const f = l.fixtures.find((x) => x.id === id);
  if (!f || (f.hueLightId ?? null) === hueLightId) return l;
  const fixtures = l.fixtures.map((x) => {
    if (x.id === id) return hueLightId ? withBulbs(x, [...new Set([hueLightId, ...bulbsOf(x).slice(1)])]) : unlinked(x);
    return hueLightId ? releaseLight(x, hueLightId) : x;
  });
  return touch(l, { fixtures });
}

/** A copy offset 20 cm on both axes, not linked to any Hue light; a table lamp stands on what is under the copy. */
export function duplicateFixture(l: HomeLayout, id: string, copyId = newId('fx')): HomeLayout {
  const f = l.fixtures.find((x) => x.id === id);
  if (!f || l.fixtures.length >= LIMITS.fixtures || l.fixtures.some((x) => x.id === copyId)) return l;
  const p = pt([f.position[0] + DUPLICATE_OFFSET, f.position[2] + DUPLICATE_OFFSET]);
  const copy: Fixture = { ...unlinked(structuredClone(f)), id: copyId, position: [p[0], f.position[1], p[1]], roomId: roomIdAfterMove(l, p, f.roomId) };
  return touch(l, { fixtures: [...l.fixtures, f.kind === 'table_lamp' ? standLamp(l, copy) : copy] });
}

/** Removes the lamp from the model; the Hue light itself stays on the bridge. */
export function deleteFixture(l: HomeLayout, id: string): HomeLayout {
  if (!l.fixtures.some((f) => f.id === id)) return l;
  return touch(l, { fixtures: l.fixtures.filter((f) => f.id !== id) });
}

// ---------- any element ----------

/** Moves any element by (dx, dz) on the plan. A door or window slides along its wall. */
export function translate(l: HomeLayout, ref: ElementRef, dx: number, dz: number): HomeLayout {
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return l;
  switch (ref.type) {
    case 'wall': return moveWall(l, ref.index, dx, dz);
    case 'opening': {
      const w = l.walls[ref.wall];
      const o = w?.openings?.[ref.index];
      const len = w ? wallLength(w) : 0;
      if (!w || !o || len === 0) return l;
      const along = (dx * (w.b[0] - w.a[0]) + dz * (w.b[1] - w.a[1])) / len;
      return moveOpening(l, ref.wall, ref.index, o.at + along);
    }
    case 'room': return moveRoom(l, ref.id, dx, dz);
    case 'furniture': {
      const f = l.furniture.find((x) => x.id === ref.id);
      return f ? moveFurniture(l, ref.id, [f.position[0] + dx, f.position[2] + dz]) : l;
    }
    case 'fixture': {
      const f = l.fixtures.find((x) => x.id === ref.id);
      return f ? moveFixture(l, ref.id, [f.position[0] + dx, f.position[2] + dz]) : l;
    }
  }
}

export type NudgeDirection = 'left' | 'right' | 'up' | 'down';

/** Arrow keys: moves by `step` metres (1 cm, or 10 cm with Shift) in a plan direction. */
export function nudge(l: HomeLayout, ref: ElementRef, direction: NudgeDirection, step: number): HomeLayout {
  if (ref.type === 'opening') {
    // Along its wall by exactly `step`, so a whole-centimetre offset stays whole on any wall angle.
    // The arrow's direction picks the way (by its projection on the wall); across the wall,
    // left/up go towards the start and right/down towards the end.
    const w = l.walls[ref.wall];
    const o = w?.openings?.[ref.index];
    const len = w ? wallLength(w) : 0;
    if (!w || !o || len === 0 || !Number.isFinite(step)) return l;
    const [ux, uz] = direction === 'left' ? [-1, 0] : direction === 'right' ? [1, 0] : direction === 'up' ? [0, -1] : [0, 1];
    const along = (ux * (w.b[0] - w.a[0]) + uz * (w.b[1] - w.a[1])) / len;
    const sign = Math.abs(along) > 1e-9 ? Math.sign(along) : ux + uz;
    return moveOpening(l, ref.wall, ref.index, r6(o.at + sign * step));
  }
  const [dx, dz] = direction === 'left' ? [-step, 0] : direction === 'right' ? [step, 0] : direction === 'up' ? [0, -step] : [0, step];
  return translate(l, ref, dx, dz);
}

export function deleteElement(l: HomeLayout, ref: ElementRef): HomeLayout {
  switch (ref.type) {
    case 'wall': return deleteWall(l, ref.index);
    case 'opening': return deleteOpening(l, ref.wall, ref.index);
    case 'room': return deleteRoom(l, ref.id);
    case 'furniture': return deleteFurniture(l, ref.id);
    case 'fixture': return deleteFixture(l, ref.id);
  }
}

/** Duplicates furniture or a lamp under `copyId`; other elements can't be duplicated (unchanged). */
export function duplicateElement(l: HomeLayout, ref: ElementRef, copyId?: string): HomeLayout {
  if (ref.type === 'furniture') return duplicateFurniture(l, ref.id, copyId ?? newId('fu'));
  if (ref.type === 'fixture') return duplicateFixture(l, ref.id, copyId ?? newId('fx'));
  return l;
}

/** Plan position of an element (a wall's midpoint, a room's centre), for labels and focus. */
export function elementCenter(l: HomeLayout, ref: ElementRef): Point | null {
  switch (ref.type) {
    case 'wall': {
      const w = l.walls[ref.index];
      return w ? [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2] : null;
    }
    case 'opening': {
      const w = l.walls[ref.wall];
      const o = w?.openings?.[ref.index];
      return w && o ? pointOnWall(w, o.at) : null;
    }
    case 'room': {
      const r = l.rooms.find((x) => x.id === ref.id);
      return r ? polygonCentroid(r.polygon) : null;
    }
    case 'furniture': case 'fixture': {
      const list: (Furniture | Fixture)[] = ref.type === 'furniture' ? l.furniture : l.fixtures;
      const f = list.find((x) => x.id === ref.id);
      return f ? [f.position[0], f.position[2]] : null;
    }
  }
}

/**
 * Plan bounding box [minX, minY, maxX, maxY] of an element, for keeping it in view. Furniture
 * uses its rotated footprint; a lamp a 30 cm disc.
 */
export function elementBounds(l: HomeLayout, ref: ElementRef): [number, number, number, number] | null {
  const box = (pts: Point[]): [number, number, number, number] | null => {
    if (!pts.length) return null;
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  switch (ref.type) {
    case 'wall': { const w = l.walls[ref.index]; return w ? box([w.a, w.b]) : null; }
    case 'opening': {
      const w = l.walls[ref.wall];
      const o = w?.openings?.[ref.index];
      return w && o ? box([pointOnWall(w, o.at - o.width / 2), pointOnWall(w, o.at + o.width / 2)]) : null;
    }
    case 'room': { const r = l.rooms.find((x) => x.id === ref.id); return r ? box(r.polygon) : null; }
    case 'furniture': {
      const f = l.furniture.find((x) => x.id === ref.id);
      if (!f) return null;
      const [w, , d] = furnitureSize(f);
      const t = ((f.rotation ?? 0) * Math.PI) / 180;
      const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
      const hx = (c * w + s * d) / 2, hz = (s * w + c * d) / 2;
      return [f.position[0] - hx, f.position[2] - hz, f.position[0] + hx, f.position[2] + hz];
    }
    case 'fixture': {
      const f = l.fixtures.find((x) => x.id === ref.id);
      return f ? [f.position[0] - 0.15, f.position[2] - 0.15, f.position[0] + 0.15, f.position[2] + 0.15] : null;
    }
  }
}

// ---------- validation ----------

/**
 * Warnings the plan shows (never blockers): a room outline that crosses itself, a door or
 * window that doesn't fit on its wall, furniture or a lamp outside every room, a lamp field its
 * type does not use or a value out of range.
 */
export function validate(l: HomeLayout): LayoutWarning[] {
  const out: LayoutWarning[] = [];
  for (const r of l.rooms) {
    if (r.polygon.length < 3) out.push({ ref: { type: 'room', id: r.id }, message: `${r.name || 'This room'} needs at least 3 corners.` });
    else if (isSelfIntersecting(r.polygon)) out.push({ ref: { type: 'room', id: r.id }, message: `The outline of ${r.name || 'this room'} crosses itself.` });
  }
  l.walls.forEach((w, wi) => {
    const len = wallLength(w);
    const list = w.openings ?? [];
    list.forEach((o, oi) => {
      const ref: ElementRef = { type: 'opening', wall: wi, index: oi };
      const what = o.kind === 'door' ? 'This door' : 'This window';
      const x0 = o.at - o.width / 2, x1 = o.at + o.width / 2;
      if (x0 < -1e-6 || x1 > len + 1e-6) { out.push({ ref, message: `${what} does not fit on its wall.` }); return; }
      const overlaps = list.some((p, pi) => pi !== oi && Math.min(x1, p.at + p.width / 2) - Math.max(x0, p.at - p.width / 2) > 1e-6);
      if (overlaps) out.push({ ref, message: `${what} overlaps another opening on its wall.` });
    });
  });
  const outside = (x: number, z: number) => !l.rooms.some((r) => r.polygon.length >= 3 && pointInPolygon([x, z], r.polygon));
  for (const f of l.furniture) {
    if (outside(f.position[0], f.position[2])) out.push({ ref: { type: 'furniture', id: f.id }, message: 'This piece stands outside every room.' });
  }
  for (const f of l.fixtures) {
    const ref: ElementRef = { type: 'fixture', id: f.id };
    if (outside(f.position[0], f.position[2])) out.push({ ref, message: 'This lamp stands outside every room.' });
    for (const message of fixtureProblems(f)) out.push({ ref, message });
  }
  // Nothing inside a wall or inside another thing (lib/clash.ts): each side of an overlap is marked, once.
  const marked = new Set<string>();
  for (const c of clashes(l)) {
    for (const t of c.b ? [c.a, c.b] : [c.a]) {
      if (marked.has(thingKey(t))) continue;
      marked.add(thingKey(t));
      out.push({ ref: { type: t.type, id: t.id }, message: clashWords(l, c, t) });
    }
  }
  return out;
}

// ---------- history ----------

export const HISTORY_LIMIT = 200;

/**
 * Undo history of whole layouts (they share unchanged parts, so this is cheap). Pushing with
 * the same `coalesceKey` as the previous push replaces that step instead of adding one, so a
 * whole drag is one undo step. Undo and redo end coalescing.
 */
export class History {
  private stack: HomeLayout[];
  private index = 0;
  private lastKey: string | null = null;

  constructor(initial: HomeLayout, readonly limit: number = HISTORY_LIMIT) {
    this.stack = [initial];
  }

  get present(): HomeLayout { return this.stack[this.index]!; }
  get canUndo(): boolean { return this.index > 0; }
  get canRedo(): boolean { return this.index < this.stack.length - 1; }
  /** Undo steps available. */
  get depth(): number { return this.index; }

  push(layout: HomeLayout, coalesceKey: string | null = null): void {
    this.stack.length = this.index + 1; // a new edit drops what could be redone
    if (coalesceKey !== null && coalesceKey === this.lastKey && this.index > 0) {
      this.stack[this.index] = layout;
    } else {
      this.stack.push(layout);
      this.index++;
      const over = this.stack.length - 1 - this.limit;
      if (over > 0) { this.stack.splice(0, over); this.index -= over; }
    }
    this.lastKey = coalesceKey;
  }

  undo(): HomeLayout | null {
    this.lastKey = null;
    if (!this.canUndo) return null;
    this.index--;
    return this.present;
  }

  redo(): HomeLayout | null {
    this.lastKey = null;
    if (!this.canRedo) return null;
    this.index++;
    return this.present;
  }

  /** The layout before the gesture being joined into one step; null when there is none. */
  get beforeGesture(): HomeLayout | null { return this.lastKey === null || this.index === 0 ? null : this.stack[this.index - 1]!; }

  /** Puts `layout` in place of the present step. */
  amend(layout: HomeLayout): void { this.stack[this.index] = layout; }

  /** Takes the present step out, as if it had not been made. */
  drop(): void {
    if (!this.index) return;
    this.stack.length = this.index;
    this.index--;
    this.lastKey = null;
  }

  /** The next push starts a new step even with the same key. */
  breakCoalescing(): void { this.lastKey = null; }

  /** Forget everything; `layout` is the only state. */
  reset(layout: HomeLayout): void {
    this.stack = [layout];
    this.index = 0;
    this.lastKey = null;
  }

  /** Rewrites every step (used to carry a change made outside the history into all of them). */
  map(fn: (layout: HomeLayout, isPresent: boolean) => HomeLayout): void {
    this.stack = this.stack.map((l, i) => fn(l, i === this.index));
  }
}

// ---------- easy editing: values fit instead of being refused (docs/LAYOUT-EDITOR.md "Easy editing") ----------

const cross2 = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const unit = (a: Point, b: Point): Point => {
  const d = distance(a, b);
  return d > 0 ? [(b[0] - a[0]) / d, (b[1] - a[1]) / d] : [1, 0];
};

/** Stretches of a wall (metres from its start) that no other opening uses. `ignore`: an opening to leave out. */
export function freeSpans(w: Wall, ignore: number | null = null): [number, number][] {
  const len = wallLength(w);
  const taken = (w.openings ?? [])
    .filter((_, i) => i !== ignore)
    .map((o) => [o.at - o.width / 2, o.at + o.width / 2] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let x = 0;
  for (const [a, b] of taken) {
    if (a > x + 1e-9) out.push([x, Math.min(a, len)]);
    x = Math.max(x, b);
  }
  if (x < len - 1e-9) out.push([x, len]);
  return out.filter(([a, b]) => b - a > 1e-9);
}

/** Centre nearest `want` where an opening `width` wide fits without touching another; null when none fits. */
export function fitOpeningAt(w: Wall, width: number, want: number, ignore: number | null = null): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  for (const [a, b] of freeSpans(w, ignore)) {
    if (b - a + 1e-9 < width) continue;
    const c = clamp(want, a + width / 2, b - width / 2);
    const d = Math.abs(c - want);
    if (d < bestD) { bestD = d; best = r6(c); }
  }
  return best;
}

/**
 * The free stretch an opening sits in: from the end of the opening before it (or the wall's start)
 * to the start of the one after it (or the wall's end). Its slide and its stretch stop there.
 */
function openingSpan(w: Wall, index: number): [number, number] {
  const o = w.openings?.[index];
  const len = wallLength(w);
  if (!o) return [0, len];
  let lo = 0, hi = len;
  (w.openings ?? []).forEach((p, i) => {
    if (i === index) return;
    const p0 = p.at - p.width / 2, p1 = p.at + p.width / 2;
    if (p.at <= o.at) lo = Math.max(lo, Math.min(p1, o.at - o.width / 2));
    else hi = Math.min(hi, Math.max(p0, o.at + o.width / 2));
  });
  return [lo, hi];
}

/**
 * A new door or window where it was asked for, moved to the nearest free stretch of the wall so
 * it never lands on another opening; narrowed to the widest free stretch when nothing is wide enough.
 */
export function addOpeningFitted(
  l: HomeLayout, wall: number, kind: Opening['kind'], at: number,
  opts: { width?: number; sill?: number; head?: number } = {},
): HomeLayout {
  const w = l.walls[wall];
  if (!w) return l;
  let width = opts.width ?? (kind === 'door' ? DOOR_DEFAULTS.width : WINDOW_DEFAULTS.width);
  let c = fitOpeningAt(w, width, at);
  if (c === null) {
    const spans = freeSpans(w);
    const widest = spans.reduce<[number, number] | null>((m, s) => (!m || s[1] - s[0] > m[1] - m[0] ? s : m), null);
    if (!widest || widest[1] - widest[0] < MIN_OPENING) return l;
    width = r6(widest[1] - widest[0]);
    c = r6((widest[0] + widest[1]) / 2);
  }
  return addOpening(l, wall, kind, c, { ...opts, width });
}

/** Slides an opening to `at`, stopping at the wall's ends and at its neighbours (never onto them). */
export function slideOpening(l: HomeLayout, wall: number, index: number, at: number): HomeLayout {
  const w = l.walls[wall];
  const o = w?.openings?.[index];
  if (!w || !o || !Number.isFinite(at)) return l;
  const [lo, hi] = openingSpan(w, index);
  if (hi - lo + 1e-9 < o.width) return moveOpening(l, wall, index, at);
  return updateOpening(l, wall, index, { at: r6(clamp(at, lo + o.width / 2, hi - o.width / 2)) });
}

/**
 * Moves one edge of a door or window along its wall to `pos` (metres from the wall's start); the
 * other edge stays put. Stops at the wall's end, at the next opening, and at 10 cm wide.
 */
export function resizeOpeningEdge(l: HomeLayout, wall: number, index: number, side: 'start' | 'end', pos: number): HomeLayout {
  const w = l.walls[wall];
  const o = w?.openings?.[index];
  if (!w || !o || !Number.isFinite(pos)) return l;
  const [lo, hi] = openingSpan(w, index);
  let s = o.at - o.width / 2, e = o.at + o.width / 2;
  if (side === 'start') s = clamp(pos, lo, e - MIN_OPENING);
  else e = clamp(pos, s + MIN_OPENING, hi);
  return updateOpening(l, wall, index, { width: r6(e - s), at: r6((s + e) / 2) });
}

/**
 * A typed width that always fits: the near edge stays where it is; if the opening would run past
 * the wall's end or into the next opening it slides back towards the wall's start, and it is
 * capped at the free stretch it sits in (at most the whole wall).
 */
export function setOpeningWidthFit(l: HomeLayout, wall: number, index: number, width: number): HomeLayout {
  const w = l.walls[wall];
  const o = w?.openings?.[index];
  if (!w || !o || !Number.isFinite(width)) return l;
  const [lo, hi] = openingSpan(w, index);
  const wd = clamp(width, Math.min(MIN_OPENING, hi - lo), hi - lo);
  const start = clamp(o.at - o.width / 2, lo, hi - wd);
  return updateOpening(l, wall, index, { width: r6(wd), at: r6(start + wd / 2) });
}

/** The gap from the wall's start corner to the near edge; stops at the wall's end and at neighbours. */
export function setOpeningStartGap(l: HomeLayout, wall: number, index: number, gap: number): HomeLayout {
  const o = l.walls[wall]?.openings?.[index];
  return o ? slideOpening(l, wall, index, gap + o.width / 2) : l;
}

/** The gap from the far edge to the wall's end corner. */
export function setOpeningEndGap(l: HomeLayout, wall: number, index: number, gap: number): HomeLayout {
  const w = l.walls[wall];
  const o = w?.openings?.[index];
  return w && o ? slideOpening(l, wall, index, wallLength(w) - gap - o.width / 2) : l;
}

/** Which end stays put when a wall's length is typed. */
export type WallKeep = 'a' | 'b' | 'mid';

type Moves = { ends: Map<string, Point>; corners: Map<string, Point> };

const near = (p: Point, q: Point, tol = JOIN_TOLERANCE * 10) => distance(p, q) <= tol;

/** True when `p` lies on segment a–b, away from its ends. */
function onSegmentInside(p: Point, a: Point, b: Point, tol = 0.01): boolean {
  const len = distance(a, b);
  if (len < MIN_SIZE) return false;
  const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (len * len);
  if (t * len <= tol || (1 - t) * len <= tol) return false;
  const q: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return distance(p, q) <= tol;
}

/** Room corners at `p` go to `to` (each corner only once). */
function carryCorners(l: HomeLayout, p: Point, to: Point, m: Moves) {
  for (const r of l.rooms) {
    r.polygon.forEach((c, i) => {
      const k = `${r.id}:${i}`;
      if (!m.corners.has(k) && near(c, p)) m.corners.set(k, to);
    });
  }
}

/**
 * Plans moving wall `i` by `d` as a whole: what is joined at its ends stretches to follow, room
 * corners at its ends move with them, and room corners and the ends of walls that meet it partway
 * along (a T) move across with it, so floors and inner walls stay against it.
 */
function planWallShift(l: HomeLayout, i: number, d: Point, m: Moves, joined?: { a: WallEndRef[]; b: WallEndRef[] }) {
  const w = l.walls[i]!;
  const u = unit(w.a, w.b);
  const along = d[0] * u[0] + d[1] * u[1];
  const dn: Point = [d[0] - u[0] * along, d[1] - u[1] * along];
  const j = joined ?? wallJoints(l, i);
  for (const end of ['a', 'b'] as const) {
    const p = w[end];
    const to: Point = [p[0] + d[0], p[1] + d[1]];
    if (!m.ends.has(`${i}:${end}`)) m.ends.set(`${i}:${end}`, to);
    for (const e of j[end]) if (!m.ends.has(`${e.wall}:${e.end}`)) m.ends.set(`${e.wall}:${e.end}`, to);
    carryCorners(l, p, to, m);
  }
  if (Math.hypot(dn[0], dn[1]) < 1e-9) return;
  l.walls.forEach((x, k) => {
    if (k === i) return;
    for (const end of ['a', 'b'] as const) {
      const key = `${k}:${end}`;
      if (!m.ends.has(key) && onSegmentInside(x[end], w.a, w.b)) m.ends.set(key, [x[end][0] + dn[0], x[end][1] + dn[1]]);
    }
  });
  for (const r of l.rooms) {
    r.polygon.forEach((c, ci) => {
      const key = `${r.id}:${ci}`;
      if (!m.corners.has(key) && onSegmentInside(c, w.a, w.b)) m.corners.set(key, [c[0] + dn[0], c[1] + dn[1]]);
    });
  }
}

/** Applies planned moves; refused (same layout) when a wall would collapse or grow past 50 m. */
function applyMoves(l: HomeLayout, m: Moves): HomeLayout {
  if (!m.ends.size && !m.corners.size) return l;
  const walls = l.walls.map((w, i) => {
    const a = m.ends.get(`${i}:a`), b = m.ends.get(`${i}:b`);
    return a || b ? { ...w, ...(a ? { a: pt(a) } : {}), ...(b ? { b: pt(b) } : {}) } : w;
  });
  for (let i = 0; i < walls.length; i++) {
    const before = l.walls[i]!, after = walls[i]!;
    if (after === before) continue;
    if (wallLength(after) < MIN_SIZE || tooLong(before, after)) return l;
    if (after.openings) after.openings = after.openings.map((o) => fitOpening(o, wallLength(after), after.height ?? WALL_DEFAULTS.height));
  }
  const rooms = l.rooms.map((r) => {
    let changed = false;
    const polygon = r.polygon.map((c, i) => {
      const to = m.corners.get(`${r.id}:${i}`);
      if (!to) return c;
      changed = true;
      return pt(to);
    });
    return changed ? { ...r, polygon } : r;
  });
  return touch(l, { walls, rooms });
}

/**
 * Moves a whole wall by (dx, dz) and keeps the house together: joined walls stretch (as moveWall),
 * the floors that sit against it and the walls that meet it partway along move with it.
 */
export function moveWallCarry(
  l: HomeLayout, index: number, dx: number, dz: number, joined?: { a: WallEndRef[]; b: WallEndRef[] },
): HomeLayout {
  if (!l.walls[index] || !Number.isFinite(dx) || !Number.isFinite(dz) || (dx === 0 && dz === 0)) return l;
  const m: Moves = { ends: new Map(), corners: new Map() };
  planWallShift(l, index, [dx, dz], m, joined);
  return applyMoves(l, m);
}

/**
 * A typed wall length. `keep` says which end stays put (the start, the end, or the middle). A wall
 * joined at a moving end that runs the same way just gets longer or shorter; one that runs across
 * moves along with the joint, staying straight, and carries the floors and walls against it.
 * Room corners at the moving end move with it.
 */
export function setWallLengthKeep(l: HomeLayout, index: number, length: number, keep: WallKeep = 'a'): HomeLayout {
  const w = l.walls[index];
  if (!w || !Number.isFinite(length)) return l;
  const len = clamp(length, MIN_SIZE, LIMITS.size);
  const cur = wallLength(w);
  const u = cur > 0 ? unit(w.a, w.b) : [1, 0] as Point;
  const c: Point = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
  const na: Point = keep === 'a' ? w.a : keep === 'b' ? [w.b[0] - u[0] * len, w.b[1] - u[1] * len] : [c[0] - (u[0] * len) / 2, c[1] - (u[1] * len) / 2];
  const nb: Point = keep === 'b' ? w.b : [na[0] + u[0] * len, na[1] + u[1] * len];
  const m: Moves = { ends: new Map(), corners: new Map() };
  const joints = wallJoints(l, index);
  for (const [end, to] of [['a', na], ['b', nb]] as const) {
    const p = w[end];
    const d: Point = [to[0] - p[0], to[1] - p[1]];
    if (Math.hypot(d[0], d[1]) < 1e-9) continue;
    m.ends.set(`${index}:${end}`, to);
    const du = unit([0, 0], d);
    for (const e of joints[end]) {
      const jw = l.walls[e.wall]!;
      if (Math.abs(cross2(unit(jw.a, jw.b), du)) < 0.05) {
        if (!m.ends.has(`${e.wall}:${e.end}`)) m.ends.set(`${e.wall}:${e.end}`, to);
      } else {
        planWallShift(l, e.wall, d, m);
      }
    }
    carryCorners(l, p, to, m);
  }
  return applyMoves(l, m);
}

/** True when the room has 4 corners at right angles. */
export function isRectRoom(r: LayoutRoom): boolean {
  if (r.polygon.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const a = r.polygon[i]!, b = r.polygon[(i + 1) % 4]!, c = r.polygon[(i + 2) % 4]!;
    const u = unit(a, b), v = unit(b, c);
    if (Math.abs(u[0] * v[0] + u[1] * v[1]) > 0.01) return false;
  }
  return true;
}

/**
 * Sets the length of one side of a room (side `edge` runs from corner `edge` to the next). The
 * corner where the side starts stays put; in a rectangle the whole far side moves, so it stays a rectangle.
 */
export function setRoomEdgeLength(l: HomeLayout, id: string, edge: number, length: number): HomeLayout {
  const r = l.rooms.find((x) => x.id === id);
  if (!r || !Number.isFinite(length) || length < MIN_SIZE) return l;
  const n = r.polygon.length;
  const a = r.polygon[edge], b = r.polygon[(edge + 1) % n];
  if (!a || !b) return l;
  const u = unit(a, b);
  const k = length - distance(a, b);
  const d: Point = [u[0] * k, u[1] * k];
  const moving = isRectRoom(r) ? [(edge + 1) % n, (edge + 2) % n] : [(edge + 1) % n];
  return setRoom(l, id, (x) => ({ ...x, polygon: x.polygon.map((c, i) => (moving.includes(i) ? pt([c[0] + d[0], c[1] + d[1]]) : c)) }));
}

/** A name for a new room nobody has used yet: Room 1, Room 2, … */
export function nextRoomName(l: HomeLayout): string {
  const used = new Set(l.rooms.map((r) => r.name.trim().toLowerCase()));
  for (let n = 1; ; n++) if (!used.has(`room ${n}`)) return `Room ${n}`;
}

/**
 * Walls along every side of an outline that has none yet; sides partly covered by walls get walls
 * only where the gaps are (5 cm or longer). Existing walls are never moved or doubled.
 */
export function addWallsAlong(l: HomeLayout, polygon: Point[]): HomeLayout {
  let out = l;
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i]!, b = polygon[(i + 1) % n]!;
    const len = distance(a, b);
    if (len < 0.05) continue;
    const u = unit(a, b);
    const covered: [number, number][] = [];
    for (const w of out.walls) {
      const off = (p: Point) => Math.abs(cross2(u, [p[0] - a[0], p[1] - a[1]]));
      if (off(w.a) > 0.02 || off(w.b) > 0.02) continue;
      const t0 = (w.a[0] - a[0]) * u[0] + (w.a[1] - a[1]) * u[1];
      const t1 = (w.b[0] - a[0]) * u[0] + (w.b[1] - a[1]) * u[1];
      covered.push([Math.max(0, Math.min(t0, t1)), Math.min(len, Math.max(t0, t1))]);
    }
    covered.sort((x, y) => x[0] - y[0]);
    let t = 0;
    const gaps: [number, number][] = [];
    for (const [s, e] of covered) {
      if (e <= s) continue;
      if (s - t >= 0.05) gaps.push([t, s]);
      t = Math.max(t, e);
    }
    if (len - t >= 0.05) gaps.push([t, len]);
    for (const [s, e] of gaps) {
      out = addWall(out, [a[0] + u[0] * s, a[1] + u[1] * s], [a[0] + u[0] * e, a[1] + u[1] * e]);
    }
  }
  return out;
}

// ---------- the inside length of a wall (docs/WALK.md "Fix a wall from inside") ----------

/**
 * One end of a wall's inside run: `t` metres along the wall from its start (`a`). `wall` is the wall whose face
 * stops the run there, moved to change the length; null at a free end, where `end` names the wall end that moves.
 */
export type InsideEnd = { t: number; wall: number | null; end: WallEndRef | null };

/**
 * The stretch of one face of a wall you can measure with a tape, corner to corner: on the side of `side` (where you
 * stand), from the face of the wall that stops it before `at` (the point you looked at) to the one after it. Walls
 * that carry straight on in another piece count as one wall.
 */
export type InsideRun = { wall: number; length: number; start: InsideEnd; end: InsideEnd };

/** How far off a wall's line another wall's end may stop and still meet it (beyond the wall's half thickness), m. */
const MEET_TOLERANCE = 0.02;
const halfThick = (w: Wall) => (w.thickness ?? WALL_DEFAULTS.thickness) / 2;

/**
 * Walls are stored as centre lines with a thickness, joined at their centre lines. The inside length of wall `index`
 * as seen from `side`: where its face on that side meets the face of each wall standing against it (a corner, or a
 * wall meeting it partway along, a T), the face at an outside corner running on to the far face of the other wall,
 * and at a free end the wall's drawn end (half its thickness past the centre line). Null when there is no such face.
 */
export function insideRun(l: HomeLayout, index: number, at: Point, side: Point): InsideRun | null {
  const w = l.walls[index];
  if (!w || !finitePoint(at) || !finitePoint(side) || wallLength(w) < MIN_SIZE) return null;
  const o = w.a, u = unit(w.a, w.b);
  const tOf = (p: Point) => (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1];
  const offOf = (p: Point) => cross2(u, [p[0] - o[0], p[1] - o[1]]);
  // n: the normal towards you.
  const n: Point = offOf(side) >= 0 ? [-u[1], u[0]] : [u[1], -u[0]];
  const h = halfThick(w);

  // The line: this wall and the walls carrying straight on from it, end to end.
  const line = new Set([index]);
  let lo = 0, hi = wallLength(w);
  for (let grew = true; grew;) {
    grew = false;
    l.walls.forEach((x, k) => {
      if (line.has(k) || wallLength(x) < MIN_SIZE || Math.abs(cross2(u, unit(x.a, x.b))) > 0.02) return;
      if (Math.abs(offOf(x.a)) > MEET_TOLERANCE || Math.abs(offOf(x.b)) > MEET_TOLERANCE) return;
      const t0 = Math.min(tOf(x.a), tOf(x.b)), t1 = Math.max(tOf(x.a), tOf(x.b));
      if (t0 > hi + MEET_TOLERANCE || t1 < lo - MEET_TOLERANCE) return;
      line.add(k); lo = Math.min(lo, t0); hi = Math.max(hi, t1); grew = true;
    });
  }
  const tHit = clamp(tOf(at), lo, hi);

  let start: InsideEnd | null = null, end: InsideEnd | null = null;
  for (const [k, x] of l.walls.entries()) {
    if (line.has(k) || wallLength(x) < MIN_SIZE) continue;
    const hx = halfThick(x);
    // Where x meets the line, and the ways x leaves that point.
    const meets: { t: number; dirs: Point[] }[] = [];
    for (const e of ['a', 'b'] as const) {
      const p = x[e];
      const t = tOf(p);
      if (Math.abs(offOf(p)) <= h + MEET_TOLERANCE && t >= lo - MEET_TOLERANCE && t <= hi + MEET_TOLERANCE) {
        meets.push({ t, dirs: [unit(p, e === 'a' ? x.b : x.a)] });
      }
    }
    for (const t of [lo, hi]) {
      const q: Point = [o[0] + u[0] * t, o[1] + u[1] * t];
      if (meets.some((m) => Math.abs(m.t - t) <= MEET_TOLERANCE) || distanceToWall(x, q) > hx + MEET_TOLERANCE) continue;
      const along = projectOnWall(x, q), xl = wallLength(x), xu = unit(x.a, x.b);
      const dirs: Point[] = [];
      if (along < xl - MEET_TOLERANCE) dirs.push(xu);
      if (along > MEET_TOLERANCE) dirs.push([-xu[0], -xu[1]]);
      meets.push({ t, dirs });
    }
    for (const { t, dirs } of meets) {
      const after = t >= tHit;
      const back: Point = after ? [-u[0], -u[1]] : u; // from the meeting point back towards where you looked
      const atLineEnd = Math.abs(t - (after ? hi : lo)) <= MEET_TOLERANCE;
      for (const v of dirs) {
        const vn = v[0] * n[0] + v[1] * n[1];
        // Along the line: no face to stop at. Off to the far side partway along: your face runs on past it.
        if (Math.abs(vn) < 0.02 || (vn < 0 && !atLineEnd)) continue;
        // The face of x that your face meets: towards you when x stands on your side, its far face at an outside corner.
        let m: Point = [-v[1], v[0]];
        if (Math.sign(m[0] * back[0] + m[1] * back[1]) !== Math.sign(vn)) m = [-m[0], -m[1]];
        const um = m[0] * back[0] + m[1] * back[1];
        if (Math.abs(um) < 1e-6) continue;
        const s = (hx - h * (n[0] * m[0] + n[1] * m[1])) / um;
        const tb = after ? t - s : t + s;
        if (after && tb > tHit && (!end || tb < end.t)) end = { t: tb, wall: k, end: null };
        if (!after && tb < tHit && (!start || tb > start.t)) start = { t: tb, wall: k, end: null };
      }
    }
  }
  const freeEnd = (t: number): WallEndRef | null => {
    for (const k of line) {
      const x = l.walls[k]!;
      for (const e of ['a', 'b'] as const) if (Math.abs(tOf(x[e]) - t) <= MEET_TOLERANCE) return { wall: k, end: e };
    }
    return null;
  };
  const s0: InsideEnd = start ?? { t: lo - h, wall: null, end: freeEnd(lo) };
  const s1: InsideEnd = end ?? { t: hi + h, wall: null, end: freeEnd(hi) };
  const length = s1.t - s0.t;
  return length >= MIN_SIZE ? { wall: index, length: r6(length), start: s0, end: s1 } : null;
}

/**
 * Makes the inside run of wall `index` (see insideRun) `metres` long. The end named by `keep` stays; at the other the
 * wall that stops the run moves along this wall, as dragging it in the Plan does (moveWallCarry: what is joined to it
 * stretches, the floors and walls against it come along), or, at a free end, the wall's end moves. The angles stay.
 */
export function setInsideLength(l: HomeLayout, index: number, at: Point, side: Point, metres: number, keep: 'start' | 'end'): HomeLayout {
  const run = insideRun(l, index, at, side);
  if (!run || !Number.isFinite(metres)) return l;
  const delta = clamp(metres, 0.05, LIMITS.size) - run.length;
  if (Math.abs(delta) < 1e-6) return l;
  const w = l.walls[index]!;
  const u = unit(w.a, w.b);
  const moving = keep === 'start' ? run.end : run.start;
  const k = keep === 'start' ? delta : -delta;
  const d: Point = [u[0] * k, u[1] * k];
  if (moving.wall !== null) return moveWallCarry(l, moving.wall, d[0], d[1]);
  if (!moving.end) return l;
  const p = l.walls[moving.end.wall]![moving.end.end];
  return moveWallEnd(l, moving.end.wall, moving.end.end, [p[0] + d[0], p[1] + d[1]]);
}

/**
 * Typing the inside length from `side`: the corner nearer to you stays (the far one moves), and a point just inside
 * that corner on the wall finds the same run again after any change. Null when there is no run.
 */
export function insideHold(l: HomeLayout, index: number, at: Point, side: Point): { keep: 'start' | 'end'; at: Point } | null {
  const run = insideRun(l, index, at, side);
  if (!run) return null;
  const w = l.walls[index]!;
  const u = unit(w.a, w.b);
  const point = (t: number): Point => [w.a[0] + u[0] * t, w.a[1] + u[1] * t];
  const keep = distance(side, point(run.start.t)) <= distance(side, point(run.end.t)) ? 'start' : 'end';
  const inset = Math.min(0.02, run.length / 2);
  return { keep, at: point(keep === 'start' ? run.start.t + inset : run.end.t - inset) };
}
