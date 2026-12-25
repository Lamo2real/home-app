/**
 * Which room each spot of the picture shows (docs/LOOK.md "A name stands in its own room"). From above, a room's floor is
 * partly behind its walls, so the middle of its floor can show on the screen as another room's wall. This follows the
 * eye: a line from the camera through the spot, down past the wall tops, until it meets a wall or the floor. The room it
 * is in then is the room you see there. Pure, in plain numbers: Stage asks once a picture, a millisecond or two.
 */
import type { HomeLayout } from '../../../shared/contract';
import type { Box } from './hotspots';
import { furnitureSize } from './catalog';
import { furniturePoints } from './snap';
import { ceilingHeight } from './tour';

type V3 = readonly [number, number, number];
/** The camera: a spot (x, y) px on the canvas looks from `eye` along d + x * dx + y * dy. */
export type Sight = { eye: V3; d: V3; dx: V3; dy: V3; /** Walls cut to show the lamp whose panel is open (and those on your side), by their number: all of it, or a gap from here to there along it, m. */ low?: readonly (readonly [number, readonly [number, number] | 'all'])[] };

/** Px between two spots looked through: closer on a small screen, where rooms are small. */
const cellFor = (w: number) => (w < 768 ? 4 : 8);
/** What a spot shows, when it isn't a room's number: nothing of the home, or the top or outside of a wall. */
const NONE = -1, WALL = -2;
/** Between which heights the cupboards over a worktop hang, m (engine/furniture). */
const CUPBOARDS = [1.4, 2.15] as const;
/** The share of its height a wall that is cut keeps, about 30 cm: over it you see the pillows and the desk (engine/home-cut.ts, engine/house/front.ts). */
export const CUT_SHARE = 0.12;

export type RoomMap = {
  /** Px between spots. */
  cell: number; cols: number; rows: number; l: number; t: number; ids: string[];
  /** The room at each spot: its place in `ids`, or below 0. */
  at: Int8Array;
  /** The middle of each room's floor you can see, or of its walls where the floor is hidden, px. */
  mid: ({ x: number; y: number } | null)[];
  /** 1 where a piece of furniture stands in the way of the floor: a name would rather stand beside it. 2: what a room is known by. 3: what makes a kitchen a kitchen. 4: the cupboards over its worktop, in a large picture. */
  busy?: Uint8Array;
  /** What is seen there of the room: 0 its floor, 1 a wall, 2 a window or a door. */
  wall?: Uint8Array;
  /** In a large picture: 1 where a wall is seen under its topmost part, the part nothing hangs on and a name may have. */
  low?: Uint8Array;
  /** In a large picture: 1 on the top of a wall that stands low, on your side or cut: no back wall. */
  front?: Uint8Array;
  /** 1 on a rug. A name would rather leave it whole. */
  rug?: Uint8Array;
};

const inside = (x: number, z: number, poly: readonly (readonly [number, number])[]) => {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[i]!, [bx, bz] = poly[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  }
  return odd;
};

const roomsOf = (layout: HomeLayout) => layout.rooms.filter((r) => r.polygon.length > 2);

/** The walls as they are drawn from here, each in its own line: the outer ones on the camera's side stand low. */
function wallsSeen(layout: HomeLayout, s: Sight, w: number, h: number) {
  const rooms = roomsOf(layout), top = ceilingHeight(layout);
  const roomAt = (x: number, z: number) => rooms.findIndex((r) => inside(x, z, r.polygon));
  // Back towards the camera, level: the outer walls on that side stand low.
  let bx = -(s.d[0] + (s.dx[0] * w + s.dy[0] * h) / 2), bz = -(s.d[2] + (s.dx[2] * w + s.dy[2] * h) / 2);
  const bl = Math.hypot(bx, bz) || 1;
  bx /= bl; bz /= bl;
  const cuts = new Map(s.low);
  return layout.walls.flatMap((q, i) => {
    const ux = q.b[0] - q.a[0], uz = q.b[1] - q.a[1], len = Math.hypot(ux, uz);
    if (len < 0.01) return [];
    const nx = -uz / len, nz = ux / len, mx = (q.a[0] + q.b[0]) / 2, mz = (q.a[1] + q.b[1]) / 2;
    const one = roomAt(mx + nx * 0.25, mz + nz * 0.25) >= 0, two = roomAt(mx - nx * 0.25, mz - nz * 0.25) >= 0;
    const out = one === two ? 0 : one ? -1 : 1;
    const high = q.height && q.height > 0 ? q.height : top, cut = cuts.get(i), all = cut === 'all' || (out !== 0 && (nx * bx + nz * bz) * out > 0.3);
    /** A stretch of it, `from` along it. */
    const part = (from: number, to: number, tall: number) => ({ q, from, x: q.a[0] + (ux / len) * from, z: q.a[1] + (uz / len) * from, ux: ux / len, uz: uz / len, nx, nz, len: to - from, half: (q.thickness || 0.12) / 2, top: tall });
    if (all || !cut) return [part(0, len, high * (all ? CUT_SHARE : 1))];
    const a = Math.max(0, cut[0]), b = Math.min(len, cut[1]);
    return [...(a > 0.01 ? [part(0, a, high)] : []), part(a, b, high * CUT_SHARE), ...(b < len - 0.01 ? [part(b, len, high)] : [])];
  });
}

