/**
 * Smart snapping on the Plan, like draw.io (docs/LAYOUT-EDITOR.md "Smart snapping"). Pure: the
 * canvas builds the targets once when a drag starts, then asks for the snapped point each frame.
 *
 * What wins, inside a radius given in screen pixels (so it works at every zoom): a corner, then an
 * end, then an edge (the nearest point on a wall face), then an alignment guide (the same x or y as
 * another thing's corner, end or centre). Inside one kind the nearest wins. Nothing in reach: the
 * caller falls back to the grid. Every result is rounded with r6, so stored metres carry no float noise.
 */
import type { Fixture, Furniture, HomeLayout, Wall } from '../../../shared/contract';
import { furnitureSize, resolveFixture } from './catalog';
import { distance, distanceToWall, r6, WALL_DEFAULTS, wallLength, type Point } from './layout-edit';

/** How close (screen px) a mouse drag must come to a target to snap to it. */
export const SNAP_PX = 10;
/** The same for a finger, which covers more of the screen. */
export const SNAP_PX_TOUCH = 16;

export type SnapKind = 'corner' | 'end' | 'edge' | 'guide';
const RANK: Record<SnapKind, number> = { corner: 0, end: 1, edge: 2, guide: 3 };

export type SnapPointTarget = { p: Point; kind: 'corner' | 'end' };
export type SnapSegment = { a: Point; b: Point };
/** A value on one axis that other things share, and the point it comes from (to draw the guide). */
export type Align = { v: number; at: Point };
export type SnapTargets = { points: SnapPointTarget[]; segments: SnapSegment[]; xs: Align[]; ys: Align[] };

/**
 * A snap. `p` is the snapped point. For a guide only the axes in `axes` are snapped; the caller
 * puts the other on the grid. `target` is where to draw the marker, `segment` the wall face it
 * lies on, `guides` the thin lines to draw (from the thing it lines up with to `p`).
 */
export type SnapResult = {
  p: Point; kind: SnapKind; axes: { x: boolean; y: boolean };
  target: Point; segment?: SnapSegment; guides: [Point, Point][];
};

const EPS = 1e-6;
const rp = (p: Point): Point => [r6(p[0]), r6(p[1])];

/** Nearest point to `p` on the segment a-b. */
export function closestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return [a[0], a[1]];
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return [a[0] + t * dx, a[1] + t * dy];
}

/** Where the segment a-b crosses the line x = v (axis 0) or y = v (axis 1), if it does. */
function crossAt(a: Point, b: Point, axis: 0 | 1, v: number): Point | null {
  const d = b[axis] - a[axis];
  if (Math.abs(d) < EPS) return null;
  const t = (v - a[axis]) / d;
  if (t < -EPS || t > 1 + EPS) return null;
  return axis === 0 ? [v, a[1] + t * (b[1] - a[1])] : [a[0] + t * (b[0] - a[0]), v];
}

/** Best alignment on one axis within `radius`, or null. */
function bestAlign(v: number, aligns: Align[], radius: number): Align | null {
  let best: Align | null = null;
  let bestD = radius + EPS;
  for (const a of aligns) {
    const d = Math.abs(a.v - v);
    if (d < bestD) { best = a; bestD = d; }
  }
  return best;
}

