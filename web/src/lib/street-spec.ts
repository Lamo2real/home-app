/**
 * The street around the home as data (docs/STREET.md "The format"): ground heights, streets and pavements, houses,
 * trees, lamps, parked cars, small things, blocks for the skyline and a photo of the ground. The engine
 * (engine/street) only draws what this file has checked: `readStreet` never lets a broken number, an outline without
 * an area or a list without an end through. Shop fronts and their signs: docs/STREET.md "Shop fronts and signs".
 *
 * Units: metres. `P2` is [east, north] of the home's pin. Heights are above the ground at the building's foot, so the
 * street needs no height above the sea. Angles are compass degrees: 0 north, 90 east.
 */

import { cleanSign, SIGN_FONTS, SIGN_ICONS, type SignFont, type SignIcon, type SignWords } from './sign-text';

export type { SignFont, SignIcon, SignWords };

export const STREET_VERSION = 1;

export type P2 = [number, number];

/** Ground heights on a square grid, in centimetres. Row 0 is the southern edge, column 0 the western one. */
export type HeightGrid = { x: number; y: number; cell: number; cols: number; rows: number; cm: number[] };

export type Paving = 'asphalt' | 'slabs' | 'setts' | 'gravel';
/** A street, lane or path along its middle line. `pavement`: how wide the pavement is on its left and right side. */
export type StreetLine = { line: P2[]; width: number; pavement: [number, number]; paving: Paving; /** Painted lines down its middle. */ lanes: boolean };
export type AreaKind = 'grass' | 'gravel' | 'setts' | 'slabs' | 'asphalt' | 'rock' | 'bed' | 'water' | 'parking';
export type StreetArea = { ring: P2[]; kind: AreaKind };
/** A zebra crossing: its middle, how long it is across the street, how wide, and the compass way you walk over it. */
export type Crossing = { at: P2; length: number; width: number; angle: number };

export type RoofKind = 'flat' | 'pitched' | 'hipped' | 'mansard';
export type RoofLook = 'seam' | 'clay' | 'felt';
export type WallLook = 'plaster' | 'brick' | 'stone';
/** How the panes are divided: a cross, two tall panes, one pane, a broad modern window. */
export type WindowStyle = 'cross' | 'two' | 'one' | 'broad';
export type StreetHouse = {
  outline: P2[]; holes: P2[][];
  /** The ground at its foot, when the ground heights would get it wrong. */
  base: number | null;
  /** Where the wall ends and the roof begins, and the roof's highest line, above its own foot. */
  eaves: number;
  roof: { kind: RoofKind; top: number; look: RoofLook; color: string; ridge: [P2, P2] | null };
  wall: { look: WallLook; color: string };
  windows: { style: WindowStyle; floors: number; /** Height of the ground floor. */ ground: number; /** Metres from window to window. */ bay: number; width: number; height: number; frame: string };
  /** Shop fronts on the ground floor. */
  shops: boolean;
  /** What really is on the ground floor. A wall with fronts shows these and nothing else down there. */
  fronts?: StreetFront[];
};

export type FrontKind = 'shop' | 'gym' | 'window' | 'door' | 'garage' | 'gate';
export type FrontTrade = 'clothes' | 'books' | 'flowers' | 'bread' | 'office' | 'grocery' | 'cafe' | 'salon' | 'gym' | 'empty';
export type SignHow = 'board' | 'letters' | 'box' | 'blade' | 'glass' | 'plate';
export type SignGlow = 'none' | 'face' | 'halo' | 'lamps';
/** `text` may be '' only with an icon. */
export type FrontSign = SignWords & {
  how: SignHow; color: string; back: string | null;
  /** Metres from the front's middle, to the right seen from outside. */
  x: number;
  /** The letters' foot, metres over the pavement. */
  z: number;
  /** Height of a capital, metres. */
  size: number;
  /** The board's width; null: it fits the text. */
  wide: number | null;
  glow: SignGlow;
};
/** A keypad or tag reader beside an entrance. There is no field for a code, and there will be none. */
export type FrontAccess = { how: 'code' | 'tag' | 'both'; side: 'left' | 'right'; z: number; color: string };
export type StreetFront = {
  /** Its middle, on the house's wall. */
  at: P2;
  kind: FrontKind; trade: FrontTrade;
  /** The opening reaches from `sill` to `sill + height` over the pavement. */
  width: number; height: number; sill: number;
  /** Side by side; a garage: sections one above another. */
  panes: number;
  /** A bar this far under the top. */
  transom: number | null;
  /** The colour round the opening; `clad` null: the wall's own. */
  frame: string; clad: string | null;
  /** Of doors, garages and gates. */
  leaf: 'glass' | 'wood' | 'steel' | 'slats';
  leafColor: string;
  /** The entrance within a shop: 0 left .. 1 right. */
  door: number | null;
  /** Frosted or coloured foil, metres over the sill. */
  film: { from: number; to: number; color: string; cover: number } | null;
  awning: { color: string; stripe: string | null; out: number; drop: number } | null;
  /** Light inside at night, 0..1, and its colour in kelvin. */
  lit: number; warm: number;
  access: FrontAccess | null;
  signs: FrontSign[];
};
/** A block for the skyline: walls from `base` to `top`, no windows of its own up close. */
export type FarBlock = { ring: P2[]; base: number; top: number };

