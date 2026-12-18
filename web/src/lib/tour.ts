/**
 * The home tour and the blueprint look (docs/TOUR.md). Pure, so vitest covers it: no React, no three.js,
 * no clock of its own (the caller passes `now`).
 *
 * - What the whole app shares: the room accents (docs/TOUR.md "Colour tokens"), which rooms the tour
 *   shows, and the two-digit index ("01") used on the Rooms page and in the tour.
 * - The steps (docs/TOUR.md "What the owner sees").
 * - Every number the tour shows, from the layout, the lamps now and the sun now (docs/TOUR.md "The
 *   numbers (only real ones)"): floor area, box size, ceiling, a room's walls and windows, which way it
 *   faces, its light, the sun and today's sun curve.
 * - Which card a room gets and what is on it (docs/TOUR.md "Which card a room gets"), the whole-home
 *   card (docs/TOUR.md "The whole-home card") and the line a screen reader reads per step.
 *
 * Units as everywhere (CONTRACT §1): metres on the plan (x, z), brightness 0..100, mirek 153..500.
 */
import type { HomeLayout, HomeState, LayoutRoom, Light, LightTarget, Site, Wall } from '../../../shared/contract';
import { clock } from '../state/live';
import { lightRgb, mirekToRgb, mirekToShownKelvin, rgbToHex, xyToRgb, type RGB } from './color';
import { pointInPolygon, polygonArea, validLatitude, validLongitude, WALL_DEFAULTS, type Point } from './layout-edit';
import { matchRooms } from './placement';
import { compassName, sunPosition, sunTimes } from './sun';

/**
 * One accent per room, in layout order, repeating after eight (docs/TOUR.md "Colour tokens").
 * Each one is at least 4.5 : 1 on the navy background (`--bg`), so it can carry a numeral.
 */
export const ROOM_ACCENTS = [
  '#38d6ff', // cyan
  '#5b8cff', // blue
  '#a98bff', // violet
  '#2fe0c0', // teal
  '#7be07a', // green
  '#e8c27a', // sand
  '#ff8a7a', // coral
  '#ff7ac8', // pink
] as const;

/** The accent of the room at `index` (0-based, in tour order). Wraps after eight; a bad index gives the first. */
export function roomAccent(index: number): string {
  const n = ROOM_ACCENTS.length;
  const i = Number.isFinite(index) ? ((Math.trunc(index) % n) + n) % n : 0;
  return ROOM_ACCENTS[i]!;
}

/** "01", "02" … "10": the index shown before a room's name. `n` is 1-based. */
export function stepLabel(n: number): string {
  return String(Math.max(0, Math.trunc(n))).padStart(2, '0');
}

/** The rooms the tour shows, in layout order: the ones with a real shape (3 points or more). */
export function tourRooms(layout: HomeLayout | null | undefined): LayoutRoom[] {
  return (layout?.rooms ?? []).filter((r) => (r.polygon?.length ?? 0) >= 3);
}

/**
 * The accent of every room on the plan, keyed by layout room id, for the room tags on Home (docs/TOUR.md "How the
 * pages take it on"): a tour room has its step's colour; a room with no shape follows, after the tour rooms.
 */
export function layoutRoomAccents(layout: HomeLayout | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const rooms = layout?.rooms ?? [];
  tourRooms(layout).forEach((r, i) => out.set(r.id, roomAccent(i)));
  let next = out.size;
  for (const r of rooms) if (!out.has(r.id)) out.set(r.id, roomAccent(next++));
  return out;
}

/** How one Hue room is marked across the app: its accent and its 1-based index. */
export interface RoomMark { accent: string; index: number }

/**
 * The mark of every Hue room in `home`, keyed by Hue room id (docs/TOUR.md "How the pages take it on").
 * A Hue room shown on the plan takes the number and colour of its layout room in the tour, so the
 * same room has the same colour on the Rooms page, in the tour and on Home. Hue rooms that are not on
 * the plan follow, numbered after the tour rooms in the bridge's order.
 */
export function roomMarks(layout: HomeLayout | null | undefined, home: HomeState | null | undefined): Map<string, RoomMark> {
  const out = new Map<string, RoomMark>();
  if (!home) return out;
  const rooms = tourRooms(layout);
  const order = new Map(rooms.map((r, i) => [r.id, i]));
  const matched = layout ? matchRooms(layout, home) : new Map<string, LayoutRoom>();
  let next = rooms.length;
  for (const r of home.rooms) {
    const lr = matched.get(r.id);
    const i = lr && order.has(lr.id) ? order.get(lr.id)! : next++;
    out.set(r.id, { accent: roomAccent(i), index: i + 1 });
  }
  return out;
}

// ---------- steps (docs/TOUR.md "What the owner sees") ----------

/**
 * One step of the tour. `n` is the step's number (0 = the plan); the tour has `R + 2` steps for R rooms and
 * shows them as `n / N` with N = R + 1. A room step carries the room, its 1-based `index` and its accent.
 */
export type TourStep =
  | { kind: 'plan'; n: 0 }
  | { kind: 'room'; n: number; index: number; room: LayoutRoom; accent: string }
  | { kind: 'whole'; n: number };

/** The plan, one step per room with a shape (in layout order), then the whole home. Empty with no such room. */
export function tourSteps(layout: HomeLayout | null | undefined): TourStep[] {
  const rooms = tourRooms(layout);
  if (!rooms.length) return [];
  return [
    { kind: 'plan', n: 0 },
    ...rooms.map((room, i): TourStep => ({ kind: 'room', n: i + 1, index: i + 1, room, accent: roomAccent(i) })),
    { kind: 'whole', n: rooms.length + 1 },
  ];
}

/** N, the number after the slash: the last step's number (rooms + 1). 0 when there is no tour. */
export const stepCount = (steps: readonly TourStep[]): number => Math.max(0, steps.length - 1);

/** The counter top right: "Plan" on step 0, "Step 03 / 08" after (CSS puts it in caps). */
export function stepCounter(n: number, total: number): string {
  return n <= 0 ? 'Plan' : `Step ${stepLabel(n)} / ${stepLabel(total)}`;
}

// ---------- the plan's numbers ----------

/** A box on the plan axes: x across, z down the plan. */
export interface PlanBox { minX: number; minZ: number; maxX: number; maxZ: number; width: number; depth: number }

/** Floor area of a polygon in m² (shoelace). Fewer than three points: 0. */
export function floorArea(polygon: readonly (readonly [number, number])[]): number {
  return polygon.length >= 3 ? polygonArea(polygon as Point[]) : 0;
}

/** The box around some plan points: "width × depth" in docs/TOUR.md. No points: an empty box at 0. */
export function planBox(points: Iterable<readonly [number, number]>): PlanBox {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  if (minX > maxX) return { minX: 0, minZ: 0, maxX: 0, maxZ: 0, width: 0, depth: 0 };
  return { minX, minZ, maxX, maxZ, width: maxX - minX, depth: maxZ - minZ };
}

/** The whole home's box: every room corner and wall end (wall centre lines), for the plan's dimension lines. */
export function homeBox(layout: HomeLayout): PlanBox {
  function* points() {
    for (const r of tourRooms(layout)) yield* r.polygon;
    for (const w of layout.walls) { yield w.a; yield w.b; }
  }
  return planBox(points());
}

