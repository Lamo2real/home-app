/**
 * Make the plan neat (docs/LAYOUT-EDITOR.md): every corner and edge of the owner's own floor plan exact, nothing
 * invented. Wall ends meet, nearly straight walls become straight, walls nearly in line share one line, and rooms,
 * furniture and lamps go the same way their walls went. Nothing is added, removed or moved more than 0.15 m.
 */
import type { Furniture, HomeLayout } from '../../../shared/contract';
import { furnitureSize } from './catalog';
import { distance, isSelfIntersecting, polygonArea, r6, validate, WALL_DEFAULTS, type Point } from './layout-edit';

export interface Neat { layout: HomeLayout; joined: number; straightened: number; linedUp: number; rooms: number; most: number }

const JOIN = 0.12;
const SQUARE = (2.5 * Math.PI) / 180;
const LINE = 0.05;
const REACH = 0.15;
const TINY = 2e-6;
const HAIR = 0.005;

interface Steps { join: boolean; square: boolean; line: boolean }
/** A straight wall in the home's own frame: it runs along axis `1 - k` and its line is coordinate `k`. */
interface Run { wall: number; k: 0 | 1; was: number; now: number; from: number; to: number }

/** The length-weighted direction of the walls, within a quarter turn. Nearly level counts as level. */
function mainDirection(l: HomeLayout): number {
  let s = 0, c = 0;
  for (const w of l.walls) {
    const len = distance(w.a, w.b), a = 4 * Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]);
    s += len * Math.sin(a);
    c += len * Math.cos(a);
  }
  const phi = Math.atan2(s, c) / 4;
  return Math.abs(phi) < SQUARE / 2 ? 0 : phi;
}

