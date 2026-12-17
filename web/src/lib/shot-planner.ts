/**
 * Where to stand and which way to point for the photo tour (docs/LAYOUT-IMPORT.md, step 3). Pure: a
 * room's outline in, a short list of shots out, each with a "stand here" point, a point to aim at
 * and one plain sentence.
 *
 * - 6 to 14 shots per room by size (more for rooms with more corners): from the doorway first when there
 *   is one, then every corner, spread around the room, each aimed at the corner farthest from it; then
 *   close-ups of each wall, top to bottom (built-in wardrobes, mirrors, shower glass); then from the middle
 *   of each wall across to the opposite one; big rooms get a second pair of close-ups on their long walls.
 * - One more of the ceiling when the room has no lamps yet.
 * - The owner can add more photos of a room on top (`extraShot`), up to MAX_SHOTS_PER_ROOM in all; the plan itself
 *   asks for at most PLANNED_SHOTS_PER_ROOM.
 * - Lumen's own "take these photos" asks (`missingShot`) and "Replace" (`againShot`), docs/ROOM-PHOTOS.md "Pure logic".
 * - A photo of the wall tapped while walking (`walkWallShot`), docs/WALK.md "Fix a wall from inside".
 * - Going back and forth in the tour (`prevShot`), where several chosen photos go (`fillSlots`) and whether a room's
 *   photos changed since they were sent (`photoSignature`), docs/LAYOUT-IMPORT.md "Look back, choose, save".
 */
import type { HomeLayout, LayoutRoom } from '../../../shared/contract';
import type { RoomMissingPhoto, RoomPhoto } from './layoutImport';
import { archetypeLabel } from './catalog';
import { distance, pointInPolygon, pointOnWall, polygonArea, polygonCentroid, WALL_DEFAULTS, wallLength, type Point } from './layout-edit';

/** `extra`: one the owner added ("Add another photo of this room"); it never goes to the API's tour. */
export type ShotKind = 'doorway' | 'corner' | 'closeup' | 'wall' | 'ceiling' | 'extra';
export type Shot = {
  kind: ShotKind;
  /** Where to stand, plan metres. */
  stand: Point;
  /** What to point at, plan metres (the ceiling shot: the same as `stand`). */
  look: Point;
  /** One plain sentence. */
  text: string;
};

/** How far in from a corner or doorway to stand, metres. */
const STAND_IN = 0.4;
/** How far from a wall to stand for its close-up, metres (less in a narrow room). */
const CLOSE_UP = 1;
/** Walls shorter than this get no close-up or across-the-room photo (m). */
const SHORT_WALL = 0.8;
/** Walls at least this long get two more close-ups, one at each end (m). */
const LONG_WALL = 3.5;
/** Floor areas (m²) where a room gets more photos: below 6 → 6, 10 → 8, 20 → 10, 35 → 12, else 14. */
const SMALL_ROOM = 6;
const LARGE_ROOM = 20;
/** At most this many photos in one scan (the API's photosPerScan). */
export const MAX_PHOTOS = 1000;
/** At most this many photos in one room read (the API's photosPerRoomRead), when the API has not said. */
export const PHOTOS_PER_ROOM_READ = 150;
/**
 * The most photos of one room on the phone or this device, added ones included (api/src/home_api/routes/pairing.py
 * MAX_SHOTS_PER_ROOM, and the API's photosPerRoom).
 */
export const MAX_SHOTS_PER_ROOM = 150;
/** The most shots the plan asks for in one room (the API's TourRoom.shots cap, PLANNED_SHOTS_PER_ROOM). */
export const PLANNED_SHOTS_PER_ROOM = 20;

/** Corners where the outline turns (straight-through points dropped). */
export function corners(poly: Point[]): Point[] {
  const out: Point[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[(i - 1 + n) % n]!, q = poly[i]!, r = poly[(i + 1) % n]!;
    const ax = q[0] - p[0], ay = q[1] - p[1], bx = r[0] - q[0], by = r[1] - q[1];
    const cross = ax * by - ay * bx;
    const scale = Math.hypot(ax, ay) * Math.hypot(bx, by);
    if (scale === 0) continue;
    if (Math.abs(cross) / scale > 0.05) out.push(q); // turns by more than ~3°
  }
  return out.length >= 3 ? out : poly.slice();
}