/** Distance from a plan point to a polygon's edge: positive inside, negative outside. */
function edgeDistance(x: number, z: number, poly: readonly (readonly [number, number])[]): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, distToSegment([x, z], poly[j]!, poly[i]!));
  return pointInPolygon([x, z], poly as Point[]) ? best : -best;
}

/**
 * A point well inside a polygon (its pole of inaccessibility, to `precision` metres): the room's label goes here, so an
 * L-shaped room's label sits in the room and not in the room its box covers (docs/TOUR.md "00 Floor plan"). Fewer than
 * three points: the middle of their box.
 */
export function labelPoint(poly: readonly (readonly [number, number])[], precision = 0.02): [number, number] {
  const b = planBox(poly);
  const mid: [number, number] = [(b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2];
  const cell0 = Math.min(b.width, b.depth);
  if (poly.length < 3 || !(cell0 > 0)) return mid;
  type Cell = { x: number; z: number; h: number; d: number; max: number };
  const cell = (x: number, z: number, h: number): Cell => {
    const d = edgeDistance(x, z, poly);
    return { x, z, h, d, max: d + h * Math.SQRT2 };
  };
  const queue: Cell[] = [];
  const h0 = cell0 / 2;
  for (let x = b.minX; x < b.maxX; x += cell0) for (let z = b.minZ; z < b.maxZ; z += cell0) queue.push(cell(x + h0, z + h0, h0));
  let best = cell(mid[0], mid[1], 0);
  for (let n = 0; queue.length && n < 4000; n++) {
    // The cell that might hold the farthest point first (a short list: a plain scan is enough).
    let k = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i]!.max > queue[k]!.max) k = i;
    const c = queue.splice(k, 1)[0]!;
    if (c.d > best.d) best = c;
    if (c.max - best.d <= precision) continue;
    const h = c.h / 2;
    queue.push(cell(c.x - h, c.z - h, h), cell(c.x + h, c.z - h, h), cell(c.x - h, c.z + h, h), cell(c.x + h, c.z + h, h));
  }
  return [best.x, best.z];
}

/** A label's box on screen, px: its middle and size. */
export interface LabelBox { x: number; y: number; w: number; h: number }

/** Which labels show: each in turn, unless its box overlaps one already shown (a `gap` px apart at least). */
export function labelsThatFit(boxes: readonly LabelBox[], gap = 2): boolean[] {
  const placed: LabelBox[] = [];
  return boxes.map((b) => {
    const hit = placed.some((p) => Math.abs(p.x - b.x) * 2 < p.w + b.w + gap * 2 && Math.abs(p.y - b.y) * 2 < p.h + b.h + gap * 2);
    if (!hit) placed.push(b);
    return !hit;
  });
}

/** Whether a label's box, grown by `inset` px on every side, lies wholly inside a polygon on screen (no edge crosses it). */
export function boxInside(b: LabelBox, poly: readonly (readonly [number, number])[], inset = 0): boolean {
  if (poly.length < 3) return false;
  const x0 = b.x - b.w / 2 - inset, x1 = b.x + b.w / 2 + inset, y0 = b.y - b.h / 2 - inset, y1 = b.y + b.h / 2 + inset;
  const corners: Point[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  if (!corners.every((c) => pointInPolygon(c, poly as Point[]))) return false;
  // No corner of the room pokes into it (an L's inner corner), and so no edge crosses it.
  return !poly.some(([x, y]) => x > x0 && x < x1 && y > y0 && y < y1);
}

/**
 * A polygon moved in by `d` on every side (mitred corners; a corner sharper than about 30° is capped at 3 d), in any
 * units, either winding. For the plan's room tints (Tour.tsx PlanMarks): each room's outline runs down the middle of
 * its walls, so its tint starts half a wall in.
 */
export function insetPolygon(poly: readonly (readonly [number, number])[], d: number): [number, number][] {
  const n = poly.length;
  if (n < 3 || !(d > 0)) return poly.map(([x, y]) => [x, y]);
  let a2 = 0;
  for (let i = 0; i < n; i++) { const [x0, y0] = poly[i]!, [x1, y1] = poly[(i + 1) % n]!; a2 += x0 * y1 - x1 * y0; }
  const s = a2 >= 0 ? 1 : -1;
  // Each edge's inward normal.
  const norm = poly.map((p, i) => {
    const q = poly[(i + 1) % n]!;
    const ex = q[0] - p[0], ey = q[1] - p[1];
    const len = Math.hypot(ex, ey) || 1;
    return [(-ey / len) * s, (ex / len) * s] as const;
  });
  return poly.map(([x, y], i) => {
    const a = norm[(i - 1 + n) % n]!, b = norm[i]!;
    // The mitre: (a + b) / (1 + a·b) is 1 from both edges' lines; capped at 3 for a very sharp corner.
    const den = 1 + a[0] * b[0] + a[1] * b[1];
    let mx = den > 1e-6 ? (a[0] + b[0]) / den : b[0], my = den > 1e-6 ? (a[1] + b[1]) / den : b[1];
    const len = Math.hypot(mx, my);
    if (len > 3) { mx = (mx / len) * 3; my = (my / len) * 3; }
    return [x + mx * d, y + my * d];
  });
}

/**
 * Where a room's label goes on the plan (docs/TOUR.md "00 Floor plan"): at its anchor when its box sits `inset` px
 * inside the room's outline on screen; else the nearest spot, within `reach` px, where it does; else a smaller box
 * (`small`: one, or several tried in turn) there or nearby; then all again `tight` px inside; else nowhere (null).
 * `name` false: a smaller box was taken, `alt` says which (its index in `small` when that is a list).
 */
export function placeLabel(
  b: LabelBox, poly: readonly (readonly [number, number])[], small: { w: number; h: number } | readonly { w: number; h: number }[],
  inset = 8, reach = 48, tight = inset / 2,
): { x: number; y: number; name: boolean; alt?: number } | null {
  const tries: [number, number][] = [[0, 0]];
  for (let r = 4; r <= reach; r += 4) {
    for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; tries.push([Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)]); }
  }
  const list = Array.isArray(small);
  const smalls = (list ? small : [small]) as readonly { w: number; h: number }[];
  const boxes: [number, number, number][] = [[b.w, b.h, -1], ...smalls.map((s, i) => [s.w, s.h, i] as [number, number, number])];
  // A small room on a phone: then the same with a tighter gap (`tight`), still clear of the walls.
  for (const gap of [inset, tight]) {
    for (const [w, h, alt] of boxes) {
      for (const [dx, dy] of tries) {
        if (!boxInside({ x: b.x + dx, y: b.y + dy, w, h }, poly, gap)) continue;
        const at = { x: b.x + dx, y: b.y + dy, name: alt < 0 };
        return list && alt >= 0 ? { ...at, alt } : at;
      }
    }
  }
  return null;
}

/** The ceiling: the tallest wall, a wall with no height counting as the default 2.5 m (`WALL_HEIGHT`). */
export function ceilingHeight(layout: HomeLayout): number {
  let h = 0;
  for (const w of layout.walls) {
    const v = w.height ?? WALL_DEFAULTS.height;
    if (Number.isFinite(v) && v > h) h = v;
  }
  return h || WALL_DEFAULTS.height;
}

