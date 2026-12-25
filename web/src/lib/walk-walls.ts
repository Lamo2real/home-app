/**
 * What opens for the camera behind you (docs/WALK.md "Walls open for the camera"): it stays 2.5 to 2.8 m behind you, also
 * in a small room, and the walls, furniture and lamps that would hide you from it fade away. Pure, so vitest covers it;
 * engine/walk-open.ts fades what this names.
 *
 * Inner walls hold the camera up no longer. An outer wall lets it 1 m out and no further: `openWorld` is what is left in
 * its way, and lib/third-person.ts moves it there with the same rules as before.
 */
import type { HomeLayout } from '../../../shared/contract';
import { distance, DOOR_DEFAULTS, pointInPolygon, polygonArea, WALL_DEFAULTS, wallLength, type Point } from './layout-edit';
import { readItem, writeItem } from './storage';
import { armFor, lensFor, smooth, snugTurn, awayTurn, thirdFor, turnIn, ceilingOver, furnitureBlocks, lampBlocks, THIRD, turnBetween, within, type Block, type CameraWorld, type Span, type Vec3 } from './third-person';
import { clearance, doorsOut, walledIn, type WalkWorld } from './walk';

/** Whether walls open for the camera behind you, or stop it. */
export type WalkWalls = 'open' | 'solid';

const WALLS_KEY = 'lumen.walkWalls';
/** The one chosen on this device; they open until someone chooses. */
export const readWalkWalls = (): WalkWalls => (readItem(WALLS_KEY) === 'solid' ? 'solid' : 'open');
export const rememberWalkWalls = (w: WalkWalls) => writeItem(WALLS_KEY, w);

export const OPEN = {
  /** The camera may be this far past the inner side of an outer wall, m. */
  outside: 1,
  /** A wall starts to open when the camera has this far to go before it is through it, m, or this long, s: it is gone by then. */
  lead: 0.3,
  soon: 0.15,
  /** Further inside your room than this, m, or standing still in it this long, s, you see all of it: every wall the camera has passed opens, not only one that hides you. */
  inside: 0.5,
  still: 0.35,
  /** It shuts again this long after it was last in the way, s: so it never flickers. Coming and going take `fade`, s. */
  hold: 0.5,
  fade: 0.16,
  /** A wall this far from the camera, m, with you both on one side of it, and a thing this far past you, can't be in the way again just like that: they need not wait. */
  clear: 0.6,
  /** Furniture nearer to the camera than this is in the way, m; a lamp a little nearer; and a wall it all but touches. */
  near: 0.6,
  lamp: 0.55,
  wall: 0.14,
  /** Lower than this it hides nothing, m: a rug. */
  low: 0.15,
} as const;

/** Where you are looked for: your head, chest and hips, and both shoulders: m to the side, m up. */
export const BODY = [[0, 1.65], [0, 1.2], [0, 0.8], [0.24, 1.35], [-0.24, 1.35]] as const;
/** On these heights a thing between the camera and you hides you, m. */
const SEEN_AT = [1, 1.4, 1.7] as const;
/** The dot in the middle looks past you: it must be free this much further than you are, m. */
const DOT_ON = 1.5;
/** A wall's end within this of another wall meets it, m, on top of half their thickness. */
const MEET = 0.1;
/** What hangs on a wall or stands right against it: no further from it than this, m; hanging from this high up, or at least this tall. */
const ON_WALL = { gap: 0.15, hung: 0.3, tall: 1.2 } as const;
/** You look at a thing's back when it is at least this far round from alongside its wall (the sine). */
const FROM_BEHIND = 0.4;
/** The limits outside an outer wall are laid in pieces this long, m, left out where there is home; this thick; and they go this far round a corner. */
const CELL = 0.25;
/** You stand in a doorway from this far before it, m, and wholly from `near`; until this far behind it. From `mine` of it the room ahead is the one you are in. */
const THROUGH = { before: 0.75, near: 0.45, after: 0.45, mine: 0.5 } as const;
const LIMIT = 0.05;
/** Which side of you the room is on is felt out this far round to each side, radians, in steps of so many metres and no further than `far`. */
const OUTLOOK = { at: [0.35, 0.7, 1.05], step: 0.25, far: 5 } as const;
/** A side wall is looked along where the picture's outer edge (this share of the way out to it) meets it no steeper than `all`, the sine, wholly, and from `none` not at all; no further off than this, m. */
const END_ON = { at: 0.9, all: 0.25, none: 0.45, far: 12 } as const;
/** The camera is well inside your room this far from its edges, m. */
const ROOMY = 0.3;
/** A room this small is a small one (THIRD.snug), m²: wholly, and no more. */
const SNUG = { all: 6.5, none: 8.5 } as const;

/** From where the camera might be, the picture is felt out on so many lines to each side; a line to a wall nearer than you counts for more the nearer it is. */
const FAN = 5;
/** Half of what a wide picture shows side to side, radians: a wall outside it is in nobody's way. */
const SIGHT = 0.62;
/** Something this much nearer to the camera than you, m, and no further than this to the side of the way to you (nor than that and `lane` past you, on the camera's other side), stands in the foreground: it goes. Lower than `low` it is under the picture. A wall of your room is not in front from this far, m.
 * A standing lamp is tall, and its shade is large at the height you look at: it goes also beside you, and until it is this far past you. */
const FRONT = { by: 0.35, side: 1.9, lane: 0.4, low: 0.5, wall: 0.35, lamp: -0.25 } as const;

/** What shows past the ends of an open wall counts this much as a wall in front of the camera does: in your room, and in a doorway, where you stand between two rooms and some of the one behind is always seen. The end of a side
 * wall is this thick, m; and as the camera looks down, the foot of the picture sees further to the sides, by this. */
const BEYOND = { room: 1, door: 0.2, edge: 0.16, low: 0.87 } as const;

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const less = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];

/**
 * A stretch of wall: from one wall that meets it to the next, on whichever side. This is what opens in one piece. `a`: the
 * wall's own end, `u` along it, `n` across it (to its side 0; side 1 is the other one), `r` half its thickness.
 */
export type Stretch = {
  wall: number; from: number; to: number;
  a: Point; u: Point; n: Point; r: number; top: number;
  /** The rooms along it, on side 0 and side 1. */
  rooms: readonly [readonly string[], readonly string[]];
  /** What there is of it: an open door is nothing, a window and a shut door are. */
  solid: Block[];
};

/** A wall as you see it standing in a room: from corner to corner, over several stretches when walls only meet it at the back, and on over a wall that carries on where it ends. */
export type Face = {
  a: Point; u: Point; /** Towards the room. */ n: Point; r: number; from: number; to: number;
  stretches: number[]; rooms: ReadonlySet<string>;
};

