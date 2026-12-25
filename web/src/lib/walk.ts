/**
 * Walking inside a room (docs/WALK.md): where you start, how far a step goes, what is in the way, how the mouse turns the view.
 * Pure, so vitest covers it; the engine (engine/index.ts) moves the camera with it.
 *
 * Plan coordinates are metres, x right and z down the plan (CONTRACT §5). The camera looks along
 * -z at yaw 0, and yaw turns it to the left (three.js rotation.y).
 */
import type { HomeLayout, LayoutRoom, Opening, Wall } from '../../../shared/contract';
import { defaultShade, furnitureParts } from './catalog';
import { distance, pointInPolygon, WALL_DEFAULTS, wallLength, type Point } from './layout-edit';


/** Half the width of a floor lamp's foot, m. */
const FLOOR_LAMP_FOOT = 0.16;

export const WALK = {
  /** Eyes above the floor, m. */
  eye: 1.6,
  /** How close the eye may come to a wall or a piece of furniture, m. */
  radius: 0.22,
  /** m/s walking, and with Shift or the stick pushed all the way. */
  speed: 1.4,
  run: 2.8,
  /** Turning with the arrow keys or Q and E, radians per second. */
  turn: 1.8,
  /** Looking up or down stops this far from level. */
  pitchMax: (80 * Math.PI) / 180,
  /** Radians the view turns per screen pixel of a drag (mouse or finger). */
  lookPerPx: 0.0032,
  /** Radians per pixel when the mouse just moves, no button held, with no pointer lock (the fallback): half a drag's, so the lamp you reach for meets the arrow. */
  hoverPerPx: 0.0016,
  /** Two taps on one room this close in time (ms) and in space (px) walk into it. */
  doubleMs: 400,
  doublePx: 30,
  /** With the pointer locked, a single move longer than this (px) is dropped: some browsers send one huge jump right after locking. */
  lockSpike: 400,
  /** With the mouse near an edge of the view it keeps turning: the band along each edge, a share of the width or height. */
  edgeBand: 0.12,
  /** Radians per second with the mouse right at the left or right edge, and at the top or bottom edge. */
  edgeTurn: 2.2,
  edgePitch: 1.1,
  /** Vertical field of view while walking, degrees. */
  fov: 70,
  /** Furniture lower than this is walked over (a rug). */
  stepOver: 0.15,
  /** Furniture that starts higher than this is walked under (a TV on the wall, a shelf, a mirror). */
  headroom: 0.5,
} as const;

/** A wall piece between doors: a line with a half thickness, square at its ends as it is drawn: past `a` and `b` by `past`, m (half its thickness at the wall's own ends, so corners meet; nothing at a door). */
export type Seg = { a: Point; b: Point; r: number; past: [number, number] };
/** A piece of furniture's footprint: centre, half width and depth, and its turn. */
export type Footprint = { c: Point; hw: number; hd: number; cos: number; sin: number };
export type WalkWorld = { segs: Seg[]; boxes: Footprint[]; rooms: LayoutRoom[] };
export type WalkInput = {
  forward: number; right: number; turn?: number; run?: boolean;
  /** A stick that turns the view (a game controller's): to the left and up, radians a second. */
  look?: readonly [yaw: number, pitch: number];
};

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const finiteP = (p: unknown): p is Point => Array.isArray(p) && finite(p[0]) && finite(p[1]);
const DEG = Math.PI / 180;
const halfThick = (w: Wall) => (finite(w.thickness) && w.thickness > 0 ? w.thickness : WALL_DEFAULTS.thickness) / 2;
const drawn = (rooms: readonly LayoutRoom[]) => rooms.filter((r) => r.polygon.filter(finiteP).length >= 3);