export type TreeKind = 'lime' | 'cherry' | 'bush' | 'pine';
export type StreetTree = { at: P2; height: number; crown: number; kind: TreeKind };
/** `wire`: hung over the street. `post`: on a tall post. `park`: a low one. `angle`: the way the wire or the arm runs. */
export type LampKind = 'wire' | 'post' | 'park';
export type StreetLamp = { at: P2; height: number; kind: LampKind; angle: number };
export type CarKind = 'estate' | 'hatch' | 'suv' | 'van';
export type StreetCar = { at: P2; angle: number; kind: CarKind; color: string };
export type ThingKind = 'bin' | 'bench' | 'bike' | 'stand' | 'sign' | 'box' | 'bollard' | 'signal' | 'hedge' | 'table' | 'shelter' | 'dome' | 'cafe' | 'walker' | 'person' | 'caller'
  | 'litter' | 'container' | 'wheelie' | 'reader' | 'planter' | 'flowers' | 'sandpit' | 'swing' | 'pergola';
/** `hedge`: 2.2 m of it, `table`: with its two benches, `shelter`: an open roof on posts, 3 m square, `dome`: a roof light over a cellar. */
/** `row`: so many side by side, toward the thing's own right. `colors`: theirs, in that order. */
export type StreetThing = { at: P2; angle: number; kind: ThingKind; row?: number; colors?: string[] };
/** A photo from straight above. `turn`: degrees clockwise it has to turn for its top to point north. */
export type StreetPhoto = { url: string; west: number; east: number; south: number; north: number; turn: number };

export type StreetSpec = {
  v: 1;
  credits: string[];
  /** Degrees north (south: below zero), for bare trees in winter. */
  latitude: number;
  /** Finest first; outside them all the last one's edge goes on. None: flat. */
  ground: HeightGrid[];
  streets: StreetLine[];
  areas: StreetArea[];
  crossings: Crossing[];
  /** The home's own building. It is drawn elsewhere (engine/building.ts); here it only keeps the sun and lamps off. */
  home: { outline: P2[]; holes: P2[][]; top: number; /** Other houses that belong to it and are drawn with it (a yard house). */ yard: { outline: P2[]; top: number }[] } | null;
  houses: StreetHouse[];
  far: FarBlock[];
  trees: StreetTree[];
  lamps: StreetLamp[];
  cars: StreetCar[];
  things: StreetThing[];
  /** Sharpest first. */
  photos: StreetPhoto[];
};

/** The most a street may hold. More is cut off, nearest first kept. */
export const STREET_MAX = {
  bytes: 6_000_000, reach: 3000, grids: 4, gridSide: 401, streets: 700, areas: 300, crossings: 120, houses: 420, far: 2600,
  trees: 1400, lamps: 700, cars: 700, things: 1200, photos: 4, points: 90, holes: 6, credits: 12,
  /** Of one house and of the whole street; `things` counts every piece of a row. */
  houseFronts: 16, fronts: 240, frontSigns: 4, signs: 320, row: 8, colors: 8,
} as const;

