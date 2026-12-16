/**
 * Lumen's wall and corner checks from the room photos (docs/ROOM-PHOTOS.md "Pure logic", `room-check.ts`). Pure:
 * which suggestions are still worth asking about, and the exact edits "Use 3.42 m", "Use 92°", "Add it" make. All
 * lengths are metres on the layout; every change goes through the editor's own operations (./layout-edit.ts), so
 * it is checked like one the owner makes, and the screen applies it as one undo step.
 *
 * Wall i of a room's outline runs from corner i to corner i + 1 (0-based); the UI says "wall 1", "corner 1".
 */
import type { HomeLayout, LayoutRoom, Wall } from '../../../shared/contract';
import {
  addOpeningFitted, distance, distanceToWall, isRectRoom, moveVertex, moveWallCarry, moveWallEnd,
  projectOnWall, r6, setRoomEdgeLength, signedArea, updateOpening, wallLength, WALL_DEFAULTS, type Point,
} from './layout-edit';
import { roomCeilingCm, type ReviewItem } from './import-merge';
import type { Flag, RoomCheck, RoomFeature, RoomOpeningIn, RoomReadBody } from './layoutImport';

const unit = (a: Point, b: Point): Point => {
  const d = distance(a, b);
  return d ? [(b[0] - a[0]) / d, (b[1] - a[1]) / d] : [0, 0];
};
const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const thick = (w: Wall) => w.thickness ?? WALL_DEFAULTS.thickness;
const poly = (r: LayoutRoom) => r.polygon as Point[];
const roomOf = (l: HomeLayout, id: string) => l.rooms.find((r) => r.id === id);
const edgeOf = (r: LayoutRoom, i: number): [Point, Point] | null => {
  const n = r.polygon.length;
  if (!Number.isInteger(i) || i < 0 || i >= n) return null;
  return [r.polygon[i] as Point, r.polygon[(i + 1) % n] as Point];
};

/** Room side length, metres. */
export function edgeLength(r: LayoutRoom, i: number): number {
  const e = edgeOf(r, i);
  return e ? distance(e[0], e[1]) : 0;
}

/** The angle inside the room at corner `i`, 0..360 degrees (90 in a rectangle, 270 at the inner corner of an L). */
export function interiorAngle(points: readonly Point[], i: number): number {
  const n = points.length;
  const p = points[(i - 1 + n) % n]!, q = points[i]!, r = points[(i + 1) % n]!;
  const a: Point = [p[0] - q[0], p[1] - q[1]], b: Point = [r[0] - q[0], r[1] - q[1]];
  const la = Math.hypot(...a), lb = Math.hypot(...b);
  if (!la || !lb) return 180;
  const inner = (Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (la * lb)))) * 180) / Math.PI;
  const turn = cross([q[0] - p[0], q[1] - p[1]], [r[0] - q[0], r[1] - q[1]]);
  const area = signedArea(points as Point[]);
  if (Math.abs(turn) < 1e-12) return 180;
  // A turn the same way the outline winds is a convex corner; the other way, the corner points into the room.
  return Math.sign(turn) === Math.sign(area) ? inner : 360 - inner;
}

/**
 * The wall that runs along the outline side a→b: parallel to it, both ends within half its thickness (+3 cm) of
 * the side's line, and covering at least half of the side. The nearest such wall, or null.
 */
