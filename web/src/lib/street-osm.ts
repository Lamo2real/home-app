/**
 * A street out of OpenStreetMap (docs/STREET.md "From the map"): what the map knows round a home, asked for once through
 * the same Overpass door as the building's outline (lib/building.ts), turned into a street the engine can draw. The map
 * knows where things are, seldom what they look like: heights, colours, windows, parked cars and lamps it leaves out
 * are filled in by plain rules, the same on every visit. Names, addresses and numbers are never kept.
 */
import { BuildingSearchError, joinRings, osmNumber, OVERPASS, pointInRing, toEnu, type P2 } from './building';
import type { Site } from '../../../shared/contract';
import { carColor, STREET_MAX, type AreaKind, type FarBlock, type Paving, type StreetArea, type StreetCar, type StreetHouse, type StreetLamp, type StreetLine, type StreetSpec, type StreetThing, type StreetTree } from './street-spec';
import { hash32 } from './facade';

/** Everything on the street is asked for this far round the home; further out only houses, driving streets, parks, woods and water. */
export const NEAR_M = 260, FAR_M = 700;
/** Overpass's own limits for the question: seconds, bytes. */
const SECONDS = 25, BYTES = 32 * 1024 * 1024;
export const MAP_CREDIT = 'Street © OpenStreetMap contributors';

type At = Pick<Site, 'lat' | 'lon'>;
/** One question for all of it. The place is sent to 5 decimals (about a metre), as the building search does. */
export function streetQuery(site: At): string {
  const here = `${site.lat.toFixed(5)},${site.lon.toFixed(5)}`, near = `(around:${NEAR_M},${here})`, far = `(around:${FAR_M},${here})`;
  return `[out:json][timeout:${SECONDS}][maxsize:${BYTES}];(`
    + `way["building"]${far};relation["building"]["type"="multipolygon"]${far};`
    // Further out the town still has its streets and its green, or its houses would stand on blank ground.
    + `way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian)$"]${far};`
    + `way["leisure"="park"]${far};way["landuse"~"^(forest|grass|cemetery)$"]${far};way["natural"~"^(wood|water)$"]${far};`
    + `way["highway"]["area"!="yes"]${near};`
    + `way["leisure"~"^(park|garden|pitch|playground)$"]${near};way["landuse"~"^(grass|forest|meadow|village_green|recreation_ground|cemetery)$"]${near};way["natural"~"^(wood|scrub|water|bare_rock|grassland)$"]${near};`
    + `node["natural"="tree"]${near};node["highway"="street_lamp"]${near};node["highway"="crossing"]${near};node["amenity"~"^(bench|waste_basket|bicycle_parking)$"]${near};way["barrier"="hedge"]${near};`
    + ');out tags geom qt;';
}

type Tags = Record<string, string>;
type El = { type: 'way' | 'node' | 'relation'; id: number; tags: Tags; at: P2 | null; line: P2[]; rings: { outer: P2[]; holes: P2[][] } | null };
type LatLon = { lat: number; lon: number };
const isPlace = (v: unknown): v is LatLon => !!v && Number.isFinite((v as LatLon).lat) && Number.isFinite((v as LatLon).lon);
const r2 = (v: number) => Math.round(v * 100) / 100;