// ---------- a room's walls (docs/TOUR.md "01 … R, one room") ----------

/** How far a wall may lie from the room's edge and still be its wall: half its thickness plus this (m). */
export const WALL_REACH = 0.05;
/** How much of a wall must run along the room's edge for it to be the room's wall (m). */
export const WALL_MIN_RUN = 0.3;

/** A wall of a room: which one, where along it the room is, and which way is out. */
export interface RoomWall {
  /** Index into `layout.walls`. */
  index: number;
  wall: Wall;
  /** The parts of the wall along the room's edge, as metres from `wall.a`, sorted and not overlapping. */
  spans: [number, number][];
  /** How much of the wall runs along the room (m): the spans added up. */
  run: number;
  /** Unit normal on the plan pointing away from the room. */
  outward: [number, number];
  /** No room on the other side: the wall faces outdoors. */
  outside: boolean;
  /** Windows on this wall whose middle is along the room. */
  windows: number;
}

type V2 = readonly [number, number];

/** Distance from `p` to the segment `a`–`b`. */
function distToSegment(p: V2, a: V2, b: V2): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dz));
}

/**
 * The part of the wall (metres from `a`, length `len`, unit direction `u`) that lies within `reach` of the
 * edge `e0`–`e1`, or null. The distance from a point running along a line to a segment is convex, so the
 * part is one interval: find the closest point, then each end by halving.
 */
function nearPart(a: V2, u: V2, len: number, e0: V2, e1: V2, reach: number): [number, number] | null {
  const at = (t: number): V2 => [a[0] + u[0] * t, a[1] + u[1] * t];
  const d = (t: number) => distToSegment(at(t), e0, e1);
  let lo = 0, hi = len;
  for (let i = 0; i < 60; i++) {
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (d(m1) <= d(m2)) hi = m2; else lo = m1;
  }
  const best = (lo + hi) / 2;
  if (d(best) > reach) return null;
  const edge = (inside: number, outside: number) => {
    if (d(outside) <= reach) return outside;
    for (let i = 0; i < 40; i++) {
      const m = (inside + outside) / 2;
      if (d(m) <= reach) inside = m; else outside = m;
    }
    return inside;
  };
  return [edge(best, 0), edge(best, len)];
}

/** Merge intervals that touch or overlap. */
function mergeSpans(spans: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const s of [...spans].sort((p, q) => p[0] - q[0])) {
    const last = out[out.length - 1];
    if (last && s[0] <= last[1] + 1e-9) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  }
  return out;
}

/**
 * The walls that run along a room's outline (docs/TOUR.md "01 … R, one room"): a wall belongs to the room when
 * at least `WALL_MIN_RUN` (0.3 m) of it lies within half its thickness plus `WALL_REACH` (5 cm) of the room's
 * edge. A wall between two rooms belongs to both. In layout wall order; empty for an unknown room.
 */
export function roomWalls(layout: HomeLayout, roomId: string): RoomWall[] {
  const room = tourRooms(layout).find((r) => r.id === roomId);
  if (!room) return [];
  const poly = room.polygon;
  const others = tourRooms(layout).filter((r) => r.id !== roomId);
  const centre = poly.reduce<[number, number]>((c, p) => [c[0] + p[0] / poly.length, c[1] + p[1] / poly.length], [0, 0]);
  const out: RoomWall[] = [];
  layout.walls.forEach((wall, index) => {
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    if (!(len > 0)) return;
    const u: V2 = [(wall.b[0] - wall.a[0]) / len, (wall.b[1] - wall.a[1]) / len];
    const half = (wall.thickness ?? WALL_DEFAULTS.thickness) / 2;
    const parts: [number, number][] = [];
    for (let i = 0; i < poly.length; i++) {
      const part = nearPart(wall.a, u, len, poly[i]!, poly[(i + 1) % poly.length]!, half + WALL_REACH);
      if (part) parts.push(part);
    }
    const spans = mergeSpans(parts);
    const run = spans.reduce((s, [t0, t1]) => s + (t1 - t0), 0);
    if (run < WALL_MIN_RUN - 1e-9) return;

    // Which side is the room: a step off the middle of the longest span, past the wall's face.
    const [t0, t1] = spans.reduce((p, q) => (q[1] - q[0] > p[1] - p[0] ? q : p));
    const tm = (t0 + t1) / 2;
    const mid: Point = [wall.a[0] + u[0] * tm, wall.a[1] + u[1] * tm];
    let n: [number, number] = [-u[1], u[0]];
    const off = (k: number, by: number): Point => [mid[0] + n[0] * k * by, mid[1] + n[1] * k * by];
    const step = half + 0.1;
    const inPlus = pointInPolygon(off(1, step), poly), inMinus = pointInPolygon(off(-1, step), poly);
    const towardsCentre = (centre[0] - mid[0]) * n[0] + (centre[1] - mid[1]) * n[1] > 0;
    const roomOnPlus = inPlus !== inMinus ? inPlus : towardsCentre; // probes unclear (an odd shape): the centre decides
    if (roomOnPlus) n = [-n[0], -n[1]];
    const across = off(1, half + 0.15);
    const outside = !others.some((r) => pointInPolygon(across, r.polygon));

    const windows = (wall.openings ?? []).filter((o) => o.kind === 'window' && spans.some(([s0, s1]) => o.at >= s0 && o.at <= s1)).length;
    out.push({ index, wall, spans, run, outward: [n[0] + 0, n[1] + 0], outside, windows }); // + 0: no -0
  });
  return out;
}

/** Which way a room looks out: a compass bearing (0 = north, clockwise) and its name ("South", "North-west"). */
export interface Facing { bearingDeg: number; name: string; wallIndex: number; window: boolean }

