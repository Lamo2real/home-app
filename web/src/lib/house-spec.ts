/**
 * What a house looks like from outside, as data (docs/BUILDING.md "The HouseSpec"): its outline and floors, the walls'
 * materials in bands, the windows as grids, bay windows, balconies, mouldings, the roof with its chimneys and boxes,
 * and the houses that belong to it. The engine builds it (engine/house). A home without one gets a
 * believable house worked out from its OpenStreetMap outline (engine/house/auto.ts).
 *
 * How to read the numbers. Everything is in metres. Outlines are drawn as on a map: x to the right, y up the page, the
 * outline counter-clockwise and courtyards clockwise. Heights (z) count up from any zero you like, the same for the
 * whole house. Whatever is on a wall is placed as you see it standing outside in front of it: x from the wall's left
 * end, z up. Edge 0 runs from the outline's first point to its second; the courtyards' edges are counted on after the
 * outline's.
 *
 * `cleanHouse` checks a file before anything is built from it: it keeps only what is written here, within limits, and
 * says in plain words what is wrong with the rest.
 */
import { cleanSign } from './sign-text';
import { lettersWide, strokeLetters } from './stroke-letters';

export const HOUSE_VERSION = 1;

export type HousePoint = [number, number];
/** From, to. */
export type HouseSpan = [number, number];

/** What a surface is made of. All but `plain` have a picture (public/assets/facade); `colour` goes on top of it. */
export const HOUSE_KINDS = ['plain', 'plaster', 'render', 'brick', 'blocks', 'ashlar', 'rustic', 'granite', 'tiles', 'seam', 'felt'] as const;
export type HouseKind = (typeof HOUSE_KINDS)[number];
export type HouseMaterial = {
  kind: HouseKind;
  /** The surface's average colour, #rrggbb. */
  colour: string;
  /** The mortar's colour (brick). */
  joint?: string;
  /** How many metres one picture covers, across and up. */
  tile?: HousePoint;
  /** 0.05 (polished) .. 1 (chalk). */
  rough?: number;
  /** 0 .. 1, for bare metal. */
  metal?: number;
  /** 0 .. 1: how softly it is lit at night, as a sign under a small lamp. */
  glow?: number;
};

export const HOUSE_OPENINGS = ['window', 'shop', 'door', 'gate', 'garage', 'louvre'] as const;
export type HouseOpeningKind = (typeof HOUSE_OPENINGS)[number];
/** One type of opening: every window of this type looks alike. */
export type HouseWindow = {
  kind: HouseOpeningKind;
  width: number;
  height: number;
  /** The top: straight, a shallow arch (`rise` high) or half a circle. */
  head?: 'flat' | 'segment' | 'round';
  rise?: number;
  /** How deep the glass sits in the wall. */
  reveal?: number;
  /** How wide the frame is, and its colour. */
  frame?: number;
  colour?: string;
  /** The sashes inside the frame, when they have a colour or a width of their own. */
  sash?: { colour: string; width: number };
  /** Sashes side by side. */
  parts?: number;
  /** A bar across, this high over the sill. */
  transom?: number;
  /** Thin glazing bars: panes across and up in every sash. */
  bars?: HousePoint;
  /** The band round it, standing out of the wall. `top`: nothing more, a hood, a small gable or a keystone. */
  surround?: { material: string; width: number; out: number; top?: 'plain' | 'hood' | 'gable' | 'key' };
  sill?: { material: string; out: number; height: number };
  /** What the sides of the hole are made of (default: the wall's own). */
  inside?: string;
  /** Some of them, never all, have a box of flowers on the sill: what the box, the leaves and the flowers are made of. */
  flowers?: { box: string; leaves: string; bloom: string };
  /** A lamp on the wall over it: what its arm and shade are made of. */
  lamp?: string;
};

/** Windows of one type: one at every x (its middle) on every z (its sill). */
export type HouseGrid = { window: string; x: number[]; z: number[] };
/** A flat piece of wall: bands of material from the foot up (the last one goes to the top), panels over them, windows. */
export type HouseFace = {
  walls: { to?: number; material: string }[];
  panels?: { x: HouseSpan; z: HouseSpan; material: string }[];
  windows?: HouseGrid[];
};
export type HouseBay = {
  x: HouseSpan;
  z: HouseSpan;
  /** How far it stands out of the wall. */
  out: number;
  shape: 'box' | 'canted' | 'pointed' | 'round';
  /** canted: how wide the slanting sides are, seen from the front; pointed: where the tip is (0 left .. 1 right). */
  cant?: number;
  /** Its walls from left to right; the last one is used again when there are more walls. */
  faces: HouseFace[];
  /** The mouldings that carry it: how far down they reach. */
  foot?: { material: string; down: number };
  roof?: { material: string; rise: number };
};
export type HouseBalcony = {
  x: HouseSpan;
  /** The floors it is on. */
  z: number[];
  out: number;
  /** Sunk into the house this deep, `tall` high. */
  deep?: number;
  tall?: number;
  slab: { material: string; thick: number };
  /** `sides`: what its two ends are made of, else as the front. `grip`: a handrail on small posts over it. */
  rail: { kind: 'bars' | 'sheet' | 'wall'; material: string; height: number; sides?: string; grip?: string };
  /** The wall behind a sunk balcony: x from the balcony's left end, z from its floor. */
  back?: HouseFace;
};
/**
 * A sign of the file's own (docs/BUILDING.md "Shops"): its words in raised letters, on a board when one is named. `x`:
 * its middle; `z`: the letters' foot; `size`: a capital's height. `board`, `letters`: materials.
 */