export function wallAlongEdge(l: HomeLayout, a: Point, b: Point): number | null {
  const len = distance(a, b);
  if (len < 0.01) return null;
  const u = unit(a, b);
  const off = (p: Point) => Math.abs(cross(u, [p[0] - a[0], p[1] - a[1]]));
  const along = (p: Point) => (p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1];
  let best: { i: number; d: number } | null = null;
  l.walls.forEach((w, i) => {
    if (wallLength(w) < 0.01) return;
    if (Math.abs(cross(u, unit(w.a as Point, w.b as Point))) >= 0.02) return;
    const tol = thick(w) / 2 + 0.03;
    const da = off(w.a as Point), db = off(w.b as Point);
    if (da > tol || db > tol) return;
    const t0 = along(w.a as Point), t1 = along(w.b as Point);
    const overlap = Math.min(len, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
    if (overlap < len / 2 - 1e-9) return;
    const d = (da + db) / 2;
    if (!best || d < best.d) best = { i, d };
  });
  return (best as { i: number } | null)?.i ?? null;
}

type EdgeOpening = RoomOpeningIn & { layoutWall: number; layoutIndex: number };

/** The doors and windows on each side of a room: on the wall along that side, centre measured from the side's first corner. */
function edgeOpenings(l: HomeLayout, roomId: string): EdgeOpening[] {
  const r = roomOf(l, roomId);
  if (!r) return [];
  const out: EdgeOpening[] = [];
  r.polygon.forEach((_, i) => {
    const e = edgeOf(r, i)!;
    const wi = wallAlongEdge(l, e[0], e[1]);
    if (wi === null) return;
    const w = l.walls[wi]!;
    const len = distance(e[0], e[1]);
    const u = unit(e[0], e[1]);
    const wu = unit(w.a as Point, w.b as Point);
    (w.openings ?? []).forEach((o, k) => {
      const c: Point = [w.a[0] + wu[0] * o.at, w.a[1] + wu[1] * o.at];
      const t = (c[0] - e[0][0]) * u[0] + (c[1] - e[0][1]) * u[1];
      if (t < -0.005 || t > len + 0.005) return; // on another room's stretch of a long wall
      out.push({ wall: i, kind: o.kind, centerCm: Math.round(Math.max(0, Math.min(len, t)) * 100), widthCm: Math.round(o.width * 100), layoutWall: wi, layoutIndex: k });
    });
  });
  return out.slice(0, 64);
}

/**
 * Which layout opening each entry of a read's `openings` list is (`planOpening` indexes that list). Taken when the
 * read starts: a door added later ("Add it", here or in the room next door) shifts the live list, so resolving an
 * index against it could move the wrong door.
 */
export type OpeningRef = { wall: number; layoutWall: number; layoutIndex: number };
export function openingRefs(l: HomeLayout, roomId: string): OpeningRef[] {
  return edgeOpenings(l, roomId).map(({ wall, layoutWall, layoutIndex }) => ({ wall, layoutWall, layoutIndex }));
}

/** The live opening a read's `planOpening` names: through `refs` when given, else by index into the live list. */
function knownOpening(ops: EdgeOpening[], f: RoomFeature, refs?: readonly OpeningRef[]): EdgeOpening | undefined {
  if (f.planOpening === null) return undefined;
  if (!refs) return ops[f.planOpening];
  const ref = refs[f.planOpening];
  return ref ? ops.find((o) => o.wall === ref.wall && o.layoutWall === ref.layoutWall && o.layoutIndex === ref.layoutIndex) : undefined;
}

/** The plan's doors and windows on this room's sides, as a room read sends them (cm). */
export function roomOpenings(l: HomeLayout, roomId: string): RoomOpeningIn[] {
  return edgeOpenings(l, roomId).map(({ wall, kind, centerCm, widthCm }) => ({ wall, kind, centerCm, widthCm }));
}

/**
 * What "Read the room again" sends (docs/ROOM-PHOTOS.md `RoomReadBody`): the room in cm, its ceiling, the plan's
 * doors and windows on its sides, and the import flow's scan (null outside one). Every kept photo is read.
 */
export function roomReadBody(l: HomeLayout, roomId: string, scanId: string | null): RoomReadBody | null {
  const r = roomOf(l, roomId);
  if (!r) return null;
  const cm = (v: number) => Math.round(v * 1000) / 10;
  return {
    room: { id: r.id, name: r.name, archetype: r.archetype, polygon: r.polygon.map(([x, z]) => [cm(x), cm(z)] as [number, number]) },
    ceilingCm: roomCeilingCm(l, roomId),
    openings: roomOpenings(l, roomId),
    scanId,
    slotIds: null,
  };
}

/** One card in the review's "Check the walls". */
export type CheckItem =
  | { type: 'wall'; key: string; wall: number; planM: number; suggestM: number }
  | { type: 'wall_unsure'; key: string; wall: number; planM: number; seenM: number }
  | { type: 'corner'; key: string; corner: number; planDeg: number; suggestDeg: number }
  | { type: 'corner_unsure'; key: string; corner: number; planDeg: number; seenDeg: number }
  | { type: 'feature'; key: string; feature: RoomFeature; mode: 'add' | 'move' | 'niche'; moveCm: number };

/** The API's smallest wall change worth a word (`LENGTH_MIN_DIFF_CM` in api/src/home_api/importer/proposals.py). */
const UNSURE_MIN_M = 0.03;

/**
 * The suggestions still worth asking about, on the layout as it is now: a wall already within 1 cm of Lumen's
 * length, or a corner within 0.5° of its angle, is left out (accepting one wall of a rectangle fixes the wall
 * across too); so is a door or window that already sits within 5 cm of where Lumen sees it.
 *
 * A wall or corner Lumen sees differently but makes no suggestion for gets a "measure it" card only where the
 * API said it was not sure (docs/ROOM-PHOTOS.md "Validation and clamping"): a wall 3 cm or more off, and a corner
 * the result's `flags` name (a rectangle's lone corner is dropped without a flag, and needs no card).
 */
export function checkItems(
  l: HomeLayout, roomId: string, check: RoomCheck | null | undefined, refs?: readonly OpeningRef[], flags: readonly Flag[] = [],
): CheckItem[] {
  const r = roomOf(l, roomId);
  if (!r || !check) return [];
  const n = r.polygon.length;
  const out: CheckItem[] = [];
  for (const w of check.walls ?? []) {
    if (w.wall < 0 || w.wall >= n) continue;
    const planM = edgeLength(r, w.wall);
    if (w.suggestCm !== null && Number.isFinite(w.suggestCm)) {
      const suggestM = w.suggestCm / 100;
      if (Math.abs(planM - suggestM) > 0.01 + 1e-9) out.push({ type: 'wall', key: `w${w.wall}`, wall: w.wall, planM, suggestM });
    } else if (w.status === 'different' && w.seenCm !== null && Number.isFinite(w.seenCm)) {
      const seenM = w.seenCm / 100;
      const off = Math.abs(planM - seenM);
      if (off > 0.01 && off >= UNSURE_MIN_M - 1e-9) out.push({ type: 'wall_unsure', key: `w${w.wall}`, wall: w.wall, planM, seenM });
    }
  }
  const unsureCorner = (i: number) => flags.some((f) => f.path === `corners[${i}]` && f.code === 'dropped');
  for (const c of check.corners ?? []) {
    if (c.corner < 0 || c.corner >= n) continue;
    const planDeg = interiorAngle(poly(r), c.corner);
    if (c.suggestDeg !== null && Number.isFinite(c.suggestDeg)) {
      if (Math.abs(planDeg - c.suggestDeg) > 0.5) out.push({ type: 'corner', key: `c${c.corner}`, corner: c.corner, planDeg, suggestDeg: c.suggestDeg });
    } else if (c.status === 'different' && c.seenDeg !== null && Number.isFinite(c.seenDeg) && unsureCorner(c.corner)) {
      if (Math.abs(planDeg - c.seenDeg) > 0.5) out.push({ type: 'corner_unsure', key: `c${c.corner}`, corner: c.corner, planDeg, seenDeg: c.seenDeg });
    }
  }
  const ops = edgeOpenings(l, roomId);
  for (const f of check.features ?? []) {
    if (f.wall < 0 || f.wall >= n) continue;
    if (f.kind === 'niche') { out.push({ type: 'feature', key: f.id, feature: f, mode: 'niche', moveCm: 0 }); continue; }
    const known = knownOpening(ops, f, refs);
    if (known && known.wall === f.wall) {
      const moveCm = Math.round(f.centerCm - known.centerCm);
      if (Math.abs(moveCm) <= 5 && Math.abs(f.widthCm - known.widthCm) <= 5 && known.kind === f.kind) continue;
      out.push({ type: 'feature', key: f.id, feature: f, mode: 'move', moveCm });
    } else {
      // Already drawn there (the owner added it, or "Add it" was pressed): nothing to ask.
      if (ops.some((o) => o.wall === f.wall && o.kind === f.kind && Math.abs(o.centerCm - f.centerCm) <= 5)) continue;
      out.push({ type: 'feature', key: f.id, feature: f, mode: 'add', moveCm: 0 });
    }
  }
  return out;
}

export type CheckEdit = { layout: HomeLayout; ok: boolean };
const result = (before: HomeLayout, after: HomeLayout): CheckEdit => ({ layout: after, ok: after !== before });

/** Every room corner (any room) on either face of wall `wi`: [roomId, index, where it is]. */
function cornersOnWall(l: HomeLayout, wi: number): [string, number, Point][] {
  const w = l.walls[wi]!;
  const tol = thick(w) / 2 + 0.03;
  const out: [string, number, Point][] = [];
  for (const r of l.rooms) r.polygon.forEach((c, i) => { if (distanceToWall(w, c as Point) <= tol) out.push([r.id, i, c as Point]); });
  return out;
}

/**
 * "Use 3.42 m": side `wall` of the room becomes exactly `metres` long.
 * - A rectangle: the side across moves, and the wall standing there moves with it (joined walls stretch, the floors
 *   on both of its faces follow), so the room stays a rectangle and the room next door shrinks or grows to match.
 * - Any other shape: the side's far corner moves along the side, and the wall's end there moves with it.
 * `ok` is false when the edit was refused (nothing changed).
 */
export function applyWallLength(l: HomeLayout, roomId: string, wall: number, metres: number): CheckEdit {
  const r = roomOf(l, roomId);
  const e = r ? edgeOf(r, wall) : null;
  if (!r || !e || !Number.isFinite(metres) || metres < 0.05) return { layout: l, ok: false };
  const n = r.polygon.length;
  const cur = distance(e[0], e[1]);
  const u = unit(e[0], e[1]);
  const k = metres - cur;
  if (Math.abs(k) < 1e-6) return { layout: l, ok: false };
  const d: Point = [u[0] * k, u[1] * k];
  const plus = (p: Point): Point => [p[0] + d[0], p[1] + d[1]];
  if (isRectRoom(r)) {
    const i1 = (wall + 1) % n, i2 = (wall + 2) % n;
    const wi = wallAlongEdge(l, r.polygon[i1] as Point, r.polygon[i2] as Point);
    if (wi === null) return result(l, setRoomEdgeLength(l, roomId, wall, metres));
    // Where everything that has to move is now: this room's two moving corners, and corners on the wall's faces.
    const moving = new Map<string, [string, number, Point]>();
    for (const [rid, i, p] of [[roomId, i1, r.polygon[i1] as Point], [roomId, i2, r.polygon[i2] as Point], ...cornersOnWall(l, wi)] as [string, number, Point][]) {
      moving.set(`${rid}:${i}`, [rid, i, p]);
    }
    let out = moveWallCarry(l, wi, d[0], d[1]);
    if (out === l) return { layout: l, ok: false };
    for (const [rid, i, p] of moving.values()) out = moveVertex(out, rid, i, plus(p));
    return result(l, out);
  }
  let out = setRoomEdgeLength(l, roomId, wall, metres);
  if (out === l) return { layout: l, ok: false };
  const wi = wallAlongEdge(l, e[0], e[1]);
  if (wi !== null) {
    const w = l.walls[wi]!;
    const end = distance(w.a as Point, e[1]) <= distance(w.b as Point, e[1]) ? 'a' : 'b';
    const p = w[end] as Point;
    // Only when the wall ends at this corner; a long wall running on past it stays.
    if (distance(p, e[1]) <= thick(w) / 2 + 0.05) {
      const moved = moveWallEnd(out, wi, end, plus(p), true);
      out = moved;
    }
  }
  return result(l, out);
}

/**
 * "Use 92°": the angle inside the room at `corner` becomes `deg`. The side before the corner stays; the side
 * after it keeps its length and turns about the corner, so the next corner moves (and the wall along that side
 * with it).
 */
export function applyCornerAngle(l: HomeLayout, roomId: string, corner: number, deg: number): CheckEdit {
  const r = roomOf(l, roomId);
  if (!r || !Number.isFinite(deg) || deg <= 0 || deg >= 360) return { layout: l, ok: false };
  const n = r.polygon.length;
  if (corner < 0 || corner >= n) return { layout: l, ok: false };
  const pts = poly(r);
  const cur = interiorAngle(pts, corner);
  const delta = deg - cur;
  if (Math.abs(delta) < 1e-6) return { layout: l, ok: false };
  const q = pts[corner]!, nextI = (corner + 1) % n, next = pts[nextI]!;
  const rot = (rad: number): Point => {
    const x = next[0] - q[0], y = next[1] - q[1];
    return [q[0] + x * Math.cos(rad) - y * Math.sin(rad), q[1] + x * Math.sin(rad) + y * Math.cos(rad)];
  };
  // Turn whichever way makes the new angle; the other way would make it bigger.
  const rad = (Math.abs(delta) * Math.PI) / 180;
  const tries = [rot(rad), rot(-rad)].filter((p) => {
    const test = pts.slice();
    test[nextI] = p;
    return Math.abs(interiorAngle(test, corner) - deg) < 0.01;
  });
  const to = tries[0];
  if (!to) return { layout: l, ok: false };
  const wi = wallAlongEdge(l, q, next);
  let out = moveVertex(l, roomId, nextI, to);
  if (out === l) return { layout: l, ok: false };
  if (wi !== null) {
    const w = l.walls[wi]!;
    const end = distance(w.a as Point, next) <= distance(w.b as Point, next) ? 'a' : 'b';
    const p = w[end] as Point;
    if (distance(p, next) <= thick(w) / 2 + 0.05) out = moveWallEnd(out, wi, end, [p[0] + to[0] - next[0], p[1] + to[1] - next[1]], true);
  }
  return result(l, out);
}

/**
 * "Add it" / "Move it": a door or window Lumen saw. One the plan lacks is added where Lumen saw it (moved to the
 * nearest free stretch if another opening is there); one the plan has is moved and sized. A niche has no edit.
 */
export function applyFeature(l: HomeLayout, roomId: string, f: RoomFeature, refs?: readonly OpeningRef[]): CheckEdit {
  const r = roomOf(l, roomId);
  const e = r ? edgeOf(r, f.wall) : null;
  if (!r || !e || f.kind === 'niche') return { layout: l, ok: false };
  const wi = wallAlongEdge(l, e[0], e[1]);
  if (wi === null) return { layout: l, ok: false };
  const w = l.walls[wi]!;
  const u = unit(e[0], e[1]);
  const c: Point = [e[0][0] + u[0] * (f.centerCm / 100), e[0][1] + u[1] * (f.centerCm / 100)];
  const at = r6(projectOnWall(w, c));
  const opts = {
    width: f.widthCm / 100,
    ...(f.kind === 'window' && f.sillCm !== null ? { sill: f.sillCm / 100 } : {}),
    ...(f.headCm !== null ? { head: f.headCm / 100 } : {}),
  };
  const known = knownOpening(edgeOpenings(l, roomId), f, refs);
  if (known && known.wall === f.wall) return result(l, updateOpening(l, known.layoutWall, known.layoutIndex, { at, kind: f.kind, ...opts }));
  return result(l, addOpeningFitted(l, wi, f.kind, at, opts));
}

const segDistT = (p: Point, a: Point, b: Point): { d: number; t: number } => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return { d: Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)), t };
};