/** An outside wall is at least this thick, m: it is drawn as one too (engine/build.ts). */
export const OUTSIDE_WALL = 0.18;
/** The room behind a door begins at most this far from its wall, m. */
const BEHIND = 1;
/** Rooms whose door in an outside wall is one of glass, as to a balcony or a garden. */
const LIVED_IN = new Set<LayoutRoom['archetype']>(['living_room', 'kitchen', 'dining', 'bedroom', 'kids_bedroom', 'office']);

/** Whether there are walls all round a place: whichever way you go from it, straight on, one stops you. Corners that don't quite meet are shut. */
export function walledIn(walls: readonly Wall[], p: Point): boolean {
  for (let i = 0; i < 24; i++) {
    const dx = Math.cos((i * Math.PI) / 12 + 0.1), dz = Math.sin((i * Math.PI) / 12 + 0.1);
    if (!walls.some((w) => {
      const wx = w.b[0] - w.a[0], wz = w.b[1] - w.a[1], ax = w.a[0] - p[0], az = w.a[1] - p[1], cross = dx * wz - dz * wx;
      const along = (ax * dz - az * dx) / cross, spare = 0.15 / Math.hypot(wx, wz);
      return Math.abs(cross) > 1e-9 && (ax * wz - az * wx) / cross > 0 && along >= -spare && along <= 1 + spare;
    })) return false;
  }
  return true;
}

/** A wall's doors, left out what is not a door you could draw. */
export const doorsOf = (w: Wall): Opening[] => (w.openings ?? []).filter((o) => o.kind === 'door' && finite(o.at) && finite(o.width) && o.width > 0);

/** The walls as pieces between the doors; a door in `shut` is wall too. */
function wallPieces(walls: readonly Wall[], shut: { has(o: Opening): boolean }): Seg[] {
  const segs: Seg[] = [];
  for (const w of walls) {
    if (!finiteP(w.a) || !finiteP(w.b)) continue;
    const len = wallLength(w);
    if (len <= 1e-3) continue;
    const r = halfThick(w);
    const ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len;
    const doors = doorsOf(w).filter((o) => !shut.has(o))
      .map((o) => [Math.max(0, o.at - o.width / 2), Math.min(len, o.at + o.width / 2)] as const)
      .sort((p, q) => p[0] - q[0]);
    let from = 0;
    const piece = (t0: number, t1: number) => {
      if (t1 - t0 <= 1e-3) return;
      segs.push({ a: [w.a[0] + ux * t0, w.a[1] + uz * t0], b: [w.a[0] + ux * t1, w.a[1] + uz * t1], r, past: [t0 ? 0 : r, t1 === len ? r : 0] });
    };
    for (const [d0, d1] of doors) { piece(from, d0); from = Math.max(from, d1); }
    piece(from, len);
  }
  return segs;
}

/** How many parts the rooms fall into that you can't walk between: everywhere you can stand on a grid of 20 cm (coarser for a very large plan) that goes round the home as well. */
function parts(rooms: LayoutRoom[], segs: Seg[]): number {
  const polys = rooms.map((r) => r.polygon.filter(finiteP)), b = bbox([...segs.flatMap((s) => [s.a, s.b]), ...polys.flat()]);
  const w = b.x1 - b.x0 + 2, d = b.z1 - b.z0 + 2, grid = Math.max(0.2, Math.sqrt((w * d) / 1e4)), nx = Math.ceil(w / grid), nz = Math.ceil(d / grid);
  const at = (i: number): Point => [b.x0 - 1 + (i % nx) * grid, b.z0 - 1 + Math.floor(i / nx) * grid], walls = { segs, boxes: [], rooms };
  const part = new Int32Array(nx * nz); // 0: not been there yet; -1: no room for you
  let n = 0;
  const enter = (i: number) => !part[i] && (part[i] = isFree(walls, at(i)) ? n : -1) > 0;
  for (let i = 0; i < part.length; i++) {
    if (part[i]) continue;
    n++;
    const todo = enter(i) ? [i] : [];
    for (let k = todo.pop(); k !== undefined; k = todo.pop()) {
      const x = k % nx;
      todo.push(...[x ? k - 1 : -1, x < nx - 1 ? k + 1 : -1, k - nx, k + nx].filter((j) => j >= 0 && j < part.length && enter(j)));
    }
  }
  // A room is in the part most of it is in: an edge may run along the far side of its wall.
  return new Set(polys.map((poly) => {
    const votes = new Map<number, number>();
    part.forEach((k, i) => { if (k > 0 && pointInPolygon(at(i), poly)) votes.set(k, (votes.get(k) ?? 0) + 1); });
    return [...votes].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0;
  })).size;
}