/** A piece of furniture or a lamp. */
export type Thing = {
  kind: 'furniture' | 'fixture'; id: string; blocks: Block[];
  /** Its middle and its corners, seen from above. */
  at: Point[];
  /** The stretches it hangs on, and those it stands against (tall ones only); and the things it stands on, a lamp on a desk. */
  hangs: number[]; against: number[]; on: number[];
  /** It lies flat on the floor: it is never in the way. */
  flat: boolean;
};

/** All that can open in a home. `faces[i]` of `faceOf`: the face each side of each stretch is part of. */
export type OpenPlan = { stretches: Stretch[]; faces: Face[]; faceOf: [number, number][]; things: Thing[]; rooms: { id: string; polygon: Point[]; /** Part of its edge has no wall: it runs on into the next one. */ runsOn?: boolean; /** It and all the rooms it runs on into, and on from there: one space. */ one?: ReadonlySet<string> }[]; top: number; doors: Doorway[] };
/** A door you can walk through: its middle, along and across its wall, half its width, and the stretch it is in. */
type Doorway = { at: Point; u: Point; n: Point; half: number; opens: boolean; stretch: number };

const at = (s: { a: Point; u: Point; n: Point }, along: number, across: number): Point =>
  [s.a[0] + s.u[0] * along + s.n[0] * across, s.a[1] + s.u[1] * along + s.n[1] * across];

/** Whether the straight way from `p` to `q` meets a block, taken `more` metres bigger all round. */
export function meets(b: Block, p: Vec3, q: Vec3, more = 0): boolean {
  const dx = p[0] - b.c[0], dz = p[2] - b.c[1], ex = q[0] - p[0], ez = q[2] - p[2];
  let s: Span | null = within(p[1] - (b.y0 + b.y1) / 2, q[1] - p[1], (b.y1 - b.y0) / 2 + more, [0, 1]);
  s &&= within(dx * b.cos - dz * b.sin, ex * b.cos - ez * b.sin, b.hw + more, s);
  return !!s && !!within(dx * b.sin + dz * b.cos, ex * b.sin + ez * b.cos, b.hd + more, s);
}

/** How far a point is from a block, m: 0 inside it. */
export function gapTo(b: Block, p: Vec3): number {
  const dx = p[0] - b.c[0], dz = p[2] - b.c[1];
  return Math.hypot(
    Math.max(0, Math.abs(dx * b.cos - dz * b.sin) - b.hw), Math.max(0, Math.abs(dx * b.sin + dz * b.cos) - b.hd),
    Math.max(0, b.y0 - p[1], p[1] - b.y1),
  );
}

type Line = { wall: number; a: Point; b: Point; u: Point; n: Point; len: number; r: number; top: number };

/** Where other walls meet this one: how far along it, and on which sides (0: `n`'s). */
function meetings(w: Line, lines: readonly Line[]): { t: number; sides: (0 | 1)[] }[] {
  return lines.flatMap((v) => {
    if (v === w || Math.abs(dot(w.u, v.n)) < 0.2) return []; // the same way: it carries on, or runs beside it
    const reach = w.r + v.r + MEET, d0 = dot(less(v.a, w.a), w.n), d1 = dot(less(v.b, w.a), w.n);
    const k = d0 / (d0 - d1), t = dot(less(v.a, w.a), w.u) + dot(less(v.b, v.a), w.u) * k;
    if (t < -reach || t > w.len + reach || k * v.len < -reach || k * v.len > v.len + reach) return [];
    return [{ t, sides: ([0, 1] as const).filter((side) => (side ? -Math.min(d0, d1) : Math.max(d0, d1)) > reach) }];
  });
}

/** The rooms along a stretch, on one side: looked for just in front of it. */
function roomsBeside(s: Omit<Stretch, 'rooms' | 'solid'>, side: 1 | -1, rooms: OpenPlan['rooms']): string[] {
  const found = new Set<string>(), n = Math.max(2, Math.ceil((s.to - s.from) / 0.3));
  for (let i = 0; i < n; i++) for (const d of [s.r + 0.1, s.r + 0.35]) {
    const p = at(s, s.from + ((s.to - s.from) * (i + 0.5)) / n, side * d);
    const room = rooms.find((r) => pointInPolygon(p, r.polygon));
    if (room) { found.add(room.id); break; }
  }
  return [...found];
}

const plans = new WeakMap<HomeLayout, OpenPlan>();

