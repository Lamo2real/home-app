/** The street as data (docs/STREET.md "The format"): what gets in, what stays out, and where it stands. */
import { describe, expect, it } from 'vitest';
import { demoStreet } from '../src/engine/street/demo';
import { planToEnu } from '../src/lib/building';
import { area2, fitStreet, floorsFor, groundAt, groundWeather, moveStreet, ownHouses, parseStreet, readStreet, seasonOf, STREET_MAX, StreetSpecError, type HeightGrid, type P2, type StreetSpec } from '../src/lib/street-spec';
import { DEMO_BUILDING, DEMO_SITE } from '../src/providers/demo';

const box = (e: number, n: number, w = 10, d = 10): P2[] => [[e, n], [e + w, n], [e + w, n + d], [e, n + d]];
const read = (o: object) => readStreet({ v: 1, ...o });
const code = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof StreetSpecError ? e.code : String(e); } return 'no error'; };

describe('reading a street', () => {
  it('says no to what is no street, to one from a newer Lumen and to one that is far too big', () => {
    for (const raw of [null, 7, 'street', [], {}, { v: 'one' }, { v: 0 }]) expect(code(() => readStreet(raw))).toBe('not_a_street');
    expect(code(() => readStreet({ v: 2 }))).toBe('newer_version');
    expect(code(() => parseStreet('{"v":1'))).toBe('not_a_street');
    expect(code(() => parseStreet(' '.repeat(STREET_MAX.bytes + 1)))).toBe('too_big');
  });

  it('fills an empty street with nothing, so the engine never meets a missing list', () => {
    const { spec, lost } = read({});
    expect(lost).toBe(0);
    for (const k of ['ground', 'streets', 'areas', 'crossings', 'houses', 'far', 'trees', 'lamps', 'cars', 'things', 'photos', 'credits'] as const) expect(spec[k]).toEqual([]);
    expect(spec.home).toBeNull();
  });

  it('leaves out only what is broken, and counts it', () => {
    const { spec, lost } = read({
      trees: [{ at: [1, 2] }, { at: [NaN, 2] }, { at: [1] }, null, 'tree', { at: [1e9, 0] }],
      houses: [{ outline: box(0, 20), eaves: 12 }, { outline: [[0, 0], [10, 0], [20, 0]], eaves: 12 }, { outline: box(0, 40), eaves: Infinity }, { outline: box(0, 40) }],
      things: [{ at: [0, 0], kind: 'bench' }, { at: [0, 0], kind: 'dragon' }],
      ground: [{ x: 0, y: 0, cell: 5, cols: 2, rows: 2, cm: [0, 0, 0] }, { x: 0, y: 0, cell: 5, cols: 2, rows: 2, cm: [0, 0, 0, 'high'] }, { x: 0, y: 0, cell: 5, cols: 2, rows: 2, cm: [0, 0, 0, 100] }],
    });
    expect([spec.trees.length, spec.houses.length, spec.things.length, spec.ground.length]).toEqual([1, 1, 1, 1]);
    expect(lost).toBe(5 + 3 + 1 + 2);
  });

  it('holds every number inside its limits and every word to the ones it knows', () => {
    const { spec } = read({
      latitude: 999, streets: [{ line: [[0, 0], [50, 0]], width: 900, pavement: [-3, 'wide'], paving: 'lava' }],
      houses: [{ outline: box(0, 20), eaves: 12, roof: { kind: 'dome', top: 2, color: 'red' }, wall: { color: '#ABCDEF' }, windows: { floors: 1e9, bay: 0, width: -1, height: NaN } }],
      cars: [{ at: [0, 0], angle: -90, color: 'url(x)' }], lamps: [{ at: [0, 0], height: 1000, angle: 725 }],
    });
    expect(spec.latitude).toBe(90);
    expect(spec.streets[0]).toMatchObject({ width: 40, pavement: [0, 0], paving: 'asphalt', lanes: false });
    expect(spec.houses[0]).toMatchObject({ roof: { kind: 'flat', top: 12, color: '#6b6f73' }, wall: { look: 'plaster', color: '#abcdef' }, windows: { floors: 60, bay: 1.4, width: 0.4, height: 1.7 } });
    expect(spec.cars[0]).toMatchObject({ angle: 270, color: '#8c9196', kind: 'estate' });
    expect(spec.lamps[0]).toMatchObject({ height: 20, angle: 5 });
  });

  it('turns every outline the same way round and drops a repeated last corner', () => {
    const clockwise = [...box(0, 20)].reverse(), { spec } = read({ houses: [{ outline: [...clockwise, clockwise[0]], eaves: 9, holes: [[...box(3, 23, 3, 3)].reverse()] }] });
    expect(spec.houses[0]!.outline).toHaveLength(4);
    expect(area2(spec.houses[0]!.outline)).toBeCloseTo(200);
    expect(area2(spec.houses[0]!.holes[0]!)).toBeCloseTo(18);
  });

  it('keeps the nearest when there is too much, and never more than its limits', () => {
    const n = STREET_MAX.trees + 50, { spec, lost } = read({ trees: Array.from({ length: n }, (_, i) => ({ at: [n - i, 0] })) });
    expect(spec.trees).toHaveLength(STREET_MAX.trees);
    expect(lost).toBe(50);
    expect(Math.max(...spec.trees.map((t) => t.at[0]))).toBe(STREET_MAX.trees);
    expect(read({ houses: [{ outline: Array.from({ length: 500 }, (_, i): P2 => [Math.cos(i / 80) * 20, Math.sin(i / 80) * 20]), eaves: 9 }] }).spec.houses[0]!.outline.length).toBeLessThanOrEqual(STREET_MAX.points);
  });

  it('stands a tower whose ground is not known on the street’s own ground, and still leaves out one without a top', () => {
    const hill = [{ x: -100, y: -100, cell: 100, cols: 3, rows: 3, cm: Array(9).fill(500) }], tower = { ring: box(300, 300), base: null, top: 90 };
    const { spec, lost } = read({ ground: hill, far: [tower, { ...tower, top: null }, { ...tower, base: 'low' }, { ...tower, base: undefined }] });
    expect(spec.far).toEqual([{ ring: box(300, 300), base: 5, top: 90 }]); expect(lost).toBe(3);
    expect(read({ far: [tower] }).spec.far[0]!.base).toBe(0);
  });

  it('opens photos from this site, this device and safe links only', () => {
    const at = { west: 0, east: 50, south: 0, north: 50 }, urls = ['/ground.jpg', 'blob:https://x/1', 'data:image/png;base64,AA', 'https://example.org/a.jpg', 'http://example.org/a.jpg', '//example.org/a.jpg', 'javascript:alert(1)', 'data:text/html,x', 'ground.jpg'];
    expect(read({ photos: urls.slice(0, 4).map((url) => ({ url, ...at })) }).spec.photos.map((p) => p.url)).toEqual(urls.slice(0, 4));
    expect(read({ photos: urls.slice(4).map((url) => ({ url, ...at })) }).spec.photos).toEqual([]);
    expect(read({ photos: [{ url: '/a.jpg', west: 50, east: 0, south: 0, north: 50 }] }).lost).toBe(1);
  });
});

