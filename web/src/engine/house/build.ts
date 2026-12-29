/**
 * Builds a house from its HouseSpec (docs/BUILDING.md "How it is built"): every wall as rows of rectangles round its
 * openings, sunk windows with their surrounds and sills, bay windows, balconies, mouldings, corner stones, and the
 * roof with its dormers, chimneys and boxes. It comes in four pieces, so the fly-in can open it: the floors below the
 * home, the home's floor, the floors above, and the roof. Numbers only, no WebGL: about 20 ms for a city block.
 */
import * as THREE from 'three';
import {
  accessBox, ACCESS_SIZE, bayLine, EAVES_M, houseArea2, houseBlock, houseEdges, houseHoles, houseHeights, housePoint, signBox,
  type HouseAccess, type HouseBalcony, type HouseBay, type HouseBody, type HouseFace, type HouseFront, type HouseGrid, type HouseMaterial, type HousePlace, type HousePoint, type HouseRoof, type HouseSign, type HouseSpec, type HouseSpan, type HouseThing, type HouseTrim, type HouseWindow,
} from '../../lib/house-spec';
import { pointInRing } from '../../lib/building';
import { hash32, insideBy, outsideBy } from '../../lib/facade';
import { KEY_LINES, KEY_STROKE } from '../../lib/keypad';
import { KERB_M } from '../../lib/street-sizes';
import { drawsPlain } from '../light/no-card';
import { cutRound, hasLowRoof, lowBody } from './low-roof';
import { insetRing } from './rings';
import { DRESSED, houseMaterials, SHOPS, shopsOf, sortOf, wordStrokes } from './shops';
import { AJAR, CRACK, CRACKS, cross, dot, OPEN, Panes, Solid, sub, TEAR, TEARS, unit, Wall, type PaneInfo, type V3 } from './mesh';

export { insetRing };
export const PIECES = ['below', 'home', 'above', 'roof'] as const;
export type Piece = (typeof PIECES)[number];
export type HouseMesh = {
  solid: Record<Piece, Solid>;
  panes: Record<Exclude<Piece, 'roof'>, Panes>;
  heights: ReturnType<typeof houseHeights>;
  /** Every body's outline and courtyards on the plan (x, z), the home's body first. */
  rings: { outline: HousePoint[]; holes: HousePoint[][]; top: number }[];
  windows: number;
  triangles: number;
  /** The top of the highest thing on the roof (engine y). */
  tallest: number;
  /** What stands on the roofs, each as a box (x, y, z): the least and the most of it. */
  onTop: [V3, V3][];
  /** The doors, gates and garage doors at the foot of the walls: where the lamp over each hangs (x, y, z), its glass (also x, y, z), the way the wall faces (x, z), how wide the opening is and which of them it is. Without a graphics card too, though no lamp is drawn then. */
  doors: { at: V3; glass: V3; n: V3; wide: number; kind: 'door' | 'gate' | 'garage' }[];
  /**
   * The walls of the home's house and of what is built onto it, as [nx, nz, c] on the plan: outside is where nx x + nz z > c.
   * What belongs to one has its number (from 1) in every corner; the roof's boxes and chimneys, and a house apart, have 0.
   */
  walls: [number, number, number][];
};


/** `sunk`: how far below `z0` the wall is cut away too, for a way in whose step lies under its foot. */
type Hole = { x0: number; x1: number; z0: number; z1: number; sunk?: number };
/** A way in whose foot lies less than this over the house's ground opens on the street or the yard: it starts at the pavement, `KERB_M` up. */
const STREET_DOOR = 1.5;
/** How far under the foot of such a way in its doorstep lies, metres: under the paving, which runs a little over or under that foot, and still over the nominal ground. */
const SUNK = 0.08;
const EPS = 1e-4;
/** How far out of an inner corner two walls take each other's daylight, metres. */
const NOOK = 1.5;
/** How far out of the wall the shade round a surround, under a sill and behind a pipe begins, metres. */
const CONTACT = 0.012;
/** How far a sign's board stands out of the wall: past the ledge of the wall over it, or from above that would hide the words. */
const BOARD_OUT = 0.17;
/** At most so many cracks in one house. */
const CRACKED = 80;
/** A door of the plan: its middle (x, z), the way its wall runs and half its width. */
export type HouseWay = readonly [number, number, number, number, number?];

/** What keeps daylight off the wall under it: a balcony, a sill. How far down, and how much of the light right below it. */
type Over = { x0: number; x1: number; z: number; reach: number; k: number; side: number };
/** Where rain runs down a wall: from `z` down, how wide, how long, how strong (0..1). `line`: only a ledge at that height, which ends a run. */
type Drip = { x: number; z: number; width: number; long: number; k: number; line?: boolean };
/** Numbers 0..1, always the same ones for the same start. */
function roll(...of: number[]): () => number { let i = 0; const a = hash32(of[0]!, of[1]!, of[2]! * 64 + (of[3] ?? 0)); return () => (hash32(a & 0xffff, a >>> 16, ++i) % 4096) / 4095; }
/** Every cut once, in order. */
function cuts(from: number, to: number, at: number[]): number[] {
  const all = [from, ...at.filter((v) => v > from + EPS && v < to - EPS), to].sort((a, b) => a - b), out: number[] = [];
  for (const v of all) if (!out.length || v - out.at(-1)! > EPS) out.push(v);
  return out;
}

/** An opening's outline from its bottom left corner, counter-clockwise: [across, up]. */
export function openingLine(w: Pick<HouseWindow, 'width' | 'height' | 'head' | 'rise'>): HousePoint[] {
  const { width: W, height: H } = w;
  if (!w.head || w.head === 'flat') return [[0, 0], [W, 0], [W, H], [0, H]];
  const rise = w.head === 'round' ? W / 2 : w.rise ?? W / 8, r = (W * W / 4 + rise * rise) / (2 * rise), half = Math.asin(Math.min(1, W / 2 / r)), n = (w.head === 'round' ? 12 : 6) + (W > 1.6 ? 6 : 0);
  const arc = Array.from({ length: n + 1 }, (_, i): HousePoint => { const a = half - (2 * half * i) / n; return i === 0 ? [W, H - rise] : i === n ? [0, H - rise] : [W / 2 + r * Math.sin(a), H - r + r * Math.cos(a)]; });
  return [[0, 0], [W, 0], ...arc];
}

/** An open line moved `d` to its right, its corners mitred. */
function beside(line: HousePoint[], d: number): HousePoint[] {
  const right = (a: HousePoint, b: HousePoint): HousePoint => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; };
  return line.map((p, i) => {
    const m = i ? right(line[i - 1]!, p) : right(p, line[1]!), n = i < line.length - 1 ? right(p, line[i + 1]!) : m;
    const s: HousePoint = [m[0] + n[0], m[1] + n[1]], k = 2 / Math.max(s[0] * s[0] + s[1] * s[1], 0.3);
    return [p[0] + s[0] * k * d, p[1] + s[1] * k * d];
  });
}

/** The stones that carry a bay, from its floor down: [how far in, 0 its own outline .. 1 in the wall; how far down, 0..1]. A lip, a step, then a hollow curve. */
const FOOT: readonly HousePoint[] = [[-0.06, 0], [-0.06, 0.12], [0.03, 0.17], [0.03, 0.28], [0.12, 0.34], [0.22, 0.41], [0.38, 0.52], [0.58, 0.66], [0.8, 0.82], [1, 1]];
/**
 * A bay's outline drawn in towards the wall: 0 as it is .. 1 all of it in the wall, below 0 a little wider. Every side
 * stays parallel to itself, so the stones between two of these are flat and meet in clean corners.
 */
export function drawnIn(b: Pick<HouseBay, 'shape' | 'x' | 'out' | 'cant'>, k: number): HousePoint[] {
  const line = bayLine(b), last = line.length - 1, mid = (b.x[0] + b.x[1]) / 2;
  // A round one gets smaller all over: moved in side by side, its short sides would vanish one after another.
  if (b.shape === 'round') return line.map(([x, d]) => [mid + (x - mid) * (1 - k), d * (1 - k)]);
  // One metre in: how fast every corner nears the wall, and the ends each other.
  const one = beside(line, 1), end = (i: number, j: number): number => { const [x, d] = line[i]!, [p, q] = line[j]!; return one[i]![0] - ((one[i]![1] - d) * (p - x)) / (q - d); };
  const from = end(0, 1) - line[0]![0], to = end(last, last - 1) - line[last]![0];
  const most = Math.min((b.x[1] - b.x[0]) / Math.max(1e-6, from - to), ...line.slice(1, last).map(([, d], i) => d / Math.max(1e-6, d - one[i + 1]![1])));
  return line.map(([x, d], i) => (i === 0 ? [x + from * most * k, 0] : i === last ? [x + to * most * k, 0] : [x + (one[i]![0] - x) * most * k, Math.max(0, d + (one[i]![1] - d) * most * k)]));
}

/** Whether every edge still runs the way it did (an inset gone too far turns one round). */
export const sameWay = (a: HousePoint[], b: HousePoint[]): boolean => a.every((p, i) => {
  const q = a[(i + 1) % a.length]!, r = b[i]!, s = b[(i + 1) % b.length]!;
  return (q[0] - p[0]) * (s[0] - r[0]) + (q[1] - p[1]) * (s[1] - r[1]) > -1e-6;
});

/** Whether two of the rings' sides cross: a yard's corner that ran through the wing behind it, say. */
function sidesCross(rings: HousePoint[][]): boolean {
  const sides = rings.flatMap((q) => q.map((a, i): [HousePoint, HousePoint] => [a, q[(i + 1) % q.length]!]));
  const side = (a: HousePoint, b: HousePoint, p: HousePoint) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  return sides.some(([a, b], i) => sides.slice(i + 1).some(([c, d]) => side(a, b, c) * side(a, b, d) < -1e-9 && side(c, d, a) * side(c, d, b) < -1e-9));
}

/** How far every ring of a roof may move in (the edges in `on` do) before two of its sides meet, metres. */
export function roofRoom(rings: HousePoint[][], on: (ring: number, edge: number) => boolean, most = 40): number {
  const fits = (d: number) => {
    const next = rings.map((q, i) => insetRing(q, q.map((_, k) => (on(i, k) ? d : 0))));
    if (!next.every((q, i) => sameWay(rings[i]!, q)) || houseArea2(next[0]!) <= 0 || sidesCross(next)) return false;
    const outer = next[0]!;
    return next.slice(1).every((q, i) => q.every((p) => pointInRing(p, outer)) && outer.every((p) => !pointInRing(p, q)) && next.slice(i + 2).every((r) => r.every((p) => !pointInRing(p, q)) && q.every((p) => !pointInRing(p, r))));
  };
  let a = 0, b = most;
  if (fits(b)) return b;
  for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (fits(m)) a = m; else b = m; }
  return a;
}

type HouseEdge = ReturnType<typeof houseEdges>[number];
class Builder {
  readonly solid: Record<Piece, Solid> = { below: new Solid(), home: new Solid(), above: new Solid(), roof: new Solid() };
  readonly panes = { below: new Panes(), home: new Panes(), above: new Panes() };
  readonly heights: ReturnType<typeof houseHeights>;
  private readonly mats: Record<string, number>;
  private readonly types: Record<string, number>;
  private readonly band: [number, number];
  /** Where a body's roof goes: a house lower than the home's floor keeps its own when the rest is taken off. */
  private crown: Solid = this.solid.roof;
  /** Without a graphics card: no open sashes, flowers, lamps on the wall or walkway (docs/LIVE-SUN.md "Without a graphics card"). */
  private readonly bare = drawsPlain();
  private body = 0;
  /** Every opening's own number comes from its turn; a vent takes none, so one more of them changes no window. This start leaves the demo's lit windows across the yard. */
  private seed = 7;
  /** How many shops the house has so far. */
  private shops = 0;
  /** How many cracks it has so far: a huge block gets no more than `CRACKED`. */
  private cracked = 0;
  private readonly walls: HouseMesh['walls'] = [];
  private readonly doors: HouseMesh['doors'] = [];
  /** How many walls came before this body's own; -1 while they are not counted. */
  private first = -1;

  constructor(readonly spec: HouseSpec, readonly place: HousePlace, private readonly mine?: (x: number, z: number) => boolean, private readonly ways: readonly HouseWay[] = []) {
    const h = this.heights = houseHeights(spec);
    this.band = [h.zero, h.zero + h.home[1]];
    this.mats = Object.fromEntries(Object.keys(houseMaterials(spec)).map((k, i) => [k, i]));
    this.types = Object.fromEntries(Object.keys(spec.windows).map((k, i) => [k, i]));
  }

  private m(name: string): number { return this.mats[name] ?? 0; }
  /** What is added from now on belongs to this wall of the body (an edge's number), or to none. */
  private on(edge: number | null) {
    const k = edge === null || this.first < 0 ? 0 : this.first + edge + 1;
    for (const s of Object.values(this.solid)) s.wall = k < 256 ? k : 0;
  }
  /** Which piece something at height z belongs to. */
  private piece(z: number): 'below' | 'home' | 'above' { return z < this.band[0] ? 'below' : z < this.band[1] ? 'home' : 'above'; }
  private plan(p: HousePoint): HousePoint { return housePoint(this.place, p); }
  private edgeWall(a: HousePoint, b: HousePoint): Wall {
    const p = this.plan(a), q = this.plan(b), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return new Wall(p, [(q[0] - p[0]) / l, (q[1] - p[1]) / l], l, this.heights.zero, (hash32(this.body, Math.round(a[0] * 10), Math.round(a[1] * 10)) % 64) / 16);
  }

  /** An upright rectangle on a wall, `d` out of it. */
  private rect(s: Solid, w: Wall, x0: number, x1: number, z0: number, z1: number, d: number, m: number, shade: number | number[] = 1) {
    const f = w.shift;
    s.face([w.at(x0, z0, d), w.at(x1, z0, d), w.at(x1, z1, d), w.at(x0, z1, d)], [[x0 + f, z0], [x1 + f, z0], [x1 + f, z1], [x0 + f, z1]], m, shade, w.way(0, 0, 1));
  }
  /** A box on a wall: its front, top, bottom and ends. */
  private box(s: Solid, w: Wall, x0: number, x1: number, z0: number, z1: number, d0: number, d1: number, m: number, o: { top?: number; ends?: boolean; back?: boolean; shade?: number } = {}) {
    const f = w.shift, k = o.shade ?? 1;
    this.rect(s, w, x0, x1, z0, z1, d1, m, k);
    // The top can slope down to the front, as a sill does.
    const zt = z1 + (o.top ?? 0);
    s.face([w.at(x0, z1, d1), w.at(x1, z1, d1), w.at(x1, zt, d0), w.at(x0, zt, d0)], [[x0 + f, 0], [x1 + f, 0], [x1 + f, d1 - d0], [x0 + f, d1 - d0]], m, k);
    s.face([w.at(x0, z0, d0), w.at(x1, z0, d0), w.at(x1, z0, d1), w.at(x0, z0, d1)], [[x0 + f, 0], [x1 + f, 0], [x1 + f, d1 - d0], [x0 + f, d1 - d0]], m, 0.55 * k, [0, -1, 0]);
    if (o.ends !== false) for (const [x, side] of [[x0, -1], [x1, 1]] as const) {
      s.face([w.at(x, z0, d0), w.at(x, z0, d1), w.at(x, z1, d1), w.at(x, zt, d0)], [[0, z0], [d1 - d0, z0], [d1 - d0, z1], [0, zt]], m, 0.85 * k, w.way(side, 0, 0));
    }
    if (o.back) s.face([w.at(x0, z0, d0), w.at(x1, z0, d0), w.at(x1, z1, d0), w.at(x0, z1, d0)], [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], m, 0.8 * k, w.way(0, 0, -1));
  }

  /** The openings of a face as holes in it. */
  private holesOf(face: HouseFace): (Hole & { window: string; up: number; sunk: number })[] {
    return houseHoles(face, this.spec.windows).map((h) => {
      // A door's foot is given by the street's ground, and the pavement lies a kerb over that: below it the door would be buried (docs/STREET.md "The ground").
      // Only as far as it needs: a door up a step or two stays where it is, and as tall as it is.
      // One that stands under that ground is where the street runs downhill, and one number cannot say how far: it rises by the kerb and no more, or it would float, and be shorter than it is.
      const kind = this.spec.windows[h.window]!.kind, low = h.z[0] - this.spec.ground, up = (kind === 'door' || kind === 'gate' || kind === 'garage') && low < STREET_DOOR ? Math.max(0, KERB_M - Math.max(0, low)) : 0;
      // A way in at the pavement, raised onto it or given there, has its doorstep a little under its foot: on flat paving the two would lie in
      // one plane and flicker. The wall below it stops at the step too, or it would stand across the way in like a low fence.
      const way = kind === 'door' || kind === 'gate' || kind === 'garage', sunk = way && !this.spec.windows[h.window]!.sill && h.z[0] + up - this.spec.ground < KERB_M + EPS ? SUNK : 0;
      return { window: h.window, x0: h.x[0], x1: h.x[1], z0: h.z[0] + up, z1: h.z[1], up, sunk };
    });
  }

  /** Whether what stands on a wall, `x` along it, is right before the home's rooms: on its floor, on its house, near them. */
  private before(w: Wall, x: number, piece: Piece): boolean {
    if (piece !== 'home' || this.body !== this.spec.home.body || !this.mine) return false;
    const p = w.at(x, 0);
    return this.mine(p[0], p[2]);
  }

  /**
   * The body without a balcony of the home's own that it has no door out to (docs/BUILDING.md "Your balcony"). Each of
   * its fronts is then given wall by wall, so mouldings and corner stones see the same windows as the walls do.
   */
  private yours(b: HouseBody): HouseBody {
    if (!this.mine) return b;
    const edges = houseEdges(b);
    let any = false;
    const fronts = b.fronts.flatMap((f) => f.edges.map((e) => {
      const g = this.yourFront(this.edgeWall(edges[e]!.a, edges[e]!.b), f);
      any ||= g !== f;
      return { ...g, edges: [e] };
    }));
    return any ? { ...b, fronts } : b;
  }