/** Everything in a home that can open for the camera. Worked out once for each layout. */
export function openPlan(layout: HomeLayout): OpenPlan {
  const known = plans.get(layout);
  if (known) return known;
  const rooms = layout.rooms.map((r) => ({ id: r.id, polygon: (r.polygon ?? []).filter((p) => finite(p?.[0]) && finite(p?.[1])) })).filter((r) => r.polygon.length >= 3);
  const lines: Line[] = layout.walls.flatMap((w, wall) => {
    if (![...(w.a ?? []), ...(w.b ?? [])].every(finite) || wallLength(w) <= 1e-3) return [];
    const len = wallLength(w), u: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
    const r = (finite(w.thickness) && w.thickness > 0 ? w.thickness : WALL_DEFAULTS.thickness) / 2;
    return [{ wall, a: w.a, b: w.b, u, n: [-u[1], u[0]] as Point, len, r, top: finite(w.height) && w.height > 0 ? w.height : WALL_DEFAULTS.height }];
  });
  const shut = doorsOut(layout), stretches: Stretch[] = [];
  /** Sides that are one wall for whoever stands in front of them. */
  const joined: [number, 0 | 1, number, 0 | 1][] = [], corners = new Map<Line, ReturnType<typeof meetings>>();
  for (const w of lines) {
    const met = meetings(w, lines).sort((p, q) => p.t - q.t);
    corners.set(w, met);
    const cuts = met.filter((m) => m.t > w.r + 0.05 && m.t < w.len - w.r - 0.05 && m.sides.length).map((m) => m.t).filter((t, i, all) => !i || t - all[i - 1]! > 0.03);
    const ends = [-w.r, ...cuts, w.len + w.r], open = layout.walls[w.wall]!.openings ?? [];
    for (let i = 0; i + 1 < ends.length; i++) {
      const s = { wall: w.wall, from: ends[i]!, to: ends[i + 1]!, a: w.a, u: w.u, n: w.n, r: w.r, top: w.top }, solid: Block[] = [];
      const piece = (from: number, to: number, y0: number, y1: number) => {
        const f = Math.max(from, s.from), t = Math.min(to, s.to);
        if (t - f > 1e-3 && y1 - y0 > 1e-3) solid.push({ c: at(s, (f + t) / 2, 0), hw: (t - f) / 2, hd: w.r, cos: w.u[0], sin: -w.u[1], y0, y1 });
      };
      let from: number = s.from;
      for (const o of open.filter((o) => o.kind === 'door' && !shut.has(o) && finite(o.at) && finite(o.width) && o.width > 0).sort((p, q) => p.at - q.at)) {
        piece(from, o.at - o.width / 2, 0, w.top);
        piece(o.at - o.width / 2, o.at + o.width / 2, o.head ?? DOOR_DEFAULTS.head, w.top);
        from = Math.max(from, o.at + o.width / 2);
      }
      piece(from, s.to, 0, w.top);
      const k = stretches.push({ ...s, rooms: [roomsBeside(s, 1, rooms), roomsBeside(s, -1, rooms)], solid }) - 1;
      // The next stretch of this wall is the same wall on a side where nothing meets it.
      if (i) for (const side of [0, 1] as const) if (!met.some((m) => Math.abs(m.t - s.from) < 0.05 && m.sides.includes(side))) joined.push([k - 1, side, k, side]);
    }
  }
  // Where a wall ends and another carries on the same way, it is one wall too, on a side where nothing meets the two there.
  const ends = lines.map((w) => { const own = stretches.map((s, i) => ({ s, i })).filter(({ s }) => s.wall === w.wall); return [own[0]!.i, own[own.length - 1]!.i] as const; });
  lines.forEach((w, i) => lines.slice(i + 1).forEach((v, j) => {
    if (Math.abs(dot(w.u, v.n)) > 0.05) return;
    for (const p of [0, 1] as const) for (const q of [0, 1] as const) {
      const here = p ? w.b : w.a, there = q ? v.b : v.a, same = dot(w.u, v.u) > 0;
      if (distance(here, there) > w.r + v.r + 0.05 || same === (p === q)) continue; // one on top of the other
      for (const side of [0, 1] as const) {
        const other = (same ? side : 1 - side) as 0 | 1;
        const stops = corners.get(w)!.some((m) => Math.abs(m.t - (p ? w.len : 0)) < w.r + v.r + MEET && m.sides.includes(side));
        if (!stops) joined.push([ends[i]![p], side, ends[i + 1 + j]![q], other]);
      }
    }
  }));
  // Each side of each stretch in the face it is part of.
  const group = stretches.flatMap((_, i) => [2 * i, 2 * i + 1]), root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)));
  for (const [i, s, j, t] of joined) group[root(2 * i + s)] = root(2 * j + t);
  const faces: Face[] = [], index = new Map<number, number>();
  const faceOf = stretches.map((s, i) => ([0, 1] as const).map((side) => {
    const g = root(2 * i + side);
    let k = index.get(g);
    if (k === undefined) {
      index.set(g, k = faces.length);
      faces.push({ a: s.a, u: s.u, n: side ? [-s.n[0], -s.n[1]] : s.n, r: s.r, from: Infinity, to: -Infinity, stretches: [], rooms: new Set() });
    }
    const f = faces[k]!;
    for (const t of [s.from, s.to]) { const along = dot(less(at(s, t, 0), f.a), f.u); f.from = Math.min(f.from, along); f.to = Math.max(f.to, along); }
    f.r = Math.max(f.r, s.r);
    f.stretches.push(i);
    for (const id of s.rooms[side]) (f.rooms as Set<string>).add(id);
    return k;
  }) as [number, number]);

  for (const r of rooms as OpenPlan['rooms']) r.runsOn = r.polygon.some((p, i) => {
    const q = r.polygon[(i + 1) % r.polygon.length]!;
    return distance(p, q) > 0.6 && [0.2, 0.5, 0.8].some((k) => {
      const x: Point = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
      return !stretches.some((s) => { const d = less(x, s.a), t = dot(d, s.u); return t > s.from - 0.05 && t < s.to + 0.05 && Math.abs(dot(d, s.n)) < s.r + 0.25; });
    });
  });

  // Which rooms are one space: a step over an edge without a wall leads into the next one.
  const space = new Map(rooms.map((r) => [r.id, new Set([r.id])]));
  for (const r of rooms as OpenPlan['rooms']) if (r.runsOn) r.polygon.forEach((p, i) => {
    const q = r.polygon[(i + 1) % r.polygon.length]!, long = distance(p, q);
    if (long <= 0.6) return;
    const n: Point = [-(q[1] - p[1]) / long, (q[0] - p[0]) / long];
    for (const k of [0.2, 0.5, 0.8]) {
      const x: Point = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
      if (stretches.some((s) => { const d = less(x, s.a), t = dot(d, s.u); return t > s.from - 0.05 && t < s.to + 0.05 && Math.abs(dot(d, s.n)) < s.r + 0.25; })) continue;
      for (const side of [0.2, -0.2]) {
        const next = rooms.find((o) => o.id !== r.id && pointInPolygon([x[0] + n[0] * side, x[1] + n[1] * side], o.polygon));
        if (!next || space.get(next.id) === space.get(r.id)) continue;
        const both = new Set([...space.get(r.id)!, ...space.get(next.id)!]);
        for (const id of both) space.set(id, both);
      }
    }
  });
  for (const r of rooms as OpenPlan['rooms']) r.one = space.get(r.id);

  const things: Thing[] = [];
  const add = (kind: Thing['kind'], id: string, blocks: Block[], middle: Point, stands: boolean) => {
    const near = (b: Block, s: Stretch) => {
      const cs = corner(b), across = cs.map((p) => Math.abs(dot(less(p, s.a), s.n)) - s.r), along = cs.map((p) => dot(less(p, s.a), s.u));
      return Math.min(...across) <= ON_WALL.gap && Math.max(...along) > s.from && Math.min(...along) < s.to;
    };
    const on = (which: (b: Block) => boolean) => stretches.flatMap((s, i) => blocks.some((b) => which(b) && near(b, s)) ? [i] : []);
    const foot = Math.min(...blocks.map((b) => b.y0)), hung = !stands && foot > ON_WALL.hung;
    things.push({
      kind, id, blocks, at: [middle, ...blocks.flatMap(corner)],
      hangs: hung ? on(() => true) : [], against: hung ? [] : on((b) => b.y1 > ON_WALL.tall),
      on: hung || foot < OPEN.low ? [] : things.flatMap((t, i) => t.blocks.some((b) => Math.abs(b.y1 - foot) < 0.08 && gapTo(b, [middle[0], foot, middle[1]]) < 0.08) ? [i] : []),
      flat: kind === 'furniture' && blocks.every((b) => b.y1 < OPEN.low),
    });
  };
  for (const f of layout.furniture) { const b = furnitureBlocks(f); if (b.length) add('furniture', f.id, b, b[0]!.c, false); }
  for (const f of layout.fixtures) {
    const [x, y, z] = f.position ?? [];
    if (!finite(x) || !finite(y) || !finite(z)) continue;
    const b = lampBlocks(f);
    // A small one at the ceiling or on a wall: a little block of its own.
    add('fixture', f.id, b.length ? b : [{ c: [x, z], hw: 0.08, hd: 0.08, cos: 1, sin: 0, y0: y - 0.05, y1: y + 0.05 }], [x, z], f.kind === 'table_lamp' || f.kind === 'floor_lamp');
  }
  const doors = lines.flatMap((w) => (layout.walls[w.wall]!.openings ?? []).filter((o) => o.kind === 'door' && finite(o.at)).map((o): Doorway => ({
    at: [w.a[0] + w.u[0] * o.at, w.a[1] + w.u[1] * o.at], u: w.u, n: w.n, half: finite(o.width) ? o.width / 2 : 0, opens: !shut.has(o),
    stretch: stretches.findIndex((s) => s.wall === w.wall && o.at >= s.from && o.at <= s.to),
  })));
  const plan: OpenPlan = { stretches, faces, faceOf, things, rooms, top: ceilingOver(layout), doors };
  plans.set(layout, plan);
  return plan;
}