export class StreetSpecError extends Error {
  constructor(readonly code: 'not_a_street' | 'newer_version' | 'too_big', message: string) { super(message); this.name = 'StreetSpecError'; }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
/** A number kept inside its limits; `or` when it is not a number at all. */
const within = (v: unknown, lo: number, hi: number, or: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const colour = (v: unknown, or: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : or);
const angle = (v: unknown): number => ((within(v, -1e6, 1e6, 0) % 360) + 360) % 360;

const R = STREET_MAX.reach;
function point(v: unknown): P2 | null {
  if (!Array.isArray(v)) return null;
  const x = num(v[0], -R, R), y = num(v[1], -R, R);
  return x === null || y === null ? null : [x, y];
}
/** Points in a row, without doubles; null when one is broken. */
function points(v: unknown, least: number): P2[] | null {
  const out: P2[] = [];
  for (const raw of list(v).slice(0, STREET_MAX.points)) {
    const p = point(raw);
    if (!p) return null;
    const last = out.at(-1);
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.02) out.push(p);
  }
  return out.length >= least ? out : null;
}
/** Twice a ring's area, positive when it runs anticlockwise (seen from above, north up). */
export function area2(ring: readonly P2[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) { const p = ring[i]!, q = ring[(i + 1) % ring.length]!; a += p[0] * q[1] - q[0] * p[1]; }
  return a;
}
/** A ring that runs anticlockwise and holds at least `least` square metres. The last point does not repeat the first. */
function ring(v: unknown, least = 4): P2[] | null {
  const r = points(v, 3);
  if (!r) return null;
  const a = r[0]!, z = r.at(-1)!;
  if (r.length > 3 && Math.hypot(a[0] - z[0], a[1] - z[1]) <= 0.02) r.pop();
  const twice = area2(r);
  if (Math.abs(twice) < least * 2) return null;
  return twice > 0 ? r : r.reverse();
}
const holesOf = (v: unknown): P2[][] => list(v).slice(0, STREET_MAX.holes).map((h) => ring(h)).filter((h): h is P2[] => !!h);

const PAVING = ['asphalt', 'slabs', 'setts', 'gravel'] as const;
const AREAS = ['grass', 'gravel', 'setts', 'slabs', 'asphalt', 'rock', 'bed', 'water', 'parking'] as const;
const H = 400; // no house or hill is higher than this over the home's street

function gridOf(v: unknown): HeightGrid | null {
  if (!isObj(v)) return null;
  const side = STREET_MAX.gridSide;
  const x = num(v.x, -20000, 20000), y = num(v.y, -20000, 20000), cell = num(v.cell, 0.25, 500), cols = num(v.cols, 2, side), rows = num(v.rows, 2, side);
  if (x === null || y === null || cell === null || cols === null || rows === null || cols % 1 || rows % 1) return null;
  const cm = list(v.cm);
  if (cm.length !== cols * rows || !cm.every((h) => num(h, -H * 100, H * 100) !== null)) return null;
  return { x, y, cell, cols, rows, cm: cm as number[] };
}

function streetOf(v: unknown): StreetLine | null {
  if (!isObj(v)) return null;
  const line = points(v.line, 2);
  if (!line) return null;
  const p = list(v.pavement);
  return { line, width: within(v.width, 1, 40, 7), pavement: [within(p[0], 0, 15, 0), within(p[1], 0, 15, 0)], paving: oneOf(v.paving, PAVING, 'asphalt'), lanes: v.lanes === true };
}

/** Storeys that fit under the eaves, when the data does not say. */
export const floorsFor = (eaves: number, ground = 3.6): number => Math.max(1, 1 + Math.floor(Math.max(0, eaves - ground - 0.4) / 2.9));

function houseOf(v: unknown, lost: Lost): StreetHouse | null {
  if (!isObj(v)) return null;
  const outline = ring(v.outline, 6), eaves = num(v.eaves, 1.8, H);
  if (!outline || eaves === null) return null;
  const roof = isObj(v.roof) ? v.roof : {}, wall = isObj(v.wall) ? v.wall : {}, win = isObj(v.windows) ? v.windows : {};
  const kind = oneOf(roof.kind, ['flat', 'pitched', 'hipped', 'mansard'] as const, 'flat');
  const ridge = points(roof.ridge, 2);
  const ground = within(win.ground, 2.2, 8, eaves < 8 ? Math.min(3, eaves) : 3.8);
  const house: StreetHouse = {
    outline, holes: holesOf(v.holes), base: num(v.base, -H, H), eaves,
    roof: { kind, top: within(roof.top, eaves, eaves + 40, eaves), look: oneOf(roof.look, ['seam', 'clay', 'felt'] as const, 'felt'), color: colour(roof.color, '#6b6f73'), ridge: ridge ? [ridge[0]!, ridge.at(-1)!] : null },
    wall: { look: oneOf(wall.look, ['plaster', 'brick', 'stone'] as const, 'plaster'), color: colour(wall.color, '#d8c9ac') },
    windows: {
      style: oneOf(win.style, ['cross', 'two', 'one', 'broad'] as const, 'two'), floors: Math.round(within(win.floors, 0, 60, floorsFor(eaves, ground))), ground,
      bay: within(win.bay, 1.4, 12, 3.1), width: within(win.width, 0.4, 6, 1.25), height: within(win.height, 0.4, 4, 1.7), frame: colour(win.frame, '#ece8df'),
    },
    shops: v.shops === true,
  };
  const fronts = frontsOf(v.fronts, house, lost);
  if (fronts.length) house.fronts = fronts;
  return house;
}

// ---------- fronts

/** A wall from `a` to `b`, the outside on its right: `along` runs to the right as seen from the street. `off`: how far the place was from it. */
export type Wall = { a: P2; b: P2; length: number; along: number; off: number };
/** The wall of a house, of its outline or a courtyard, that is nearest to a place. */
export function wallAt(house: Pick<StreetHouse, 'outline' | 'holes'>, p: P2): Wall | null {
  let best: Wall | null = null;
  [house.outline, ...house.holes].forEach((r, hole) => r.forEach((from, i) => {
    const to = r[(i + 1) % r.length]!, a = hole ? to : from, b = hole ? from : to, dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
    if (length < 0.05) return;
    const along = Math.min(length, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length));
    const off = Math.hypot(p[0] - a[0] - (dx * along) / length, p[1] - a[1] - (dy * along) / length);
    if (!best || off < best.off) best = { a, b, length, along, off };
  }));
  return best;
}