/** The plan direction `(x, z)` as a compass bearing, given the site's north (CONTRACT v1.4, lib/sun.ts). */
export function planBearing(dir: readonly [number, number], northDeg: number): number {
  const planAngle = (Math.atan2(dir[0], -dir[1]) * 180) / Math.PI; // clockwise from plan up (-z)
  const b = (((planAngle - (Number.isFinite(northDeg) ? northDeg : 0)) % 360) + 360) % 360;
  return (Math.round(b * 1e6) / 1e6) % 360; // a hair under 360 reads 0
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Which way the room faces (docs/TOUR.md "The numbers"): the outward side of its longest outside wall with a
 * window, or of its longest outside wall when none has one. Null with no site, or with no outside wall.
 */
export function roomFacing(walls: readonly RoomWall[], site: Site | null | undefined): Facing | null {
  if (!site) return null;
  const outside = walls.filter((w) => w.outside);
  const pick = (list: RoomWall[]) => list.reduce<RoomWall | null>((best, w) => (!best || w.run > best.run + 1e-9 ? w : best), null);
  const wall = pick(outside.filter((w) => w.windows > 0)) ?? pick(outside);
  if (!wall) return null;
  const bearingDeg = planBearing(wall.outward, site.northDeg);
  return { bearingDeg, name: capitalise(compassName(bearingDeg)), wallIndex: wall.index, window: wall.windows > 0 };
}

// ---------- a room's light (docs/TOUR.md "The numbers") ----------

/** What a lamp shows: the change on its way if there is one, else what the bulb reports (as `viewLight` does). */
export interface LampShown { on: boolean; brightness: number; mirek: number | null; xy: { x: number; y: number } | null }

/** Changes on their way, by light id (the store's `pending`). */
export type PendingTargets = Readonly<Record<string, { target: LightTarget } | undefined>>;

/** The same rule as `viewLight` in ui/context.tsx, without the store. */
export function lampShown(light: Light, target?: LightTarget): LampShown {
  const p = target;
  return {
    on: p ? p.on : light.on,
    brightness: p?.brightness ?? light.brightness,
    mirek: p ? (p.xy ? null : p.mirek ?? light.mirek) : light.mirek,
    xy: p ? (p.mirek !== undefined ? null : p.xy ?? light.xy) : light.xy,
  };
}

function shownRgb(light: Light, s: LampShown): RGB {
  return s.xy ? xyToRgb(s.xy) : s.mirek ? mirekToRgb(s.mirek) : lightRgb(light);
}

/** One lamp, as the Light card's bars draw it. */
export interface LampBar {
  id: string;
  name: string;
  /** On and reachable. */
  on: boolean;
  /** 0..100; 0 when off. */
  brightness: number;
  /** The lamp's own colour, `#rrggbb`. */
  color: string;
}

/** The warmth of the lamps that are on: a colour temperature, every lamp in colour mode, or nothing to say. */
export type Warmth = { kind: 'kelvin'; kelvin: number } | { kind: 'colour' } | null;

/** The light in a room or the whole home, right now. */
export interface LightStats {
  /** Lamps that are on and reachable. */
  on: number;
  total: number;
  /** Mean brightness of the lamps that are on, whole percent; null when none is. */
  brightness: number | null;
  warmth: Warmth;
  /** Mean shown colour of the lamps that are on, `#rrggbb`; null when none is. */
  color: string | null;
  /** That colour in a word or two ("Warm white", "Blue"); null when none is on. */
  colorName: string | null;
  bars: LampBar[];
}

/** The Hue lights a layout room shows: its lamps' lights, then lights of its Hue room that have no lamp anywhere. */
export function roomLights(layout: HomeLayout, home: HomeState | null | undefined, roomId: string): Light[] {
  if (!home) return [];
  const byId = new Map(home.lights.map((l) => [l.id, l]));
  const out: Light[] = [];
  const seen = new Set<string>();
  const add = (l: Light | undefined) => { if (l && !seen.has(l.id)) { seen.add(l.id); out.push(l); } };
  for (const f of layout.fixtures) if (f.roomId === roomId && f.hueLightId) add(byId.get(f.hueLightId));
  const placed = new Set(layout.fixtures.map((f) => f.hueLightId).filter((id): id is string => !!id));
  for (const [hueId, lr] of matchRooms(layout, home)) {
    if (lr.id !== roomId) continue;
    const hue = home.rooms.find((r) => r.id === hueId);
    for (const id of hue?.lightIds ?? []) if (!placed.has(id)) add(byId.get(id));
  }
  return out;
}

/** A colour temperature in a word: below 3300 K warm, from 4800 K cool. */
function whiteName(kelvin: number): string {
  return kelvin < 3300 ? 'Warm white' : kelvin < 4800 ? 'White' : 'Cool white';
}

/** A coloured light in a word a child knows. Pale colours are "White". */
function hueName([r, g, b]: RGB): string {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const sat = max > 0 ? (max - min) / max : 0;
  if (sat < 0.2) return 'White';
  const d = max - min;
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = ((h * 60) + 360) % 360;
  if (h < 15 || h >= 345) return 'Red';
  if (h < 40) return 'Orange';
  if (h < 70) return 'Yellow';
  if (h < 165) return 'Green';
  if (h < 255) return 'Blue';
  if (h < 290) return 'Purple';
  return 'Pink';
}

/** Lamps on, mean brightness, mean warmth and mean colour of some lights (docs/TOUR.md "The numbers"). */
export function lightStats(lights: readonly Light[], pending: PendingTargets = {}): LightStats {
  const bars: LampBar[] = [];
  const rgbs: RGB[] = [];
  const kelvins: number[] = [];
  const named: number[] = []; // the kelvins for the colour's name: plain white bulbs count as 2700 K there
  let colourOn = 0, brightSum = 0;
  for (const l of lights) {
    const s = lampShown(l, pending[l.id]?.target);
    const on = s.on && l.reachable;
    const rgb = shownRgb(l, s);
    const brightness = on ? Math.max(0, Math.min(100, s.brightness)) : 0;
    bars.push({ id: l.id, name: l.name, on, brightness, color: rgbToHex(rgb) });
    if (!on) continue;
    brightSum += brightness;
    rgbs.push(rgb);
    if (s.xy) colourOn++;
    else if (s.mirek) { kelvins.push(mirekToShownKelvin(s.mirek)); named.push(kelvins[kelvins.length - 1]!); }
    else named.push(2700);
  }
  const on = rgbs.length;
  const meanRgb: RGB | null = on ? [0, 1, 2].map((c) => rgbs.reduce((sum, v) => sum + v[c]!, 0) / on) as RGB : null;
  const meanK = kelvins.length ? mirekToShownKelvin(1_000_000 / (kelvins.reduce((a, b) => a + b, 0) / kelvins.length)) : null;
  const warmth: Warmth = meanK !== null ? { kind: 'kelvin', kelvin: meanK } : colourOn ? { kind: 'colour' } : null;
  const whiteK = named.length ? named.reduce((a, b) => a + b, 0) / named.length : 4000;
  const tint = meanRgb && colourOn ? hueName(meanRgb) : 'White';
  const colorName = !meanRgb ? null : tint === 'White' ? whiteName(whiteK) : tint;
  return {
    on,
    total: lights.length,
    brightness: on ? Math.round(brightSum / on) : null,
    warmth,
    color: meanRgb ? rgbToHex(meanRgb) : null,
    colorName,
    bars,
  };
}

// ---------- the sun (docs/TOUR.md "The numbers", lib/sun.ts) ----------

/** A site the sun can be worked out for: real coordinates. */
export function usableSite(site: Site | null | undefined): site is Site {
  return !!site && validLatitude(site.lat) && validLongitude(site.lon);
}

/** The sun at the site now, and the sunrise or sunset that comes next. */
export interface SunNow {
  /** Apparent altitude (degrees, refraction included). */
  altitudeDeg: number;
  azimuthDeg: number;
  /** Between today's sunrise and sunset, as the Live readout says it (state/live.ts); by altitude on a polar day or night. */
  up: boolean;
  /** Today's sunrise and sunset (the solar day `now` is in); null on a polar day or night. */
  sunrise: Date | null;
  sunset: Date | null;
  /** What happens next: the sun sets (it is up) or rises (it is down). Null when it does not within two days. */
  next: { kind: 'sunrise' | 'sunset'; at: Date } | null;
}

export function sunNow(site: Site, now: Date): SunNow {
  const { altitudeDeg, azimuthDeg } = sunPosition(now, site.lat, site.lon);
  const today = sunTimes(now, site.lat, site.lon);
  const ms = now.getTime();
  const up = today.sunrise && today.sunset ? ms >= today.sunrise.getTime() && ms < today.sunset.getTime() : altitudeDeg > 0;
  const kind = up ? 'sunset' : 'sunrise';
  let next: SunNow['next'] = null;
  for (let day = 0; day < 3 && !next; day++) {
    const t = day === 0 ? today : sunTimes(new Date(ms + day * 86_400_000), site.lat, site.lon);
    const at = t[kind];
    if (at && at.getTime() > ms) next = { kind, at };
  }
  return { altitudeDeg, azimuthDeg, up, sunrise: today.sunrise, sunset: today.sunset, next };
}

/** Today's sun height, local midnight to midnight: the Daylight card's chart. */
export interface SunCurve {
  /** `t` 0..1 through the day, `alt` degrees. */
  points: { t: number; alt: number }[];
  /** Where now is, 0..1. */
  nowT: number;
  nowAlt: number;
  maxAlt: number;
  minAlt: number;
  /** The day's local midnights, ms (a `t` is the time start + t · (end − start)). */
  start: number;
  end: number;
}

/** Samples in the sun curve: every 15 minutes, both midnights included. */
export const SUN_CURVE_SAMPLES = 97;

/** The sun's height through the day `now` is in, in the device's clock (a 23 or 25 hour day keeps its length). */
export function sunCurve(site: Site, now: Date, samples = SUN_CURVE_SAMPLES): SunCurve {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const n = Math.max(2, Math.round(samples));
  const points = Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return { t, alt: sunPosition(new Date(start + t * (end - start)), site.lat, site.lon).altitudeDeg };
  });
  const alts = points.map((p) => p.alt);
  return {
    points,
    nowT: Math.min(1, Math.max(0, (now.getTime() - start) / (end - start))),
    nowAlt: sunPosition(now, site.lat, site.lon).altitudeDeg,
    maxAlt: Math.max(...alts),
    minAlt: Math.min(...alts),
    start,
    end,
  };
}