function elementsOf(body: unknown, site: At): El[] {
  const all = (body as { elements?: unknown } | null)?.elements, out: El[] = [];
  if (!Array.isArray(all)) return out;
  const p = (q: LatLon): P2 => { const [e, n] = toEnu(q.lat, q.lon, site); return [r2(e), r2(n)]; };
  for (const raw of all as Record<string, unknown>[]) {
    if (!raw || typeof raw !== 'object' || !['way', 'node', 'relation'].includes(raw.type as string)) continue;
    const tags: Tags = {}, el: El = { type: raw.type as El['type'], id: Number(raw.id) || 0, tags, at: null, line: [], rings: null };
    for (const [k, v] of Object.entries((raw.tags as object | undefined) ?? {})) if (typeof v === 'string') tags[k] = v;
    if (el.type === 'node') { if (!isPlace(raw)) continue; el.at = p(raw as LatLon); }
    else if (el.type === 'way') { if (!Array.isArray(raw.geometry) || !raw.geometry.every(isPlace)) continue; el.line = raw.geometry.map(p); }
    else {
      const members = Array.isArray(raw.members) ? (raw.members as { role?: unknown; geometry?: unknown }[]) : [];
      const ways = (role: string) => members.filter((m) => m?.role === role && Array.isArray(m.geometry) && m.geometry.every(isPlace)).map((m) => m.geometry as LatLon[]);
      const outer = joinRings(ways('outer')).map((r) => r.map(p)).sort((a, b) => size(b) - size(a))[0];
      if (!outer) continue;
      el.rings = { outer, holes: joinRings(ways('inner')).map((r) => r.map(p)).filter((h) => pointInRing(h[0]!, outer)) };
    }
    out.push(el);
  }
  return out;
}
const closed = (l: P2[]) => l.length > 3 && Math.hypot(l[0]![0] - l.at(-1)![0], l[0]![1] - l.at(-1)![1]) < 0.05;
function size(r: readonly P2[]): number { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); }
const middle = (r: readonly P2[]): P2 => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
const pick = <T>(all: readonly T[], v: number): T => all[Math.min(all.length - 1, Math.floor(v * all.length))]!;

// ---------- streets ----------

/** The carriageway's width and its lanes by kind of street, where the map gives none. 0: no cars, only people. */
const ROADS: Record<string, [width: number, walk: number]> = {
  motorway: [15, 0], trunk: [14, 2.5], primary: [13, 3.2], secondary: [11, 3], tertiary: [9, 2.8], unclassified: [7, 2.2], residential: [8, 2.4], living_street: [6, 1.6], service: [4, 0], pedestrian: [6, 0], busway: [7, 0],
  motorway_link: [7, 0], trunk_link: [6, 0], primary_link: [6, 1.5], secondary_link: [6, 1.5], tertiary_link: [6, 1.5], road: [7, 2],
};
const PATHS: Record<string, number> = { footway: 1.8, path: 1.4, cycleway: 2.2, steps: 1.8, track: 2.6, bridleway: 1.8 };
const PAVING: Record<string, Paving> = { sett: 'setts', cobblestone: 'setts', unhewn_cobblestone: 'setts', paving_stones: 'slabs', concrete: 'slabs', 'concrete:plates': 'slabs', gravel: 'gravel', fine_gravel: 'gravel', compacted: 'gravel', dirt: 'gravel', ground: 'gravel', earth: 'gravel', sand: 'gravel', unpaved: 'gravel', pebblestone: 'gravel', wood: 'slabs' };
/** Under or over the street: not on it. */
const elsewhere = (t: Tags) => t.tunnel === 'yes' || t.tunnel === 'building_passage' || t.covered === 'yes' || Number(t.layer) < 0 || t.indoor === 'yes';

function streetOf(el: El): StreetLine | null {
  const kind = el.tags.highway!, road = ROADS[kind], path = PATHS[kind];
  if ((!road && !path) || elsewhere(el.tags) || el.line.length < 2) return null;
  const own = osmNumber(el.tags.width), lanes = osmNumber(el.tags.lanes);
  if (!road) {
    // A pavement drawn as a line of its own is already there, next to its street.
    if (el.tags.footway === 'sidewalk' || el.tags.footway === 'crossing') return null;
    return { line: el.line, width: Math.min(5, own ?? path!), pavement: [0, 0], paving: PAVING[el.tags.surface ?? ''] ?? (kind === 'cycleway' ? 'asphalt' : 'gravel'), lanes: false };
  }
  const width = Math.min(24, Math.max(3, own ?? (lanes && lanes > 2 ? lanes * 3.2 + 1.5 : road[0]))), walk = el.tags.sidewalk ?? el.tags['sidewalk:both'], flat = kind === 'pedestrian';
  const left = walk === 'no' || walk === 'none' || walk === 'right' ? 0 : road[1], right = walk === 'no' || walk === 'none' || walk === 'left' ? 0 : road[1];
  return { line: el.line, width, pavement: [left, right], paving: flat ? PAVING[el.tags.surface ?? ''] ?? 'slabs' : PAVING[el.tags.surface ?? ''] === 'setts' ? 'setts' : 'asphalt', lanes: width >= 9 || lanes === 2 && width >= 7.5 };
}

