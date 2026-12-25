/**
 * Where the camera stands to photograph a room (docs/LOOK.md "Photographs"): as a photographer would, in a corner or a
 * doorway at about eye height, looking over the room. Every spot is tried with a coarse picture of plain blocks; the one
 * that shows most of the room, its lamps and its furniture wins, never one with something right in front. Pure.
 */
import type { HomeLayout } from '../../../shared/contract';
import { pointInPolygon } from './layout-edit';
import { cast, LAMP_ID, lampPoint, photoWorld, sees, type P3, type PhotoWorld } from './photo-rays';

/**
 * `yaw` and `pitch` as the walk's camera: -z at 0, turning left; radians. `fov`: up and down, degrees. `shift`: how far the picture
 * slides up (+) or down (-) behind a level lens, in half pictures: it looks down at a room without tilting, so what stands upright
 * stands upright in the picture, as with an architect's camera.
 */
export type PhotoSpot = { pos: P3; yaw: number; pitch: number; fov: number; shift?: number };

/** Every photograph is this shape, wide to high. */
export const PHOTO_ASPECT = 1.5;
const DEG = Math.PI / 180;
const EYE = 1.45;
/** Nothing stands nearer than this in the middle of a picture, m. */
export const NEAREST = 0.6;
const FOVS = [42, 49, 57], NEAR_FOVS = [34, 40, 46], SHIFTS = [-0.14, -0.36], NEAR_SHIFTS = [-0.3, -0.56], LAMP_SHIFTS = [0.46, 0.24, 0, -0.2];
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** The line of sight through a point of the picture (-1..1 across, -1..1 up). */
export function pictureRay(s: PhotoSpot, u: number, v: number): P3 {
  const ty = Math.tan((s.fov * DEG) / 2), x = u * ty * PHOTO_ASPECT, y = (v + (s.shift ?? 0)) * ty;
  const sp = Math.sin(s.pitch), cp = Math.cos(s.pitch), sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
  // The camera's own axes: right, up and forward.
  const vx = x * cy + y * sp * sy - cp * sy, vy = y * cp + sp, vz = -x * sy + y * sp * cy - cp * cy;
  const l = Math.hypot(vx, vy, vz);
  return [vx / l, vy / l, vz / l];
}

/** Where a point lies in the picture (-1..1 both ways), or null when it is behind the camera. */
export function inPicture(s: PhotoSpot, p: P3): { u: number; v: number } | null {
  const dx = p[0] - s.pos[0], dy = p[1] - s.pos[1], dz = p[2] - s.pos[2];
  const sp = Math.sin(s.pitch), cp = Math.cos(s.pitch), sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
  const f = dx * -sy * cp + dy * sp + dz * -cy * cp;
  if (f < 0.05) return null;
  const r = dx * cy - dz * sy, u = dx * sp * sy + dy * cp + dz * sp * cy, ty = Math.tan((s.fov * DEG) / 2);
  return { u: r / f / (ty * PHOTO_ASPECT), v: u / f / ty - (s.shift ?? 0) };
}

/** The piece that makes a room that room: its picture is of this. */
const MAIN: Record<string, readonly string[]> = {
  living_room: ['sofa'], dining: ['dining_table'], kitchen: ['stove', 'cooker', 'counter'], bedroom: ['bed'], kids_bedroom: ['bed'], office: ['desk'], bathroom: ['bathtub', 'shower', 'sink'],
  hallway: ['bench', 'cabinet', 'wardrobe'],
};
/**
 * What a picture is of: the whole room, its lamps, the place to read, the television, the sofa seen from its front, the place to work, the table,
 * another piece than the one that makes the room (`other`: the sink beside the bath, the shelf in the office), or the room seen the other way (`across`).
 */
export type Subject = 'room' | 'lamps' | 'seat' | 'screen' | 'sofa' | 'desk' | 'table' | 'other' | 'across';
/** What `other` may be, the best first. */
const OTHER: readonly string[] = ['bookshelf', 'sink', 'island', 'nightstand', 'cabinet', 'armchair', 'coffee_table', 'plant'];
const SUBJECT: Partial<Record<Subject, readonly string[]>> = { seat: ['armchair', 'bed'], screen: ['tv'], sofa: ['sofa'], desk: ['desk', 'counter'], table: ['dining_table'] };
/** The pieces of such a picture, by their number in the layout; none when the room has none. */
export function subjectPieces(l: HomeLayout, roomId: string, of: Subject): Set<number> {
  const main = of === 'other' ? mainPieces(l, roomId) : null;
  for (const kind of main ? OTHER : SUBJECT[of] ?? []) { const all = l.furniture.flatMap((f, i) => (f.roomId === roomId && f.kind === kind && !main?.has(i) ? [i] : [])); if (all.length) return new Set([all[0]!]); }
  return new Set();
}