/** How often sunWindowHours looks at the sun, minutes. */
export const SUN_STEP_MIN = 10;

/** The sun every SUN_STEP_MIN minutes through the day `now` is in, in the device's clock. */
export function sunSamples(site: Site, now: Date): { altitudeDeg: number; azimuthDeg: number }[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const out: { altitudeDeg: number; azimuthDeg: number }[] = [];
  for (let t = start; t < end; t += SUN_STEP_MIN * 60_000) out.push(sunPosition(new Date(t), site.lat, site.lon));
  return out;
}

/**
 * How many hours today the sun is up on the outside of at least one of the room's window walls: above the horizon and
 * less than 90° round from the wall's outward bearing. Real geometry, no weather and no neighbours: the most sun the
 * windows can get today. Null with no outside wall that has a window.
 */
export function sunWindowHours(walls: readonly RoomWall[], site: Site, samples: readonly { altitudeDeg: number; azimuthDeg: number }[]): number | null {
  const bearings = walls.filter((w) => w.outside && w.windows > 0).map((w) => (planBearing(w.outward, site.northDeg) * Math.PI) / 180);
  if (!bearings.length) return null;
  let n = 0;
  for (const s of samples) {
    if (s.altitudeDeg <= 0) continue;
    const az = (s.azimuthDeg * Math.PI) / 180;
    if (bearings.some((b) => Math.cos(az - b) > 1e-9)) n++;
  }
  return Math.round(((n * SUN_STEP_MIN) / 60) * 10) / 10;
}

/** A stretch of the day, 0..1 from midnight to midnight. */
export type DayRun = [number, number];

/** Runs of samples (every SUN_STEP_MIN minutes from midnight) where `hit` holds, as parts of the day. */
function runsOf(n: number, hit: (i: number) => boolean): DayRun[] {
  const out: DayRun[] = [];
  let from = -1;
  for (let i = 0; i <= n; i++) {
    const on = i < n && hit(i);
    if (on && from < 0) from = i;
    if (!on && from >= 0) { out.push([from / n, i / n]); from = -1; }
  }
  return out;
}

/**
 * Today, as the Daylight card draws it (docs/TOUR.md "Which card a room gets"): when the sun is up, and when it is on
 * the room's windows (the same test as sunWindowHours), as runs through the day.
 */
export interface SunDay { up: DayRun[]; windows: DayRun[] }

export function sunDay(walls: readonly RoomWall[], site: Site, samples: readonly { altitudeDeg: number; azimuthDeg: number }[]): SunDay {
  const bearings = walls.filter((w) => w.outside && w.windows > 0).map((w) => (planBearing(w.outward, site.northDeg) * Math.PI) / 180);
  const n = samples.length;
  const up = (i: number) => samples[i]!.altitudeDeg > 0;
  const lit = (i: number) => up(i) && bearings.some((b) => Math.cos((samples[i]!.azimuthDeg * Math.PI) / 180 - b) > 1e-9);
  return { up: runsOf(n, up), windows: runsOf(n, lit) };
}

/** A door or window on the room's outline, as the Windows card draws it: metres from the room box's corner. */
export interface RoomOpening { kind: 'door' | 'window'; a: [number, number]; b: [number, number] }

/** The doors and windows in a room's own walls (their middle along the room), from its box's corner (`box`). */
export function roomOpenings(walls: readonly RoomWall[], box: Pick<PlanBox, 'minX' | 'minZ'>): RoomOpening[] {
  const out: RoomOpening[] = [];
  for (const w of walls) {
    const { a, b } = w.wall;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len > 0)) continue;
    const u = [(b[0] - a[0]) / len, (b[1] - a[1]) / len] as const;
    for (const o of w.wall.openings ?? []) {
      if (!w.spans.some(([s0, s1]) => o.at >= s0 && o.at <= s1)) continue;
      const half = Math.max(0, o.width) / 2;
      const at = (t: number): [number, number] => [a[0] + u[0] * t - box.minX, a[1] + u[1] * t - box.minZ];
      out.push({ kind: o.kind, a: at(Math.max(0, o.at - half)), b: at(Math.min(len, o.at + half)) });
    }
  }
  return out;
}

/** The length all the way round a polygon, metres. */
export function perimeter(poly: readonly (readonly [number, number])[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i]!, q = poly[(i + 1) % poly.length]!; s += Math.hypot(q[0] - p[0], q[1] - p[1]); }
  return s;
}

// ---------- everything about one room ----------

/** Every real number about one room in the tour. */
export interface RoomFacts {
  room: LayoutRoom;
  /** 1-based, in tour order. */
  index: number;
  accent: string;
  area: number;
  box: PlanBox;
  walls: RoomWall[];
  windows: number;
  /** Doors in its walls (their middle along the room). */
  doors: number;
  /** Its doors and windows, drawn on the Windows card's outline. */
  openings: RoomOpening[];
  /** Null with no site or no outside wall: the row is left out. */
  facing: Facing | null;
  /** Lamps in the room: its lamps on the plan, plus lights of its Hue room that have none. */
  lamps: number;
  /** Where its lamps on the plan stand, metres from its box's corner (the Lamps card marks them on the outline). */
  spots: [number, number][];
  light: LightStats;
  /** Shared by every room: null with no usable site. */
  sun: SunNow | null;
  curve: SunCurve | null;
  /** Hours today the sun is up on the side of a window of this room (sunWindowHours); null with no site or window. */
  sunHours: number | null;
  /** When the sun is up today and when it is on this room's windows; null with no site. */
  day: SunDay | null;
}