/** A point `by` metres from `p` towards `to` (not past it). */
function towards(p: Point, to: Point, by: number): Point {
  const d = distance(p, to);
  if (d === 0) return p;
  const k = Math.min(by, d * 0.4) / d;
  return [p[0] + (to[0] - p[0]) * k, p[1] + (to[1] - p[1]) * k];
}

/** Left or right of the way you face (from `stand` towards `ahead`), plan y running down. */
export function sideOf(stand: Point, ahead: Point, target: Point): 'left' | 'right' | 'ahead' {
  const fx = ahead[0] - stand[0], fy = ahead[1] - stand[1];
  const vx = target[0] - stand[0], vy = target[1] - stand[1];
  const cross = fx * vy - fy * vx;
  const len = Math.hypot(fx, fy) * Math.hypot(vx, vy);
  if (len === 0 || Math.abs(cross) / len < 0.2) return 'ahead'; // within ~12°
  return cross > 0 ? 'right' : 'left';
}

/** "the bedroom" for a room still called by its type, the owner's own name as typed otherwise ("Emma's room"). */
export function roomWord(room: Pick<LayoutRoom, 'name' | 'archetype'>): string {
  const name = room.name.trim() || archetypeLabel(room.archetype);
  return name === archetypeLabel(room.archetype) ? `the ${name.toLowerCase()}` : name;
}

/** "the bedroom doorway", or "the doorway of Emma's room". */
const doorwayWords = (room: Pick<LayoutRoom, 'name' | 'archetype'>) => {
  const w = roomWord(room);
  return w.startsWith('the ') ? `${w} doorway` : `the doorway of ${w}`;
};

const cornerText = (side: 'left' | 'right' | 'ahead') => (side === 'ahead' ? 'the far corner' : `the far ${side} corner`);

/** The words for each kind of wall photo. */
export const CLOSE_UP_TEXT = 'Stand close to the wall the arrow points at. Take a photo of what is on it, top to bottom.';
export const ACROSS_TEXT = 'Stand on the dot with your back to the wall. Point at the wall across the room.';
export const EXTRA_TEXT = 'Take a photo of something the other photos missed, like a cupboard, a mirror or a shelf.';

/** The door into this room: a point just inside it, or null when no door is on its outline. */
export function doorwayFor(layout: HomeLayout, room: LayoutRoom): Point | null {
  const c = polygonCentroid(room.polygon);
  let best: { p: Point; d: number } | null = null;
  layout.walls.forEach((w) => {
    if (wallLength(w) < 0.1) return;
    for (const o of w.openings ?? []) {
      if (o.kind !== 'door') continue;
      const at = pointOnWall(w, o.at);
      const near = edgeDistance(at, room.polygon) <= (w.thickness ?? WALL_DEFAULTS.thickness) / 2 + 0.15;
      if (!near) continue;
      const d = distance(at, c);
      if (!best || d < best.d) best = { p: at, d };
    }
  });
  if (!best) return null;
  const inside = towards((best as { p: Point }).p, c, STAND_IN);
  return pointInPolygon(inside, room.polygon) ? inside : null;
}

function edgeDistance(p: Point, poly: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)));
  }
  return best;
}

/**
 * How many wall photos (the ceiling not counted) a room of this floor area gets: more for big rooms, and one
 * more for every corner past four (an L-shaped room has more to see). Never more than one room takes.
 */
export function shotCount(area: number, cornerCount = 4): number {
  const base = area < SMALL_ROOM ? 6 : area < 10 ? 8 : area < LARGE_ROOM ? 10 : area < 35 ? 12 : 14;
  return Math.min(PLANNED_SHOTS_PER_ROOM - 1, base + Math.max(0, cornerCount - 4));
}