export type HouseSign = { text: string; x: number; z: number; size: number; board?: string; letters: string };
export const HOUSE_ACCESS = ['code', 'tag', 'both'] as const;
/** A keypad or tag reader beside a door: `x`, `z` its middle. There is no field for a code, and there will be none. */
export type HouseAccess = { how: (typeof HOUSE_ACCESS)[number]; x: number; z: number; body: string; keys: string };
/** A front with `signs` has no word of the engine's own on its shops. */
export type HouseFront = HouseFace & { edges: number[]; bays?: HouseBay[]; balconies?: HouseBalcony[]; signs?: HouseSign[]; access?: HouseAccess[] };
/** A moulding along walls: its profile from the bottom up as [how far out, how high over z]. */
export type HouseTrim = {
  z: number;
  profile: HousePoint[];
  material: string;
  /** Default: all edges. */
  edges?: number[];
  /** It follows the bay windows it meets in and out, or only those with these numbers. Else it stops at them. */
  round?: boolean | number[];
  /** Blocks or teeth under it. */
  blocks?: { every: number; width: number; height: number; out: number; z: number; material: string };
};
export type HouseQuoins = { edges: number[]; material: string; z: HouseSpan; long: number; short: number; height: number; out: number };
export type HouseRoof = {
  /** What the flat part on top is made of. */
  material: string;
  /** From the walls' top inwards: each step goes `in` metres in and `up` metres up. None: a flat roof. */
  slopes?: { in: number; up: number; material: string }[];
  /** The edges the slopes rise from; on the others the wall goes straight up as a gable. Default: all. */
  edges?: number[];
  /** What the gables are made of. */
  gable?: string;
  /** How far the lowest slope reaches out over the wall. */
  eaves?: number;
  /** A low wall round the roof. */
  parapet?: { height: number; thick: number; material: string; cap: string };
  dormers?: { edge: number; x: number[]; z: number; window: string; width: number; height: number; back: number; deep: number; material: string; roof: string; top?: 'flat' | 'gable' | 'round' }[];
};
/** `walkway`: a narrow bridge of metal grating on feet, for the chimney sweep. */
export const HOUSE_THINGS = ['chimney', 'box', 'hatch', 'cowl', 'pipe', 'mast', 'walkway'] as const;
export type HouseThing = {
  kind: (typeof HOUSE_THINGS)[number];
  at: HousePoint;
  /** Along x, along y, and how high it stands over the roof. */
  size: [number, number, number];
  turn?: number;
  material: string;
  cap?: string;
  /** What a chimney's pots are made of (default: its cap's). */
  pot?: string;
};
/** A rain pipe down a wall: where along it, from and to which height. */
export type HousePipe = { edge: number; x: number; z: HouseSpan; material: string };
export type HouseBody = {
  name: string;
  outline: HousePoint[];
  holes?: HousePoint[][];
  /** How far down the walls go (under the ground where it slopes), and where they end. */
  foot: number;
  top: number;
  /** Every floor's height, the ground floor first. */
  floors: number[];
  fronts: HouseFront[];
  trims?: HouseTrim[];
  quoins?: HouseQuoins[];
  pipes?: HousePipe[];
  roof: HouseRoof;
  things?: HouseThing[];
};
export type HouseSpec = {
  version: 1;
  /**
   * Where the outlines' zero is and which way their y points. `plan`: metres on the floor plan (x right, y up it),
   * turned `turn` degrees clockwise. `map`: metres east and north of the home's pin, y pointing `turn` degrees
   * clockwise of north.
   */
  frame: { on: 'plan' | 'map'; at: HousePoint; turn: number };
  /** The pavement's height at the front door. */
  ground: number;
  materials: Record<string, HouseMaterial>;
  windows: Record<string, HouseWindow>;
  bodies: HouseBody[];
  /**
   * The home: its body, and its own windows as spans of an edge (else worked out). Its floor (0 = ground floor) is the
   * one saved in the app (Building.floor), never this file's: `floor` only stands in where there is no app. `seen`: the
   * way out from the house one should look from to see the home (x, y as the outlines), when that is not simply its side.
   */
  home: { body: number; floor?: number; windows?: { edge: number; x: HouseSpan }[]; seen?: HousePoint };
};

export const HOUSE_LIMITS = { points: 200, bodies: 8, materials: 32, windows: 32, openings: 3000, metres: 2000, list: 400, signs: 12, access: 12 } as const;

/** A door panel's size, metres: across, up, and out of the wall. Drawn larger than a real one, or nobody would make it out. */
export const ACCESS_SIZE = [0.2, 0.32, 0.04] as const;
/** The wall a door panel takes. */
export const accessBox = ({ x, z }: Pick<HouseAccess, 'x' | 'z'>): { x: HouseSpan; z: HouseSpan } => ({
  x: [x - ACCESS_SIZE[0] / 2, x + ACCESS_SIZE[0] / 2], z: [z - ACCESS_SIZE[1] / 2, z + ACCESS_SIZE[1] / 2],
});
/** The wall a sign takes: its words, and with a board a quarter of a capital more all round. */
export function signBox(g: Pick<HouseSign, 'text' | 'x' | 'z' | 'size' | 'board'>): { x: HouseSpan; z: HouseSpan } {
  const pad = g.board === undefined ? 0 : g.size * 0.25, half = (lettersWide(strokeLetters(g.text)) * g.size) / 2 + pad;
  return { x: [g.x - half, g.x + half], z: [g.z - pad, g.z + g.size + pad] };
}

// ---------- checking ----------