// ---------- houses ----------

const PLASTER = ['#e4ddd0', '#d8c9ac', '#cfae9b', '#b2b3a3', '#b9b5ad', '#d3ba8a', '#c7a57c', '#dcd2bf', '#c9bd9f', '#d6c3a6', '#ebe6da', '#a8957a', '#c08a3e', '#a4b392', '#98806a', '#b26a4a'] as const, BRICK = ['#8a6153', '#7b5a4f', '#9c7763', '#6e5850'] as const, STONE = ['#b5aea1', '#c3bcae', '#a9a59c'] as const;
const NAMED: Record<string, string> = { white: '#e6e2d8', black: '#3a3a3a', grey: '#a5a5a2', gray: '#a5a5a2', red: '#8f5146', brown: '#80604c', yellow: '#d9bd82', beige: '#d8c9ac', orange: '#c48a5c', green: '#93a08a', blue: '#8d9dac', pink: '#d3b0a4' };
/** A colour from the map, calmed: nobody's house is pure red. */
function colourOf(v: string | undefined): string | null {
  if (!v) return null;
  const word = v.trim().toLowerCase().replace(/^(light|dark)_?/, ''), named = Object.hasOwn(NAMED, word) ? NAMED[word] : undefined, m = /^#?([0-9a-f]{6})$/i.exec(v.trim()) ?? /^#([0-9a-f]{3})$/i.exec(v.trim());
  const hex = named ?? (m ? `#${m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!}` : null);
  if (!hex) return null;
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), g = (c[0]! + c[1]! + c[2]!) / 3;
  return '#' + c.map((x) => Math.round(Math.min(232, Math.max(40, g + (x - g) * 0.7))).toString(16).padStart(2, '0')).join('');
}
const SMALL = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'farm', 'cabin', 'villa']), SHEDS = new Set(['garage', 'garages', 'shed', 'hut', 'carport', 'greenhouse', 'roof', 'kiosk', 'service', 'transformer_tower']);
const WORK = new Set(['office', 'commercial', 'industrial', 'warehouse', 'retail', 'supermarket', 'hospital', 'school', 'university', 'public', 'civic', 'government', 'parking', 'train_station', 'sports_hall', 'hotel']);