/** Everything the tour shows, worked out once per layout, lamp state and minute. */
export interface TourFacts {
  steps: TourStep[];
  /** N: rooms + 1. */
  total: number;
  rooms: RoomFacts[];
  /** Sum of the rooms' areas (m²). */
  area: number;
  ceiling: number;
  home: PlanBox;
  light: LightStats;
  /** Lamps on per room, for the whole-home ring; `accent` null for lights in no room on the plan. */
  ring: { roomId: string | null; accent: string | null; on: number; total: number }[];
  sun: SunNow | null;
  site: Site | null;
}

export interface TourInput {
  now: Date;
  pending?: PendingTargets;
}

/** Every number of the tour (docs/TOUR.md "The numbers (only real ones)"). */
export function tourFacts(layout: HomeLayout, home: HomeState | null | undefined, { now, pending = {} }: TourInput): TourFacts {
  const steps = tourSteps(layout);
  const site = usableSite(layout.site) ? layout.site : null;
  const sun = site ? sunNow(site, now) : null;
  const curve = site ? sunCurve(site, now) : null;
  const samples = site ? sunSamples(site, now) : [];
  const inRooms = new Set<string>();
  const rooms = tourRooms(layout).map((room, i): RoomFacts => {
    const walls = roomWalls(layout, room.id);
    const lights = roomLights(layout, home, room.id);
    for (const l of lights) inRooms.add(l.id);
    const placed = layout.fixtures.filter((f) => f.roomId === room.id).length;
    const unplaced = lights.filter((l) => !layout.fixtures.some((f) => f.roomId === room.id && f.hueLightId === l.id)).length;
    const box = planBox(room.polygon);
    const openings = roomOpenings(walls, box);
    return {
      room, index: i + 1, accent: roomAccent(i),
      area: floorArea(room.polygon), box,
      walls, windows: walls.reduce((s, w) => s + w.windows, 0), doors: openings.filter((o) => o.kind === 'door').length, openings,
      facing: roomFacing(walls, site),
      lamps: placed + unplaced, light: lightStats(lights, pending), sun, curve,
      spots: layout.fixtures.filter((f) => f.roomId === room.id && Array.isArray(f.position))
        .map((f): [number, number] => [f.position[0] - box.minX, f.position[2] - box.minZ])
        .filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z)),
      sunHours: site ? sunWindowHours(walls, site, samples) : null,
      day: site ? sunDay(walls, site, samples) : null,
    };
  });
  const all = home?.lights ?? [];
  const rest = all.filter((l) => !inRooms.has(l.id));
  const ring = rooms.filter((r) => r.light.total > 0)
    .map((r) => ({ roomId: r.room.id as string | null, accent: r.accent as string | null, on: r.light.on, total: r.light.total }));
  if (rest.length) { const s = lightStats(rest, pending); ring.push({ roomId: null, accent: null, on: s.on, total: s.total }); }
  return {
    steps, total: stepCount(steps), rooms,
    area: rooms.reduce((s, r) => s + r.area, 0), ceiling: ceilingHeight(layout), home: homeBox(layout),
    light: lightStats(all, pending), ring, sun, site,
  };
}

// ---------- words and numbers on screen ----------

/** "12.0 m²". */
export const fmtArea = (m2: number) => `${m2.toFixed(1)} m²`;
/** "10.40 m". */
export const fmtMetres = (m: number) => `${m.toFixed(2)} m`;
/** "5.20 × 4.10 m". */
export const fmtBox = (b: Pick<PlanBox, 'width' | 'depth'>) => `${b.width.toFixed(2)} × ${b.depth.toFixed(2)} m`;
/** "2 of 4". */
export const fmtOnOf = (on: number, total: number) => `${on} of ${total}`;

/** The warmth as a stat value: "2700 K", "Colour", or "Off" with no lamp on. */
export function fmtWarmth(w: Warmth): string {
  return !w ? 'Off' : w.kind === 'colour' ? 'Colour' : `${w.kelvin} K`;
}

/** A row in the left HUD or a card's stat row: label above, value below; `swatch` a colour shown before it. */
export interface TourStat { label: string; value: string; swatch?: string; note?: string }

/** The big number: what it counts up to, with how many decimals, its small unit, and the final text. */
export interface BigNumber {
  /** Null: a word, not a number ("Off", "Down"); nothing counts. */
  value: number | null;
  decimals: number;
  /** Small after the number ("%", "K", "m²", "° up"); may be empty. */
  unit: string;
  /** What it reads once counted: "64", "Off". */
  text: string;
  /** Where the count starts: 0 unless the scale starts elsewhere (2000 for a colour temperature, as its gauge). */
  from?: number;
}

const big = (value: number, decimals: number, unit: string): BigNumber => ({ value, decimals, unit, text: value.toFixed(decimals) });
const word = (text: string): BigNumber => ({ value: null, decimals: 0, unit: '', text });

/** The left HUD rows of a room (docs/TOUR.md "01 … R"): Floor area, Width × depth, and Facing when known. */
export function roomRows(r: RoomFacts): TourStat[] {
  const rows: TourStat[] = [
    { label: 'Floor area', value: fmtArea(r.area) },
    { label: 'Width × depth', value: fmtBox(r.box) },
  ];
  if (r.facing) rows.push({ label: 'Facing', value: r.facing.name });
  return rows;
}

/** The plan's left HUD rows (docs/TOUR.md "00 Floor plan"). */
export function planRows(f: TourFacts): TourStat[] {
  return [
    { label: 'Floor area', value: fmtArea(f.area) },
    { label: 'Rooms', value: String(f.rooms.length) },
    { label: 'Ceiling', value: fmtMetres(f.ceiling) },
  ];
}

/** One row of the plan's Rooms legend: dot, index, name, area; a button to that room's step. */
export interface LegendRow { roomId: string; step: number; label: string; accent: string; name: string; area: string }

export function planLegend(f: TourFacts): LegendRow[] {
  return f.rooms.map((r) => ({ roomId: r.room.id, step: r.index, label: stepLabel(r.index), accent: r.accent, name: r.room.name, area: fmtArea(r.area) }));
}

// ---------- the room card (docs/TOUR.md "Which card a room gets") ----------

export type CardKind = 'light' | 'warmth' | 'daylight' | 'lamps' | 'openings' | 'size';

/** The order the three data cards turn through. */
export const CARD_TURN: readonly CardKind[] = ['light', 'warmth', 'daylight'];
/**
 * The cards a room falls back to without data for those, taking turns (docs/TOUR.md "Which card a room gets"): its
 * lamps when they are all off, its windows and doors; Size (the walls all the way round) last of all.
 */
export const CARD_FALLBACK: readonly CardKind[] = ['lamps', 'openings'];

export type CardChart =
  | { kind: 'bars'; bars: LampBar[] }
  /** `t` is where the value sits on 2000..6500 K, 0..1. */
  | { kind: 'gauge'; min: number; max: number; value: number; t: number }
  /** Today as a band, midnight to midnight: the sun up, the sun on the windows, and now (0..1). */
  | {
    kind: 'sun'; day: SunDay; nowT: number; sunrise: number | null; sunset: number | null;
    /** Sunrise and sunset in the device's clock ("8:52"), marked on the band; null when the sun does not rise or set. */
    sunriseText: string | null; sunsetText: string | null;
  }
  /** The outline in metres from the box's corner, with its box, and its doors and windows marked. */
  | { kind: 'outline'; points: [number, number][]; width: number; depth: number; openings: RoomOpening[]; lamps?: [number, number][] };

