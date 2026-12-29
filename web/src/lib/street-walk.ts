/**
 * Walking outside (docs/WALK.md "Outside"): the street as things you can't go through, what the camera behind you stays
 * out of, what you stand on, and where you begin. Pure, so vitest covers it; lib/walk.ts and lib/third-person.ts do
 * the walking among them, as they do indoors.
 *
 * Plan coordinates are metres, x right and z down the plan; heights are scene y, with the home's floor at 0. The
 * street's own data is in [east, north] of the home's pin (lib/street-spec.ts).
 *
 * Everything is made into solids once and put into a grid, so asking what is round you looks at a few of them only.
 */
import { enuToPlan, planToEnu, type P2 } from './building';
import { distance, pointInPolygon, type Point } from './layout-edit';
import { BODY, GROWN, HANGS, KERB_M, THING, baseOf, hasKerb, pieces, toLine } from './street-sizes';
import { groundNet } from './street-ground';
import { type StreetCar, type StreetSpec, type StreetThing, type ThingKind } from './street-spec';
import type { Block, CameraWorld, Vec3 } from './third-person';
import { isFree, pushOut, WALK, yawTowards, type Footprint, type Seg, type WalkWorld } from './walk';

/** A way into your building: a little out of its wall, and the way out of the wall (unit, on the plan). */
export type Entrance = { at: Point; n: Point; kind: 'door' | 'gate' | 'garage' };

export interface StreetWalkInput {
  spec: StreetSpec;
  /** Only those drawn. */
  cars: readonly StreetCar[];
  /** Only those drawn. */
  things: readonly StreetThing[];
  spot: { origin: P2; northDeg: number; ground: number };
  /** What is not drawn because it stands in your home, so it is not solid either (engine/street/keep.ts). */
  hidden: (x: number, z: number, r: number, up: number) => boolean;
  house: { rings: readonly { outline: readonly (readonly [number, number])[]; holes: readonly (readonly (readonly [number, number])[])[]; top: number }[]; entrances: readonly Entrance[] };
  /** The middle of the rooms' box, plan. */
  middle: Point;
  /** How far from there you can walk, m. */
  radius: number;
  /** How finely the ground is drawn (engine/street/ground.ts). */
  quality?: 'high' | 'low';
}

export interface StreetWalk {
  /** Scene y of what you stand on. */
  height(x: number, z: number): number;
  /** The lowest the camera behind you goes there: over the ground, and over the roof of a car. */
  floor(x: number, z: number): number;
  /** What is round you. Camera blocks are in scene y. Cached; made anew once you are 3 m from where it was made. */
  near(at: Point): { walk: WalkWorld; camera: CameraWorld };
  /** Where you begin, and the way you face. Null: nowhere on the street is free. */
  start(): { pos: Point; yaw: number } | null;
  /** Whether the straight line between two places (scene x, y, z) goes through a camera block of a building. */
  crosses(a: Vec3, b: Vec3): boolean;
  /** How many solids there are, and how many the last `near` that was made anew looked at. */
  readonly stats: { solids: number; looked: number };
}

/** This far round you is handed on, and it is made anew when you are this far from where it was, m. */
const NEAR = 14, AGAIN = 3;
/** A side of a square of the grid, m. */
const CELL = 8;
/** You begin this far out from an entrance, m (it stands 0.55 m out of the wall already). */
const OUT = 1.4;
/** A camera block of a tree, a bush or a parasol only when it begins lower than this over the ground, m. */
const LOW_M = 2.9;
/** Leaves or cloth with their underside under this hang about your head; then the camera stays this near, m. */
const HEAD_M = 2.2, LEASH = 1.5;
/** How much of its width a crown or a parasol has as a block. */
const SHARE = 0.9;
/**
 * A car holds the camera's arm only up to this high over the road, m: under your eyes, so the camera behind you passes
 * over it rather than into your neck. Over a car, and for `BESIDE` m round it (the camera is often just past the car
 * that stands behind you), it rides `ROOF` over its roof, then comes down (`SLOPE`).
 */