/** What shuts a door that leads out of the home; null for one that doesn't: behind it is a room, or walls all round (a hall nobody drew as a room). */
function leadsOut(layout: HomeLayout, w: Wall, o: Opening): 'solid' | 'glass' | null {
  const len = wallLength(w), ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, r = halfThick(w), from = r + 0.2;
  const at = (side: number, along: number, d: number): Point => [w.a[0] + ux * (o.at + along) - uz * side * d, w.a[1] + uz * (o.at + along) + ux * side * d];
  const rooms = drawn(layout.rooms), behind = [1, -1].map((side) => {
    for (const along of [0, -o.width / 4, o.width / 4]) for (let d = from; d <= from + BEHIND; d += 0.2) {
      const room = rooms.find((q) => pointInPolygon(at(side, along, d), q.polygon));
      if (room) return room;
    }
    return walledIn(layout.walls, at(side, 0, from));
  });
  if (behind.every(Boolean)) return null;
  const room = behind.find((b): b is LayoutRoom => typeof b === 'object');
  return room && LIVED_IN.has(room.archetype) && 2 * r >= OUTSIDE_WALL ? 'glass' : 'solid';
}

const outOf = new WeakMap<HomeLayout, ReadonlyMap<Opening, 'solid' | 'glass'>>();

/**
 * The doors that lead out of the home (to the stairs, to a balcony nobody drew), and what shuts each: there is no floor
 * behind them, so they are shut while you walk. A solid one, as to the stairs; in an outside wall of a room you live in one
 * of glass, as to a balcony. None is shut when a room could then not be reached any more: a hall nobody drew, with a wall
 * missing, still leads from room to room. Worked out once for each layout.
 */
export function doorsOut(layout: HomeLayout): ReadonlyMap<Opening, 'solid' | 'glass'> {
  let out = outOf.get(layout);
  if (!out) {
    const walls = layout.walls.filter((w) => finiteP(w.a) && finiteP(w.b) && wallLength(w) > 1e-3), rooms = drawn(layout.rooms);
    out = new Map(walls.flatMap((w) => doorsOf(w).flatMap((o) => { const by = leadsOut(layout, w, o); return by ? [[o, by] as const] : []; })));
    if (out.size && parts(rooms, wallPieces(walls, out)) > parts(rooms, wallPieces(walls, new Set()))) out = new Map();
    outOf.set(layout, out);
  }
  return out;
}

/** What is in the way: wall pieces (doors cut out of them, but not one that leads out of the home; windows block) and furniture that stands on the floor, a dining table's chairs too. */
export function walkWorld(layout: HomeLayout): WalkWorld {
  const segs = wallPieces(layout.walls, doorsOut(layout));
  const boxes: Footprint[] = [];
  for (const f of layout.furniture) {
    const [x, y, z] = f.position ?? [NaN, 0, NaN];
    if (!finite(x) || !finite(z)) continue;
    const base = finite(y) ? y : 0;
    const a = (finite(f.rotation) ? f.rotation : 0) * DEG, cos = Math.cos(a), sin = Math.sin(a);
    for (const p of furnitureParts(f)) {
      if (![p.hw, p.hd, p.y1].every(finite) || p.y1 - p.y0 < WALK.stepOver || base + p.y0 > WALK.headroom) continue;
      boxes.push({ c: [x + p.x * cos + p.z * sin, z - p.x * sin + p.z * cos], hw: p.hw, hd: p.hd, cos, sin });
    }
  }
  // Floor lamps stand in the way too (a table lamp sits on furniture that already does): the wider of
  // the shade and the foot.
  for (const f of layout.fixtures) {
    if (f.kind !== 'floor_lamp') continue;
    const [x, , z] = f.position ?? [NaN, 0, NaN];
    if (!finite(x) || !finite(z)) continue;
    const shade = f.shade === undefined ? defaultShade('floor_lamp') : f.shade;
    const r = Math.max(FLOOR_LAMP_FOOT, finite(shade?.diameter) ? shade!.diameter / 2 : 0);
    boxes.push({ c: [x, z], hw: r, hd: r, cos: 1, sin: 0 });
  }
  return { segs, boxes, rooms: drawn(layout.rooms) };
}