export interface TourCard {
  kind: CardKind;
  title: string;
  /** The caps tag top right: "Room 01". */
  tag: string;
  /** The HUD's caps line under the room name, two words at most. */
  topic: string;
  big: BigNumber;
  caption: string;
  chart: CardChart;
  stats: TourStat[];
}

/** Whether a room has what a card kind needs. */
export function hasCardData(r: RoomFacts, kind: CardKind): boolean {
  switch (kind) {
    // A room with every lamp off has nothing to chart: it gets the next card with data.
    case 'light': return r.light.on > 0;
    case 'warmth': return r.light.warmth?.kind === 'kelvin';
    // No sun on its windows today (0.0 h) is no number to lead with: the room gets the next card with data.
    case 'daylight': return !!r.sun && !!r.curve && !!r.day && r.windows > 0 && r.sunHours !== null && r.sunHours >= 0.05;
    // Its lamps, every one off (with one on, the Light card shows them).
    case 'lamps': return r.light.total > 0 && r.light.on === 0;
    case 'openings': return r.openings.length > 0;
    case 'size': return true;
  }
}

/**
 * The kinds room `i` (1-based) may get, best first: the turn starting at (i − 1) mod 3 with data, then the fallbacks
 * with data, taking turns by `i` (odd: lamps first, even: windows and doors), then Size.
 */
function cardKinds(r: RoomFacts, i: number): CardKind[] {
  const start = ((Math.trunc(i) - 1) % 3 + 3) % 3;
  const out: CardKind[] = [];
  for (let k = 0; k < 3; k++) {
    const kind = CARD_TURN[(start + k) % 3]!;
    if (hasCardData(r, kind)) out.push(kind);
  }
  const odd = Math.abs(Math.trunc(i)) % 2 === 1;
  for (const kind of odd ? CARD_FALLBACK : [...CARD_FALLBACK].reverse()) if (hasCardData(r, kind)) out.push(kind);
  out.push('size');
  return out;
}

/**
 * The kind of card room `i` (1-based) gets: the turn starting at (i − 1) mod 3, the first with data, else Size.
 * `prev`: the card of the step before; its kind is skipped, whatever its number, so no two steps in a row show the same
 * kind of card (unless the room has no other).
 */
export function cardKindFor(r: RoomFacts, i: number = r.index, prev?: Pick<TourCard, 'kind' | 'big'> | null): CardKind {
  const kinds = cardKinds(r, i);
  if (!prev) return kinds[0]!;
  return kinds.find((k) => k !== prev.kind) ?? kinds[0]!;
}

/** "3.5 h" of sun on the windows, "55 %", "2500 K", "12.0 m²": the big number of each kind. */
function bigFor(r: RoomFacts, kind: CardKind): BigNumber {
  const l = r.light;
  switch (kind) {
    // Only with a lamp on (hasCardData): the brightness is the mean of the lamps that are on.
    case 'light': return big(l.brightness ?? 0, 0, '%');
    case 'warmth': return l.warmth?.kind === 'kelvin' ? { ...big(l.warmth.kelvin, 0, 'K'), from: 2000 } : word('Off');
    case 'daylight': return big(r.sunHours ?? 0, 1, 'h');
    // Never a number the HUD already shows (its floor area, its width and depth).
    // Every lamp is off here (hasCardData): it leads with how many there are, never with a 0.
    case 'lamps': return big(l.total, 0, l.total === 1 ? 'lamp' : 'lamps');
    case 'openings': return r.windows > 0 ? big(r.windows, 0, r.windows === 1 ? 'window' : 'windows') : big(r.doors, 0, r.doors === 1 ? 'door' : 'doors');
    case 'size': return big(Math.round(perimeter(r.room.polygon) * 10) / 10, 1, 'm');
  }
}

/** The cards of every room in tour order, each one knowing the card before it (cardKindFor `prev`). */
export function roomCards(rooms: readonly RoomFacts[], fmt: TourFormat = {}): TourCard[] {
  const out: TourCard[] = [];
  for (const r of rooms) out.push(cardFor(r, r.index, fmt, out.at(-1) ?? null));
  return out;
}

/** How a time is written: the device's clock by default (state/live.ts `clock`). */
export interface TourFormat { clock?: (d: Date) => string }

function colourStat(l: LightStats): TourStat {
  return l.color ? { label: 'Colour', value: l.colorName ?? 'On', swatch: l.color } : { label: 'Colour', value: 'Off' };
}

function warmthStat(l: LightStats): TourStat {
  return { label: 'Warmth', value: fmtWarmth(l.warmth), ...(l.warmth?.kind === 'colour' && l.color ? { swatch: l.color } : {}) };
}

/** Sunset while the sun is up, sunrise while it is down; "Up all day" or "Down all day" near the poles. */
function sunEventStat(sun: SunNow, time: (d: Date) => string): TourStat {
  if (!sun.next) return { label: 'Sun', value: sun.up ? 'Up all day' : 'Down all day' };
  return { label: sun.next.kind === 'sunset' ? 'Sunset' : 'Sunrise', value: time(sun.next.at) };
}