type Bag = Record<string, unknown>;
class Wrong extends Error {}
const wrong = (at: string, why: string): never => { throw new Wrong(`${at}: ${why}`); };
const bag = (v: unknown, at: string): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? v as Bag : wrong(at, 'should be a group of named values'));
const list = (v: unknown, at: string, max: number = HOUSE_LIMITS.list): unknown[] => {
  if (!Array.isArray(v)) return wrong(at, 'should be a list');
  if (v.length > max) return wrong(at, `is too long (at most ${max})`);
  return v;
};
const num = (v: unknown, at: string, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : wrong(at, `should be a number from ${min} to ${max}`);
const maybe = <T>(v: unknown, f: (v: unknown) => T): T | undefined => (v === undefined || v === null ? undefined : f(v));
const word = <T extends string>(v: unknown, at: string, of: readonly T[]): T => (of.includes(v as T) ? v as T : wrong(at, `should be one of ${of.join(', ')}`));
const M = HOUSE_LIMITS.metres;
const point = (v: unknown, at: string, min: number = -M, max: number = M): HousePoint => {
  const p = list(v, at, 2);
  if (p.length !== 2) wrong(at, 'should be two numbers');
  return [num(p[0], `${at}[0]`, min, max), num(p[1], `${at}[1]`, min, max)];
};
const span = (v: unknown, at: string, min: number = -M, max: number = M): HouseSpan => {
  const p = point(v, at, min, max);
  return p[1] - p[0] > 1e-3 ? p : wrong(at, 'should run from a smaller to a bigger number');
};
const colour = (v: unknown, at: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : wrong(at, 'should be a colour like #a1b2c3'));
/** Leaves out what is undefined, so a cleaned file is the same whether or not a value was given. */
const tidy = <T extends object>(o: T): T => { for (const k of Object.keys(o) as (keyof T)[]) if (o[k] === undefined) delete o[k]; return o; };
const isWord = (k: string) => /^[a-zA-Z][\w-]{0,40}$/.test(k);

/** Twice the signed area: above 0 for a counter-clockwise ring (x right, y up). */
export function houseArea2(ring: readonly HousePoint[]): number {
  let a = 0;
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]!; a += p[0] * q[1] - q[0] * p[1]; });
  return a;
}

/** Every edge of a body: the outline's first, then the courtyards'. The outside is on the right of a→b. */
export function houseEdges(b: Pick<HouseBody, 'outline' | 'holes'>): { a: HousePoint; b: HousePoint; length: number; ring: number; at: number }[] {
  return [b.outline, ...(b.holes ?? [])].flatMap((r, ring) => r.map((a, at) => {
    const q = r[(at + 1) % r.length]!;
    return { a, b: q, length: Math.hypot(q[0] - a[0], q[1] - a[1]), ring, at };
  }));
}

/** A face's openings as boxes on it. */
export function houseHoles(face: HouseFace, windows: Record<string, HouseWindow>): { window: string; x: HouseSpan; z: HouseSpan }[] {
  return (face.windows ?? []).flatMap((g) => {
    const w = windows[g.window]!;
    return g.z.flatMap((z) => g.x.map((x) => ({ window: g.window, x: [x - w.width / 2, x + w.width / 2] as HouseSpan, z: [z, z + w.height] as HouseSpan })));
  });
}

/** How many walls a bay has. */
export const bayWalls = (b: Pick<HouseBay, 'shape'>): number => ({ box: 3, canted: 3, pointed: 2, round: 6 })[b.shape];
/** A bay's outline on the plan, from its left end at the wall to its right end: [x along the wall, how far out]. */
export function bayLine(b: Pick<HouseBay, 'shape' | 'x' | 'out' | 'cant'>): HousePoint[] {
  const [x0, x1] = b.x, w = x1 - x0;
  if (b.shape === 'box') return [[x0, 0], [x0, b.out], [x1, b.out], [x1, 0]];
  if (b.shape === 'canted') { const c = Math.min(b.cant ?? b.out * 0.7, w * 0.45); return [[x0, 0], [x0 + c, b.out], [x1 - c, b.out], [x1, 0]]; }
  if (b.shape === 'pointed') return [[x0, 0], [x0 + w * (b.cant ?? 0.5), b.out], [x1, 0]];
  // Part of a circle through both ends, `out` deep.
  const r = (w * w / 4 + b.out * b.out) / (2 * b.out), half = Math.asin(Math.min(1, w / 2 / r)), a = b.out > w / 2 ? Math.PI - half : half;
  return Array.from({ length: 7 }, (_, i): HousePoint => { const t = -a + (2 * a * i) / 6; return [x0 + w / 2 + r * Math.sin(t), i === 0 || i === 6 ? 0 : b.out - r + r * Math.cos(t)]; });
}

function face(v: Bag, at: string, spec: Names): HouseFace {
  const walls = list(v.walls, `${at}.walls`, 40).map((w, i) => {
    const b = bag(w, `${at}.walls[${i}]`);
    return tidy({ to: maybe(b.to, (t) => num(t, `${at}.walls[${i}].to`, -M, M)), material: spec.material(b.material, `${at}.walls[${i}].material`) });
  });
  if (!walls.length) wrong(`${at}.walls`, 'needs at least one material');
  return tidy({
    walls,
    panels: maybe(v.panels, (l) => list(l, `${at}.panels`).map((p, i) => {
      const b = bag(p, `${at}.panels[${i}]`);
      return { x: span(b.x, `${at}.panels[${i}].x`), z: span(b.z, `${at}.panels[${i}].z`), material: spec.material(b.material, `${at}.panels[${i}].material`) };
    })),
    windows: maybe(v.windows, (l) => list(l, `${at}.windows`, 60).map((g, i) => {
      const b = bag(g, `${at}.windows[${i}]`);
      return {
        window: spec.window(b.window, `${at}.windows[${i}].window`),
        x: list(b.x, `${at}.windows[${i}].x`, 200).map((x, k) => num(x, `${at}.windows[${i}].x[${k}]`, -M, M)),
        z: list(b.z, `${at}.windows[${i}].z`, 100).map((z, k) => num(z, `${at}.windows[${i}].z[${k}]`, -M, M)),
      };
    })),
  });
}

type Names = { material: (v: unknown, at: string) => string; window: (v: unknown, at: string) => string };
type Box = { x: HouseSpan; z: HouseSpan; what: string };
const over = (a: Box, b: Box) => Math.min(a.x[1], b.x[1]) - Math.max(a.x[0], b.x[0]) > 1e-3 && Math.min(a.z[1], b.z[1]) - Math.max(a.z[0], b.z[0]) > 1e-3;