/** The room you are standing in, or null between rooms (in a door, outside). */
export function walkRoomAt(world: WalkWorld, p: Point): string | null {
  for (const r of world.rooms) if (pointInPolygon(p, r.polygon)) return r.id;
  return null;
}

/** Closest point to p on segment ab. */
function closest(p: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0;
  return [a[0] + t * dx, a[1] + t * dz];
}

/** The nearest point of a wall piece to p: p itself when it is in the wall. */
function onWall(p: Point, s: Seg): Point {
  const len = distance(s.a, s.b) || 1, ux = (s.b[0] - s.a[0]) / len, uz = (s.b[1] - s.a[1]) / len, dx = p[0] - s.a[0], dz = p[1] - s.a[1];
  const t = Math.max(-s.past[0], Math.min(len + s.past[1], dx * ux + dz * uz)), n = Math.max(-s.r, Math.min(s.r, dz * ux - dx * uz));
  return [s.a[0] + ux * t - uz * n, s.a[1] + uz * t + ux * n];
}

/** A furniture footprint in its own frame: rotation.y = a turns local (lx, lz) to (lx·cos + lz·sin, −lx·sin + lz·cos). */
function toLocal(p: Point, b: Footprint): Point {
  const dx = p[0] - b.c[0], dz = p[1] - b.c[1];
  return [dx * b.cos - dz * b.sin, dx * b.sin + dz * b.cos];
}
function toWorld(l: Point, b: Footprint): Point {
  return [b.c[0] + l[0] * b.cos + l[1] * b.sin, b.c[1] - l[0] * b.sin + l[1] * b.cos];
}

/** p moved the least distance so that nothing is closer than the radius; a few passes settle corners. */
export function pushOut(world: WalkWorld, p: Point, radius: number = WALK.radius): Point {
  let [x, z] = p;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const s of world.segs) {
      const q = onWall([x, z], s);
      const dx = x - q[0], dz = z - q[1];
      const d = Math.hypot(dx, dz);
      if (d >= radius) continue;
      if (d > 1e-9) { x = q[0] + (dx / d) * radius; z = q[1] + (dz / d) * radius; }
      else {
        // Standing in the wall: out on the side of its line where you are.
        const len = distance(s.a, s.b) || 1, ux = (s.b[0] - s.a[0]) / len, uz = (s.b[1] - s.a[1]) / len;
        const n = (z - s.a[1]) * ux - (x - s.a[0]) * uz, off = (n < 0 ? -1 : 1) * (s.r + radius) - n;
        x -= uz * off; z += ux * off;
      }
      moved = true;
    }
    for (const b of world.boxes) {
      const [lx, lz] = toLocal([x, z], b);
      const cx = Math.max(-b.hw, Math.min(b.hw, lx)), cz = Math.max(-b.hd, Math.min(b.hd, lz));
      const dx = lx - cx, dz = lz - cz;
      const d = Math.hypot(dx, dz);
      if (d >= radius) continue;
      let nl: Point;
      if (d > 1e-9) nl = [cx + (dx / d) * radius, cz + (dz / d) * radius];
      else {
        // Inside the footprint: out through the nearest side.
        const ex = b.hw - Math.abs(lx), ez = b.hd - Math.abs(lz);
        nl = ex < ez ? [Math.sign(lx || 1) * (b.hw + radius), lz] : [lx, Math.sign(lz || 1) * (b.hd + radius)];
      }
      [x, z] = toWorld(nl, b);
      moved = true;
    }
    if (!moved) break;
  }
  return [x, z];
}

