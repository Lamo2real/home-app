/** A street out of OpenStreetMap (docs/STREET.md "From the map"). Every answer here is made up; nothing asks the real map. */
import { describe, expect, it, vi } from 'vitest';
import { demoStreet } from '../src/engine/street/demo';
import { BuildingSearchError, fromEnu, OVERPASS, pointInRing, type P2 } from '../src/lib/building';
import { askMap, FAR_M, NEAR_M, streetFromMap, streetQuery } from '../src/lib/street-osm';
import { readStreet, STREET_MAX } from '../src/lib/street-spec';
import { mapAnswer, PRIVATE_WORDS } from './street-map';

const SITE = { lat: 48.123456789, lon: 11.5 }, own = demoStreet().home!, HOME = { outline: own.outline, holes: own.holes, top: 24, osmId: 'way/1' };
const made = () => streetFromMap(mapAnswer(SITE), SITE, HOME)!;
const ring = (p: P2[]) => [...p, p[0]!].map((q) => fromEnu(q, SITE)), box = (e: number, n: number, w = 14, d = 12): P2[] => [[e, n], [e + w, n], [e + w, n + d], [e, n + d]];
const road = { type: 'way', id: 5, tags: { highway: 'residential' }, geometry: [fromEnu([-60, -20], SITE), fromEnu([60, -20], SITE)] };
const one = (tags: object, at = box(40, 0)) => readStreet(streetFromMap({ elements: [road, { type: 'way', id: 77, tags, geometry: ring(at) }] }, SITE, HOME)).spec.houses[0]!;
const middle = (r: readonly P2[]): P2 => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];