/** Snaps one point to the targets within `radius` (metres). Null: nothing in reach (use the grid). */
export function snapToTargets(p: Point, t: SnapTargets, radius: number): SnapResult | null {
  if (!(radius > 0)) return null;
  // Points: a corner beats an end; the nearest wins inside a kind.
  let bestPt: SnapPointTarget | null = null;
  let bestD = Infinity;
  for (const q of t.points) {
    const d = distance(p, q.p);
    if (d > radius + EPS) continue;
    if (!bestPt || RANK[q.kind] < RANK[bestPt.kind] || (q.kind === bestPt.kind && d < bestD)) { bestPt = q; bestD = d; }
  }
  if (bestPt) return { p: rp(bestPt.p), kind: bestPt.kind, axes: { x: true, y: true }, target: rp(bestPt.p), guides: [] };

  // Edges: the nearest point on a wall face, then slid along it to a guide that crosses it nearby.
  let seg: SnapSegment | null = null;
  let onSeg: Point = p;
  bestD = radius + EPS;
  for (const s of t.segments) {
    const q = closestOnSegment(p, s.a, s.b);
    const d = distance(p, q);
    if (d < bestD) { seg = s; onSeg = q; bestD = d; }
  }
  if (seg) {
    let at = onSeg;
    let guide: [Point, Point] | null = null;
    let gd = radius + EPS;
    for (const [axis, aligns] of [[0, t.xs], [1, t.ys]] as const) {
      for (const al of aligns) {
        const c = crossAt(seg.a, seg.b, axis, al.v);
        if (!c) continue;
        const d = distance(p, c);
        if (d < gd) { gd = d; at = c; guide = [al.at, c]; }
      }
    }
    const out = rp(at);
    return { p: out, kind: 'edge', axes: { x: true, y: true }, target: out, segment: seg, guides: guide ? [[guide[0], out]] : [] };
  }

  // Guides: each axis on its own, so x can line up with one thing and y with another.
  const ax = bestAlign(p[0], t.xs, radius);
  const ay = bestAlign(p[1], t.ys, radius);
  if (!ax && !ay) return null;
  const out: Point = [ax ? r6(ax.v) : p[0], ay ? r6(ay.v) : p[1]];
  const guides: [Point, Point][] = [];
  if (ax) guides.push([ax.at, out]);
  if (ay) guides.push([ay.at, out]);
  return { p: out, kind: 'guide', axes: { x: !!ax, y: !!ay }, target: out, guides };
}

/**
 * Snaps a whole thing being moved: `anchors` are its corners, ends or centre as they were when the
 * drag started, `delta` how far the pointer has moved. The anchor that snaps best moves the thing.
 * Returns the corrected delta, or null (nothing in reach).
 */
export function snapMove(anchors: Point[], delta: Point, t: SnapTargets, radius: number): (SnapResult & { delta: Point }) | null {
  let best: (SnapResult & { delta: Point }) | null = null;
  let bestD = Infinity;
  const pointsOnly: SnapTargets = { ...t, xs: [], ys: [] };
  for (const a of anchors) {
    const q: Point = [a[0] + delta[0], a[1] + delta[1]];
    const s = snapToTargets(q, pointsOnly, radius);
    if (!s) continue;
    const d = distance(q, s.p);
    if (!best || RANK[s.kind] < RANK[best.kind] || (s.kind === best.kind && d < bestD)) {
      best = { ...s, delta: [r6(s.p[0] - a[0]), r6(s.p[1] - a[1])] };
      bestD = d;
    }
  }
  if (best) return best;
  // Guides, each axis on its own, from whichever anchor lines up best.
  let gx: { d: number; dv: number; al: Align; a: Point } | null = null;
  let gy: { d: number; dv: number; al: Align; a: Point } | null = null;
  for (const a of anchors) {
    const q: Point = [a[0] + delta[0], a[1] + delta[1]];
    const ax = bestAlign(q[0], t.xs, radius);
    if (ax && (!gx || Math.abs(ax.v - q[0]) < gx.d)) gx = { d: Math.abs(ax.v - q[0]), dv: ax.v - a[0], al: ax, a };
    const ay = bestAlign(q[1], t.ys, radius);
    if (ay && (!gy || Math.abs(ay.v - q[1]) < gy.d)) gy = { d: Math.abs(ay.v - q[1]), dv: ay.v - a[1], al: ay, a };
  }
  if (!gx && !gy) return null;
  const d: Point = [gx ? r6(gx.dv) : delta[0], gy ? r6(gy.dv) : delta[1]];
  const guides: [Point, Point][] = [];
  if (gx) guides.push([gx.al.at, [r6(gx.a[0] + d[0]), r6(gx.a[1] + d[1])]]);
  if (gy) guides.push([gy.al.at, [r6(gy.a[0] + d[0]), r6(gy.a[1] + d[1])]]);
  const mark = guides[0]![1];
  return { p: mark, kind: 'guide', axes: { x: !!gx, y: !!gy }, target: mark, guides, delta: d };
}