/** The card of room `r`, the `i`-th room of the tour (1-based, its own index by default); `prev` as cardKindFor. */
export function cardFor(r: RoomFacts, i: number = r.index, fmt: TourFormat = {}, prev: Pick<TourCard, 'kind' | 'big'> | null = null): TourCard {
  const time = fmt.clock ?? ((d: Date) => clock(d));
  const kind = cardKindFor(r, i, prev);
  const tag = `Room ${stepLabel(r.index)}`;
  const l = r.light;
  const bigNow = bigFor(r, kind);
  switch (kind) {
    case 'light':
      return {
        kind, title: 'Light', tag, topic: 'Light · Lamps',
        big: bigNow,
        caption: 'How bright the lamps are now',
        chart: { kind: 'bars', bars: l.bars },
        stats: [{ label: 'Lamps on', value: fmtOnOf(l.on, l.total) }, warmthStat(l), colourStat(l)],
      };
    case 'warmth': {
      const kelvin = (l.warmth as { kind: 'kelvin'; kelvin: number }).kelvin;
      return {
        kind, title: 'Warmth', tag, topic: 'Light · Warmth',
        big: bigNow,
        caption: 'Lower is warmer, like a candle',
        chart: { kind: 'gauge', min: 2000, max: 6500, value: kelvin, t: Math.min(1, Math.max(0, (kelvin - 2000) / 4500)) },
        stats: [
          { label: 'Lamps on', value: fmtOnOf(l.on, l.total) },
          { label: 'Brightness', value: l.brightness === null ? 'Off' : `${l.brightness} %` },
          colourStat(l),
        ],
      };
    }
    case 'daylight': {
      const sun = r.sun!;
      return {
        kind, title: 'Daylight', tag, topic: 'Daylight · Windows',
        // The room's own number, by day and by night: how long the sun is on its windows' side today.
        big: bigNow,
        caption: 'Sun on its windows today',
        chart: (() => {
          // The band's sunrise and sunset are today's real ones (the Sunset stat's time too), marked where they fall.
          const c = r.curve!;
          const tOf = (d: Date | null) => (d && c.end > c.start ? Math.min(1, Math.max(0, (d.getTime() - c.start) / (c.end - c.start))) : null);
          return {
            kind: 'sun' as const, day: r.day!, nowT: c.nowT, sunrise: tOf(sun.sunrise), sunset: tOf(sun.sunset),
            sunriseText: sun.sunrise ? time(sun.sunrise) : null, sunsetText: sun.sunset ? time(sun.sunset) : null,
          };
        })(),
        stats: [
          { label: 'Windows', value: String(r.windows) },
          { label: 'Sun now', value: sun.up ? `${Math.max(0, Math.round(sun.altitudeDeg))}° up` : 'Down' },
          sunEventStat(sun, time),
        ],
      };
    }
    case 'lamps':
      return {
        kind, title: 'Lamps', tag, topic: 'Lamps · Off',
        big: bigNow,
        caption: l.total === 1 ? 'Its lamp is off now' : 'All its lamps are off now',
        // Where its lamps stand in it, on its outline; the lamps' bars when none of them is on the plan.
        chart: r.spots.length ? { ...outlineChart(r), lamps: r.spots } : { kind: 'bars', bars: l.bars },
        stats: [
          { label: 'On now', value: 'None' },
          { label: 'Windows', value: String(r.windows) },
          { label: 'Doors', value: String(r.doors) },
        ],
      };
    case 'openings':
      // Windows lead when it has any; a room with doors alone is a Doors card, so the title, the big number and
      // the stats all say the same thing (no "Windows … 4 doors … Windows 0").
      if (r.windows === 0) {
        return {
          kind, title: 'Doors', tag, topic: 'Doors · Walls',
          big: bigNow,
          caption: 'Its doors',
          chart: outlineChart(r),
          stats: [
            { label: 'Walls', value: String(r.walls.length) },
            { label: 'Outside walls', value: String(r.walls.filter((w) => w.outside).length) },
            { label: 'Lamps', value: String(r.lamps) },
          ],
        };
      }
      return {
        kind, title: 'Windows', tag, topic: 'Windows · Doors',
        big: bigNow,
        caption: 'Its doors and windows',
        chart: outlineChart(r),
        stats: [
          { label: 'Doors', value: String(r.doors) },
          { label: 'Outside walls', value: String(r.walls.filter((w) => w.outside).length) },
          { label: 'Lamps', value: String(r.lamps) },
        ],
      };
    case 'size':
      return {
        kind, title: 'Walls', tag, topic: 'Walls · Corners',
        big: bigNow,
        caption: 'All the way round its walls',
        chart: outlineChart(r),
        stats: [
          { label: 'Corners', value: String(r.room.polygon.length) },
          { label: 'Walls', value: String(r.walls.length) },
          { label: 'Lamps', value: String(r.lamps) },
        ],
      };
  }
}

function outlineChart(r: RoomFacts): Extract<CardChart, { kind: 'outline' }> {
  return {
    kind: 'outline', points: r.room.polygon.map(([x, z]) => [x - r.box.minX, z - r.box.minZ]), width: r.box.width, depth: r.box.depth,
    openings: r.openings,
  };
}

// ---------- the whole home (docs/TOUR.md "The whole-home card") ----------

export interface HomeCard {
  title: string;
  tag: string;
  /** The HUD's caps line. */
  topic: string;
  /** Lamps on; `of` is shown small after it ("/ 15"). */
  big: BigNumber;
  of: number;
  caption: string;
  ring: TourFacts['ring'];
  /** The ring's key, one row per part with lamps, in ring order: the room's dot, its name, "2 of 4 on". */
  key: RingKeyRow[];
  /** One plain line for a phone, where the key does not fit: the room with the most lamps on; null with none on. */
  most: string | null;
  /** Brightness, Warmth, and Daylight when the home has a site. */
  stats: TourStat[];
}

/** A row of the whole-home ring's key. `accent` null: lamps in no room on the plan ("Other lamps"). */
export interface RingKeyRow { roomId: string | null; accent: string | null; name: string; on: number; total: number; text: string }

/** The ring's key (docs/TOUR.md "The whole-home card"): every part of the ring, named, with its lamps on. */
export function ringKey(f: TourFacts): RingKeyRow[] {
  const names = new Map(f.rooms.map((r) => [r.room.id, r.room.name || 'Room'] as const));
  return f.ring.filter((p) => p.total > 0).map((p) => ({
    ...p, name: p.roomId ? names.get(p.roomId) ?? 'Room' : 'Other lamps', text: `${p.on} of ${p.total} on`,
  }));
}

/** "Most lamps on: Living room" (the first such room on a tie); null when no lamp is on. */
export function mostOn(key: readonly RingKeyRow[]): string | null {
  let best: RingKeyRow | null = null;
  for (const r of key) if (r.roomId && r.on > 0 && (!best || r.on > best.on)) best = r;
  return best ? `Most lamps on: ${best.name}` : null;
}

export function homeCard(f: TourFacts, fmt: TourFormat = {}): HomeCard {
  const time = fmt.clock ?? ((d: Date) => clock(d));
  const l = f.light;
  const stats: TourStat[] = [
    { label: 'Brightness', value: l.brightness === null ? 'Off' : `${l.brightness} %` },
    warmthStat(l),
  ];
  if (f.sun) {
    const next = f.sun.next;
    stats.push({
      label: 'Daylight', value: f.sun.up ? 'Sun up' : 'Sun down',
      note: next ? `${next.kind === 'sunset' ? 'Sets' : 'Rises'} ${time(next.at)}` : f.sun.up ? 'Up all day' : 'Down all day',
    });
  }
  return {
    title: 'Your whole home', tag: 'Home', topic: 'Plan · Rooms · Light',
    big: big(l.on, 0, ''), of: l.total,
    caption: 'Lamps on right now',
    ring: f.ring, ...(() => { const key = ringKey(f); return { key, most: mostOn(key) }; })(), stats,
  };
}

/** The whole-home HUD rows: Floor area and Rooms again. */
export function homeRows(f: TourFacts): TourStat[] {
  return planRows(f).slice(0, 2);
}

// ---------- what a screen reader hears (docs/TOUR.md "Controls") ----------

/** "7.0 square metres": the area as it is read out. */
const spokenArea = (m2: number) => `${m2.toFixed(1)} square metres`;

/** One line per step for the live region: "Step 3 of 8, Kitchen, 7.0 square metres, lamps on 1 of 2". */
export function spokenStep(f: TourFacts, n: number): string {
  const step = f.steps[n];
  if (!step) return '';
  if (step.kind === 'plan') return `Floor plan, ${f.rooms.length} ${f.rooms.length === 1 ? 'room' : 'rooms'}, ${spokenArea(f.area)}`;
  const head = `Step ${n} of ${f.total}`;
  if (step.kind === 'whole') return `${head}, your whole home, lamps on ${fmtOnOf(f.light.on, f.light.total)}`;
  const r = f.rooms[step.index - 1]!;
  const parts = [head, r.room.name, spokenArea(r.area)];
  if (r.light.total) parts.push(`lamps on ${fmtOnOf(r.light.on, r.light.total)}`);
  if (r.facing) parts.push(`facing ${r.facing.name.toLowerCase()}`);
  return parts.join(', ');
}