/** What is in the wall must be inside it and never over something else. */
function apart(boxes: Box[], width: number, z: HouseSpan, at: string) {
  for (const b of boxes) {
    if (b.x[0] < -1e-3 || b.x[1] > width + 1e-3) wrong(at, `${b.what} at x ${b.x[0].toFixed(2)} sticks out of a wall ${width.toFixed(2)} m wide`);
    if (b.z[0] < z[0] - 1e-3 || b.z[1] > z[1] + 1e-3) wrong(at, `${b.what} at z ${b.z[0].toFixed(2)} sticks out of a wall from ${z[0].toFixed(2)} to ${z[1].toFixed(2)}`);
  }
  const s = [...boxes].sort((a, b) => a.x[0] - b.x[0]);
  s.forEach((a, i) => { for (let k = i + 1; k < s.length && s[k]!.x[0] < a.x[1] - 1e-3; k++) if (over(a, s[k]!)) wrong(at, `${a.what} and ${s[k]!.what} are on top of each other at x ${s[k]!.x[0].toFixed(2)}, z ${s[k]!.z[0].toFixed(2)}`); });
}

function readBody(v: unknown, at: string, names: Names, windows: Record<string, HouseWindow>, count: { openings: number }): HouseBody {
  const b = bag(v, at);
  const ring = (r: unknown, where: string, ccw: boolean) => {
    const pts = list(r, where, HOUSE_LIMITS.points).map((p, i) => point(p, `${where}[${i}]`));
    if (pts.length < 3) wrong(where, 'needs at least 3 points');
    const a = houseArea2(pts);
    if (Math.abs(a) < 2) wrong(where, 'is too small');
    if (a > 0 !== ccw) wrong(where, ccw ? 'should go round counter-clockwise' : 'should go round clockwise');
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]!; if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.02) wrong(`${where}[${i}]`, 'is the same point twice'); });
    return pts;
  };
  const outline = ring(b.outline, `${at}.outline`, true);
  const holes = maybe(b.holes, (l) => list(l, `${at}.holes`, 20).map((h, i) => ring(h, `${at}.holes[${i}]`, false)));
  const foot = num(b.foot, `${at}.foot`, -M, M), top = num(b.top, `${at}.top`, -M, M);
  if (top - foot < 1) wrong(at, 'the walls should end above their foot');
  const floors = list(b.floors, `${at}.floors`, 200).map((f, i) => num(f, `${at}.floors[${i}]`, -M, M));
  if (!floors.length) wrong(`${at}.floors`, 'needs at least one floor');
  floors.forEach((f, i) => { if (i && f <= floors[i - 1]!) wrong(`${at}.floors[${i}]`, 'should be above the floor before it'); });
  const edges = houseEdges({ outline, holes }), used = new Set<number>();
  const edge = (e: unknown, where: string) => { const k = num(e, where, 0, edges.length - 1); return Number.isInteger(k) ? k : wrong(where, 'should be a whole number'); };
  const edgeList = (l: unknown, where: string) => list(l, where, edges.length).map((e, i) => edge(e, `${where}[${i}]`));
  const tally = (n: number, where: string) => { count.openings += n; if (count.openings > HOUSE_LIMITS.openings) wrong(where, `has too many windows (at most ${HOUSE_LIMITS.openings})`); };

  // Signs and door panels are counted as they are drawn: a front's on each of its walls.
  const fitted = { signs: 0, access: 0 };
  const fit = (what: 'signs' | 'access', n: number, where: string) => { fitted[what] += n; if (fitted[what] > HOUSE_LIMITS[what]) wrong(where, `has too many ${what === 'signs' ? 'signs' : 'door panels'} (at most ${HOUSE_LIMITS[what]} a house)`); };

  const fronts = list(b.fronts, `${at}.fronts`, edges.length).map((f, i): HouseFront => {
    const w = `${at}.fronts[${i}]`, g = bag(f, w), own = face(g, w, names);
    const on = edgeList(g.edges, `${w}.edges`);
    if (!on.length) wrong(`${w}.edges`, 'needs at least one edge');
    for (const e of on) { if (used.has(e)) wrong(`${w}.edges`, `edge ${e} already has a front`); used.add(e); }
    const boxes: Box[] = houseHoles(own, windows).map((h) => ({ ...h, what: `window ${h.window}` }));
    const bays = maybe(g.bays, (l) => list(l, `${w}.bays`, 60).map((y, k): HouseBay => {
      const q = `${w}.bays[${k}]`, o = bag(y, q);
      const bay = tidy<HouseBay>({
        x: span(o.x, `${q}.x`), z: span(o.z, `${q}.z`), out: num(o.out, `${q}.out`, 0.05, 6), shape: word(o.shape, `${q}.shape`, ['box', 'canted', 'pointed', 'round']),
        cant: maybe(o.cant, (c) => num(c, `${q}.cant`, 0.02, 5)),
        faces: list(o.faces, `${q}.faces`, 6).map((x, n) => face(bag(x, `${q}.faces[${n}]`), `${q}.faces[${n}]`, names)),
        foot: maybe(o.foot, (x) => { const c = bag(x, `${q}.foot`); return { material: names.material(c.material, `${q}.foot.material`), down: num(c.down, `${q}.foot.down`, 0, 6) }; }),
        roof: maybe(o.roof, (x) => { const c = bag(x, `${q}.roof`); return { material: names.material(c.material, `${q}.roof.material`), rise: num(c.rise, `${q}.roof.rise`, 0, 6) }; }),
      });
      if (!bay.faces.length) wrong(`${q}.faces`, 'needs at least one wall');
      if (bay.shape === 'pointed' && (bay.cant ?? 0.5) > 0.95) wrong(`${q}.cant`, 'should be from 0 to 1 for a pointed bay');
      if (bay.shape === 'round' && bay.out > (bay.x[1] - bay.x[0]) / 2 + 1e-6) wrong(`${q}.out`, 'a round bay stands out at most half its width');
      const line = bayLine(bay);
      line.slice(1).forEach((p, n) => {
        const len = Math.hypot(p[0] - line[n]![0], p[1] - line[n]![1]), fc = bay.faces[Math.min(n, bay.faces.length - 1)]!;
        const inIt = houseHoles(fc, windows);
        apart(inIt.map((h) => ({ ...h, what: `window ${h.window}` })), len, bay.z, `${q}.faces[${Math.min(n, bay.faces.length - 1)}]`);
        tally(inIt.length, q);
      });
      boxes.push({ x: bay.x, z: bay.z, what: 'a bay' });
      return bay;
    }));
    const balconies = maybe(g.balconies, (l) => list(l, `${w}.balconies`, 100).map((y, k): HouseBalcony => {
      const q = `${w}.balconies[${k}]`, o = bag(y, q), slab = bag(o.slab, `${q}.slab`), rail = bag(o.rail, `${q}.rail`);
      const bal = tidy<HouseBalcony>({
        x: span(o.x, `${q}.x`), z: list(o.z, `${q}.z`, 60).map((z, n) => num(z, `${q}.z[${n}]`, -M, M)), out: num(o.out, `${q}.out`, 0, 6),
        deep: maybe(o.deep, (d) => num(d, `${q}.deep`, 0, 6)), tall: maybe(o.tall, (d) => num(d, `${q}.tall`, 1, 6)),
        slab: { material: names.material(slab.material, `${q}.slab.material`), thick: num(slab.thick, `${q}.slab.thick`, 0.02, 1) },
        rail: tidy({
          kind: word(rail.kind, `${q}.rail.kind`, ['bars', 'sheet', 'wall']), material: names.material(rail.material, `${q}.rail.material`), height: num(rail.height, `${q}.rail.height`, 0.1, 3),
          sides: maybe(rail.sides, (m) => names.material(m, `${q}.rail.sides`)), grip: maybe(rail.grip, (m) => names.material(m, `${q}.rail.grip`)),
        }),
        back: maybe(o.back, (x) => face(bag(x, `${q}.back`), `${q}.back`, names)),
      });
      if (bal.deep) {
        const tall = bal.tall ?? 2.4;
        for (const z of bal.z) boxes.push({ x: bal.x, z: [z, z + tall], what: 'a balcony' });
        if (bal.back) { const inIt = houseHoles(bal.back, windows); apart(inIt.map((h) => ({ ...h, what: `window ${h.window}` })), bal.x[1] - bal.x[0], [0, tall], `${q}.back`); tally(inIt.length * bal.z.length, q); }
      }
      return bal;
    }));
    const narrow = Math.min(...on.map((e) => edges[e]!.length));
    apart(boxes, narrow, [foot, top], w);
    for (const y of balconies ?? []) if (y.x[0] < -1e-3 || y.x[1] > narrow + 1e-3) wrong(w, 'a balcony sticks out of its wall');
    tally(houseHoles(own, windows).length * on.length, w);
    const signs = maybe(g.signs, (l) => list(l, `${w}.signs`, HOUSE_LIMITS.signs).map((y, k): HouseSign => {
      const q = `${w}.signs[${k}]`, o = bag(y, q), text = cleanSign(o.text);
      if (!text) wrong(`${q}.text`, 'should be a few words');
      // A board with nothing on it, else (lib/stroke-letters.ts has Latin capitals and digits).
      if (strokeLetters(text).every((l) => !l.lines.length)) wrong(`${q}.text`, 'has no letter that can be drawn');
      return tidy<HouseSign>({
        text, x: num(o.x, `${q}.x`, -M, M), z: num(o.z, `${q}.z`, -M, M), size: num(o.size, `${q}.size`, 0.05, 1),
        board: maybe(o.board, (m) => names.material(m, `${q}.board`)), letters: names.material(o.letters, `${q}.letters`),
      });
    }));
    const access = maybe(g.access, (l) => list(l, `${w}.access`, HOUSE_LIMITS.access).map((y, k): HouseAccess => {
      const q = `${w}.access[${k}]`, o = bag(y, q);
      return { how: word(o.how, `${q}.how`, HOUSE_ACCESS), x: num(o.x, `${q}.x`, -M, M), z: num(o.z, `${q}.z`, -M, M), body: names.material(o.body, `${q}.body`), keys: names.material(o.keys, `${q}.keys`) };
    }));
    // On the wall, and never on each other: they would flicker through one another.
    apart([...(signs ?? []).map((s) => ({ ...signBox(s), what: 'a sign' })), ...(access ?? []).map((a) => ({ ...accessBox(a), what: 'a door panel' }))], narrow, [foot, top], w);
    fit('signs', (signs?.length ?? 0) * on.length, w);
    fit('access', (access?.length ?? 0) * on.length, w);
    return tidy({ edges: on, ...own, bays, balconies, signs, access });
  });
  edges.forEach((_, i) => { if (!used.has(i)) wrong(`${at}.fronts`, `edge ${i} has no front`); });

  const r = bag(b.roof, `${at}.roof`), ra = `${at}.roof`;
  const roof = tidy<HouseRoof>({
    material: names.material(r.material, `${ra}.material`),
    slopes: maybe(r.slopes, (l) => list(l, `${ra}.slopes`, 8).map((s, i) => {
      const c = bag(s, `${ra}.slopes[${i}]`);
      return { in: num(c.in, `${ra}.slopes[${i}].in`, 0, 60), up: num(c.up, `${ra}.slopes[${i}].up`, -5, 40), material: names.material(c.material, `${ra}.slopes[${i}].material`) };
    })),
    edges: maybe(r.edges, (l) => edgeList(l, `${ra}.edges`)),
    gable: maybe(r.gable, (g) => names.material(g, `${ra}.gable`)),
    eaves: maybe(r.eaves, (e) => num(e, `${ra}.eaves`, 0, 3)),
    parapet: maybe(r.parapet, (x) => {
      const c = bag(x, `${ra}.parapet`);
      return { height: num(c.height, `${ra}.parapet.height`, 0.02, 4), thick: num(c.thick, `${ra}.parapet.thick`, 0.05, 1.5), material: names.material(c.material, `${ra}.parapet.material`), cap: names.material(c.cap, `${ra}.parapet.cap`) };
    }),
    dormers: maybe(r.dormers, (l) => list(l, `${ra}.dormers`, 40).map((d, i) => {
      const c = bag(d, `${ra}.dormers[${i}]`), q = `${ra}.dormers[${i}]`;
      const out = tidy<NonNullable<HouseRoof['dormers']>[number]>({
        edge: edge(c.edge, `${q}.edge`), x: list(c.x, `${q}.x`, 60).map((x, k) => num(x, `${q}.x[${k}]`, 0, M)), z: num(c.z, `${q}.z`, -M, M), window: names.window(c.window, `${q}.window`),
        width: num(c.width, `${q}.width`, 0.4, 8), height: num(c.height, `${q}.height`, 0.4, 6), back: num(c.back, `${q}.back`, -1, 10), deep: num(c.deep, `${q}.deep`, 0.2, 12),
        material: names.material(c.material, `${q}.material`), roof: names.material(c.roof, `${q}.roof`), top: maybe(c.top, (t) => word(t, `${q}.top`, ['flat', 'gable', 'round'])),
      });
      if (windows[out.window]!.width > out.width || windows[out.window]!.height > out.height) wrong(q, 'the window is bigger than the dormer');
      tally(out.x.length, q);
      return out;
    })),
  });
  return tidy({
    name: isWord(String(b.name)) ? String(b.name) : wrong(`${at}.name`, 'should be a short word'),
    outline, holes, foot, top, floors, fronts,
    trims: maybe(b.trims, (l) => list(l, `${at}.trims`, 80).map((t, i) => {
      const c = bag(t, `${at}.trims[${i}]`), q = `${at}.trims[${i}]`;
      const profile = list(c.profile, `${q}.profile`, 16).map((p, k) => point(p, `${q}.profile[${k}]`, -5, 5));
      if (profile.length < 2) wrong(`${q}.profile`, 'needs at least 2 points');
      return tidy({
        z: num(c.z, `${q}.z`, -M, M), profile, material: names.material(c.material, `${q}.material`), edges: maybe(c.edges, (e) => edgeList(e, `${q}.edges`)),
        round: maybe(c.round, (x) => (typeof x === 'boolean' ? x : list(x, `${q}.round`, 60).map((k, n) => num(k, `${q}.round[${n}]`, 0, 60)))),
        blocks: maybe(c.blocks, (x) => {
          const k = bag(x, `${q}.blocks`);
          return { every: num(k.every, `${q}.blocks.every`, 0.05, 10), width: num(k.width, `${q}.blocks.width`, 0.02, 5), height: num(k.height, `${q}.blocks.height`, 0.02, 3), out: num(k.out, `${q}.blocks.out`, 0.01, 2), z: num(k.z, `${q}.blocks.z`, -5, 5), material: names.material(k.material, `${q}.blocks.material`) };
        }),
      });
    })),
    quoins: maybe(b.quoins, (l) => list(l, `${at}.quoins`, 20).map((t, i) => {
      const c = bag(t, `${at}.quoins[${i}]`), q = `${at}.quoins[${i}]`;
      return { edges: edgeList(c.edges, `${q}.edges`), material: names.material(c.material, `${q}.material`), z: span(c.z, `${q}.z`), long: num(c.long, `${q}.long`, 0.1, 3), short: num(c.short, `${q}.short`, 0.1, 3), height: num(c.height, `${q}.height`, 0.1, 2), out: num(c.out, `${q}.out`, 0.005, 0.5) };
    })),
    pipes: maybe(b.pipes, (l) => list(l, `${at}.pipes`, 80).map((t, i) => {
      const c = bag(t, `${at}.pipes[${i}]`), q = `${at}.pipes[${i}]`;
      return { edge: edge(c.edge, `${q}.edge`), x: num(c.x, `${q}.x`, 0, M), z: span(c.z, `${q}.z`), material: names.material(c.material, `${q}.material`) };
    })),
    roof,
    things: maybe(b.things, (l) => list(l, `${at}.things`, 200).map((t, i) => {
      const c = bag(t, `${at}.things[${i}]`), q = `${at}.things[${i}]`, s = list(c.size, `${q}.size`, 3);
      return tidy({
        kind: word(c.kind, `${q}.kind`, HOUSE_THINGS), at: point(c.at, `${q}.at`), size: [num(s[0], `${q}.size[0]`, 0.02, 60), num(s[1], `${q}.size[1]`, 0.02, 60), num(s[2], `${q}.size[2]`, 0.02, 20)] as [number, number, number],
        turn: maybe(c.turn, (x) => num(x, `${q}.turn`, -360, 360)), material: names.material(c.material, `${q}.material`), cap: maybe(c.cap, (x) => names.material(x, `${q}.cap`)), pot: maybe(c.pot, (x) => names.material(x, `${q}.pot`)),
      });
    })),
  });
}