function pass(l: HomeLayout, steps: Steps) {
  const phi = mainDirection(l), cos = Math.cos(phi), sin = Math.sin(phi);
  const turn = ([x, z]: Point): Point => [x * cos + z * sin, z * cos - x * sin];
  const back = ([u, v]: Point): Point => [u * cos - v * sin, u * sin + v * cos];
  // To the centimetre; a turned home keeps micrometres, or its straight walls would come out crooked.
  const cm = (v: number) => (phi === 0 ? r6(Math.round(v * 100) / 100) : v);
  const round = (p: Point): Point => [r6(cm(p[0])), r6(cm(p[1]))];
  const locked = (end: number) => !!l.walls[end >> 1]!.locked;

  const was: Point[] = l.walls.flatMap((w) => [turn(w.a), turn(w.b)]);
  const ends: Point[] = was.map((p) => [p[0], p[1]]);
  // Ends that meet are one node.
  const node = ends.map((_, i) => i);
  const root = (p: number[], i: number): number => (p[i] === i ? i : (p[i] = root(p, p[i]!)));
  const near = steps.join ? JOIN : 0.001;
  for (let i = 0; i < ends.length; i++) {
    for (let j = 0; j < i; j++) {
      if ((i ^ j) !== 1 && distance(ends[i]!, ends[j]!) < near) node[root(node, i)] = root(node, j);
    }
  }
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

  // One class per shared coordinate: k = 0 is a line up the plan, k = 1 a line across it.
  const same = [ends.map((_, i) => root(node, i)), ends.map((_, i) => root(node, i))] as const;
  const runs: Run[] = [];
  l.walls.forEach((w, wi) => {
    const a = was[2 * wi]!, b = was[2 * wi + 1]!;
    const du = Math.abs(b[0] - a[0]), dv = Math.abs(b[1] - a[1]);
    const off = Math.atan2(Math.min(du, dv), Math.max(du, dv));
    // A locked wall stays as it is: a crooked one is no line for others.
    if (off > SQUARE || ((!steps.square || w.locked) && off > 1e-5)) return;
    const k = du >= dv ? 1 : 0, o = (1 - k) as 0 | 1;
    same[k][root(same[k], 2 * wi)] = root(same[k], 2 * wi + 1);
    runs.push({ wall: wi, k, was: (a[k] + b[k]) / 2, now: 0, from: Math.min(a[o], b[o]), to: Math.max(a[o], b[o]) });
  });
  const lined = new Set<number>();
  if (steps.line) {
    runs.forEach((r, i) => runs.slice(0, i).forEach((s) => {
      const gap = Math.abs(r.was - s.was);
      if (r.k !== s.k || gap >= LINE || Math.max(r.from, s.from) - Math.min(r.to, s.to) > JOIN) return;
      same[r.k][root(same[r.k], 2 * r.wall)] = root(same[r.k], 2 * s.wall);
      if (gap > TINY) for (const { wall } of [r, s]) if (!l.walls[wall]!.locked) lined.add(wall);
    }));
  }
  for (const k of [0, 1] as const) {
    const groups = new Map<number, number[]>();
    ends.forEach((_, i) => {
      const g = root(same[k], i);
      groups.set(g, [...(groups.get(g) ?? []), i]);
    });
    for (const g of groups.values()) {
      // What shares a line with a locked wall comes to the locked wall, exactly.
      const held = g.filter(locked);
      const value = held.length ? mean(held.map((i) => was[i]![k])) : cm(mean(g.map((i) => was[i]![k])));
      for (const i of g) ends[i]![k] = value;
    }
  }
  // An end that stops just short of (or past) another wall's middle goes onto its line.
  if (steps.join) {
    ends.forEach((p, i) => {
      if (ends.some((_, j) => j !== i && root(node, j) === root(node, i))) return;
      for (const r of runs) {
        const o = 1 - r.k, line = ends[2 * r.wall]![r.k]!;
        if (r.wall !== i >> 1 && Math.abs(p[r.k]! - line) < JOIN && p[o]! > r.from + JOIN && p[o]! < r.to - JOIN) p[r.k] = line;
      }
    });
  }
  const final = ends.map((p): Point => { const [x, z] = back(p); return [r6(x), r6(z)]; });
  // A locked wall stays exactly where it is, and what meets it comes to it (docs/LAYOUT-EDITOR.md "Layers, lock and groups").
  l.walls.forEach((w, wi) => {
    if (!w.locked) return;
    for (const [end, p] of [[2 * wi, w.a], [2 * wi + 1, w.b]] as const) {
      const at = root(node, end);
      ends.forEach((_, i) => { if (root(node, i) === at && !locked(i)) final[i] = [p[0], p[1]]; });
      final[end] = [p[0], p[1]];
    }
  });
  // Between two locked corners a wall can stay a little crooked: its middle is where it is, before and after.
  for (const r of runs) r.now = locked(2 * r.wall) ? r.was : mean([0, 1].map((e) => turn(final[2 * r.wall + e]!)[r.k]));

  const walls = l.walls.map((w, wi) => {
    if (w.locked) return w;
    const a = final[2 * wi]!, b = final[2 * wi + 1]!, len = distance(a, b);
    const openings = w.openings?.map((o) => {
      const at = r6(Math.max(o.width / 2, Math.min(o.at, len - o.width / 2)));
      return Math.abs(at - o.at) > TINY ? { ...o, at } : o;
    });
    return { ...w, a, b, ...(openings ? { openings } : {}) };
  });

  // A room keeps to one side of each wall, the middle line or a face, so its edge along that wall stays straight.
  const rooms = l.rooms.map((r) => {
    if (r.locked) return r;
    const corners = r.polygon.map(turn);
    const picks = corners.map((q) => ([0, 1] as const).map((k) => {
      let best = REACH + TINY, found: Run | null = null;
      for (const run of runs) {
        const along = q[1 - k]!, t = (l.walls[run.wall]!.thickness ?? WALL_DEFAULTS.thickness) / 2;
        if (run.k !== k || along < run.from - REACH || along > run.to + REACH) continue;
        const miss = Math.min(...[0, t, -t].map((face) => Math.abs(q[k] - run.was - face)));
        if (miss < best) { best = miss; found = run; }
      }
      return found;
    }));
    const polygon = corners.map((q, i) => {
      const out: Point = [q[0], q[1]];
      for (const k of [0, 1] as const) {
        const run = picks[i]![k];
        if (!run) continue;
        const t = (l.walls[run.wall]!.thickness ?? WALL_DEFAULTS.thickness) / 2;
        const off = mean(corners.filter((_, j) => picks[j]![k] === run).map((c) => c[k] - run.was));
        const face = [0, t, -t].reduce((a, b) => (Math.abs(off - b) < Math.abs(off - a) ? b : a));
        out[k] = run.now + face;
      }
      return round(back(out));
    });
    return { ...r, polygon };
  });

  // What stands against a straight wall goes as far as the wall went.
  const follow = (p: Point, half: (k: 0 | 1) => number): Point => {
    const q = turn(p), d: Point = [0, 0], best = [Infinity, Infinity];
    for (const r of runs) {
      const along = q[1 - r.k]!;
      const gap = Math.abs(q[r.k]! - r.was) - (l.walls[r.wall]!.thickness ?? WALL_DEFAULTS.thickness) / 2 - half(r.k);
      if (gap > LINE || along < r.from || along > r.to || Math.abs(gap) >= best[r.k]!) continue;
      best[r.k] = Math.abs(gap);
      // Flush stays flush: never left a hair inside the wall it stands against. More than a hair is meant (a wall lamp,
      // a rug that reaches under the wall) and goes exactly as far as the wall.
      const off = q[r.k]! - r.was, side = Math.sign(off), moved = r.now - r.was, hair = gap < 0 && gap > -HAIR ? -gap : 0;
      d[r.k] = Math.abs(moved) < TINY ? 0 : moved + side * hair;
    }
    if (Math.abs(d[0]) < TINY && Math.abs(d[1]) < TINY) return p;
    const to = back([q[0] + d[0], q[1] + d[1]]);
    return [r6(to[0]), r6(to[1])];
  };
  const half = (f: Furniture) => (k: 0 | 1) => {
    const [w, , d] = furnitureSize(f), t = ((f.rotation ?? 0) * Math.PI) / 180 + phi;
    const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
    return (k === 0 ? c * w + s * d : s * w + c * d) / 2;
  };
  const moved = new Map<string, Point>();
  const furniture = l.furniture.map((f) => {
    // A piece with a locked lamp on it stays under that lamp.
    if (f.locked || l.fixtures.some((x) => x.locked && x.standsOn === f.id)) return f;
    const p: Point = [f.position[0], f.position[2]], to = follow(p, half(f));
    if (to === p) return f;
    moved.set(f.id, [to[0] - p[0], to[1] - p[1]]);
    return { ...f, position: [to[0], f.position[1], to[1]] as Furniture['position'] };
  });
  const fixtures = l.fixtures.map((x) => {
    if (x.locked) return x;
    const p: Point = [x.position[0], x.position[2]];
    const ride = x.standsOn === undefined ? undefined : moved.get(x.standsOn);
    const to = x.standsOn === undefined ? follow(p, () => 0.1) : ride ? ([r6(p[0] + ride[0]), r6(p[1] + ride[1])] as Point) : p;
    return to === p ? x : { ...x, position: [to[0], x.position[1], to[1]] as typeof x.position };
  });

  // Corners, not wall ends, and only where two ends were apart.
  const corners = new Set<number>();
  final.forEach((p, i) => final.forEach((q, j) => {
    if (j < i && root(node, i) === root(node, j) && distance(was[i]!, was[j]!) > 0.002 && distance(p, q) < 0.001) corners.add(root(node, i));
  }));
  const angle = (a: Point, b: Point) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  return {
    layout: { ...l, walls, rooms, furniture, fixtures },
    joined: corners.size,
    straightened: runs.filter((r) => Math.abs(angle(walls[r.wall]!.a, walls[r.wall]!.b) - angle(l.walls[r.wall]!.a, l.walls[r.wall]!.b)) > 1e-5).length,
    linedUp: lined.size,
  };
}