const FRONT_KINDS = ['shop', 'gym', 'window', 'door', 'garage', 'gate'] as const;
const TRADES = ['clothes', 'books', 'flowers', 'bread', 'office', 'grocery', 'cafe', 'salon', 'gym', 'empty'] as const;
const LEAVES = ['glass', 'wood', 'steel', 'slats'] as const;
const LEAF_COLOR = { glass: '#33383d', wood: '#6a4a32', steel: '#70767c', slats: '#8a8f94' } as const;
const SIGN_HOW = ['board', 'letters', 'box', 'blade', 'glass', 'plate'] as const;
const GLOWS = ['none', 'face', 'halo', 'lamps'] as const;
/** Width, height, sill, and the least height, of each kind when the data does not say. */
const SIZES: Record<FrontKind, readonly [number, number, number, number]> = {
  shop: [4, 2.9, 0.4, 1.8], gym: [4, 2.9, 0.4, 1.8], window: [1.3, 1.5, 1, 0.5], door: [1.2, 2.4, 0, 1.8], garage: [2.6, 2.3, 0, 1.8], gate: [3, 2.8, 0, 1.8],
};
/** A front this far off every wall belongs to none; the least width; what stays of a wall beside it; how much two may lie over each other. */
const OFF_M = 1.5, NARROW_M = 0.7, EDGE_M = 0.1, OVER_M = 0.15;
/** A house lists no more than this: the rest is not even looked at. */
const LOOKED = 64;

/** The least height of each kind of front: one with less room than this is not there. */
export const leastHeight = (kind: FrontKind): number => SIZES[kind][3];

type Lost = { n: number };
/** A number kept inside its limits, or null. */
const maybe = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? within(v, lo, hi, lo) : null);
const mm = (v: number) => Math.round(v * 1000) / 1000;

function signOf(v: unknown, over: number): FrontSign | null {
  if (!isObj(v)) return null;
  const text = cleanSign(v.text), icon = oneOf(v.icon, SIGN_ICONS, 'none');
  if (!text && icon === 'none') return null;
  return {
    text, how: oneOf(v.how, SIGN_HOW, 'board'), font: oneOf(v.font, SIGN_FONTS, 'sans'), color: colour(v.color, '#26282b'), back: colour(v.back, '') || null, icon,
    x: within(v.x, -12, 12, 0), z: within(v.z, 0.3, 12, over), size: within(v.size, 0.04, 1.2, 0.32), wide: maybe(v.wide, 0.2, 24), glow: oneOf(v.glow, GLOWS, 'none'),
  };
}

type Placed = { front: StreetFront; wall: Wall };
/** One front, put onto its wall: made narrower and lower where it would not fit. */
function frontOf(v: unknown, house: StreetHouse, lost: Lost): Placed | null {
  if (!isObj(v)) return null;
  const kind = oneOf(v.kind, FRONT_KINDS, '' as FrontKind), p = point(v.at), wall = p && wallAt(house, p);
  if (!kind || !p || !wall || wall.off > OFF_M) return null;
  const [w0, h0, s0, least] = SIZES[kind], width = Math.min(within(v.width, NARROW_M, 24, w0), wall.length - 2 * EDGE_M);
  // It ends under the windows of the first floor, and under the roof.
  const top = mm(Math.min(house.windows.ground, house.eaves) - 0.2);
  if (width < NARROW_M || top < least) return null;
  let height = within(v.height, least, 6, h0), sill = within(v.sill, 0, 1.6, s0);
  if (sill + height > top + 1e-9) { height = mm(Math.max(least, Math.min(height, top - sill))); sill = mm(Math.max(0, Math.min(sill, top - height))); }
  const along = Math.min(wall.length - EDGE_M - width / 2, Math.max(EDGE_M + width / 2, wall.along)), k = along / wall.length;
  const on: P2 = [wall.a[0] + (wall.b[0] - wall.a[0]) * k, wall.a[1] + (wall.b[1] - wall.a[1]) * k];
  const leaf = oneOf(v.leaf, LEAVES, kind === 'door' ? 'wood' : kind === 'garage' || kind === 'gate' ? 'steel' : 'glass');
  const film = isObj(v.film) ? v.film : null, from = film && maybe(film.from, 0, 4), to = film && maybe(film.to, 0, 4), awning = isObj(v.awning) ? v.awning : null, access = isObj(v.access) ? v.access : null;
  const how = oneOf(access?.how, ['code', 'tag', 'both'] as const, '' as FrontAccess['how']), over = mm(sill + height + 0.1);
  const signs: FrontSign[] = [];
  for (const raw of list(v.signs)) {
    const s = signs.length < STREET_MAX.frontSigns ? signOf(raw, over) : null;
    if (s) signs.push(s); else lost.n++;
  }
  const front: StreetFront = {
    // A place that is on the wall already stays to the last digit, so that reading twice changes nothing.
    at: Math.hypot(on[0] - p[0], on[1] - p[1]) < 1e-6 ? p : on,
    kind, trade: oneOf(v.trade, TRADES, kind === 'gym' ? 'gym' : 'empty'), width, height, sill,
    panes: Math.round(within(v.panes, 1, 12, kind === 'garage' ? 4 : Math.min(12, Math.max(1, Math.round(width / 1.8))))),
    transom: maybe(v.transom, 0.2, 1.5),
    frame: colour(v.frame, kind === 'window' ? house.windows.frame : '#2e3236'), clad: colour(v.clad, '') || null,
    leaf, leafColor: colour(v.leafColor, LEAF_COLOR[leaf]), door: maybe(v.door, 0, 1),
    film: film && from !== null && to !== null && from < to ? { from, to, color: colour(film.color, '#e6ecee'), cover: within(film.cover, 0, 1, 0.8) } : null,
    awning: awning ? { color: colour(awning.color, '#8c3b32'), stripe: colour(awning.stripe, '') || null, out: within(awning.out, 0.4, 2.5, 1.2), drop: within(awning.drop, 0.1, 1.2, 0.4) } : null,
    lit: within(v.lit, 0, 1, kind === 'shop' || kind === 'gym' ? 0.8 : 0.3), warm: within(v.warm, 2200, 6500, 3000),
    access: access && how ? { how, side: oneOf(access.side, ['left', 'right'] as const, 'right'), z: within(access.z, 0.9, 1.6, 1.25), color: colour(access.color, '#b9bdc1') } : null,
    signs,
  };
  return { front, wall: { ...wall, along } };
}

