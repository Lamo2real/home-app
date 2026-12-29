/**
 * My building (docs/BUILDING.md): the building outlines OpenStreetMap knows around the home (asked through the
 * Overpass API, only when the owner presses Find my building), the outline turned into plan metres, and the rules
 * that keep the building, the ground photo and the home in step when north or the home's pin change.
 *
 * Directions (CONTRACT v1.4): plan x right, plan z down (plan "up" is -z); north lies `northDeg` clockwise from
 * plan up. A point `e` metres east and `n` metres north of the site sits at `origin + turn([e, -n], northDeg)`.
 */
import { BUILDING_LIMITS, type Building, type LayoutRoom, type Site } from '../../../shared/contract';

export type P2 = [number, number];

export const OVERPASS = 'https://overpass-api.de/api/interpreter';
/** How far around the pin buildings are looked for, metres. */
export const SEARCH_RADIUS_M = 60;
/** Overpass's own time limit for the query, seconds. */
const QUERY_TIMEOUT_S = 20;
/** When the map does not say how many floors. */
export const DEFAULT_LEVELS = 4;
export const DEFAULT_LEVEL_HEIGHT = 3;
export const DEFAULT_ROOF_HEIGHT = 3;
/** Floor heights the map's own `height` may imply before it is ignored, metres. */
const LEVEL_HEIGHT_RANGE: P2 = [2.4, 6];
/** One press of an arrow (metres) and of Turn (degrees) in Settings → My building. */
export const MOVE_STEP_M = 0.5;
export const TURN_STEP_DEG = 5;
/** Window bays are about this wide; an edge shorter than half of it has none. */
export const BAY_M = 3;
/** The home's floor slab: floors are counted from its underside, so the rooms never move (engine/build.ts). */
export const SLAB_M = 0.34;
/** Where the start view is kept on this device. */
export const START_VIEW_KEY = 'lumen.startView';
export type StartView = 'building' | 'home';

const EARTH_R = 6378137;
const RAD = Math.PI / 180;

// ---------- geometry ----------

/** Metres east and north of `origin` (flat earth: exact to centimetres within a few hundred metres). */
export function toEnu(lat: number, lon: number, origin: Pick<Site, 'lat' | 'lon'>): P2 {
  return [(lon - origin.lon) * RAD * EARTH_R * Math.cos(origin.lat * RAD), (lat - origin.lat) * RAD * EARTH_R];
}

export function fromEnu([e, n]: P2, origin: Pick<Site, 'lat' | 'lon'>): { lat: number; lon: number } {
  return { lat: origin.lat + n / (RAD * EARTH_R), lon: origin.lon + e / (RAD * EARTH_R * Math.cos(origin.lat * RAD)) };
}

/** Turns a plan point clockwise (seen from above) by `deg` about `about`. */
export function turn(p: P2, deg: number, about: P2 = [0, 0]): P2 {
  const a = deg * RAD, c = Math.cos(a), s = Math.sin(a);
  const x = p[0] - about[0], z = p[1] - about[1];
  return [about[0] + x * c - z * s, about[1] + x * s + z * c];
}

export function enuToPlan(enu: P2, northDeg: number, origin: P2): P2 {
  const q = turn([enu[0], -enu[1]], northDeg);
  return [q[0] + origin[0], q[1] + origin[1]];
}

export function planToEnu(p: P2, northDeg: number, origin: P2): P2 {
  const q = turn([p[0] - origin[0], p[1] - origin[1]], -northDeg);
  return [q[0], -q[1]];
}

const cm = (v: number) => Math.round(v * 100) / 100 + 0;
const cmPoint = (p: P2): P2 => [cm(p[0]), cm(p[1])];