const CAR_ARM = 1.2, CAR_ROOF = 1.48, ROOF = 0.6, BESIDE = 1.1, SLOPE = 1.5, GROUND_M = 0.3;
/** Half how wide and deep a person is: THING has the size of the soft dark under one, which is far wider. */
const PERSON = 0.25;
const PEOPLE: ReadonlySet<ThingKind> = new Set(['walker', 'person', 'caller']);
/** Flat on the ground: you walk over them. */
const FLAT: ReadonlySet<ThingKind> = new Set(['flowers', 'sandpit']);
/** The things high and wide enough to hide you, and how high they are (engine/street/shapes.ts). */
const HIGH: Partial<Record<ThingKind, number>> = { shelter: 2.62, pergola: 2.38 };

type Solid = { seg: Seg } | { box: Footprint };
/** A grid over the plan: what lies in each square. */
function grid<T>() {
  const cells = new Map<number, number[]>(), all: T[] = [], seen: number[] = [];
  const key = (i: number, j: number) => i * 100003 + j;
  let stamp = 0;
  return {
    all,
    add(item: T, x0: number, z0: number, x1: number, z1: number): void {
      const n = all.push(item) - 1;
      seen.push(0);
      for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const c = cells.get(key(i, j));
        if (c) c.push(n); else cells.set(key(i, j), [n]);
      }
    },
    /** Each thing in the squares within `r` of a place, once. */
    round(x: number, z: number, r: number): T[] {
      const out: T[] = [];
      stamp++;
      for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        for (const n of cells.get(key(i, j)) ?? []) if (seen[n] !== stamp) { seen[n] = stamp; out.push(all[n]!); }
      }
      return out;
    },
  };
}

/** How far a place is from a footprint, seen from above. */
function toBox(p: Point, b: Footprint): number {
  const dx = p[0] - b.c[0], dz = p[1] - b.c[1];
  return Math.hypot(Math.max(0, Math.abs(dx * b.cos - dz * b.sin) - b.hw), Math.max(0, Math.abs(dx * b.sin + dz * b.cos) - b.hd));
}
function toSeg(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}
const side = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const cut = (a: Point, b: Point, c: Point, d: Point) => side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0;

/** Whether the line from `a` to `b` goes through a block. */
function through(k: Block, a: Vec3, b: Vec3): boolean {
  const local = (p: Vec3): Vec3 => { const x = p[0] - k.c[0], z = p[2] - k.c[1]; return [x * k.cos - z * k.sin, p[1] - (k.y0 + k.y1) / 2, x * k.sin + z * k.cos]; };
  const from = local(a), to = local(b), half = [k.hw, (k.y1 - k.y0) / 2, k.hd];
  let lo = 0, hi = 1;
  for (let i = 0; i < 3; i++) {
    const d = to[i]! - from[i]!;
    if (Math.abs(d) < 1e-9) { if (Math.abs(from[i]!) > half[i]!) return false; continue; }
    const u = (-half[i]! - from[i]!) / d, v = (half[i]! - from[i]!) / d;
    lo = Math.max(lo, Math.min(u, v)); hi = Math.min(hi, Math.max(u, v));
    if (lo > hi) return false;
  }
  return true;
}