describe('ground heights', () => {
  const coarse: HeightGrid = { x: -100, y: -100, cell: 100, cols: 3, rows: 3, cm: [0, 0, 0, 500, 500, 500, 1000, 1000, 1000] }, fine: HeightGrid = { x: -20, y: -20, cell: 4, cols: 11, rows: 11, cm: Array(121).fill(800) };
  it('are flat without any, run evenly between two points, and go on past the rim', () => {
    expect(groundAt([], 5, 5)).toBe(0);
    expect(groundAt([coarse], 0, 0)).toBeCloseTo(5);
    expect(groundAt([coarse], 40, 50)).toBeCloseTo(7.5);
    expect(groundAt([coarse], 0, 900)).toBeCloseTo(10);
  });
  it('make no step where the fine heights end', () => {
    expect(groundAt([fine, coarse], 0, 0)).toBeGreaterThan(7);
    let last = groundAt([fine, coarse], 0, 0);
    for (let x = 0; x <= 40; x += 0.25) { const h = groundAt([fine, coarse], x, 0); expect(Math.abs(h - last), `at ${x}`).toBeLessThan(0.06); last = h; }
    expect(last).toBeCloseTo(5);
  });
});

describe('seasons and weather', () => {
  it('trees are bare from November to March in the north, half a year later in the south, never at the equator', () => {
    expect([1, 3, 4, 5, 9, 10, 11, 12].map((m) => seasonOf(m, 48))).toEqual(['winter', 'winter', 'spring', 'summer', 'summer', 'autumn', 'winter', 'winter']);
    expect([seasonOf(7, -34), seasonOf(1, -34)]).toEqual(['winter', 'summer']);
    expect(seasonOf(1, 5)).toBe('summer');
  });
  it('rain wets the ground, snow lies on it, everything else leaves it dry', () => {
    expect(['rain', 'thunder', 'snow', 'clear', 'fog', 'overcast', null, undefined, 'new weather'].map((c) => groundWeather(c))).toEqual(['wet', 'wet', 'snow', 'dry', 'dry', 'dry', 'dry', 'dry', 'dry']);
  });
  it('counts the floors that fit under a roof', () => { expect([floorsFor(3), floorsFor(7), floorsFor(20)]).toEqual([1, 2, 6]); });
});