// ---------- the targets a layout offers ----------

const DEG = Math.PI / 180;
const thick = (w: Wall) => w.thickness ?? WALL_DEFAULTS.thickness;

/** Plan corners (4) and edge midpoints (4) of a piece of furniture, as drawn (turned by its rotation). */
export function furniturePoints(f: Furniture): { corners: Point[]; mids: Point[]; centre: Point } {
  const [w, , d] = furnitureSize(f);
  const t = (f.rotation ?? 0) * DEG;
  const c: Point = [f.position[0], f.position[2]];
  // The piece's own frame to the plan (the canvas draws it with rotate(-rotation)).
  const at = (x: number, y: number): Point => [c[0] + x * Math.cos(t) + y * Math.sin(t), c[1] - x * Math.sin(t) + y * Math.cos(t)];
  const hw = w / 2, hd = d / 2;
  return {
    corners: [at(-hw, -hd), at(hw, -hd), at(hw, hd), at(-hw, hd)],
    mids: [at(0, -hd), at(hw, 0), at(0, hd), at(-hw, 0)],
    centre: c,
  };
}

/** Plan ends of a strip (its position is the start) or a track (its position is the centre). */
export function fixtureLineEnds(f: Fixture): [Point, Point] {
  const r = resolveFixture(f);
  const d: Point = [Math.cos(r.rotation * DEG), -Math.sin(r.rotation * DEG)];
  const p: Point = [f.position[0], f.position[2]];
  if (f.kind === 'strip') return [p, [p[0] + d[0] * r.length, p[1] + d[1] * r.length]];
  const h = r.length / 2;
  return [[p[0] - d[0] * h, p[1] - d[1] * h], [p[0] + d[0] * h, p[1] + d[1] * h]];
}

/** A wall's two faces, each as a segment from its start end to its end end. */
export function wallFaces(w: Wall): [SnapSegment, SnapSegment] | null {
  const len = wallLength(w);
  if (len < EPS) return null;
  const u: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
  const n: Point = [-u[1] * thick(w) / 2, u[0] * thick(w) / 2];
  const face = (s: 1 | -1): SnapSegment => ({ a: rp([w.a[0] + s * n[0], w.a[1] + s * n[1]]), b: rp([w.b[0] + s * n[0], w.b[1] + s * n[1]]) });
  return [face(1), face(-1)];
}

/** Is `p` strictly inside the body of a wall other than `skip`? */
function insideAWall(walls: Wall[], p: Point, skip: Set<number>): boolean {
  return walls.some((w, i) => !skip.has(i) && wallLength(w) > EPS && distanceToWall(w, p) < thick(w) / 2 - 1e-4);
}

/**
 * Inside corners where walls meet: where a face of one wall crosses a face of another, inside both
 * faces' lengths. An L gives its inner corner, a T the two corners either side of the stem, a
 * crossing four. Free wall ends give the two corners of their square end.
 */