/**
 * After a wall change: the proposed furniture and lamps standing against a side that moved move with it (plan
 * centimetres, as the review keeps them), so the review's sofa still stands against its wall.
 */
export function shiftReviewItems(items: ReviewItem[], before: Pick<LayoutRoom, 'polygon'>, after: Pick<LayoutRoom, 'polygon'>): ReviewItem[] {
  const b = before.polygon as Point[], a = after.polygon as Point[];
  if (b.length !== a.length || b.length < 3) return items;
  const n = b.length;
  const moved = b.map((p, i) => [a[i]![0] - p[0], a[i]![1] - p[1]] as Point);
  if (moved.every((d) => Math.hypot(d[0], d[1]) < 1e-9)) return items;
  return items.map((it) => {
    const p: Point = [it.item.position[0] / 100, it.item.position[2] / 100];
    const depth = it.type === 'furniture' ? it.item.sizeCm[2] / 100 : 0;
    const reach = depth / 2 + 0.15;
    let best: { d: number; shift: Point } | null = null;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const da = moved[i]!, db = moved[j]!;
      if (Math.hypot(...da) < 1e-9 && Math.hypot(...db) < 1e-9) continue;
      const { d, t } = segDistT(p, b[i]!, b[j]!);
      if (d > reach) continue;
      const shift: Point = [da[0] * (1 - t) + db[0] * t, da[1] * (1 - t) + db[1] * t];
      if (!best || d < best.d) best = { d, shift };
    }
    if (!best) return it;
    const s = best.shift;
    const pos: [number, number, number] = [Math.round((it.item.position[0] + s[0] * 100) * 10) / 10, it.item.position[1], Math.round((it.item.position[2] + s[1] * 100) * 10) / 10];
    return { ...it, item: { ...it.item, position: pos } } as ReviewItem;
  });
}