/** One way into the room from the middle of edge a→b: its unit normal pointing inside, or null. */
function inward(poly: Point[], a: Point, b: Point): Point | null {
  const len = distance(a, b);
  if (len === 0) return null;
  const m: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const n: Point = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  if (pointInPolygon([m[0] + n[0] * 0.05, m[1] + n[1] * 0.05], poly)) return n;
  if (pointInPolygon([m[0] - n[0] * 0.05, m[1] - n[1] * 0.05], poly)) return [-n[0], -n[1]];
  return null;
}

/** Where a ray from `p` along `dir` first meets the outline (past `p`), or null. */
function hit(poly: Point[], p: Point, dir: Point): Point | null {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!, b = poly[(i + 1) % poly.length]!;
    const ex = b[0] - a[0], ey = b[1] - a[1];
    const den = dir[0] * ey - dir[1] * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den;
    const u = ((a[0] - p[0]) * dir[1] - (a[1] - p[1]) * dir[0]) / den;
    if (t > 0.05 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best === Infinity ? null : [p[0] + dir[0] * best, p[1] + dir[1] * best];
}

/**
 * The shots for one room. `doorway`: a point just inside its door (see doorwayFor). `ceiling`: add a
 * photo of the ceiling (when the room has no lamps yet). `walls`: how many wall photos to aim for (the
 * doorway, corners, close-ups and across-the-room photos together); by default from the room's size (shotCount).
 */
export function planShots(room: Pick<LayoutRoom, 'name' | 'archetype' | 'polygon'>, opts: { doorway?: Point | null; ceiling?: boolean; walls?: number } = {}): Shot[] {
  const poly = room.polygon as Point[];
  if (poly.length < 3) return [];
  const cs = corners(poly);
  const c = polygonCentroid(poly);
  const word = roomWord(room);
  const want = Math.min(PLANNED_SHOTS_PER_ROOM - (opts.ceiling ? 1 : 0), opts.walls ?? shotCount(polygonArea(poly), cs.length));
  const farthest = (from: Point, skip?: Point) =>
    cs.reduce<Point>((best, q) => (q === skip || distance(from, q) <= distance(from, best) ? best : q), cs.find((q) => q !== skip) ?? cs[0]!);

  const shots: Shot[] = [];
  const stands: Point[] = [];
  if (opts.doorway) {
    const look = farthest(opts.doorway);
    shots.push({ kind: 'doorway', stand: opts.doorway, look: towards(look, c, 0.05), text: `Stand in ${doorwayWords(room)}. Point at ${cornerText(sideOf(opts.doorway, c, look))}.` });
    stands.push(opts.doorway);
  }
  // Corners spread around the room: each next one as far as can be from where photos were already taken.
  const used = new Set<Point>();
  if (!stands.length) {
    // No door: start at one end of the longest diagonal.
    let a = cs[0]!, d = -1;
    for (const p of cs) for (const q of cs) if (distance(p, q) > d) { d = distance(p, q); a = p; }
    stands.push(a);
    used.add(a);
    shots.push(cornerShot(a));
  }
  while (shots.length < want && used.size < cs.length) {
    let pick: Point | null = null, score = -1;
    for (const q of cs) {
      if (used.has(q)) continue;
      const s = Math.min(...stands.map((p) => distance(p, q)));
      if (s > score) { score = s; pick = q; }
    }
    if (!pick) break;
    used.add(pick);
    stands.push(pick);
    shots.push(cornerShot(pick));
  }
  // Then the walls, longest first: a close-up of each, then across the room from each, then the ends of long ones.
  const walls = cs.map((a, i) => [a, cs[(i + 1) % cs.length]!] as const)
    .filter(([a, b]) => distance(a, b) >= SHORT_WALL)
    .sort((x, y) => distance(y[0], y[1]) - distance(x[0], x[1]));
  const extra: Shot[] = [];
  for (const [a, b] of walls) push(extra, closeUp(a, b, 0.5));
  for (const [a, b] of walls) push(extra, across(a, b));
  for (const [a, b] of walls) if (distance(a, b) >= LONG_WALL) { push(extra, closeUp(a, b, 0.2)); push(extra, closeUp(a, b, 0.8)); }
  for (const s of extra) { if (shots.length >= want) break; shots.push(s); }
  if (opts.ceiling) {
    shots.push({ kind: 'ceiling', stand: c, look: c, text: `Stand in the middle of ${word}. Point the phone up at the ceiling.` });
  }
  return shots;

  function cornerShot(corner: Point): Shot {
    const stand = towards(corner, c, STAND_IN);
    const look = farthest(corner, corner);
    return { kind: 'corner', stand, look: towards(look, c, 0.05), text: `Stand in the corner with the dot. Point at ${cornerText(sideOf(stand, c, look))}.` };
  }

  function push(list: Shot[], s: Shot | null) { if (s) list.push(s); }

  /** Close to the wall at `at` (0..1 along it), facing it. */
  function closeUp(a: Point, b: Point, at: number): Shot | null {
    const n = inward(poly, a, b);
    if (!n) return null;
    const on: Point = [a[0] + (b[0] - a[0]) * at, a[1] + (b[1] - a[1]) * at];
    const far = hit(poly, on, n);
    const depth = far ? distance(on, far) : CLOSE_UP * 2;
    const back = Math.min(CLOSE_UP, depth * 0.45);
    const stand: Point = [on[0] + n[0] * back, on[1] + n[1] * back];
    if (!pointInPolygon(stand, poly)) return null;
    return { kind: 'closeup', stand, look: [on[0] + n[0] * 0.05, on[1] + n[1] * 0.05], text: CLOSE_UP_TEXT };
  }

  /** Back to the middle of the wall, facing the wall across the room. */
  function across(a: Point, b: Point): Shot | null {
    const n = inward(poly, a, b);
    if (!n) return null;
    const m: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const far = hit(poly, m, n);
    if (!far || distance(m, far) < 1.5) return null; // too close across to be worth it
    const stand: Point = [m[0] + n[0] * STAND_IN, m[1] + n[1] * STAND_IN];
    if (!pointInPolygon(stand, poly)) return null;
    return { kind: 'wall', stand, look: [far[0] - n[0] * 0.05, far[1] - n[1] * 0.05], text: ACROSS_TEXT };
  }
}

/** A photo the owner adds to a room: stand anywhere (the dot is the middle), no arrow. */
export function extraShot(room: Pick<LayoutRoom, 'polygon'>): Shot {
  const c = polygonCentroid(room.polygon as Point[]);
  return { kind: 'extra', stand: c, look: c, text: EXTRA_TEXT };
}

export const WALK_WALL_TEXT = 'Stand where you stood in Lumen and take a photo of this wall, from one corner to the other.';

/** A photo of the wall you tapped while walking (docs/WALK.md "Fix a wall from inside"): from where you stood, at that spot. */
export function walkWallShot(stand: Point, look: Point): Shot {
  return { kind: 'wall', stand: [stand[0], stand[1]], look: [look[0], look[1]], text: WALK_WALL_TEXT };
}

/** A room's shots with `extras` added photos on the end, never more than `cap` in all (the planned ones kept). */
export function withExtras(planned: Shot[], extras: number, room: Pick<LayoutRoom, 'polygon'>, cap = MAX_SHOTS_PER_ROOM): Shot[] {
  const n = Math.max(0, Math.min(extras, cap - planned.length));
  return n ? [...planned, ...Array.from({ length: n }, () => extraShot(room))] : planned;
}

/**
 * How many added photos room `room` already has in `taken` (keys `room:shot`, e.g. saved by the phone before a
 * reload): every shot index past the planned ones counts up to the highest one taken.
 */
export function extrasTaken(keys: Iterable<string>, room: number, planned: number): number {
  let top = -1;
  for (const k of keys) {
    const [r, s] = k.split(':').map(Number);
    if (r === room && Number.isInteger(s) && s! > top) top = s!;
  }
  return Math.max(0, top + 1 - planned);
}

/** The photo ids of room `room` in shot order, the added ones last (what its room read gets). */
export function roomPhotoIds(taken: Record<string, { photoId: string } | undefined>, room: number, count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) { const id = taken[`${room}:${i}`]?.photoId; if (id) out.push(id); }
  return out;
}