/** Every point of the plan that could move, in one order. */
const points = (l: HomeLayout): Point[] => [
  ...l.walls.flatMap((w) => [w.a, w.b]),
  ...l.rooms.flatMap((r) => r.polygon),
  ...[...l.furniture, ...l.fixtures].map((f): Point => [f.position[0], f.position[2]]),
];
const shifts = (a: HomeLayout, b: HomeLayout) => {
  const to = points(b);
  return points(a).map((p, i) => distance(p, to[i]!));
};

/** Nothing moved too far, no wall or room broke, and the plan has no warning it did not have. */
function sound(before: HomeLayout, after: HomeLayout): boolean {
  if (shifts(before, after).some((d) => d > REACH + 1e-6)) return false;
  if (after.walls.some((w) => distance(w.a, w.b) < 0.01 || (w.openings ?? []).some((o) => o.width > distance(w.a, w.b) + 1e-6))) return false;
  const broke = after.rooms.some((r, i) => {
    const old = before.rooms[i]!.polygon, area = polygonArea(old);
    return (isSelfIntersecting(r.polygon) && !isSelfIntersecting(old)) || Math.abs(polygonArea(r.polygon) - area) > area * 0.08;
  });
  if (broke) return false;
  const had = new Set(validate(before).map((w) => JSON.stringify(w.ref)));
  return validate(after).every((w) => had.has(JSON.stringify(w.ref)));
}

const STEPS: Steps[] = [
  { join: true, square: true, line: true },
  { join: true, square: true, line: false },
  { join: true, square: false, line: false },
  { join: false, square: false, line: false },
];

export function neatLayout(layout: HomeLayout): Neat {
  const nothing: Neat = { layout, joined: 0, straightened: 0, linedUp: 0, rooms: 0, most: 0 };
  if (!layout.walls.length) return nothing;
  for (const steps of STEPS) {
    let out = layout, joined = 0, straightened = 0, linedUp = 0, settled = false;
    // Again until nothing changes, so that neat stays neat.
    for (let i = 0; i < 6 && !settled; i++) {
      const next = pass(out, steps);
      settled = shifts(out, next.layout).every((d) => d < TINY);
      if (settled) break;
      out = next.layout;
      joined = Math.max(joined, next.joined);
      straightened = Math.max(straightened, next.straightened);
      linedUp = Math.max(linedUp, next.linedUp);
    }
    if (!settled || !sound(layout, out)) continue;
    const all = shifts(layout, out), most = r6(Math.max(0, ...all));
    if (most < TINY) return nothing;
    const rooms = out.rooms.filter((r, i) => r.polygon.some((p, j) => distance(p, layout.rooms[i]!.polygon[j]!) > TINY)).length;
    return { layout: { ...out, placeholder: false }, joined, straightened, linedUp, rooms, most };
  }
  return nothing;
}