function houseOf(el: El, outline: P2[], holes: P2[][], usual: number, busy: boolean): StreetHouse {
  const t = el.tags, area = size(outline), kind = t.building!, c = (k: number) => hash32(el.id, k, 4099) / 0x100000000, small = SMALL.has(kind) || (kind === 'yes' && area < 190 && usual <= 3), shed = SHEDS.has(kind) || area < 28;
  const levels = osmNumber(t['building:levels']), said = osmNumber(t.height), attic = osmNumber(t['roof:levels']) ?? 0, shape = t['roof:shape'];
  const floors = Math.max(1, Math.round(levels ?? (said ? Math.max(1, (said - 1) / 3.2) : shed ? 1 : small ? 1 + (c(0) < 0.7 ? 1 : 0) : usual)));
  const modern = !small && (shape === 'flat' || WORK.has(kind) || (!shape && c(1) < 0.24)), ground = shed ? 2.4 : small ? 2.8 : modern ? 3.6 : 3.8, each = small ? 2.7 : modern ? 3.1 : 3.2;
  const roofKind = shed || shape === 'flat' || (modern && !shape) ? 'flat' : shape === 'mansard' ? 'mansard' : shape === 'gabled' ? 'pitched' : shape === 'hipped' || shape === 'pyramidal' || shape === 'half-hipped' ? 'hipped' : small ? (c(5) < 0.75 ? 'pitched' : 'hipped') : pick(['pitched', 'mansard', 'hipped', 'pitched'] as const, c(5));
  const rise = roofKind === 'flat' ? 0.5 : Math.min(9, osmNumber(t['roof:height']) ?? (attic ? attic * 2.8 : small ? 2.8 + c(8) : 3.2 + 1.5 * c(8))), walls = said && said > rise + 2 ? said - rise : ground + (floors - 1) * each + (shed ? 0.2 : 0.6);
  const look = /brick/.test(t['building:material'] ?? '') ? 'brick' : /stone|concrete/.test(t['building:material'] ?? '') ? 'stone' : modern ? pick(['plaster', 'brick', 'stone'] as const, c(2)) : c(2) < 0.74 ? 'plaster' : c(2) < 0.93 ? 'brick' : 'stone';
  const cover = roofKind === 'flat' ? 'felt' : /tile/.test(t['roof:material'] ?? '') ? 'clay' : /metal|copper|zinc|tin/.test(t['roof:material'] ?? '') ? 'seam' : small ? (c(6) < 0.7 ? 'clay' : 'felt') : c(6) < 0.62 ? 'seam' : 'clay';
  return {
    outline, holes, base: null, eaves: r2(walls),
    roof: { kind: roofKind, top: r2(walls + rise), look: cover, ridge: null, color: colourOf(t['roof:colour']) ?? (cover === 'clay' ? pick(['#7f5b4c', '#5f4136', '#96593f', '#8a6452'], c(9)) : cover === 'seam' ? pick(['#5d6468', '#33383c', '#93a0a6', '#6f7679', '#a3b8ab', '#6e3a2d'], c(9)) : pick(['#6c6f70', '#a89f90', '#4b4e51', '#8b877e'], c(9))) },
    wall: { look, color: colourOf(t['building:colour']) ?? pick(look === 'plaster' ? PLASTER : look === 'brick' ? BRICK : STONE, c(10)) },
    windows: { style: modern ? pick(['broad', 'one'] as const, c(7)) : pick(['cross', 'cross', 'two', 'two'] as const, c(7)), floors: shed ? 0 : floors, ground, bay: modern ? 3.2 + 0.8 * c(11) : 2.6 + 0.7 * c(11), width: modern ? 2.2 : 1.1 + 0.25 * c(12), height: modern ? 1.45 : small ? 1.3 : 1.6 + 0.25 * c(13), frame: modern ? '#2f3336' : pick(['#ece6d8', '#e4e0d6', '#5a3a26', '#3f4d44', '#f0ede6'], c(14)) },
    shops: !shed && !small && (!!t.shop || kind === 'retail' || (busy && c(15) < 0.6)),
  };
}

// ---------- all of it ----------

const GREEN: Record<string, AreaKind> = { park: 'grass', garden: 'grass', pitch: 'grass', playground: 'gravel', grass: 'grass', forest: 'grass', meadow: 'grass', village_green: 'grass', recreation_ground: 'grass', cemetery: 'grass', wood: 'grass', scrub: 'grass', water: 'water', bare_rock: 'rock', grassland: 'grass' };
const onLine = (line: readonly P2[], step: number, from: number, put: (p: P2, way: number, k: number) => void) => {
  let next = from, run = 0, k = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!, b = line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (; l > 0 && next < run + l; next += step) { const t = (next - run) / l; put([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], Math.atan2(b[0] - a[0], b[1] - a[1]), k++); }
    run += l;
  }
};
const toLine = (line: readonly P2[], p: P2): { d: number; way: number } => {
  let best = Infinity, way = 0;
  for (let i = 0; i + 1 < line.length; i++) { const a = line[i]!, b = line[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); if (d < best) { best = d; way = Math.atan2(dx, dy); } }
  return { d: best, way };
};
const DEG = 180 / Math.PI;