/**
 * How much higher a point of the home would have to be for the eye to see it over the walls in between, m: 0 when it is
 * seen already, also through a door or a window. `over`: how far above the wall's top it should come out.
 */
export function hiddenBy(layout: HomeLayout, s: Sight, w: number, h: number, points: readonly V3[], over = 0): number[] {
  const walls = wallsSeen(layout, s, w, h), [ex, ey, ez] = s.eye;
  return points.map(([x, y, z]) => {
    let up = 0;
    for (const q of walls) {
      const from = (x - q.x) * q.nx + (z - q.z) * q.nz, by = (ex - x) * q.nx + (ez - z) * q.nz;
      // Only a wall with the point on one side and the eye on the other; a lamp on the wall itself is not behind it.
      if (Math.abs(by) < 1e-9 || Math.abs(from) <= q.half || from * (from + by) >= 0) continue;
      // Where the line leaves the wall, on the eye's side: over its top there, it is over all of it.
      const u = (-from + Math.sign(by) * q.half) / by, g = (x + (ex - x) * u - q.x) * q.ux + (z + (ez - z) * u - q.z) * q.uz;
      if (u >= 1 || g < -q.half || g > q.len + q.half) continue;
      const at = y + (ey - y) * u;
      if (at >= q.top) continue;
      if (q.q.openings?.some((o) => Math.abs(g + q.from - o.at) < o.width / 2 && at < (o.head ?? 2.1) && at > (o.kind === 'door' ? 0 : o.sill ?? 0.45))) continue;
      up = Math.max(up, (q.top + over - ey * u) / (1 - u) - y);
    }
    return up;
  });
}

