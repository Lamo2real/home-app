/** The street as data (docs/STREET.md "The format"): what gets in, what stays out, and where it stands. */
import { describe, expect, it } from 'vitest';
import { demoStreet } from '../src/engine/street/demo';
import { planToEnu } from '../src/lib/building';
import { cleanSign } from '../src/lib/sign-text';
import { area2, fitStreet, floorsFor, groundAt, groundWeather, moveStreet, ownHouses, parseStreet, readStreet, seasonOf, STREET_MAX, StreetSpecError, wallAt, type HeightGrid, type P2, type StreetSpec } from '../src/lib/street-spec';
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

describe('shop fronts and signs', () => {
  // 20 m along the south and north, 10 m along the east and west. Its windows of the first floor begin 3.8 m up.
  const HOUSE = { outline: box(0, 20, 20, 10), eaves: 12 };
  const street = (fronts: unknown, house: object = {}) => read({ houses: [{ ...HOUSE, ...house, fronts }] });
  const fronts = (list: unknown, house: object = {}) => street(list, house).spec.houses[0]!.fronts ?? [];
  const one = (front: object, house: object = {}) => fronts([front], house)[0]!;
  const shop = (e: number, o: object = {}) => ({ kind: 'shop', at: [e, 20], ...o });
  const signs = (list: unknown[]) => one(shop(10, { signs: list })).signs;

  it('finds the nearest wall, and runs along it to the right as the street sees it', () => {
    const h = read({ houses: [{ ...HOUSE, holes: [box(5, 22, 10, 6)] }] }).spec.houses[0]!;
    expect(wallAt(h, [4, 19])).toEqual({ a: [0, 20], b: [20, 20], length: 20, along: 4, off: 1 });
    expect(wallAt(h, [21, 27])).toEqual({ a: [20, 20], b: [20, 30], length: 10, along: 7, off: 1 });
    // In the courtyard one looks south at its southern wall, so right is west.
    expect(wallAt(h, [7, 22.5])).toEqual({ a: [15, 22], b: [5, 22], length: 10, along: 8, off: 0.5 });
    expect(wallAt({ outline: [], holes: [] }, [0, 0])).toBeNull();
  });

  it('gives each kind its own size and look when the data says nothing', () => {
    const at = (kind: string) => one({ kind, at: [10, 20] });
    expect(['shop', 'gym', 'window', 'door', 'garage', 'gate'].map((k) => { const f = at(k); return [f.width, f.height, f.sill, f.lit, f.leaf, f.panes, f.trade]; })).toEqual([
      [4, 2.9, 0.4, 0.8, 'glass', 2, 'empty'], [4, 2.9, 0.4, 0.8, 'glass', 2, 'gym'], [1.3, 1.5, 1, 0.3, 'glass', 1, 'empty'],
      [1.2, 2.4, 0, 0.3, 'wood', 1, 'empty'], [2.6, 2.3, 0, 0.3, 'steel', 4, 'empty'], [3, 2.8, 0, 0.3, 'steel', 2, 'empty'],
    ]);
    expect(at('shop')).toEqual({ at: [10, 20], kind: 'shop', trade: 'empty', width: 4, height: 2.9, sill: 0.4, panes: 2, transom: null, frame: '#2e3236', clad: null, leaf: 'glass', leafColor: '#33383d', door: null, film: null, awning: null, lit: 0.8, warm: 3000, access: null, signs: [] });
    expect(one({ kind: 'window', at: [10, 20] }, { windows: { frame: '#123456' } }).frame).toBe('#123456');
  });

  it('holds every number of a front inside its limits and every word to the ones it knows', () => {
    const big = one(shop(10, { width: 90, height: 90, sill: 9, panes: 99, transom: 9, lit: 9, warm: 9e4, door: 9, film: { from: -1, to: 9, cover: 9, color: 'red' }, awning: { out: 9, drop: 9, color: 'x', stripe: '#AABBCC' }, access: { how: 'both', side: 'left', z: 9, color: '#000000' }, trade: 'casino', leaf: 'paper', frame: 'blue', clad: '#FF0000' }), { windows: { ground: 8 } });
    expect(big).toMatchObject({ width: 19.8, height: 6, sill: 1.6, panes: 12, transom: 1.5, lit: 1, warm: 6500, door: 1, trade: 'empty', leaf: 'glass', frame: '#2e3236', clad: '#ff0000' });
    expect(big.film).toEqual({ from: 0, to: 4, color: '#e6ecee', cover: 1 });
    expect(big.awning).toEqual({ color: '#8c3b32', stripe: '#aabbcc', out: 2.5, drop: 1.2 });
    expect(big.access).toEqual({ how: 'both', side: 'left', z: 1.6, color: '#000000' });
    const small = one(shop(10, { width: 0, height: 0, sill: -1, panes: 0, transom: 0, lit: -1, warm: 0, door: -1, awning: { out: 0, drop: 0 }, access: { how: 'code', z: 0 } }));
    expect(small).toMatchObject({ width: 0.7, height: 1.8, sill: 0, panes: 1, transom: 0.2, lit: 0, warm: 2200, door: 0, awning: { out: 0.4, drop: 0.1, stripe: null }, access: { side: 'right', z: 0.9 } });
    const odd = one(shop(10, { width: 'wide', height: NaN, transom: 'high', door: 'left', film: { from: 2, to: 1 }, awning: true, access: { how: 'face' }, lit: null }));
    expect(odd).toMatchObject({ width: 4, height: 2.9, transom: null, door: null, film: null, awning: null, access: null, lit: 0.8 });
    expect(one(shop(10, { film: { from: 1 } })).film).toBeNull();
    expect(one(shop(10, { access: {} })).access).toBeNull();
  });

  it('puts a front onto its wall, and narrows and slides one that would stick out', () => {
    expect(one({ kind: 'door', at: [6, 18.6] }).at).toEqual([6, 20]);
    expect(one({ kind: 'door', at: [6, 21] }).at).toEqual([6, 20]);
    expect(one(shop(0.3)).at).toEqual([2.1, 20]);
    expect(one(shop(19.9)).at).toEqual([17.9, 20]);
    const all = one({ kind: 'shop', at: [20, 25], width: 24 });
    expect([all.width, all.at]).toEqual([9.8, [20, 25]]);
    // Too far off every wall, or a wall too short to hold anything.
    expect(street([{ kind: 'door', at: [6, 18] }]).lost).toBe(1);
    expect(street([{ kind: 'door', at: [0.4, 20] }], { outline: [[0, 20], [0.8, 20], [0.8, 30], [0, 30]] })).toMatchObject({ lost: 1 });
  });

  it('puts a front onto a courtyard wall, and onto the wall of an outline drawn the other way round', () => {
    const court = one({ kind: 'door', at: [8, 22.4] }, { holes: [box(5, 22, 10, 6)] });
    expect(court.at).toEqual([8, 22]);
    const turned = one({ kind: 'door', at: [6, 19] }, { outline: [...box(0, 20, 20, 10)].reverse() });
    expect(turned.at).toEqual([6, 20]);
  });

  it('keeps the first of two that lie over each other by more than a hand', () => {
    const { spec, lost } = street([shop(4), shop(7.86), shop(11.6), { kind: 'door', at: [10, 30] }, { kind: 'door', at: [20, 25] }]);
    expect(spec.houses[0]!.fronts!.map((f) => f.at)).toEqual([[4, 20], [7.86, 20], [10, 30], [20, 25]]);
    expect(lost).toBe(1);
  });

  it('ends every opening under the windows of the first floor and under the roof', () => {
    const low = { windows: { ground: 2.6 } };
    expect(one(shop(10), low)).toMatchObject({ height: 2, sill: 0.4 });
    expect(one(shop(10, { sill: 1.2 }), low)).toMatchObject({ height: 1.8, sill: 0.6 });
    expect(one({ kind: 'window', at: [10, 20] }, low)).toMatchObject({ height: 1.4, sill: 1 });
    expect(one({ kind: 'garage', at: [10, 20] }, { eaves: 2.4 })).toMatchObject({ height: 2.2, sill: 0 });
    expect(street([{ kind: 'door', at: [10, 20] }], { eaves: 1.9 })).toMatchObject({ lost: 1 });
  });

  it('leaves out what is broken, counts it and keeps the house', () => {
    const { spec, lost } = street([null, 7, 'shop', {}, { kind: 'castle', at: [10, 20] }, { kind: 'shop' }, { kind: 'shop', at: ['a', 20] }, { kind: 'shop', at: [10, 20], signs: [null, {}, { text: '   ' }, { text: 5 }] }]);
    expect(spec.houses).toHaveLength(1);
    expect(spec.houses[0]!.fronts).toHaveLength(1);
    expect(lost).toBe(7 + 4);
    for (const v of [null, 'x', {}, []]) expect('fronts' in street(v).spec.houses[0]!).toBe(false);
  });

  it('fills and limits a sign', () => {
    expect(signs([{ text: 'Tinderleaf Books' }])).toEqual([{ text: 'Tinderleaf Books', how: 'board', font: 'sans', color: '#26282b', back: null, icon: 'none', x: 0, z: 3.4, size: 0.32, wide: null, glow: 'none' }]);
    expect(signs([{ text: 'a', x: -99, z: 0, size: 0, wide: 0, how: 'neon', font: 'gothic', icon: 'logo', glow: 'strobe' }, { text: 'b', x: 99, z: 99, size: 9, wide: 99, how: 'blade', font: 'script', icon: 'cup', glow: 'halo', color: '#FFFFFF', back: '#000000' }])).toEqual([
      { text: 'a', how: 'board', font: 'sans', color: '#26282b', back: null, icon: 'none', x: -12, z: 0.3, size: 0.04, wide: 0.2, glow: 'none' },
      { text: 'b', how: 'blade', font: 'script', color: '#ffffff', back: '#000000', icon: 'cup', x: 12, z: 12, size: 1.2, wide: 24, glow: 'halo' },
    ]);
    // A shape alone is a sign; nothing at all is none.
    expect(signs([{ text: '', icon: 'cross' }])[0]).toMatchObject({ text: '', icon: 'cross' });
    expect(street([shop(10, { signs: [{ text: '' }] })]).lost).toBe(1);
  });

  it('takes out of a text what a sign cannot show', () => {
    const said = (text: unknown) => cleanSign(text);
    expect(said('  Puddle \t&\n\r Crumb  ')).toBe('Puddle & Crumb');
    expect(said('a\u202Eb\u2066c\u200Fd\u200Be\u0000f\u0007g\uE000h\uD800i\uFEFF')).toBe('abcdefghi');
    expect(said('one\u2028two\u2029three')).toBe('one two three');
    expect(said('Cafe\u0301')).toBe('Caf\u00e9');
    expect(said('<img src=x onerror=a()>')).toBe('<img src=x onerror=a()>');
    expect(said('x'.repeat(10_000))).toBe('x'.repeat(28));
    expect(said('\u{1F950}'.repeat(40))).toBe('\u{1F950}'.repeat(28));
    expect(Array.from(said(`e${'\u0301'.repeat(10_000)}`)).length).toBeLessThanOrEqual(8);
    expect(said('a'.repeat(27) + ' tail')).toBe('a'.repeat(27));
    for (const v of [undefined, null, 4, ['a'], { toString: () => 'a' }, '', '\u202E\u200B\n']) expect(said(v)).toBe('');
    for (const v of ['  a \u202E b ', 'x'.repeat(99), `e${'\u0301'.repeat(30)}`, '\u{1F468}\u200D\u{1F469}']) expect(said(said(v))).toBe(said(v));
  });

  it('knows no door code: a field for one does not come through', () => {
    const f = one(shop(10, { code: '1234', access: { how: 'code', code: '1234' }, logo: '/a.png' }));
    expect(JSON.stringify(f)).not.toContain('1234');
    expect(JSON.stringify(f)).not.toContain('logo');
  });

  it('keeps the nearest when a house or a street has too many, and never more than its limits', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: 'door', at: [19 - i + 0.4, 20], width: 0.7, signs: Array.from({ length: 6 }, () => ({ text: 'x' })) }));
    const { spec, lost } = street(many, { outline: box(0, 20, 40, 10) });
    const kept = spec.houses[0]!.fronts!;
    expect(kept).toHaveLength(STREET_MAX.houseFronts);
    expect(Math.max(...kept.map((f) => f.at[0]))).toBeCloseTo(15.4);
    expect(kept.every((f) => f.signs.length === STREET_MAX.frontSigns)).toBe(true);
    expect(lost).toBe(20 * 2 + 4);
    expect(street(Array.from({ length: 200 }, () => ({ kind: 'door', at: [10, 20] }))).lost).toBe(199);

    const town = read({ houses: Array.from({ length: 30 }, (_, i) => ({ outline: box(0, 20 + (29 - i) * 20, 20, 10), eaves: 12, fronts: Array.from({ length: 10 }, (_, k) => ({ kind: 'door', at: [1 + k * 2, 20 + (29 - i) * 20], signs: [{ text: 'a' }, { text: 'b' }] })) })) });
    const all = town.spec.houses.flatMap((h) => h.fronts ?? []);
    expect(all).toHaveLength(STREET_MAX.fronts);
    expect(all.reduce((n, f) => n + f.signs.length, 0)).toBe(STREET_MAX.signs);
    // Houses are nearest first: the last six have no front left, and the farther of those that have some have no sign left.
    expect(town.spec.houses.map((h) => h.fronts?.length ?? 0)).toEqual([...Array(24).fill(10), ...Array(6).fill(0)]);
    expect(town.spec.houses[0]!.fronts![0]!.signs).toHaveLength(2);
    expect(town.spec.houses[23]!.fronts![0]!.signs).toHaveLength(0);
    expect(town.lost).toBe(60 + (240 * 2 - 320));
  });

  it('moves fronts with their house, reads a read street as it is, and an old street as before', () => {
    const { spec } = street([shop(0.1, { signs: [{ text: ' Fernwhistle  Flowers ' }], film: { from: 0, to: 1 } }), { kind: 'window', at: [20.7, 25.3333], sill: 1.23456 }], { windows: { ground: 2.6 } });
    expect(spec.houses[0]!.fronts).toHaveLength(2);
    expect(readStreet(spec)).toEqual({ spec, lost: 0 });
    expect(moveStreet(spec, [100, -50]).houses[0]!.fronts!.map((f) => f.at[0])).toEqual(spec.houses[0]!.fronts!.map((f) => f.at[0] + 100));
    expect(moveStreet(spec, [100, -50]).houses[0]!.fronts![0]!.at[1]).toBeCloseTo(-30);
    const old = read({ houses: [{ ...HOUSE, shops: true }], things: [{ at: [0, 0], angle: 90, kind: 'bin' }] }).spec;
    expect('fronts' in old.houses[0]!).toBe(false);
    expect(old.things).toEqual([{ at: [0, 0], angle: 90, kind: 'bin' }]);
    expect('fronts' in moveStreet(old, [1, 1]).houses[0]!).toBe(false);
  });
});