/** The file as a HouseSpec, or what is wrong with it. Never throws, whatever it is given. */
export function cleanHouse(raw: unknown): { spec: HouseSpec; error: null } | { spec: null; error: string } {
  try {
    const v = bag(raw, 'house');
    if (v.version !== HOUSE_VERSION) wrong('version', `should be ${HOUSE_VERSION}`);
    const f = bag(v.frame, 'frame');
    const frame = { on: word(f.on, 'frame.on', ['plan', 'map']), at: point(f.at, 'frame.at'), turn: num(f.turn, 'frame.turn', -360, 360) };
    const named = <T>(x: unknown, at: string, max: number, read: (v: Bag, at: string) => T): Record<string, T> => {
      const all = Object.entries(bag(x, at));
      if (!all.length || all.length > max) wrong(at, `should hold 1 to ${max}`);
      return Object.fromEntries(all.map(([k, o]) => (isWord(k) ? [k, read(bag(o, `${at}.${k}`), `${at}.${k}`)] : wrong(at, `"${k.slice(0, 20)}" is not a short word`))));
    };
    const materials = named(v.materials, 'materials', HOUSE_LIMITS.materials, (m, at) => tidy<HouseMaterial>({
      kind: word(m.kind, `${at}.kind`, HOUSE_KINDS), colour: colour(m.colour, `${at}.colour`), joint: maybe(m.joint, (c) => colour(c, `${at}.joint`)),
      tile: maybe(m.tile, (t) => point(t, `${at}.tile`, 0.1, 50)), rough: maybe(m.rough, (r) => num(r, `${at}.rough`, 0.05, 1)), metal: maybe(m.metal, (r) => num(r, `${at}.metal`, 0, 1)),
      glow: maybe(m.glow, (r) => num(r, `${at}.glow`, 0, 1)),
    }));
    const known = <T>(all: Record<string, T>, what: string) => (x: unknown, at: string): string => (typeof x === 'string' && Object.hasOwn(all, x) ? x : wrong(at, `there is no ${what} called ${String(x).slice(0, 40)}`));
    const material = known(materials, 'material');
    const windows = named(v.windows, 'windows', HOUSE_LIMITS.windows, (w, at) => {
      const out = tidy<HouseWindow>({
        kind: word(w.kind, `${at}.kind`, HOUSE_OPENINGS), width: num(w.width, `${at}.width`, 0.1, 20), height: num(w.height, `${at}.height`, 0.1, 20),
        head: maybe(w.head, (h) => word(h, `${at}.head`, ['flat', 'segment', 'round'])), rise: maybe(w.rise, (r) => num(r, `${at}.rise`, 0.02, 5)),
        reveal: maybe(w.reveal, (r) => num(r, `${at}.reveal`, 0.01, 2)), frame: maybe(w.frame, (r) => num(r, `${at}.frame`, 0.01, 0.4)), colour: maybe(w.colour, (c) => colour(c, `${at}.colour`)),
        sash: maybe(w.sash, (s) => { const c = bag(s, `${at}.sash`); return { colour: colour(c.colour, `${at}.sash.colour`), width: num(c.width, `${at}.sash.width`, 0.01, 0.3) }; }),
        parts: maybe(w.parts, (p) => Math.round(num(p, `${at}.parts`, 1, 12))), transom: maybe(w.transom, (t) => num(t, `${at}.transom`, 0.05, 20)),
        bars: maybe(w.bars, (b) => { const p = point(b, `${at}.bars`, 1, 20); return [Math.round(p[0]), Math.round(p[1])] as HousePoint; }),
        surround: maybe(w.surround, (s) => {
          const c = bag(s, `${at}.surround`);
          return tidy({ material: material(c.material, `${at}.surround.material`), width: num(c.width, `${at}.surround.width`, 0.02, 1.5), out: num(c.out, `${at}.surround.out`, 0.003, 0.6), top: maybe(c.top, (t) => word(t, `${at}.surround.top`, ['plain', 'hood', 'gable', 'key'])) });
        }),
        sill: maybe(w.sill, (s) => { const c = bag(s, `${at}.sill`); return { material: material(c.material, `${at}.sill.material`), out: num(c.out, `${at}.sill.out`, 0, 0.6), height: num(c.height, `${at}.sill.height`, 0.01, 0.5) }; }),
        inside: maybe(w.inside, (m) => material(m, `${at}.inside`)),
        flowers: maybe(w.flowers, (f) => { const c = bag(f, `${at}.flowers`); return { box: material(c.box, `${at}.flowers.box`), leaves: material(c.leaves, `${at}.flowers.leaves`), bloom: material(c.bloom, `${at}.flowers.bloom`) }; }),
        lamp: maybe(w.lamp, (m) => material(m, `${at}.lamp`)),
      });
      const rise = out.head === 'round' ? out.width / 2 : out.head === 'segment' ? out.rise ?? out.width / 8 : 0;
      if (rise > out.height - 0.05 || (out.head === 'segment' && rise > out.width / 2)) wrong(at, 'the arch is higher than the window');
      return out;
    });
    const names: Names = { material, window: known(windows, 'window') }, count = { openings: 0 };
    const bodies = list(v.bodies, 'bodies', HOUSE_LIMITS.bodies).map((b, i) => readBody(b, `bodies[${i}]`, names, windows, count));
    if (!bodies.length) wrong('bodies', 'needs at least one house');
    const h = bag(v.home, 'home'), body = num(h.body, 'home.body', 0, bodies.length - 1), floor = maybe(h.floor, (f) => num(f, 'home.floor', 0, (bodies[body] ?? bodies[0])!.floors.length - 1));
    if (!Number.isInteger(body) || !Number.isInteger(floor ?? 0)) wrong('home', 'body and floor should be whole numbers');
    const edges = houseEdges(bodies[body]!).length;
    const home = tidy({ body, floor, seen: maybe(h.seen, (p) => point(p, 'home.seen', -M, M)), windows: maybe(h.windows, (l) => list(l, 'home.windows', 100).map((w, i) => {
      const c = bag(w, `home.windows[${i}]`), edge = num(c.edge, `home.windows[${i}].edge`, 0, edges - 1);
      return { edge: Number.isInteger(edge) ? edge : wrong(`home.windows[${i}].edge`, 'should be a whole number'), x: span(c.x, `home.windows[${i}].x`) };
    })) });
    return { spec: { version: HOUSE_VERSION, frame, ground: num(v.ground, 'ground', -M, M), materials, windows, bodies, home }, error: null };
  } catch (e) {
    return { spec: null, error: e instanceof Wrong ? e.message : 'house: could not be read' };
  }
}