/**
 * The map's answer as a street, not checked yet (lib/street-spec.ts `readStreet` does that). `home`: the outline of the
 * home's own building in metres east and north, with how high it stands. Null when the map knows no street there.
 */
export function streetFromMap(body: unknown, site: At, home: { outline: P2[]; holes: P2[][]; top: number; osmId?: string }): StreetSpec | null {
  const all = elementsOf(body, site), streets: StreetLine[] = [], areas: StreetArea[] = [], houses: StreetHouse[] = [], far: FarBlock[] = [], trees: StreetTree[] = [], lamps: StreetLamp[] = [], cars: StreetCar[] = [], things: StreetThing[] = [], crossings: StreetSpec['crossings'] = [];
  for (const el of all) if (el.type === 'way' && el.tags.highway) { const s = streetOf(el); if (s) streets.push(s); }
  if (!streets.length) return null;
  const roads = streets.filter((s) => s.paving === 'asphalt' || s.paving === 'setts' ? s.width >= 5 : false);
  const chance = (p: P2, k: number) => hash32(Math.round(p[0] * 10), Math.round(p[1] * 10), k) / 0x100000000;

  // ---- houses
  const blocks = all.filter((e) => e.tags.building && e.tags.building !== 'no' && !(Number(e.tags.layer) < 0)).map((e) => { const ring = e.rings?.outer ?? e.line, open = closed(ring) ? ring.slice(0, -1) : ring; return { e, ring: open, holes: (e.rings?.holes ?? []).map((h) => (closed(h) ? h.slice(0, -1) : h)), at: middle(open) }; }).filter((b) => b.ring.length >= 3 && size(b.ring) >= 8);
  const isHome = (b: (typeof blocks)[number]) => `${b.e.type}/${b.e.id}` === home.osmId || pointInRing(b.at, home.outline) || (pointInRing(middle(home.outline), b.ring) && !b.holes.some((h) => pointInRing(middle(home.outline), h)));
  const known = blocks.map((b) => osmNumber(b.e.tags['building:levels'])).filter((n): n is number => n !== null && n > 0).sort((a, b) => a - b), usual = known.length > 4 ? known[known.length >> 1]! : Math.max(1, Math.round((home.top - 1) / 3.2));
  const busy = roads.filter((s) => s.width >= 9);
  for (const b of blocks) {
    if (isHome(b)) continue;
    if (Math.hypot(...b.at) < NEAR_M) { houses.push(houseOf(b.e, b.ring, b.holes, usual, busy.some((s) => toLine(s.line, b.at).d < s.width / 2 + 18))); continue; }
    const h = houseOf(b.e, b.ring, [], usual, false);
    if (size(b.ring) > 40) for (const ring of wings(b.ring, b.holes)) far.push({ ring, base: 0, top: h.roof.kind === 'flat' ? h.eaves : r2((h.eaves + h.roof.top) / 2) });
  }
  skyline(far);
  const solid = [...houses.map((h) => h.outline), home.outline], built = (p: P2) => solid.some((r) => pointInRing(p, r));

  // ---- green, water, single trees
  for (const el of all) {
    const t = el.tags, kind = GREEN[t.leisure ?? ''] ?? GREEN[t.landuse ?? ''] ?? GREEN[t.natural ?? ''];
    if (kind && el.type === 'way' && closed(el.line)) {
      areas.push({ ring: el.line.slice(0, -1), kind });
      // A wood or a park with no tree on the map still has trees.
      const thick = t.landuse === 'forest' || t.natural === 'wood' ? 90 : t.leisure === 'park' || t.landuse === 'cemetery' ? 330 : 0;
      if (thick) for (let k = 0, want = Math.min(160, size(el.line) / thick), box = boxOf(el.line); k < want; k++) { const c = (q: number) => hash32(el.id, k, q) / 0x100000000, p: P2 = [box[0] + (box[2] - box[0]) * c(1), box[1] + (box[3] - box[1]) * c(2)]; if (pointInRing(p, el.line) && !built(p) && streets.every((s) => toLine(s.line, p).d > s.width / 2 + 1)) trees.push({ at: p, kind: c(3) < 0.8 ? 'lime' : 'pine', height: 9 + 7 * c(4), crown: 2.8 + 1.7 * c(5) }); }
    }
    if (el.type === 'node' && t.natural === 'tree') { const needle = t.leaf_type === 'needleleaved', tall = osmNumber(t.height) ?? (6 + 8 * chance(el.at!, 1)), wide = osmNumber(t.diameter_crown); trees.push({ at: el.at!, height: tall, crown: wide ? wide / 2 : needle ? tall * 0.16 : Math.max(1.6, tall * 0.29), kind: needle ? 'pine' : tall < 7 ? 'cherry' : 'lime' }); }
    if (el.type === 'node' && t.highway === 'street_lamp') lamps.push(lampAt(el.at!, streets, osmNumber(t.height), t.support ?? t.lamp_mount ?? ''));
    if (el.type === 'node' && t.highway === 'crossing' && t.crossing !== 'unmarked') { const near = roads.map((s) => ({ s, ...toLine(s.line, el.at!) })).sort((a, b) => a.d - b.d)[0]; if (near && near.d < 3) crossings.push({ at: el.at!, length: near.s.width - 0.6, width: 3, angle: near.way * DEG + 90 }); }
    if (el.type === 'node' && t.amenity) things.push({ at: el.at!, angle: Number(t.direction) || 360 * chance(el.at!, 2), kind: t.amenity === 'bench' ? 'bench' : t.amenity === 'waste_basket' ? 'bin' : 'stand' });
    if (el.type === 'way' && t.barrier === 'hedge') onLine(el.line, 2.2, 1.1, (p, way) => things.push({ at: p, angle: way * DEG + 90, kind: 'hedge' }));
  }

  yards(houses, streets, areas, trees, things, solid);

  // ---- along the kerb: parked cars, and lamps where the map has none
  const crossed = (p: P2, own: StreetLine, room: number) => roads.some((s) => s !== own && toLine(s.line, p).d < s.width / 2 + room) || crossings.some((z) => Math.hypot(z.at[0] - p[0], z.at[1] - p[1]) < 5);
  const noLamps = lamps.length < 4;
  roads.forEach((s) => {
    const at = (p: P2, way: number, off: number): P2 => [r2(p[0] + Math.cos(way) * off), r2(p[1] - Math.sin(way) * off)];
    if (s.width >= 6.5 && s.width < 14) for (const side of s.width >= 8.5 ? [1, -1] : [1]) onLine(s.line, 5.8, 4 + side, (p, way) => {
      const q = at(p, way, side * (s.width / 2 - 1.12)), c = (k: number) => chance(q, k);
      if (Math.hypot(...q) > 230 || c(1) > 0.66 || crossed(q, s, 5)) return;
      cars.push({ at: q, angle: way * DEG + (side < 0 ? 180 : 0) + (c(2) - 0.5) * 2, kind: pick(['estate', 'estate', 'hatch', 'hatch', 'suv', 'van'] as const, c(3)), color: carColor(c(4), cars) });
    });
    if (noLamps) onLine(s.line, 27, 9, (p, way, k) => { const side = k % 2 ? 1 : -1, q = at(p, way, side * (s.width / 2 - 0.35)); if (!crossed(q, s, 3)) lamps.push({ at: q, height: 7.5, kind: 'post', angle: way * DEG - side * 90 }); });
  });
  return { v: 1, credits: [MAP_CREDIT], latitude: Math.round(site.lat), ground: [], streets, areas: nearAreas(areas), crossings, home: { outline: home.outline, holes: home.holes, top: home.top, yard: [] }, houses, far, trees, lamps, cars, things, photos: [] };
}
function boxOf(r: readonly P2[]): [number, number, number, number] { return [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))]; }
/**
 * A block round a courtyard far away, as its wings: far blocks are drawn from one ring, and a ring alone would roof the
 * yard over. One quad along each long side of the outline, as deep as the yard is away from it.
 */