const overlap = (a: Placed, b: Placed) => a.wall.a === b.wall.a && a.wall.b === b.wall.b
  && Math.min(a.wall.along + a.front.width / 2, b.wall.along + b.front.width / 2) - Math.max(a.wall.along - a.front.width / 2, b.wall.along - b.front.width / 2) > OVER_M + 1e-9;

/** A house's fronts, each on its wall. Of two over each other the first stays; of too many, the nearest to the home. */
function frontsOf(v: unknown, house: StreetHouse, lost: Lost): StreetFront[] {
  const raw = list(v), taken: Placed[] = [];
  lost.n += Math.max(0, raw.length - LOOKED);
  for (const x of raw.slice(0, LOOKED)) {
    const it = frontOf(x, house, lost);
    if (it && !taken.some((t) => overlap(t, it))) taken.push(it); else lost.n++;
  }
  const all = taken.map((t) => t.front);
  if (all.length <= STREET_MAX.houseFronts) return all;
  lost.n += all.length - STREET_MAX.houseFronts;
  const keep = new Set([...all].sort((a, b) => far(a.at) - far(b.at)).slice(0, STREET_MAX.houseFronts));
  return all.filter((f) => keep.has(f));
}

/** The street's own limits on fronts and signs: the farthest go first. */
function capFronts(houses: StreetHouse[], lost: Lost): void {
  const all = houses.flatMap((h) => h.fronts ?? []).sort((a, b) => far(a.at) - far(b.at)), keep = new Set(all.slice(0, STREET_MAX.fronts));
  lost.n += all.length - keep.size;
  let signs = 0;
  for (const f of keep) {
    const room = STREET_MAX.signs - signs;
    if (f.signs.length > room) { lost.n += f.signs.length - room; f.signs.length = room; }
    signs += f.signs.length;
  }
  for (const h of houses) {
    if (!h.fronts) continue;
    h.fronts = h.fronts.filter((f) => keep.has(f));
    if (!h.fronts.length) delete h.fronts;
  }
}

// ---------- the rest

function farOf(v: unknown, grids: readonly HeightGrid[]): FarBlock | null {
  if (!isObj(v)) return null;
  const r = ring(v.ring, 20), top = num(v.top, -H, H);
  // A tower or a mast often comes without the ground it stands on: then it stands on the street's own ground.
  const base = num(v.base, -H, H) ?? (r && v.base === null ? groundAt(grids, r[0]![0], r[0]![1]) : null);
  return r && base !== null && top !== null && top > base + 1 ? { ring: r, base, top } : null;
}

function photoOf(v: unknown): StreetPhoto | null {
  if (!isObj(v) || typeof v.url !== 'string' || !/^(\/(?!\/)|blob:|data:image\/|https:\/\/)/.test(v.url)) return null;
  const W = 8000, west = num(v.west, -W, W), east = num(v.east, -W, W), south = num(v.south, -W, W), north = num(v.north, -W, W);
  if (west === null || east === null || south === null || north === null || east - west < 5 || north - south < 5) return null;
  return { url: v.url, west, east, south, north, turn: within(v.turn, -180, 180, 0) };
}

