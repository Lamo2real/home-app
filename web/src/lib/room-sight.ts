/**
 * Which room each spot of the picture shows (docs/LOOK.md "A name stands in its own room"). From above, a room's floor is
 * partly behind its walls, so the middle of its floor can show on the screen as another room's wall. This follows the
 * eye: a line from the camera through the spot, down past the wall tops, until it meets a wall or the floor. The room it
 * is in then is the room you see there. Pure, in plain numbers: Stage asks once a picture, a millisecond or two.
 */
import type { HomeLayout } from '../../../shared/contract';
import type { Box } from './hotspots';
import { ceilingHeight } from './tour';

type V3 = readonly [number, number, number];
/** The camera: a spot (x, y) px on the canvas looks from `eye` along d + x * dx + y * dy. */
export type Sight = { eye: V3; d: V3; dx: V3; dy: V3 };

/** Px between two spots looked through: closer on a small screen, where rooms are small. */
const cellFor = (w: number) => (w < 768 ? 4 : 8);
/** What a spot shows, when it isn't a room's number: nothing of the home, or the top or outside of a wall. */
const NONE = -1, WALL = -2;
/** A wall facing you is drawn this low (engine/index.ts updateCutaway). */
const LOW = 0.4;

export type RoomMap = {
  /** Px between spots. */
  cell: number; cols: number; rows: number; l: number; t: number; ids: string[];
  /** The room at each spot: its place in `ids`, or below 0. */
  at: Int8Array;
  /** The middle of each room's floor you can see, or of its walls where the floor is hidden, px. */
  mid: ({ x: number; y: number } | null)[];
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
  return layout.walls.flatMap((q) => {
    const ux = q.b[0] - q.a[0], uz = q.b[1] - q.a[1], len = Math.hypot(ux, uz);
    if (len < 0.01) return [];
    const nx = -uz / len, nz = ux / len, mx = (q.a[0] + q.b[0]) / 2, mz = (q.a[1] + q.b[1]) / 2;
    const one = roomAt(mx + nx * 0.25, mz + nz * 0.25) >= 0, two = roomAt(mx - nx * 0.25, mz - nz * 0.25) >= 0;
    const out = one === two ? 0 : one ? -1 : 1;
    return [{ q, x: q.a[0], z: q.a[1], ux: ux / len, uz: uz / len, nx, nz, len, half: (q.thickness || 0.12) / 2, top: (q.height && q.height > 0 ? q.height : top) * (out && (nx * bx + nz * bz) * out > 0.3 ? LOW : 1) }];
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
      if (q.q.openings?.some((o) => Math.abs(g - o.at) < o.width / 2 && at < (o.head ?? 2.1) && at > (o.kind === 'door' ? 0 : o.sill ?? 0.45))) continue;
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
  const look = (px: number, py: number): [number, boolean] => {
    const dx = s.d[0] + s.dx[0] * px + s.dy[0] * py, dy = s.d[1] + s.dx[1] * px + s.dy[1] * py, dz = s.d[2] + s.dx[2] * px + s.dy[2] * py;
    if (!(dy < -1e-9)) return [NONE, false];
    const t1 = (top - ey) / dy, t0 = -ey / dy;
    const ax = ex + dx * t1, az = ez + dz * t1, vx = dx * (t0 - t1), vz = dz * (t0 - t1);
    let best = 1, hit = false, cap = false;
    for (const q of walls) {
      const from = (ax - q.x) * q.nx + (az - q.z) * q.nz, by = vx * q.nx + vz * q.nz;
      if (Math.abs(by) < 1e-9) continue;
      const near = (from > 0 ? q.half : -q.half), u1 = (near - from) / by, u2 = ((by > 0 ? q.half : -q.half) - from) / by;
      const on = (u: number) => { const g = (ax + vx * u - q.x) * q.ux + (az + vz * u - q.z) * q.uz; return g > -q.half && g < q.len + q.half; };
      const starts = Math.abs(from) <= q.half;
      if (!starts && u1 >= 0 && u1 < best && top * (1 - u1) < q.top - 1e-6 && on(u1)) { best = u1; hit = true; cap = false; }
      // Over its near side but not over its far one: the top of the wall.
      else if ((starts || u1 >= 0) && u2 >= 0 && u2 < best && top * (1 - u2) < q.top && on(u2)) { best = Math.max(0, starts ? 0 : u1); hit = true; cap = true; }
    }
    if (cap) return [WALL, false];
    // A hair before the wall; in a corner, where two walls meet, a little further back.
    let room = -1;
    for (const back of hit ? [0.004, 0.03, 0.08] : [0]) if (room < 0) room = roomAt(ax + vx * Math.max(0, best - back), az + vz * Math.max(0, best - back));
    return [room < 0 && hit ? WALL : room, !hit];
  };

  // Only the part of the canvas the home is on: the box of its corners.
  const box = homeOutline(layout, s), CELL = cellFor(w);
  const l = Math.max(0, Math.min(...box.map((p) => p[0]))), t = Math.max(0, Math.min(...box.map((p) => p[1])));
  const cols = Math.ceil((Math.min(w, Math.max(...box.map((p) => p[0]))) - l) / CELL), rows = Math.ceil((Math.min(h, Math.max(...box.map((p) => p[1]))) - t) / CELL);
  if (!(cols > 0) || !(rows > 0)) return null;
  const at = new Int8Array(cols * rows);
  const sum = rooms.map(() => ({ x: 0, y: 0, n: 0, fx: 0, fy: 0, f: 0 }));
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const x = l + (i + 0.5) * CELL, y = t + (j + 0.5) * CELL, [room, floor] = look(x, y);
    at[j * cols + i] = room;
    if (room < 0) continue;
    const m = sum[room]!;
    m.x += x; m.y += y; m.n++;
    if (floor) { m.fx += x; m.fy += y; m.f++; }
  }
  return { cell: CELL, cols, rows, l, t, at, ids: rooms.map((r) => r.id), mid: sum.map((m) => (m.f > 12 ? { x: m.fx / m.f, y: m.fy / m.f } : m.n ? { x: m.x / m.n, y: m.y / m.n } : null)) };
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
  const pts = layout.rooms.flatMap((r) => r.polygon.flatMap(([x, z]) => [spotOf(s, [x, 0, z]), spotOf(s, [x, top, z])])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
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

export type Name = { id: string; w: number; h: number };
/** `tip`: the room it points at with a short line, where its name does not fit inside. */
export type Stand = { x: number; y: number; tip: { x: number; y: number } | null };
/** `soft`: a name and its line keep off it where they can, but would rather cover it than leave the room, or not be there. */
export type Lamp = { x: number; y: number; r: number; soft?: boolean };

const LEAD = 260;
/** How many times the names are placed again, the ones that found no place first. */
const AGAIN = 6;

/**
 * Where each room's name stands: wholly on its own room, clear of lamps, as near the middle of the floor you can see as it
 * goes; where it does not fit, just outside the home with a line to its room. A room that can't be seen has no name.
 * `last`: where each name stood from its room's middle: kept while that still is a good place, so none jumps as the home turns.
 * They are placed one after another, so on a small screen one can take the only place another had. When the home stands
 * still (no `last`) they are then placed again, the ones left out first, and the time that shows the most names is used.
 */
export function standNames(
  names: readonly Name[], map: RoomMap, outline: readonly (readonly [number, number])[], lamps: readonly Lamp[], blocks: readonly Box[], box: Box,
  last: ReadonlyMap<string, { dx: number; dy: number }> | null = null,
): Map<string, Stand> {
  let out = standInOrder(names, map, outline, lamps, blocks, box, last), best = out;
  // A room that can't be seen never has a name: it is not waited for.
  let list = names.filter((n) => n.w && map.mid[map.ids.indexOf(n.id)]);
  if (last) return best;
  for (let i = 0; i < AGAIN && best.size < list.length; i++) {
    list = [...list.filter((n) => !out.has(n.id)), ...list.filter((n) => out.has(n.id))];
    out = standInOrder(list, map, outline, lamps, blocks, box, null);
    if (out.size > best.size) best = out;
  }
  return best;
}

function standInOrder(
  names: readonly Name[], map: RoomMap, outline: readonly (readonly [number, number])[], lamps: readonly Lamp[], blocks: readonly Box[], box: Box,
  last: ReadonlyMap<string, { dx: number; dy: number }> | null,
): Map<string, Stand> {
  const { cell: CELL, cols, rows, l, t, at } = map, out = new Map<string, Stand>(), taken: Box[] = [];
  const clear = (r: Box, hard = false) => r.l >= box.l && r.r <= box.r && r.t >= box.t && r.b <= box.b
    && [...blocks, ...taken].every((k) => r.l >= k.r || r.r <= k.l || r.t >= k.b || r.b <= k.t)
    && lamps.every((p) => (hard && p.soft) || Math.hypot(Math.max(r.l, Math.min(p.x, r.r)) - p.x, Math.max(r.t, Math.min(p.y, r.b)) - p.y) >= p.r);
  const rect = (x: number, y: number, n: Name, pad = 0): Box => ({ l: x - n.w / 2 - pad, r: x + n.w / 2 + pad, t: y - n.h / 2 - pad, b: y + n.h / 2 + pad });
  const outside: Name[] = [], tries = lamps.some((p) => p.soft) ? [false, true] : [false];
  for (const n of names) {
    const id = map.ids.indexOf(n.id), mid = map.mid[id];
    if (!mid || !n.w) continue;
    // How many spots up to here are not this room: any rectangle is asked in four looks.
    const sums = new Int32Array((cols + 1) * (rows + 1));
    for (let j = 0; j < rows; j++) for (let i = 0, run = 0; i < cols; i++) { if (at[j * cols + i] !== id) run++; sums[(j + 1) * (cols + 1) + i + 1] = sums[j * (cols + 1) + i + 1]! + run; }
    const own = (r: Box) => {
      // Every spot whose middle is in it: right to half a spot, which is the margin asked for below.
      const i0 = Math.ceil((r.l - l) / CELL - 0.5), i1 = Math.floor((r.r - l) / CELL + 0.5), j0 = Math.ceil((r.t - t) / CELL - 0.5), j1 = Math.floor((r.b - t) / CELL + 0.5);
      if (i0 < 0 || j0 < 0 || i1 > cols || j1 > rows) return false;
      const q = cols + 1;
      return sums[j1 * q + i1]! - sums[j0 * q + i1]! - sums[j1 * q + i0]! + sums[j0 * q + i0]! === 0;
    };
    let hard = false;
    const good = (x: number, y: number) => own(rect(x, y, n, CELL / 2)) && clear(rect(x, y, n), hard);
    let best: { x: number; y: number } | null = null, far = Infinity;
    const kept = last?.get(n.id);
    if (kept && good(mid.x + kept.dx, mid.y + kept.dy)) best = { x: mid.x + kept.dx, y: mid.y + kept.dy };
    else if (good(mid.x, mid.y)) best = mid;
    else for (const h of tries) {
      hard = h;
      if (!best) for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        if (at[j * cols + i] !== id) continue;
        const x = l + (i + 0.5) * CELL, y = t + (j + 0.5) * CELL, d = Math.hypot(x - mid.x, y - mid.y);
        if (d < far && good(x, y)) { far = d; best = { x, y }; }
      }
    }
    if (best) { out.set(n.id, { ...best, tip: null }); taken.push(rect(best.x, best.y, n, 4)); } else outside.push(n);
  }
  const lines: [number, number, number, number][] = [];
  /** Whether a line passes a lamp (`hard`: not one that only shines), another name, another name's line, or a key it would go behind. */
  const crosses = (ax: number, ay: number, bx: number, by: number, hard: boolean) => {
    const vx = bx - ax, vy = by - ay, q = vx * vx + vy * vy || 1;
    if (lamps.some((p) => { if (hard && p.soft) return false; const u = Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.y - ay) * vy) / q)); return Math.hypot(ax + vx * u - p.x, ay + vy * u - p.y) < p.r; })) return true;
    for (let i = 0; i <= 12; i++) { const x = ax + (vx * i) / 12, y = ay + (vy * i) / 12; if ([...taken, ...blocks].some((k) => x > k.l && x < k.r && y > k.t && y < k.b)) return true; }
    const side = (ox: number, oy: number, px: number, py: number, qx: number, qy: number) => (px - ox) * (qy - oy) - (py - oy) * (qx - ox) > 0;
    return lines.some(([cx, cy, dx, dy]) => side(ax, ay, bx, by, cx, cy) !== side(ax, ay, bx, by, dx, dy) && side(cx, cy, dx, dy, ax, ay) !== side(cx, cy, dx, dy, bx, by));
  };
  for (const n of outside) {
    const id = map.ids.indexOf(n.id), mid = map.mid[id]!;
    // Where its line may end: spots well inside the room. The nearest one keeps the line short.
    const ends: { x: number; y: number }[] = [], step = Math.max(1, Math.round(12 / CELL)), pad = Math.max(1, Math.round(8 / CELL));
    for (let j = pad; j < rows - pad; j += step) for (let i = pad; i < cols - pad; i += step) {
      if ([[0, 0], [-pad, 0], [pad, 0], [0, -pad], [0, pad]].every(([a, b]) => at[(j + b!) * cols + i + a!] === id)) ends.push({ x: l + (i + 0.5) * CELL, y: t + (j + 0.5) * CELL });
    }
    if (!ends.length) ends.push(mid);
    /** From the plate's edge to the nearest such spot with nothing in the way; dearer the further from the room's middle it stands. */
    const reach = (x: number, y: number, most: number, hard: boolean) => {
      let tip: { x: number; y: number } | null = null, cost = most;
      for (const e of ends) {
        const d = Math.hypot(Math.max(0, Math.abs(e.x - x) - n.w / 2), Math.max(0, Math.abs(e.y - y) - n.h / 2)) + 0.25 * Math.hypot(x - mid.x, y - mid.y);
        if (d < cost && !crosses(x, y, e.x, e.y, hard)) { cost = d; tip = e; }
      }
      return tip && { tip, cost };
    };
    const free = (x: number, y: number, hard: boolean) => clear(rect(x, y, n), hard) && !meets(rect(x, y, n, 4), outline);
    let best: Stand | null = null, far = LEAD;
    const kept = last?.get(n.id), at0 = kept && { x: mid.x + kept.dx, y: mid.y + kept.dy };
    // Where it stood comes first, also over a lamp that only shines: the name must not jump as the home turns.
    if (at0) for (const hard of tries) {
      const was: ReturnType<typeof reach> = !best && free(at0.x, at0.y, hard) ? reach(at0.x, at0.y, LEAD, hard) : null;
      if (was) best = { ...at0, tip: was.tip };
    }
    for (const hard of tries) {
      if (!best) for (let y = mid.y - LEAD; y <= mid.y + LEAD; y += 12) for (let x = mid.x - LEAD; x <= mid.x + LEAD; x += 12) {
        if (Math.hypot(x - mid.x, y - mid.y) > LEAD || !free(x, y, hard)) continue;
        const got = reach(x, y, far, hard);
        if (got) { far = got.cost; best = { x, y, tip: got.tip }; }
      }
    }
    if (best) { out.set(n.id, best); lines.push([best.x, best.y, best.tip!.x, best.tip!.y]); taken.push(rect(best.x, best.y, n, 4)); }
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
