/**
 * The home's own piece of the building's front (docs/BUILDING.md "The fly-in"): once the house is open, the walls before the
 * home's rooms stay, with their plaster, window trim and glass, so the home is a piece of its house and not a box on it.
 * They stand as high as the home's own walls: cut low towards you, whole on the far side. The same triangles as the home's
 * floor of the house, moved just in front of the home's walls, with a cap on the cut. Two draw calls. Numbers only.
 */
import type { HousePoint } from '../../lib/house-spec';
import { insideBy } from '../../lib/facade';
import { CUT_SHARE } from '../../lib/room-sight';
import { Panes, Solid, type V3 } from './mesh';

/** As many walls as may stand before one home. */
export const FRONTS = 16;
/** Its windows sit this deep: the home's own wall stands right behind. */
const DEEP = 0.07;
/** A wall is before the home's rooms when they come this near to it, and goes on this far past them. */
const NEAR = 1.05, PAST = 0.2;
/** How wide the coping on the cut is at most, and how far it goes past the middle of the home's own wall: to just before its face in the room, never past it, where it was a black line along the room. */
const CAP = 0.6, OVER = 0.085;
/** The walls stand on the cut under them: from this far below the home's floor, so no gap shows. */
const FOOT = -0.12;
/** And, at their foot alone, a hair before it (more than the roof's edge, section.ts LIP), so the two never fight for a pixel where they overlap. */
const PROUD = 0.014;
/** The course at the home's floor: from and to what height, and how far it stands out, metres. */
const COURSE = [-0.13, 0.03, 0.065] as const;
/** The stone coping on the cut: how far it stands out over the plaster, how high it stands over the cut (the home's own bricks lie under it), how far it hangs down before the plaster, and its bevel, metres. */
const COPING = { out: 0.06, up: 0.05, down: 0.035, bevel: 0.022 } as const;
/** How far the end face of a wall lies behind its end: a lower wall that meets it there hides the rest of it. */
const SAWN = 0.004;
/** Where what is seen of a wall's end begins, m: just under the coping of the low wall that meets it there. */
const LOW = 0.25;
/** What a corner's third mark says (house/material.ts): the coping's stone; the plaster round the side of a wall's end. */
export const MARK = { coping: 4, sawn: 8 } as const;
/** A corner this high is on top of its wall, wherever that is cut, a little under it a little under that (house/material.ts). */
const TOP = 1000;
/** The heights the shader is told: of the walls, and of their ends. */
export const TOPS = FRONTS * 2;

export type HomeFront = { solid: Solid; panes: Panes; ways: HousePoint[] };
/** `a`, `b`: its ends along the wall, `a0`, `b0` as the house's wall has them; `push`: how far out of the house's wall it stands, for rooms that reach past that. */
type Way = { w: number; n: HousePoint; u: HousePoint; c: number; a: number; b: number; a0: number; b0: number; push: number; near: number; mat: number; cap: number; back: number };

/** Half as thick as an outer wall of a home is, metres: its middle runs on the rooms' line. */
const WALL = 0.1;
/** How far past a wall's line the rooms reach, between its ends: the furthest point of any of them there. */
function farthest({ n: [nx, nz], u: [ux, uz], c, a, b }: Pick<Way, 'n' | 'u' | 'c' | 'a' | 'b'>, rooms: readonly HousePoint[][]): number {
  let far = -Infinity;
  const from = a + 0.05, to = b - 0.05;
  for (const r of rooms) r.forEach(([x, z], i) => {
    const [x1, z1] = r[(i + 1) % r.length]!, s0 = x * ux + z * uz, s1 = x1 * ux + z1 * uz, d0 = x * nx + z * nz - c, d1 = x1 * nx + z1 * nz - c;
    // The part of this side that lies between the two ends.
    let t0 = 0, t1 = 1;
    if (Math.abs(s1 - s0) < 1e-9) { if (s0 < from || s0 > to) return; } else {
      const p = (from - s0) / (s1 - s0), q = (to - s0) / (s1 - s0);
      t0 = Math.max(0, Math.min(p, q)); t1 = Math.min(1, Math.max(p, q));
    }
    if (t0 <= t1) far = Math.max(far, d0 + (d1 - d0) * t0, d0 + (d1 - d0) * t1);
  });
  return far;
}