/**
 * The shot after `at` in a room of `count` shots (`planned` of them from the plan), or null for the next room.
 * Added photos already taken are passed over; `resume` (an added photo was taken from the middle of the room)
 * goes back to where the owner was.
 */
export function nextShot(at: number, count: number, planned: number, has: (i: number) => boolean, resume: number | null = null): number | null {
  if (resume !== null && resume < count && resume !== at) return resume;
  for (let i = at + 1; i < count; i++) if (i < planned || !has(i)) return i;
  return null;
}

/**
 * The shot before `at` (Back in the tour): the one before it in the room, or at a room's first shot the last shot of
 * the room before. `count(room)` is how many shots that room has now (added ones included). Null at the very first.
 */
export function prevShot(at: { room: number; shot: number }, count: (room: number) => number): { room: number; shot: number } | null {
  if (at.shot > 0) return { room: at.room, shot: at.shot - 1 };
  for (let r = at.room - 1; r >= 0; r--) {
    const n = count(r);
    if (n > 0) return { room: r, shot: n - 1 };
  }
  return null;
}

/**
 * Which photo is on which shot of a room, as one string. The same string means the same photos: a room the owner
 * only looked back at is not sent to be read again (no new AI read).
 */
export function photoSignature(byShot: readonly (string | undefined)[]): string {
  const out: string[] = [];
  for (let i = 0; i < byShot.length; i++) { const id = byShot[i]; if (id) out.push(`${i}=${id}`); }
  return out.join('|');
}