/** Nothing closer than the radius (a small tolerance for rounding). Asked of each thing, not of `pushOut`: in a gap too narrow for you that can end where it began. */
export function isFree(world: WalkWorld, p: Point, radius: number = WALK.radius): boolean {
  const near = radius - 1e-4;
  return world.segs.every((s) => distance(p, onWall(p, s)) >= near)
    && world.boxes.every((b) => { const [x, z] = toLocal(p, b); return Math.hypot(Math.max(0, Math.abs(x) - b.hw), Math.max(0, Math.abs(z) - b.hd)) >= near; });
}

/**
 * One step of walking. `dt` in seconds, capped so a stalled frame never jumps through a wall; the
 * move is split so no part of it is longer than half the radius.
 */
export function step(world: WalkWorld, pos: Point, yaw: number, input: WalkInput, dt: number): Point {
  const t = Math.min(Math.max(dt, 0), 0.1);
  let f = finite(input.forward) ? input.forward : 0, r = finite(input.right) ? input.right : 0;
  const m = Math.hypot(f, r);
  if (m < 1e-3 || t === 0) return pos;
  if (m > 1) { f /= m; r /= m; }
  const speed = input.run ? WALK.run : WALK.speed;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  // Forward is -z at yaw 0; right is +x.
  const vx = (-sin * f + cos * r) * speed * t;
  const vz = (-cos * f - sin * r) * speed * t;
  const n = Math.max(1, Math.ceil(Math.hypot(vx, vz) / (WALK.radius / 2)));
  let p: Point = pos;
  for (let i = 0; i < n; i++) p = pushOut(world, [p[0] + vx / n, p[1] + vz / n]);
  return p;
}

export function clampPitch(pitch: number): number {
  return Math.max(-WALK.pitchMax, Math.min(WALK.pitchMax, finite(pitch) ? pitch : 0));
}

/** The yaw that looks from `from` towards `to`. */
export function yawTowards(from: Point, to: Point): number {
  return Math.atan2(-(to[0] - from[0]), -(to[1] - from[1]));
}