  /**
   * One wall's front without the balconies that would be the home's: those before its rooms, on any floor, with no door
   * of the plan in the wall behind them. The windows stay, flush in the wall, and a door-high one becomes an ordinary one.
   */
  private yourFront(w: Wall, f: HouseFront): HouseFront {
    // `mine` reaches past the home's corners; taken from both sides at once that margin is nearly gone, so a neighbour's
    // balcony that only starts near the corner stays.
    const behind = (x: number) => [-0.75, 0.75].every((d) => { const p = w.at(x + d, 0); return this.mine!(p[0], p[2]); });
    const gone = (f.balconies ?? []).filter((y) => {
      const [x0, x1] = y.x;
      let before = 0;
      for (let x = x0 + 0.125; x < x1; x += 0.25) if (behind(x)) before++;
      return before > 1 && !this.ways.some(([px, pz, dx, dz, half = 0]) => {
        const u = (px - w.o[0]) * w.u[0] + (pz - w.o[1]) * w.u[1], out = (px - w.o[0]) * w.n[0] + (pz - w.o[1]) * w.n[1];
        // A door in a wall that runs along this one: a door between two rooms leads nowhere near a balcony.
        // Its middle at the balcony, or, a wide one, half a metre of it at least.
        const at = (u > x0 - 0.2 && u < x1 + 0.2) || (u + half > x0 + 0.5 && u - half < x1 - 0.5);
        return at && Math.abs(dx * w.u[0] + dz * w.u[1]) > 0.9 && Math.abs(out) < Math.max(1.2, (y.deep ?? 0) + 0.5);
      });
    });
    if (!gone.length) return f;
    const types = this.spec.windows;
    const plain = types.main ? 'main' : types.plain ? 'plain' : Object.keys(types).find((k) => types[k]!.kind === 'window' && types[k]!.height < 1.9);
    const lifted = (from: string) => Math.max(0, types[from]!.height - (plain ? types[plain]!.height : 0));
    const under = (x: number, z: number) => gone.some((y) => x > y.x[0] && x < y.x[1] && y.z.some((floor) => Math.abs(z - floor) < 0.3));
    const windows = (f.windows ?? []).flatMap((g): HouseGrid[] => {
      const t = types[g.window]!;
      if (!plain || t.height < 1.9 || (t.kind !== 'window' && t.kind !== 'door') || !g.x.some((x) => g.z.some((z) => under(x, z)))) return [g];
      return g.z.flatMap((z) => [
        { ...g, x: g.x.filter((x) => !under(x, z)), z: [z] },
        { window: plain, x: g.x.filter((x) => under(x, z)), z: [z + lifted(g.window)] },
      ].filter((v) => v.x.length));
    });
    for (const y of gone) {
      // What was on the wall at the back of a sunk balcony: its windows, or, where it only had doors, windows for those.
      const back = (y.back?.windows ?? []).flatMap((g) => g.z.map((z) => ({ window: g.window, x: g.x, z })));
      const sills = back.filter((g) => g.z >= 0.4);
      const put = sills.length || !plain ? sills : back.map((g) => ({ window: plain, x: g.x, z: g.z + lifted(g.window) }));
      for (const g of put) windows.push({ window: g.window, x: g.x.map((v) => y.x[0] + v), z: y.z.map((floor) => floor + g.z) });
    }
    return { ...f, windows, balconies: f.balconies!.filter((y) => !gone.includes(y)) };
  }

  /** Where along a wall the home's rooms begin and end behind it, to a quarter of a metre. */
  private homeEnds(w: Wall): number[] {
    const n = Math.max(1, Math.ceil(w.length / 0.25)), step = w.length / n, is = Array.from({ length: n }, (_, i) => this.before(w, (i + 0.5) * step, 'home'));
    return is.flatMap((v, i) => (i && v !== is[i - 1] ? [i * step] : []));
  }

  /** A flat piece of wall with everything in it. */
  private face(w: Wall, z0: number, z1: number, face: HouseFace, other: Hole[] = [], o: { edge?: number; at?: number; roofed?: boolean; dim?: number; stains?: boolean; over?: Over[]; drips?: Drip[]; nooks?: [boolean, boolean]; before?: Hole[]; named?: boolean } = {}) {
    const wins = this.holesOf(face), holes: Hole[] = [...wins, ...other], panels = face.panels ?? [], dim = o.dim ?? 1;
    const shops = new Map<number, number>(), groups = shopsOf(wins.flatMap((h, at) => (this.spec.windows[h.window]!.kind === 'shop' ? [{ at, x: (h.x0 + h.x1) / 2 }] : [])));
    for (const g of groups) { const sort = sortOf(this.shops++); for (const i of g) shops.set(i, sort); }
    const mids = wins.filter((h) => { const t = this.spec.windows[h.window]!; return t.head && t.head !== 'flat'; }).map((h) => (h.x0 + h.x1) / 2);
    const xs = cuts(0, w.length, [...holes.flatMap((h) => [h.x0, h.x1]), ...panels.flatMap((p) => p.x), ...mids, ...this.homeEnds(w),
      ...(o.over ?? []).flatMap((v) => [v.x0 - v.side, v.x0, v.x1, v.x1 + v.side]), ...(o.nooks?.[0] ? [NOOK] : []), ...(o.nooks?.[1] ? [w.length - NOOK] : [])]);
    const shadeZ = z1 - 0.7;
    // Rain runs off the ends of a sill and leaves the wall under it a little darker (the shader draws the runs).
    const over: Over[] = [...(o.over ?? []), ...(o.stains ? wins.flatMap((h) => (this.spec.windows[h.window]!.sill ? [{ x0: h.x0, x1: h.x1, z: h.z0, reach: 0.8, k: 0.36, side: 0 }] : [])) : []),
      // Under a shop's awning the wall has little of the sky.
      ...(this.bare || this.mats['~letters'] === undefined ? [] : groups.flatMap((g) => (SHOPS[shops.get(g[0]!)!]!.cloth ? [{ x0: wins[g[0]!]!.x0 - 0.1, x1: wins[g.at(-1)!]!.x1 + 0.1, z: wins[g[0]!]!.z1 - 0.05, reach: 2.3, k: 0.8, side: 0.14 }] : [])))];
    const light = (x: number, z: number, xm: number, zm: number): number => {
      let l = 1;
      for (const v of over) {
        if (zm > v.z || zm < v.z - v.reach || xm < v.x0 - v.side || xm > v.x1 + v.side) continue;
        const across = v.side ? Math.min(1, Math.max(0, Math.min(x - v.x0, v.x1 - x) / v.side + 1)) : 1;
        l *= 1 - v.k * across * (1 - (v.z - z) / v.reach);
      }
      if (o.nooks?.[0] && xm < NOOK) l *= 0.68 + (0.32 * x) / NOOK;
      if (o.nooks?.[1] && xm > w.length - NOOK) l *= 0.68 + (0.32 * (w.length - x)) / NOOK;
      return l;
    };
    const zs = cuts(z0, z1, [...holes.flatMap((h) => [h.z0 - (h.sunk ?? 0), h.z0, h.z1]), ...panels.flatMap((p) => p.z), ...face.walls.flatMap((b) => (b.to === undefined ? [] : [b.to])), ...this.band, ...(o.roofed ? [shadeZ] : []), ...over.flatMap((v) => [v.z, v.z - v.reach])]);
    const materialAt = (x: number, z: number): number => {
      const p = panels.findLast((q) => x > q.x[0] && x < q.x[1] && z > q.z[0] && z < q.z[1]);
      return this.m(p ? p.material : (face.walls.find((b) => b.to === undefined || z < b.to) ?? face.walls.at(-1)!).material);
    };
    for (let j = 0; j < zs.length - 1; j++) {
      const a = zs[j]!, b = zs[j + 1]!, zm = (a + b) / 2, piece = this.piece(zm), s = this.solid[piece], row = holes.filter((h) => zm > h.z0 - (h.sunk ?? 0) && zm < h.z1);
      const lo = dim, hi = dim * (o.roofed && b > z1 - EPS ? 0.6 : 1);
      for (let i = 0; i < xs.length - 1; i++) {
        const p = xs[i]!, q = xs[i + 1]!, xm = (p + q) / 2;
        if (row.some((h) => xm > h.x0 && xm < h.x1)) continue;
        s.before = this.before(w, xm, piece);
        this.rect(s, w, p, q, a, b, 0, materialAt(xm, zm), [lo * light(p, a, xm, zm), lo * light(q, a, xm, zm), hi * light(q, b, xm, zm), hi * light(p, b, xm, zm)]);
      }
      s.before = false;
    }
    if (o.stains && !this.bare) {
      const lit = (x: number, z: number, xm: number, zm: number) => dim * light(x, z, xm, zm) * (o.roofed ? 1 - 0.4 * Math.max(0, (z - shadeZ) / 0.7) : 1);
      const bends = [...this.band, ...(o.roofed ? [shadeZ] : []), ...face.walls.flatMap((b) => (b.to === undefined ? [] : [b.to]))], lines = (o.drips ?? []).flatMap((d) => (d.line ? [d.z] : []));
      // The end of a sill now and then, never both the same; what the caller names (the cornice, pipes, balconies).
      const drips = [...(o.drips ?? []).filter((d) => !d.line), ...wins.flatMap((h, i): Drip[] => {
        const t = this.spec.windows[h.window]!, e = t.sill, r = roll(this.body, o.edge ?? 99, i, Math.round(h.z0 * 10)), side = t.surround ? t.surround.width * 0.6 : 0.05;
        return e ? [h.x0 - side + 0.04, h.x1 + side - 0.04].flatMap((x) => (r() < 0.14 ? [{ x, z: h.z0 - e.height, width: 0.14 + 0.24 * r(), long: 0.3 + 1.9 * r() * r(), k: 0.35 + 0.6 * r() }] : (r(), r(), r(), r(), []))) : [];
      })];
      this.cracks(w, wins, holes, bends, lit, materialAt, z0, o.edge ?? 99);
      drips.forEach((d, i) => this.tear(w, d, holes, lines, bends, lit, materialAt, z0, hash32(this.body, i, Math.round(d.x * 50))));
    }
    for (const p of panels) this.signBoard(w, p);
    if (!this.bare) for (const g of groups) this.shopFront(w, g.map((i) => wins[i]!), SHOPS[shops.get(g[0]!)!]!, [...holes, ...(o.before ?? [])], z1, o.named);
    for (const [i, h] of wins.entries()) {
      const wall = materialAt(h.x0 - 1e-3, (h.z0 + h.z1) / 2);
      this.opening(w, h.window, h.x0, h.z0, wall, o.edge, dim, o.at, shops.get(i), h.up, h.sunk);
      if (o.stains && !this.bare) this.contact(w, h, wall, (x, z, xm, zm) => dim * light(x, z, xm, zm) * (o.roofed ? 1 - 0.4 * Math.max(0, (z - shadeZ) / 0.7) : 1), (x, z) => materialAt(x, z) === wall && x > 0 && x < w.length && z > z0);
    }
  }

  /**
   * A wide, low panel of one plain colour is a sign's box with nothing written on it: it stands out of the wall, in a dark rim, made of two or
   * more sheets. Flat on the wall it would be a grey patch.
   */
  private signBoard(w: Wall, p: NonNullable<HouseFace['panels']>[number]) {
    const [x0, x1] = p.x, [z0, z1] = p.z, out = 0.08, rim = 0.045;
    if (this.bare || x1 - x0 < 1.5 || z1 - z0 < 0.3 || z1 - z0 > 1.2 || this.spec.materials[p.material]?.kind !== 'plain') return;
    const zm = (z0 + z1) / 2, s = this.solid[this.piece(zm)], m = this.m(p.material), sheets = Math.max(2, Math.round((x1 - x0) / 1.3)), each = (x1 - x0) / sheets;
    s.before = this.before(w, (x0 + x1) / 2, this.piece(zm));
    this.box(s, w, x0, x1, z0, z1, 0, out, m);
    for (const [a, b, c, d] of [[x0, x1, z0, z0 + rim], [x0, x1, z1 - rim, z1], [x0, x0 + rim, z0 + rim, z1 - rim], [x1 - rim, x1, z0 + rim, z1 - rim]] as const) this.rect(s, w, a, b, c, d, out + 0.003, m, 0.35);
    for (let i = 1; i < sheets; i++) this.rect(s, w, x0 + i * each - 0.006, x0 + i * each + 0.006, z0 + rim, z1 - rim, out + 0.003, m, 0.6);
    s.before = false;
  }

  /**
   * Plaster cracks where a wall is weakest: from the corner of an opening, slantwise away from it. Here and there one, short, a strip of the
   * same plaster just proud of the wall and running out to a point; the drawing puts the crack itself in it, broken and never of one width.
   */
  private cracks(w: Wall, wins: Hole[], holes: Hole[], zs: number[], lit: (x: number, z: number, xm: number, zm: number) => number, materialAt: (x: number, z: number) => number, foot: number, edge: number) {
    wins.forEach((h, i) => {
      const r = roll(this.body, edge, i, Math.round(h.z0 * 10) + 7), t = this.spec.windows[(h as Hole & { window: string }).window]!, side = t.surround?.width ?? 0.05;
      if (r() > 0.36 || this.cracked >= CRACKED) return;
      const right = r() < 0.5 ? 1 : -1, down = r() < 0.5, long = 0.55 + 0.75 * r(), slant = 0.3 + 0.5 * r(), half = 0.13;
      const x0 = (right > 0 ? h.x1 : h.x0) + right * (down ? (t.surround ? side * 0.6 : 0.05) + half + 0.01 : side * 0.7), z = down ? h.z0 - (t.sill?.height ?? 0) : h.z1 + side, s1 = down ? -1 : 1, x1 = x0 + right * long * slant, z1 = z + s1 * long * Math.sqrt(1 - slant * slant);
      const lo = Math.min(z, z1), hi = Math.max(z, z1), a = Math.min(x0, x1) - half, b = Math.max(x0, x1) + half, m = materialAt((x0 + x1) / 2, (z + z1) / 2);
      if (a < 0.05 || b > w.length - 0.05 || lo < foot + 0.1 || zs.some((v) => v > lo && v < hi) || holes.some((q) => q !== h && q.x1 > a - 0.15 && q.x0 < b + 0.15 && q.z1 > lo - 0.2 && q.z0 < hi + 0.2)) return;
      if ([[a, lo], [b, lo], [a, hi], [b, hi]].some(([x, y]) => materialAt(x!, y!) !== m)) return;
      const piece = this.piece((lo + hi) / 2), s = this.solid[piece];
      if (this.piece(lo) !== piece || this.piece(hi) !== piece) return;
      s.before = this.before(w, x0, piece);
      this.cracked++;
      const c: [number, number, number][] = down ? [[x1 - half, z1, CRACK], [x1 + half, z1, CRACKS], [x0 + half, z, CRACKS], [x0 - half, z, CRACK]] : [[x0 - half, z, CRACK], [x0 + half, z, CRACKS], [x1 + half, z1, CRACKS], [x1 - half, z1, CRACK]];
      s.face(c.map(([x, y]) => w.at(x, y, 0.004)), c.map(([x, y, k]): HousePoint => [x + w.shift + TEAR * k, y]), m, c.map(([x, y]) => lit(x, y, (x0 + x1) / 2, (lo + hi) / 2)), w.way(0, 0, 1));
      s.before = false;
    });
  }

  /**
   * One run of dirt down a wall: a narrow strip of the same plaster just proud of it, thin where it begins and running out to nothing at
   * its sides and its foot. It ends over the next window or ledge, and where the wall is of something else.
   */
  private tear(w: Wall, d: Drip, holes: Hole[], lines: number[], zs: number[], lit: (x: number, z: number, xm: number, zm: number) => number, materialAt: (x: number, z: number) => number, foot: number, seed: number) {
    const half = d.width / 2, x0 = d.x - half, x1 = d.x + half, top = d.z;
    if (x0 < 0.04 || x1 > w.length - 0.04) return;
    let low = Math.max(top - d.long, foot + 0.05);
    for (const l of lines) if (l < top - 0.3) low = Math.max(low, l);
    for (const h of holes) if (h.x1 > x0 - 0.12 && h.x0 < x1 + 0.12 && h.z0 < top - 0.02) { if (h.z1 > top - 0.05) { if (h.x1 > x0 && h.x0 < x1) return; } else low = Math.max(low, h.z1 + 0.3); }
    const long = top - low, m = materialAt(d.x, top - 0.02), f = w.shift;
    if (long < 0.25) return;
    // How strong down its length, how far it leans, and where in its width the most of it runs.
    const line = [[0, 0.8], [0.12, 1], [0.45, 0.55], [1, 0]] as const, lean = ((seed & 15) / 15 - 0.5) * 0.5 * d.width, core = 0.25 + 0.5 * (((seed >>> 4) & 15) / 15);
    const much = (t: number) => { const i = Math.max(1, line.findIndex(([a]) => a >= t - 1e-6)), [a, p] = line[i - 1]!, [b, q] = line[i]!; return p + ((q - p) * (t - a)) / (b - a); };
    const rows = cuts(low, top, [...zs.filter((z) => z > low + 0.05 && z < top - 0.05), ...line.map(([t]) => top - t * long)]);
    for (let j = 0; j < rows.length - 1; j++) {
      const a = rows[j]!, b = rows[j + 1]!, zm = (a + b) / 2;
      if (materialAt(d.x, zm) !== m || materialAt(x0, zm) !== m || materialAt(x1, zm) !== m) continue;
      const piece = this.piece(zm), s = this.solid[piece], at = (z: number) => { const t = (top - z) / long, n = half * (1 - 0.5 * t), c = d.x + lean * t; return { xs: [c - n, c - n + 2 * n * core, c + n], k: Math.round(TEARS * d.k * much(t)) }; };
      s.before = this.before(w, d.x, piece);
      const p = at(a), q = at(b);
      for (let i = 0; i < 2; i++) {
        const on = [i > 0, i < 1], c: [number, number, number][] = [[p.xs[i]!, a, on[0] ? p.k : 0], [p.xs[i + 1]!, a, on[1] ? p.k : 0], [q.xs[i + 1]!, b, on[1] ? q.k : 0], [q.xs[i]!, b, on[0] ? q.k : 0]];
        s.face(c.map(([x, z]) => w.at(x, z, 0.006)), c.map(([x, z, k]): HousePoint => [x + f + TEAR * k, z]), m, c.map(([x, z]) => lit(x, z, d.x, zm)), w.way(0, 0, 1));
      }
      s.before = false;
    }
  }