// ---------- where it stands ----------

/** From the spec's outlines to the plan: `at` is where its zero lies, `x` and `y` where its axes point (plan x, z). */
export type HousePlace = { at: HousePoint; x: HousePoint; y: HousePoint };

/** Where the house stands on the plan. `origin`: the plan point of the home's pin; `northDeg` as Site.northDeg. */
export function housePlace(spec: Pick<HouseSpec, 'frame'>, northDeg = 0, origin: HousePoint = [0, 0]): HousePlace {
  const { on, at, turn } = spec.frame;
  // A bearing on the plan, clockwise from its up (-z): on a map frame north itself is `northDeg` from up.
  const north = on === 'map' ? northDeg : 0;
  const way = (deg: number): HousePoint => { const a = (deg * Math.PI) / 180; return [Math.sin(a), -Math.cos(a)]; };
  const e = way(north + 90), n = way(north), o: HousePoint = on === 'map' ? origin : [0, 0];
  return { at: [o[0] + e[0] * at[0] + n[0] * at[1], o[1] + e[1] * at[0] + n[1] * at[1]], x: way(north + turn + 90), y: way(north + turn) };
}

/** A point of the spec's outlines on the plan (x, z). */
export const housePoint = (p: HousePlace, [x, y]: readonly [number, number]): HousePoint => [p.at[0] + p.x[0] * x + p.y[0] * y, p.at[1] + p.x[1] * x + p.y[1] * y];