/** Null when the camera is not above the walls: then no room is seen from above. */
export function seeRooms(layout: HomeLayout, s: Sight, w: number, h: number): RoomMap | null {
  const rooms = roomsOf(layout);
  const roomAt = (x: number, z: number) => rooms.findIndex((r) => inside(x, z, r.polygon));
  const top = ceilingHeight(layout), [ex, ey, ez] = s.eye;
  if (!rooms.length || !(ey > top + 0.3)) return null;
  const walls = wallsSeen(layout, s, w, h);

  /** The room seen through a spot, and whether it is its floor. */
  const look = (px: number, py: number): [number, 0 | 1 | 2, boolean?] => {
    const dx = s.d[0] + s.dx[0] * px + s.dy[0] * py, dy = s.d[1] + s.dx[1] * px + s.dy[1] * py, dz = s.d[2] + s.dx[2] * px + s.dy[2] * py;
    if (!(dy < -1e-9)) return [NONE, 1];
    const t1 = (top - ey) / dy, t0 = -ey / dy;
    const ax = ex + dx * t1, az = ez + dz * t1, vx = dx * (t0 - t1), vz = dz * (t0 - t1);
    let best = 1, hit: (typeof walls)[number] | null = null, cap = false;
    for (const q of walls) {
      const from = (ax - q.x) * q.nx + (az - q.z) * q.nz, by = vx * q.nx + vz * q.nz;
      if (Math.abs(by) < 1e-9) continue;
      const near = (from > 0 ? q.half : -q.half), u1 = (near - from) / by, u2 = ((by > 0 ? q.half : -q.half) - from) / by;
      const on = (u: number) => { const g = (ax + vx * u - q.x) * q.ux + (az + vz * u - q.z) * q.uz; return g > -q.half && g < q.len + q.half; };
      const starts = Math.abs(from) <= q.half;
      if (!starts && u1 >= 0 && u1 < best && top * (1 - u1) < q.top - 1e-6 && on(u1)) { best = u1; hit = q; cap = false; }
      // Over its near side but not over its far one: the top of the wall.
      else if ((starts || u1 >= 0) && u2 >= 0 && u2 < best && top * (1 - u2) < q.top && on(u2)) { best = Math.max(0, starts ? 0 : u1); hit = q; cap = true; }
    }
    if (cap) return [WALL, 1, hit!.top < top / 2];
    // A hair before the wall; in a corner, where two walls meet, a little further back.
    let room = -1;
    for (const back of hit ? [0.004, 0.03, 0.08] : [0]) if (room < 0) room = roomAt(ax + vx * Math.max(0, best - back), az + vz * Math.max(0, best - back));
    if (!hit) return [room, 0];
    const along = (ax + vx * best - hit.x) * hit.ux + (az + vz * best - hit.z) * hit.uz + hit.from;
    // The wall under a window is wall.
    const up = top * (1 - best);
    return [room < 0 ? WALL : room, hit.q.openings?.some((o) => Math.abs(along - o.at) < o.width / 2 && up < (o.head ?? 2.1) && up > (o.kind === 'door' ? 0 : o.sill ?? 0.45)) ? 2 : 1, up < hit.top - RAIL];
  };

  // Only the part of the canvas the home is on: the box of its corners.
  const box = homeOutline(layout, s), CELL = cellFor(w);
  const l = Math.max(0, Math.min(...box.map((p) => p[0]))), t = Math.max(0, Math.min(...box.map((p) => p[1])));
  const cols = Math.ceil((Math.min(w, Math.max(...box.map((p) => p[0]))) - l) / CELL), rows = Math.ceil((Math.min(h, Math.max(...box.map((p) => p[1]))) - t) / CELL);
  if (!(cols > 0) || !(rows > 0)) return null;
  const at = new Int8Array(cols * rows), wall = new Uint8Array(cols * rows), low = new Uint8Array(cols * rows), rug = new Uint8Array(cols * rows), front = new Uint8Array(cols * rows);
  const sum = rooms.map(() => ({ x: 0, y: 0, n: 0, fx: 0, fy: 0, f: 0 }));
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = l + (i + 0.5) * CELL, y = t + (j + 0.5) * CELL, [room, on, under] = look(x, y);
    at[j * cols + i] = room;
    wall[j * cols + i] = on;
    if (under) (room === WALL ? front : low)[j * cols + i] = 1;
    if (room < 0) continue;
    const m = sum[room]!;
    m.x += x; m.y += y; m.n++;
    if (!on) { m.fx += x; m.fy += y; m.f++; }
  }
  // Each piece as it is seen: the shape round its corners, on the floor and at its top.
  const busy = new Uint8Array(cols * rows);
  for (const f of layout.furniture) {
    const tall = f.position[1] + furnitureSize(f)[1], room = rooms.findIndex((r) => r.id === f.roomId), corners = furniturePoints(f).corners;
    // Over a worktop hang cupboards: a name keeps off those too.
    for (const [from, to] of f.kind === 'counter' ? [[f.position[1], tall], CUPBOARDS] as const : [[f.position[1], tall]] as const) {
    const shape = hull(corners.flatMap(([x, z]) => [spotOf(s, [x, from, z]), spotOf(s, [x, to, z])]));
    const span = (k: 0 | 1, from: number, most: number) => { const v = shape.map((p) => (p[k]! - from) / CELL); return [Math.max(0, Math.floor(Math.min(...v))), Math.min(most, Math.ceil(Math.max(...v)))] as const; };
    const [i0, i1] = span(0, l, cols), [j0, j1] = span(1, t, rows);
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) if (at[j * cols + i] === room && inside(l + (i + 0.5) * CELL, t + (j + 0.5) * CELL, shape)) if (f.kind === 'rug') rug[j * cols + i] = 1; else busy[j * cols + i] = Math.max(busy[j * cols + i]!, from !== f.position[1] ? (CELL < 8 ? 2 : 4) : FITTED.has(f.kind) ? 3 : KNOWN.has(f.kind) ? 2 : 1);
    }
  }
  return { cell: CELL, cols, rows, l, t, at, busy, wall, rug, ...(CELL >= 8 && { low, front }), ids: rooms.map((r) => r.id), mid: sum.map((m) => (m.f > 12 ? { x: m.fx / m.f, y: m.fy / m.f } : m.n ? { x: m.x / m.n, y: m.y / m.n } : null)) };
}