describe('small things in rows', () => {
  const NEW = ['litter', 'container', 'wheelie', 'reader', 'planter', 'flowers', 'sandpit', 'swing', 'pergola'];
  it('knows the new kinds', () => {
    const { spec, lost } = read({ things: NEW.map((kind) => ({ at: [0, 0], kind })) });
    expect([spec.things.map((t) => t.kind), lost]).toEqual([NEW, 0]);
  });
  it('holds a row and its colours inside their limits', () => {
    const things = read({ things: [{ at: [1, 0], kind: 'container', row: 99, colors: ['#AA0000', 'green', 7, '#00bb00', ...Array(9).fill('#000000')] }, { at: [2, 0], kind: 'wheelie', row: 0, colors: [] }, { at: [3, 0], kind: 'wheelie', row: 2.6, colors: 'red' }] }).spec.things;
    expect(things[0]).toMatchObject({ row: 8, colors: ['#aa0000', '#00bb00', '#000000', '#000000', '#000000', '#000000'] });
    expect(things[1]).toEqual({ at: [2, 0], angle: 0, kind: 'wheelie' });
    expect(things[2]).toEqual({ at: [3, 0], angle: 0, kind: 'wheelie', row: 3 });
  });
  it('counts every piece of a row toward the most there may be', () => {
    const { spec, lost } = read({ things: Array.from({ length: 200 }, (_, i) => ({ at: [i, 0], kind: 'wheelie', row: 7 })) });
    expect(spec.things.reduce((n, t) => n + t.row!, 0)).toBeLessThanOrEqual(STREET_MAX.things);
    expect([spec.things.length, lost]).toEqual([171, 29]);
  });
});