function thingOf(v: unknown): StreetThing | null {
  if (!isObj(v)) return null;
  const at = point(v.at), kind = oneOf(v.kind, THINGS, '' as ThingKind);
  if (!at || !kind) return null;
  const row = Math.round(within(v.row, 1, STREET_MAX.row, 1)), colors = list(v.colors).slice(0, STREET_MAX.colors).map((c) => colour(c, '')).filter(Boolean);
  return { at, angle: angle(v.angle), kind, ...(row > 1 ? { row } : {}), ...(colors.length ? { colors } : {}) };
}
/** Every piece of a row counts: what comes after the last that fits is left out. */
function inRows(things: StreetThing[], lost: Lost): StreetThing[] {
  let pieces = 0;
  const full = things.findIndex((t) => (pieces += t.row ?? 1) > STREET_MAX.things);
  if (full >= 0) { lost.n += things.length - full; things.length = full; }
  return things;
}

/** Runs a list through its check; what does not pass is left out and counted. */
function each<T>(v: unknown, most: number, f: (x: unknown) => T | null, lost: { n: number }): T[] {
  const out: T[] = [];
  for (const raw of list(v)) {
    const x = f(raw);
    if (x) out.push(x); else lost.n++;
  }
  if (out.length > most) { lost.n += out.length - most; out.length = most; }
  return out;
}
const far = (p: P2) => Math.hypot(p[0], p[1]);
/** Nearest to the home first, so that what is cut off is what is seen least. */
const nearest = (v: unknown, at: (o: Record<string, unknown>) => unknown): unknown[] =>
  list(v).map((o) => { const p = isObj(o) ? point(at(o)) : null; return { o, d: p ? far(p) : Infinity }; }).sort((a, b) => a.d - b.d).map((x) => x.o);
const firstOf = (k: string) => (o: Record<string, unknown>) => list(o[k])[0];

/**
 * Checks a street and puts it in order. One broken tree never costs the whole street: it is left out and counted in
 * `lost`. What is not a street at all, or one from a newer Lumen, throws.
 */
export function readStreet(raw: unknown): { spec: StreetSpec; lost: number } {
  if (!isObj(raw)) throw new StreetSpecError('not_a_street', 'This is not a street.');
  if (typeof raw.v !== 'number' || raw.v < 1) throw new StreetSpecError('not_a_street', 'This is not a street.');
  if (raw.v > STREET_VERSION) throw new StreetSpecError('newer_version', 'This street needs a newer Lumen.');
  const lost = { n: 0 }, M = STREET_MAX;
  const at = (o: Record<string, unknown>) => o.at;
  const home = isObj(raw.home) ? {
    outline: ring(raw.home.outline, 6), holes: holesOf(raw.home.holes), top: within(raw.home.top, 2, H, 10),
    yard: list(raw.home.yard).slice(0, M.holes).flatMap((y) => { const outline = isObj(y) ? ring(y.outline, 6) : null; return outline ? [{ outline, top: within((y as { top: unknown }).top, 2, H, 10) }] : []; }),
  } : null;
  const ground = each(raw.ground, M.grids, gridOf, lost);
  const spec: StreetSpec = {
    v: 1,
    credits: list(raw.credits).filter((c): c is string => typeof c === 'string' && c.length > 0 && c.length <= 240).slice(0, M.credits),
    latitude: within(raw.latitude, -90, 90, 50),
    ground,
    streets: each(nearest(raw.streets, firstOf('line')), M.streets, streetOf, lost),
    areas: each(raw.areas, M.areas, (v) => { const r = isObj(v) ? ring(v.ring, 1) : null; return r ? { ring: r, kind: oneOf((v as { kind: unknown }).kind, AREAS, 'gravel') } : null; }, lost),
    crossings: each(raw.crossings, M.crossings, (v) => { const p = isObj(v) ? point(v.at) : null; return p ? { at: p, length: within((v as { length: unknown }).length, 2, 40, 8), width: within((v as { width: unknown }).width, 1.5, 8, 3), angle: angle((v as { angle: unknown }).angle) } : null; }, lost),
    home: home?.outline ? { ...home, outline: home.outline } : null,
    houses: each(nearest(raw.houses, firstOf('outline')), M.houses, (v) => houseOf(v, lost), lost),
    far: each(nearest(raw.far, firstOf('ring')), M.far, (v) => farOf(v, ground), lost),
    trees: each(nearest(raw.trees, at), M.trees, (v) => { const p = isObj(v) ? point(v.at) : null; return p ? { at: p, height: within((v as { height: unknown }).height, 0.4, 45, 9), crown: within((v as { crown: unknown }).crown, 0.2, 14, 3), kind: oneOf((v as { kind: unknown }).kind, ['lime', 'cherry', 'bush', 'pine'] as const, 'lime') } : null; }, lost),
    lamps: each(nearest(raw.lamps, at), M.lamps, (v) => { const p = isObj(v) ? point(v.at) : null; return p ? { at: p, height: within((v as { height: unknown }).height, 2, 20, 8), kind: oneOf((v as { kind: unknown }).kind, ['wire', 'post', 'park'] as const, 'post'), angle: angle((v as { angle: unknown }).angle) } : null; }, lost),
    cars: each(nearest(raw.cars, at), M.cars, (v) => { const p = isObj(v) ? point(v.at) : null; return p ? { at: p, angle: angle((v as { angle: unknown }).angle), kind: oneOf((v as { kind: unknown }).kind, ['estate', 'hatch', 'suv', 'van'] as const, 'estate'), color: colour((v as { color: unknown }).color, '#8c9196') } : null; }, lost),
    things: inRows(each(nearest(raw.things, at), M.things, thingOf, lost), lost),
    photos: each(raw.photos, M.photos, photoOf, lost),
  };
  capFronts(spec.houses, lost);
  return { spec, lost: lost.n };
}
const THINGS: readonly ThingKind[] = ['bin', 'bench', 'bike', 'stand', 'sign', 'box', 'bollard', 'signal', 'hedge', 'table', 'shelter', 'dome', 'cafe', 'walker', 'person', 'caller', 'litter', 'container', 'wheelie', 'reader', 'planter', 'flowers', 'sandpit', 'swing', 'pergola'];