/** Where a point of the home shows on the canvas, px: the sight, turned round. */
export function spotOf(s: Sight, p: V3): [number, number] {
  const v = [p[0] - s.eye[0], p[1] - s.eye[1], p[2] - s.eye[2]] as const;
  const det = (a: V3, b: V3, c: V3) => a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  // k * v = d + x * dx + y * dy, for some k: Cramer's rule.
  const k = det(s.d, s.dx, s.dy) / det(v, s.dx, s.dy);
  const e: V3 = [k * v[0] - s.d[0], k * v[1] - s.d[1], k * v[2] - s.d[2]], n: V3 = [s.dx[1] * s.dy[2] - s.dx[2] * s.dy[1], s.dx[2] * s.dy[0] - s.dx[0] * s.dy[2], s.dx[0] * s.dy[1] - s.dx[1] * s.dy[0]];
  const m = det(s.dx, s.dy, n);
  return [det(e, s.dy, n) / m, det(s.dx, e, n) / m];
}

/** The home's outline on the canvas: the outermost of its rooms' corners, on the floor and at the wall tops, in order round it. */
export function homeOutline(layout: HomeLayout, s: Sight): [number, number][] {
  const top = ceilingHeight(layout);
  return hull(layout.rooms.flatMap((r) => r.polygon.flatMap(([x, z]) => [spotOf(s, [x, 0, z]), spotOf(s, [x, top, z])])));
}

/** The shape round some points, in order. */
function hull(points: [number, number][]): [number, number][] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const o: [number, number][] = [];
    for (const p of list) {
      while (o.length > 1 && (o[o.length - 1]![0] - o[o.length - 2]![0]) * (p[1] - o[o.length - 2]![1]) - (o[o.length - 1]![1] - o[o.length - 2]![1]) * (p[0] - o[o.length - 2]![0]) <= 0) o.pop();
      o.push(p);
    }
    return o.slice(0, -1);
  };
  return [...half(pts), ...half([...pts].reverse())];
}

