/**
 * The home stands against its building's outside wall (docs/BUILDING.md "Against the outside wall"): a flat's windows
 * are in the house's own walls, but the saved placement comes from a pin on a map and is often some metres in. For the
 * 3D view only, the building is moved (and turned, when the compass is off) under the home until the window wall is
 * flush with the wall that faces the same way. Nothing saved changes. Plan metres throughout.
 */
import type { Building, LayoutRoom, Wall } from '../../../shared/contract';
import { homeMiddle, moveBuilding, pointInRing, turn, turnBuilding, type P2 } from './building';

/** A wall already this near to the building's is left where it is. */
export const FLUSH_M = 0.15;
/** A second side of a corner home slides at most this far to its own wall. */
const CORNER_M = 8;
/** A building's wall can be the home's when it faces within 35 degrees of it (a compass is that far off at worst)… */
const FACING = Math.cos((35 * Math.PI) / 180);
/** …and is the second side of a corner home only when it runs the same way, within 10. */
const PARALLEL = Math.cos((10 * Math.PI) / 180);
/** Shorter pieces of an outline are jogs, not walls a home stands against… */
const SHORT_M = 3;
/** …and so is a piece that runs aslant the building and is under half its longest wall: a cut-off or rounded corner. */
const ASLANT = 20;
/** How far past the end of a building's wall the home's wall may be and still face it. */
const PAST_END = 1;

/** A piece of the home's outside: its middle, which way it faces, half its thickness and how much it counts. */
type Face = { c: P2; n: P2; half: number; weight: number };
/** A wall of the building: its two ends and the way out of the house. */
type Edge = { a: P2; b: P2; n: P2 };
type Match = { face: Face; edge: Edge; d: number };

const DEG = 180 / Math.PI;
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const off = (p: P2, n: P2, by: number): P2 => [p[0] + n[0] * by, p[1] + n[1] * by];
const span = (a: P2, b: P2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const heading = (a: P2, b: P2) => Math.atan2(b[1] - a[1], b[0] - a[0]) * DEG;
/** An angle brought within 45 degrees of zero: walls that run square to each other are the same way. */
const square = (deg: number) => deg - 90 * Math.round(deg / 90);

/** Which way the walls round these shapes run, in degrees (square walls counted as one way), by their length. */
function axisOf(shapes: readonly (readonly P2[])[]): number {
  let x = 0, y = 0;
  for (const r of shapes) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!, turns = (heading(a, b) * 4) / DEG, length = span(a, b);
    x += length * Math.cos(turns);
    y += length * Math.sin(turns);
  });
  return (Math.atan2(y, x) * DEG) / 4;
}

/** The home's windows in outside walls; with none drawn, its outside walls themselves. Only those square to the home. */
function faces(rooms: readonly P2[][], walls: readonly Wall[]): Face[] {
  const inside = (p: P2) => rooms.some((r) => pointInRing(p, r));
  /** The way out from `c` across a line with normal `n`; null between two rooms, or in the open. */
  const out = (c: P2, n: P2): P2 | null => {
    const one = inside(off(c, n, 0.3)), other = inside(off(c, n, -0.3));
    return one === other ? null : one ? [-n[0], -n[1]] : n;
  };
  let found: Face[] = [];
  for (const w of walls) {
    const length = span(w.a, w.b);
    if (!(length > 0.2)) continue;
    const u: P2 = [(w.b[0] - w.a[0]) / length, (w.b[1] - w.a[1]) / length];
    for (const o of w.openings ?? []) {
      if (o.kind !== 'window' || !Number.isFinite(o.at) || !(o.width > 0)) continue;
      const c = off(w.a, u, o.at), n = out(c, [u[1], -u[0]]);
      if (n) found.push({ c, n, half: (w.thickness ?? 0.12) / 2, weight: o.width });
    }
  }
  if (!found.length) for (const r of rooms) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!, length = span(a, b);
    if (!(length > 0.2)) return;
    const c: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = out(c, [(b[1] - a[1]) / length, -(b[0] - a[0]) / length]);
    if (n) found.push({ c, n, half: 0.06, weight: length });
  });
  // A bay's slanted sides say nothing about which way the home's front is.
  const axis = axisOf(rooms), upright = found.filter((f) => Math.abs(square(heading([0, 0], f.n) - axis)) < 10);
  return upright.length ? upright : found;
}

/** An outline without the points that only break a straight wall in two. */
function straight(ring: readonly P2[]): P2[] {
  const out = ring.filter((p, i) => span(p, ring[(i + 1) % ring.length]!) > 0.01);
  for (let i = 0; out.length > 3 && i < out.length;) {
    const a = out[(i + out.length - 1) % out.length]!, p = out[i]!, b = out[(i + 1) % out.length]!;
    const turn = Math.abs(heading(p, b) - heading(a, p));
    if (Math.min(turn, 360 - turn) < 3) out.splice(i, 1);
    else i++;
  }
  return out;
}

/** A house's walls on the plan: its outline and its courtyards. */
export type Shell = { footprint: readonly P2[]; holes?: readonly (readonly P2[])[] };