function wings(ring: P2[], holes: P2[][]): P2[][] {
  if (!holes.length) return [ring];
  const out: P2[][] = [], inner = holes.flat(), turn = signed(ring) > 0 ? 1 : -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 8) continue;
    const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, nx = -uy * turn, ny = ux * turn;
    let deep = 14;
    for (const q of inner) { const t = (q[0] - a[0]) * ux + (q[1] - a[1]) * uy, d = (q[0] - a[0]) * nx + (q[1] - a[1]) * ny; if (d > 3 && d < deep && t > -2 && t < l + 2) deep = d; }
    // It stops short of the next wing, or two roofs would lie in each other.
    const at = (t: number, d: number): P2 => [r2(a[0] + ux * t + nx * d), r2(a[1] + uy * t + ny * d)], cut = Math.min(deep, l / 3);
    out.push([at(0, 0), at(l - cut, 0), at(l - cut, deep), at(0, deep)]);
  }
  return out.length ? out : [ring];
}
const signed = (r: readonly P2[]) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]!; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

/**
 * The map is asked for FAR_M round the home, and from high up one sees further. Past that the town goes on by a rule:
 * the blocks of the outer part, mirrored over the rim (370..670 m to 730..1030 m). Not further: blocks out there stood
 * alone in the haze, like things in the air. Nothing where there were none.
 */