/** How many px a metre of the home is on the canvas, level, in the middle of the home. */
export function metrePx(layout: HomeLayout, s: Sight): number {
  const pts = layout.rooms.flatMap((r) => r.polygon), k = Math.hypot(s.dx[0], s.dx[2]);
  if (!pts.length || k < 1e-9) return Infinity;
  const mid = (i: 0 | 1) => (Math.min(...pts.map((p) => p[i])) + Math.max(...pts.map((p) => p[i]))) / 2, x = mid(0), z = mid(1);
  const a = spotOf(s, [x, 0, z]), b = spotOf(s, [x + s.dx[0] / k, 0, z + s.dx[2] / k]);
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** `less`: its size in smaller letters, for a room of a small picture that has no place for the usual ones. */
export type Name = { id: string; w: number; h: number; less?: { w: number; h: number } };
/** `tip`: the room it points at with a short line, where its name does not fit inside. */
export type Stand = { x: number; y: number; tip: { x: number; y: number } | null; /** It stands there in its smaller letters. */ less?: boolean };
/** `soft`: a name keeps off it where it can, but would rather cover it than leave its room. */
export type Lamp = { x: number; y: number; r: number; soft?: boolean };

const LEAD = 260;
/** How often the names beside the home are placed anew when one finds no place and the home stands still. */
const TURNS = 4;

/** Covering furniture counts as this many px away from the middle of the room; what the room is known by, as many again. */
const COVER = 1500;
/** Lying on the mark of a lamp counts as this many. */
const TOUCH = 400;
/** Standing on a wall and not on the floor counts as this many, and on a window or a door this many more. In a large picture the topmost part of a wall costs only this. */
const HANG = 480, GLASS = 1400, TOP_PART = 90;
/** The topmost part of a wall, m from its top: over the pictures and the windows. */
const RAIL = 0.8;
/** Lying on a rug. */
const RUG = 420;
/** In a large picture a place on its own room that costs more than this is given up for the top of its back wall, if that costs less: the wall's top itself costs this. Never over the house behind. */
const CROWDED = 170, WALL_TOP = 60;
/** Its edge over the top of the outer wall, where its room has no other place: that costs this many, and as many again for what is out past it. A tighter plate in a large picture costs this many. */
const EDGE = 160, LESS = 40;
/** What a kitchen and a bathroom are known by. In a small picture a name that would cover much of it stands beside the home instead. */
const FITTED = new Set(['counter', 'island', 'fridge', 'sink', 'toilet', 'bathtub', 'shower', 'washing_machine']);
const MOST = 0.7;
/** In a small picture, where a name is as big as a bed: how much each of these counts, px. Furniture and windows most, the bare wall hardly, over the wall's top a little, out past the home more. */
const SMALL = { cover: 2200, hang: 40, glass: 350, top: 60, out: 260, far: 0.6, less: 90, rug: 500 };
/** What the other rooms are known by. */
const KNOWN = new Set(['dining_table', 'bed', 'sofa', 'desk', 'coffee_table', 'mirror', 'tv']);

/**
 * Where each room's name stands: wholly on its own room, on its floor before its walls and off its windows; in a room too
 * small for that, its edge over the top of an outer wall at most and never on another room; clear of lamps, as near the
 * middle of the floor you can see as it goes and off the furniture; where it does not fit, just outside the home with a line to its room; where no line
 * gets through, over its room and a little of the next. A room that can't be seen has no name.
 * `last`: where each name stood from its room's middle: kept while that still is a good place, so none jumps as the home turns.
 */
export function standNames(
  names: readonly Name[], map: RoomMap, outline: readonly (readonly [number, number])[], lamps: readonly Lamp[], blocks: readonly Box[], box: Box,
  last: ReadonlyMap<string, { dx: number; dy: number; less?: boolean }> | null = null, strict = true,
): Map<string, Stand> {
  const { cell: CELL, cols, rows, l, t, at } = map, out = new Map<string, Stand>(), taken: Box[] = [];
  const clear = (r: Box, hard = false) => r.l >= box.l && r.r <= box.r && r.t >= box.t && r.b <= box.b
    && [...blocks, ...taken].every((k) => r.l >= k.r || r.r <= k.l || r.t >= k.b || r.b <= k.t)
    && lamps.every((p) => (hard && p.soft) || Math.hypot(Math.max(r.l, Math.min(p.x, r.r)) - p.x, Math.max(r.t, Math.min(p.y, r.b)) - p.y) >= p.r);
  /** How far a plate reaches over the marks it should keep off, each 0 .. 1. */
  const touches = (r: Box) => lamps.reduce((sum, p) => sum + (p.soft ? Math.max(0, 1 - Math.hypot(Math.max(r.l, Math.min(p.x, r.r)) - p.x, Math.max(r.t, Math.min(p.y, r.b)) - p.y) / p.r) : 0), 0);
  const rect = (x: number, y: number, n: Name, pad = 0): Box => ({ l: x - n.w / 2 - pad, r: x + n.w / 2 + pad, t: y - n.h / 2 - pad, b: y + n.h / 2 + pad });
  const outside: Name[] = [];
  // How many busy spots up to here, as for the rooms below: of any furniture, and of what is fitted.
  const upTo = (least: number, of = map.busy!) => {
    const full = new Int32Array((cols + 1) * (rows + 1));
    for (let j = 0; j < rows; j++) for (let i = 0, run = 0; i < cols; i++) { if (of[j * cols + i]! >= least) run++; full[(j + 1) * (cols + 1) + i + 1] = full[j * (cols + 1) + i + 1]! + run; }
    return full;
  };
  const full = map.busy && upTo(1), known = map.busy && upTo(2), fitted = map.busy && CELL < 8 ? upTo(3) : undefined, high = map.busy && CELL >= 8 ? upTo(4) : undefined, hung = map.wall && upTo(1, map.wall), glazed = map.wall && upTo(2, map.wall), low = map.low && upTo(1, map.low), rugs = map.rug && upTo(1, map.rug), fronts = map.front && upTo(1, map.front);
  // A small picture: a name may stand over the top of its room's outer wall, before it lies on what the room is known by.
  const tight = CELL < 8 && !!map.busy && !!map.wall, tops = map.busy ? upTo(1, Uint8Array.from(at, (v) => (v === WALL ? 1 : 0))) : undefined, bare = map.busy ? upTo(1, Uint8Array.from(at, (v) => (v === NONE ? 1 : 0))) : undefined;
  /** How much of a name's plate lies over it, 0 .. 1. */
  const over = (r: Box, of = full) => {
    if (!of) return 0;
    const at1 = (v: number, most: number) => Math.max(0, Math.min(most, Math.round(v / CELL))), q = cols + 1;
    const i0 = at1(r.l - l, cols), i1 = at1(r.r - l, cols), j0 = at1(r.t - t, rows), j1 = at1(r.b - t, rows);
    return (of[j1 * q + i1]! - of[j0 * q + i1]! - of[j1 * q + i0]! + of[j0 * q + i0]!) / Math.max(1, (i1 - i0) * (j1 - j0));
  };
  /** Whether some of it lies past the home, on the street or the house behind, or on a low wall in front. */
  const past = (r: Box) => r.l < l || r.t < t || r.r > l + cols * CELL || r.b > t + rows * CELL || over(r, bare) > 0 || (!!fronts && over(r, fronts) > 0);
  for (const n of names) {
    const id = map.ids.indexOf(n.id), mid = map.mid[id];
    if (!mid || !n.w) continue;
    // How many spots up to here are another room, and how many are anything but this one: any rectangle is asked in four looks.
    const count = (is: (v: number) => boolean) => {
      const all = new Int32Array((cols + 1) * (rows + 1));
      for (let j = 0; j < rows; j++) for (let i = 0, run = 0; i < cols; i++) { if (is(at[j * cols + i]!)) run++; all[(j + 1) * (cols + 1) + i + 1] = all[j * (cols + 1) + i + 1]! + run; }
      return all;
    };
    const others = count((v) => v >= 0 && v !== id), rest = count((v) => v !== id);
    /** Wholly on its own room; where no such place is left, its edge may lie over the top of an outer wall. */
    let whole = true;
    const own = (r: Box) => {
      // Every spot whose middle is in it: right to half a spot, which is the margin asked for below.
      const on = (v: number, most: number) => Math.max(0, Math.min(most, v));
      const i0 = on(Math.ceil((r.l - l) / CELL - 0.5), cols), i1 = on(Math.floor((r.r - l) / CELL + 0.5), cols), j0 = on(Math.ceil((r.t - t) / CELL - 0.5), rows), j1 = on(Math.floor((r.b - t) / CELL + 0.5), rows);
      if (whole && (r.l < l || r.t < t || r.r > l + cols * CELL || r.b > t + rows * CELL)) return false;
      const q = cols + 1, sums = whole ? rest : others;
      return sums[j1 * q + i1]! - sums[j0 * q + i1]! - sums[j1 * q + i0]! + sums[j0 * q + i0]! === 0;
    };
    let hard = false, size: Name = n;
    const good = (x: number, y: number) => own(rect(x, y, size, tight || size === n ? CELL : CELL / 2)) && clear(rect(x, y, size), hard);
    type Place = { x: number; y: number; less?: boolean };
    let best: Place | null = null, far = Infinity;
    const kept = last?.get(n.id), on = (r: Box) => (low ? TOP_PART * over(r, hung) + (HANG - TOP_PART) * over(r, low) : hung ? HANG * over(r, hung) : 0) + (glazed ? GLASS * over(r, glazed) : 0) + (rugs ? RUG * over(r, rugs) : 0);
    // Wholly inside its room, in smaller letters when that keeps it there or off the bed; only then over the walls.
    const small: Name | null = n.less ? { id: n.id, ...n.less } : null;
    for (const w of strict || tight ? [true, false] : [false]) {
      whole = w; hard = false;
      // The top of an outer wall, over the street or the house behind, is the last place of all.
      const inside = far;
      if (best && (tight || far <= CROWDED)) break;
      size = kept?.less && small ? small : n;
      if (kept && good(mid.x + kept.dx, mid.y + kept.dy)) { best = { x: mid.x + kept.dx, y: mid.y + kept.dy, less: size !== n }; break; }
      size = n;
      if (good(mid.x, mid.y) && !over(rect(mid.x, mid.y, n)) && !on(rect(mid.x, mid.y, n))) { best = mid; break; }
      const before: Place | null = best;
      for (const h of lamps.some((p) => p.soft) ? [false, true] : [false]) {
        hard = h;
        if (best !== before) break;
        for (const k of small ? [n, small] : [n]) {
          size = k;
          const more = k === n ? 0 : tight ? SMALL.less : LESS;
          for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
            if (at[j * cols + i] !== id) continue;
            const x = l + (i + 0.5) * CELL, y = t + (j + 0.5) * CELL, d = Math.hypot(x - mid.x, y - mid.y);
            if (d * (tight ? SMALL.far : 1) + more >= far || !good(x, y)) continue;
            if (!whole && inside < Infinity && past(rect(x, y, k, CELL / 2))) continue;
            const r = rect(x, y, k), cost = tight
              ? more + SMALL.far * d + SMALL.cover * (over(r) + 0.5 * over(r, known)) + SMALL.hang * over(r, hung) + SMALL.glass * over(r, glazed) + SMALL.top * over(r, tops) + SMALL.out * over(r, bare) + (rugs ? SMALL.rug * over(r, rugs) : 0) + (h ? TOUCH * touches(r) : 0)
              : more + d + COVER * (over(r) + (known ? over(r, known) : 0) + (high ? 2 * over(r, high) : 0)) + on(r) + (whole ? 0 : inside < Infinity ? WALL_TOP * (1 + over(r, tops)) : EDGE * (1 + over(r, bare))) + (h ? TOUCH * touches(r) : 0);
            if (cost < far) { far = cost; best = { x, y, less: k !== n }; }
          }
        }
      }
    }
    const put: Name = best?.less && small ? small : n;
    if (best && (!fitted || over(rect(best.x, best.y, put), fitted) <= MOST)) { out.set(n.id, { x: best.x, y: best.y, tip: null, ...(put !== n && { less: true }) }); taken.push(rect(best.x, best.y, put, 4)); } else outside.push(n);
  }
  let lines: [number, number, number, number][] = [];
  /** Whether a line passes a lamp, another name or another name's line. */
  const crosses = (ax: number, ay: number, bx: number, by: number) => {
    const vx = bx - ax, vy = by - ay, q = vx * vx + vy * vy || 1;
    if (lamps.some((p) => { const u = Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.y - ay) * vy) / q)); return Math.hypot(ax + vx * u - p.x, ay + vy * u - p.y) < p.r; })) return true;
    for (let i = 0; i <= 12; i++) { const x = ax + (vx * i) / 12, y = ay + (vy * i) / 12; if (taken.some((k) => x > k.l && x < k.r && y > k.t && y < k.b)) return true; }
    const side = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox) > 0;
    return lines.some(([cx, cy, dx, dy]) => side(ax, ay, bx, by, cx, cy) !== side(ax, ay, bx, by, dx, dy) && side(cx, cy, dx, dy, ax, ay) !== side(cx, cy, dx, dy, bx, by));
  };
  const beside = (n: Name): boolean => {
    const id = map.ids.indexOf(n.id), mid = map.mid[id]!;
    // Where its line may end: spots well inside the room. The nearest one keeps the line short.
    const ends: { x: number; y: number }[] = [], step = Math.max(1, Math.round(12 / CELL)), pad = Math.max(1, Math.round(8 / CELL));
    for (let j = pad; j < rows - pad; j += step) for (let i = pad; i < cols - pad; i += step) {
      if ([[0, 0], [-pad, 0], [pad, 0], [0, -pad], [0, pad]].every(([a, b]) => at[(j + b!) * cols + i + a!] === id)) ends.push({ x: l + (i + 0.5) * CELL, y: t + (j + 0.5) * CELL });
    }
    if (!ends.length) ends.push(mid);
    /** From the plate's edge to the nearest such spot with nothing in the way; dearer the further from the room's middle it stands. */
    const reach = (x: number, y: number, most: number) => {
      let tip: { x: number; y: number } | null = null, cost = most;
      for (const e of ends) {
        const d = Math.hypot(Math.max(0, Math.abs(e.x - x) - n.w / 2), Math.max(0, Math.abs(e.y - y) - n.h / 2)) + 0.25 * Math.hypot(x - mid.x, y - mid.y);
        if (d < cost && !crosses(x, y, e.x, e.y)) { cost = d; tip = e; }
      }
      return tip && { tip, cost };
    };
    const free = (x: number, y: number) => clear(rect(x, y, n)) && !meets(rect(x, y, n, 8), outline);
    let best: Stand | null = null, far = LEAD;
    const kept = last?.get(n.id), was = kept && free(mid.x + kept.dx, mid.y + kept.dy) ? reach(mid.x + kept.dx, mid.y + kept.dy, LEAD) : null;
    if (kept && was) best = { x: mid.x + kept.dx, y: mid.y + kept.dy, tip: was.tip };
    else for (let y = mid.y - LEAD; y <= mid.y + LEAD; y += 12) for (let x = mid.x - LEAD; x <= mid.x + LEAD; x += 12) {
      if (Math.hypot(x - mid.x, y - mid.y) > LEAD || !free(x, y)) continue;
      const got = reach(x, y, far);
      if (got) { far = got.cost; best = { x, y, tip: got.tip }; }
    }
    if (best) { out.set(n.id, best); lines.push([best.x, best.y, best.tip!.x, best.tip!.y]); taken.push(rect(best.x, best.y, n, 4)); }
    return !!best;
  };
  // One after another, the lines of the first can shut in the last. Then, once the home stands still, again with those
  // left out going first, and the turn that names the most rooms counts.
  const within = taken.length;
  let turn = outside, most: { out: Map<string, Stand>; lines: typeof lines; taken: Box[]; left: Name[] } | null = null;
  for (let k = 0; k < (last ? 1 : TURNS); k++) {
    for (const n of outside) out.delete(n.id);
    taken.length = within;
    lines = [];
    const left = turn.filter((n) => !beside(n));
    if (!most || left.length < most.left.length) most = { out: new Map(out), lines, taken: [...taken], left };
    if (!left.length) break;
    turn = [...left, ...turn.filter((n) => !left.includes(n))];
  }
  if (!most?.left.length) return out;
  // The names wholly on their rooms took the way of another's line: again, with edges over the outer walls.
  if (strict) return standNames(names, map, outline, lamps, blocks, box, last, false);
  // Still none: its plate stands with its middle on its own room, though its ends reach past the walls. A room with no
  // name could not be opened from far away.
  ({ lines } = most);
  taken.splice(0, taken.length, ...most.taken);
  for (const n of outside) { const p = most.out.get(n.id); if (p) out.set(n.id, p); else out.delete(n.id); }
  const lined = (r: Box) => lines.some(([ax, ay, bx, by]) => { for (let i = 0; i <= 24; i++) { const x = ax + ((bx - ax) * i) / 24, y = ay + ((by - ay) * i) / 24; if (x > r.l && x < r.r && y > r.t && y < r.b) return true; } return false; });
  for (const n of most.left) {
    const id = map.ids.indexOf(n.id), mid = map.mid[id]!;
    let best: Stand | null = null, far = Infinity;
    const kept = last?.get(n.id), stay = kept && { x: mid.x + kept.dx, y: mid.y + kept.dy };
    const on = stay && at[Math.floor((stay.y - t) / CELL) * cols + Math.floor((stay.x - l) / CELL)] === id;
    if (stay && on && clear(rect(stay.x, stay.y, n), true) && !lined(rect(stay.x, stay.y, n))) best = { ...stay, tip: null };
    else for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      if (at[j * cols + i] !== id) continue;
      const x = l + (i + 0.5) * CELL, y = t + (j + 0.5) * CELL, d = Math.hypot(x - mid.x, y - mid.y);
      if (d < far && clear(rect(x, y, n), true) && !lined(rect(x, y, n))) { far = d; best = { x, y, tip: null }; }
    }
    if (best) { out.set(n.id, best); taken.push(rect(best.x, best.y, n, 4)); }
  }
  return out;
}

/** Whether a box and a shape with no dents share any place: some straight line parts them when they don't. */
function meets(r: Box, shape: readonly (readonly [number, number])[]): boolean {
  if (shape.length < 3) return false;
  const c = [[r.l, r.t], [r.r, r.t], [r.r, r.b], [r.l, r.b]] as const;
  const apart = (nx: number, ny: number) => {
    const a = c.map((p) => p[0] * nx + p[1] * ny), b = shape.map((p) => p[0] * nx + p[1] * ny);
    return Math.max(...a) <= Math.min(...b) || Math.max(...b) <= Math.min(...a);
  };
  if (apart(1, 0) || apart(0, 1)) return false;
  return !shape.some((p, i) => { const q = shape[(i + 1) % shape.length]!; return apart(q[1] - p[1], p[0] - q[0]); });
}