  /**
   * Where an opening's surround and its sill meet the wall: a narrow strip of the same plaster, a finger's breadth proud of it at the
   * surround and running out into it, in the dark of the corner there. `lit`: the wall's own daylight; `same`: the wall is of this material there.
   */
  private contact(w: Wall, h: Hole & { window: string }, wall: number, lit: (x: number, z: number, xm: number, zm: number) => number, same: (x: number, z: number) => boolean) {
    const t = this.spec.windows[h.window]!, round = t.surround, e = t.sill, b = round?.width ?? 0, f = w.shift, s = this.solid[this.piece((h.z0 + h.z1) / 2)];
    const strip = (p: HousePoint, q: HousePoint, q1: HousePoint, p1: HousePoint, dark: number) => {
      const c = [p, q, q1, p1], xm = (p[0] + q[0] + q1[0] + p1[0]) / 4, zm = (p[1] + q[1] + q1[1] + p1[1]) / 4;
      if (!c.every(([x, z]) => same(x, z))) return;
      s.face(c.map(([x, z], i) => w.at(x, z, i < 2 ? CONTACT : 0.001)), c.map(([x, z]) => [x + f, z]), wall, c.map(([x, z], i) => lit(x, z, xm, zm) * (i < 2 ? dark : 1)), w.way(0, 0, 1));
    };
    s.before = this.before(w, (h.x0 + h.x1) / 2, this.piece((h.z0 + h.z1) / 2));
    if (round) {
      const line = openingLine(t), over = line.slice(1).concat([line[0]!]), near = beside(over, b), far = beside(over, b + 0.075).map(([x, y], i): HousePoint => [x, Math.min(y, Math.max(near[i]![1], t.height))]), at = (p: HousePoint): HousePoint => [h.x0 + p[0], h.z0 + p[1]];
      // Its two sides: over it the light comes in from above.
      for (const i of [0, over.length - 2]) strip(at(near[i + 1]!), at(near[i]!), at(far[i]!), at(far[i + 1]!), 0.42);
    }
    if (e) {
      const side = round ? b * 0.6 : 0.05, z = h.z0 - e.height, x0 = h.x0 - side, x1 = h.x1 + side, reach = Math.min(0.34, 0.12 + 1.4 * e.out);
      strip([x1, z], [x0, z], [x0, z - reach], [x1, z - reach], 0.3);
    }
    s.before = false;
  }

  /** One opening: the hole's sides, what fills it, its surround and sill. */
  private opening(w: Wall, name: string, x: number, z: number, wall: number, edge?: number, dim = 1, along = x + this.spec.windows[name]!.width / 2, shop?: number, up = 0, sunk = 0) {
    const whole = this.spec.windows[name]!, t = up ? { ...whole, height: whole.height - up } : whole, W = t.width, H = t.height, piece = this.piece(z + H / 2), s = this.solid[piece];
    const line = openingLine(t), deep = t.reveal ?? 0.12, inside = t.inside ? this.m(t.inside) : wall, round = t.surround, out = round ? round.out : 0, f = w.shift;
    const over = line.slice(1).concat([line[0]!]); // from the bottom right corner up, over and down
    const before = s.before = this.before(w, x + W / 2, piece);
    // The hole's sides and top: they get less daylight the deeper they go.
    let run = 0;
    for (let i = 0; i < over.length - 1; i++) {
      const p = over[i]!, q = over[i + 1]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = w.way((p[1] - q[1]) / l, (q[0] - p[0]) / l, 0), m = round ? this.m(round.material) : inside;
      const top = n[1] < -0.5 ? 0.55 : 0.86;
      s.face([w.at(x + p[0], z + p[1], out), w.at(x + q[0], z + q[1], out), w.at(x + q[0], z + q[1], -deep), w.at(x + p[0], z + p[1], -deep)], [[0, run], [0, run + l], [deep + out, run + l], [deep + out, run]], m, [top * dim, top * dim, top * 0.62 * dim, top * 0.62 * dim], n);
      run += l;
    }
    // The wall round an arch: from its curve to the corners of the hole's box.
    if (line.length > 4) {
      const arc = line.slice(2), mid = (arc.length - 1) / 2, uv = (p: HousePoint): HousePoint => [x + p[0] + f, z + p[1]];
      for (const [corner, part] of [[[W, H], arc.slice(0, mid + 1)], [[0, H], arc.slice(mid)]] as [HousePoint, HousePoint[]][]) for (let i = 0; i < part.length - 1; i++) {
        const tri = [corner, part[i]!, part[i + 1]!];
        s.face(tri.map((p) => w.at(x + p[0], z + p[1], 0)), tri.map(uv), wall, dim, w.way(0, 0, 1));
      }
    }
    // What fills it.
    const my = this.spec.home, at = w.at(x + W / 2, z, 0), home = piece === 'home' && t.kind !== 'louvre' && this.body === my.body && (my.windows ? edge !== undefined && my.windows.some((h) => h.edge === edge && along > h.x[0] && along < h.x[1]) : !!this.mine?.(at[0], at[2]));
    const hash = hash32(t.kind === 'louvre' ? 0 : this.seed++, this.body, Math.round(x * 8), Math.round((z - up) * 8));
    // Now and then somebody has a sash open. Its number says so to the shader (house/material.ts): OPEN and over, and AJAR for the sash itself.
    const ajar = !this.bare && t.kind === 'window' && t.parts === 2 && t.transom && piece !== 'home' && !home && W > 0.9 && (hash >>> 18) % 7 === 0, seed = (hash & ~255) | (shop !== undefined ? shop + SHOPS.length * ((hash & 255) % 48) : ajar ? OPEN + (hash % 12) : (hash & 255) % AJAR);
    if (ajar) this.sash(w, x, z, deep, t, { type: this.types[name]!, seed: AJAR, rank: 1, home, before }, piece, 1.15 + 0.5 * (((hash >>> 12) & 31) / 31));
    this.panes[piece].pane(line.map((p) => w.at(x + p[0], z + p[1], -deep)), line, [W, H], w.way(0, 0, 1), { type: this.types[name]!, seed, rank: home ? 0 : 0.01 + 0.99 * (((seed >>> 8) & 1023) / 1023), home, before });
    // The band round it, standing out of the wall.
    if (round) {
      const m = this.m(round.material), rim = beside(over, round.width);
      for (let i = 0; i < over.length - 1; i++) {
        const c = [over[i]!, rim[i]!, rim[i + 1]!, over[i + 1]!];
        s.face(c.map((p) => w.at(x + p[0], z + p[1], out)), c.map((p) => [x + p[0] + f, z + p[1]]), m, dim, w.way(0, 0, 1));
        const p = rim[i]!, q = rim[i + 1]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        s.face([w.at(x + p[0], z + p[1], 0), w.at(x + q[0], z + q[1], 0), w.at(x + q[0], z + q[1], out), w.at(x + p[0], z + p[1], out)], [[0, 0], [0, l], [out, l], [out, 0]], m, 0.85 * dim, w.way((q[1] - p[1]) / l, -(q[0] - p[0]) / l, 0));
      }
      const b = round.width, y = z + H + b;
      if (round.top === 'hood' || round.top === 'gable') {
        const x0 = x - b - 0.07, x1 = x + W + b + 0.07, o = out + 0.13;
        this.box(s, w, x - b * 0.6, x + W + b * 0.6, y, y + 0.08, 0, out + 0.05, m);
        this.box(s, w, x0, x1, y + 0.08, y + 0.15, 0, o, m, { top: round.top === 'hood' ? 0.05 : 0 });
        if (round.top === 'gable') {
          const rise = (x1 - x0) * 0.2, xm = (x0 + x1) / 2, z0 = y + 0.15;
          s.face([w.at(x0 + 0.05, z0, out + 0.03), w.at(x1 - 0.05, z0, out + 0.03), w.at(xm, z0 + rise - 0.03, out + 0.03)], [[x0 + f, z0], [x1 + f, z0], [xm + f, z0 + rise]], m, 0.8, w.way(0, 0, 1));
          for (const [a, side] of [[x0, -1], [x1, 1]] as const) {
            const p = [w.at(a, z0, o), w.at(xm, z0 + rise, o), w.at(xm, z0 + rise, 0), w.at(a, z0, 0)], l = Math.hypot(xm - a, rise), n = w.way(side * rise / l, Math.abs(xm - a) / l, 0);
            s.face(p, [[0, 0], [l, 0], [l, o], [0, o]], m, 1, n);
            s.face([w.at(a, z0, o), w.at(xm, z0 + rise, o), w.at(xm, z0 + rise - 0.07, o), w.at(a - side * 0.12, z0, o)], [[0, 0], [l, 0], [l, 0.07], [0.1, 0.07]], m, 1, w.way(0, 0, 1));
            s.face([w.at(a - side * 0.12, z0, o), w.at(xm, z0 + rise - 0.07, o), w.at(xm, z0 + rise - 0.07, 0), w.at(a - side * 0.12, z0, 0)], [[0, 0], [l, 0], [l, o], [0, o]], m, 0.5, [-n[0], -n[1], -n[2]]);
          }
        }
      } else if (round.top === 'key') this.box(s, w, x + W / 2 - 0.13, x + W / 2 + 0.13, z + H - 0.04, y + 0.1, 0, out + 0.06, m);
    }
    // The sill, or the wall's own edge under the glass.
    const e = t.sill;
    // A shop's lies in the house's stone foot, as wide as the opening: an end of it beside the foot would be a dark speck.
    const past = t.kind === 'shop' ? 0 : round ? round.width * 0.6 : 0.05;
    if (e) this.box(s, w, x - past, x + W + past, z - e.height, z, -deep, e.out + out, this.m(e.material), { top: 0.02, ends: past > 0 });
    // The wall's own edge under it, a doorstep too: set back in a deep wall, a way in without one stands over nothing where the pavement lies lower than its foot.
    // Where it is sunk (holesOf) the drawn ground runs up to the leaf, and the gap this leaves under the leaf and at the foot of both sides is closed.
    else {
      const y = z - sunk;
      s.face([w.at(x, y, 0), w.at(x + W, y, 0), w.at(x + W, y, -deep), w.at(x, y, -deep)], [[x, 0], [x + W, 0], [x + W, deep], [x, deep]], inside, [0.9, 0.9, 0.6, 0.6].map((v) => v * dim * (up ? 0.55 : 1)), [0, 1, 0]); // a doorstep is worn and dirty
      if (sunk) {
        this.rect(s, w, x, x + W, y, z, -deep, inside, 0.5);
        for (const [a, from, to, side] of [[x, -deep, out, 1], [x + W, out, -deep, -1]] as const) s.face([w.at(a, y, from), w.at(a, z, from), w.at(a, z, to), w.at(a, y, to)], [[0, 0], [0, sunk], [deep + out, sunk], [deep + out, 0]], inside, 0.5, w.way(side, 0, 0));
      }
    }
    if (!this.bare && t.flowers && e && !home && piece !== 'home' && (hash >>> 22) % 4 === 0) this.flowers(s, w, x + 0.06, x + W - 0.06, z, e.out + out, t.flowers, hash);
    // Every way in has a lamp over it (docs/BUILDING.md "At night"); not a door up on a balcony or a roof.
    if ((t.kind === 'door' || t.kind === 'gate' || t.kind === 'garage') && z - this.heights.zero - this.heights.ground < 1.6) {
      const c = x + W / 2, y = z + H + 0.3;
      this.doors.push({ at: w.at(c, y, 0.55), glass: w.at(c, y - 0.02, t.lamp ? 0.23 : 0.1), n: w.way(0, 0, 1), wide: W, kind: t.kind });
    }
    if (t.lamp && !this.bare) {
      // An arm out of the wall, a shade like a plate, and the glass under it.
      const m = this.m(t.lamp), c = x + W / 2, y = z + H + 0.42;
      this.box(s, w, c - 0.06, c + 0.06, y - 0.09, y + 0.09, 0, 0.03, m);
      this.box(s, w, c - 0.013, c + 0.013, y, y + 0.026, 0.03, 0.24, m);
      this.box(s, w, c - 0.13, c + 0.13, y - 0.05, y, 0.1, 0.36, m);
      this.box(s, w, c - 0.05, c + 0.05, y - 0.15, y - 0.05, 0.18, 0.28, round ? this.m(round.material) : inside);
    }
    s.before = false;
  }

  /**
   * A shop's board over its windows with its word on it in raised letters, and its awnings. The board runs over both windows where nothing is
   * in the way, else over one of them. A house whose materials leave no room for theirs, or a wall with no room for the word, goes without.
   * `named`: the front has signs of its own, so no word and no board for one.
   */
  private shopFront(w: Wall, wins: (Hole & { window: string })[], shop: (typeof SHOPS)[number], holes: Hole[], z1: number, named = false) {
    if (this.mats['~letters'] === undefined) return;
    const top = Math.max(...wins.map((h) => h.z1)), left = wins[0]!.x0, right = wins.at(-1)!.x1, mid = (left + right) / 2, s = this.solid[this.piece(top)];
    const high = 0.42, z = top + 0.01, tall = 0.56, { strokes, wide } = wordStrokes(shop.word, high), half = wide / 2 + 0.16;
    const free = ([x, r]: readonly [number, number]) => x - r > 0 && x + r < w.length && !holes.some((h) => h.x1 > x - r && h.x0 < x + r && h.z1 > z + 0.02 && h.z0 < z + tall);
    const reach = Math.max(0, (right - left) / 2 + 0.6 - half), over = wins.map((h): [number, number] => [(h.x0 + h.x1) / 2, Math.max(half, (h.x1 - h.x0) / 2 + 0.1)]);
    const aside = Array.from({ length: Math.floor(reach / 0.1) + 1 }, (_, i) => i * 0.1).flatMap((d): [number, number][] => [[mid + d, half], [mid - d, half]]);
    const at = named ? undefined : ([[mid, Math.max(half, (right - left) / 2 + 0.12)], [mid, half], ...over, ...aside] as [number, number][]).find(free);
    if (at && z + tall < z1 && this.piece(z + tall) === this.piece(top)) {
      const [c, r] = at, wood = this.m(shop.board), ink = this.m('~letters'), d = 0.17, out = d + 0.05; // out past the ledge of the wall over it, or from above that would hide the word
      this.box(s, w, c - r, c + r, z + 0.04, z + tall - 0.05, 0, d, wood);
      // A ledge over it that keeps the rain off, a small one under it.
      this.box(s, w, c - r - 0.04, c + r + 0.04, z + tall - 0.05, z + tall, 0, d + 0.02, wood, { top: 0.015 });
      this.box(s, w, c - r - 0.02, c + r + 0.02, z, z + 0.04, 0, d + 0.02, wood);
      this.raised(s, w, strokes, c, z + 0.045 + (tall - 0.095 - high) / 2, d, out, ink, this.shops <= DRESSED, { material: wood, by: [0.022, -0.028] });
    }
    if (shop.cloth) for (const h of wins) this.awning(s, w, h.x0 - 0.1, h.x1 + 0.1, h.z1 - 0.03, this.m(shop.cloth.material), this.m('~cream'), shop.cloth.striped, this.m('~board'), this.shops <= DRESSED);
  }