/** Metres with 2 decimals, like the Plan's fields: "3.42 m". */
export const metresText = (m: number) => `${(Math.round(m * 100) / 100).toFixed(2)} m`;
/** Whole degrees unless a tenth matters: "92°", "92.5°". */
export const degText = (d: number) => `${Math.round(d * 10) % 10 === 0 ? Math.round(d) : (Math.round(d * 10) / 10).toFixed(1)}°`;
/** "the wall between corner 2 and corner 3" (0-based wall in). */
export function wallWords(wall: number, corners: number): string {
  return `the wall between corner ${wall + 1} and corner ${((wall + 1) % corners) + 1}`;
}

/** The plain sentence for one card. */
export function checkText(it: CheckItem, corners: number): string {
  switch (it.type) {
    case 'wall': return `Lumen thinks ${wallWords(it.wall, corners)} is ${metresText(it.suggestM)}. Your plan says ${metresText(it.planM)}.`;
    case 'wall_unsure': return `Lumen sees ${wallWords(it.wall, corners)} differently, but is not sure enough. Measure it in the Plan.`;
    case 'corner': return `Lumen thinks corner ${it.corner + 1} is ${degText(it.suggestDeg)}. Your plan says ${degText(it.planDeg)}.`;
    case 'corner_unsure': return `Lumen sees corner ${it.corner + 1} differently, but is not sure enough. Measure it in the Plan.`;
    case 'feature': {
      const what = it.feature.kind === 'door' ? 'a door' : it.feature.kind === 'window' ? 'a window' : 'a niche';
      if (it.mode === 'niche') return `Lumen sees ${what} on ${wallWords(it.feature.wall, corners)}. Lumen can't draw niches yet.`;
      if (it.mode === 'add') return `Lumen sees ${what} on ${wallWords(it.feature.wall, corners)} that your plan does not have.`;
      const thing = it.feature.kind === 'door' ? 'the door' : 'the window';
      if (Math.abs(it.moveCm) > 5) return `Lumen thinks ${thing} on wall ${it.feature.wall + 1} is ${Math.abs(it.moveCm)} cm further ${it.moveCm > 0 ? 'along' : 'back'}.`;
      return `Lumen thinks ${thing} on wall ${it.feature.wall + 1} is ${Math.round(it.feature.widthCm)} cm wide.`;
    }
  }
}
