/**
 * Where to stand and which way to point for the photo tour (docs/LAYOUT-IMPORT.md, step 3). Pure: a
 * room's outline in, a short list of shots out, each with a "stand here" point, a point to aim at
 * and one plain sentence.
 *
 * - 2 to 4 shots per room by size, from the doorway first when there is one, then corners spread
 *   around the room, each aimed at the corner farthest from it.
 * - One more of the ceiling when the room has no lamps yet.
 */
import type { HomeLayout, LayoutRoom } from '../../../shared/contract';
import { archetypeLabel } from './catalog';
import { distance, pointInPolygon, pointOnWall, polygonArea, polygonCentroid, wallLength, type Point } from './layout-edit';

export type ShotKind = 'doorway' | 'corner' | 'ceiling';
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
export const STAND_IN = 0.4;
/** Rooms below this floor area get 2 shots, below LARGE 3, else 4 (m²). */
export const SMALL_ROOM = 6;
export const LARGE_ROOM = 20;
/** At most this many photos in one scan (the API's photosPerScan). */
export const MAX_PHOTOS = 60;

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

/** The door into this room: a point just inside it, or null when no door is on its outline. */
export function doorwayFor(layout: HomeLayout, room: LayoutRoom): Point | null {
  const c = polygonCentroid(room.polygon);
  let best: { p: Point; d: number } | null = null;
  layout.walls.forEach((w) => {
    if (wallLength(w) < 0.1) return;
    for (const o of w.openings ?? []) {
      if (o.kind !== 'door') continue;
      const at = pointOnWall(w, o.at);
      const near = edgeDistance(at, room.polygon) <= (w.thickness ?? 0.12) / 2 + 0.15;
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

/** How many wall photos a room of this floor area gets. */
export const shotCount = (area: number) => (area < SMALL_ROOM ? 2 : area < LARGE_ROOM ? 3 : 4);

/**
 * The shots for one room. `doorway`: a point just inside its door (see doorwayFor). `ceiling`: add a
 * photo of the ceiling (when the room has no lamps yet). `walls`: how many wall photos to aim for (one
 * per corner at most); by default from the room's size.
 */
export function planShots(room: Pick<LayoutRoom, 'name' | 'archetype' | 'polygon'>, opts: { doorway?: Point | null; ceiling?: boolean; walls?: number } = {}): Shot[] {
  const poly = room.polygon as Point[];
  if (poly.length < 3) return [];
  const cs = corners(poly);
  const c = polygonCentroid(poly);
  const word = roomWord(room);
  const want = opts.walls ?? shotCount(polygonArea(poly));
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
  if (opts.ceiling) {
    shots.push({ kind: 'ceiling', stand: c, look: c, text: `Stand in the middle of ${word}. Point the phone up at the ceiling.` });
  }
  return shots;

  function cornerShot(corner: Point): Shot {
    const stand = towards(corner, c, STAND_IN);
    const look = farthest(corner, corner);
    return { kind: 'corner', stand, look: towards(look, c, 0.05), text: `Stand in the corner with the dot. Point at ${cornerText(sideOf(stand, c, look))}.` };
  }
}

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

/** The API's most shots for one room on the phone (api/src/home_api/routes/pairing.py MAX_SHOTS_PER_ROOM). */
export const MAX_SHOTS_PER_ROOM = 8;

/**
 * "Retake photos of this room" (docs/LAYOUT-IMPORT.md "Retake one room"): a tour of just that room with as many
 * photos as one room read takes (`max`, the API's photosPerRoomRead): the doorway, every corner, then the
 * ceiling, so the lamps are seen too. Empty when the room is not in the layout.
 */
export function planRoomTour(layout: HomeLayout, roomId: string, max: number): RoomShots[] {
  const room = layout.rooms.find((r) => r.id === roomId);
  const total = Math.min(MAX_SHOTS_PER_ROOM, Math.max(1, Math.floor(max)));
  if (!room) return [];
  const shots = planShots(room, { doorway: doorwayFor(layout, room), ceiling: true, walls: Math.max(1, total - 1) }).slice(0, total);
  return shots.length ? [{ roomId, shots }] : [];
}

/** Degrees, clockwise from plan "right", of the arrow from `stand` to `look` (for drawing). */
export const headingDeg = (s: Shot) => (Math.atan2(s.look[1] - s.stand[1], s.look[0] - s.stand[0]) * 180) / Math.PI;