function bbox(poly: Point[]) {
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/** This far from a room's edges you stand in it and not in one of its doorways, m: an edge may run along the middle of its wall. */
const IN_ROOM = WALK.radius + 0.18;

/** How far a point is from the nearest edge of a room, m. */
const toEdge = (p: Point, poly: readonly Point[]) => Math.min(...poly.map((a, i) => distance(p, closest(p, a, poly[(i + 1) % poly.length]!))));

/** A free point inside the room and at least `off` from its edges, as near `want` as a 10 cm grid finds, or null when there is none. */
function nearestFree(world: WalkWorld, poly: Point[], want: Point, off = 0): Point | null {
  const b = bbox(poly);
  let best: Point | null = null, bestD = Infinity;
  const stepM = 0.1;
  for (let x = b.x0 + stepM / 2; x < b.x1; x += stepM) {
    for (let z = b.z0 + stepM / 2; z < b.z1; z += stepM) {
      const d = distance([x, z], want);
      if (d >= bestD) continue;
      const p: Point = [x, z];
      if (pointInPolygon(p, poly) && isFree(world, p) && (!off || toEdge(p, poly) >= off)) { best = p; bestD = d; }
    }
  }
  return best;
}

/** In a room, or in a door between two that were drawn along the faces of the wall, not its middle. */
const inHome = (world: WalkWorld, p: Point): boolean =>
  world.rooms.some((r) => pointInPolygon(p, r.polygon) || toEdge(p, r.polygon) < 0.2);

/**
 * Where you stand once the plan has changed under your feet: where you stood, out of anything new. When a wall came past
 * you (it was made shorter) and left you outside, or in a gap too narrow for you, the nearest free spot in your room; in
 * the nearest room when yours is gone or full.
 */
export function standAfter(was: WalkWorld, now: WalkWorld, p: Point, roomId: string | null): Point {
  const at = pushOut(now, p);
  if (isFree(now, at) && (inHome(now, at) || !inHome(was, p))) return at;
  const spots = now.rooms.flatMap((r) => {
    const spot = nearestFree(now, r.polygon.filter(finiteP), p);
    return spot ? [{ spot, off: r.id === roomId ? -1 : distance(spot, p) }] : [];
  });
  return spots.sort((a, b) => a.off - b.off)[0]?.spot ?? at;
}

/** How far you can walk straight ahead before something is in the way (up to `max`), m. */
export function clearance(world: WalkWorld, pos: Point, yaw: number, max: number): number {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  for (let d = 0.1; d <= max; d += 0.1) {
    if (!isFree(world, [pos[0] + fx * d, pos[1] + fz * d])) return d - 0.1;
  }
  return max;
}

/** How good the picture is that you walk in with, standing here and facing a way; `sure`: worked out exactly, which takes longer. */
export type FirstPicture = (pos: Point, yaw: number, sure?: boolean) => number;

/**
 * Where you stand when you walk in, and which way you face: at the tapped point (or the room's
 * middle), moved to the nearest free spot inside the room. A tap faces you towards the room's middle,
 * the middle along the room's long side; either way never straight at something within reach. Seen from behind, the room
 * the camera has `behind` you, m, counts half as much as the room in front. `picture` (from behind you, where walls open): with nothing
 * tapped you start where the first picture of the room is the best one (lib/walk-walls.ts `firstView`). Null: no such room, or nowhere to stand in it.
 */
export function startSpot(world: WalkWorld, roomId: string, at?: Point | null, behind: (pos: Point, yaw: number) => number = () => 0, picture: FirstPicture | null = null): { pos: Point; yaw: number } | null {
  const room = world.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  const poly = room.polygon.filter(finiteP);
  const b = bbox(poly);
  const mid: Point = [(b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2];
  if (picture && !at) {
    // The best of a coarse grid of places, looking 16 ways.
    const grid = Math.max(0.35, Math.max(b.x1 - b.x0, b.z1 - b.z0) / 12);
    const all: { pos: Point; yaw: number; score: number }[] = [];
    for (let x = b.x0 + grid / 2; x < b.x1; x += grid) for (let z = b.z0 + grid / 2; z < b.z1; z += grid) {
      // A narrow gap between a table and a wall lies between two places of the grid.
      const pos = [0, 0.1, -0.1].flatMap((dx) => [0, 0.1, -0.1].map((dz): Point => [x + dx, z + dz])).find((p) => pointInPolygon(p, poly) && toEdge(p, poly) >= IN_ROOM && isFree(world, p));
      if (!pos) continue;
      for (let i = 0; i < 16; i++) {
        const yaw = (i / 16) * Math.PI * 2 - Math.PI;
        if (clearance(world, pos, yaw, 0.6) < 0.6) continue;
        all.push({ pos, yaw, score: picture(pos, yaw) });
      }
    }
    // The best few again, with the camera where it really goes.
    const best = all.sort((p, q) => q.score - p.score).slice(0, 40).map((s) => ({ ...s, score: picture(s.pos, s.yaw, true) })).sort((p, q) => q.score - p.score)[0];
    if (best) return { pos: best.pos, yaw: best.yaw };
  }
  const want: Point = at && finiteP(at) && pointInPolygon(at, poly) ? at : mid;
  let pos = pushOut(world, want);
  if (!pointInPolygon(pos, poly) || !isFree(world, pos)) {
    // No room for you at its middle, or an L-shaped room, whose middle is in another one: wholly in it if you fit, not in a doorway.
    const found = (at ? null : nearestFree(world, poly, want, IN_ROOM)) ?? nearestFree(world, poly, want);
    if (!found) return null;
    pos = found;
  }
  // Face the way with the most room to walk: towards the middle after a tap, else along the room's
  // long side, unless something (the back of a sofa) is right in front of you.
  const long: Point = b.x1 - b.x0 >= b.z1 - b.z0 ? [1, 0] : [0, 1];
  const toMid = at && distance(mid, pos) > 0.6 ? yawTowards(pos, mid) : null;
  let yaw = 0, best = -Infinity;
  for (let i = 0; i < 16; i++) {
    const y = (i / 16) * Math.PI * 2 - Math.PI;
    const fx = -Math.sin(y), fz = -Math.cos(y);
    const room = Math.min(clearance(world, pos, y, 6), 4);
    const bonus = toMid !== null ? Math.cos(y - toMid) * 1.5 : Math.abs(fx * long[0] + fz * long[1]) * 0.6;
    const score = room + bonus + behind(pos, y) / 2;
    if (score > best + 1e-9) { best = score; yaw = y; }
  }
  if (toMid !== null && clearance(world, pos, toMid, 6) >= 1.2) yaw = toMid;
  return { pos, yaw };
}

/** Keys held while walking, as a walk input. Arrow left and right, Q and E turn; A and D step sideways. */
export function keysInput(keys: ReadonlySet<string>): WalkInput {
  const has = (...k: string[]) => k.some((c) => keys.has(c));
  return {
    forward: (has('KeyW', 'ArrowUp') ? 1 : 0) - (has('KeyS', 'ArrowDown') ? 1 : 0),
    right: (has('KeyD') ? 1 : 0) - (has('KeyA') ? 1 : 0),
    turn: (has('ArrowLeft', 'KeyQ') ? 1 : 0) - (has('ArrowRight', 'KeyE') ? 1 : 0),
    run: has('ShiftLeft', 'ShiftRight'),
  };
}

/** The keys walking reads (so the page doesn't scroll on the arrows, and nothing else is taken). */
export const WALK_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);

/**
 * How fast the view keeps turning with the mouse resting at (x, y) in a w × h view, radians per second: nothing away
 * from the edges, growing evenly across the band to the full speed at the edge. At the left edge yaw is positive
 * (turns left), at the top pitch is positive (looks up). Outside the view, nothing.
 */
export function edgeLook(x: number, y: number, w: number, h: number): { yaw: number; pitch: number } {
  if (![x, y, w, h].every(finite) || w <= 0 || h <= 0 || x < 0 || y < 0 || x > w || y > h) return { yaw: 0, pitch: 0 };
  const ramp = (at: number, size: number) => {
    const band = Math.min(size / 3, Math.max(48, size * WALK.edgeBand));
    const k = Math.max(0, (band - Math.min(at, size - at)) / band);
    return k && (at < size / 2 ? k : -k);
  };
  return { yaw: ramp(x, w) * WALK.edgeTurn, pitch: ramp(y, h) * WALK.edgePitch };
}

/**
 * With the pointer locked (a computer, docs/WALK.md "Moving"), how far one mouse move turns the view, radians: a drag's
 * rate, so turning never runs out. Right turns right (yaw down), up looks up (pitch up). Null for a move to drop: not a
 * number, or one jump longer than `WALK.lockSpike` px on either axis.
 */
export function lockedLook(dx: number, dy: number): { yaw: number; pitch: number } | null {
  if (!finite(dx) || !finite(dy) || Math.abs(dx) > WALK.lockSpike || Math.abs(dy) > WALK.lockSpike) return null;
  return { yaw: -dx * WALK.lookPerPx, pitch: -dy * WALK.lookPerPx };
}