export function wallCorners(walls: Wall[], skip: Set<number> = new Set()): Point[] {
  const out: Point[] = [];
  const faces = walls.map((w, i) => (skip.has(i) ? null : wallFaces(w)));
  for (let i = 0; i < walls.length; i++) {
    const fi = faces[i];
    if (!fi) continue;
    for (let j = i + 1; j < walls.length; j++) {
      const fj = faces[j];
      if (!fj) continue;
      for (const s1 of fi) for (const s2 of fj) {
        const c = segmentCross(s1, s2);
        if (c && !insideAWall(walls, c, skip)) out.push(rp(c));
      }
    }
  }
  // Square ends of a wall that meets nothing there.
  walls.forEach((w, i) => {
    if (skip.has(i)) return;
    const len = wallLength(w);
    if (len < EPS) return;
    const u: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const h = thick(w) / 2;
    for (const [end, s] of [[w.a, -1], [w.b, 1]] as const) {
      const others = new Set(skip).add(i);
      const meets = walls.some((o, k) => !others.has(k) && wallLength(o) > EPS && distanceToWall(o, end) <= thick(o) / 2 + h + 1e-4);
      if (meets) continue;
      for (const side of [1, -1]) out.push(rp([end[0] + s * u[0] * h - side * u[1] * h, end[1] + s * u[1] * h + side * u[0] * h]));
    }
  });
  return dedupe(out);
}

/** Where two segments cross, inside both (ends included), or null (parallel or apart). */
export function segmentCross(s1: SnapSegment, s2: SnapSegment): Point | null {
  const d1: Point = [s1.b[0] - s1.a[0], s1.b[1] - s1.a[1]];
  const d2: Point = [s2.b[0] - s2.a[0], s2.b[1] - s2.a[1]];
  const cross = d1[0] * d2[1] - d1[1] * d2[0];
  const l1 = Math.hypot(...d1), l2 = Math.hypot(...d2);
  if (l1 < EPS || l2 < EPS || Math.abs(cross) < 1e-9 * l1 * l2 + 1e-12) return null;
  const e: Point = [s2.a[0] - s1.a[0], s2.a[1] - s1.a[1]];
  const t = (e[0] * d2[1] - e[1] * d2[0]) / cross;
  const u = (e[0] * d1[1] - e[1] * d1[0]) / cross;
  const tol = 1e-4;
  if (t < -tol / l1 || t > 1 + tol / l1 || u < -tol / l2 || u > 1 + tol / l2) return null;
  return [s1.a[0] + t * d1[0], s1.a[1] + t * d1[1]];
}

function dedupe(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) if (!out.some((q) => distance(p, q) < 1e-4)) out.push(p);
  return out;
}

/** What is being dragged, so it does not snap to itself. */
export type SnapSkip = { walls?: number[]; furniture?: string; fixture?: string; room?: { id: string; index: number } };

/**
 * The targets a layout offers.
 * - `faces` (lamps, strips, furniture): inside corners of the walls, the corners of free wall ends,
 *   both faces of every wall, and room corners that are not buried in a wall.
 * - `lines` (wall ends, room corners): wall ends and wall centre lines, and every room corner.
 * Both: furniture corners and edge midpoints, strip and track ends, lamp centres, and guides at the
 * x and y of all of those. `alignFrom` adds guide sources only (the fixed end of a strip being
 * stretched, so it can be dragged straight).
 */