const corner = (b: Block): Point[] => [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([i, j]) =>
  [b.c[0] + i! * b.hw * b.cos + j! * b.hd * b.sin, b.c[1] - i! * b.hw * b.sin + j! * b.hd * b.cos]);

/** What still stops the camera when walls open: `OPEN.outside` past an outer wall, and the ceiling. */
export function openWorld(layout: HomeLayout): CameraWorld {
  const plan = openPlan(layout), { stretches, rooms, top, doors } = plan, far = OPEN.outside + THIRD.margin, solid: Block[] = [];
  const isHome = (p: Point) => rooms.some((r) => pointInPolygon(p, r.polygon)) || walledIn(layout.walls, p);
  /** In front of an outer wall and within reach of it: there the camera may be. */
  const allowed = (p: Point) => stretches.some((s) => ([0, 1] as const).some((side) => {
    if (s.rooms[side].length) return false;
    const d = less(p, s.a), along = dot(d, s.u), out = dot(d, s.n) * (side ? -1 : 1) + s.r;
    return along > s.from && along < s.to && out > 0 && out < far - 0.01;
  }));
  for (const s of stretches) for (const side of [0, 1] as const) {
    if (s.rooms[side].length) continue;
    const sign = side ? -1 : 1, from = s.from - far, to = s.to + far, n = Math.ceil((to - from) / CELL), long = (to - from) / n;
    let start = NaN;
    for (let i = 0; i <= n; i++) {
      const p = i < n ? at(s, from + long * (i + 0.5), sign * (far - s.r)) : null;
      const free = !p || isHome(p) || allowed(p);
      if (!free && Number.isNaN(start)) start = from + long * i;
      if (free && !Number.isNaN(start)) {
        const end = from + long * i;
        solid.push({ c: at(s, (start + end) / 2, sign * (far - s.r + LIMIT)), hw: (end - start) / 2, hd: LIMIT, cos: s.u[0], sin: -s.u[1], y0: 0, y1: finite(top) ? top : WALL_DEFAULTS.height });
        start = NaN;
      }
    }
  }
  const { near, far: off } = THIRD.door;
  // One with its own walls all round: a kitchen that runs on into the living room is not small.
  const small = rooms.filter((r) => !r.runsOn).map((r) => ({ r, much: 1 - ramp(polygonArea(r.polygon), SNUG.all, SNUG.none) })).filter((x) => x.much > 0);
  return {
    solid, top,
    crowd: (cam, me, yaw, pitch, arm, aspect) => crowding(openPlan(layout), cam, me, yaw, pitch, arm, aspect, small.find(({ r }) => pointInPolygon(me, r.polygon))?.much ?? 0),
    door: (me) => Math.max(0, ...doors.map((d) => Math.min(1, (off - distance(d.at, me)) / (off - near)))),
    through: (me, yaw) => lookThrough(plan, me, yaw)?.much ?? 0,
    withYou: (cam, me) => {
      const mine = rooms.find((r) => pointInPolygon(me, r.polygon));
      return !!mine && [[ROOMY, 0], [-ROOMY, 0], [0, ROOMY], [0, -ROOMY]].every(([x, z]) => rooms.some((r) => (r === mine || (r.runsOn && mine.runsOn)) && pointInPolygon([cam[0] + x!, cam[2] + z!], r.polygon)));
    },
    outlook: (me, yaw) => {
      const mine = rooms.find((r) => pointInPolygon(me, r.polygon));
      if (!mine) return 0;
      const all = mine.runsOn ? rooms.filter((r) => r.runsOn) : [mine];
      const long = (s: number) => OUTLOOK.at.reduce((sum, a) => sum + sightIn(all, me, yaw - s * a, OUTLOOK.far), 0);
      const right = long(1), left = long(-1);
      return right + left > 0 ? (right - left) / (right + left) : 0;
    },
    alongWall: (cam, me, yaw, aspect, arm, side) => alongWall(openPlan(layout), [cam[0], cam[2]], me, yaw, halfWide(aspect, lensFor(aspect, arm)), side),
    runsOn: (me) => !!rooms.find((r) => pointInPolygon(me, r.polygon))?.runsOn,
    snug: (me) => small.find(({ r }) => pointInPolygon(me, r.polygon))?.much ?? 0,
  };
}

/**
 * How much the outer edge of the picture (the side you are not on) looks along a side wall instead of at the room, 0 to 1: its doors stand there end on,
 * as slabs and frames that show nothing. `side`: how far to the right of you the camera is.
 */
function alongWall(plan: OpenPlan, cam: Point, me: Point, yaw: number, wide: number, side: number): number {
  const mine = plan.rooms.find((r) => pointInPolygon(me, r.polygon));
  if (!mine?.runsOn) return 0;
  // The camera on your left has you on its right: the outer edge is to the left, where yaw grows.
  const a = yaw - Math.sign(side) * wide * END_ON.at, d: Point = [-Math.sin(a), -Math.cos(a)];
  let near: number = END_ON.far, much = 0;
  for (const f of plan.faces) {
    if (past(f, cam) <= 0.02 || ![...f.rooms].some((id) => mine.one?.has(id))) continue;
    const into = -dot(d, f.n);
    if (into <= 1e-3) continue;
    const way = past(f, cam) / into, t = dot(less([cam[0] + d[0] * way, cam[1] + d[1] * way], f.a), f.u);
    if (way < near && t > f.from && t < f.to) { near = way; much = ramp(into, END_ON.none, END_ON.all); }
  }
  return much;
}