describe('where it stands', () => {
  const L: P2[] = [[0, 0], [20, 0], [20, 8], [9, 8], [9, 14], [0, 14]], home = (outline: P2[], yard: P2[][] = []) => read({ home: { outline, top: 20, yard: yard.map((o) => ({ outline: o, top: 9 })) }, houses: [{ outline: box(40, 0), eaves: 9 }] }).spec;
  const by = (r: readonly P2[], e: number, n: number): P2[] => r.map((p) => [p[0] + e, p[1] + n]);

  it('stays when its home is where the app has it, and moves when the app’s pin is somewhere else', () => {
    expect(fitStreet(home(L), L)).toEqual([0, 0]);
    const m = fitStreet(home(L), by(L, -7.3, 4.1))!;
    expect(m[0]).toBeCloseTo(-7.3); expect(m[1]).toBeCloseTo(4.1);
  });
  it('finds its home when the map tells only half of the house, or draws it a little differently', () => {
    const half: P2[] = [[0, 0], [9, 0], [9, 14], [0, 14]], m = fitStreet(home(L), by(half, 3, -2))!;
    expect(m[0]).toBeCloseTo(3); expect(m[1]).toBeCloseTo(-2);
    const rough: P2[] = [[0.1, -0.1], [20.1, 0.1], [19.9, 8.1], [9, 8], [9.1, 14], [-0.1, 13.9]], r = fitStreet(home(L), by(rough, 5, 5))!;
    expect(Math.hypot(r[0] - 5, r[1] - 5)).toBeLessThan(0.15);
  });
  it('says no to another building, and yes when the street names no home', () => {
    expect(fitStreet(home(L), box(0, 0, 60, 45))).toBeNull();
    expect(fitStreet(home(L), by(box(0, 0, 18, 12), 400, 0))).toBeNull();
    expect(fitStreet(read({}).spec, L)).toEqual([0, 0]);
  });
  it('is quick even with the most corners there may be', () => {
    const star = (r: number): P2[] => Array.from({ length: STREET_MAX.points }, (_, i): P2 => { const a = (i / STREET_MAX.points) * Math.PI * 2, q = i % 2 ? r : r * 0.8; return [Math.cos(a) * q, Math.sin(a) * q]; });
    const m = fitStreet(home(star(20)), by(star(20), 2, 1))!;
    expect(m[0]).toBeCloseTo(2); expect(m[1]).toBeCloseTo(1);
  });
  it('moves everything it holds, and nothing twice', () => {
    const s = readStreet(demoStreet()).spec, m = moveStreet({ ...s, photos: [{ url: '/a.jpg', west: 0, east: 9, south: 0, north: 9, turn: 0 }] }, [100, -50]), first = (o: StreetSpec) => ({ g: [o.ground[0]?.x, o.ground[0]?.y], s: o.streets[0]!.line[0], a: o.areas[0]!.ring[0], c: o.crossings[0]!.at, h: o.home!.outline[0], b: o.houses[0]!.outline[0], f: o.far[0]!.ring[0], t: o.trees[0]!.at, l: o.lamps[0]!.at, k: o.cars[0]!.at, i: o.things[0]!.at });
    const was = first(s), is = first(m);
    for (const k of Object.keys(was) as (keyof typeof was)[]) { if (was[k]![0] === undefined) continue; expect(is[k]![0]! - was[k]![0]!, k).toBeCloseTo(100); expect(is[k]![1]! - was[k]![1]!, k).toBeCloseTo(-50); }
    expect(m.photos[0]).toMatchObject({ west: 100, east: 109, south: -50, north: -41 });
    const ridge = s.houses.findIndex((h) => h.roof.ridge); if (ridge >= 0) expect(m.houses[ridge]!.roof.ridge![0][0] - s.houses[ridge]!.roof.ridge![0][0]).toBeCloseTo(100);
  });
  it('knows all houses that are the home’s own', () => {
    expect(ownHouses(home(L, [box(0, 30)])).map((h) => h.top)).toEqual([20, 9]);
    expect(ownHouses({ home: null })).toEqual([]);
  });
});