function skyline(far: FarBlock[]): void {
  if (far.length < 40) return;
  for (const b of [...far]) {
    const at = middle(b.ring), r = Math.hypot(...at);
    if (r < 370 || r >= 670 || far.length >= STREET_MAX.far) continue;
    const k = (2 * FAR_M - r) / r - 1;
    far.push({ ...b, ring: b.ring.map((p): P2 => [r2(p[0] + at[0] * k), r2(p[1] + at[1] * k)]) });
  }
}

/** More green and water than a street may hold: the nearest stay, in the order they are painted. */
function nearAreas(areas: StreetArea[]): StreetArea[] {
  if (areas.length <= STREET_MAX.areas) return areas;
  const off = new Map(areas.map((a) => [a, pointInRing([0, 0], a.ring) ? 0 : Math.min(...a.ring.map((p) => Math.hypot(...p)))]));
  const kept = new Set([...areas].sort((a, b) => off.get(a)! - off.get(b)!).slice(0, STREET_MAX.areas));
  return areas.filter((a) => kept.has(a));
}

/** How far out open ground is given a lawn and trees, and on what grid it is looked for, metres. */
const YARD_M = 180, YARD_STEP = 14;
/**
 * The map seldom says what grows in a yard: from high up it would be one blank sheet. Courtyards the map names as holes,
 * and every other open spot between the houses, get a patch of grass with an uneven edge, a tree or two (evergreens
 * among them, so a yard has something to it in winter) and here and there a hedge.
 */