/** What makes a good first picture of a room (`firstView`): how far it is seen (up to `far`, m, on so many lines), what stands in it, and room to walk (up to `walk`, m); and what each metre from its middle costs, a camera behind an opened wall, one out of the home, one right by a wall, and each metre it has to come nearer than it would. A window in it is worth as much as half of the things, a door you can walk through a little less, and looking along the room as much, and more with walls all round: slanting, two of them would open. */
const FIRST = { far: 7, lines: 4, long: 2.5, things: 2, window: 1, door: 0.7, walk: [2, 0.35], off: 0.3, along: 1.2, square: 5, near: 1.5, behind: 5, out: 3, by: 1, step: 0.25 } as const;

/**
 * How good the picture is when you walk in and stand here, looking this way, the camera behind you: a number to compare places by. The camera is best in
 * your own room (or one it runs on into), not out behind a wall that has to open for it, with the room and what stands in it before you.
 */
export function firstView(layout: HomeLayout, ground: WalkWorld, aspect: number): (me: Point, yaw: number, at?: Vec3) => number {
  const plan = openPlan(layout), wide = halfWide(aspect, lensFor(aspect, armFor(aspect)));
  const panes = layout.walls.flatMap((w) => (w.openings ?? []).filter((o) => o.kind === 'window' && finite(o.at) && [...w.a, ...w.b].every(finite)).map((o): Point => {
    const k = o.at / (wallLength(w) || 1);
    return [w.a[0] + (w.b[0] - w.a[0]) * k, w.a[1] + (w.b[1] - w.a[1]) * k];
  }));
  return (me, yaw, at) => {
    const mine = plan.rooms.find((r) => pointInPolygon(me, r.polygon));
    if (!mine) return -Infinity;
    const ours = plan.rooms.filter((r) => mine.one?.has(r.id) ?? r === mine), isOurs = (p: Point) => ours.some((r) => pointInPolygon(p, r.polygon));
    const small = isSmall(plan, mine.id), arm = small ? THIRD.snug.back[0] : armFor(aspect), xs = mine.polygon.map((p) => p[0]), zs = mine.polygon.map((p) => p[1]);
    const mid: Point = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2], wideRoom = Math.max(...xs) - Math.min(...xs) > Math.max(...zs) - Math.min(...zs), back: Point = [Math.sin(yaw), Math.cos(yaw)], right: Point = [Math.cos(yaw), -Math.sin(yaw)];
    const things = plan.things.filter((t) => t.kind === 'furniture' && !t.flat && pointInPolygon(t.at[0]!, mine.polygon));
    const ways = plan.doors.filter((d) => d.opens && ([1, -1] as const).some((n) => pointInPolygon([d.at[0] + d.n[0] * n * 0.3, d.at[1] + d.n[1] * n * 0.3], mine.polygon)));
    // On a phone held upright it is always over your left shoulder.
    const over = (aspect < 0.7 ? [-1] : [1, -1]).slice(0, at ? 1 : 2).map((s) => {
      const side = s * thirdFor(aspect), cam: Point = at ? [at[0], at[2]] : [me[0] + right[0] * side + back[0] * arm, me[1] + right[1] * side + back[1] * arm];
      const on = (d: number): Point => [me[0] + ((cam[0] - me[0]) * d) / arm, me[1] + ((cam[1] - me[1]) * d) / arm];
      // Past a wall it is behind it, also where your room goes round a corner and is there again.
      let behind = 8, long = 0;
      while (behind && isOurs(on((arm * (9 - behind)) / 8))) behind--;
      for (let i = -FIRST.lines; i <= FIRST.lines; i++) {
        const a = yaw + (wide * i) / FIRST.lines, d: Point = [-Math.sin(a), -Math.cos(a)];
        let seen = 0;
        for (let t = FIRST.step; t <= FIRST.far; t += FIRST.step) { if (isOurs([cam[0] + d[0] * t, cam[1] + d[1] * t])) seen += FIRST.step; else if (seen || t > arm) break; }
        long += seen / FIRST.far / (2 * FIRST.lines + 1);
      }
      const shows = (p: Point) => { const d = less(p, cam); return Math.abs(turnBetween(yaw, Math.atan2(-d[0], -d[1]))) < wide * 0.9 && Math.hypot(...d) > arm * 0.8; };
      const inView = things.filter((t) => shows(t.at[0]!)).length, light = panes.some((p) => shows(p) && pointInPolygon([p[0] + (mid[0] - p[0]) * 0.15, p[1] + (mid[1] - p[1]) * 0.15], mine.polygon));
      const byWall = ![[ROOMY, 0], [-ROOMY, 0], [0, ROOMY], [0, -ROOMY]].every(([x, z]) => isOurs([cam[0] + x!, cam[1] + z!]));
      return long * FIRST.long + (inView / (things.length + 1)) * FIRST.things + (light ? FIRST.window : ways.some((d) => shows(d.at)) ? FIRST.door : 0) - (behind / 8) * FIRST.behind - (plan.rooms.some((r) => pointInPolygon(cam, r.polygon)) ? 0 : FIRST.out) - (behind || byWall ? FIRST.by : 0) - Math.max(0, arm * 0.95 - distance(me, cam)) * FIRST.near;
    });
    return Math.max(...over) + Math.min(clearance(ground, me, yaw, FIRST.walk[0]), FIRST.walk[0]) * FIRST.walk[1] - distance(me, mid) * FIRST.off + Math.abs(wideRoom ? back[0] : back[1]) * (mine.runsOn ? FIRST.along : FIRST.square);
  };
}

/** How far you can look from `p` before these rooms end, m, up to `max`. */
function sightIn(rooms: readonly { polygon: Point[] }[], p: Point, yaw: number, max: number): number {
  const dx = -Math.sin(yaw) * OUTLOOK.step, dz = -Math.cos(yaw) * OUTLOOK.step, n = Math.round(max / OUTLOOK.step);
  for (let i = 1; i <= n; i++) if (!rooms.some((r) => pointInPolygon([p[0] + dx * i, p[1] + dz * i], r.polygon))) return (i - 1) * OUTLOOK.step;
  return max;
}