describe('the sample street', () => {
  const raw = demoStreet(), { spec, lost } = readStreet(raw);
  it('is whole: nothing in it is broken or too much', () => { expect(lost).toBe(0); expect(JSON.stringify(raw).length).toBeLessThan(STREET_MAX.bytes / 4); });
  it('is the same on every visit', () => { expect(JSON.stringify(demoStreet())).toBe(JSON.stringify(raw)); });
  it('is rich: houses, cars, trees and lamps enough for a town', () => {
    expect(spec.houses.length).toBeGreaterThan(200); expect(spec.cars.length).toBeGreaterThan(200); expect(spec.trees.length).toBeGreaterThan(150); expect(spec.lamps.length).toBeGreaterThan(100); expect(spec.far.length).toBeGreaterThan(500);
  });
  it('stands round the sample home’s own building', () => {
    expect(fitStreet(spec, DEMO_BUILDING.footprint.map((p) => planToEnu([p[0], p[1]], DEMO_SITE.northDeg, DEMO_BUILDING.origin)))).toEqual([0, 0]);
  });
  it('thanks nobody and shows no photo: all of it is made up', () => { expect(spec.credits).toEqual([]); expect(spec.photos).toEqual([]); });
  it('leaves the home’s own place free, all but the yard inside it', () => {
    const own = spec.home!.outline, x = own.map((p) => p[0]), y = own.map((p) => p[1]), inside = (p: P2) => p[0] > Math.min(...x) + 0.1 && p[0] < Math.max(...x) - 0.1 && p[1] > Math.min(...y) + 0.1 && p[1] < Math.max(...y) - 0.1;
    // In the yard everything keeps clear of the walls round it.
    const yard = spec.home!.holes[0]!, yx = yard.map((p) => p[0]), yy = yard.map((p) => p[1]), inYard = (p: P2) => p[0] > Math.min(...yx) + 0.3 && p[0] < Math.max(...yx) - 0.3 && p[1] > Math.min(...yy) + 0.3 && p[1] < Math.max(...yy) - 0.3;
    for (const o of [...spec.trees, ...spec.cars, ...spec.lamps, ...spec.things]) expect(inside(o.at) && !inYard(o.at), JSON.stringify(o)).toBe(false);
    expect(spec.trees.filter((t) => inYard(t.at)).length).toBeGreaterThan(5); expect(spec.things.filter((t) => inYard(t.at)).map((t) => t.kind)).toEqual(expect.arrayContaining(['table', 'bench', 'bike', 'bin'])); expect(spec.lamps.filter((l) => inYard(l.at))).toHaveLength(1);
    expect(spec.cars.some((c) => inYard(c.at))).toBe(false);
  });
});