  /**
   * A word's strokes (shops.ts) round `c` along the wall, their foot at `y0`, standing from `d` to `out`. `near`: with their sides, and,
   * on a board, the shade each throws on it, down to one side.
   */
  private raised(s: Solid, w: Wall, strokes: HousePoint[][], c: number, y0: number, d: number, out: number, ink: number, near: boolean, shade?: { material: number; by: HousePoint }) {
    const f = w.shift;
    for (const q of strokes) {
      const p = q.map(([x, y]): HousePoint => [c + x, y0 + y]);
      s.face(p.map(([x, y]) => w.at(x, y, out)), p.map(([x, y]) => [x + f, y]), ink, 1, w.way(0, 0, 1));
      if (!near) continue;
      p.forEach((a, i) => { const b = p[(i + 1) % 4]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); s.face([w.at(a[0], a[1], d), w.at(b[0], b[1], d), w.at(b[0], b[1], out), w.at(a[0], a[1], out)], [[0, 0], [l, 0], [l, 0.05], [0, 0.05]], ink, 0.45, w.way((b[1] - a[1]) / l, -(b[0] - a[0]) / l, 0)); });
      if (shade) s.face(p.map(([x, y]) => w.at(x + shade.by[0], y + shade.by[1], d + 0.002)), p.map(([x, y]) => [x + f, y]), shade.material, 0.12, w.way(0, 0, 1));
    }
  }

  /** Which piece something from z0 to z1 is in; null when it reaches over the home's floor or ceiling, where the house comes apart. */
  private whole([z0, z1]: HouseSpan): 'below' | 'home' | 'above' | null { const piece = this.piece(z0 + EPS); return this.piece(z1 - EPS) === piece ? piece : null; }

  /** A key's digit (lib/keypad.ts), `high` metres high round `x`, `z`: each of its lines a thin four-cornered strip. */
  private digit(s: Solid, w: Wall, key: number, x: number, z: number, high: number, d: number, ink: number) {
    const h = KEY_STROKE / 2;
    for (const [a, b, c, e] of KEY_LINES[key]!) {
      const n = Math.hypot(c - a, e - b), u = ((c - a) / n) * h, v = ((e - b) / n) * h;
      // Each a little longer than its line, so two meet in a corner.
      const p = [[a - u * 0.6 + v, b - v * 0.6 - u], [c + u * 0.6 + v, e + v * 0.6 - u], [c + u * 0.6 - v, e + v * 0.6 + u], [a - u * 0.6 - v, b - v * 0.6 + u]].map(([i, j]): HousePoint => [x + i! * high, z + j! * high]);
      s.face(p.map(([i, j]) => w.at(i, j, d)), p.map(([i, j]) => [i + w.shift, j]), ink, 1, w.way(0, 0, 1));
    }
  }

  /** A sign of the file's own: its words in raised letters, on its board when it has one. */
  private sign(w: Wall, g: HouseSign) {
    const box = signBox(g), piece = this.whole(box.z);
    if (!piece) return;
    const s = this.solid[piece], back = g.board === undefined ? 0 : BOARD_OUT, k = g.size / 0.42;
    s.before = [box.x[0], g.x, box.x[1]].some((x) => this.before(w, x, piece));
    if (g.board !== undefined) this.box(s, w, box.x[0], box.x[1], box.z[0], box.z[1], 0, back, this.m(g.board));
    this.raised(s, w, wordStrokes(g.text, g.size).strokes, g.x, g.z, back, back + Math.max(0.012, Math.min(0.05, g.size * 0.12)), this.m(g.letters), !this.bare,
      g.board === undefined ? undefined : { material: this.m(g.board), by: [0.022 * k, -0.028 * k] });
    s.before = false;
  }

  /**
   * A door panel: a small box on the wall with a status light, and on its face three by four keys with their digits, a round field to hold a
   * tag to with a pale wave mark, or both. A house with no room for their materials has the light in the keys' and the mark in the box's.
   */
  private panel(w: Wall, a: HouseAccess) {
    const box = accessBox(a), piece = this.whole(box.z);
    if (!piece) return;
    const s = this.solid[piece], [x0, x1] = box.x, [z0, z1] = box.z, out = ACCESS_SIZE[2], d = out + 0.002, key = this.m(a.keys), code = a.how !== 'tag', tag = a.how !== 'code';
    const led = this.mats['~led'] === undefined ? key : this.m('~led'), mark = this.mats['~wave'] === undefined ? this.m(a.body) : this.m('~wave');
    const ink = this.mats['~digit'] === undefined ? this.m(a.body) : this.m('~digit');
    s.before = this.before(w, a.x, piece);
    this.box(s, w, x0, x1, z0, z1, 0, out, this.m(a.body));
    this.rect(s, w, a.x - 0.018, a.x + 0.018, z1 - 0.028, z1 - 0.012, d, led);
    // Keys alone have the whole face, under a tag field only its lower half.
    const high = tag ? 0.03 : 0.05, foot = tag ? 0.018 : 0.03;
    if (code) for (let row = 0; row < 4; row++) for (let col = 0; col < 3; col++) {
      const x = a.x - 0.0775 + col * 0.055, z = z0 + foot + row * (high + (tag ? 0.006 : 0.014));
      this.rect(s, w, x, x + 0.045, z, z + high, d, key, 0.8);
      if (!this.bare) this.digit(s, w, (3 - row) * 3 + col, x + 0.0225, z + high / 2, high * 0.62, d + 0.001, ink);
    }
    if (tag) {
      const r = code ? 0.058 : 0.08, zm = z0 + (code ? 0.22 : 0.14);
      const disc = Array.from({ length: 16 }, (_, i): HousePoint => [a.x + Math.cos((i / 16) * 2 * Math.PI) * r, zm + Math.sin((i / 16) * 2 * Math.PI) * r]);
      s.face(disc.map(([x, z]) => w.at(x, z, d)), disc, key, 0.9, w.way(0, 0, 1));
      // Three short arcs, one outside the other.
      for (let ring = 1; ring <= 3; ring++) for (let i = 0; i < 3; i++) {
        const at = (k: number, q: number): HousePoint => { const t = ((k / 3) * 2 - 1) * 0.85; return [a.x - 0.35 * r + Math.cos(t) * q, zm + Math.sin(t) * q]; }, q = ring * 0.34 * r, half = 0.06 * r;
        const p = [at(i, q - half), at(i, q + half), at(i + 1, q + half), at(i + 1, q - half)];
        s.face(p.map(([x, z]) => w.at(x, z, d + 0.001)), p, mark, 1, w.way(0, 0, 1));
      }
    }
    s.before = false;
  }

  /**
   * An awning: a roller on the wall, cloth that hangs a little between it and the bar in front and between its seams, a hem in scallops, and
   * two iron arms that hold the bar out. Lengths of cloth are sewn together: striped, every other one is cream.
   */
  private awning(s: Solid, w: Wall, x0: number, x1: number, za: number, cloth: number, cream: number, striped: boolean, iron: number, near: boolean) {
    const out = 1.05, fall = 0.62, hem = 0.21, n = 2 * Math.round((x1 - x0) / 0.8) + 1, step = (x1 - x0) / n, d0 = 0.13, rows = near ? [0, 0.3, 0.65, 1] : [0, 1], halves = near ? [0, 0.5] : [0], long = Math.hypot(out - d0, fall), zb = za - fall;
    this.box(s, w, x0, x1, za - 0.08, za + 0.07, 0, d0 + 0.03, cloth, { top: 0.02, shade: 0.9 });
    // How far the cloth hangs under the straight line: `t` down the slope, `u` across one length of it.
    const dip = (u: number, t: number) => Math.sin(Math.PI * Math.min(1, t * 0.96)) * 0.075 + 0.05 * Math.sin(Math.PI * u) * (0.25 + 0.75 * t);
    for (let i = 0; i < n; i++) {
      const p = x0 + i * step, m = striped && i % 2 ? cream : cloth;
      const at = (u: number, t: number): V3 => w.at(p + u * step, za - fall * t - dip(u, t), d0 + (out - d0) * t);
      const way = (u: number, t: number): V3 => { const e = 0.01, zu = -(dip(u + e, t) - dip(u - e, t)) / (2 * e * step), zt = (-fall - (dip(u, t + e) - dip(u, t - e)) / (2 * e)) / (out - d0); return unit(w.way(-zu, 1, -zt)); };
      for (const u of halves) for (let k = 0; k < rows.length - 1; k++) {
        const c: HousePoint[] = [[u, rows[k + 1]!], [u + 1 / halves.length, rows[k + 1]!], [u + 1 / halves.length, rows[k]!], [u, rows[k]!]], uv = c.map(([a, t]): HousePoint => [p + a * step, (1 - t) * long]), ps = c.map(([a, t]) => at(a, t));
        // Dark along the seams and where it goes under the roller.
        const q = c.map(([a, t]) => way(a, t)), flat = unit(cross(sub(ps[1]!, ps[0]!), sub(ps[3]!, ps[0]!)));
        s.face(ps, uv, m, c.map(([a, t]) => (a === 0.5 ? 1 : 0.62) * (t < 0.1 ? 0.6 : 1)), flat, q);
        s.face(ps, uv, m, c.map(([, t]) => 0.42 + 0.25 * t), [-flat[0], -flat[1], -flat[2]]);
      }
      // The hem hangs from the bar, bent like the cloth over it, round at its foot, with a light band sewn along it.
      const foot = near ? [0, 0.18, 0.5, 0.82, 1] : [0, 0.5, 1], low = near ? [0.62, 0.9, 1, 0.9, 0.62] : [0.7, 1, 0.7], band = striped ? m : cream;
      for (let k = 0; k < foot.length - 1; k++) {
        const [a, b] = [foot[k]!, foot[k + 1]!], z = (u: number, l: number) => zb - dip(u, 1) - hem * l, o = (u: number, l: number) => out + 0.035 * l * Math.sin(Math.PI * u);
        const strip = (l0: number, l1: number, r0: number, r1: number, mat: number, off: number) => {
          const ps = [w.at(p + a * step, z(a, l1), o(a, l1) + off), w.at(p + b * step, z(b, r1), o(b, r1) + off), w.at(p + b * step, z(b, r0), o(b, r0) + off), w.at(p + a * step, z(a, l0), o(a, l0) + off)], uv: HousePoint[] = [[p + a * step, 0], [p + b * step, 0], [p + b * step, hem], [p + a * step, hem]];
          const lean = (u: number) => unit(w.way(-0.28 * Math.cos(Math.PI * u), 0, 1)), sh = (u: number) => 0.6 + 0.4 * Math.sin(Math.PI * u);
          s.face(ps, uv, mat, [sh(a), sh(b), sh(b), sh(a)], undefined, [lean(a), lean(b), lean(b), lean(a)]);
          if (!off) { const back = ps.slice().reverse(); s.face(back, uv.slice().reverse(), mat, 0.4); }
        };
        strip(0, low[k]!, 0, low[k + 1]!, m, 0);
        if (!striped && near) strip(low[k]! - 0.2, low[k]!, low[k + 1]! - 0.2, low[k + 1]!, band, 0.004);
      }
    }
    // The bar, and an arm at each end from the wall further down.
    this.box(s, w, x0, x1, zb - 0.12, zb - 0.085, out - 0.06, out - 0.025, iron, { back: true });
    if (near) for (const x of [x0 + 0.02, x1 - 0.05]) {
      const a: HousePoint = [0, zb - 0.42], b: HousePoint = [out - 0.04, zb - 0.1], l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (-(b[1] - a[1]) / l) * 0.017, nz = ((b[0] - a[0]) / l) * 0.017;
      const c: HousePoint[] = [[a[0] + nx, a[1] + nz], [a[0] - nx, a[1] - nz], [b[0] - nx, b[1] - nz], [b[0] + nx, b[1] + nz]], uv: HousePoint[] = [[0, 0], [0.03, 0], [0.03, l], [0, l]];
      for (const [e, side] of [[x, -1], [x + 0.03, 1]] as const) s.face(c.map(([d, y]) => w.at(e, y, d)), uv, iron, 0.8, w.way(side, 0, 0));
      for (const [i, j, up] of [[0, 3, 1], [1, 2, -1]] as const) s.face([w.at(x, c[i]![1], c[i]![0]), w.at(x + 0.03, c[i]![1], c[i]![0]), w.at(x + 0.03, c[j]![1], c[j]![0]), w.at(x, c[j]![1], c[j]![0])], uv, iron, up > 0 ? 1 : 0.4, w.way(0, (up * nz) / 0.017, (up * nx) / 0.017));
    }
  }

  /** An open sash: the left one under the bar, swung out on its hinge, seen from both sides. */
  private sash(w: Wall, x: number, z: number, deep: number, t: HouseWindow, info: PaneInfo, piece: 'below' | 'home' | 'above', turn: number) {
    const f = t.frame ?? 0.065, x0 = f, x1 = t.width / 2 - f * 0.62, z0 = f, z1 = t.transom! - f * 0.55, c = Math.cos(turn), n = Math.sin(turn);
    const at = (a: number, up: number, d: number): V3 => w.at(x + x0 + (a - x0) * c - n * d, z + up, -deep + (a - x0) * n + c * d), p: HousePoint[] = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], back = p.slice().reverse();
    this.panes[piece].pane(p.map(([a, up]) => at(a, up, 0.012)), p, [t.width, t.height], w.way(-n, 0, c), info, false);
    this.panes[piece].pane(back.map(([a, up]) => at(a, up, -0.012)), back, [t.width, t.height], w.way(n, 0, -c), info, false);
  }

  /** A box of flowers on a sill: leaves in small lumps, taller and lower, and flowers among them. */
  private flowers(s: Solid, w: Wall, x0: number, x1: number, z: number, out: number, t: NonNullable<HouseWindow['flowers']>, hash: number) {
    const d0 = out - 0.05, d1 = out + 0.13, box = this.m(t.box), leaves = this.m(t.leaves), bloom = this.m(t.bloom), n = Math.max(3, Math.round((x1 - x0) / 0.13));
    this.box(s, w, x0, x1, z - 0.06, z + 0.11, d0, d1, box, { back: true });
    const lump = (x: number, up: number, d: number, r: number, h: number, mat: number) => {
      const ring = Array.from({ length: 5 }, (_, i) => { const a = (i / 5) * Math.PI * 2 + x * 9; return [Math.cos(a) * r, Math.sin(a) * r] as const; });
      ring.forEach(([a, b], i) => {
        const [p, q] = ring[(i + 1) % 5]!, m = [(a + p) / 2 / r, (b + q) / 2 / r] as const;
        // Way out and up; drawn in the order that faces there.
        s.face([w.at(x + p, up, d + q), w.at(x + a, up, d + b), w.at(x, up + h, d)], [[0, 0], [r, 0], [r / 2, h]], mat, [0.55, 0.55, 1]);
        s.face([w.at(x + a, up, d + b), w.at(x + p, up, d + q), w.at(x + m[0] * r * 0.4, up - h * 0.7, d + m[1] * r * 0.4)], [[0, 0], [r, 0], [r / 2, h]], mat, [0.55, 0.55, 0.35]);
      });
    };
    for (let i = 0; i < n; i++) {
      const h = hash32(hash, i, 7), x = x0 + 0.05 + ((x1 - x0 - 0.1) * i) / (n - 1), r = 0.075 + 0.035 * ((h & 15) / 15), up = z + 0.13 + 0.05 * (((h >>> 4) & 15) / 15);
      lump(x, up, (d0 + d1) / 2 + 0.05 * (((h >>> 8) & 15) / 15), r, r * 1.3, leaves);
      if (h & 4096) lump(x + 0.03, up + 0.06, d1 - 0.03 + 0.03 * ((h >>> 13) & 1), 0.045, 0.06, bloom);
    }
  }

  /** A strip between two lines at two heights (a bay's foot, its little roof). */
  private loft(s: Solid, w: Wall, a: HousePoint[], za: number, b: HousePoint[], zb: number, m: number, shade: number, up: number) {
    let run = 0;
    for (let i = 0; i < a.length - 1; i++) {
      const p = [w.at(a[i]![0], za, a[i]![1]), w.at(a[i + 1]![0], za, a[i + 1]![1]), w.at(b[i + 1]![0], zb, b[i + 1]![1]), w.at(b[i]![0], zb, b[i]![1])] as V3[];
      const e = Math.hypot(a[i + 1]![0] - a[i]![0], a[i + 1]![1] - a[i]![1]), h = Math.hypot(zb - za, (a[i]![1] + a[i + 1]![1] - b[i]![1] - b[i + 1]![1]) / 2);
      const uv: HousePoint[] = [[run, 0], [run + e, 0], [run + e, h], [run, h]], turned = (n: V3): V3 => (n[1] * up < 0 ? [-n[0], -n[1], -n[2]] : n);
      const way = (i0: number, i1: number, i2: number) => cross(sub(p[i1]!, p[i0]!), sub(p[i2]!, p[i0]!)), one = way(0, 1, 2), two = way(0, 2, 3), bent = Math.hypot(...one) > 1e-6 && Math.hypot(...two) > 1e-6 && dot(unit(one), unit(two)) < 0.98;
      // Where it runs into the wall nothing of it lies on the wall itself: the two would flicker through each other.
      const flat = [a[i]![1], a[i + 1]![1], b[i + 1]![1], b[i]![1]].map((d) => Math.abs(d) < 1e-6);
      if (flat.every(Boolean)) { run += e; continue; }
      // A strip that twists is two flat triangles, as a roofer would fold it.
      if (bent) {
        for (const [t, n] of [[[0, 1, 2], one], [[0, 2, 3], two]] as const) if (!t.every((k) => flat[k])) s.face(t.map((k) => p[k]!), t.map((k) => uv[k]!), m, shade, turned(unit(n)));
      } else s.face(p, uv, m, shade, turned(unit(cross(sub(p[2]!, p[0]!), sub(p[3]!, p[1]!)))));
      run += e;
    }
  }

  private bay(w: Wall, b: HouseBay, edge: number, named: boolean) {
    const line = bayLine(b), [z0, z1] = b.z;
    line.slice(1).forEach((q, i) => {
      const f = b.faces[Math.min(i, b.faces.length - 1)]!;
      this.face(w.between(line[i]!, q), z0, z1, f, [], { edge, at: (b.x[0] + b.x[1]) / 2, dim: i === 0 || i === line.length - 2 ? 0.92 : 1, named });
    });
    const mid = (b.x[0] + b.x[1]) / 2, shrink = (k: number, o: number): HousePoint[] => line.map(([x, d]) => [mid + (x - mid) * k, d * o]);
    const low = this.solid[this.piece(z0 - 0.05)], high = this.solid[this.piece(z1 + 0.05)];
    if (b.foot && b.foot.down > 0) {
      const m = this.m(b.foot.material), at = FOOT.map(([k]) => drawnIn(b, k));
      this.loft(low, w, line, z0, at[0]!, z0, m, 1, 1);
      for (let i = 1; i < FOOT.length; i++) this.loft(low, w, at[i]!, z0 - FOOT[i]![1] * b.foot.down, at[i - 1]!, z0 - FOOT[i - 1]![1] * b.foot.down, m, FOOT[i]![0] === FOOT[i - 1]![0] ? 0.92 : 0.62, -1);
    } else this.loft(low, w, line, z0, line.map(([x]) => [x, 0]), z0, this.m(b.faces[0]!.walls[0]!.material), 0.45, -1);
    const m = this.m(b.roof?.material ?? b.faces[0]!.walls.at(-1)!.material), eave = shrink(1 + 0.12 / (b.x[1] - b.x[0]), 1 + 0.08 / b.out);
    high.lid = true;
    if (b.roof && b.roof.rise > 0.005) {
      // A lip all round, then up to the wall.
      this.loft(high, w, line, z1, eave, z1, m, 0.5, -1);
      this.loft(high, w, eave, z1, eave, z1 + 0.09, m, 1, 1);
      this.loft(high, w, eave, z1 + 0.09, line.map(([x]) => [mid + (x - mid) * (b.roof!.rise > 0.3 ? 0.62 : 0.98), 0]), z1 + 0.09 + b.roof.rise, m, 1, 1);
    } else this.loft(high, w, line, z1, line.map(([x]) => [x, 0]), z1, m, 1, 1);
    high.lid = false;
  }

  private balcony(w: Wall, b: HouseBalcony, z: number) {
    const s = this.solid[this.piece(z + 0.5)], [x0, x1] = b.x, deep = b.deep ?? 0, slab = this.m(b.slab.material), t = b.slab.thick, h = b.rail.height, out = b.out;
    if (deep) {
      const tall = b.tall ?? 2.4, face = b.back ?? { walls: [{ material: b.slab.material }] }, side = this.m(face.walls[0]!.material);
      const back = new Wall([w.at(x0, 0, -deep)[0], w.at(x0, 0, -deep)[2]], w.u, x1 - x0, w.zero, w.shift + x0);
      const lift = <T extends { z: HousePoint }>(p: T): T => ({ ...p, z: [p.z[0] + z, p.z[1] + z] });
      this.face(back, z, z + tall, { walls: face.walls.map((q) => (q.to === undefined ? q : { ...q, to: q.to + z })), panels: face.panels?.map(lift), windows: face.windows?.map((g) => ({ ...g, z: g.z.map((v) => v + z) })) }, [], { dim: 0.7 });
      s.face([w.at(x0, z, -deep), w.at(x0, z, 0), w.at(x0, z + tall, 0), w.at(x0, z + tall, -deep)], [[0, z], [deep, z], [deep, z + tall], [0, z + tall]], side, [0.45, 0.8, 0.7, 0.4], w.way(1, 0, 0));
      s.face([w.at(x1, z, -deep), w.at(x1, z, 0), w.at(x1, z + tall, 0), w.at(x1, z + tall, -deep)], [[0, z], [deep, z], [deep, z + tall], [0, z + tall]], side, [0.45, 0.8, 0.7, 0.4], w.way(-1, 0, 0));
      s.face([w.at(x0, z + tall, -deep), w.at(x1, z + tall, -deep), w.at(x1, z + tall, 0), w.at(x0, z + tall, 0)], [[x0, 0], [x1, 0], [x1, deep], [x0, deep]], slab, [0.35, 0.35, 0.6, 0.6], [0, -1, 0]);
    }
    if (out > 0.02) this.box(s, w, x0, x1, z - t, z, 0, out, slab);
    // What carries it: a stone or iron bracket at each end, and between them on a long one.
    if (out > 0.6) { const n = Math.max(1, Math.round((x1 - x0 - 0.5) / 1.9)); for (let i = 0; i <= n; i++) { const x = x0 + 0.25 + ((x1 - x0 - 0.5) * i) / n; this.box(s, w, x - 0.07, x + 0.07, z - t - 0.13, z - t, 0, out * 0.78, slab, { shade: 0.72 }); this.box(s, w, x - 0.07, x + 0.07, z - t - 0.3, z - t - 0.13, 0, out * 0.36, slab, { shade: 0.72 }); } }
    if (deep) s.face([w.at(x0, z, 0), w.at(x1, z, 0), w.at(x1, z, -deep), w.at(x0, z, -deep)], [[x0, 0], [x1, 0], [x1, deep], [x0, deep]], slab, 0.6, [0, 1, 0]);
    // The rail runs along the front and back to the wall.
    const ends: [HousePoint, HousePoint][] = out > 0.12 ? [[[x0, 0], [x0, out]], [[x0, out], [x1, out]], [[x1, out], [x1, 0]]] : [[[x0, out], [x1, out]]];
    const front = this.m(b.rail.material), sides = this.m(b.rail.sides ?? b.rail.material), grip = b.rail.grip === undefined ? null : this.m(b.rail.grip);
    for (const [i, [a, q]] of ends.entries()) {
      const r = w.between(a, q), L = r.length, from = z - (b.rail.kind === 'sheet' ? t : 0), rail = ends.length === 1 || i === 1 ? front : sides;
      if (grip !== null) {
        const g = z + h + (b.rail.kind === 'bars' ? 0 : 0.045), n = Math.max(1, Math.round(L / 1.1));
        this.box(s, r, -0.012, L + 0.012, g + 0.07, g + 0.105, -0.047, -0.012, grip, { back: true });
        for (let k = 0; k <= n; k++) { const x = Math.min(L - 0.05, Math.max(0.05, (k * L) / n)); this.box(s, r, x - 0.01, x + 0.01, g, g + 0.07, -0.038, -0.02, grip, { back: true }); }
      }
      if (b.rail.kind === 'bars') {
        this.box(s, r, 0, L, z + h - 0.035, z + h, -0.045, 0, rail, { back: true });
        this.box(s, r, 0, L, z + 0.07, z + 0.095, -0.035, -0.01, rail, { back: true });
        const n = Math.max(1, Math.round(L / 0.115)), v = 0.0085;
        for (let i = 0; i <= n; i++) {
          const x = Math.min(L - v, Math.max(v, (i * L) / n)), k = i === 0 || i === n ? 2 : 1;
          for (const [d, side] of [[-0.013, 1], [-0.031, -1]] as const) s.face([r.at(x - v * k, z + (k > 1 ? 0 : 0.09), d), r.at(x + v * k, z + (k > 1 ? 0 : 0.09), d), r.at(x + v * k, z + h - 0.03, d), r.at(x - v * k, z + h - 0.03, d)], [[0, 0], [0.02, 0], [0.02, h], [0, h]], rail, 1, r.way(0, 0, side));
          for (const side of [-1, 1]) s.face([r.at(x + side * v * k, z + 0.09, -0.031), r.at(x + side * v * k, z + 0.09, -0.013), r.at(x + side * v * k, z + h - 0.03, -0.013), r.at(x + side * v * k, z + h - 0.03, -0.031)], [[0, 0], [0.02, 0], [0.02, h], [0, h]], rail, 1, r.way(side, 0, 0));
        }
      } else {
        const thick = b.rail.kind === 'wall' ? 0.14 : 0.04;
        this.box(s, r, 0, L, from, z + h, -thick, 0.012, rail, { back: true });
        this.box(s, r, -0.02, L + 0.02, z + h, z + h + 0.045, -thick - 0.02, 0.035, slab, { back: true });
      }
    }
  }

  /** A wall's line on the plan at height z: along it, and round the bay windows that stand there (all, or some). [along, out]. */
  private lineAt(body: HouseBody, edge: number, length: number, z: number, some: true | number[]): HousePoint[] {
    const bays = (body.fronts.find((f) => f.edges.includes(edge))?.bays ?? []).filter((b, i) => (some === true || some.includes(i)) && b.z[0] < z + 1e-3 && b.z[1] > z + 1e-3).sort((a, b) => a.x[0] - b.x[0]);
    const all: HousePoint[] = [[0, 0], ...bays.flatMap(bayLine), [length, 0]];
    return all.filter((p, i) => !i || Math.hypot(p[0] - all[i - 1]![0], p[1] - all[i - 1]![1]) > 1e-3);
  }

  /** A moulding: its profile swept along the walls, mitred where it turns a corner. */
  private trim(body: HouseBody, t: HouseTrim) {
    const edges = houseEdges(body), on = new Set(t.edges ?? edges.map((_, i) => i)), m = this.m(t.material);
    const rings = [body.outline, ...(body.holes ?? [])];
    let first = 0;
    for (const ring of rings) {
      const n = ring.length, start = first, has = (i: number) => on.has(start + ((i + n) % n));
      const byOut = new Map<number, HousePoint[]>();
      const corner = (i: number, o: number) => { if (!byOut.has(o)) byOut.set(o, insetRing(ring, ring.map(() => -o))); return byOut.get(o)![(i + n) % n]!; };
      for (let i = 0; i < n; i++) if (has(i)) {
        this.on(start + i);
        const w = this.edgeWall(ring[i]!, ring[(i + 1) % n]!), s = this.solid[this.piece(t.z + 0.01)];
        const end = (k: number, o: number, mitred: boolean): number => {
          if (!mitred) return k === i ? 0 : w.length;
          const p = this.plan(corner(k, o));
          return (p[0] - w.o[0]) * w.u[0] + (p[1] - w.o[1]) * w.u[1];
        };
        const a = has(i - 1), b = has(i + 1), line = t.round ? this.lineAt(body, start + i, w.length, t.z, t.round) : [[0, 0], [w.length, 0]] as HousePoint[], last = line.length - 1;
        // The line moved out by every step of the profile. Its two ends meet the walls next door.
        const moved = t.profile.map(([o]) => {
          const q = beside(line, -o);
          if (line[1]![1] === 0) q[0] = [end(i, o, a), o];
          if (line[last - 1]![1] === 0) q[last] = [end(i + 1, o, b), o];
          return q;
        });
        // A door or a gate goes through it, and so does what frames it.
        const low = Math.min(...t.profile.map(([, u]) => u)) + t.z, high = Math.max(...t.profile.map(([, u]) => u)) + t.z, front = body.fronts.find((f) => f.edges.includes(start + i));
        const gaps = front ? houseHoles(front, this.spec.windows).filter((h) => h.z[0] < high - 0.01 && h.z[1] > low + 0.01).map((h) => { const r = this.spec.windows[h.window]!.surround?.width ?? 0; return [h.x[0] - r, h.x[1] + r] as HousePoint; }) : [];
        const cap = (x: number, side: number) => {
          // Its end, where it stops. A profile has hollows, so this is cut into triangles that fit it.
          const p = ([[0, t.profile[0]![1]], ...t.profile, [0, t.profile.at(-1)![1]]] as HousePoint[]).filter((q, k, l) => !k || Math.hypot(q[0] - l[k - 1]![0], q[1] - l[k - 1]![1]) > 1e-4);
          for (const tri of THREE.ShapeUtils.triangulateShape(p.map(([o, u]) => new THREE.Vector2(o, u)), []) as number[][]) {
            const c = tri.map((k) => p[k]!);
            s.face(c.map(([o, u]) => w.at(x, t.z + u, o)), c.map(([o, u]) => [o, t.z + u]), m, 0.8, w.way(side, 0, 0));
          }
        };
        if (!a) cap(0, -1);
        if (!b) cap(w.length, 1);
        let from = w.shift;
        for (let j = 0; j < last; j++) {
          const p = line[j]!, q = line[j + 1]!, len = Math.hypot(q[0] - p[0], q[1] - p[1]), u: HousePoint = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
          const along = (r: HousePoint) => from + (r[0] - p[0]) * u[0] + (r[1] - p[1]) * u[1];
          // The stretches of it between the gaps; a gap's edge is straight whatever the profile.
          let parts: [number | null, number | null][] = [[null, null]];
          if (p[1] === 0 && q[1] === 0) for (const [g0, g1] of gaps) parts = parts.flatMap(([c, d]): [number | null, number | null][] => {
            const c0 = c ?? p[0], d0 = d ?? q[0];
            return g1 <= c0 || g0 >= d0 ? [[c, d]] : [...(g0 > c0 + 0.01 ? [[c, g0] as [number | null, number]] : []), ...(g1 < d0 - 0.01 ? [[g1, d] as [number, number | null]] : [])];
          });
          for (const [c0, d0] of parts) {
            if (c0 !== null) cap(c0, -1);
            if (d0 !== null) cap(d0, 1);
            let run = t.z;
            for (let k = 0; k < t.profile.length - 1; k++) {
              const [o0, u0] = t.profile[k]!, [o1, u1] = t.profile[k + 1]!, l = Math.hypot(o1 - o0, u1 - u0);
              if (l < 1e-4) continue;
              const left = (h: number, o: number): HousePoint => (c0 === null ? moved[h]![j]! : [c0, o]), right = (h: number, o: number): HousePoint => (d0 === null ? moved[h]![j + 1]! : [d0, o]);
              const c = [left(k, o0), right(k, o0), right(k + 1, o1), left(k + 1, o1)], z = [u0, u0, u1, u1], out = (u1 - u0) / l;
              const n3 = w.way(-u[1] * out, -(o1 - o0) / l, u[0] * out), shade = n3[1] < -0.3 ? 0.55 : n3[1] > 0.3 ? 1 : 0.95;
              s.face(c.map((r, h) => w.at(r[0], t.z + z[h]!, r[1])), c.map((r, h) => [along(r), run + (h > 1 ? l : 0)]), m, shade, n3);
              run += l;
            }
            const c = t.blocks;
            if (c) {
              const wall = last > 1 ? w.between(p, q) : w, x0 = c0 === null ? (j || a ? 0 : 0.02) : c0 - p[0], x1 = d0 === null ? len - (j < last - 1 || b ? 0 : 0.02) : d0 - p[0], k = Math.round((x1 - x0) / c.every), step = (x1 - x0) / Math.max(1, k), cm = this.m(c.material);
              for (let h = 0; h < Math.max(k, x1 - x0 > c.width * 1.5 ? 1 : 0); h++) { const x = x0 + (h + 0.5) * step; this.box(s, wall, x - c.width / 2, x + c.width / 2, t.z + c.z, t.z + c.z + c.height, 0, c.out, cm, { shade: 0.8 }); }
            }
          }
          from += len;
        }
      }
      first += n;
    }
  }

  private roof(body: HouseBody) {
    const r = body.roof, s = this.crown, rings = [body.outline, ...(body.holes ?? [])], top = body.top;
    const sloped = new Set(r.edges ?? houseEdges(body).map((_, i) => i));
    const offsets = (ring: number, d: number) => { const from = rings.slice(0, ring).reduce((n, q) => n + q.length, 0); return rings[ring]!.map((_, i) => (sloped.has(from + i) ? d : 0)); };
    const p3 = (p: HousePoint, z: number): V3 => { const q = this.plan(p); return [q[0], z - this.heights.zero, q[1]]; };
    const starts = rings.map((_, i) => rings.slice(0, i).reduce((k, q) => k + q.length, 0));
    // A slope that would run into the one across from it (over a narrow wing, round a courtyard) stops there, lower.
    const room = Math.max(0, roofRoom(rings, (i, k) => sloped.has(starts[i]! + k)) - 0.02), eaves = r.eaves ?? 0;
    let left = room;
    const slopes = (r.slopes ?? []).flatMap((t) => { const go = Math.min(t.in, left), k = t.in > 0 ? go / t.in : 1; left -= go; return k > 0.01 || t.in === 0 ? [{ ...t, in: go, up: t.up * k }] : []; });
    // Each level of the roof as rings: the walls' top first (reaching out by the eaves), then every slope's upper end.
    let inset = -eaves, z = top;
    let level = rings.map((q, i) => insetRing(q, offsets(i, inset)));
    if (eaves > 0) rings.forEach((q, i) => q.forEach((_, k) => {
      const a = q[k]!, b = q[(k + 1) % q.length]!, c = level[i]![(k + 1) % q.length]!, d = level[i]![k]!;
      this.on(starts[i]! + k);
      s.face([p3(a, top - 0.02), p3(b, top - 0.02), p3(c, top - 0.02), p3(d, top - 0.02)], [a, b, c, d], this.m(r.gable ?? slopes[0]?.material ?? r.material), 0.45, [0, -1, 0]);
      s.face([p3(d, top - 0.02), p3(c, top - 0.02), p3(c, top + EAVES_M), p3(d, top + EAVES_M)], [[0, 0], [1, 0], [1, 0.12], [0, 0.12]], this.m(slopes[0]?.material ?? r.material), 1);
    }));
    if (eaves > 0) z = top + EAVES_M;
    // The sheets (or tiles) of every slope are laid from its corners: a whole number of them, so the seams of two slopes meet at the hip.
    const lay = (m: string) => { const k = this.spec.materials[m]!; return k.kind === 'seam' ? (k.tile?.[0] ?? 2.4) / 4 : k.kind === 'tiles' ? (k.tile?.[0] ?? 1.3) / 4 : 0; };
    const hips: [V3, V3, number][] = [];
    for (const step of slopes) {
      const at = (inset < 0 ? 0 : inset) + step.in, next = rings.map((q, i) => insetRing(q, offsets(i, at))), up = z + step.up, m = this.m(step.material);
      level.forEach((q, i) => {
        const from = starts[i]!;
        q.forEach((a, k) => {
          this.on(from + k);
          const b = q[(k + 1) % q.length]!, c = next[i]![(k + 1) % q.length]!, d = next[i]![k]!, on = sloped.has(from + k);
          const base = rings[i]!, e0 = base[k]!, e1 = base[(k + 1) % base.length]!, l = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]) || 1, u: HousePoint = [(e1[0] - e0[0]) / l, (e1[1] - e0[1]) / l];
          const each = lay(step.material), whole = each && on ? (Math.max(1, Math.round(l / each)) * each) / l : 1, along = (p: HousePoint) => ((p[0] - e0[0]) * u[0] + (p[1] - e0[1]) * u[1]) * whole, deep = (p: HousePoint) => -(p[0] - e0[0]) * u[1] + (p[1] - e0[1]) * u[0];
          const rise = Math.hypot(step.up, deep(d) - deep(a)), v0 = on ? inset : z;
          const pts = [p3(a, z), p3(b, z), p3(c, up), p3(d, up)] as V3[];
          // Its way out and up: across the edge for a slope, straight out for a gable.
          const w = this.edgeWall(e0, e1), run = deep(d) - deep(a), h = Math.hypot(run, step.up) || 1;
          const n = on ? w.way(0, run / h, step.up / h) : w.way(0, 0, 1);
          if (!on && step.up < 1e-6) return;
          s.face(pts, [[along(a), v0], [along(b), v0], [along(c), v0 + rise], [along(d), v0 + rise]], on ? m : this.m(r.gable ?? step.material), 1, n);
          // A corner that stands out has a rolled edge over it.
          const before = q[(k + q.length - 1) % q.length]!, turn = (a[0] - before[0]) * (b[1] - a[1]) - (a[1] - before[1]) * (b[0] - a[0]);
          if (step.up > 0.1 && on && sloped.has(from + ((k + q.length - 1) % q.length)) && turn > 0) hips.push([p3(a, z), p3(d, up), m]);
        });
      });
      level = next; inset = at; z = up;
    }
    this.on(null);
    for (const [a, b, m] of hips) { const d = unit(sub(b, a)); this.roll([a[0] + d[0] * 0.2, a[1] + d[1] * 0.2, a[2] + d[2] * 0.2], b, 0.055, m); }
    // The gutter that stands on the ledge over the cornice.
    const curb = (at: number, wide: number, z0: number, h: number, m: number) => {
      const a = rings.map((q, i) => insetRing(q, offsets(i, at))), b = rings.map((q, i) => insetRing(q, offsets(i, at + wide)));
      a.forEach((q, i) => q.forEach((p, k) => {
        if (!sloped.has(starts[i]! + k)) return;
        this.on(starts[i]! + k);
        const j = (k + 1) % q.length, w = this.edgeWall(rings[i]![k]!, rings[i]![j]!), c = b[i]!, L = Math.hypot(q[j]![0] - p[0], q[j]![1] - p[1]);
        if (L < 0.3) return;
        s.face([p3(p, z0 - 0.04), p3(q[j]!, z0 - 0.04), p3(q[j]!, z0 + h), p3(p, z0 + h)], [[0, 0], [L, 0], [L, h], [0, h]], m, 0.9, w.way(0, 0, 1));
        s.face([p3(p, z0 + h), p3(q[j]!, z0 + h), p3(c[j]!, z0 + h), p3(c[k]!, z0 + h)], [[0, 0], [L, 0], [L, wide], [0, wide]], m, 1, [0, 1, 0]);
        s.face([p3(c[j]!, z0 - 0.04), p3(c[k]!, z0 - 0.04), p3(c[k]!, z0 + h), p3(c[j]!, z0 + h)], [[0, 0], [L, 0], [L, h], [0, h]], m, 0.8, w.way(0, 0, -1));
      }));
    };
    // Along the ridge, where the slope meets the flat top: a cap of the roof's own metal, folded down to both sides.
    const crest = (at: number, z0: number, m: number) => {
      const wide = 0.26, fold = 0.08, h = 0.09, foot = -0.04, l = Math.hypot(fold, h - foot), up = fold / l, out = (h - foot) / l, r = [0, fold, wide - fold, wide].map((d) => rings.map((q, i) => insetRing(q, offsets(i, at + d))));
      const strips: [number, number, number, number, number, number][] = [[0, 1, foot, h, up, out], [1, 2, h, h, 1, 0], [2, 3, h, foot, up, -out]];
      rings.forEach((q, i) => q.forEach((_, k) => {
        if (!sloped.has(starts[i]! + k)) return;
        this.on(starts[i]! + k);
        const j = (k + 1) % q.length, w = this.edgeWall(q[k]!, q[j]!);
        if (Math.hypot(r[0]![i]![j]![0] - r[0]![i]![k]![0], r[0]![i]![j]![1] - r[0]![i]![k]![1]) < 0.3) return;
        for (const [a, b, z1, z2, y, o] of strips) { const [p, q2, c, d] = [r[a]![i]![k]!, r[a]![i]![j]!, r[b]![i]![j]!, r[b]![i]![k]!], L = Math.hypot(q2[0] - p[0], q2[1] - p[1]); s.face([p3(p, z0 + z1), p3(q2, z0 + z1), p3(c, z0 + z2), p3(d, z0 + z2)], [[0, 0.3], [L, 0.3], [L, 0.36], [0, 0.36]], m, 1, w.way(0, y, o)); }
      }));
    };
    const ledge = slopes[0], edgeOf = this.m(slopes.at(-1)?.material ?? r.material);
    if (ledge && ledge.in >= 0.2 && ledge.up < 0.12 && slopes.length > 1) curb(ledge.in - 0.12, 0.05, top + ledge.up * 0.7, 0.13, this.m(ledge.material));
    const area = level.reduce((t, q) => t + q.reduce((k, p, i) => { const n = q[(i + 1) % q.length]!; return k + p[0] * n[1] - n[0] * p[1]; }, 0), 0) / 2;
    if (slopes.length && area > 30 && room > inset + 0.6) crest(inset, z, edgeOf);
    this.on(null);
    if (area > 0.5) s.flat(level[0]!.map((p) => p3(p, z)), level.slice(1).map((q) => q.map((p) => p3(p, z))), (p) => [p[0], -p[2]], this.m(r.material), true);
    const g = r.parapet;
    if (g) rings.forEach((q, i) => {
      const inner = insetRing(q, q.map(() => g.thick)), lip = insetRing(q, q.map(() => -0.05)), lipIn = insetRing(q, q.map(() => g.thick + 0.04)), high = top + g.height, m = this.m(g.material), cap = this.m(g.cap);
      q.forEach((a, k) => {
        this.on(starts[i]! + k);
        const j = (k + 1) % q.length, b = q[j]!, w = this.edgeWall(a, b), L = w.length, uv: HousePoint[] = [[w.shift, top], [w.shift + L, top], [w.shift + L, high], [w.shift, high]];
        if (g.height > 0.12) this.rect(s, w, 0, L, top, high, 0, m);
        s.face([p3(inner[k]!, top), p3(inner[j]!, top), p3(inner[j]!, high), p3(inner[k]!, high)], uv, m, 0.75, w.way(0, 0, -1));
        const c = 0.05, strip: [HousePoint[], number, HousePoint[], number, V3, number][] = [[lip, high - 0.03, lip, high + c, w.way(0, 0, 1), 1], [lip, high + c, lipIn, high + c, [0, 1, 0], 1], [lipIn, high - 0.03, lipIn, high + c, w.way(0, 0, -1), 0.9], [q, high - 0.03, lip, high - 0.03, [0, -1, 0], 0.5]];
        for (const [r0, z0, r1, z1, n, shade] of strip) s.face([p3(r0[k]!, z0), p3(r0[j]!, z0), p3(r1[j]!, z1), p3(r1[k]!, z1)], [[w.shift, 0], [w.shift + L, 0], [w.shift + L, 0.3], [w.shift, 0.3]], cap, shade, n);
      });
    });
  }

  /** The big roof as one sees it cut straight in from an edge: [how far in, how high], from the eaves to the flat top. */
  private profile(body: HouseBody): HousePoint[] {
    const r = body.roof, rings = [body.outline, ...(body.holes ?? [])], on = new Set(r.edges ?? houseEdges(body).map((_, i) => i));
    const starts = rings.map((_, i) => rings.slice(0, i).reduce((k, q) => k + q.length, 0));
    let left = Math.max(0, roofRoom(rings, (i, k) => on.has(starts[i]! + k)) - 0.02), at = 0, z = body.top + (r.eaves ? EAVES_M : 0);
    const out: HousePoint[] = [[0, z]];
    for (const t of r.slopes ?? []) { const go = Math.min(t.in, left), k = t.in > 0 ? go / t.in : 1; left -= go; if (k <= 0.01 && t.in > 0) continue; at += go; z += t.up * k; out.push([at, z]); }
    return out;
  }

  /**
   * Dormers: a front, two cheeks and a roof of its own, all of it cut to the big roof where it runs into it, so they are
   * one body: valleys where the two roofs meet, metal turned up along the cheeks, boards along the gable's edge. One whose
   * ridge would stand over the big roof falls to it towards the back.
   */
  private dormers(body: HouseBody) {
    const s = this.crown, edges = houseEdges(body), big = this.profile(body), last = big.at(-1)!;
    /** The big roof's height so far in, and how far in it is that high. */
    const high = (d: number): number => { for (let i = 1; i < big.length; i++) { const [a, z0] = big[i - 1]!, [b, z1] = big[i]!; if (d <= b) return z0 + ((z1 - z0) * Math.max(0, d - a)) / Math.max(b - a, 1e-6); } return last[1]; };
    const into = (z: number): number => { for (let i = 1; i < big.length; i++) { const [a, z0] = big[i - 1]!, [b, z1] = big[i]!; if (z1 >= z && z1 > z0) return a + ((b - a) * Math.max(0, z - z0)) / (z1 - z0); } return Infinity; };
    for (const d of body.roof.dormers ?? []) {
      this.on(d.edge);
      const e = edges[d.edge]!, w = this.edgeWall(e.a, e.b), t = this.spec.windows[d.window]!, m = this.m(d.material), rm = this.m(d.roof), board = t.surround ? this.m(t.surround.material) : m;
      const under = this.m(body.roof.slopes?.find((q) => q.up > q.in)?.material ?? body.roof.slopes?.at(-1)?.material ?? d.roof);
      for (const x of d.x) {
        const p = w.at(x - d.width / 2, 0, -d.back), f = new Wall([p[0], p[2]], w.u, d.width, w.zero, 0), top2 = d.z + d.height, W = d.width, far = d.back + d.deep;
        this.face(f, d.z, top2, { walls: [{ material: d.material }], windows: [{ window: d.window, x: [W / 2], z: [d.z + Math.max(0.04, (d.height - t.height) * 0.55)] }] }, [], { edge: d.edge });
        // Where a line at this height ends: on the big roof, or, too high for it, at its own end on the way down to it.
        const end = (z: number): HousePoint => { const g = into(z); return g <= far ? [d.back - Math.max(g, d.back), z] : [-d.deep, Math.min(z, high(far) - 0.02)]; };
        const at = (a: number, z: number, out: number): V3 => f.at(a, z, out), cheek = end(top2 - 0.02)[0], steps = [...big.map(([q]) => d.back - q).filter((v) => v < 0 && v > cheek)].sort((a, b) => b - a);
        // Along the cheeks: down where the roof is, and the metal turned up against them, darker in the corner.
        const foot = [0, ...steps, cheek].map((v): HousePoint => [v, high(d.back - v)]);
        for (const [a, side] of [[0, -1], [W, 1]] as const) {
          s.face([at(a, top2, 0), at(a, top2, cheek), ...foot.slice().reverse().map(([v, z]) => at(a, z - 0.12, v))], [[0, top2], [-cheek, top2], ...foot.slice().reverse().map(([v, z]): HousePoint => [-v, z - 0.12])], m, [0.8, 0.8, ...foot.map(() => 0.62)], f.way(side, 0, 0));
          for (let i = 1; i < foot.length; i++) {
            const [v0, z0] = foot[i - 1]!, [v1, z1] = foot[i]!, l = Math.hypot(v1 - v0, z1 - z0) || 1;
            if (l < 0.05) continue;
            const n = f.way(0, (v0 - v1) / l, (z1 - z0) / l), up = (q: V3, k: number): V3 => [q[0] + n[0] * k, q[1] + n[1] * k, q[2] + n[2] * k], b = a + side * 0.17;
            s.face([up(at(a, z0, v0), 0.025), up(at(b, z0, v0), 0.025), up(at(b, z1, v1), 0.025), up(at(a, z1, v1), 0.025)], [[0.05, 0], [0.22, 0], [0.22, l], [0.05, l]], m, [0.45, 0.95, 0.95, 0.45], n);
          }
        }
        const o = 0.1, lip = 0.05, line: HousePoint[] = d.top === 'round' ? Array.from({ length: 11 }, (_, i) => { const a = Math.PI * (i / 10); return [W / 2 - Math.cos(a) * (W / 2 + o), Math.sin(a) * W * 0.32]; })
          : d.top === 'gable' ? [[-o, -0.04], [W / 2, W * 0.4], [W + o, -0.04]] : [[-o, 0.02], [-o, 0.1], [W + o, 0.1], [W + o, 0.02]];
        const mid = W / 2;
        line.slice(1).forEach((q, i) => {
          const a = line[i]!, l = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1, za = top2 + a[1] + lip, zq = top2 + q[1] + lip, [ea, ya] = end(za), [eq, yq] = end(zq);
          // Between the two ends its edge follows the big roof, also over a bend in it.
          const bends: [number, number, number][] = Math.abs(zq - za) < 1e-6 ? [] : big.slice(1, -1).filter(([, z]) => z > Math.min(za, zq) + 0.01 && z < Math.max(za, zq) - 0.01).map(([v, z]): [number, number, number] => { const k = (z - za) / (zq - za); return [k, z, d.back - v]; }).sort((u, v) => v[0] - u[0]);
          const n = f.way(-(q[1] - a[1]) / l, (q[0] - a[0]) / l, 0), back: [number, number, number, number][] = [[q[0], yq, eq, 1], ...bends.map(([k, z, v]): [number, number, number, number] => [a[0] + (q[0] - a[0]) * k, z, v, k]), [a[0], ya, ea, 0]];
          const seamAt = (k: number) => (a[0] < mid - 1e-6 ? l * (k - 1) : l * k), deep = back.map(([u, z, v]) => at(u, z - 0.015, v - 0.03));
          if (d.top === 'gable' || Math.abs(zq - za) < 1e-6) {
            // Its sheets run down from the ridge to the valley, as the big roof's do.
            const front = (k: number) => at(a[0] + (q[0] - a[0]) * k, za + (zq - za) * k, o);
            for (let j = 1; j < back.length; j++) {
              const [, y0, v0, k0] = back[j - 1]!, [, y1, v1, k1] = back[j]!, pts = [front(k1), front(k0), deep[j - 1]!, deep[j]!], uv: HousePoint[] = [[0, seamAt(k1)], [0, seamAt(k0)], [o - v0, seamAt(k0)], [o - v1, seamAt(k1)]];
              // Where it falls towards the back it is no longer one plane.
              if (y0 < za + (zq - za) * k0 - 0.01 || y1 < za + (zq - za) * k1 - 0.01) { s.face(pts.slice(0, 3), uv.slice(0, 3), rm, [1, 1, 0.75]); s.face([pts[0]!, pts[2]!, pts[3]!], [uv[0]!, uv[2]!, uv[3]!], rm, [1, 0.75, 0.75]); }
              else s.face(pts, uv, rm, [1, 1, 0.75, 0.75], n);
            }
          } else if (Math.abs(q[0] - a[0]) > 1e-6) {
            const pts = [at(a[0], za, o), at(q[0], zq, o), at(q[0], yq, eq - 0.03), at(a[0], ya, ea - 0.03)], uv: HousePoint[] = [[i * 0.6, 0], [(i + 1) * 0.6, 0], [(i + 1) * 0.6, o - eq], [i * 0.6, o - ea]];
            if (yq < zq - 0.01 || ya < za - 0.01) for (const c of [[0, 1, 2], [0, 2, 3]]) s.face(c.map((k) => pts[k]!), c.map((k) => uv[k]!), rm, c.map((k) => (k < 2 ? 1 : 0.75)));
            else s.face(pts, uv, rm, [1, 1, 0.75, 0.75], n);
          }
          else s.face([at(a[0], za, o), at(q[0], zq, o), at(q[0], yq, eq), at(a[0], ya, ea)], [[0, 0], [0.08, 0], [0.08, o - eq], [0, o - ea]], rm, 0.9, n);
          // The valley: a trough of the big roof's metal, laid where the two roofs meet.
          const outward = a[0] + q[0] < W ? -1 : 1;
          if (d.top === 'gable') for (let j = 1; j < back.length; j++) {
            const [u0, z0, v0] = back[j - 1]!, [u1, z1, v1] = back[j]!, dv = Math.hypot(v1 - v0, z1 - z0), len = Math.hypot(u1 - u0, dv), k = (d.back - (v0 + v1) / 2), g = (high(k + 0.01) - high(k - 0.01)) / 0.02, h = Math.hypot(1, g), nn = f.way(0, 1 / h, g / h);
            if (len < 0.05) continue;
            const lift = (c: V3): V3 => [c[0] + nn[0] * 0.03, c[1] + nn[1] * 0.03, c[2] + nn[2] * 0.03], b = outward * 0.2;
            s.face([lift(at(u0, z0, v0)), lift(at(u1, z1, v1)), lift(at(u1 + b, z1, v1)), lift(at(u0 + b, z0, v0))], [[0.05, 0], [0.05, len], [0.25, len], [0.25, 0]], m, [0.5, 0.5, 1, 1], nn);
          }
          // Boards along the front edge, with the metal folded over them.
          const wide = d.top === 'gable' ? 0.13 : 0.1, low = (c: HousePoint): number => top2 + c[1] - wide;
          if (Math.abs(q[0] - a[0]) > 1e-6) {
            s.face([at(a[0], low(a), o + 0.03), at(q[0], low(q), o + 0.03), at(q[0], zq - 0.045, o + 0.03), at(a[0], za - 0.045, o + 0.03)], [[0, 0], [l, 0], [l, wide], [0, wide]], board, 1, f.way(0, 0, 1));
            s.face([at(a[0], za - 0.045, o + 0.045), at(q[0], zq - 0.045, o + 0.045), at(q[0], zq + 0.004, o + 0.045), at(a[0], za + 0.004, o + 0.045)], [[0.05, 0], [0.06, 0], [0.06, 0.05], [0.05, 0.05]], rm, 0.9, f.way(0, 0, 1));
            s.face([at(a[0], za + 0.004, o + 0.045), at(q[0], zq + 0.004, o + 0.045), at(q[0], zq + 0.004, o - 0.02), at(a[0], za + 0.004, o - 0.02)], [[0.05, 0], [0.06, 0], [0.06, 0.05], [0.05, 0.05]], rm, 1, n);
            s.face([at(a[0], low(a), o + 0.03), at(a[0], low(a), 0), at(q[0], low(q), 0), at(q[0], low(q), o + 0.03)], [[0, 0], [0, o], [l, o], [l, 0]], m, 0.5, f.way((q[1] - a[1]) / l, -(q[0] - a[0]) / l, 0));
          }
        });
        // The gable over the window, back in the plane of its front.
        if (d.top !== 'flat') s.face([[0, 0] as HousePoint, ...line.slice(1, -1), [W, 0] as HousePoint].reverse().map(([a, b]) => f.at(a, top2 + b, 0)), [[0, 0] as HousePoint, ...line.slice(1, -1), [W, 0] as HousePoint].reverse(), m, 0.85, f.way(0, 0, 1));
        // Its ridge: a rolled cap that dies into the big roof.
        if (d.top === 'gable') { const z = top2 + line[1]![1] + lip, [v, y] = end(z); this.roll(at(mid, z, o + 0.04), at(mid, y, v), 0.045, rm); }
        s.face([at(-0.06, d.z - 0.01, 0.07), at(W + 0.06, d.z - 0.01, 0.07), at(W + 0.06, d.z + 0.03, 0), at(-0.06, d.z + 0.03, 0)], [[0.05, 0], [0.06, 0], [0.06, 0.1], [0.05, 0.1]], under, 0.9);
      }
    }
  }

  /** A rolled edge of sheet metal lying along a hip or a ridge, from `a` up to `b`. (Its place on the sheet is clear of the seam and the seam's shade.) */
  private roll(a: V3, b: V3, r: number, m: number) {
    const s = this.crown, d = unit(sub(b, a)), side = unit(cross(d, [0, 1, 0])), up = cross(side, d), L = Math.hypot(...sub(b, a));
    if (L < 0.08) return;
    const n = 4, put = (q: V3, k: number): V3 => { const t = (Math.PI * k) / n, c = Math.cos(t) * r * 1.5, h = (Math.sin(t) - 0.6) * r; return [q[0] + side[0] * c + up[0] * h, q[1] + side[1] * c + up[1] * h, q[2] + side[2] * c + up[2] * h]; };
    for (let k = 0; k < n; k++) s.face([put(a, k), put(b, k), put(b, k + 1), put(a, k + 1)], [[0.2, 0], [0.2, L], [0.22, L], [0.22, 0]], m, [1, 1, 1, 1].map((v) => v * (k === 0 || k === n - 1 ? 0.8 : 1)));
  }

  /** How high the roof is over a point of the outline's plane. */
  roofAt(body: HouseBody, p: HousePoint): number {
    const r: HouseRoof = body.roof, edges = houseEdges(body), on = new Set(r.edges ?? edges.map((_, i) => i));
    let d = Infinity;
    edges.forEach((e, i) => {
      if (!on.has(i)) return;
      const ux = (e.b[0] - e.a[0]) / e.length, uy = (e.b[1] - e.a[1]) / e.length, x = (p[0] - e.a[0]) * ux + (p[1] - e.a[1]) * uy;
      const y = -(p[0] - e.a[0]) * uy + (p[1] - e.a[1]) * ux;
      if (y >= -0.01) d = Math.min(d, Math.hypot(y, Math.max(0, -x, x - e.length)));
    });
    let z = body.top + (r.eaves ? EAVES_M : 0), at = 0;
    for (const s of r.slopes ?? []) { if (d <= at) break; const t = Math.min(1, (d - at) / Math.max(s.in, 1e-6)); z += s.up * t; at += s.in; }
    return z;
  }

  private thing(body: HouseBody, t: HouseThing) {
    if (this.bare && t.kind === 'walkway') return;
    const s = this.crown, z = this.roofAt(body, t.at), [w, d, h] = t.size, a = ((t.turn ?? 0) * Math.PI) / 180, m = this.m(t.material), cap = this.m(t.cap ?? t.material);
    const c = Math.cos(a), n = Math.sin(a), at = (x: number, y: number): HousePoint => [t.at[0] + x * c - y * n, t.at[1] + x * n + y * c];
    // It stands on a sloping roof: its walls start a little under it.
    const ring = (rx: number, ry: number, sides = 4): HousePoint[] => (sides === 4 ? [at(-rx, -ry), at(rx, -ry), at(rx, ry), at(-rx, ry)] : Array.from({ length: sides }, (_, i) => { const q = (i / sides) * Math.PI * 2; return at(Math.cos(q) * rx, Math.sin(q) * ry); }));
    const prism = (r: HousePoint[], z0: number, z1: number, mat: number, o: { under?: boolean; open?: boolean } = {}) => {
      r.forEach((p, i) => { const e = this.edgeWall(p, r[(i + 1) % r.length]!); this.rect(s, e, 0, e.length, z0, z1, 0, mat, [z0 < z + 0.01 ? 0.7 : 1, z0 < z + 0.01 ? 0.7 : 1, 1, 1]); });
      const lid = (y: number): V3[] => r.map((p) => { const q = this.plan(p); return [q[0], y - this.heights.zero, q[1]]; });
      if (!o.open) s.flat(lid(z1), [], (p) => [p[0], -p[2]], mat, true);
      if (o.under) s.flat(lid(z0), [], (p) => [p[0], -p[2]], mat, false, 0.5);
    };
    // Something round: its outline as [half its width, height] from the foot up, turned; smooth all round, so no flat sides show.
    const turned = (cx: number, cy: number, line: HousePoint[], mat: number, shade: number | number[] = 1, sides = 14) => {
      const mid = this.plan([cx, cy]), k = this.crown.pos.length / 3, ring = Array.from({ length: sides + 1 }, (_, i) => (i / sides) * Math.PI * 2);
      for (let j = 0; j < line.length - 1; j++) {
        const [r0, z0] = line[j]!, [r1, z1] = line[j + 1]!, l = Math.hypot(r1 - r0, z1 - z0) || 1, out = (z1 - z0) / l, up = -(r1 - r0) / l;
        for (const [r, y, q] of [[r0, z0, j], [r1, z1, j + 1]] as const) for (const t of ring) {
          s.pos.push(mid[0] + Math.cos(t) * r, y - this.heights.zero, mid[1] + Math.sin(t) * r); s.nor.push(Math.cos(t) * out, up, Math.sin(t) * out); s.uv.push(0.05 + 0.02 * Math.cos(t), y);
          s.mat.push(mat, Math.round(255 * (typeof shade === 'number' ? shade : shade[q]!)), (s.lid ? 1 : 0) + (s.before ? 2 : 0), s.wall);
        }
        const o = k + j * 2 * (sides + 1), p = sides + 1;
        for (let i = 0; i < sides; i++) { if (r0 > 1e-6) s.index.push(o + i, o + p + i, o + i + 1); if (r1 > 1e-6) s.index.push(o + i + 1, o + p + i, o + p + i + 1); }
      }
    };
    const low = z - 0.6, pot = this.m(t.pot ?? t.cap ?? t.material), flat = this.roofAt(body, at(w / 2, d / 2)) - this.roofAt(body, at(-w / 2, -d / 2)) < 0.05;
    // What comes up through the roof has metal turned up round its foot.
    const skirt = (rx: number, ry: number, mat: number) => { if (flat) prism(ring(rx + 0.035, ry + 0.035), z - 0.05, z + 0.16, mat); };
    const wall = (rx: number, ry: number, z0: number, z1: number, mat: number, s0: number, s1: number) => ring(rx, ry).forEach((p, i, r) => { const e = this.edgeWall(p, r[(i + 1) % 4]!); this.rect(s, e, 0, e.length, z0, z1, 0, mat, [s0, s0, s1, s1]); });
    if (t.kind === 'chimney') {
      // Bricks, two courses that step out under the top, a slab, and a pot for every flue; soot down from the top.
      const neck = z + h - 0.4;
      wall(w / 2, d / 2, low, neck, m, 0.8, 0.95);
      prism(ring(w / 2 + 0.035, d / 2 + 0.035), neck, neck + 0.14, m, { under: true });
      wall(w / 2, d / 2, neck + 0.14, z + h - 0.16, m, 0.85, 0.72);
      prism(ring(w / 2 + 0.05, d / 2 + 0.05), z + h - 0.16, z + h - 0.04, m, { under: true });
      prism(ring(w / 2 + 0.09, d / 2 + 0.09), z + h - 0.04, z + h + 0.05, cap, { under: true });
      skirt(w / 2, d / 2, cap);
      const long = Math.max(w, d), k = Math.max(1, Math.round(long / 0.55)), y = z + h + 0.05, R = Math.min(0.15, Math.min(w, d) * 0.24);
      for (let i = 0; i < k; i++) {
        const u = ((i + 0.5) / k - 0.5) * (long - 0.1), p = w >= d ? at(u, 0) : at(0, u), tall = 0.42 + 0.07 * (hash32(this.body, i, Math.round(t.at[0] * 10)) % 4);
        // Mortar round its foot, the pot, its rim, and the black hole down it.
        turned(p[0], p[1], [[R + 0.07, y], [R + 0.01, y + 0.06]], cap, 0.9);
        turned(p[0], p[1], [[R, y], [R * 0.84, y + tall - 0.09], [R * 1.12, y + tall - 0.07], [R * 1.12, y + tall], [R * 0.78, y + tall], [R * 0.74, y + tall - 0.12], [0, y + tall - 0.12]], pot, [1, 0.8, 0.8, 0.7, 0.6, 0.08, 0.05]);
      }
    } else if (t.kind === 'box' || t.kind === 'hatch') {
      wall(w / 2, d / 2, low, z + h, m, 0.85, 1);
      prism(ring(w / 2 + 0.08, d / 2 + 0.08), z + h, z + h + (t.kind === 'box' ? 0.12 : 0.05), cap, { under: true });
      if (Math.min(w, d) > 0.5) skirt(w / 2, d / 2, cap);
      if (!this.bare && body.floors.length < 11) this.boxKit(t, ring, z, m, cap, turned);
    } else if (t.kind === 'walkway') {
      // Two rails with bars across that you see the roof between, on feet of bent iron; under it the felt sees less of the sky.
      const y = z + h, turnedWall = (x0: number, x1: number, v: number) => this.edgeWall(at(x0, v), at(x1, v));
      const bar = (x0: number, x1: number, y0: number, y1: number, from: number, to: number, shade: number, ends = false) => this.box(s, turnedWall(x0, x1, y1), 0, x1 - x0, from, to, y0 - y1, 0, m, { back: true, shade, ends });
      for (const v of [-d / 2, d / 2 - 0.03]) bar(-w / 2, w / 2, v, v + 0.03, y - 0.06, y, 1, true);
      for (let k = 1, n = Math.round(w / 0.21); k < n; k++) { const x = -w / 2 + (w * k) / n, p = [at(x - 0.042, -d / 2 + 0.03), at(x + 0.042, -d / 2 + 0.03), at(x + 0.042, d / 2 - 0.03), at(x - 0.042, d / 2 - 0.03)].map((q): V3 => { const g = this.plan(q); return [g[0], y - 0.008 - this.heights.zero, g[1]]; }); s.face(p, [[0, 0], [0.04, 0], [0.04, d], [0, d]], m, 0.92, [0, 1, 0]); }
      for (let k = 0, n = Math.max(1, Math.round(w / 3)); k <= n; k++) {
        const x = -w / 2 + 0.12 + ((w - 0.24) * k) / n;
        for (const v of [-d / 2, d / 2 - 0.04]) bar(x - 0.03, x + 0.03, v, v + 0.04, z - 0.02, y - 0.06, 0.8);
        bar(x - 0.02, x + 0.02, -d / 2, d / 2, y - 0.1, y - 0.06, 0.7);
      }
      const felt = this.m(body.roof.material), lie = (x: number, v: number): V3 => { const q = this.plan(at(x, v)); return [q[0], z + 0.008 - this.heights.zero, q[1]]; }, from = [-d / 2 - 0.2, -d / 2 + 0.03, d / 2 - 0.03, d / 2 + 0.2];
      for (let k = 0; k < 3; k++) { const p = [lie(-w / 2, from[k]!), lie(w / 2, from[k]!), lie(w / 2, from[k + 1]!), lie(-w / 2, from[k + 1]!)], a_ = k ? 0.4 : 1, b_ = k < 2 ? 0.4 : 1; s.face(p, p.map((q): HousePoint => [q[0], -q[2]]), felt, [a_, a_, b_, b_], [0, 1, 0]); }
    } else if (t.kind === 'cowl') {
      // A vent: its pipe, a collar at the foot, and a hat of sheet metal on it with a gap for the air.
      const R = Math.min(w, d) / 2, y = z + h;
      turned(t.at[0], t.at[1], [[R * 0.8, low], [R * 0.8, y - h * 0.26], [R, y - h * 0.24], [R, y - h * 0.2], [0, y - h * 0.2]], m, [0.7, 1, 1, 0.8, 0.1], 18);
      turned(t.at[0], t.at[1], [[R * 1.25, z - 0.01], [R * 1.15, z + 0.03], [R * 0.82, z + 0.14]], cap, 0.9, 18);
      turned(t.at[0], t.at[1], [[0, y - h * 0.13], [R * 1.42, y - h * 0.15], [R * 1.45, y - h * 0.09], [R * 0.5, y + h * 0.04], [0, y + h * 0.06]], cap, [0.3, 0.45, 1, 1, 1], 18);
    } else if (t.kind === 'pipe') {
      const R = Math.min(w, d) / 2;
      turned(t.at[0], t.at[1], [[R * 2.1, z - 0.01], [R * 1.05, z + 0.12]], cap, 0.9);
      turned(t.at[0], t.at[1], [[R, low], [R, z + h - 0.05], [R * 1.25, z + h - 0.05], [R * 1.25, z + h], [R * 0.8, z + h], [R * 0.75, z + h - 0.15], [0, z + h - 0.15]], m, [0.8, 1, 1, 1, 0.7, 0.1, 0.05]);
    } else prism(ring(w / 2, d / 2, 4), low, z + h, m);
  }

  /**
   * What makes a box on a roof a thing with a use. A big one is the lift's house: sheets with a rib over every joint, a door with its frame and step,
   * a grille for the air on the sides without, a low roof of sheet metal with a gutter's edge and a vent on it. A small one is an air box: slats all
   * round. A hatch has a pane in its lid.
   */
  private boxKit(t: HouseThing, ring: (rx: number, ry: number) => HousePoint[], z: number, m: number, cap: number, turned: (cx: number, cy: number, line: HousePoint[], mat: number, shade?: number | number[], sides?: number) => void) {
    const s = this.crown, [w, d, h] = t.size, corners = ring(w / 2, d / 2), lying = (p: HousePoint, y: number): V3 => { const q = this.plan(p); return [q[0], y - this.heights.zero, q[1]]; };
    const walls = corners.map((p, i) => this.edgeWall(p, corners[(i + 1) % 4]!));
    // A hole with slats in it that shed the rain: each catches the light on top and leaves the dark under it.
    const grille = (e: Wall, x0: number, x1: number, z0: number, z1: number) => {
      const n = Math.max(3, Math.round((z1 - z0) / 0.11)), step = (z1 - z0) / n;
      this.rect(s, e, x0, x1, z0, z1, 0.006, cap, 0.12);
      for (let k = 0; k < n; k++) { const y = z0 + k * step; s.face([e.at(x0, y, 0.055), e.at(x1, y, 0.055), e.at(x1, y + step * 0.7, 0.008), e.at(x0, y + step * 0.7, 0.008)], [[x0, 0], [x1, 0], [x1, 0.08], [x0, 0.08]], cap, 0.9); }
      for (const [a, b, c, q] of [[x0 - 0.045, x0, z0 - 0.045, z1 + 0.045], [x1, x1 + 0.045, z0 - 0.045, z1 + 0.045], [x0, x1, z0 - 0.045, z0], [x0, x1, z1, z1 + 0.045]] as const) this.box(s, e, a, b, c, q, 0, 0.07, cap);
    };
    if (t.kind === 'hatch') {
      const y = z + h + 0.052, p = ring(w / 2 - 0.07, d / 2 - 0.07);
      s.face(p.map((q) => lying(q, y)), p.map(([a, b]): HousePoint => [a, b]), cap, 0.3, [0, 1, 0]);
      return;
    }
    if (Math.min(w, d) < 1.5 || h < 1.2) {
      // Its slats are one leaf each: small, and seen from far off.
      const z0 = z + 0.18, step = (h - 0.25) / 2;
      for (const e of walls) if (e.length > Math.max(0.4, Math.min(w, d) + 0.01) && h > 0.35) {
        const a = 0.09, b = e.length - 0.09;
        this.rect(s, e, a, b, z0, z + h - 0.07, 0.006, cap, 0.15);
        for (let k = 0; k < 2; k++) { const y = z0 + k * step; s.face([e.at(a, y, 0.05), e.at(b, y, 0.05), e.at(b, y + step * 0.7, 0.008), e.at(a, y + step * 0.7, 0.008)], [[a, 0], [b, 0], [b, 0.08], [a, 0.08]], cap, 0.95); }
      }
      return;
    }
    const door = (hash32(this.body, Math.round(t.at[0] * 10), 3) & 1) * 2 + (w >= d ? 0 : 1), top = z + h;
    walls.forEach((e, i) => {
      const L = e.length, sheets = Math.max(2, Math.round(L / 0.72)), mid = L / 2, half = i === door ? 0.5 : Math.min(0.55, L * 0.24), z1 = i === door ? Math.min(top - 0.12, z + 1.95) : top - 0.28, z0 = i === door ? z + 0.12 : top - 0.95;
      // The corner's own edge, then a rib over each joint, cut where the door or the grille is.
      for (let k = 0; k <= sheets; k++) {
        const x = Math.min(Math.max((L * k) / sheets, 0.035), L - 0.035), r = k === 0 || k === sheets ? 0.035 : 0.016, clear = Math.abs(x - mid) > half + 0.09;
        for (const [a, b] of clear ? [[z, top]] : [[z, z0 - 0.06], [z1 + 0.06, top]]) if (b! - a! > 0.06) this.box(s, e, x - r, x + r, a!, b!, 0, r < 0.03 ? 0.035 : 0.022, m, { shade: 0.95 });
      }
      this.rect(s, e, 0, L, top - 0.16, top, 0.004, m, [0.95, 0.95, 0.45, 0.45]);
      if (i !== door) { grille(e, mid - half, mid + half, z0, z1); return; }
      for (const [a, b, c, q] of [[mid - half - 0.07, mid - half, z0, z1 + 0.07], [mid + half, mid + half + 0.07, z0, z1 + 0.07], [mid - half, mid + half, z1, z1 + 0.07]] as const) this.box(s, e, a, b, c, q, 0, 0.06, cap);
      this.rect(s, e, mid - half, mid + half, z0, z1, 0.012, cap, [0.62, 0.62, 0.42, 0.42]);
      this.box(s, e, mid + half - 0.13, mid + half - 0.09, z0 + 0.82, z0 + 1, 0.012, 0.06, cap);
      for (let k = 0; k < 2; k++) this.box(s, e, mid - half + 0.16, mid + half - 0.16, z0 + 0.2 + k * 0.07, z0 + 0.22 + k * 0.07, 0.012, 0.03, cap, { ends: false, shade: 0.8 });
      this.box(s, e, mid - half - 0.1, mid + half + 0.1, z - 0.02, z0, 0, 0.42, cap);
    });
    // The roof: four slopes of sheet metal up to a short ridge, over the slab that is there.
    const y0 = top + 0.12, rise = 0.2, long = w >= d, k = (Math.max(w, d) - Math.min(w, d)) / 2, eave = ring(w / 2 + 0.11, d / 2 + 0.11), ridge = long ? ring(k, 0) : ring(0, k);
    eave.forEach((a, i) => {
      const b = eave[(i + 1) % 4]!, p = ridge[i]!, q = ridge[(i + 1) % 4]!, c = [lying(a, y0 + 0.05), lying(b, y0 + 0.05), lying(q, y0 + rise), lying(p, y0 + rise)], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u = unit(sub(c[1]!, c[0]!)), run = (v: V3): HousePoint => { const o = sub(v, c[0]!), x = dot(o, u); return [x, Math.hypot(...sub(o, [u[0] * x, u[1] * x, u[2] * x]))]; };
      const same = Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-4, f = same ? c.slice(0, 3) : c, n = unit(cross(sub(f[1]!, f[0]!), sub(f[2]!, f[0]!)));
      s.face(f, f.map(run), cap, 1, n[1] < 0 ? [-n[0], -n[1], -n[2]] : n);
      const e = this.edgeWall(a, b);
      this.rect(s, e, 0, L, y0 - 0.06, y0 + 0.05, 0, cap, 0.9);
      for (let g = 1, sheets = Math.round(L / 0.6); g < sheets; g++) {
        // The standing seams, up the slope to the ridge or the hip.
        const x = (L * g) / sheets, deep = Math.min(x, L - x, Math.min(w, d) / 2 + 0.11), up = (deep / (Math.min(w, d) / 2 + 0.11)) * (rise - 0.05), at = (o: number, v: number, y: number): V3 => e.at(x + o, y0 + 0.05 + y, -v);
        s.face([at(-0.012, 0, 0.03), at(0.012, 0, 0.03), at(0.012, deep, up + 0.03), at(-0.012, deep, up + 0.03)], [[0, 0], [0.02, 0], [0.02, deep], [0, deep]], cap, 1, [0, 1, 0]);
        for (const side of [-0.012, 0.012]) { const f2 = [at(side, 0, 0), at(side, 0, 0.03), at(side, deep, up + 0.03), at(side, deep, up)]; s.face(f2, [[0, 0], [0.03, 0], [0.03, deep], [0, deep]], cap, 0.7, e.way(Math.sign(side), 0, 0)); }
      }
    });
    const v = ring(w * 0.2, 0)[1]!;
    turned(v[0], v[1], [[0.13, y0 + rise - 0.12], [0.13, y0 + rise + 0.22]], cap, 0.8, 12);
    turned(v[0], v[1], [[0, y0 + rise + 0.27], [0.24, y0 + rise + 0.25], [0.24, y0 + rise + 0.3], [0, y0 + rise + 0.42]], cap, [0.3, 0.5, 1, 1], 12);
  }

  /**
   * Corner stones. They go round their corner whole: also onto a wall that has none of its own, and what is behind the
   * joints stands out nearly as far, so a corner seen against the street is one clean line and no saw.
   */
  private quoins(body: HouseBody) {
    const edges = houseEdges(body), rings = [body.outline, ...(body.holes ?? [])], starts = rings.map((_, i) => rings.slice(0, i).reduce((k, q) => k + q.length, 0));
    for (const q of body.quoins ?? []) {
      const on = new Set(q.edges), m = this.m(q.material), n = Math.max(1, Math.round((q.z[1] - q.z[0]) / q.height)), h = (q.z[1] - q.z[0]) / n, back = q.out * 0.72;
      edges.forEach((e, i) => {
        const size = rings[e.ring]!.length, base = starts[e.ring]!, w = this.edgeWall(e.a, e.b);
        this.on(i);
        const wide = (w: string) => this.spec.windows[w]!.surround?.width ?? 0.06, front = body.fronts.find((f) => f.edges.includes(i));
        const beside = [...(front ? houseHoles(front, this.spec.windows).filter((v) => v.z[1] > q.z[0] && v.z[0] < q.z[1]).map((v): HousePoint => [v.x[0] - wide(v.window), v.x[1] + wide(v.window)]) : []), ...(front?.bays ?? []).map((v) => v.x)];
        for (const end of [false, true]) {
          // They end before the first window's own frame.
          const free = Math.max(0.12, Math.min(...beside.map(([x0, x1]) => (end ? w.length - x1 : x0) - 0.05), q.long));
          const next = edges[base + (e.at + (end ? 1 : size - 1)) % size]!, j = edges.indexOf(next);
          const [a, b] = end ? [e, next] : [next, e], turn = Math.atan2((a.b[0] - a.a[0]) * (b.b[1] - b.a[1]) - (a.b[1] - a.a[1]) * (b.b[0] - b.a[0]), (a.b[0] - a.a[0]) * (b.b[0] - b.a[0]) + (a.b[1] - a.a[1]) * (b.b[1] - b.a[1]));
          // Only at a corner that stands out, and only where there is room for them.
          if (turn < 0.3 || !(on.has(i) || on.has(j)) || e.length < q.long + 0.1) continue;
          const over = Math.min(3, Math.tan(turn / 2)), put = (s: Solid, z0: number, z1: number, wide: number, out: number, shade: number) => {
            // From the corner's own edge, mitred with the wall next door, to where the stone ends.
            const c = out * over, far = end ? w.length - wide : wide, near = end ? w.length + c : -c, root = end ? w.length : 0, x = (v: number) => v + w.shift;
            const quad = (p: V3[], uv: HousePoint[], k: number, way: V3) => (end ? s.face(p.slice().reverse(), uv.slice().reverse(), m, k, way) : s.face(p, uv, m, k, way));
            quad([w.at(near, z0, out), w.at(far, z0, out), w.at(far, z1, out), w.at(near, z1, out)], [[x(near), z0], [x(far), z0], [x(far), z1], [x(near), z1]], shade, w.way(0, 0, 1));
            quad([w.at(root, z0, 0), w.at(far, z0, 0), w.at(far, z0, out), w.at(near, z0, out)], [[0, 0], [wide, 0], [wide, out], [0, out]], 0.6 * shade, [0, -1, 0]);
            quad([w.at(near, z1, out), w.at(far, z1, out), w.at(far, z1, 0), w.at(root, z1, 0)], [[0, 0], [wide, 0], [wide, out], [0, out]], shade, [0, 1, 0]);
            quad([w.at(far, z0, out), w.at(far, z0, 0), w.at(far, z1, 0), w.at(far, z1, out)], [[out, z0], [0, z0], [0, z1], [out, z1]], 0.8 * shade, w.way(end ? -1 : 1, 0, 0));
          };
          for (const [z0, z1] of this.split(q.z)) put(this.solid[this.piece((z0 + z1) / 2)], z0, z1, Math.min(free, q.short) - 0.012, back, 0.72);
          for (let k = 0; k < n; k++) { const z = q.z[0] + k * h; put(this.solid[this.piece(z + h / 2)], z + 0.008, z + h - 0.008, Math.min(free, (k % 2 === 0) !== end ? q.long : q.short), q.out, 0.94 + 0.06 * (hash32(this.body, i, k) % 2)); }
        }
      });
    }
  }

  /** A stretch of height in the pieces the house comes apart in. */
  private split([z0, z1]: HousePoint): HousePoint[] { const at = cuts(z0, z1, this.band); return at.slice(1).map((z, i) => [at[i]!, z]); }

  /** Rain pipes: round, on clips, a funnel at the top and a bend at the foot. */
  private pipes(body: HouseBody) {
    const edges = houseEdges(body), R = 0.055, off = 0.1;
    for (const p of body.pipes ?? []) {
      const e = edges[p.edge]!, w = this.edgeWall(e.a, e.b), m = this.m(p.material), x = Math.min(Math.max(p.x, 0.15), w.length - 0.15);
      this.on(p.edge);
      const tube = (z0: number, z1: number, r: number, shade = 1) => {
        const s = this.solid[this.piece((z0 + z1) / 2)], n = 7;
        s.before = this.before(w, x, this.piece((z0 + z1) / 2));
        for (let i = 0; i < n; i++) {
          const a0 = -0.5 + ((Math.PI + 1) * i) / n, a1 = -0.5 + ((Math.PI + 1) * (i + 1)) / n, mid = (a0 + a1) / 2, c = (a: number, z: number): V3 => w.at(x + Math.cos(a) * r, z, off + Math.sin(a) * r);
          s.face([c(a1, z0), c(a0, z0), c(a0, z1), c(a1, z1)], [[0, z0], [0.05, z0], [0.05, z1], [0, z1]], m, (0.7 + 0.3 * Math.max(0, Math.sin(mid))) * shade, w.way(Math.cos(mid), 0, Math.sin(mid)));
        }
        const ring = Array.from({ length: 8 }, (_, i) => { const a = (i / 8) * Math.PI * 2; return w.at(x + Math.cos(a) * r, z1, off + Math.sin(a) * r); });
        if (r > R) s.face(ring.reverse(), ring.map((_, i): HousePoint => [Math.cos(i), Math.sin(i)]), m, shade, [0, 1, 0]);
        s.before = false;
      };
      for (const [z0, z1] of this.split(p.z)) tube(z0, z1, R);
      // The dark line it draws on the wall it stands before.
      const own = body.fronts.find((v) => v.edges.includes(p.edge))?.walls;
      if (own && !this.bare) for (const [z0, z1] of this.split(p.z)) {
        const at = cuts(z0, z1, own.flatMap((v) => (v.to === undefined ? [] : [v.to]))), s = this.solid[this.piece((z0 + z1) / 2)];
        s.before = this.before(w, x, this.piece((z0 + z1) / 2));
        for (let i = 0; i < at.length - 1; i++) {
          const a = at[i]!, b = at[i + 1]!, m = this.m((own.find((v) => v.to === undefined || (a + b) / 2 < v.to) ?? own.at(-1)!).material);
          for (const [q, r, d0, d1, k0, k1] of [[x - 0.17, x, 0.001, CONTACT, 1, 0.4], [x, x + 0.17, CONTACT, 0.001, 0.4, 1]] as const)
            s.face([w.at(q, a, d0), w.at(r, a, d1), w.at(r, b, d1), w.at(q, b, d0)], [[q + w.shift, a], [r + w.shift, a], [r + w.shift, b], [q + w.shift, b]], m, [k0, k1, k1, k0], w.way(0, 0, 1));
        }
        s.before = false;
      }
      for (let z = p.z[0] + 0.7; z < p.z[1] - 0.6; z += 1.9) tube(z, z + 0.05, R + 0.014);
      tube(p.z[1] - 0.34, p.z[1], R + 0.055);
    }
  }

  /** What closes the open house round the home (low-roof.ts): null when none of its bodies has a sloping roof over the home's floor. */
  lowRoof(rooms: readonly HousePoint[][]): Solid | null {
    const { zero } = this.heights, all = this.spec.bodies.flatMap((b, i) => (hasLowRoof(b, zero) ? [{ i, low: lowBody(b, zero, (p) => Math.min(Infinity, ...rooms.map((r) => outsideBy(this.plan(p), r)))) }] : []));
    if (!all.length) return null;
    const s = this.crown = new Solid(), { at, x, y } = this.place;
    this.first = -1;
    for (const { i, low } of all) {
      this.body = i;
      this.roof(low);
      for (const t of low.things ?? []) this.thing(low, t);
    }
    /** The body a point of the plan is in, and where in its own plane. */
    const under = (p: HousePoint) => {
      const d = [p[0] - at[0], p[1] - at[1]] as const, q: HousePoint = [d[0] * x[0] + d[1] * x[1], d[0] * y[0] + d[1] * y[1]];
      for (const { low } of all) { const far = insideBy(q, low.outline, low.holes ?? []); if (far > 0) return { low, q, far }; }
      return null;
    };
    return cutRound(s, rooms, (p) => under(p)?.far ?? 0, (p) => { const u = under(p); return u && this.roofAt(u.low, u.q) - zero; }, this.m(all[0]!.low.roof.slopes!.at(-1)!.material));
  }

  build(): HouseMesh {
    const order = [this.spec.home.body, ...this.spec.bodies.map((_, i) => i).filter((i) => i !== this.spec.home.body)], block = houseBlock(this.spec), onTop: [V3, V3][] = [];
    for (const i of order) {
      const whole = this.spec.bodies[i]!, own = block.includes(whole);
      this.body = i;
      const b = own ? this.yours(whole) : whole, edges = houseEdges(b);
      this.first = own ? this.walls.length : -1;
      if (this.first >= 0) for (const e of edges) { const w = this.edgeWall(e.a, e.b); this.walls.push([w.n[0], w.n[1], w.n[0] * w.o[0] + w.n[1] * w.o[1]]); }
      for (const f of b.fronts) for (const e of f.edges) {
        this.on(e);
        const w = this.edgeWall(edges[e]!.a, edges[e]!.b);
        const taken: Hole[] = [
          ...(f.bays ?? []).map((y) => ({ x0: y.x[0], x1: y.x[1], z0: y.z[0], z1: y.z[1] })),
          ...(f.balconies ?? []).flatMap((y) => (y.deep ? y.z.map((z) => ({ x0: y.x[0], x1: y.x[1], z0: z, z1: z + (y.tall ?? 2.4) })) : [])),
        ];
        const over = (f.balconies ?? []).flatMap((y) => (y.out > 0.3 ? y.z.map((z): Over => ({ x0: y.x[0], x1: y.x[1], z: z - y.slab.thick, reach: 1.7, k: 0.5, side: 0.08 })) : []));
        // Under the cornice, and a little under every ledge, a wall sees less of the sky.
        for (const t of b.trims ?? []) {
          const out = Math.max(...t.profile.map(([o]) => o));
          if (out > 0.12 && (!t.edges || t.edges.includes(e))) over.push({ x0: 0, x1: w.length, z: t.z + Math.min(...t.profile.map(([, u]) => u)), reach: 0.3 + 3 * out, k: Math.min(0.55, 0.3 + 0.6 * out), side: 0 });
        }
        // The cornice leaks at a few of its joints, a ledge now and then; a pipe where it is clipped together; a balcony at its ends.
        const r = roll(this.body, e, 5), drips: Drip[] = [];
        for (const t of b.trims ?? []) {
          const out = Math.max(...t.profile.map(([o]) => o)), us = t.profile.map(([, u]) => u);
          if (out < 0.04 || (t.edges && !t.edges.includes(e))) continue;
          drips.push({ x: 0, z: t.z + Math.max(...us), width: 0, long: 0, k: 0, line: true });
          const big = out > 0.2, z = t.z + Math.min(...us);
          for (let x = 1 + 5 * r(); x < w.length; x += big ? 3 + 8 * r() : 11 + 14 * r()) for (let k = 0, n = big ? 1 + Math.floor(2.4 * r() * r()) : 1; k < n; k++) drips.push({ x: x + k * (0.16 + 0.3 * r()), z, width: 0.16 + 0.5 * r() * r(), long: (big ? 0.6 : 0.25) + (big ? 3 : 0.9) * r() ** 2, k: (big ? 0.35 : 0.25) + 0.6 * r() });
        }
        for (const p of b.pipes ?? []) if (p.edge === e && r() < 0.6) drips.push({ x: p.x + (r() < 0.5 ? -0.09 : 0.09), z: p.z[0] + (p.z[1] - p.z[0]) * (0.25 + 0.7 * r()), width: 0.26 + 0.26 * r(), long: 1.2 + 2.6 * r(), k: 0.45 + 0.4 * r() });
        for (const y of f.balconies ?? []) if (y.out > 0.3) for (const z of y.z) for (const x of [y.x[0] + 0.08, y.x[1] - 0.08]) if (r() < 0.4) drips.push({ x, z: z - y.slab.thick, width: 0.12 + 0.18 * r(), long: 0.5 + 1.4 * r(), k: 0.4 + 0.5 * r() });
        const ring = edges.filter((q) => q.ring === edges[e]!.ring), nook = (a: HouseEdge, c: HouseEdge) => (a.b[0] - a.a[0]) * (c.b[1] - c.a[1]) - (a.b[1] - a.a[1]) * (c.b[0] - c.a[0]) < -0.3 * a.length * c.length && a.length > 3 && c.length > 3;
        const me = edges[e]!, n = ring.length, nooks: [boolean, boolean] = [nook(ring[(me.at + n - 1) % n]!, me), nook(me, ring[(me.at + 1) % n]!)];
        // What stands before the wall where a shop's word could be: pipes, and what a bay or a balcony hides below it.
        const before: Hole[] = [
          ...(b.pipes ?? []).filter((p) => p.edge === e).map((p) => ({ x0: p.x - 0.12, x1: p.x + 0.12, z0: p.z[0], z1: p.z[1] })),
          ...(f.bays ?? []).map((y) => ({ x0: y.x[0], x1: y.x[1], z0: y.z[0] - (y.foot?.down ?? 0) - 0.6, z1: y.z[1] })),
          ...(f.balconies ?? []).filter((y) => y.out > 0.3).flatMap((y) => y.z.map((z) => ({ x0: y.x[0], x1: y.x[1], z0: z - 0.9, z1: z }))),
        ];
        const named = !!f.signs?.length;
        this.face(w, b.foot, b.top, f, taken, { edge: e, before, roofed: true, over, drips, nooks, stains: b.floors.length < 11, named });
        for (const y of f.bays ?? []) this.bay(w, y, e, named);
        for (const y of f.balconies ?? []) for (const z of y.z) this.balcony(w, y, z);
        // After the wall itself: the home's own front (front.ts) takes its plaster from what it meets first.
        for (const g of f.signs ?? []) this.sign(w, g);
        for (const a of f.access ?? []) this.panel(w, a);
      }
      for (const t of b.trims ?? []) this.trim(b, t);
      this.quoins(b);
      this.pipes(b);
      this.on(null);
      // In this order: what closes the house comes before what stands on it (house/material.ts, the cut).
      const top = this.crown = b.top - this.heights.zero < 0 ? this.solid.below : this.solid.roof;
      top.lid = true;
      this.roof(b);
      top.lid = false;
      this.dormers(b);
      this.on(null);
      for (const t of b.things ?? []) {
        const from = top.pos.length;
        this.thing(b, t);
        const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
        for (let i = from; i < top.pos.length; i++) { const k = i % 3 as 0 | 1 | 2, v = top.pos[i]!; min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v); }
        if (top.pos.length > from) onTop.push([min, max]);
      }
    }
    const panes = Object.values(this.panes);
    return {
      solid: this.solid, panes: this.panes, heights: this.heights, walls: this.walls, onTop, doors: this.doors,
      rings: order.map((i) => { const b = this.spec.bodies[i]!; return { outline: b.outline.map((p) => this.plan(p)), holes: (b.holes ?? []).map((h) => h.map((p) => this.plan(p))), top: b.top - this.heights.zero }; }),
      windows: panes.reduce((n, p) => n + p.count, 0),
      tallest: this.solid.roof.pos.reduce((m, v, i) => (i % 3 === 1 && v > m ? v : m), -Infinity),
      triangles: [...Object.values(this.solid), ...panes].reduce((n, p) => n + p.triangles, 0),
    };
  }
}