/** Half of what a lens shows side to side, radians; `lens`: up and down, degrees. */
const halfWide = (aspect: number, lens: number) => Math.atan(Math.tan((lens * Math.PI) / 360) * (finite(aspect) ? aspect : 1));
const ramp = (v: number, none: number, all: number) => Math.max(0, Math.min(1, (v - none) / (all - none)));

/** The doorway you stand in and look through: how much you do, 0 to 1, and the side of its wall you look to (as `Stretch.rooms`). Null in none. */
function lookThrough(plan: OpenPlan, me: Point, yaw: number): { door: Doorway; much: number; to: 0 | 1 } | null {
  const look: Point = [-Math.sin(yaw), -Math.cos(yaw)];
  let best: ReturnType<typeof lookThrough> = null;
  for (const door of plan.doors) {
    if (!door.opens) continue;
    const from = less(door.at, me), across = dot(look, door.n), left = dot(from, door.n) * Math.sign(across);
    // How far it still is (less than 0: you are through), how squarely you look at it, and how far beside its middle you go through.
    const beside = Math.abs(dot(from, door.u) - (left > 0 ? (dot(look, door.u) / Math.max(Math.abs(across), 0.2)) * left : 0));
    const much = Math.min(ramp(left, THROUGH.before, THROUGH.near), ramp(left, -THROUGH.after, -THROUGH.after / 3), ramp(Math.abs(across), 0.82, 0.94), ramp(beside, door.half + 0.1, door.half - 0.1));
    if (much > (best?.much ?? 0)) best = { door, much, to: across > 0 ? 0 : 1 };
  }
  return best;
}

/**
 * The room you are in, by the one rule of docs/WALK.md "Which room is yours": the one you stand in, but in a doorway the one
 * you look into. Null where there is none.
 */
export const roomOfWalk = (layout: HomeLayout, me: Point, yaw: number): string | null => roomYours(openPlan(layout), me, yaw);

function roomYours(plan: OpenPlan, me: Point, yaw: number): string | null {
  const d = lookThrough(plan, me, yaw);
  if (d && d.much >= THROUGH.mine) {
    const n = d.to ? -1 : 1, { r } = plan.stretches[d.door.stretch] ?? { r: 0.1 };
    const p: Point = [d.door.at[0] + d.door.n[0] * n * (r + 0.3), d.door.at[1] + d.door.n[1] * n * (r + 0.3)];
    const ahead = plan.rooms.find((x) => pointInPolygon(p, x.polygon));
    if (ahead) return ahead.id;
  }
  return plan.rooms.find((x) => pointInPolygon(me, x.polygon))?.id ?? null;
}

/** How far from `p` along `d` a block is, seen from above, m; `max` when it is not on the way. */
function wayTo(b: Block, p: Point, d: Point, max: number): number {
  const x = p[0] - b.c[0], z = p[1] - b.c[1];
  const s = within(x * b.cos - z * b.sin, d[0] * b.cos - d[1] * b.sin, b.hw, [0, max]);
  return (s && within(x * b.sin + z * b.cos, d[0] * b.sin + d[1] * b.cos, b.hd, s))?.[0] ?? max;
}

/**
 * How much of the picture walls that stay would fill from this place, nearer to the camera than you are: 0 to 1. A wall
 * beside an open one, or one seen end on, is a blank slab right in front of the camera.
 */
function crowding(plan: OpenPlan, cam: Vec3, me: Point, yaw: number, pitch: number, arm: number, aspect: number, snug: number): number {
  const at: Point = [cam[0], cam[2]], room = roomYours(plan, me, yaw);
  /** Looking into a room from its doorway the walls beside it are a little further off than you are, and as much in the way. */
  const door = lookThrough(plan, me, yaw), deep = arm + (door?.much ?? 0);
  const open = [...wallsInTheWay(plan, { me, room, cam, on: cam, yaw, pitch, arm, still: OPEN.still })].map((i) => plan.faces[i]!);
  const gone = new Set(open.flatMap((f) => f.stretches));
  if (door) plan.stretches.forEach((w, i) => { if (open.some((f) => past(f, at) < 0 && inFrontOf(f, at, w))) gone.add(i); });
  /** Your own room's side of it, seen from well in front: that is the room itself, as it should be. */
  const own = (i: number) => room !== null && plan.faceOf[i]!.some((k) => plan.faces[k]!.rooms.has(room) && past(plan.faces[k]!, at) > FRONT.wall);
  const stay = plan.stretches.flatMap((s, i) => (gone.has(i) || own(i) ? [] : s.solid.filter((b) => b.y0 < 1 && distance(b.c, at) < b.hw + b.hd + deep)));
  /** Your room's walls that you look in through, the camera being out behind them. A room that runs on into the next is seen from there too. */
  const mine = plan.rooms.find((r) => r.id === room);
  const mouths = !mine || mine.runsOn || pointInPolygon(at, mine.polygon) ? [] : open.filter((f) => f.rooms.has(mine.id) && past(f, at) < 0);
  if (!stay.length && !mouths.length) return 0;
  const lens = lensFor(aspect, arm, snug, door?.much ?? 0) / 2, wide = Math.atan(Math.tan((lens * Math.PI) / 180) * (finite(aspect) ? aspect : 1));
  // In a doorway it is turned in past you, away from the shoulder it is over.
  const beside = (cam[0] - me[0]) * Math.cos(yaw) - (cam[2] - me[1]) * Math.sin(yaw);
  const framed = smooth(door?.much ?? 0);
  const ahead = yaw + turnIn(aspect, beside) * framed + (snugTurn(aspect, beside) * snug + (mine?.runsOn ? awayTurn(aspect, beside) * (1 - snug) : 0)) * (1 - framed);
  let full = 0;
  for (let i = -FAN; i <= FAN; i++) {
    const a = ahead + (wide * i) / FAN, d: Point = [-Math.sin(a), -Math.cos(a)];
    full += 1 - Math.min(deep, ...stay.map((b) => wayTo(b, at, d, deep))) / deep;
  }
  return Math.max(full / (2 * FAN + 1), beyond(mouths, at, ahead, Math.atan(Math.tan(wide) / BEYOND.low)) * (BEYOND.room + (BEYOND.door - BEYOND.room) * (door?.much ?? 0)));
}

/**
 * How much of the picture, side to side, looks past the ends of the walls you look in through: 0 to 1. What shows there is the
 * end of your room's side wall, the back of it and the floor next door, none of which is where you are.
 */