/** The same from text, as a file or an answer of the server brings it. */
export function parseStreet(text: string): { spec: StreetSpec; lost: number } {
  if (text.length > STREET_MAX.bytes) throw new StreetSpecError('too_big', 'This street is too big.');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new StreetSpecError('not_a_street', 'This is not a street.'); }
  return readStreet(raw);
}

// ---------- ground ----------

function gridAt(g: HeightGrid, x: number, y: number): number {
  const fx = Math.min(g.cols - 1, Math.max(0, (x - g.x) / g.cell)), fy = Math.min(g.rows - 1, Math.max(0, (y - g.y) / g.cell));
  const i = Math.min(g.cols - 2, Math.floor(fx)), j = Math.min(g.rows - 2, Math.floor(fy)), u = fx - i, v = fy - j, k = j * g.cols + i;
  return ((g.cm[k]! * (1 - u) + g.cm[k + 1]! * u) * (1 - v) + (g.cm[k + g.cols]! * (1 - u) + g.cm[k + g.cols + 1]! * u) * v) / 100;
}
/** How far inside a grid a place is, metres (below zero: outside it). */
const inside = (g: HeightGrid, x: number, y: number) => Math.min(x - g.x, g.x + (g.cols - 1) * g.cell - x, y - g.y, g.y + (g.rows - 1) * g.cell - y);

/** The ground's height at a place. Near a grid's rim it runs over into the next grid, so there is no step. */
export function groundAt(grids: readonly HeightGrid[], x: number, y: number): number {
  let h = 0, left = 1;
  for (let i = 0; i < grids.length; i++) {
    const g = grids[i]!, last = i === grids.length - 1, d = inside(g, x, y);
    if (d < 0 && !last) continue;
    const k = last ? 1 : Math.min(1, d / Math.max(g.cell * 6, 6));
    h += left * k * gridAt(g, x, y);
    left *= 1 - k;
    if (left < 1e-4) break;
  }
  return h;
}

// ---------- season and weather ----------

export type Season = 'winter' | 'spring' | 'summer' | 'autumn';
/** Which leaves the trees wear in a month (1..12). South of the equator the year is turned round. */
export function seasonOf(month: number, latitude: number): Season {
  if (Math.abs(latitude) < 23) return 'summer';
  const m = latitude >= 0 ? month : ((month + 5) % 12) + 1;
  return m >= 11 || m <= 3 ? 'winter' : m === 4 ? 'spring' : m === 10 ? 'autumn' : 'summer';
}

export type GroundWeather = 'dry' | 'wet' | 'snow';
/** What lies on the ground in this weather. */
export const groundWeather = (condition: string | null | undefined): GroundWeather =>
  condition === 'snow' ? 'snow' : condition === 'rain' || condition === 'thunder' ? 'wet' : 'dry';

/** The houses that are the home's own, each with its courtyards: the street leaves their places free. */
export const ownHouses = (s: Pick<StreetSpec, 'home'>): { rings: P2[][]; top: number }[] =>
  s.home ? [{ rings: [s.home.outline, ...s.home.holes], top: s.home.top }, ...s.home.yard.map((y) => ({ rings: [y.outline], top: y.top }))] : [];

// ---------- where it stands ----------

