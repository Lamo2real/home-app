/**
 * The home stands against its building's outside wall (docs/BUILDING.md "Against the outside wall"): a flat's windows
 * are in the house's own walls, but the saved placement comes from a pin on a map and is often some metres in. For the
 * 3D view only, the building is moved (and turned, when the compass is off) under the home until the window wall is
 * flush with the wall that faces the same way. Nothing saved changes. Plan metres throughout.
 */
import type { Building, LayoutRoom, Wall } from '../../../shared/contract';
import { homeMiddle, moveBuilding, pointInRing, turnBuilding, type P2 } from './building';

/** A wall already this near to the building's is left where it is. */
export const FLUSH_M = 0.35;
/** A second side of a corner home moves at most this far to its own wall. */
const CORNER_M = 6;
/** A building's wall counts when it faces within this of the home's wall (cosine of 45 degrees). */
const FACING = 0.707;
/** How far past the end of a building's wall the home's wall may be and still face it. */
const PAST_END = 1;

/** A piece of the home's outside: its middle, which way it faces, half its thickness and how much it counts. */
type Face = { c: P2; n: P2; half: number; weight: number };
/** A wall of the building: its two ends and the way out of the house. */
type Edge = { a: P2; b: P2; n: P2 };

const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
const off = (p: P2, n: P2, by: number): P2 => [p[0] + n[0] * by, p[1] + n[1] * by];

/** The home's windows in outside walls; with none drawn, its outside walls themselves. */
function faces(rooms: readonly P2[][], walls: readonly Wall[]): Face[] {
  const inside = (p: P2) => rooms.some((r) => pointInRing(p, r));
  /** The way out from `c` across a line with normal `n`; null between two rooms, or in the open. */
  const out = (c: P2, n: P2): P2 | null => {
    const one = inside(off(c, n, 0.3)), other = inside(off(c, n, -0.3));
    return one === other ? null : one ? [-n[0], -n[1]] : n;
  };
  const found: Face[] = [];
  for (const w of walls) {
    const length = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(length > 0.2)) continue;
    const u: P2 = [(w.b[0] - w.a[0]) / length, (w.b[1] - w.a[1]) / length];
    for (const o of w.openings ?? []) {
      if (o.kind !== 'window' || !Number.isFinite(o.at) || !(o.width > 0)) continue;
      const c = off(w.a, u, o.at), n = out(c, [u[1], -u[0]]);
      if (n) found.push({ c, n, half: (w.thickness ?? 0.12) / 2, weight: o.width });
    }
  }
  if (found.length) return found;
  for (const r of rooms) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!, length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(length > 0.2)) return;
    const c: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], n = out(c, [(b[1] - a[1]) / length, -(b[0] - a[0]) / length]);
    if (n) found.push({ c, n, half: 0.06, weight: length });
  });
  return found;
}

/** The building's walls, each with its way out of the house: round the outline and into every courtyard. */
function edges(b: Building): Edge[] {
  return [b.footprint, ...(b.holes ?? [])].flatMap((ring, k) => ring.flatMap((a, i) => {
    const q = ring[(i + 1) % ring.length]!, length = Math.hypot(q[0] - a[0], q[1] - a[1]);
    if (!(length > 0.5)) return [];
    let n: P2 = [(q[1] - a[1]) / length, -(q[0] - a[0]) / length];
    const mid: P2 = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2];
    // Out of the house is out of the outline, and into a courtyard.
    if (pointInRing(off(mid, n, 0.05), ring) === (k === 0)) n = [-n[0], -n[1]];
    return [{ a, b: q, n }];
  }));
}

/** How far the building's wall lies beyond the home's face, along the wall's way out; null when it is not in front of it. */
function gap(f: Face, e: Edge): number | null {
  if (dot(f.n, e.n) < FACING) return null;
  const length = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]), along: P2 = [(e.b[0] - e.a[0]) / length, (e.b[1] - e.a[1]) / length];
  const t = dot([f.c[0] - e.a[0], f.c[1] - e.a[1]], along);
  if (t < -PAST_END || t > length + PAST_END) return null;
  return dot([e.a[0] - f.c[0], e.a[1] - f.c[1]], e.n) - f.half;
}

/** The building's wall each face looks at, the best one first: much window, little way to go. */
function matches(all: Face[], sides: Edge[]): { face: Face; edge: Edge; d: number }[] {
  const by = new Map<Edge, { face: Face; d: number; weight: number }>();
  for (const face of all) {
    // A wall of the building behind the home counts for much less than one before it.
    let best: { edge: Edge; d: number; cost: number } | null = null;
    for (const edge of sides) {
      const d = gap(face, edge);
      if (d === null) continue;
      const cost = d >= -FLUSH_M ? Math.abs(d) : -3 * d;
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
 * stand square to the home's walls).
 */
export function seatHome(building: Building, rooms: readonly LayoutRoom[], walls: readonly Wall[]): { building: Building; turn: number } {
  const shapes = rooms.map((r) => (r.polygon ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) as P2[]).filter((r) => r.length > 2);
  const all = faces(shapes, walls), first = matches(all, edges(building))[0];
  if (!first) return { building, turn: 0 };
  let turned = (Math.atan2(first.face.n[1], first.face.n[0]) - Math.atan2(first.edge.n[1], first.edge.n[0])) * (180 / Math.PI);
  turned -= 360 * Math.round(turned / 360);
  if (Math.abs(turned) < 0.5) turned = 0;
  let out = turned ? turnBuilding(building, turned, homeMiddle([...rooms])) : building;
  const { n } = first.face;
  /** The building moved so that its wall comes to the face: against the way the gap runs. */
  const close = (way: P2, d: number) => { if (Math.abs(d) > FLUSH_M) out = moveBuilding(out, -way[0] * d, -way[1] * d); };
  const main = matches([first.face], edges(out))[0];
  if (main) close(main.edge.n, main.d);
  const side = matches(all.filter((f) => Math.abs(dot(f.n, n)) < 0.5), edges(out))[0];
  if (side && Math.abs(side.d) <= CORNER_M) close(side.edge.n, side.d);
  return { building: out, turn: turned };
}