function beyond(mouths: readonly Face[], cam: Point, ahead: number, wide: number): number {
  let lo = Infinity, hi = -Infinity;
  for (const f of mouths) for (const t of [f.from + BEYOND.edge, f.to - BEYOND.edge]) {
    // Its corner on your room's side, where the side wall begins.
    const p: Point = [f.a[0] + f.u[0] * t + f.n[0] * f.r, f.a[1] + f.u[1] * t + f.n[1] * f.r];
    const a = turnBetween(ahead, Math.atan2(cam[0] - p[0], cam[1] - p[1]));
    lo = Math.min(lo, a); hi = Math.max(hi, a);
  }
  if (hi < lo) return 0;
  return Math.min(1, (Math.max(0, lo + wide) + Math.max(0, wide - hi)) / (2 * wide));
}

/** A thing that stands nearer to the camera than you do, beside the way to you: it would fill the front of the picture. */
function inFront(t: Thing, s: Sight): boolean {
  if (t.hangs.length || Math.max(...t.blocks.map((b) => b.y1)) < FRONT.low) return false;
  const x = t.at[0]![0] - s.cam[0], z = t.at[0]![1] - s.cam[2], sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
  const deep = -(x * sin + z * cos), side = x * cos - z * sin, you = (s.me[0] - s.cam[0]) * cos - (s.me[1] - s.cam[2]) * sin;
  return deep > -0.2 && deep < s.arm * Math.cos(s.pitch) - (t.kind === 'fixture' ? FRONT.lamp : FRONT.by) && side > Math.max(Math.min(0, you), you - FRONT.lane) - FRONT.side && side < Math.min(Math.max(0, you), you + FRONT.lane) + FRONT.side;
}

/** Where you and the camera are: `room` is the one you are in, `on` the camera a moment later (OPEN.soon), `still` how long you have stood still, s. */
export type Sight = { me: Point; room: string | null; cam: Vec3; on: Vec3; yaw: number; pitch: number; arm: number; still: number };

/** Something that opens: 1 as ever, 0 gone; and how long ago it was last in the way, s. */
export type Fade = { shown: number; rest: number };
export type OpenState = { faces: Fade[]; stretches: Fade[]; things: Fade[] };
const shutNow = (): Fade => ({ shown: 1, rest: Infinity });
export const allShut = (p: OpenPlan): OpenState => ({ faces: p.faces.map(shutNow), stretches: p.stretches.map(shutNow), things: p.things.map(shutNow) });

/** The camera's distance from a face, m: 0 on it, less on its way through the wall and beyond. */
const past = (f: Face, p: Point) => dot(less(p, f.a), f.n) - f.r;

/** Something at `p` stands between the camera and this open wall: seen through it, it would hide the room. */
function between(f: Face, cam: Point, p: Point): boolean {
  const c = past(f, cam), d = past(f, p);
  if (d > -0.01 || d <= c) return false; // in your room, or behind the camera
  const k = c / (c - d), t = dot(less([cam[0] + (p[0] - cam[0]) * k, cam[1] + (p[1] - cam[1]) * k], f.a), f.u);
  return t > f.from && t < f.to;
}

/** Any of this wall stands between the camera and that open one. */
function inFrontOf(f: Face, cam: Point, w: Stretch): boolean {
  for (let k = 0; k < 7; k++) if (between(f, cam, at(w, w.from + ((w.to - w.from) * (k + 0.5)) / 7, 0))) return true;
  return false;
}

/** This room is small enough to have a picture of its own, and has its own walls all round. */
export const isSmall = (plan: OpenPlan, id: string) => plan.rooms.some((r) => r.id === id && !r.runsOn && polygonArea(r.polygon) < SNUG.none);

/** You look into a small room (THIRD.snug) through this one open wall of it, the camera out behind it: which face, or -1. Through two walls at once, past a corner, it is none. */
export function mouthOf(plan: OpenPlan, state: OpenState, s: Sight): number {
  const mine = plan.rooms.find((r) => r.id === s.room), cam: Point = [s.cam[0], s.cam[2]];
  if (!mine || !isSmall(plan, mine.id) || pointInPolygon(cam, mine.polygon)) return -1;
  const open = plan.faces.flatMap((f, i) => (f.rooms.has(mine.id) && state.faces[i]!.rest < OPEN.hold && past(f, cam) < 0 ? [i] : []));
  return open.length === 1 ? open[0]! : -1;
}

/** Any of this wall stands in the picture, nearer than `deep`, m: lines are felt out to both sides of the way the camera looks. */
function inPicture(w: Stretch, cam: Point, yaw: number, deep: number): boolean {
  for (let i = -FAN; i <= FAN; i++) {
    const a = yaw + (SIGHT * i) / FAN, d: Point = [-Math.sin(a), -Math.cos(a)];
    if (w.solid.some((b) => wayTo(b, cam, d, deep) < deep)) return true;
  }
  return false;
}

/** The faces that are in the way now: they hide you or the dot, the camera is all but in them, or they shut out a room you are well inside of. */
export function wallsInTheWay(plan: OpenPlan, s: Sight): Set<number> {
  const { stretches, faces, faceOf, rooms } = plan, out = new Set<number>();
  const c = Math.cos(s.pitch), back: Vec3 = [Math.sin(s.yaw) * c, -Math.sin(s.pitch), Math.cos(s.yaw) * c];
  const cams = [s.cam, s.on].map((p): Vec3 => [p[0] + back[0] * OPEN.lead, p[1] + back[1] * OPEN.lead, p[2] + back[2] * OPEN.lead]);
  const far = s.arm + DOT_ON, ahead: Vec3 = [s.cam[0] - back[0] * far, s.cam[1] - back[1] * far, s.cam[2] - back[2] * far];
  const cos = Math.cos(s.yaw), sin = Math.sin(s.yaw);
  const body = BODY.map(([x, y]): Vec3 => [s.me[0] + cos * x, y, s.me[1] - sin * x]);
  stretches.forEach((w, i) => {
    const mine = dot(less(s.me, w.a), w.n), its = dot(less([s.cam[0], s.cam[2]], w.a), w.n);
    // Seen from above, is it anywhere near the way from the camera to you?
    if (mine * its > 0 && Math.min(Math.abs(mine), Math.abs(its)) > w.r + OPEN.lead + 1) return;
    /** The dot looks past you: a wall behind you is in its way, not the one you both look at. */
    const over = mine * its < 0;
    const hides = w.solid.some((b) => gapTo(b, s.cam) < OPEN.wall || cams.some((p) => (over && meets(b, p, ahead)) || body.some((q) => gapTo(b, q) > 0 && meets(b, p, q))));
    // The side that opens is yours, also when the camera is on it and only about to go through; standing in the wall itself, in a doorway, the one the camera is not on.
    if (hides) out.add(faceOf[i]![(Math.abs(mine) <= w.r && Math.abs(its) > w.r ? its < 0 : mine > 0) ? 0 : 1]);
  });
  // In a doorway the wall round it goes, corner to corner: you see the room you go into, not a frame with your back in it.
  const d = lookThrough(plan, s.me, s.yaw), own = d && stretches[d.door.stretch];
  if (d && own && dot(less([s.cam[0], s.cam[2]], own.a), own.n) * (d.to ? -1 : 1) < 0) out.add(faceOf[d.door.stretch]![d.to]);
  const home = rooms.find((r) => r.id === s.room), at: Point = [s.cam[0], s.cam[2]];
  if (!home || pointInPolygon(at, home.polygon)) return out;
  const one = home.one ?? new Set([home.id]), inOne = rooms.some((r) => one.has(r.id) && pointInPolygon(at, r.polygon));
  faces.forEach((f, i) => {
    if (out.has(i) || past(f, at) > 0.02) return;
    const own = f.rooms.has(home.id), inside = past(f, s.me);
    if (own && inside > (s.still >= OPEN.still ? 0 : OPEN.inside)) out.add(i);
    // (Not one you stand in the doorway of.) The others your room has, round its corner, and where it runs on into the next one that one's too: if they fill the front of the picture.
    else if ((inside > OPEN.inside || inside < -2 * f.r - 0.05) && (own || (!inOne && [...f.rooms].some((id) => one.has(id)))) && f.stretches.some((k) => inPicture(stretches[k]!, at, s.yaw, s.arm))) out.add(i);
  });
  return out;
}