export function layoutSnapTargets(l: HomeLayout, mode: 'faces' | 'lines', skip: SnapSkip = {}, alignFrom: Point[] = []): SnapTargets {
  const skipWalls = new Set(skip.walls ?? []);
  const points: SnapPointTarget[] = [];
  const segments: SnapSegment[] = [];
  if (mode === 'faces') {
    for (const p of wallCorners(l.walls, skipWalls)) points.push({ p, kind: 'corner' });
    l.walls.forEach((w, i) => { if (!skipWalls.has(i)) segments.push(...(wallFaces(w) ?? [])); });
  } else {
    l.walls.forEach((w, i) => {
      if (skipWalls.has(i) || wallLength(w) < EPS) return;
      points.push({ p: [w.a[0], w.a[1]], kind: 'end' }, { p: [w.b[0], w.b[1]], kind: 'end' });
      segments.push({ a: [w.a[0], w.a[1]], b: [w.b[0], w.b[1]] });
    });
  }
  for (const r of l.rooms) {
    r.polygon.forEach((q, i) => {
      if (skip.room && skip.room.id === r.id && skip.room.index === i) return;
      if (mode === 'faces' && insideAWall(l.walls, q, skipWalls)) return;
      points.push({ p: [q[0], q[1]], kind: 'corner' });
    });
  }
  const centres: Point[] = [];
  for (const f of l.furniture) {
    if (f.id === skip.furniture) continue;
    const fp = furniturePoints(f);
    for (const p of fp.corners) points.push({ p, kind: 'corner' });
    for (const p of fp.mids) points.push({ p, kind: 'end' });
    centres.push(fp.centre);
  }
  for (const f of l.fixtures) {
    // The piece being dragged takes its own lamps with it: it does not snap to them.
    if (f.id === skip.fixture || (skip.furniture !== undefined && f.standsOn === skip.furniture)) continue;
    if (f.kind === 'strip' || f.kind === 'track') for (const p of fixtureLineEnds(f)) points.push({ p, kind: 'end' });
    else points.push({ p: [f.position[0], f.position[2]], kind: 'end' });
  }
  const sources = [...points.map((q) => q.p), ...centres, ...alignFrom];
  const xs: Align[] = [], ys: Align[] = [];
  for (const p of sources) { xs.push({ v: p[0], at: p }); ys.push({ v: p[1], at: p }); }
  return { points, segments, xs, ys };
}

// ---------- stretching a strip or track by one end ----------

/** Rotation (degrees, (-180, 180]) whose direction runs from `a` to `b`, as the lamps use it. */
export function rotationBetween(a: Point, b: Point): number {
  const deg = Math.atan2(-(b[1] - a[1]), b[0] - a[0]) / DEG;
  const v = r6(deg <= -180 ? deg + 360 : deg > 180 ? deg - 360 : deg);
  return Object.is(v, -0) ? 0 : v;
}

/** Is the angle 0, 90, 180 or 270 (within a hundredth of a degree)? Then no angle label is shown. */
export const isSquareAngle = (deg: number) => {
  const m = ((deg % 90) + 90) % 90;
  return m < 0.01 || m > 89.99;
};

/**
 * A line lamp with one end held: `fixed` stays, `free` is where the other end is dragged to. The
 * length is kept inside `range`; the free end follows the direction to `free`. With `step` (grid
 * fallback, metres) the length is rounded to it and the angle to 0.1°; without, the free end lands
 * exactly where asked. Returns the two ends after that, start first when `freeEnd` is 'b'.
 */
export function stretchLine(
  fixed: Point, free: Point, freeEnd: 'a' | 'b', range: readonly [number, number], step: number | null,
): { a: Point; b: Point; length: number; rotation: number } {
  let dx = free[0] - fixed[0], dy = free[1] - fixed[1];
  let len = Math.hypot(dx, dy);
  if (len < EPS) { dx = freeEnd === 'b' ? 1 : -1; dy = 0; len = 0; }
  const ux = dx / (Math.hypot(dx, dy) || 1), uy = dy / (Math.hypot(dx, dy) || 1);
  let length = len;
  let exact = step === null;
  if (step !== null) length = step > 0 ? Math.round(len / step) * step : Math.round(len * 100) / 100;
  if (length < range[0]) { length = range[0]; exact = false; }
  if (length > range[1]) { length = range[1]; exact = false; }
  length = r6(length);
  // Rotation runs start to end.
  const sign = freeEnd === 'b' ? 1 : -1;
  let rot = rotationBetween([0, 0], [sign * ux, sign * uy]);
  if (step !== null) rot = Math.round(rot * 10) / 10;
  const r = rot * DEG;
  const d: Point = [Math.cos(r), -Math.sin(r)];
  const end: Point = exact ? rp(free) : rp([fixed[0] + sign * d[0] * length, fixed[1] + sign * d[1] * length]);
  const rotation = Object.is(rot, -0) ? 0 : rot <= -180 ? rot + 360 : rot;
  return freeEnd === 'b' ? { a: rp(fixed), b: end, length, rotation } : { a: end, b: rp(fixed), length, rotation };
}