/** Twice the signed area (positive: counter-clockwise with y up). */
function area2(ring: P2[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

export function pointInRing(p: P2, ring: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Long and short side of the smallest box around the outline that lines up with one of its edges, metres. */
export function outlineSize(ring: P2[]): P2 {
  let best: P2 = [0, 0];
  let bestArea = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of ring) {
      const u = p[0] * ux + p[1] * uy, v = -p[0] * uy + p[1] * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const w = u1 - u0, h = v1 - v0;
    if (w * h < bestArea) { bestArea = w * h; best = [Math.max(w, h), Math.min(w, h)]; }
  }
  return best;
}

/** The middle of the rooms' bounds on the plan (the origin when there are none). */
export function homeMiddle(rooms: LayoutRoom[]): P2 {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const r of rooms) for (const [x, z] of r.polygon ?? []) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  return x0 <= x1 ? [(x0 + x1) / 2, (z0 + z1) / 2] : [0, 0];
}

// ---------- the map's answer ----------

/** A building the map knows near the home: metres east and north of the site. Its name and address are only shown. */
export type BuildingCandidate = {
  osmId: string;
  name: string | null;
  ring: P2[];
  holes: P2[][];
  levels: number | null;
  height: number | null;
  roof: Building['roof'];
  roofHeight: number | null;
  /** The walls' colour when the map says one, as the nearest of HOUSE_COLOURS. */
  colour?: string | null;
};

// ---------- the walls' colour ----------

/** The colours the owner picks from (docs/BUILDING.md "Saving your place"). `brick`: drawn with bricks, the others with plaster. */
export const HOUSE_COLOURS = [
  { id: 'white', label: 'White', hex: '#ded8c8', brick: false },
  { id: 'yellow', label: 'Yellow', hex: '#d2b060', brick: false },
  { id: 'pink', label: 'Pink', hex: '#cf9c84', brick: false },
  { id: 'red', label: 'Red brick', hex: '#8c4a38', brick: true },
  { id: 'brown', label: 'Brown brick', hex: '#6f5040', brick: true },
  { id: 'grey', label: 'Grey', hex: '#a3a29c', brick: false },
  { id: 'green', label: 'Green', hex: '#9aa98a', brick: false },
] as const;

type ColourId = (typeof HOUSE_COLOURS)[number]['id'];
const COLOUR_NAMES: Record<string, ColourId> = {
  white: 'white', cream: 'white', beige: 'white', yellow: 'yellow', orange: 'yellow', ochre: 'yellow', pink: 'pink', salmon: 'pink',
  red: 'red', maroon: 'red', brown: 'brown', grey: 'grey', gray: 'grey', silver: 'grey', black: 'grey', green: 'green',
};

/** OpenStreetMap's `building:colour` (a name or #rgb / #rrggbb) as the nearest of HOUSE_COLOURS; null when it says nothing usable. */
export function nearestColour(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const word = v.trim().toLowerCase();
  const plain = word.replace(/^(light|dark)[ _-]?/, '');
  // Anybody may write the map's tags: "constructor" is no colour.
  const named = Object.hasOwn(COLOUR_NAMES, plain) ? COLOUR_NAMES[plain] : undefined;
  if (named) return HOUSE_COLOURS.find((c) => c.id === named)!.hex;
  const m = /^#([0-9a-f]{6}|[0-9a-f]{3})$/.exec(word);
  if (!m) return null;
  const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const a = rgb(m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!);
  const off = (hex: string) => rgb(hex.slice(1)).reduce((sum, x, i) => sum + (x - a[i]!) ** 2, 0);
  return [...HOUSE_COLOURS].sort((x, y) => off(x.hex) - off(y.hex))[0]!.hex;
}

/** The Overpass query: every building way and multipolygon within `radius` metres, with their shapes. */
export function overpassQuery(site: Pick<Site, 'lat' | 'lon'>, radius = SEARCH_RADIUS_M): string {
  const at = `${radius},${site.lat},${site.lon}`;
  return `[out:json][timeout:${QUERY_TIMEOUT_S}];(way["building"](around:${at});relation["building"]["type"="multipolygon"](around:${at}););out tags geom;`;
}

type LatLon = { lat: number; lon: number };
const isLatLon = (v: unknown): v is LatLon => !!v && Number.isFinite((v as LatLon).lat) && Number.isFinite((v as LatLon).lon);

/** A number at the start of an OpenStreetMap value ("6", "18.5 m", "5;6"); null for feet or anything else. */
export function osmNumber(v: unknown): number | null {
  if (typeof v !== 'string' || /'|ft|feet/i.test(v)) return null;
  const m = /^\s*(\d+(?:\.\d+)?)/.exec(v);
  return m ? Number(m[1]) : null;
}

const FLAT_ROOFS = new Set(['flat', 'skillion']);

/** An open way list joined end to end into closed rings; pieces that never close are dropped. */
export function joinRings(ways: LatLon[][]): LatLon[][] {
  const same = (a: LatLon, b: LatLon) => a.lat === b.lat && a.lon === b.lon;
  const open = ways.filter((w) => w.length >= 2).map((w) => w.slice());
  const rings: LatLon[][] = [];
  while (open.length) {
    let ring = open.shift()!;
    for (let grew = true; grew && !same(ring[0]!, ring[ring.length - 1]!);) {
      grew = false;
      const end = ring[ring.length - 1]!;
      const i = open.findIndex((w) => same(w[0]!, end) || same(w[w.length - 1]!, end));
      if (i < 0) break;
      const next = open.splice(i, 1)[0]!;
      ring = ring.concat((same(next[0]!, end) ? next : next.slice().reverse()).slice(1));
      grew = true;
    }
    if (ring.length >= 4 && same(ring[0]!, ring[ring.length - 1]!)) rings.push(ring);
  }
  return rings;
}

function ringFrom(points: LatLon[], site: Pick<Site, 'lat' | 'lon'>): P2[] {
  const ring = points.map((p) => toEnu(p.lat, p.lon, site));
  const [f, l] = [ring[0], ring[ring.length - 1]];
  if (f && l && ring.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-6) ring.pop();
  return ring;
}

/**
 * Overpass's answer as candidates: the one under the pin first, then the nearest. A multipolygon keeps its
 * largest outer ring and the inner rings inside it. Anything broken is left out.
 */
export function parseOverpass(body: unknown, site: Pick<Site, 'lat' | 'lon'>): BuildingCandidate[] {
  const elements = (body as { elements?: unknown } | null)?.elements;
  if (!Array.isArray(elements)) return [];
  const out: (BuildingCandidate & { d: number })[] = [];
  for (const el of elements) {
    if (!el || typeof el !== 'object') continue;
    const o = el as { type?: unknown; id?: unknown; tags?: Record<string, unknown>; geometry?: unknown; members?: unknown };
    if ((o.type !== 'way' && o.type !== 'relation') || !Number.isInteger(o.id)) continue;
    let ring: P2[] = [];
    let holes: P2[][] = [];
    if (o.type === 'way') {
      if (!Array.isArray(o.geometry) || !o.geometry.every(isLatLon)) continue;
      ring = ringFrom(o.geometry, site);
    } else {
      const members = Array.isArray(o.members) ? o.members as { role?: unknown; geometry?: unknown }[] : [];
      const ways = (role: string) => members.filter((m) => m?.role === role && Array.isArray(m.geometry) && m.geometry.every(isLatLon)).map((m) => m.geometry as LatLon[]);
      const outers = joinRings(ways('outer')).map((r) => ringFrom(r, site)).sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)));
      ring = outers[0] ?? [];
      holes = joinRings(ways('inner')).map((r) => ringFrom(r, site)).filter((h) => h.length >= 3 && pointInRing(h[0]!, ring));
    }
    if (ring.length < 3 || ring.length > BUILDING_LIMITS.maxPoints || Math.abs(area2(ring)) < 2) continue;
    const tags = o.tags ?? {};
    const shape = typeof tags['roof:shape'] === 'string' ? tags['roof:shape'] : 'flat';
    const levels = osmNumber(tags['building:levels']);
    const street = typeof tags['addr:street'] === 'string' ? tags['addr:street'] : '';
    const number = typeof tags['addr:housenumber'] === 'string' ? tags['addr:housenumber'] : '';
    const name = typeof tags.name === 'string' && tags.name.trim() ? tags.name.trim() : `${street} ${number}`.trim() || null;
    const inside = pointInRing([0, 0], ring);
    const d = inside ? -1 : Math.min(...ring.map((p) => Math.hypot(p[0], p[1])));
    out.push({
      osmId: `${o.type}/${o.id}`, name, ring, holes: holes.slice(0, BUILDING_LIMITS.maxHoles),
      levels: levels !== null && levels >= 1 ? Math.min(BUILDING_LIMITS.maxLevels, Math.round(levels)) : null,
      height: osmNumber(tags.height),
      roof: FLAT_ROOFS.has(shape) ? 'flat' : 'pitched',
      roofHeight: osmNumber(tags['roof:height']),
      ...(nearestColour(tags['building:colour']) ? { colour: nearestColour(tags['building:colour']) } : {}),
      d,
    });
  }
  return out.sort((a, b) => a.d - b.d).map(({ d: _d, ...c }) => c);
}