/**
 * A home saved a little out of its building reaches past some of its walls (docs/BUILDING.md "The fly-in"): the front there
 * stands out before the home's own wall, and the fronts beside it go on to meet it. One that would have to stand further out
 * than `NEAR` is left out, and the home's own wall stands there under the coping.
 */
function standOut(found: Way[], rooms: readonly HousePoint[][]): Way[] {
  let fronts = found;
  // Twice: a front that goes on to meet another may come before rooms it did not reach.
  for (let pass = 0; pass < 2; pass++) {
    fronts = fronts.filter((f) => { f.push = Math.max(f.push, farthest(f, rooms) + WALL, 0); return f.push <= NEAR; });
    for (const f of fronts) for (const g of fronts) {
      const way = g.n[0] * f.u[0] + g.n[1] * f.u[1];
      if (!g.push) continue;
      if (way > 0.95 && Math.abs(g.c - f.b) < 0.95) f.b = Math.max(f.b, g.c + g.push);
      if (way < -0.95 && Math.abs(-g.c - f.a) < 0.95) f.a = Math.min(f.a, -g.c - g.push);
    }
  }
  return fronts;
}

/** The home's outer walls: every side of its rooms with no room behind it, those that go on in one line as one. */
function outerWalls(rooms: readonly HousePoint[][]): { n: HousePoint; c: number; from: number; to: number }[] {
  const lines: { n: HousePoint; c: number; from: number; to: number }[] = [];
  for (const r of rooms) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.2) return;
    const u: HousePoint = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    let n: HousePoint = [u[1], -u[0]];
    if (insideBy([(a[0] + b[0]) / 2 + n[0] * 0.05, (a[1] + b[1]) / 2 + n[1] * 0.05], r) > 0) n = [-n[0], -n[1]];
    const c = a[0] * n[0] + a[1] * n[1], s0 = a[0] * n[1] - a[1] * n[0], way = u[0] * n[1] - u[1] * n[0] > 0 ? 1 : -1, steps = Math.max(1, Math.round(l / 0.25));
    for (let k = 0; k < steps; k++) {
      const s = ((k + 0.5) * l) / steps, p: HousePoint = [a[0] + u[0] * s + n[0] * 0.3, a[1] + u[1] * s + n[1] * 0.3];
      if (rooms.some((o) => insideBy(p, o) > 0)) continue;
      const e = [s0 + (way * k * l) / steps, s0 + (way * (k + 1) * l) / steps], from = Math.min(...e), to = Math.max(...e);
      lines.push({ n, c, from, to });
    }
  });
  lines.sort((x, y) => x.from - y.from);
  const whole: typeof lines = [];
  for (const x of lines) {
    const y = whole.find((o) => o.n[0] * x.n[0] + o.n[1] * x.n[1] > 0.999 && Math.abs(o.c - x.c) < 0.05 && x.from < o.to + 0.15);
    if (y) y.to = Math.max(y.to, x.to); else whole.push({ ...x });
  }
  return whole;
}