/** How thick a roof that reaches out over the walls is at its edge, metres. */
export const EAVES_M = 0.1;

/** The roof's highest point over a body's walls. */
export const roofRise = (r: HouseRoof): number => {
  let z = r.eaves ? EAVES_M : 0, most = z;
  for (const s of r.slopes ?? []) { z += s.up; most = Math.max(most, z); }
  return Math.max(most, r.parapet?.height ?? 0);
};

/** The house's heights in the engine (y 0 is the home's floor): the pavement, the home's floor and ceiling, the walls' top, the roof's top. */
export function houseHeights(spec: HouseSpec): { zero: number; ground: number; home: HouseSpan; eaves: number; top: number } {
  const b = spec.bodies[spec.home.body]!, floor = spec.home.floor ?? 0, zero = b.floors[floor]!;
  const next = b.floors[floor + 1] ?? Math.max(b.top, zero + 2.4);
  return { zero, ground: spec.ground - zero, home: [0, next - zero], eaves: b.top - zero, top: b.top + roofRise(b.roof) - zero };
}

/** The middle of an outline and its size, m2. */
function middle(rings: readonly (readonly HousePoint[])[]): { at: HousePoint; area: number } {
  let area = 0, x = 0, y = 0;
  const o = rings[0]![0]!;
  for (const r of rings) {
    const way = Math.sign(houseArea2(r)) || 1;
    r.forEach((p, i) => { const q = r[(i + 1) % r.length]!, w = way * ((p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1])); area += w; x += w * (p[0] + q[0] - 2 * o[0]); y += w * (p[1] + q[1] - 2 * o[1]); });
  }
  return { at: area ? [o[0] + x / (3 * area), o[1] + y / (3 * area)] : [o[0], o[1]], area: area / 2 };
}