const along = (r: readonly P2[], by: P2): P2[] => r.map((p) => [p[0] + by[0], p[1] + by[1]]);
/** The same street with its zero moved: for one that was measured from another point than the home's pin. */
export function moveStreet(s: StreetSpec, by: P2): StreetSpec {
  const at = <T extends { at: P2 }>(o: T): T => ({ ...o, at: [o.at[0] + by[0], o.at[1] + by[1]] });
  return {
    ...s,
    ground: s.ground.map((g) => ({ ...g, x: g.x + by[0], y: g.y + by[1] })),
    streets: s.streets.map((o) => ({ ...o, line: along(o.line, by) })),
    areas: s.areas.map((o) => ({ ...o, ring: along(o.ring, by) })),
    crossings: s.crossings.map(at),
    home: s.home && { ...s.home, outline: along(s.home.outline, by), holes: s.home.holes.map((h) => along(h, by)), yard: s.home.yard.map((y) => ({ ...y, outline: along(y.outline, by) })) },
    houses: s.houses.map((o) => ({ ...o, outline: along(o.outline, by), holes: o.holes.map((h) => along(h, by)), roof: { ...o.roof, ridge: o.roof.ridge && (along(o.roof.ridge, by) as [P2, P2]) }, ...(o.fronts ? { fronts: o.fronts.map(at) } : {}) })),
    far: s.far.map((o) => ({ ...o, ring: along(o.ring, by) })),
    trees: s.trees.map(at), lamps: s.lamps.map(at), cars: s.cars.map(at), things: s.things.map(at),
    photos: s.photos.map((p) => ({ ...p, west: p.west + by[0], east: p.east + by[0], south: p.south + by[1], north: p.north + by[1] })),
  };
}

function centroid(r: readonly P2[]): P2 {
  const o = r[0]!;
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!, w = (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]); a += w; x += w * (p[0] + q[0] - 2 * o[0]); y += w * (p[1] + q[1] - 2 * o[1]); }
  return a ? [o[0] + x / (3 * a), o[1] + y / (3 * a)] : [o[0], o[1]];
}
/** Two corners are the same one this close, metres. */
const CORNER_M = 0.8;
/** Without corners in common, another building was chosen when the two are this different in size, or this far apart. */
const LIKE = 0.3, APART_M = 60;
/**
 * How far a street has to move so that its home stands on `outline` (metres east and north of the pin); null when it
 * was made for another building. A street that does not say where its home is stays where it is. The map often cuts one
 * house into several outlines, so it is enough that most corners of `outline` are corners of the street's home.
 */
export function fitStreet(s: StreetSpec, outline: readonly P2[]): P2 | null {
  if (!s.home || outline.length < 3) return [0, 0];
  const still = (by: P2): P2 => (Math.hypot(by[0], by[1]) < 0.05 ? [0, 0] : by), corners = onCorners(s.home.outline, outline);
  if (corners && corners.n >= Math.max(3, outline.length * 0.6)) return still(corners.by);
  const mine = Math.abs(area2(s.home.outline)), theirs = Math.abs(area2(outline)), a = centroid(s.home.outline), b = centroid(outline), by: P2 = [b[0] - a[0], b[1] - a[1]];
  return Math.abs(mine - theirs) > LIKE * Math.max(mine, theirs) || Math.hypot(by[0], by[1]) > APART_M ? null : still(by);
}
/** The move that lays the most corners of `outline` on corners of `home`; of two as good, the shorter. Plain loops: it looks at up to 65 million pairs. */
function onCorners(home: readonly P2[], outline: readonly P2[]): { by: P2; n: number } | null {
  let best: { by: P2; n: number; off: number } | null = null;
  for (const p of outline) for (const q of home) {
    const dx = p[0] - q[0], dy = p[1] - q[1];
    let n = 0, sx = 0, sy = 0;
    for (const o of outline) {
      let near = CORNER_M * CORNER_M, ex = 0, ey = 0, hit = false;
      for (const h of home) { const x = o[0] - h[0] - dx, y = o[1] - h[1] - dy, d = x * x + y * y; if (d < near) { near = d; ex = x; ey = y; hit = true; } }
      if (hit) { n++; sx += ex; sy += ey; }
    }
    const by: P2 = [dx + sx / n, dy + sy / n], off = Math.hypot(by[0], by[1]);
    if (off < APART_M * 2 && (!best || n > best.n || (n === best.n && off < best.off))) best = { by, n, off };
  }
  return best;
}

/** What parked cars wear: about half of them white, grey or black, the others a colour. */
const CAR_COLORS = ['#e6e7e8', '#8d9297', '#17191c', '#5c1a1c', '#1d3a5f', '#dcdcd8', '#5b6066', '#3c4a40', '#a8adb0', '#8c2b25', '#9b9384', '#23262b', '#2b3a4c'] as const;
/** The next car's colour by a number 0..1: never one that either of the two parked before it has. */
export function carColor(c: number, before: readonly { color: string }[]): string {
  const n = CAR_COLORS.length, last = before.slice(-2).map((b) => b.color);
  for (let i = Math.floor(c * n), k = 0; k < n; k++, i += 5) { const it = CAR_COLORS[i % n]!; if (!last.includes(it)) return it; }
  return CAR_COLORS[0];
}