/** `walls`: the built walls (which way they face, and how far out they stand); `rooms`: the home on the plan. */
export function homeFront(solid: Solid, panes: Panes, walls: readonly (readonly [number, number, number])[], rooms: readonly HousePoint[][]): HomeFront | null {
  const out: HomeFront = { solid: new Solid(), panes: new Panes(), ways: [] }, found: Way[] = [];
  const corners = solid.pos.length / 3, reach = new Map<number, [number, number, number]>();
  for (let i = 0; i < corners; i++) {
    const w = solid.mat[i * 4 + 3]!, n = walls[w - 1];
    if (!n || !(solid.mat[i * 4 + 2]! & 2)) continue;
    const s = solid.pos[i * 3]! * n[1] - solid.pos[i * 3 + 2]! * n[0], r = reach.get(w);
    if (!r) reach.set(w, [s, s, solid.mat[i * 4]!]); else { r[0] = Math.min(r[0], s); r[1] = Math.max(r[1], s); }
  }
  for (const [w, [from, to, mat]] of reach) {
    const [nx, nz, c] = walls[w - 1]!;
    let a = Infinity, b = -Infinity, near = -Infinity;
    for (const r of rooms) for (const [x, z] of r) {
      const d = nx * x + nz * z - c;
      if (d < -NEAR || d > 0.4) continue;
      near = Math.max(near, d);
      a = Math.min(a, x * nz - z * nx); b = Math.max(b, x * nz - z * nx);
    }
    // To the wall's own end where that is near: round a corner the front goes on.
    a = from > a - 0.6 ? from : a - PAST; b = to < b + 0.6 ? to : b + PAST;
    if (b - a > 0.5 && found.length < FRONTS) found.push({ w, n: [nx, nz], u: [nz, -nx], c, a, b, a0: a, b0: b, push: 0, near, mat, cap: 0, back: 0 });
  }
  if (!found.length) return null;
  const stone = found[0]!.mat, fronts = standOut(found, rooms);
  for (const f of fronts) {
    const near = f.push ? -WALL : Math.max(f.near, farthest(f, rooms));
    f.cap = Math.min(CAP, Math.max(DEEP, OVER - near));
    f.back = WALL - near + SAWN;
  }
  found.splice(0, found.length, ...fronts);
  // Where the rest of the house stands against the home there is no front: its own wall alone, under the same coping.
  for (const { n, c, from, to } of outerWalls(rooms)) {
    let left: [number, number][] = [[from, to]];
    for (const f of fronts) if (f.n[0] * n[0] + f.n[1] * n[1] > 0.95 && Math.abs(c - f.c) < NEAR) left = left.flatMap(([a, b]): [number, number][] => (f.b <= a || f.a >= b ? [[a, b]] : [[a, f.a], [f.b, b]]));
    for (const [a, b] of left) if (b - a > 0.5 && found.length < FRONTS) found.push({ w: -1, n, u: [n[1], -n[0]], c: c + WALL, a: a === from ? a - WALL : a, b: b === to ? b + WALL : b, a0: a, b0: b, push: 0, near: 0, mat: stone, cap: WALL + OVER, back: 2 * WALL + SAWN });
  }
  // Such a wall goes on to the face of the front it meets at a corner: ending behind it, its end stood back in a slot of its own.
  for (const f of found) if (f.w < 0) for (const g of fronts) {
    const way = g.n[0] * f.u[0] + g.n[1] * f.u[1];
    if (way > 0.95 && Math.abs(g.c - f.b) < 0.95) f.b = g.c + g.push;
    if (way < -0.95 && Math.abs(-g.c - f.a) < 0.95) f.a = -g.c - g.push;
  }
  out.ways = found.map((f) => f.n);

  /** Each triangle of a list that belongs to one of them, its corners [along, up, out] of that wall. */
  const each = (from: { pos: number[]; nor: number[]; index: number[]; mat?: number[] }, put: (f: Way, k: number, i: number[], at: V3[]) => void) => {
    for (let t = 0; t < from.index.length; t += 3) {
      const i = [from.index[t]!, from.index[t + 1]!, from.index[t + 2]!];
      // What was built onto a wall says so; a corner stone, a course or a pane goes with the wall it is nearest to.
      const own = from.mat?.[i[0]! * 4 + 3] ?? 0;
      let best = -1, least = own ? Infinity : 0.9, at: V3[] = [];
      found.forEach((f, k) => {
        if (f.w < 0 || (own && own !== f.w)) return;
        const p = i.map((j): V3 => { const x = from.pos[j * 3]!, z = from.pos[j * 3 + 2]!; return [x * f.u[0] + z * f.u[1], from.pos[j * 3 + 1]!, x * f.n[0] + z * f.n[1] - f.c]; });
        const past = Math.max(...p.map((q) => q[0])) < f.a0 || Math.min(...p.map((q) => q[0])) > f.b0;
        // What faces another way than any front (a corner's other side) belongs to the one it faces with.
        const far = Math.abs(p[0]![2] + p[1]![2] + p[2]![2]) / 3 + 0.5 * (1 - Math.abs(from.nor[i[0]! * 3]! * f.n[0] + from.nor[i[0]! * 3 + 2]! * f.n[1]));
        if (past || far >= least) return;
        best = k; least = far; at = p;
      });
      if (best < 0) continue;
      // Where a front goes on further to meet one that stands out, its end goes with it.
      const f = found[best]!, along = (s: number) => (f.b > f.b0 && s > f.b0 - 0.02 ? f.b : f.a < f.a0 && s < f.a0 + 0.02 ? f.a : Math.min(f.b, Math.max(f.a, s)));
      const q = at.map(([s, y, d]): V3 => [along(s), Math.abs(y) < 0.005 ? FOOT : y, Math.max(-DEEP, d)]);
      put(f, best, i, q);
    }
  };
  const out_ = (y: number) => (y === FOOT ? PROUD : 0);
  const world = (f: Way, [s, y, d]: V3): V3 => [f.u[0] * s + f.n[0] * (f.c + f.push + d + out_(y)), y, f.u[1] * s + f.n[1] * (f.c + f.push + d + out_(y))];
  each(solid, (f, k, i, at) => {
    const s = out.solid, first = s.pos.length / 3;
    i.forEach((j, q) => {
      s.pos.push(...world(f, at[q]!)); s.nor.push(solid.nor[j * 3]!, solid.nor[j * 3 + 1]!, solid.nor[j * 3 + 2]!); s.uv.push(solid.uv[j * 2]!, solid.uv[j * 2 + 1]! + at[q]![1] - solid.pos[j * 3 + 1]!);
      s.mat.push(solid.mat[j * 4]!, solid.mat[j * 4 + 1]!, 0, k);
    });
    s.index.push(first, first + 1, first + 2);
  });
  each(panes, (f, k, i, at) => {
    const s = out.panes, first = s.pos.length / 3;
    i.forEach((j, q) => {
      s.pos.push(...world(f, [at[q]![0], at[q]![1], at[q]![2] + 0.002])); s.nor.push(panes.nor[j * 3]!, panes.nor[j * 3 + 1]!, panes.nor[j * 3 + 2]!); s.win.push(...panes.win.slice(j * 4, j * 4 + 4));
      // No lamp of its own: whether a light is on in there, the home itself shows.
      s.info.push(panes.info[j * 4]!, panes.info[j * 4 + 1]!, 255, k * 4);
    });
    s.index.push(first, first + 1, first + 2);
  });
  // The cut itself, and the two ends of each wall.
  found.forEach((f, k) => {
    out.solid.wall = k;
    const face = (p: V3[], n: V3, shade: number | number[]) => out.solid.face(p.map((q) => world(f, q)), p.map(([s, y, d]) => [Math.abs(n[0] * f.u[0] + n[2] * f.u[1]) > 0.5 ? d : s, n[1] ? d : Math.min(y, 3)]), f.mat, shade, n);
    /** A part of the cut itself: `uv` in metres, along it and across it. */
    const cut = (mark: number, p: V3[], uv: HousePoint[], n: V3, shade: number | number[]) => {
      const from = out.solid.mat.length;
      out.solid.face(p.map((q) => world(f, q)), uv, f.mat, shade, n);
      for (let i = from + 2; i < out.solid.mat.length; i += 4) out.solid.mat[i] = mark;
    };
    // The coping: one course of stone, over the plaster's edge and the bricks, its long edges broken; the next wall's lies a hair higher, so they never fight for a pixel where they meet.
    const { out: lip, up, down, bevel } = COPING;
    const coping = (a: number, b: number) => {
      const y2 = TOP + up + k * 0.0012, turn = Math.SQRT1_2;
      const side: [HousePoint, number][] = [[[0, TOP - down], 0.35], [[lip, TOP - down], 1], [[lip, y2 - bevel], 1], [[lip - bevel, y2], 1], [[bevel - f.cap, y2], 1], [[-f.cap, y2 - bevel], 1], [[-f.cap, TOP], 0.8]];
      const ways: V3[] = [[0, -1, 0], [f.n[0], 0, f.n[1]], [f.n[0] * turn, turn, f.n[1] * turn], [0, 1, 0], [-f.n[0] * turn, turn, -f.n[1] * turn], [-f.n[0], 0, -f.n[1]]];
      let round = 0;
      ways.forEach((n, i) => {
        const [[d0, h0], s0] = side[i]!, [[d1, h1], s1] = side[i + 1]!, next = round + Math.hypot(d1 - d0, h1 - h0);
        cut(MARK.coping, [[a, h0, d0], [b, h0, d0], [b, h1, d1], [a, h1, d1]], [[a, round], [b, round], [b, next], [a, next]], n, i ? [s0, s0, s1, s1] : 0.35);
        round = next;
      });
      for (const [s, way] of [[a, -1], [b, 1]] as const) cut(MARK.coping, side.map(([[d, h]]): V3 => [s, h, d]), side.map(([[d, h]]): HousePoint => [s, h - TOP + d]), [f.u[0] * way, 0, f.u[1] * way], 1);
    };
    coping(f.a - lip, f.b + lip);
    // The shade it throws on the plaster.
    face([[f.a, TOP - down - 0.2, 0.002], [f.b, TOP - down - 0.2, 0.002], [f.b, TOP - down, 0.002], [f.a, TOP - down, 0.002]], [f.n[0], 0, f.n[1]], [1, 1, 0.2, 0.2]);
    // Where the wall that met it is cut lower, a wall ends in plaster: right across it and round the corner to the home's own wall, as outside: in two tones it looked unfinished.
    out.solid.wall = k + FRONTS;
    for (const [end, way] of [[f.a, -1], [f.b, 1]] as const) {
      const s = end - way * SAWN, into = s - way * (f.cap + 0.06);
      face([[s, FOOT, 0], [s, TOP, 0], [s, TOP, -f.cap], [s, FOOT, -f.cap]].map((q) => q as V3), [f.u[0] * way, 0, f.u[1] * way], 1);
      cut(MARK.sawn, [[s, FOOT, -f.cap], [s, TOP, -f.cap], [into, TOP, -f.cap], [into, FOOT, -f.cap]], [[0.1, 0], [0.1, 3], [0.16 + f.cap, 3], [0.16 + f.cap, 0]], [-f.n[0], 0, -f.n[1]], 1);
      // At a corner of the home the same plaster goes on over the end of the home's own wall, whose paint was a cream strip beside it: a hair before it, down to where the low wall begins.
      const at: HousePoint = [f.u[0] * end + f.n[0] * (f.c + f.push), f.u[1] * end + f.n[1] * (f.c + f.push)];
      if (f.back <= f.cap || !found.some((g) => (g.n[0] * f.u[0] + g.n[1] * f.u[1]) * way > 0.95 && Math.abs(g.c + g.push - end * way) < 0.15 && at[0] * g.u[0] + at[1] * g.u[1] > g.a - 0.3 && at[0] * g.u[0] + at[1] * g.u[1] < g.b + 0.3)) continue;
      const q = end + way * SAWN, room = q - way * (2 * WALL - SAWN);
      face([[q, LOW, -f.cap + 0.001], [q, TOP, -f.cap + 0.001], [q, TOP, -f.back], [q, LOW, -f.back]].map((v) => v as V3), [f.u[0] * way, 0, f.u[1] * way], 1);
      cut(MARK.sawn, [[q, LOW, -f.back], [q, TOP, -f.back], [room, TOP, -f.back], [room, LOW, -f.back]], [[0.1, 0], [0.1, 3], [0.3, 3], [0.3, 0]], [-f.n[0], 0, -f.n[1]], 1);
    }
    if (f.w < 0) return;
    // The floor's edge: a course round the home where its floor lies on the storey below, and the shade it throws on the wall there.
    out.solid.wall = k;
    const [y0, y1, d] = COURSE;
    face([[f.a, y0, d], [f.b, y0, d], [f.b, y1, d], [f.a, y1, d]], [f.n[0], 0, f.n[1]], 1);
    face([[f.a, y1, d], [f.b, y1, d], [f.b, y1 + 0.02, 0], [f.a, y1 + 0.02, 0]], [0, 1, 0], 1);
    face([[f.a, y0, 0], [f.b, y0, 0], [f.b, y0, d], [f.a, y0, d]], [0, -1, 0], 0.4);
    face([[f.a, y0 - 0.1, 0.001], [f.b, y0 - 0.1, 0.001], [f.b, y0, PROUD], [f.a, y0, PROUD]], [f.n[0], 0, f.n[1]], [1, 1, 0.35, 0.35]);
    face([[f.a, y1, PROUD], [f.b, y1, PROUD], [f.b, y1 + 0.09, 0.001], [f.a, y1 + 0.09, 0.001]], [f.n[0], 0, f.n[1]], [0.6, 0.6, 1, 1]);
  });
  return out;
}

/** How high each of them stands (from `FRONTS` on its two ends), seen by a camera that looks from `x, z` (level, one long): as the home's own walls behind them. */
export function frontTops({ ways }: Pick<HomeFront, 'ways'>, x: number, z: number, wall: number, tops: Float32Array): void {
  // A hair under the cap of the home's own wall. A whole wall beside a low one ends in one straight cut, plastered from top to foot.
  ways.forEach((n, k) => { tops[k] = tops[k + FRONTS] = wall * (n[0] * x + n[1] * z > 0.3 ? CUT_SHARE : 1) - 0.01; });
}