/** Those pieces, by their number in the layout. */
export function mainPieces(l: HomeLayout, roomId: string): Set<number> {
  const kinds = MAIN[l.rooms.find((r) => r.id === roomId)?.archetype ?? ''] ?? [];
  const of = (k: string) => l.furniture.flatMap((f, i) => (f.roomId === roomId && f.kind === k ? [i] : []));
  return new Set(kinds.map(of).find((x) => x.length) ?? []);
}

/** What else counts: big plain fronts nobody wants a picture of (`dull`: a fridge, a wardrobe), what lies outside the room (`out`), and that the main piece stands on the floor in full view (`whole`). */
export type Taste = { dull?: ReadonlySet<number>; out?: (x: number, z: number) => boolean; whole?: boolean; /** The piece is seen from near by. */ close?: boolean; /** How much its lamps in the picture count: a room's card is there to work them. */ lamps?: number };
/** How good a picture is; -Infinity for one with something right in front. Higher is better. */
export function scoreSpot(w: PhotoWorld, s: PhotoSpot, lamps: readonly P3[], roomId: string, cols = 12, rows = 8, main: ReadonlySet<number> = new Set(), ofLamps = false, taste: Taste = {}): number {
  const seen = new Map<string, number>(), middle = new Map<string, number>(), tall = new Map<string, number>(), own = new Set<string>();
  let depth = 0, windows = 0, floor = 0, near = 0, shade = 0, mid = 0, star = 0, other = 0, beside = 0, slabs = 0, dull = 0, away = 0, side = 0;
  const all = cols * rows;
  const edge = [0, 0];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const u = ((i + 0.5) / cols) * 2 - 1, v = ((j + 0.5) / rows) * 2 - 1;
    const ray = pictureRay(s, u, v), h = cast(w, s.pos, ray, 14, true);
    if ((i === 0 || i === cols - 1) && h.t < 1.9 && h.what !== 'floor' && h.what !== 'ceiling') edge[i ? 1 : 0]!++;
    if (h.t < NEAREST && Math.abs(u) < 0.8 && Math.abs(v) < 0.8) return -Infinity;
    depth += Math.min(h.t, 7);
    if (h.what === 'thing' && taste.dull?.has(h.id)) dull++;
    if (taste.out && h.what !== 'window' && h.what !== 'out' && taste.out(s.pos[0] + ray[0] * (h.t - 0.12), s.pos[2] + ray[2] * (h.t - 0.12))) away++;
    const central = Math.abs(u) < 0.6 && Math.abs(v) < 0.65;
    if (central) mid++;
    if (h.what === 'window') windows++;
    else if (h.what === 'floor') floor++;
    else if (h.what === 'wall' || h.what === 'thing') {
      const k = `${h.what}${h.id}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      if (central && h.what === 'wall') middle.set(k, (middle.get(k) ?? 0) + 1);
      if (central && h.what === 'thing' && s.pos[1] + ray[1] * h.t > 1.1) tall.set(k, (tall.get(k) ?? 0) + 1);
      if (h.roomId === roomId) own.add(k);
      else if (h.what === 'thing' && h.roomId) other++;
      if (h.what === 'thing' && main.has(h.id) && Math.abs(u) < 0.7) star++;
      if (h.what === 'thing' && h.t < 1.5) near++;
      if (h.what === 'thing' && h.t < 0.9) side++;
      if (h.what === 'wall' && h.t < 1.3) beside++;
      if (h.id >= LAMP_ID && h.t < 2.6) shade++;
    }
  }
  for (const n of edge) if (n > 0.6 * rows) slabs++;
  // A lamp cut in two by the edge of the picture is worse than none.
  const cut = ofLamps ? 0 : lamps.filter((p) => { const q = inPicture(s, p); return q && Math.max(Math.abs(q.u), Math.abs(q.v)) > 0.84 && Math.abs(q.u) < 1.08 && Math.abs(q.v) < 1.12 && sees(w, s.pos, p); }).length;
  let things = 0, pieces = 0, wall = 0;
  for (const [k, n] of seen) {
    // The room's own things make it that room; what stands in the next one is only a view.
    if (k.startsWith('thing')) { things += (own.has(k) ? 1 : 0.35) * (n / all); if (n / all > 0.012) pieces += own.has(k) ? 1 : 0.2; }
    else wall = Math.max(wall, n / all);
  }
  const lit = lamps.filter((p) => { const q = inPicture(s, p); return q && Math.abs(q.u) < 0.94 && Math.abs(q.v) < (ofLamps ? 0.6 : taste.lamps ? 0.84 : 0.94) && sees(w, s.pos, p); }).length; // a picture of a lamp has all of it
  const share = windows / all, bare = Math.max(0, ...middle.values()) / Math.max(1, mid), bulk = Math.max(0, ...tall.values()) / Math.max(1, mid);
  // The main piece stands whole in the picture, not cut off at its edge: its top corners are all in it.
  let corners = 0, inside = 0;
  if (main.size) for (const b of w.blocks) if (b.what === 'thing' && main.has(b.id)) for (const i of [-1, 1]) for (const j of [-1, 1]) for (const y of taste.whole ? [b.y0, b.y1] : [b.y1]) {
    corners++;
    const q = inPicture(s, [b.x + b.ax[0] * b.hw * i + b.az[0] * b.hd * j, y, b.z + b.ax[1] * b.hw * i + b.az[1] * b.hd * j]);
    if (q && Math.abs(q.u) < 0.95 && Math.abs(q.v) < 0.95) inside++;
  }
  return (corners ? (taste.whole ? 3 : 2) * (inside / corners) : 0) + (main.size ? (taste.close ? 5 * clamp(star / all / 0.3) : 2.6 * clamp(star / all / 0.13)) - 1.4 * clamp((other / all - 0.02) / 0.1) : ofLamps ? -2 * clamp((other / all - 0.02) / 0.1) : 0)
    + 1.1 * clamp(depth / all / 4)
    + 1.0 * (1 - clamp(Math.abs(things - 0.34) / 0.34))
    + 1.1 * Math.min(pieces, 5) / 5
    + 0.7 * clamp(share / 0.05) - 1.2 * clamp((share - 0.3) / 0.3)
    + (ofLamps ? 5 : taste.lamps ?? 1.1) * (lamps.length ? lit / Math.min(lamps.length, 4) : 0)
    + 0.4 * (1 - clamp(Math.abs(floor / all - 0.24) / 0.24))
    - (taste.close ? 0.4 : 1) * (2.4 * clamp((wall - 0.42) / 0.4)) // (what hangs or stands at a wall has that wall behind it)
    - (taste.close ? 0.4 : 1) * 2 * clamp((bare - 0.35) / 0.2) // nobody frames a bare wall
    - 1.6 * clamp((bulk - 0.12) / 0.2) // nor the side of a fridge: what stands above the worktops, in the middle
    - (taste.close ? 0 : 2) * clamp((near / all - 0.16) / 0.3)
    - 2.6 * clamp((beside / all - 0.015) / 0.12) // a door frame may stand at the edge, not a slab of wall
    - (slabs === 1 ? 0.9 : 0) - 0.7 * cut // one side of the picture is only a wall or the end of a cupboard
    - 1.6 * clamp(shade / all / 0.05)
    - (taste.whole ? 4 : 0) * clamp(side / all / 0.04) // the end of a shelf right beside the camera is only a strip of brown
    - 3 * clamp((dull / all - 0.05) / 0.12)
    - 9 * clamp((away / all - 0.08) / 0.3) // a picture of one room, not of the one behind it
    - 0.5 * (s.fov - 42) / 14; // a wide lens stretches what stands at its edges
}

/**
 * A hallway is too narrow to be seen from a corner: only a slab of wall and the end of a coat would show. Its picture is
 * taken straight down it instead, at what stands at its end. For its lamps: from further back, and looking less far down.
 */
function downTheHall(w: PhotoWorld, layout: HomeLayout, main: ReadonlySet<number>, inside: (x: number, z: number) => boolean, lamps: readonly P3[], ofLamps: boolean): PhotoSpot | null {
  let best: PhotoSpot | null = null, most = 0;
  for (const i of main) {
    const f = layout.furniture[i]!, [x, , z] = f.position, turn = ((f.rotation || 0) * Math.PI) / 180;
    for (const way of [0, 90, 180, 270]) for (const far of ofLamps ? [3.7, 3.3, 2.9] : [2.6, 3, 2.3]) {
      const a = turn + way * DEG, at = (d: number) => [x + Math.sin(a) * d, z + Math.cos(a) * d] as const, [px, pz] = at(far);
      // All of the way from the piece to the camera, and a step on either side of you, is hallway.
      if (![0.5, 1, 1.5, 2, 2.5, far].every((d) => inside(...at(Math.min(d, far)))) || ![-0.35, 0.35].every((d) => inside(px + Math.cos(a) * d, pz - Math.sin(a) * d))) continue;
      const s: PhotoSpot = { pos: [px, EYE, pz], yaw: a, pitch: 0, shift: ofLamps ? 0.12 : -0.42, fov: ofLamps ? 57 : 49 };
      if (ofLamps && !lamps.some((p) => { const q = inPicture(s, p); return q && Math.abs(q.u) < 0.94 && Math.abs(q.v) < 0.94 && sees(w, s.pos, p); })) continue;
      let star = 0;
      for (let u = -0.95; u < 1; u += 0.1) for (let v = -0.95; v < 1; v += 0.1) {
        const h = cast(w, s.pos, pictureRay(s, u, v), 14, true);
        if (h.t < NEAREST && Math.abs(u) < 0.8 && Math.abs(v) < 0.8) { star = -Infinity; break; }
        if (h.what === 'thing' && main.has(h.id)) star++;
      }
      // The first distance that does is kept, unless another shows clearly more.
      if (star > 1.35 * most) { best = s; most = star; }
    }
  }
  return best;
}

/** The best spot for a room; null for one without a shape. `of`: what the picture is of, whatever else stands there. `from`: the room's own spot, which a picture `across` looks away from, and `other` keeps clear of. */
export function photoSpot(layout: HomeLayout, roomId: string, world: PhotoWorld = photoWorld(layout), of: Subject = 'room', from: PhotoSpot | null = null): PhotoSpot | null {
  const steps = photoSpotSteps(layout, roomId, world, of, from);
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}
/** The same a little at a time, so that choosing it never holds up a step you take (ui/look/photos.ts). */
export function* photoSpotSteps(layout: HomeLayout, roomId: string, world: PhotoWorld, of: Subject = 'room', from: PhotoSpot | null = null): Generator<void, PhotoSpot | null> {
  const room = layout.rooms.find((r) => r.id === roomId);
  const ring = room?.polygon.filter((p) => p.every(Number.isFinite)) ?? [];
  if (!room || ring.length < 3) return null;
  const ofLamps = of === 'lamps', piece = subjectPieces(layout, roomId, of);
  const all = layout.fixtures.filter((f) => f.roomId === roomId).map((f) => lampPoint(f, world.top));
  // Of one piece: nearer, and with the lamp beside it.
  const at = [...piece].map((i) => layout.furniture[i]!.position)[0], off = (p: P3) => Math.hypot(p[0] - at![0], p[2] - at![2]);
  const lamps = at ? [...all].sort((a, b) => off(a) - off(b)).slice(0, 1) : all, fovs = at ? NEAR_FOVS : FOVS;
  const main = ofLamps || of === 'across' ? new Set<number>() : piece.size ? piece : mainPieces(layout, roomId), star = [...main].map((i) => layout.furniture[i]!.position);
  const inside = (x: number, z: number) => pointInPolygon([x, z], ring);
  if (room.archetype === 'hallway' && of !== 'across') {
    const s = downTheHall(world, layout, mainPieces(layout, roomId), inside, lamps, ofLamps);
    if (s) return s;
  }
  const things = layout.furniture.filter((f) => f.roomId === roomId).map((f) => f.position);
  const mid = (pts: readonly (readonly number[])[], k: number) => pts.reduce((a, p) => a + p[k]!, 0) / pts.length;
  const heart: [number, number] = things.length ? [(mid(ring, 0) + mid(things, 0)) / 2, (mid(ring, 1) + mid(things, 2)) / 2] : [mid(ring, 0), mid(ring, 1)];
  const spots: [number, number][] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p = ring[i]!, a = ring[(i + n - 1) % n]!, b = ring[(i + 1) % n]!;
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]) || 1, lb = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const ux = (a[0] - p[0]) / la, uz = (a[1] - p[1]) / la, vx = (b[0] - p[0]) / lb, vz = (b[1] - p[1]) / lb;
    // In the corner, clear of both walls; and in the middle of the wall that starts here.
    for (const d of [0.38, 0.75]) spots.push([p[0] + (ux + vx) * d, p[1] + (uz + vz) * d]);
    // Of the whole room also a step along either wall: past the side of a shelf that stands beside the corner.
    if (of === 'room') for (const [d, e] of [[0.38, 0.62], [0.62, 0.38]] as const) spots.push([p[0] + ux * d + vx * e, p[1] + uz * d + vz * e]);
    for (const t of [0.3, 0.5, 0.7]) for (const s of [1, -1]) spots.push([p[0] + vx * lb * t - vz * s * 0.36, p[1] + vz * lb * t + vx * s * 0.36]);
  }
  // Of one more piece: from a step or two before it, wherever that is.
  if (of === 'other' && at) for (const d of [1.35, 1.75]) for (let a = 0; a < 360; a += 45) spots.push([at[0] + Math.sin(a * DEG) * d, at[2] + Math.cos(a * DEG) * d]);
  const free = spots.filter(([x, z]) => inside(x, z));
  // In a doorway, a step outside the room: small rooms fit in the picture only from there.
  for (const w of layout.walls) {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1, ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len;
    for (const o of w.openings ?? []) {
      if (o.kind !== 'door') continue;
      const x = w.a[0] + ux * o.at, z = w.a[1] + uz * o.at;
      for (const s of [1, -1]) if (inside(x - uz * s * 0.4, z + ux * s * 0.4) && layout.rooms.some((r) => r.id !== roomId && pointInPolygon([x + uz * s * 0.4, z - ux * s * 0.4], r.polygon))) {
        free.push([x, z], [x + uz * s * 0.3, z - ux * s * 0.3]);
      }
    }
  }
  const taste: Taste = {
    dull: new Set(layout.furniture.flatMap((f, i) => (f.kind === 'fridge' || f.kind === 'wardrobe' ? [i] : []))),
    out: of === 'across' || of === 'other' ? (x, z) => !inside(x, z) : undefined, whole: of === 'room', close: of === 'other', lamps: of === 'room' ? 6 : of === 'across' ? 2 : undefined,
  };
  // The sofa is seen from where one would sit down in it, not from behind its back.
  const sofa = of === 'sofa' || of === 'room' ? layout.furniture[[...main].find((i) => layout.furniture[i]!.kind === 'sofa') ?? -1] : undefined, turned = ((sofa?.rotation ?? 0) * Math.PI) / 180;
  const behind = (p: P3) => (sofa && (p[0] - sofa.position[0]) * Math.sin(turned) + (p[2] - sofa.position[2]) * Math.cos(turned) < 0.8 ? 5 : 0);
  /** Seen the other way: the further it turns from the room's own picture, the better. One more piece: not from the very same place. */
  const again = ({ yaw, pos }: PhotoSpot) => (!from ? 0 : of === 'across' ? 4 * clamp(Math.cos(yaw - from.yaw) / 0.8) : Math.hypot(pos[0] - from.pos[0], pos[2] - from.pos[2]) < 0.9 && Math.cos(yaw - from.yaw) > 0.8 ? 1.5 : 0);
  const tries: { s: PhotoSpot; score: number }[] = [];
  for (const [x, z] of free) {
    const pos: P3 = [x, EYE, z];
    const to = Math.atan2(-(heart[0] - x), -(heart[1] - z));
    const aims = ofLamps && lamps.length ? [to, ...lamps.map((p) => Math.atan2(-(p[0] - x), -(p[2] - z)))] : star.length ? [to, Math.atan2(-(mid(star, 0) - x), -(mid(star, 2) - z))] : [to];
    for (const to of aims) for (const turn of [0, -14, 14, -28, 28, -42, 42]) for (const fov of fovs) for (const shift of ofLamps ? LAMP_SHIFTS : at ? NEAR_SHIFTS : SHIFTS) {
      const s: PhotoSpot = { pos, yaw: to + turn * DEG, pitch: 0, shift, fov };
      const score = scoreSpot(world, s, lamps, roomId, 12, 8, main, ofLamps, taste) - behind(pos) - again(s);
      if (score > -Infinity) tries.push({ s, score });
    }
    yield;
  }
  tries.sort((a, b) => b.score - a.score);
  let best: { s: PhotoSpot; score: number } | null = null;
  for (const t of tries.slice(0, 12)) {
    const score = scoreSpot(world, t.s, lamps, roomId, 24, 16, main, ofLamps, taste) - behind(t.s.pos) - again(t.s);
    if (score > (best?.score ?? -Infinity)) best = { s: t.s, score };
    yield;
  }
  return best?.s ?? null;
}