/**
 * Where `n` chosen photos go ("Choose several photos"): this shot first (`at`, taking the place of its photo), then
 * the empty shots after it in order, then new added shots on the end, never past `cap` shots in the room. `count`:
 * the room's shots now. `dropped`: how many did not fit.
 */
export function fillSlots(at: number, count: number, has: (i: number) => boolean, n: number, cap = MAX_SHOTS_PER_ROOM): { slots: number[]; dropped: number } {
  const slots: number[] = [];
  if (n <= 0) return { slots, dropped: 0 };
  if (at < Math.max(count, 1) && at < cap) slots.push(at);
  for (let i = at + 1; i < count && slots.length < n; i++) if (!has(i)) slots.push(i);
  for (let i = Math.max(count, at + 1); i < cap && slots.length < n; i++) slots.push(i);
  return { slots, dropped: n - slots.length };
}

/** True when one more photo can be added to a room that has `count` shots now. */
export const canAddPhoto = (count: number, cap = MAX_SHOTS_PER_ROOM) => count < cap;

export type RoomShots = { roomId: string; shots: Shot[] };

/** Shots for every room, doorways and missing lamps worked out from the layout, cut to `max` photos in all. */
export function planTour(layout: HomeLayout, max = MAX_PHOTOS): RoomShots[] {
  const out: RoomShots[] = [];
  let left = max;
  for (const room of layout.rooms) {
    if (left <= 0) break;
    const hasLamp = layout.fixtures.some((f) => f.roomId === room.id);
    const shots = planShots(room, { doorway: doorwayFor(layout, room), ceiling: !hasLamp }).slice(0, left);
    left -= shots.length;
    if (shots.length) out.push({ roomId: room.id, shots });
  }
  return out;
}

/**
 * "Retake photos of this room" (docs/LAYOUT-IMPORT.md "Retake one room"): a tour of just that room with as many
 * photos as one room read takes (`max`, the API's photosPerRoomRead, and never more than PLANNED_SHOTS_PER_ROOM): the
 * doorway, every corner, close-ups and across-the-room photos of the walls, then the ceiling, so the lamps are seen too. Empty when the room is not in the layout.
 */
export function planRoomTour(layout: HomeLayout, roomId: string, max: number): RoomShots[] {
  const room = layout.rooms.find((r) => r.id === roomId);
  const total = Math.min(PLANNED_SHOTS_PER_ROOM, Math.max(1, Math.floor(max)));
  if (!room) return [];
  const shots = planShots(room, { doorway: doorwayFor(layout, room), ceiling: true, walls: Math.max(1, total - 1) }).slice(0, total);
  return shots.length ? [{ roomId, shots }] : [];
}

/** Degrees, clockwise from plan "right", of the arrow from `stand` to `look` (for drawing). */
export const headingDeg = (s: Shot) => (Math.atan2(s.look[1] - s.stand[1], s.look[0] - s.stand[0]) * 180) / Math.PI;