/**
 * `ways`: the home's doors on the plan, for its balconies.
 * `mine`: whether a wall there (plan x, z) has the home's rooms behind it. Its windows are the home's own unless the spec
 * says which are, and it is out of the way while you look out of them.
 */
export const buildHouse = (spec: HouseSpec, place: HousePlace, mine?: (x: number, z: number) => boolean, ways?: readonly HouseWay[]): HouseMesh => new Builder(spec, place, mine, ways).build();

/** The roof round the open home (low-roof.ts), and which of the house's rings (HouseMesh.rings) wear it. */
export function lowRoof(spec: HouseSpec, place: HousePlace, rooms: readonly HousePoint[][]): { solid: Solid; wears: boolean[] } | null {
  const b = new Builder(spec, place), solid = b.lowRoof(rooms), at = spec.home.body;
  return solid && { solid, wears: [at, ...spec.bodies.map((_, i) => i).filter((i) => i !== at)].map((i) => hasLowRoof(spec.bodies[i]!, b.heights.zero)) };
}

/** The materials' numbers, in the order the triangles count them. */
export const materialList = (spec: HouseSpec): HouseMaterial[] => Object.values(houseMaterials(spec));
/** Which of them only stand on a roof (a dormer's cheeks, a chimney, a box) and are in no wall: the moon reaches them as it does the roof. */
export function onRoofs(spec: HouseSpec): boolean[] {
  const up = new Set(spec.bodies.flatMap((b) => [...(b.roof.dormers ?? []).map((d) => d.material), ...(b.things ?? []).flatMap((t) => [t.material, t.cap ?? t.material, t.pot ?? t.material])]));
  const walls = JSON.stringify(spec.bodies.map((b) => [b.fronts, b.trims, b.quoins, b.pipes]));
  return Object.keys(houseMaterials(spec)).map((n) => up.has(n) && !walls.includes(JSON.stringify(n)));
}
export const windowList = (spec: HouseSpec): HouseWindow[] => Object.values(spec.windows);