function yards(houses: readonly StreetHouse[], streets: readonly StreetLine[], areas: StreetArea[], trees: StreetTree[], things: StreetThing[], solid: readonly P2[][]): void {
  const taken = areas.map((a) => a.ring), lawns = areas.filter((a) => a.kind === 'grass').map((a) => a.ring), rings = solid.map((r) => [...r, r[0]!]);
  const chance = (p: P2, k: number) => hash32(Math.round(p[0] * 10), Math.round(p[1] * 10), k) / 0x100000000;
  const lawn = (p: P2, radius: number, lay: boolean) => {
    const c = (k: number) => chance(p, k);
    if (lay) {
      areas.push({ kind: 'grass', ring: Array.from({ length: 14 }, (_, i): P2 => { const w = (i / 14) * Math.PI * 2, r = radius * (0.9 + 0.2 * Math.sin(2 * w + 7 * c(20)) + 0.1 * Math.sin(3 * w + 7 * c(21)) + 0.08 * c(22 + i)); return [r2(p[0] + Math.cos(w) * r), r2(p[1] + Math.sin(w) * r)]; }) });
      if (c(40) < 0.35) things.push({ at: [r2(p[0]), r2(p[1] + radius * 0.5)], angle: Math.round(c(41) * 180), kind: 'hedge', row: 3 });
    }
    for (let k = 0; k < 2; k++) if (c(k) < 0.6) trees.push({ at: [r2(p[0] + (c(k + 2) - 0.5) * radius), r2(p[1] + (c(k + 4) - 0.5) * radius)], kind: c(k + 6) < 0.5 ? 'lime' : c(k + 6) < 0.6 ? 'cherry' : 'pine', height: r2(5 + 5 * c(k + 8)), crown: r2(1.8 + 1.4 * c(k + 10)) });
  };
  const open = (p: P2, room: number, free = true) => !solid.some((r) => pointInRing(p, r)) && !(free && taken.some((r) => pointInRing(p, r))) && rings.every((r) => toLine(r, p).d > room) && streets.every((s) => toLine(s.line, p).d > s.width / 2 + Math.max(...s.pavement) + 1.5);
  // Nearest first, so what there is no room for is the furthest.
  const spots: P2[] = [];
  for (const h of houses) for (const hole of h.holes) { const at = middle(hole), r = Math.sqrt(size(hole) / Math.PI) - 3; if (r > 2 && Math.hypot(...at) < YARD_M) spots.push(at); }
  const holes = spots.length;
  for (let n = -YARD_M; n <= YARD_M; n += YARD_STEP) for (let e = -YARD_M; e <= YARD_M; e += YARD_STEP) if (Math.hypot(e, n) < YARD_M) spots.push([e + (chance([e, n], 50) - 0.5) * 9, n + (chance([e, n], 51) - 0.5) * 9]);
  // Only among houses: the open fields round a lone house stay as the map has them.
  const among = (p: P2) => rings.reduce((k, r) => k + (toLine(r, p).d < 40 ? 1 : 0), 0) >= 2;
  spots.map((p, i) => ({ p, hole: i < holes })).sort((a, b) => Math.hypot(...a.p) - Math.hypot(...b.p)).forEach(({ p, hole }) => {
    if (hole || (open(p, 5) && among(p))) lawn(p, hole ? 7 : 5 + 3 * chance(p, 52), true);
    // A lawn the map has among the houses gets its trees too, but no second lawn.
    else if (lawns.some((r) => pointInRing(p, r)) && open(p, 5, false) && among(p)) lawn(p, 5, false);
  });
}

/** A lamp on the map says where it stands; which way its arm looks comes from the street next to it. */
function lampAt(at: P2, streets: readonly StreetLine[], height: number | null, how: string): StreetLamp {
  let best = Infinity, arm = 0, road = false;
  for (const s of streets) for (let i = 0; i + 1 < s.line.length; i++) {
    const a = s.line[i]!, b = s.line[i + 1]!, dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((at[0] - a[0]) * dx + (at[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))), x = a[0] + t * dx - at[0], y = a[1] + t * dy - at[1], d = Math.hypot(x, y) - s.width / 2;
    if (d < best) { best = d; arm = d + s.width / 2 < 1 ? Math.atan2(dy, -dx) : Math.atan2(x, y); road = s.width >= 5; }
  }
  const kind = /catenary|suspended|wire/.test(how) || (road && best < -2.2) ? 'wire' : road && best < 5 ? 'post' : 'park';
  return { at, height: height && height > 2 ? height : kind === 'park' ? 4 : 8, kind, angle: arm * DEG };
}

/** Asks the map. Throws BuildingSearchError when it cannot. Only the question goes out: no cookies, no sign-in. */
export async function askMap(site: At, opts: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<unknown> {
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(OVERPASS, { method: 'POST', body: new URLSearchParams({ data: streetQuery(site) }), credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin', signal: opts.signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new BuildingSearchError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed');
  }
  if (!res.ok) throw new BuildingSearchError('failed');
  try { return await res.json(); } catch { throw new BuildingSearchError('failed'); }
}