export class BuildingSearchError extends Error {
  constructor(readonly kind: 'offline' | 'failed') { super(kind); }
}

/**
 * Asks Overpass for the buildings around the site. Throws BuildingSearchError when it can't. Only the query goes
 * out (a form POST, so no preflight): no credentials or cookies.
 */
export async function findBuildings(site: Pick<Site, 'lat' | 'lon'>, opts: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<BuildingCandidate[]> {
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(OVERPASS, {
      method: 'POST',
      body: new URLSearchParams({ data: overpassQuery(site) }),
      credentials: 'omit',
      referrerPolicy: 'strict-origin-when-cross-origin',
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new BuildingSearchError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed');
  }
  if (!res.ok) throw new BuildingSearchError('failed');
  let body: unknown;
  try { body = await res.json(); } catch { throw new BuildingSearchError('failed'); }
  return parseOverpass(body, site);
}

// ---------- from the map to the layout ----------

/** How many floors to start from: the map's floors, else its height in 3 m floors, else null (ask). */
export function levelsOf(c: BuildingCandidate): number | null {
  if (c.levels) return c.levels;
  return c.height ? Math.max(1, Math.min(BUILDING_LIMITS.maxLevels, Math.round(c.height / DEFAULT_LEVEL_HEIGHT))) : null;
}

/** One floor's height: the map's height over its floors when that is believable, else 3 m. */
export function levelHeightOf(c: BuildingCandidate, levels: number): number {
  const roof = c.roof === 'pitched' ? c.roofHeight ?? 0 : 0;
  const h = c.height !== null && c.levels ? (c.height - roof) / levels : NaN;
  return h >= LEVEL_HEIGHT_RANGE[0] && h <= LEVEL_HEIGHT_RANGE[1] ? cm(h) : DEFAULT_LEVEL_HEIGHT;
}

const clampRoof = (v: number) => Math.min(BUILDING_LIMITS.roofHeightMax, Math.max(BUILDING_LIMITS.roofHeightMin, v));

/**
 * A chosen building on the plan: the site (the home's pin) sits at the middle of the home, `at`, and the outline is
 * turned by north. The owner then moves and turns the home into its real place (moveHome, turnHome).
 */
export function buildingFrom(c: BuildingCandidate, o: { northDeg: number; at: P2; levels: number; floor: number }): Building {
  const levels = Math.max(1, Math.min(BUILDING_LIMITS.maxLevels, Math.round(o.levels)));
  const b: Building = {
    footprint: c.ring.map((p) => cmPoint(enuToPlan(p, o.northDeg, o.at))),
    levels,
    levelHeight: levelHeightOf(c, levels),
    floor: Math.max(0, Math.min(levels - 1, Math.round(o.floor))),
    roof: c.roof,
    origin: cmPoint(o.at),
    osmId: c.osmId,
  };
  if (c.holes.length) b.holes = c.holes.map((h) => h.map((p) => cmPoint(enuToPlan(p, o.northDeg, o.at))));
  if (c.roof === 'pitched') b.roofHeight = cm(clampRoof(c.roofHeight ?? DEFAULT_ROOF_HEIGHT));
  return b;
}

const mapPoints = (b: Building, f: (p: P2) => P2): Building => {
  const out: Building = { ...b, footprint: b.footprint.map((p) => cmPoint(f(p))), origin: cmPoint(f(b.origin)) };
  if (b.holes) out.holes = b.holes.map((h) => h.map((p) => cmPoint(f(p))));
  return out;
};

/** The building, outline and photo pin together, moved on the plan. */
export const moveBuilding = (b: Building, dx: number, dz: number): Building => mapPoints(b, (p) => [p[0] + dx, p[1] + dz]);
/** The building turned clockwise on the plan by `deg` about `about`. */
export const turnBuilding = (b: Building, deg: number, about: P2): Building => mapPoints(b, (p) => turn(p, deg, about));

/** The home moved `east`/`north` metres inside the building: on the plan the building moves the other way. */
export function moveHome(b: Building, northDeg: number, east: number, north: number): Building {
  const d = turn([east, -north], northDeg);
  return moveBuilding(b, -d[0], -d[1]);
}

/**
 * The home turned clockwise (seen from above, north up) by `deg` inside the building. North on the plan turns back
 * by the same angle, and so does the building: it is the same rule as followSite.
 */
export function turnHome(b: Building, northDeg: number, deg: number, about: P2): { building: Building; northDeg: number } {
  return { building: turnBuilding(b, -deg, about), northDeg: northDeg - deg };
}

/**
 * How far one press of Turn goes: `step`, or less when the home's walls come level with the building's longest wall on
 * the way. A compass is easily some degrees off, and by steps alone the home would never stand straight in its house.
 */
export function turnStep(b: Building, step: number): number {
  let long = 0, off = 0;
  b.footprint.forEach((p, i) => {
    const q = b.footprint[(i + 1) % b.footprint.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > long + 0.01) { long = l; off = Math.atan2(q[1] - p[1], q[0] - p[0]) / RAD; }
  });
  off -= 90 * Math.round(off / 90);
  return Math.abs(off) > 0.05 && Math.sign(off) === Math.sign(step) && Math.abs(off) < Math.abs(step) ? off : step;
}

/**
 * The building after the home's site changed from `from` to `to`: a north turned by d turns the building by d about
 * the home's middle (the building stays put in the world, the home turns in it); a moved pin moves the photo's pin
 * (`origin`) with it, so the photo stays under the outline.
 */
export function followSite(b: Building, from: Site, to: Site, about: P2): Building {
  let out = b;
  const d = to.northDeg - from.northDeg;
  if (d) out = turnBuilding(out, d, about);
  if (to.lat !== from.lat || to.lon !== from.lon) {
    const shift = enuToPlan(toEnu(to.lat, to.lon, from), to.northDeg, [0, 0]);
    out = { ...out, origin: cmPoint([out.origin[0] + shift[0], out.origin[1] + shift[1]]) };
  }
  return out;
}

// ---------- reading it back ----------

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const inCoord = (v: unknown): v is number => finite(v) && Math.abs(v) <= BUILDING_LIMITS.coord;
const isPoint = (p: unknown): p is P2 => Array.isArray(p) && p.length === 2 && inCoord(p[0]) && inCoord(p[1]);
const isRing = (r: unknown): r is P2[] => Array.isArray(r) && r.length >= 3 && r.length <= BUILDING_LIMITS.maxPoints && r.every(isPoint);

/** A layout's `building` the app can draw (CONTRACT v1.13), with only its own keys; undefined when it is not one. */
export function cleanBuilding(v: unknown): Building | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const L = BUILDING_LIMITS;
  if (!isRing(o.footprint) || !isPoint(o.origin) || (o.roof !== 'flat' && o.roof !== 'pitched')) return undefined;
  if (!Number.isInteger(o.levels) || (o.levels as number) < 1 || (o.levels as number) > L.maxLevels) return undefined;
  if (!Number.isInteger(o.floor) || (o.floor as number) < 0 || (o.floor as number) >= (o.levels as number)) return undefined;
  if (!finite(o.levelHeight) || o.levelHeight < L.levelHeightMin || o.levelHeight > L.levelHeightMax) return undefined;
  if (o.holes !== undefined && !(Array.isArray(o.holes) && o.holes.length <= L.maxHoles && o.holes.every(isRing))) return undefined;
  if (o.roofHeight !== undefined && (o.roof !== 'pitched' || !finite(o.roofHeight) || o.roofHeight < L.roofHeightMin || o.roofHeight > L.roofHeightMax)) return undefined;
  if (o.osmId !== undefined && !(typeof o.osmId === 'string' && /^(way|relation)\/\d{1,15}$/.test(o.osmId))) return undefined;
  const b: Building = { footprint: o.footprint, levels: o.levels as number, levelHeight: o.levelHeight, floor: o.floor as number, roof: o.roof, origin: o.origin };
  if (o.holes) b.holes = o.holes as P2[][];
  if (o.roofHeight !== undefined) b.roofHeight = o.roofHeight as number;
  if (o.osmId !== undefined) b.osmId = o.osmId as string;
  // A colour that isn't one is left out; the building stays.
  if (typeof o.colour === 'string' && /^#[0-9a-f]{6}$/.test(o.colour)) b.colour = o.colour;
  if (typeof o.streetOk === 'boolean') b.streetOk = o.streetOk;
  return b;
}

// ---------- how it is drawn ----------

/** With three floors or more the ground floor stands this much taller than the others (shops, a hall). */
export const TALL_GROUND = 1.3;

/**
 * Heights (y, metres) of the building's parts: floors are counted from the underside of the home's slab. With three
 * floors or more the ground floor is TALL_GROUND times a floor (docs/BUILDING.md "How it is drawn").
 */
export type BuildingHeights = {
  ground: number;
  below: P2 | null;   // the floors under the home
  home: P2;           // the home's own floor
  above: P2 | null;   // the floors over it
  eaves: number;      // where the walls stop
  top: number;        // the roof's highest point
  groundFloor: number; // how tall the ground floor is, metres
};

export function buildingHeights(b: Building): BuildingHeights {
  const h = b.levelHeight;
  const g0 = b.levels >= 3 ? h * TALL_GROUND : h;
  const ground = -SLAB_M - (b.floor > 0 ? (b.floor - 1) * h + g0 : 0);
  const homeTop = -SLAB_M + (b.floor === 0 ? g0 : h);
  const eaves = ground + g0 + (b.levels - 1) * h;
  return {
    ground,
    below: b.floor > 0 ? [ground, -SLAB_M] : null,
    home: [-SLAB_M, homeTop],
    above: b.levels - 1 > b.floor ? [homeTop, eaves] : null,
    eaves,
    top: eaves + (b.roof === 'pitched' ? b.roofHeight ?? DEFAULT_ROOF_HEIGHT : 0),
    groundFloor: g0,
  };
}

/** How many window bays an edge of this length gets (0: too short for a window). */
export function windowBays(length: number): number {
  return length < BAY_M / 2 ? 0 : Math.max(1, Math.round(length / BAY_M));
}

/** "On the ground floor", "1 floor up", "3 floors up". */
export function floorWords(floor: number): string {
  return floor === 0 ? 'On the ground floor' : `${floor} ${floor === 1 ? 'floor' : 'floors'} up`;
}

/** The Settings row: "6 floors · you're 3 floors up". */
export function buildingStatus(b: Building): string {
  const where = b.floor === 0 ? 'on the ground floor' : `${b.floor} ${b.floor === 1 ? 'floor' : 'floors'} up`;
  return `${b.levels} ${b.levels === 1 ? 'floor' : 'floors'} · you're ${where}`;
}

/** Where Lumen opens on this device: the whole building unless the owner chose just the home. */
export function readStartView(): StartView {
  try { return localStorage.getItem(START_VIEW_KEY) === 'home' ? 'home' : 'building'; } catch { return 'building'; }
}

export function writeStartView(v: StartView) {
  try { localStorage.setItem(START_VIEW_KEY, v); } catch { /* private mode: the choice lasts this visit */ }
}