/** The longest shot text the API takes (RoomShotInfo.text). */
const SHOT_TEXT_CHARS = 200;

/** `text` cut to `max` characters at the last space, with "…" (never cut mid-word when it can be helped). */
export function cutText(text: string, max = SHOT_TEXT_CHARS): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max - 1);
  const sp = head.lastIndexOf(' ');
  return `${(sp > max / 2 ? head.slice(0, sp) : head).trimEnd()}…`;
}

/**
 * One of Lumen's "take these photos" asks as a shot (docs/ROOM-PHOTOS.md "Pure logic"). With a wall: stand 1 m in
 * from the wall's middle and look at it; with a corner: stand 1 m from the corner along its bisector and look at
 * it; the ceiling, the floor or neither: the middle of the room, as an added photo. Wall i runs from corner i to
 * corner i + 1 (0-based). The words are Lumen's own.
 */
export function missingShot(room: Pick<LayoutRoom, 'polygon'>, item: Pick<RoomMissingPhoto, 'text' | 'kind' | 'wall' | 'corner'>): Shot {
  const poly = room.polygon as Point[];
  const c = polygonCentroid(poly);
  const text = cutText(item.text);
  const n = poly.length;
  const inside = (p: Point) => pointInPolygon(p, poly);
  const middle: Shot = { kind: 'extra', stand: c, look: c, text };
  if (n < 3 || item.kind === 'ceiling' || item.kind === 'floor') return middle;
  if (item.wall !== null && item.wall >= 0 && item.wall < n) {
    const a = poly[item.wall]!, b = poly[(item.wall + 1) % n]!;
    const len = distance(a, b);
    if (len > 0) {
      const m: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
      if (!inside([m[0] + nx * 0.05, m[1] + ny * 0.05])) { nx = -nx; ny = -ny; }
      const far = hit(poly, m, [nx, ny]);
      const back = Math.min(CLOSE_UP, far ? distance(m, far) * 0.45 : CLOSE_UP);
      const stand: Point = [m[0] + nx * back, m[1] + ny * back];
      if (inside(stand)) return { kind: 'extra', stand, look: [m[0] + nx * 0.05, m[1] + ny * 0.05], text };
    }
  }
  if (item.corner !== null && item.corner >= 0 && item.corner < n) {
    const q = poly[item.corner]!;
    const p = poly[(item.corner - 1 + n) % n]!, r = poly[(item.corner + 1) % n]!;
    const u = unitOf(q, p), v = unitOf(q, r);
    let bx = u[0] + v[0], by = u[1] + v[1];
    const bl = Math.hypot(bx, by);
    if (bl > 1e-9) { bx /= bl; by /= bl; } else { bx = -u[1]; by = u[0]; }
    for (const s of [1, -1]) {
      const stand: Point = [q[0] + bx * s * CLOSE_UP, q[1] + by * s * CLOSE_UP];
      if (inside(stand)) return { kind: 'extra', stand, look: towards(q, stand, 0.05), text };
    }
    const near = towards(q, c, STAND_IN);
    if (inside(near)) return { kind: 'extra', stand: near, look: q, text };
  }
  return middle;
}

function unitOf(from: Point, to: Point): Point {
  const d = distance(from, to);
  return d ? [(to[0] - from[0]) / d, (to[1] - from[1]) / d] : [0, 0];
}

/** "Replace" on the phone: the photo's own shot again, "Take this photo again: …"; a photo with no shot gets the added-photo words. */
export function againShot(photo: Pick<RoomPhoto, 'shot' | 'ask'>, room: Pick<LayoutRoom, 'polygon'>): Shot {
  const base = extraShot(room);
  const s = photo.shot;
  const words = s?.text || photo.ask || '';
  const text = cutText(words ? `Take this photo again: ${words}` : `Take this photo again. ${EXTRA_TEXT}`);
  if (s?.stand && s.look) return { kind: 'extra', stand: [s.stand[0], s.stand[1]], look: [s.look[0], s.look[1]], text };
  return { ...base, text };
}