/** The building's walls, each with its way out of the house: round the outline and into every courtyard. */
function edges(b: Shell): Edge[] {
  const rings = [b.footprint, ...(b.holes ?? [])].map(straight), axis = axisOf(rings);
  const longest = Math.max(0, ...rings.flatMap((r) => r.map((a, i) => span(a, r[(i + 1) % r.length]!))));
  return rings.flatMap((ring, k) => {
    return ring.flatMap((a, i) => {
      const q = ring[(i + 1) % ring.length]!, length = span(a, q);
      if (length < SHORT_M || (length < longest / 2 && Math.abs(square(heading(a, q) - axis)) > ASLANT)) return [];
      let n: P2 = [(q[1] - a[1]) / length, -(q[0] - a[0]) / length];
      const mid: P2 = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2];
      // Out of the house is out of the outline, and into a courtyard.
      if (pointInRing(off(mid, n, 0.05), ring) === (k === 0)) n = [-n[0], -n[1]];
      return [{ a, b: q, n }];
    });
  });
}

/** How far the building's wall lies beyond the home's face, along the wall's way out; null when it is not in front of it. */
function gap(f: Face, e: Edge, facing: number): number | null {
  if (dot(f.n, e.n) < facing) return null;
  const length = span(e.a, e.b), along: P2 = [(e.b[0] - e.a[0]) / length, (e.b[1] - e.a[1]) / length];
  const t = dot([f.c[0] - e.a[0], f.c[1] - e.a[1]], along);
  if (t < -PAST_END || t > length + PAST_END) return null;
  return dot([e.a[0] - f.c[0], e.a[1] - f.c[1]], e.n) - f.half;
}

/** The building's wall each face looks at, the best one first: much window, little way to go. */
function matches(all: Face[], sides: Edge[], facing = FACING): Match[] {
  const by = new Map<Edge, { face: Face; d: number; weight: number }>();
  for (const face of all) {
    // A wall of the building behind the home counts for much less than one before it, and a slanted one for less.
    let best: { edge: Edge; d: number; cost: number } | null = null;
    for (const edge of sides) {
      const d = gap(face, edge, facing);
      if (d === null) continue;
      const cost = (d >= -FLUSH_M ? Math.abs(d) : -3 * d) + 10 * (1 - dot(face.n, edge.n));
      if (!best || cost < best.cost) best = { edge, d, cost };
    }
    if (!best) continue;
    const had = by.get(best.edge);
    if (!had) by.set(best.edge, { face, d: best.d, weight: face.weight });
    else {
      had.weight += face.weight;
      // The wall that stands furthest out is the one to set flush.
      if (best.d < had.d) { had.face = face; had.d = best.d; }
    }
  }
  return [...by].sort(([, p], [, q]) => q.weight / (1 + Math.abs(q.d)) - p.weight / (1 + Math.abs(p.d))).map(([edge, m]) => ({ face: m.face, edge, d: m.d }));
}

/**
 * The building as it is drawn round the home, and the degrees to add to north with it (0 unless it had to be turned to
 * stand square to the home's walls). `drawn`: the walls to measure by when a house file's are drawn and not the map's.
 */
export function seatHome(building: Building, rooms: readonly LayoutRoom[], walls: readonly Wall[], drawn?: Shell | null): { building: Building; turn: number } {
  // A balcony is outside the house's wall: the windows onto it are outside windows, and it hangs out like a real one.
  const shapes = rooms.filter((r) => r.archetype !== 'balcony')
    .map((r) => (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) as P2[]).filter((r) => r.length > 2);
  const shell: Shell = drawn ?? building;
  const all = faces(shapes, walls), first = matches(all, edges(shell))[0];
  if (!first) return { building, turn: 0 };
  let turned = heading([0, 0], first.face.n) - heading([0, 0], first.edge.n);
  turned -= 360 * Math.round(turned / 360);
  if (Math.abs(turned) < 0.5) turned = 0;
  const middle = homeMiddle([...rooms]);
  /** Where the measured walls are after the turn and the moves so far. */
  let shift: P2 = [0, 0];
  const now = (): Edge[] => {
    const to = (p: P2): P2 => { const [x, z] = turn(p, turned, middle); return [x + shift[0], z + shift[1]]; };
    return edges({ footprint: shell.footprint.map(to), holes: (shell.holes ?? []).map((r) => r.map(to)) });
  };
  const main = matches([first.face], now())[0];
  if (main) {
    const { n } = main.edge;
    if (Math.abs(main.d) > FLUSH_M) shift = [-n[0] * main.d, -n[1] * main.d];
    const side = matches(all.filter((f) => Math.abs(dot(f.n, main.face.n)) < 0.5), now(), PARALLEL)[0];
    if (side && Math.abs(side.d) > FLUSH_M) {
      // Along the first wall, so that one stays flush.
      const along: P2 = [-n[1], n[0]], slide = side.d / dot(along, side.edge.n);
      if (Math.abs(slide) <= CORNER_M) shift = [shift[0] - along[0] * slide, shift[1] - along[1] * slide];
    }
  }
  if (!turned && !shift[0] && !shift[1]) return { building, turn: 0 };
  const out = turned ? turnBuilding(building, turned, middle) : building;
  return { building: moveBuilding(out, shift[0], shift[1]), turn: turned };
}