export function streetWalk(input: StreetWalkInput): StreetWalk {
  const { spec, spot, house, middle, radius, hidden } = input;
  const toPlan = (e: number, n: number): Point => enuToPlan([e, n], spot.northDeg, spot.origin);
  /** A compass way on the plan. */
  const way = (deg: number): Point => {
    const a = (deg * Math.PI) / 180, p = enuToPlan([Math.sin(a), Math.cos(a)], spot.northDeg, [0, 0]);
    return [p[0], p[1]];
  };

  const roads = grid<{ a: P2; b: P2; half: number }>();
  for (const s of spec.streets) {
    if (!hasKerb(s)) continue;
    const half = s.width / 2;
    s.line.slice(1).forEach((b, i) => {
      const a = s.line[i]!;
      roads.add({ a, b, half }, Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half);
    });
  }
  const net = groundNet(spec, input.quality ?? 'high');
  const height = (x: number, z: number): number => {
    const [e, n] = planToEnu([x, z], spot.northDeg, spot.origin);
    const road = roads.round(e, n, 0).some((r) => toSeg([e, n], r.a, r.b) < r.half);
    return spot.ground + net.height(e, n) + (road ? 0 : KERB_M);
  };
  const roofs = grid<{ box: Footprint; top: number }>();
  const floor = (x: number, z: number): number =>
    roofs.round(x, z, 3).reduce((y, r) => Math.max(y, r.top + ROOF - SLOPE * Math.max(0, toBox([x, z], r.box) - BESIDE)), height(x, z) + GROUND_M);

  const solids = grid<Solid>(), blocks = grid<Block>(), walls: Block[] = [];
  const seg = (a: Point, b: Point, r = 0.1): void => {
    solids.add({ seg: { a, b, r, past: [r, r] } }, Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r);
  };
  const bounds = (b: Footprint): [number, number, number, number] => {
    const x = Math.abs(b.cos) * b.hw + Math.abs(b.sin) * b.hd, z = Math.abs(b.sin) * b.hw + Math.abs(b.cos) * b.hd;
    return [b.c[0] - x, b.c[1] - z, b.c[0] + x, b.c[1] + z];
  };
  const block = (b: Block): void => blocks.add(b, ...bounds(b));

  /** A wall of a building: a seg to walk against, and what the camera stays out of. `over`: how far out from it things hang overhead. */
  const wall = (a: Point, b: Point, top: number, over: number): void => {
    seg(a, b);
    const len = distance(a, b);
    if (len < 1e-3) return;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, ground = Math.min(height(...a), height(...b));
    const add = (y0: number, y1: number, half: number): void => {
      if (y1 <= y0) return;
      const k: Block = { c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], hw: len / 2 + Math.min(half, 0.3), hd: half, cos: ux, sin: -uz, y0, y1 };
      block(k);
      walls.push(k);
    };
    add(ground - 1, Math.min(ground + 3.8, top + 1), 0.1);
    if (top + 1 > ground + 3.8) add(ground + 3.8, top + 1, over);
  };
  const ring = (r: readonly (readonly [number, number])[], put: (a: Point, b: Point) => void): void => {
    r.forEach((p, i) => { const q = r[(i + 1) % r.length]!; put([p[0], p[1]], [q[0], q[1]]); });
  };
  /** Every outline and yard of a building, for walls and for whether a line goes through one. */
  const outlines: Point[][] = [], edges: [Point, Point][] = [];
  for (const h of house.rings) {
    outlines.push(h.outline.map((p): Point => [p[0], p[1]]));
    for (const r of [h.outline, ...h.holes]) ring(r, (a, b) => { edges.push([a, b]); wall(a, b, h.top, 1.4); });
  }
  for (const h of spec.houses) {
    const top = spot.ground + baseOf(spec, h) + h.roof.top;
    outlines.push(h.outline.map((p) => toPlan(...p)));
    for (const r of [h.outline, ...h.holes]) ring(r.map((p) => toPlan(...p)), (a, b) => { edges.push([a, b]); wall(a, b, top, 0.3); });
  }
  for (const area of spec.areas) if (area.kind === 'water') ring(area.ring.map((p) => toPlan(...p)), (a, b) => seg(a, b));

  /** Something that stands on the ground, if it is drawn: its footprint and, if it can hide you, how high it is. */
  const stands = (at: Point, hw: number, hd: number, axis: Point, high: number | null, roof: number | null = null): boolean => {
    const ground = height(...at);
    if (hidden(at[0], at[1], Math.max(hw, hd), ground + 0.4)) return false;
    const b: Footprint = { c: at, hw, hd, cos: axis[0], sin: -axis[1] };
    solids.add({ box: b }, ...bounds(b));
    if (high !== null) block({ ...b, y0: ground, y1: ground + high });
    if (roof !== null) roofs.add({ box: b, top: ground + roof }, ...bounds(b));
    return true;
  };
  /**
   * Where leaves or cloth hang about your head. A camera that starts in such a block, or right under it, is either not
   * held by it at all or has no room whatever: there it goes, and a ring of walls only the camera knows stands round
   * you instead, so it comes close behind you.
   */
  const overhead = grid<{ block: Block; r: number }>();
  const leash = (at: Point): Block[] => Array.from({ length: 12 }, (_, i): Block => {
    const a = (i * Math.PI) / 6, ground = height(...at);
    return { c: [at[0] + Math.cos(a) * LEASH, at[1] + Math.sin(a) * LEASH], hw: LEASH * 0.29, hd: 0.05, cos: -Math.sin(a), sin: -Math.cos(a), y0: ground - 1, y1: ground + 6 };
  });
  /** A round camera block over the ground, for what hangs low enough to fill the picture with leaves or cloth. */
  const hangs = (at: Point, from: number, to: number, reach: number): void => {
    if (from >= LOW_M) return;
    const ground = height(...at), r = reach * SHARE;
    const k: Block = { c: at, hw: r, hd: r, cos: 1, sin: 0, y0: ground + from, y1: ground + to, round: r };
    block(k);
    if (from < HEAD_M && to > WALK.eye) overhead.add({ block: k, r }, at[0] - r, at[1] - r, at[0] + r, at[1] + r);
  };

  for (const c of input.cars) {
    const body = BODY[c.kind];
    // Width across the way it faces, length along it.
    stands(toPlan(...c.at), 0.95, 2.3 * body[0], way(c.angle + 90), Math.min(CAR_ARM, 1.5 + body[1]), CAR_ROOF + body[1] + body[2]);
  }
  for (const t of spec.trees) {
    const at = toPlan(...t.at), half = t.kind === 'bush' ? t.crown : 0.35;
    if (!stands(at, half, half, [1, 0], null)) continue;
    if (t.kind === 'bush') hangs(at, HANGS.bush.under * t.height, HANGS.bush.top * t.height, HANGS.bush.reach * t.crown);
    else if (t.kind === 'pine') hangs(at, HANGS.pine.under * t.height, HANGS.pine.top * t.height, HANGS.pine.reach * t.crown);
    else {
      // As crowd.ts stretches the model.
      const [gh, gc] = GROWN[t.kind], up = t.height / gh, wide = Math.min(up * 1.45, Math.max(up * 0.7, t.crown / gc)), h = HANGS[t.kind];
      hangs(at, h.under * up, h.top * up, h.reach * wide);
    }
  }
  for (const l of spec.lamps) {
    if (l.kind === 'wire') continue;
    const a = (l.angle * Math.PI) / 180, back = l.kind === 'post' ? 0.9 : 0;
    stands(toPlan(l.at[0] - Math.sin(a) * back, l.at[1] - Math.cos(a) * back), 0.12, 0.12, [1, 0], null);
  }
  for (const t of input.things) {
    if (FLAT.has(t.kind)) continue;
    const person = PEOPLE.has(t.kind), [, deep, wide] = THING[t.kind], across = way(t.angle + 90), p = HANGS.parasol;
    for (const piece of pieces(t)) {
      const at = toPlan(...piece);
      if (stands(at, person ? PERSON : wide, person ? PERSON : deep, across, HIGH[t.kind] ?? null) && t.kind === 'cafe') hangs(at, p.under, p.top, p.reach);
    }
  }
  // The limit.
  const rim = Array.from({ length: 32 }, (_, i): Point => [middle[0] + Math.cos((i * Math.PI) / 16) * radius, middle[1] + Math.sin((i * Math.PI) / 16) * radius]);
  ring(rim, (a, b) => seg(a, b));

  const stats = { solids: solids.all.length + blocks.all.length, looked: 0 };
  let made: { at: Point; world: { walk: WalkWorld; camera: CameraWorld } } | null = null;
  let tied: { at: Point; from: object; world: { walk: WalkWorld; camera: CameraWorld } } | null = null;
  const near = (at: Point): { walk: WalkWorld; camera: CameraWorld } => {
    const world = around(at);
    const over = overhead.round(at[0], at[1], 0).filter((o) => distance(o.block.c, at) < o.r).map((o) => o.block);
    if (!over.length) return world;
    if (tied?.from !== world || distance(tied.at, at) > 0.05) tied = { at: [at[0], at[1]], from: world, world: { walk: world.walk, camera: { ...world.camera, solid: [...world.camera.solid.filter((b) => !over.includes(b)), ...leash(at)] } } };
    return tied.world;
  };
  const around = (at: Point): { walk: WalkWorld; camera: CameraWorld } => {
    if (made && distance(made.at, at) <= AGAIN) return made.world;
    const walk: WalkWorld = { segs: [], boxes: [], rooms: [] }, round = solids.round(at[0], at[1], NEAR), high = blocks.round(at[0], at[1], NEAR);
    stats.looked = round.length + high.length;
    for (const s of round) {
      if ('seg' in s) { if (toSeg(at, s.seg.a, s.seg.b) <= NEAR) walk.segs.push(s.seg); }
      else if (toBox(at, s.box) <= NEAR) walk.boxes.push(s.box);
    }
    const camera: CameraWorld = { solid: high.filter((b) => toBox(at, b) <= NEAR), top: Infinity, crowd: () => 0 };
    made = { at: [at[0], at[1]], world: { walk, camera } };
    return made.world;
  };

  /** The nearest point of a street's middle line, on the plan, and half the street's width. */
  const streets = spec.streets.map((s) => ({ line: s.line.map((p) => toPlan(...p)), half: s.width / 2 }));
  const onLine = (line: Point[], p: Point): Point => {
    const t = toLine(line, p[0], p[1]).t;
    let run = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!, b = line[i + 1]!, l = distance(a, b);
      if (run + l >= t - 1e-9 || i + 2 === line.length) { const k = l ? Math.min(1, (t - run) / l) : 0; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]; }
      run += l;
    }
    return line[0]!;
  };
  const nearestStreets = (p: Point): { on: Point; half: number }[] =>
    streets.map((s) => ({ on: onLine(s.line, p), half: s.half })).sort((a, b) => distance(a.on, p) - distance(b.on, p));
  const free = (p: Point): boolean => distance(p, middle) < radius - 0.5 && isFree(near(p).walk, p);

  const start = (): { pos: Point; yaw: number } | null => {
    const order = { door: 0, gate: 1, garage: 2 } as const;
    for (const e of [...house.entrances].sort((a, b) => order[a.kind] - order[b.kind] || distance(a.at, middle) - distance(b.at, middle))) {
      const p: Point = [e.at[0] + e.n[0] * OUT, e.at[1] + e.n[1] * OUT], street = nearestStreets(p)[0];
      // A yard is walled in by several houses: a door of it lies in no house, but no street can be reached from it.
      if (!street || !free(p) || edges.some(([a, b]) => cut(p, street.on, a, b))) continue;
      return { pos: p, yaw: Math.atan2(e.n[0], e.n[1]) };
    }
    for (const s of nearestStreets(middle)) {
      const d = distance(middle, s.on), out = s.half + 1, k = d > 1e-6 ? out / d : 0;
      const at: Point = [s.on[0] + (middle[0] - s.on[0]) * k, s.on[1] + (middle[1] - s.on[1]) * k];
      const p = pushOut(near(at).walk, at);
      if (free(p) && !outlines.some((o) => pointInPolygon(p, o))) return { pos: p, yaw: yawTowards(p, middle) };
    }
    return null;
  };

  return { height, floor, near, start, stats, crosses: (a, b) => walls.some((k) => through(k, a, b)) };
}