/** The home's house and what is built onto it wall to wall: on a map they are often one building. */
export function houseBlock(spec: HouseSpec): HouseBody[] {
  const near = (p: HousePoint, b: HouseBody) => houseEdges(b).some((e) => {
    const ux = (e.b[0] - e.a[0]) / e.length, uy = (e.b[1] - e.a[1]) / e.length, t = Math.max(0, Math.min(e.length, (p[0] - e.a[0]) * ux + (p[1] - e.a[1]) * uy));
    return Math.hypot(p[0] - e.a[0] - ux * t, p[1] - e.a[1] - uy * t) < 0.3;
  });
  const block = [spec.bodies[spec.home.body]!];
  for (let i = 0; i < block.length; i++) for (const b of spec.bodies) if (!block.includes(b) && new Set([...b.outline.filter((p) => near(p, block[i]!)), ...block[i]!.outline.filter((p) => near(p, b))].map((p) => p.map(Math.round).join())).size > 1) block.push(b);
  return block;
}

/** Another building was chosen when the two differ this much in size, or lie this many metres apart (a house taken out of its block: less, or it could be the one next door). */
const LIKE = 0.3, APART_M = 40, ALONE_M = 20, SAME_M = 0.1;

/** The box round some rings: its middle and its size. */
function boxOf(rings: readonly (readonly (readonly [number, number])[])[]): { at: HousePoint; size: HousePoint } {
  const xs = rings.flatMap((r) => r.map((p) => p[0])), ys = rings.flatMap((r) => r.map((p) => p[1])), a = Math.min(...xs), b = Math.max(...xs), c = Math.min(...ys), d = Math.max(...ys);
  return { at: [(a + b) / 2, (c + d) / 2], size: [b - a, d - c] };
}

/**
 * Where the house stands on the plan, or null when it was made for another building than the one the owner picked. A
 * house drawn on a map is moved onto that building's outline: the home's pin can be a few metres off, the walls not.
 */
export function seatHouse(spec: HouseSpec, building: { footprint: readonly (readonly [number, number])[]; origin?: readonly [number, number] }, northDeg = 0): HousePlace | null {
  const place = housePlace(spec, northDeg, [building.origin?.[0] ?? 0, building.origin?.[1] ?? 0]), theirs = middle([building.footprint.map((p): HousePoint => [p[0], p[1]])]);
  for (const bodies of [houseBlock(spec), [spec.bodies[spec.home.body]!]]) {
    const mine = middle(bodies.map((b) => b.outline.map((p) => housePoint(place, p)))), by: HousePoint = [theirs.at[0] - mine.at[0], theirs.at[1] - mine.at[1]];
    // The same box: it is that house, whatever yards it has that the outline leaves out.
    const a = boxOf(bodies.map((b) => b.outline.map((p) => housePoint(place, p)))), b = boxOf([building.footprint]);
    if (Math.abs(a.size[0] - b.size[0]) < SAME_M && Math.abs(a.size[1] - b.size[1]) < SAME_M) { by[0] = b.at[0] - a.at[0]; by[1] = b.at[1] - a.at[1]; }
    const off = Math.hypot(by[0], by[1]);
    if (Math.abs(mine.area - theirs.area) > LIKE * Math.max(mine.area, theirs.area) || off > (bodies.length < spec.bodies.length ? ALONE_M : APART_M)) continue;
    return spec.frame.on === 'plan' || off < 0.05 ? place : { ...place, at: [place.at[0] + by[0], place.at[1] + by[1]] };
  }
  return null;
}