describe('the question', () => {
  it('is one, small, within limits, and asks where things are, not who lives there', () => {
    const q = streetQuery(SITE);
    expect(q).toMatch(/^\[out:json\]\[timeout:25\]\[maxsize:\d+\];/);
    for (const m of q.matchAll(/around:(\d+),([\d.]+),([\d.]+)/g)) { expect([NEAR_M, FAR_M]).toContain(Number(m[1])); expect(m[2]).toBe('48.12346'); expect(m[3]).toBe('11.50000'); }
    expect(q).not.toMatch(/addr|name|phone|contact/);
  });
  it('goes out without cookies, and every "no" is told in the app’s own words', async () => {
    const good = vi.fn(async () => new Response('{"elements":[]}'));
    expect(await askMap(SITE, { fetch: good as unknown as typeof fetch })).toEqual({ elements: [] });
    const [url, init] = good.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(OVERPASS); expect(init).toMatchObject({ method: 'POST', credentials: 'omit' });
    for (const bad of [async () => new Response('busy', { status: 429 }), async () => new Response('<html>'), async () => { throw new TypeError('no net'); }]) await expect(askMap(SITE, { fetch: bad as unknown as typeof fetch })).rejects.toBeInstanceOf(BuildingSearchError);
    await expect(askMap(SITE, { fetch: (async () => { throw new DOMException('stop', 'AbortError'); }) as unknown as typeof fetch })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('the map’s answer as a street', () => {
  it('is a whole street that passes every check', () => {
    const raw = made(), { spec, lost } = readStreet(raw);
    // Nothing is broken; only what is over a limit is left out, and that is the furthest.
    expect(lost).toBe((['streets', 'areas', 'crossings', 'houses', 'far', 'trees', 'lamps', 'cars', 'things'] as const).reduce((n, k) => n + Math.max(0, raw[k].length - STREET_MAX[k]), 0));
    expect(lost).toBeLessThan(60);
    expect(spec.houses.length).toBeGreaterThan(150); expect(spec.far.length).toBeGreaterThan(100); expect(spec.streets.length).toBeGreaterThan(10); expect(spec.crossings.length).toBeGreaterThan(20);
    expect(spec.cars.length).toBeGreaterThan(80); expect(spec.lamps.length).toBeGreaterThan(40); expect(spec.trees.length).toBeGreaterThan(60); expect(spec.areas.length).toBeGreaterThan(20);
    expect(spec.credits).toEqual(['Street © OpenStreetMap contributors']);
  });
  it('keeps no name, address or number', () => { const text = JSON.stringify(made()); for (const w of PRIVATE_WORDS) expect(text).not.toContain(w); });
  it('is the same on every visit', () => { expect(JSON.stringify(made())).toBe(JSON.stringify(made())); });
  it('leaves the home’s own building out, by its number or by its place', () => {
    const inside = (s: ReturnType<typeof made>) => s.houses.filter((h) => pointInRing(middle(h.outline), HOME.outline) && !HOME.holes.some((r) => pointInRing(middle(h.outline), r)));
    expect(inside(made())).toEqual([]);
    expect(inside(streetFromMap(mapAnswer(SITE), SITE, { ...HOME, osmId: undefined })!)).toEqual([]);
  });
  it('parks cars at the kerb, clear of crossings, never in a house', () => {
    const s = made(), d = (p: P2, a: P2, b: P2) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
    for (const c of s.cars) {
      expect(s.houses.some((h) => pointInRing(c.at, h.outline)), JSON.stringify(c)).toBe(false);
      expect(Math.min(...s.crossings.map((z) => Math.hypot(z.at[0] - c.at[0], z.at[1] - c.at[1])))).toBeGreaterThanOrEqual(5);
      expect(s.streets.some((w) => w.line.some((_, i) => i > 0 && Math.abs(d(c.at, w.line[i - 1]!, w.line[i]!) - (w.width / 2 - 1.12)) < 0.1))).toBe(true);
    }
  });
  it('takes a word no colour has for none, whatever it is', () => {
    const tags = { building: 'yes', 'building:levels': '3' };
    for (const word of ['constructor', '__proto__', 'toString']) expect(one({ ...tags, 'building:colour': word, 'roof:colour': word }).wall.color, word).toBe(one(tags).wall.color);
  });
  it('believes what the map says about a house', () => {
    const h = one({ building: 'apartments', 'building:levels': '5', 'roof:shape': 'gabled', 'roof:material': 'roof_tiles', 'building:material': 'brick', 'building:colour': 'red', 'roof:levels': '1' });
    expect(h.windows.floors).toBe(5); expect(h.eaves).toBeGreaterThan(14); expect(h.eaves).toBeLessThan(19);
    expect(h.roof).toMatchObject({ kind: 'pitched', look: 'clay' }); expect(h.wall.look).toBe('brick');
    // Red, but as a wall is red.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.wall.color.slice(i, i + 2), 16)) as [number, number, number]; expect(r).toBeGreaterThan(g + 20); expect(r - Math.min(g, b)).toBeLessThan(70);
    expect(one({ building: 'yes', height: '30 m', 'roof:shape': 'flat' })).toMatchObject({ eaves: 29.5, roof: { kind: 'flat', top: 30 } });
  });
  it('fills in what the map does not say, by the size and kind of house', () => {
    expect(one({ building: 'garage' }, box(40, 0, 5, 6))).toMatchObject({ windows: { floors: 0 }, roof: { kind: 'flat' }, shops: false });
    const small = one({ building: 'house' }); expect(small.windows.floors).toBeLessThanOrEqual(2); expect(small.eaves).toBeLessThan(7);
  });
  it('knows no street under the ground, none twice for its pavements, and none at all where the map is empty', () => {
    const way = (tags: object) => streetFromMap({ elements: [road, { ...road, id: 6, tags }] }, SITE, HOME)!.streets.length;
    expect([way({ highway: 'primary', tunnel: 'yes' }), way({ highway: 'footway', footway: 'sidewalk' }), way({ highway: 'proposed' }), way({ highway: 'footway' })]).toEqual([1, 1, 1, 2]);
    for (const body of [null, {}, { elements: 'x' }, { elements: [] }, { elements: [null, 7, { type: 'way' }, { type: 'way', tags: { highway: 'residential' }, geometry: [{ lat: 'x' }] }] }]) expect(streetFromMap(body, SITE, HOME)).toBeNull();
  });
});

describe('the town far round (docs/STREET.md "Far away")', () => {
  const block = (e: number, n: number, w: number) => ({ outer: box(e, n, w, w), inner: box(e + 12, n + 12, w - 24, w - 24) });
  const court = (e: number, n: number, id: number) => { const b = block(e, n, 60); return { type: 'relation', id, tags: { type: 'multipolygon', building: 'apartments' }, members: [{ role: 'outer', geometry: ring(b.outer) }, { role: 'inner', geometry: ring(b.inner) }] }; };
  const town = (elements: object[]) => streetFromMap({ elements: [road, ...elements] }, SITE, HOME)!;

  it('asks for courtyard blocks, driving streets, parks, woods and water as far out as for houses', () => {
    const q = streetQuery(SITE);
    for (const what of ['relation["building"]["type"="multipolygon"]', 'way["leisure"="park"]', 'way["natural"~"^(wood|water)$"]', 'motorway|trunk']) expect(q.slice(q.indexOf(what)).match(/around:(\d+)/)![1], what).toBe(String(FAR_M));
  });
  it('builds a far courtyard block as its wings, so nothing roofs the yard over', () => {
    const s = town([court(400, 400, 9)]);
    expect(s.far).toHaveLength(4);
    for (const f of s.far) expect(pointInRing([430, 430], f.ring)).toBe(false);
  });
  it('goes on past what was asked for, by the blocks of the outer part, and not round a lone house', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ type: 'way', id: 100 + i, tags: { building: 'yes' }, geometry: ring(box(Math.cos(i) * (400 + i * 4), Math.sin(i) * (400 + i * 4))) }));
    const s = town(many);
    expect(s.far.length).toBeGreaterThan(60);
    expect(Math.max(...s.far.map((f) => Math.hypot(...middle(f.ring))))).toBeGreaterThan(900);
    expect(town(many.slice(0, 1)).far).toHaveLength(1);
  });
  it('gives a courtyard a lawn', () => {
    const s = town([court(40, 40, 9)]);
    expect(s.areas.some((a) => a.kind === 'grass' && pointInRing([70, 70], a.ring))).toBe(true);
  });
});