/**
 * What is open `dt` seconds on. What is in the way goes in OPEN.fade, and comes back when it has not been for OPEN.hold.
 * With an open wall goes all that stands between it and the camera. `instant` (Reduce Motion, walking in): there at once.
 * True while something still changes, or will: then there is more to draw.
 */
export function moveOpen(plan: OpenPlan, state: OpenState, s: Sight | null, dt: number, instant = false): boolean {
  const { stretches, faces, things } = plan;
  let more = false;
  /** `since`: how long ago it was in the way, s (0: it is now; Infinity: it was not that we know of). */
  const go = (f: Fade, since: number, clear = false) => {
    f.rest = Math.min(since, clear ? Math.max(f.rest + dt, OPEN.hold) : f.rest + dt);
    const open = f.rest < OPEN.hold, to = open ? 0 : 1;
    f.shown = instant ? to : to ? Math.min(1, f.shown + dt / OPEN.fade) : Math.max(0, f.shown - dt / OPEN.fade);
    if (!open && f.shown === 1) f.rest = Infinity; // shut, and at rest
    if (f.shown !== to || (open && since > 0)) more = true;
    return open;
  };
  const cam: Point | null = s && [s.cam[0], s.cam[2]], needed = s ? wallsInTheWay(plan, s) : null;
  const gone = new Map<number, number>(), away = new Map<number, number>(), nil = Infinity;
  const sooner = (m: Map<number, number>, i: number, since: number) => { if (since < (m.get(i) ?? nil)) m.set(i, since); };
  /** The open walls the camera has passed, or is about to. */
  const open = faces.flatMap((f, i) => (go(state.faces[i]!, needed?.has(i) ? 0 : nil) && cam && past(f, cam) <= OPEN.lead ? [{ f, since: state.faces[i]!.rest }] : []));
  for (const { f, since } of open) for (const i of f.stretches) sooner(gone, i, since);
  const through = cam ? open.filter(({ f }) => past(f, cam) < 0) : [];
  if (cam) for (const { f, since } of through) stretches.forEach((w, i) => {
    if (since < (gone.get(i) ?? nil) && inFrontOf(f, cam, w)) sooner(gone, i, since);
  });
  /** You and the camera are on one side of this wall, and it is well away from it. */
  const behindBoth = (w: Stretch) => { const its = dot(less(cam!, w.a), w.n); return its * dot(less(s!.me, w.a), w.n) > 0 && Math.abs(its) > w.r + OPEN.clear; };
  stretches.forEach((w, i) => go(state.stretches[i]!, gone.get(i) ?? nil, !!cam && behindBoth(w)));
  if (s && cam) things.forEach((t, i) => {
    if (t.flat) return;
    const lamp = t.kind === 'fixture';
    if (inFront(t, s) || t.blocks.some((b) => gapTo(b, s.cam) < (lamp ? OPEN.lamp : OPEN.near) || SEEN_AT.some((y) => meets(b, s.cam, [s.me[0], y, s.me[1]], 0.04)))) { away.set(i, 0); return; }
    for (const k of t.hangs) sooner(away, i, gone.get(k) ?? nil);
    for (const k of t.on) sooner(away, i, away.get(k) ?? nil);
    for (const { f, since } of through) if (t.at.some((p) => between(f, cam, p))) sooner(away, i, since);
    for (const k of t.against) if (gone.has(k) && seenFromBehind(stretches[k]!, cam, s.me, t.at[0]!)) sooner(away, i, gone.get(k)!);
  });
  /** It is further from the camera than you are, straight ahead. */
  const pastYou = (t: Thing) => { const x = -Math.sin(s!.yaw), z = -Math.cos(s!.yaw); return t.at.every((p) => (p[0] - s!.me[0]) * x + (p[1] - s!.me[1]) * z > OPEN.clear); };
  things.forEach((t, i) => go(state.things[i]!, away.get(i) ?? nil, !!s && pastYou(t)));
  return more;
}

/** A tall thing against a wall that has gone: from the camera's side you look at its back. */
function seenFromBehind(w: Stretch, cam: Point, me: Point, p: Point): boolean {
  const side = Math.sign(dot(less(me, w.a), w.n)) || 1, d = less(p, cam), far = Math.hypot(...d) || 1;
  return dot(less(cam, w.a), w.n) * side < w.r && dot(less(p, w.a), w.n) * side > 0 && (dot(d, w.n) * side) / far > FROM_BEHIND;
}

/** Tests: what of a home still hides you from the camera, standing like this with these things open. */
export function stillHides(plan: OpenPlan, state: OpenState, me: Point, cam: Vec3): string[] {
  const body = BODY.slice(0, 3).map(([, y]): Vec3 => [me[0], y, me[1]]), hides = (b: Block) => body.some((p) => meets(b, cam, p));
  return [
    ...plan.stretches.flatMap((s, i) => (state.stretches[i]!.shown > 0 && s.solid.some(hides) ? [`wall ${s.wall}`] : [])),
    ...plan.things.flatMap((t, i) => (state.things[i]!.shown > 0 && t.blocks.some(hides) ? [t.id] : [])),
  ];
}
