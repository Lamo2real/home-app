/** The 3D street's engine (docs/STREET.md "Limits", "Light" and "Files"): its hard limits, its light maps, its files. */
import * as THREE from 'three';
import { drawPlain } from '../src/engine/light/no-card';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStreet, createStreetSlowly, STREET_LIMIT, type Quality, type Street, type StreetSky } from '../src/engine/street';
import { FRONT_ROOM } from '../src/engine/street/fronts';
import { demoStreet } from '../src/engine/street/demo';
import { passersBy } from '../src/engine/street/crowd';
import { HIDDEN, pickLevels, type Kind } from '../src/engine/street/levels';
import { KERB_M } from '../src/engine/street/ground';
import { areaOf, drawnIn, glowOf, groundMap, heightMap, lampMap, openMap, roadMap, readMap, shadeMap, shareRing } from '../src/engine/street/maps';
import { StreetLight } from '../src/engine/street/light';
import { gunzip, LOOK, readPack } from '../src/engine/street/pack';
import { cafe, dome, farCar, farPerson, hedge, shelter, table } from '../src/engine/street/shapes';
import { outlineSheet } from '../src/engine/street/crowd';
import { beams, driving } from '../src/engine/street/traffic';
import { CUT, grownTree, spraySheet } from '../src/engine/street/trees';
import { GROUND_FILES, STREET_FILES } from '../src/engine/street/assets';
import { readStreet, STREET_MAX, type FrontSign, type P2, type StreetFront, type StreetHouse, type StreetSpec } from '../src/lib/street-spec';
import { isShipped, listed, serveShipped, shipped } from './street-files';

const SKY: StreetSky = { direction: { x: 0.3, y: 0.8, z: 0.5 }, sunColor: '#fff3e2', sunIntensity: 2.8, hemiSky: '#dde6ec', hemiGround: '#5c4b3c', hemiIntensity: 1.1, lampGain: 0.55, exposure: 0.95 };

beforeEach(() => { serveShipped(); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** What the graphics card would get for this camera, counted on the meshes themselves. */
function drawn(s: Street, at: [number, number, number]): number {
  const cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 2600);
  cam.position.set(...at); cam.updateMatrixWorld();
  s.group.updateMatrixWorld(true);
  let n = 0;
  s.group.traverse((o) => { if (o instanceof THREE.LOD) o.update(cam); });
  s.group.traverseVisible((o) => { const m = o as THREE.InstancedMesh; if (m.isMesh && m.name !== 'street-dome') n += (((m.geometry.index ?? m.geometry.getAttribute('position')).count) / 3) * (m.isInstancedMesh ? m.count : 1); });
  return n;
}
/** Triangles of the finest lime tree: a bare pole until the real ones have come. */
function tree(s: Street): number { const m = s.group.getObjectByName('street-lime-0') as THREE.Mesh; return m.geometry.index!.count / 3; }
const CAMERAS: [number, number, number][] = [[0, 1.7, 0], [6, 12, 4], [-140, 1.7, 90], [60, 70, 90], [0, 240, 40]];

/** The engine as after a new visit: no mesh file is kept yet. */
async function freshStreet() { vi.resetModules(); return import('../src/engine/street'); }

/** Every front there may be, three on each of the nearest houses, and every sign. Made-up names. */
function withFronts(h: StreetHouse, i: number): StreetHouse {
  const each = STREET_MAX.fronts / 3;
  if (i >= each) return h;
  const signs = (n: number): FrontSign[] => Array.from({ length: n }, (_, k) => ({ text: `Shop ${i} ${k}`, font: 'bold', icon: 'none', how: (['board', 'box', 'blade', 'letters'] as const)[k % 4]!, color: '#f2e8cf', back: '#213a33', x: 0, z: 3, size: 0.2, wide: null, glow: 'face' }));
  const fronts = [0, 1, 2].map((k): StreetFront => {
    const a = h.outline[k * 16]!, b = h.outline[k * 16 + 1]!;
    return { at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], kind: (['shop', 'gym', 'garage'] as const)[k]!, trade: (['cafe', 'gym', 'empty'] as const)[k]!, width: 1, height: 2.4, sill: 0, panes: 3, transom: 0.5, frame: '#2b2e31', clad: '#27443a', leaf: 'glass', leafColor: '#8d9297', door: 0.5, film: null, awning: { color: '#8c3b32', stripe: '#e9dfc8', out: 1, drop: 0.4 }, lit: 0.8, warm: 3000, access: { how: 'both', side: 'right', z: 1.3, color: '#c9ccd0' }, signs: signs(i * 3 + k < STREET_MAX.signs / STREET_MAX.frontSigns ? STREET_MAX.frontSigns : 0) };
  });
  return { ...h, fronts };
}
/** A street filled up to every limit there is, with outlines as jagged as they may be. */
function fullest(): StreetSpec {
  const spot = (i: number, n: number, reach: number): P2 => { const a = i * 2.399963, r = reach * Math.sqrt((i + 0.5) / n); return [Math.cos(a) * r, Math.sin(a) * r]; };
  const star = (c: P2, r: number, n = STREET_MAX.points): P2[] => Array.from({ length: n }, (_, k) => { const a = (k / n) * Math.PI * 2, q = k % 2 ? r : r * 0.9; return [c[0] + Math.cos(a) * q, c[1] + Math.sin(a) * q]; });
  const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i)), side = STREET_MAX.gridSide;
  return {
    v: 1, credits: ['somebody'], latitude: 50, ground: many(2, (g) => ({ x: -400 * (g + 1), y: -400 * (g + 1), cell: 2 * (g + 1), cols: side, rows: side, cm: many(side * side, (i) => (i * 7919) % 600) })),
    streets: many(STREET_MAX.streets, (i) => { const [e, n] = spot(i, STREET_MAX.streets, 600); return { line: [[e, n], [e + 40, n + 12], [e + 80, n]] as P2[], width: 7, pavement: [2, 2] as [number, number], paving: 'asphalt' as const, lanes: true }; }),
    areas: many(STREET_MAX.areas, (i) => ({ ring: star(spot(i, 300, 500), 9), kind: 'grass' as const })), crossings: many(STREET_MAX.crossings, (i) => ({ at: spot(i, 120, 200), length: 40, width: 4, angle: i })),
    home: { outline: [[-10, -8], [10, -8], [10, 8], [-10, 8]], holes: [], top: 20, yard: [] },
    houses: many(STREET_MAX.houses, (i) => ({ outline: star(spot(i + 3, 420, 330), 9), holes: many(STREET_MAX.holes, (h) => star([spot(i + 3, 420, 330)[0] + (h - 2.5) * 2, spot(i + 3, 420, 330)[1]], 0.95)), base: null, eaves: 190, roof: { kind: 'mansard' as const, top: 196, look: 'seam' as const, color: '#556066', ridge: null }, wall: { look: 'brick' as const, color: '#8a6153' }, windows: { style: 'cross' as const, floors: 60, ground: 3, bay: 1.4, width: 1, height: 1.6, frame: '#eeeeee' }, shops: true })).map(withFronts),
    far: many(STREET_MAX.far, (i) => ({ ring: star(spot(i, 2600, 1500), 20), base: 0, top: 30 })),
    trees: many(STREET_MAX.trees, (i) => ({ at: spot(i, 1400, 160), height: 14, crown: 4, kind: 'lime' as const })), lamps: many(STREET_MAX.lamps, (i) => ({ at: spot(i, 700, 180), height: 8, kind: (['wire', 'post', 'park'] as const)[i % 3]!, angle: i })),
    cars: many(STREET_MAX.cars, (i) => ({ at: spot(i, 700, 120), angle: i * 7, kind: 'estate' as const, color: '#334455' })), things: many(STREET_MAX.things, (i) => ({ at: spot(i, 1200, 90), angle: i, kind: (['bike', 'bench', 'stand', 'bin', 'signal', 'hedge', 'table', 'shelter', 'dome'] as const)[i % 9]! })), photos: [],
  };
}

describe('hard limits', () => {
  const full = readStreet(fullest());
  it('reads a street filled to every limit without losing anything', () => { expect(full.lost).toBe(0); });
  it('has every front and sign there may be in the fullest street', () => {
    const fronts = full.spec.houses.flatMap((h) => h.fronts ?? []);
    expect(fronts).toHaveLength(STREET_MAX.fronts);
    expect(fronts.flatMap((f) => f.signs)).toHaveLength(STREET_MAX.signs);
  });
  for (const quality of ['high', 'low'] as Quality[]) it(`keeps the fronts of the fullest street within their own room on ${quality}`, () => {
    const s = createStreet({ spec: full.spec, sky: SKY, quality }), m = s.group.getObjectByName('street-fronts') as THREE.Mesh;
    expect(m.geometry.index!.count / 3).toBeGreaterThan(0);
    expect(m.geometry.index!.count / 3).toBeLessThanOrEqual(FRONT_ROOM[quality]);
    s.dispose();
  }, 60_000);
  for (const quality of ['high', 'low'] as Quality[]) for (const [name, spec] of [['the fullest street there may be', full.spec], ['the sample street', readStreet(demoStreet()).spec]] as const) {
    it(`${name} stays under ${STREET_LIMIT[quality]} triangles on ${quality}, wherever you stand, with every model loaded`, async () => {
      const s = createStreet({ spec, sky: SKY, quality });
      const before = tree(s);
      for (const season of ['winter', 'summer'] as const) {
        s.setSky({ ...SKY, season });
        if (season === 'winter') await s.load();
        await vi.waitFor(() => expect(tree(s), 'the grown trees are in: the same ones all year').toBeGreaterThan(before), { timeout: 5000 });
        expect(tree(s)).toBeGreaterThan(500);
        for (const at of CAMERAS) {
          const n = drawn(s, at);
          expect(n, `${season}, camera ${at}`).toBeLessThanOrEqual(STREET_LIMIT[quality]);
          expect(s.triangles(), 'its own count is honest').toBeGreaterThanOrEqual(n);
        }
      }
      s.dispose();
      expect(s.group.parent).toBeNull();
    }, 60_000);
  }
});

describe('levels of detail', () => {
  const kinds: Kind[] = [{ levels: [{ tris: 1000, upTo: 20, most: 2 }, { tris: 100, upTo: 60 }, { tris: 4, upTo: 300 }] }];
  const pick = (dist: number[], room: number) => { const out = new Uint8Array(dist.length); const sum = pickLevels(new Uint8Array(dist.length), Float32Array.from(dist), kinds, room, out); return { sum, out: [...out] }; };
  it('gives the nearest the full model, never more of them than allowed, and hides what is too far', () => {
    expect(pick([5, 6, 7, 40, 200, 301], 1e9)).toEqual({ sum: 2204, out: [0, 0, 1, 1, 2, HIDDEN] });
  });
  it('gets plainer far away first when there is too little room, and never goes over it', () => {
    const { sum, out } = pick([5, 18, 40, 55, 200], 1300);
    expect(sum).toBeLessThanOrEqual(1300);
    expect(out[0]).toBe(0);
    expect(out[1]).toBeGreaterThan(0);
  });
  it('draws nothing rather than too much', () => { expect(pick([1, 1, 1], 3)).toEqual({ sum: 0, out: [HIDDEN, HIDDEN, HIDDEN] }); });
});

describe('light without shadow passes', () => {
  const a = areaOf(50, 100), box = (e: number, n: number, r: number, top: number): StreetSpec['houses'][number] => ({ outline: [[e - r, n - r], [e + r, n - r], [e + r, n + r], [e - r, n + r]], holes: [], base: 0, eaves: top, roof: { kind: 'flat', top, look: 'felt', color: '#666666', ridge: null }, wall: { look: 'plaster', color: '#dddddd' }, windows: { style: 'two', floors: 3, ground: 3, bay: 3, width: 1, height: 1.5, frame: '#ffffff' }, shops: false });
  const spec = readStreet({ v: 1, houses: [box(0, 0, 5, 20)], streets: [{ line: [[-40, -20], [40, -20]], width: 8, pavement: [3, 3], paving: 'asphalt' }], lamps: [{ at: [20, -20], height: 8, kind: 'wire', angle: 90 }] }).spec;
  const ground = groundMap(spec, a), h = heightMap(spec, a, ground, () => 0), at = (m: Float32Array, e: number, n: number) => m[Math.floor(n + 50) * a.cells + Math.floor(e + 50)]!;
  it('lays a house’s shade away from the sun, as long as the sun is low', () => {
    // The sun in the south, 45 degrees up: 20 m of house throw 20 m of shade to the north.
    const m = shadeMap(h, a, [0, -1], 1, new Float32Array(a.cells * a.cells));
    expect(at(m, 0, 15)).toBeGreaterThan(5); expect(at(m, 0, 15)).toBeLessThan(15);
    expect(at(m, 0, 30)).toBeLessThanOrEqual(0.5); expect(at(m, 0, -12)).toBeLessThanOrEqual(0.5); expect(at(m, 20, 15)).toBeLessThanOrEqual(0.5);
  });
  it('lets less of the sky in next to a house than out on the street', () => {
    const m = openMap(h, a, ground, new Float32Array(a.cells * a.cells));
    expect(at(m, 0, -6.5)).toBeLessThan(at(m, 0, -30)); expect(at(m, 0, -30)).toBeGreaterThan(0.75);
  });
  describe('along a wall that runs slantwise to the map', () => {
    const w = 0.5, x = [Math.cos(w), Math.sin(w)], y = [-Math.sin(w), Math.cos(w)], p = (l: number, k: number): [number, number] => [x[0]! * l + y[0]! * k, x[1]! * l + y[1]! * k];
    const s = readStreet({ v: 1, houses: [{ ...box(0, 0, 5, 20), outline: [p(-25, -6), p(25, -6), p(25, 6), p(-25, 6)] }] }).spec, g = groundMap(s, a), high = heightMap(s, a, g, () => 0);
    const beside = (m: Float32Array, off: number) => Array.from({ length: 120 }, (_, i) => { const q = p(-15 + i * 0.25, -6 - off); return readMap(m, a, q[0], q[1]); });
    it('low sun along the wall lights the ground right up to it, and the other side is in the shade', () => {
      const to: [number, number] = [Math.cos(w - 0.15), Math.sin(w - 0.15)], shade = (h: Float32Array) => shadeMap(h, a, to, 0.6, new Float32Array(a.cells * a.cells));
      expect(Math.max(...beside(shade(high), 0.1))).toBeGreaterThan(3); // the fault
      const m = shade(drawnIn(drawnIn(high, a), a));
      expect(Math.max(...beside(m, 0.1))).toBeLessThan(-0.3); // all of it lit: a shadow's edge is 0.3 m soft
      const q = p(-15, 6.5); expect(readMap(m, a, q[0], q[1])).toBeGreaterThan(5);
    });
  });
  it('lights the ground under a lamp, and nothing behind a house', () => {
    const l = lampMap(spec, a, h, ground);
    expect(at(l.flat, 20, -20)).toBeGreaterThan(at(l.flat, 34, -20) * 2); expect(at(l.flat, -8, 12)).toBeLessThan(at(l.flat, 20, -20) * 0.02);
  });
  it('gives each lamp a pool of its own: half way to the next one little is left', () => {
    const l = lampMap(spec, a, h, ground);
    expect(at(l.flat, 20, -20)).toBeGreaterThan(at(l.flat, 32, -20) * 6);
  });
  it('gives the shade of a slanted roof a straight edge, not a staircase', () => {
    // The north edge climbs 1 in 10; the sun stands in the south, 45 degrees up, so the shade ends 20 m north of it.
    const slanted = { ...spec, lamps: [], houses: [{ ...box(0, 0, 5, 20), outline: [[-20, -10], [20, -10], [20, 2], [-20, -2]] as [number, number][] }] };
    const off = (rim?: Float32Array) => {
      const m = shadeMap(heightMap(slanted, a, ground, () => 0, rim), a, [0, -1], 1, new Float32Array(a.cells * a.cells), rim);
      let most = 0;
      for (let e = -12; e <= 12; e++) for (let n = 12; n < 30; n++) {
        const p = at(m, e + 0.5, n + 0.5), q = at(m, e + 0.5, n + 1.5);
        if (p > 0 && q <= 0) most = Math.max(most, Math.abs(n + 0.5 + p / (p - q) - (20 + (e + 0.5) / 10)));
      }
      return most;
    };
    expect(off()).toBeGreaterThan(0.4);
    expect(off(new Float32Array(a.cells * a.cells))).toBeLessThan(0.3);
    // Drawn in by two cells, as the street does it, the edge lies further in and is as straight.
    const r = new Float32Array(a.cells * a.cells), h2 = heightMap(slanted, a, ground, () => 0, r), two = (m: Float32Array) => drawnIn(drawnIn(m, a), a), rim = two(r);
    const m = shadeMap(two(h2), a, [0, -1], 1, new Float32Array(a.cells * a.cells), rim), ends: number[] = [];
    for (let e = -12; e <= 12; e++) for (let n = 12; n < 30; n++) {
      const p = at(m, e + 0.5, n + 0.5), q = at(m, e + 0.5, n + 1.5);
      if (p > 0 && q <= 0) ends.push(n + 0.5 + p / (p - q) - (20 + (e + 0.5) / 10));
    }
    expect(ends.length).toBe(25); expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(0.5);
  });
  it('lights the pavement before a shop, and not far from it', () => {
    const l = lampMap({ ...spec, lamps: [], houses: [{ ...spec.houses[0]!, shops: true }] }, a, h, ground);
    expect(at(l.flat, 0, -6.5)).toBeGreaterThan(0.1); expect(at(l.flat, 0, -14)).toBe(0);
    expect(Math.max(...lampMap({ ...spec, lamps: [] }, a, h, ground).flat)).toBe(0);
  });
  it('keeps the shops’ light apart in its own colours, and has the lit ground send light back to the wall it lies before', () => {
    const shops = new Float32Array(a.cells * a.cells * 3), s = { ...spec, houses: [{ ...spec.houses[0]!, shops: true }] }, l = lampMap(s, a, h, ground, shops);
    const cell = (e: number, n: number) => (Math.floor(n + 50) * a.cells + Math.floor(e + 50)) * 3;
    expect([...l.flat]).toEqual([...lampMap(spec, a, h, ground).flat]); // the lamps' own pools stay as they are
    expect(Math.min(...[0, 1, 2].map((q) => shops[cell(0, -6.5) + q]!))).toBeGreaterThan(0.1);
    const hue = new Set(([[0, -6.5], [0, 6.5], [-6.5, 0], [6.5, 0]] as const).map(([e, n]) => (shops[cell(e, n)]! / shops[cell(e, n) + 2]!).toFixed(2)));
    expect(hue.size).toBeGreaterThan(1);
    const g = glowOf(a, h, ground, l.flat, shops), back = (e: number, n: number) => g[(cell(e, n) / 3) * 4 + 3]!;
    expect(back(20, -14)).toBeGreaterThan(back(-40, 40) + 40); // beside the lamp's pool against a dark field
    expect(back(0, -5.4)).toBeGreaterThan(back(0, -7) * 0.8); // the dark inside of a house takes nothing off the light at its foot
    for (let i = 0; i < a.cells; i++) expect(g.slice(i * 4, i * 4 + 4).some(Boolean)).toBe(false); // beyond the map all is dark
  });
  it('knows where the road ends', () => {
    const m = roadMap(spec, a);
    expect(readMap(m, a, 0, -20)).toBeLessThan(0); expect(readMap(m, a, 0, -14)).toBeGreaterThan(0); expect(Math.abs(readMap(m, a, 0, -16))).toBeLessThan(0.6);
  });
});

describe('roofs', () => {
  /** What stands on the walls and the roof of one house: its highest point, and its triangles. */
  const on = (kind: 'pitched' | 'hipped' | 'mansard', look: 'seam' | 'clay', e = 0) => {
    const spec = readStreet({ v: 1, houses: [{ outline: [[e - 10, -6], [e + 10, -6], [e + 10, 6], [e - 10, 6]], holes: [], base: 0, eaves: 12, roof: { kind, top: 16, look, color: '#5d6468', ridge: null }, wall: { look: 'plaster', color: '#dfc897' }, windows: { style: 'one', floors: 4, ground: 3.4, bay: 2.8, width: 1.2, height: 1.7, frame: '#ece6d8' }, shops: false }], streets: [] }).spec;
    const s = createStreet({ spec, sky: SKY, quality: 'low' }), g = (s.group.getObjectByName('street-bits') as THREE.Mesh | undefined)?.geometry, p = g?.getAttribute('position'), n = g?.getAttribute('normal');
    const all = Array.from({ length: p?.count ?? 0 }, (_, i) => ({ at: [p!.getX(i), p!.getY(i), p!.getZ(i)] as const, up: n!.getY(i) }));
    s.dispose();
    return all;
  };
  it('have a cap along the ridge of a pitched roof, from gable to gable, with a slope to each side', () => {
    const cap = on('pitched', 'seam').filter((c) => Math.abs(c.at[2]) < 0.25 && c.at[1] > 15.9 && c.at[1] < 16.25 && Math.abs(c.at[0]) > 10);
    expect(Math.min(...cap.map((c) => c.at[0]))).toBeLessThan(-10); expect(Math.max(...cap.map((c) => c.at[0]))).toBeGreaterThan(10);
    expect(cap.some((c) => c.up > 0.99)).toBe(true); expect(cap.some((c) => c.up > 0.2 && c.up < 0.95)).toBe(true);
  });
  it.each(['pitched', 'hipped', 'mansard'] as const)('nothing on a %s roof lies under it or hangs in the air', (kind) => {
    for (const look of ['seam', 'clay'] as const) for (const c of on(kind, look)) { expect(c.at[1]).toBeGreaterThan(-0.7); expect(c.at[1]).toBeLessThan(19.5); expect(Math.abs(c.at[0])).toBeLessThan(11.6); expect(Math.abs(c.at[2])).toBeLessThan(7.6); }
  });
  it('without a graphics card nothing more is built on them: no caps, dormers or gutters on a pitched one, nothing far off', () => {
    const ridge = () => on('pitched', 'seam').filter((c) => Math.abs(c.at[0]) > 10.2 && c.at[1] > 13);
    expect(ridge().length).toBeGreaterThan(20);
    drawPlain(true);
    try { expect(ridge()).toEqual([]); expect(on('pitched', 'seam', 110)).toEqual([]); } finally { drawPlain(false); }
  });
  it('are simpler further off, and still no plain prisms', () => {
    const near = on('pitched', 'seam').length, far = on('pitched', 'seam', 110).length;
    expect(far).toBeGreaterThan(100); expect(far).toBeLessThan(near * 0.7);
  });
});

describe('files', () => {
  it('reads every mesh file; a car is a car’s size and all corners are real', async () => {
    for (const name of ['car-1', 'things-1', 'people-2']) {
      const all = readPack(await gunzip(shipped(`${STREET_FILES}${name}.pack`).buffer as ArrayBuffer));
      expect(all.size, name).toBeGreaterThan(0);
      for (const m of all.values()) { expect(m.triangles).toBe(m.index.length / 3); expect(Math.max(...m.index)).toBeLessThan(m.position.length / 3); expect(m.position.every(Number.isFinite)).toBe(true); }
      if (name === 'car-1') { let lo = Infinity, hi = -Infinity; for (const m of all.values()) for (let i = 2; i < m.position.length; i += 3) { lo = Math.min(lo, m.position[i]!); hi = Math.max(hi, m.position[i]!); } expect(hi - lo).toBeGreaterThan(3.8); expect(hi - lo).toBeLessThan(5); }
    }
  });
  it('refuses a mesh file from another version', () => {
    const head = new TextEncoder().encode('{"v":2,"meshes":[]}'), b = new Uint8Array(4 + head.length);
    new DataView(b.buffer).setUint32(0, head.length, true); b.set(head, 4);
    expect(() => readPack(b)).toThrow(/version/);
  });
  it('ships light files only, no wasm, with a note on where each came from', () => {
    const all = [...listed(STREET_FILES.slice(0, -1)), ...listed(GROUND_FILES.slice(0, -1))];
    expect(all.reduce((n, f) => n + f.size, 0)).toBeLessThan(5_000_000);
    for (const f of all) { expect(f.path).toMatch(/\.(webp|pack|txt)$/); expect(f.size, f.path).toBeLessThan(700_000); }
    expect(isShipped(`${STREET_FILES}CREDITS.txt`) && isShipped(`${GROUND_FILES}CREDITS.txt`)).toBe(true);
  });
});

describe('the ground', () => {
  const kinds = ['grass', 'gravel', 'setts', 'slabs', 'asphalt', 'rock', 'bed', 'water'] as const, side = 12;
  const square = (i: number): P2[] => [[i * 14, 30], [i * 14 + side, 30], [i * 14 + side, 30 + side], [i * 14, 30 + side]];
  /** The two flat maps that tell the ground's shader what lies at a place. */
  function lies(areas: readonly (typeof kinds)[number][], quality: Quality) {
    const spec = readStreet({ v: 1, areas: areas.map((kind, i) => ({ ring: square(i - 4), kind })) }).spec, s = createStreet({ spec, sky: SKY, quality });
    const m = (s.group.getObjectByName('street-ground') as THREE.Mesh).material as THREE.MeshStandardMaterial, shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    const at = (name: string, i: number): number[] => { const t = shader.uniforms[name]!.value as THREE.DataTexture, n = t.image.width as number, f = shader.uniforms.stFine!.value as THREE.Vector3, e = (i - 4) * 14 + side / 2, k = Math.floor((30 + side / 2 - f.y) * f.z * n) * n + Math.floor((e - f.x) * f.z * n); return n === 1 ? [0, 0, 0, 0] : [...(t.image.data as Uint8Array).slice(k * 4, k * 4 + 4)]; };
    return { s, look: (i: number) => JSON.stringify([at('stKinds', i), at('stOver', i)]), over: shader.uniforms.stOver!.value as THREE.DataTexture, code: shader.fragmentShader };
  }
  for (const quality of ['high', 'low'] as Quality[]) it(`gives every kind of ground a look of its own (${quality}): a pond is no asphalt, a bed no gravel, rock no setts`, () => {
    const { s, look, code } = lies(kinds, quality);
    expect(new Set(kinds.map((_, i) => look(i))).size).toBe(kinds.length);
    expect(code).toContain('texture2D(stOver, stF)');
    s.dispose();
  });
  it('gives a slanted edge as a straight line, not as stairs: a cell on the edge takes only its share', () => {
    const a = areaOf(20, 80), m = new Float32Array(80 * 80), ring: P2[] = [[-12, -9], [9, -4], [6, 11], [-14, 6]];
    shareRing(a, ring, (i, share) => { m[i] = share; });
    for (let k = 0; k < ring.length; k++) { const p = ring[k]!, q = ring[(k + 1) % ring.length]!; for (let t = 0.1; t <= 0.9; t += 0.02) expect(Math.abs(readMap(m, a, p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t) - 0.5)).toBeLessThan(0.13); }
    let area = 0; for (let k = 0; k < ring.length; k++) { const p = ring[k]!, q = ring[(k + 1) % ring.length]!; area += (p[0] * q[1] - q[0] * p[1]) / 2; }
    expect(m.reduce((s, v) => s + v, 0) * a.cell * a.cell).toBeCloseTo(area, 0);
  });
  it('leaves no seam between two lawns side by side, and none of the lawn under the middle of a bed', () => {
    const spec = readStreet({ v: 1, areas: [{ kind: 'grass', ring: [[-20, 30], [0.13, 30], [0.13, 50], [-20, 50]] }, { kind: 'grass', ring: [[0.13, 30], [20, 30], [20, 50], [0.13, 50]] }, { kind: 'bed', ring: [[-12, 34], [-6, 34], [-6, 40], [-12, 40]] }] }).spec, s = createStreet({ spec, sky: SKY, quality: 'high' });
    const mat = (s.group.getObjectByName('street-ground') as THREE.Mesh).material as THREE.Material, shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    const t = shader.uniforms.stKinds!.value as THREE.DataTexture, f = shader.uniforms.stFine!.value as THREE.Vector3, n = t.image.width as number, at = (e: number, o: number) => { const k = Math.floor((o - f.y) * f.z * n) * n + Math.floor((e - f.x) * f.z * n); return [...(t.image.data as Uint8Array).slice(k * 4, k * 4 + 4)]; };
    for (let e = -4; e < 4; e += 0.25) expect(at(e, 45)[2]).toBeGreaterThanOrEqual(253);
    expect(at(-9, 37)).toEqual([0, 255, 0, 0]);
    s.dispose();
  });
  it('lays gravel where nothing is known, and the paths across a garden where a house stepped aside run unbroken', () => {
    const spec = readStreet({ v: 1, houses: [{ outline: [[-6, -42], [6, -42], [6, -30], [-6, -30]], eaves: 10 }] }).spec, s = createStreet({ spec, sky: SKY, quality: 'high' });
    const mat = (s.group.getObjectByName('street-ground') as THREE.Mesh).material as THREE.Material, shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    const t = shader.uniforms.stKinds!.value as THREE.DataTexture, f = shader.uniforms.stFine!.value as THREE.Vector3, n = t.image.width as number, at = (e: number, o: number) => { const k = Math.floor((o - f.y) * f.z * n) * n + Math.floor((e - f.x) * f.z * n); return [...(t.image.data as Uint8Array).slice(k * 4, k * 4 + 4)]; };
    const grass = [0, 0, 255, 0], gravel = [0, 255, 0, 0];
    expect(at(30, 0)).toEqual(gravel); expect(at(3, -33)).toEqual(grass); expect(at(-3, -39)).toEqual(grass);
    // Gravel all the way; the cells by the lawn's rim hold a share of grass, so their edge is a straight line.
    for (let o = -41.5; o < -30; o += 0.5) expect(at(0, o)[1], `the path up the middle at ${o}`).toBeGreaterThan(200);
    for (let e = -5.5; e < 6; e += 0.5) expect(at(e, -36)[1], `the path across the middle at ${e}`).toBeGreaterThan(200);
    s.dispose();
  });
  it('gives a slanted path straight sides: the cells along its edge take only a share of the paving', () => {
    const s = createStreet({ spec: readStreet({ v: 1, streets: [{ line: [[-30, 10], [30, 40]], width: 4, pavement: [0, 0], paving: 'asphalt' }] }).spec, sky: SKY, quality: 'high' });
    const mat = (s.group.getObjectByName('street-ground') as THREE.Mesh).material as THREE.Material, shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    const t = shader.uniforms.stKinds!.value as THREE.DataTexture, f = shader.uniforms.stFine!.value as THREE.Vector3, n = t.image.width as number, cell = 1 / (f.z * n), asphalt = Float32Array.from({ length: n * n }, (_, i) => (t.image.data as Uint8Array)[i * 4 + 3]! / 255);
    // Read between the cells, as the shader does: half way, all along both sides.
    const a = { x0: f.x, y0: f.y, size: n * cell, cells: n, cell }, len = Math.hypot(60, 30), off: P2 = [(-30 / len) * 2, (60 / len) * 2];
    for (const side of [1, -1]) for (let u = 0.1; u <= 0.9; u += 0.013) expect(Math.abs(readMap(asphalt, a, -30 + 60 * u + off[0] * side, 10 + 30 * u + off[1] * side) - 0.5)).toBeLessThan(0.02);
    s.dispose();
  });
  it('paints the bays of a car park on its asphalt, and no kerb lines round the cars in it', () => {
    const lot: P2[] = [[-10, 20], [10, 20], [10, 25], [-10, 25]], car = { at: [-6.25, 22.5] as P2, angle: 0, kind: 'estate' as const, color: '#334455' };
    const painted = (areas: unknown[], cars: unknown[]) => {
      const s = createStreet({ spec: readStreet({ v: 1, areas, cars }).spec, sky: SKY, quality: 'high' }), m = s.group.getObjectByName('street-marks') as THREE.Mesh | undefined;
      const p = m ? [...(m.geometry.getAttribute('position').array as Float32Array)] : [];
      s.dispose();
      return Array.from({ length: p.length / 3 }, (_, i): P2 => [p[i * 3]!, -p[i * 3 + 2]!]);
    };
    const bays = painted([{ kind: 'parking', ring: lot }], []);
    // Eight bays of 2.5 m: nine lines across the row, and one along each of its long sides.
    for (let i = 0; i <= 8; i++) expect(bays.some(([e, n]) => Math.abs(e - (-10 + i * 2.5)) < 0.06 && n > 22 && n < 23), `line ${i}`).toBe(true);
    for (const side of [20, 25]) expect(bays.some(([e, n]) => Math.abs(e) < 1 && Math.abs(n - side) < 0.06)).toBe(true);
    expect(bays.every(([e, n]) => e > -10.1 && e < 10.1 && n > 19.9 && n < 25.1)).toBe(true);
    expect(painted([{ kind: 'parking', ring: lot }], [car])).toEqual(bays);
    expect(painted([{ kind: 'asphalt', ring: lot }], [])).toEqual([]);
    // A whole yard says nothing about where its bays are.
    expect(painted([{ kind: 'parking', ring: [[-10, 20], [10, 20], [10, 40], [-10, 40]] }], [])).toEqual([]);
  });
  it('lays the bay lines on top of the yard, which lies a kerb higher than the road', () => {
    const lot: P2[] = [[-10, 20], [10, 20], [10, 25], [-10, 25]];
    const heights = (streets: unknown[]) => {
      const s = createStreet({ spec: readStreet({ v: 1, streets, areas: [{ kind: 'parking', ring: lot }] }).spec, sky: SKY, quality: 'high' });
      const p = [...((s.group.getObjectByName('street-marks') as THREE.Mesh).geometry.getAttribute('position').array as Float32Array)];
      s.dispose();
      // Only the bays: a street paints lines of its own.
      return p.filter((_, i) => i % 3 === 1 && -p[i + 1]! > 19 && -p[i + 1]! < 26);
    };
    expect(Math.min(...heights([]))).toBeGreaterThan(KERB_M);
    // On a wide street's own asphalt they lie on the road.
    expect(Math.max(...heights([{ line: [[-40, 22.5], [40, 22.5]], width: 14, pavement: [2, 2], paving: 'asphalt' }]))).toBeLessThan(KERB_M / 2);
  });
  it('gives an area and a small garden straight sides too', () => {
    const ring: P2[] = [[-20, 30], [6, 43], [-2, 59], [-28, 46]];
    const read = (spec: object, channel: number) => {
      const s = createStreet({ spec: readStreet({ v: 1, ...spec }).spec, sky: SKY, quality: 'high' });
      const mat = (s.group.getObjectByName('street-ground') as THREE.Mesh).material as THREE.Material, shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
      mat.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
      const t = shader.uniforms.stKinds!.value as THREE.DataTexture, f = shader.uniforms.stFine!.value as THREE.Vector3, n = t.image.width as number, map = Float32Array.from({ length: n * n }, (_, i) => (t.image.data as Uint8Array)[i * 4 + channel]! / 255);
      s.dispose();
      return (e: number, o: number) => readMap(map, { x0: f.x, y0: f.y, size: 1 / f.z, cells: n, cell: 1 / f.z / n }, e, o);
    };
    // Half way along a side, read between the cells as the shader does: half, all along it.
    const straight = (at: (e: number, o: number) => number, p: P2, q: P2) => { for (let u = 0.15; u <= 0.85; u += 0.011) expect(Math.abs(at(p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u) - 0.5)).toBeLessThan(0.02); };
    const car = read({ areas: [{ kind: 'parking', ring }] }, 3);
    ring.forEach((p, i) => straight(car, p, ring[(i + 1) % ring.length]!));
    // The lawn of a garden stops 45 cm inside the plot (grass is the third channel).
    const plot: P2[] = [[-20, 30], [6, 43], [-2, 59], [-28, 46]], lawn = read({ houses: [{ outline: plot, eaves: 10 }] }, 2), l = Math.hypot(26, 13), in2: P2 = [(-13 / l) * 0.45, (26 / l) * 0.45];
    const a: P2 = [plot[0]![0] + in2[0], plot[0]![1] + in2[1]], b: P2 = [plot[1]![0] + in2[0], plot[1]![1] + in2[1]];
    // Away from the path across the middle of the plot.
    straight(lawn, a, [a[0] + (b[0] - a[0]) * 0.4, a[1] + (b[1] - a[1]) * 0.4]);
  });
  it('keeps no second map where nothing needs one', () => {
    const { s, over } = lies(['grass', 'gravel'], 'high');
    expect(over.image.width).toBe(1);
    s.dispose();
  });
});

describe('trees, in leaf and bare', () => {
  it('are the same tree from near and from far: one height, one crown, ever fewer triangles', () => {
    for (const [name, high, wide] of [['lime', 14.9, 4.2], ['cherry', 5.4, 2.8]] as const) {
      const all = ([0, 1, 2, 3] as const).map((fine) => { const g = grownTree(name, fine); g.computeBoundingBox(); return { tris: g.index!.count / 3, b: g.boundingBox! }; });
      expect(all[0]!.tris).toBeLessThan(9000); expect(all[1]!.tris).toBeLessThan(2100); expect(all[2]!.tris).toBeLessThan(260); expect(all[3]!.tris).toBeLessThan(all[2]!.tris);
      for (const { b } of all) { expect(b.min.y).toBeLessThanOrEqual(0); expect(Math.abs(b.max.y - high) / high, name).toBeLessThan(0.15); expect(b.max.x).toBeGreaterThan(wide * 0.75); expect(b.max.x).toBeLessThan(wide * 1.45); }
    }
  });
  it('keep as much leaf in every smaller size of their picture, so a far crown does not thin out', () => {
    for (const bare of [false, true]) {
      const t = spraySheet(bare), share = (d: Uint8Array) => { let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]! > CUT * 255) n++; return (n * 4) / d.length; };
      const all = (t.mipmaps as { data: Uint8Array; width: number }[]).filter((m) => m.width >= 16).map((m) => share(m.data));
      if (bare) { expect(all[0]).toBeGreaterThan(0.06); expect(all[0]).toBeLessThan(0.3); } else expect(all[0]).toBeGreaterThan(0.35);
      for (const s of all) expect(Math.abs(s - all[0]!)).toBeLessThan(0.06);
    }
  });
});

describe('the sample street’s lamps', () => {
  it('stand clear of trees, and nobody parks under one round the home', () => {
    const s = demoStreet(), posts = s.lamps.filter((l) => l.kind === 'post' && l.height < 7);
    expect(posts.length).toBeGreaterThan(20);
    for (const l of posts) {
      const w = (l.angle * Math.PI) / 180, foot: P2 = [l.at[0] - Math.sin(w) * 0.9, l.at[1] - Math.cos(w) * 0.9];
      for (const t of s.trees) if (t.kind !== 'bush') expect(Math.hypot(t.at[0] - foot[0], t.at[1] - foot[1]), 'a tree').toBeGreaterThan(t.crown);
      for (const c of s.cars) expect(Math.hypot(c.at[0] - l.at[0], c.at[1] - l.at[1]), 'a car').toBeGreaterThanOrEqual(3);
    }
  });
});

describe('the sample street’s life', () => {
  const s = demoStreet(), people = s.things.filter((t) => t.kind === 'walker' || t.kind === 'person' || t.kind === 'caller');
  it('fits the format, with people and cafés on the pavements', () => {
    expect(readStreet(s).lost).toBe(0); expect(people.length).toBeGreaterThan(40); expect(s.things.filter((t) => t.kind === 'cafe').length).toBeGreaterThan(10);
  });
  // A thing's colour goes by its place in the list: somebody put in early would repaint every parasol and bicycle after them.
  it('puts the latest people down after everything else, so no parasol or bicycle changes colour for them', () => {
    const last = s.things.findIndex((t) => t.kind === 'bench' && t.at[0] === 5.5 && t.at[1] === -6.4), after = s.things.slice(last + 1);
    expect(last).toBeGreaterThan(0); expect(after.length).toBeGreaterThan(10);
    expect(after.filter((t) => t.kind !== 'walker')).toEqual([]);
  });
  it('nobody stands in a car or in a lamp post, and tables keep off the road', () => {
    const reach = (p: P2, a: P2, b: P2) => { const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2, k = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l)); return Math.hypot(a[0] + k * (b[0] - a[0]) - p[0], a[1] + k * (b[1] - a[1]) - p[1]); };
    const near = (p: P2, all: readonly { at: P2 }[]) => all.reduce((m, o) => Math.min(m, Math.hypot(o.at[0] - p[0], o.at[1] - p[1])), Infinity);
    expect(Math.min(...people.map((p) => near(p.at, s.cars)))).toBeGreaterThan(1.5);
    const tables = s.things.filter((t) => t.kind === 'cafe');
    expect(Math.min(...tables.flatMap((t) => s.streets.flatMap((w) => w.line.slice(1).map((b, i) => reach(t.at, w.line[i]!, b) - w.width / 2))))).toBeGreaterThan(1);
  });
  it('puts a few people on the pavements of a street that has none, never in a house, on the road or in a car', () => {
    const bare = readStreet({ v: 1, streets: [{ line: [[-80, -14], [80, -14]], width: 8, pavement: [3, 3], paving: 'asphalt' }], houses: [{ outline: [[20, -10], [40, -10], [40, 5], [20, 5]], eaves: 16 }], cars: [{ at: [0, -17], angle: 90, kind: 'hatch', color: '#223344' }] }).spec, all = passersBy(bare);
    expect(bare.houses.length, 'a house without a height is no house').toBe(1);
    expect(all.length).toBeGreaterThan(4); expect(passersBy(s)).toEqual([]);
    for (const p of all) { expect(Math.abs(p.at[1] + 14)).toBeGreaterThan(4.5); expect(p.at[0] > 20 && p.at[0] < 40 && p.at[1] > -10).toBe(false); }
  });
  it('paints no line along or under a parked car: only the ends of its place, clear of its body', () => {
    const street = createStreet({ spec: s, sky: SKY, quality: 'high' }), m = street.group.getObjectByName('street-marks') as THREE.Mesh, p = m.geometry.getAttribute('position'), kind = m.geometry.getAttribute('mark'), near = s.cars.filter((c) => Math.hypot(...c.at) < 90);
    expect(near.length).toBeGreaterThan(20);
    let closest = Infinity;
    for (const c of near) { const w = (c.angle * Math.PI) / 180; for (let i = 0; i < p.count; i++) { if (kind.getZ(i) > 0.5) continue; const e = p.getX(i) - c.at[0], n = -p.getZ(i) - c.at[1], along = Math.abs(e * Math.sin(w) + n * Math.cos(w)), across = Math.abs(e * Math.cos(w) - n * Math.sin(w)); if (across < 1) closest = Math.min(closest, along); } }
    expect(closest).toBeGreaterThan(2.15);
    street.dispose();
  });
});

describe('small things', () => {
  const box = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!; };
  it('lets a row of hedges close up: every piece fills its 2.2 m, at each level, and is leafy up close', () => {
    for (const n of [210, 120, 0]) { const b = box(hedge(n)); expect(b.max.x, `${n}`).toBeGreaterThanOrEqual(1.1); expect(b.min.x, `${n}`).toBeLessThanOrEqual(-1.1); expect(b.max.y).toBeLessThan(1.7); expect(b.min.y).toBeGreaterThanOrEqual(0); }
    expect([...(hedge(210).getAttribute('look').array as Float32Array)].filter((_, i) => i % 4 === 2).filter((k) => k === LOOK.leaf).length).toBe(210 * 4);
  });
  it('makes things as big as people know them, on the ground, facing outward', () => {
    for (const [g, w, h, d] of [[table(), 1.8, 0.75, 1.5], [shelter(), 3, 2.6, 3], [dome(), 1.24, 0.62, 1.24], [cafe(), 2.66, 2.68, 2.66], [farPerson(false), 0.56, 1.73, 0.31], [farPerson(true), 0.56, 1.73, 0.7], [farCar(), 2.1, 1.48, 4.31], [farCar(true), 1.83, 1.44, 4.26]] as const) {
      const b = box(g), p = g.getAttribute('position'), nrm = g.getAttribute('normal'), i = g.index!;
      expect(b.max.x - b.min.x).toBeCloseTo(w, 0); expect(b.max.y).toBeGreaterThan(h - 0.15); expect(b.max.y).toBeLessThan(h + 0.15); expect(b.max.z - b.min.z).toBeCloseTo(d, 0); expect(b.min.y).toBeGreaterThanOrEqual(-1e-6);
      const v = (k: number) => new THREE.Vector3().fromBufferAttribute(p, i.getX(k)), n = new THREE.Vector3();
      for (let k = 0; k < i.count; k += 3) { const a = v(k), c = v(k + 1).sub(a).cross(v(k + 2).sub(a)); if (c.length() > 1e-9) expect(c.dot(n.fromBufferAttribute(nrm, i.getX(k)))).toBeGreaterThan(0); }
    }
  });
});

describe('balconies', () => {
  // The street's houses right across from the home, one of them with balconies for sure: many of the same.
  const row = readStreet({ v: 1, houses: Array.from({ length: 8 }, (_, i) => ({ outline: [[-60 + i * 15, -30], [-45 + i * 15, -30], [-45 + i * 15, -18], [-60 + i * 15, -18]], eaves: 16, wall: { look: 'plaster' }, windows: { style: 'cross', floors: 5 } })), streets: [{ line: [[-80, -10], [80, -10]], width: 8, pavement: [3, 3], paving: 'asphalt' }] }).spec;
  const bits = (quality: Quality) => { const s = createStreet({ spec: row, sky: SKY, quality }), m = s.group.getObjectByName('street-bits') as THREE.Mesh, a = m.geometry.getAttribute('tone').array as Float32Array; s.dispose(); return [...a].filter((v, i) => i % 4 === 3 && v > 1.5).length / 4; };
  it('have real bars up close on a computer, and flat panes with drawn bars on a phone: never a solid black box', () => {
    expect(bits('high')).toBe(0);
    const low = bits('low');
    expect(low).toBeGreaterThan(3); expect(low % 3).toBe(0);
  });
});

describe('making a street', () => {
  const spec = readStreet(demoStreet()).spec;
  it('keeps the trees of the season that is asked for last, whichever file comes first', async () => {
    const slow: (() => void)[] = [], at = (globalThis.fetch as (u: string) => Promise<unknown>);
    vi.stubGlobal('fetch', async (u: string) => { if (u.includes('bare')) await new Promise<void>((r) => slow.push(r)); return at(u); });
    const { createStreet: fresh } = await freshStreet(), s = fresh({ spec, sky: { ...SKY, season: 'winter' }, quality: 'low' }), done = s.load();
    s.setSky({ ...SKY, season: 'summer' });
    await vi.waitFor(() => expect(tree(s)).toBeGreaterThan(500), { timeout: 30_000 });
    const leafy = tree(s);
    slow.forEach((go) => go());
    await done;
    expect(tree(s)).toBe(leafy);
    s.dispose();
  }, 60_000);
  it('stops between two pieces when it is no longer wanted', async () => {
    let rests = 0;
    expect(await createStreetSlowly({ spec, sky: SKY, quality: 'low' }, async () => ++rests < 3)).toBeNull();
    expect(rests).toBe(3);
  });
  it('draws what is see-through before the home’s glass and the owner’s photos, what is solid after the rooms', () => {
    const s = createStreet({ spec, sky: SKY, quality: 'high' });
    let clear = 0, solid = 0;
    s.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!m || o === s.dome) { if (!m) expect(o.renderOrder, `${o.type} ${o.name}`).toBe(0); return; }
      if (m.transparent) { clear++; expect(o.renderOrder, o.name).toBeLessThan(0); } else { solid++; expect(o.renderOrder, o.name).toBeGreaterThan(0); }
    });
    expect(clear).toBeGreaterThan(3); expect(solid).toBeGreaterThan(8);
    s.dispose();
  });
  it('is whole when no file ever comes', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 500 }));
    const s = createStreet({ spec, sky: SKY, quality: 'low' });
    await s.load();
    expect(drawn(s, [0, 1.7, 0])).toBeGreaterThan(20_000);
    s.dispose();
  });
  it('changes between fine and plain in place', () => {
    const s = createStreet({ spec, sky: SKY, quality: 'high' }), fine = drawn(s, [0, 1.7, 0]);
    s.setQuality('low');
    expect(drawn(s, [0, 1.7, 0])).toBeLessThan(fine * 0.6);
    expect(s.group.children.length).toBeGreaterThan(3);
    s.dispose();
  });
});

describe('shadows of what stands on the ground', () => {
  const named = (s: Street, n: string) => s.group.getObjectByName(n) as THREE.Mesh<THREE.InstancedBufferGeometry> | undefined;
  it('keeps every person’s outline from eight ways round: feet at the bottom, wider from the side when walking', () => {
    const t = outlineSheet([farPerson(true), farPerson(false)]), { data, width, height } = t.image as { data: Uint8Array; width: number; height: number }, W = width / 8, H = height / 2;
    const span = (row: number, way: number) => { let lo = W, hi = -1; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(row * H + y) * width + way * W + x]! > 100) { lo = Math.min(lo, x); hi = Math.max(hi, x); } return hi - lo; };
    expect(span(0, 2)).toBeGreaterThan(span(1, 2)); // from the side: a step against feet together
    expect(span(1, 0)).toBeGreaterThan(span(1, 2)); // shoulders are wider than a body is deep
    for (let way = 0; way < 8; way++) { expect(data.subarray(way * W + 2 * width, way * W + 2 * width + W).some((v) => v > 0)).toBe(true); expect(data[(H - 1) * width + way * W + W / 2]).toBe(0); }
  });
  it('gives people, cars and lamps one draw each kind, and stands nobody right under the home', () => {
    const spec = demoStreet(), s = createStreet({ spec, sky: SKY, quality: 'high' }), folk = spec.things.filter((t) => ['walker', 'person', 'caller'].includes(t.kind));
    const bikes = spec.things.filter((t) => t.kind === 'bike' && Math.hypot(...t.at) < 150); // a bicycle's shadow is its outline too, in the same draw
    expect(bikes.length).toBeGreaterThan(5);
    expect(named(s, 'street-people-shade')!.geometry.instanceCount).toBe(folk.length + bikes.length);
    expect(named(s, 'street-cast')!.geometry.instanceCount).toBeGreaterThan(40);
    expect(Math.min(...folk.map((t) => Math.hypot(...t.at)))).toBeGreaterThan(13);
    s.dispose();
  });
});

it('a few cars are on their way: in their lane, clear of everything, the same ones every time, with their light before them', () => {
  const spec = demoStreet(), cars = driving(spec), far = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  expect(cars.length).toBeGreaterThan(2); expect(cars.length).toBeLessThanOrEqual(10);
  expect(driving(demoStreet())).toEqual(cars);
  for (const c of cars) {
    for (const o of [...spec.cars.map((q) => ({ at: q.at, m: 1.95 })), ...spec.things.map((t) => ({ at: t.at, m: 3 })), ...spec.crossings.map((q) => ({ at: q.at, m: 7 }))]) expect(far(c.at, o.at)).toBeGreaterThanOrEqual(o.m);
    const w = (c.angle * Math.PI) / 180, a = { x0: c.at[0] - 25, y0: c.at[1] - 25, cell: 1, cells: 50 }, flat = new Float32Array(2500), read = (on: number) => flat[Math.floor(25 + Math.cos(w) * on) * 50 + Math.floor(25 + Math.sin(w) * on)]!;
    beams([c], a, flat, () => true);
    expect(read(7)).toBeGreaterThan(0.15); expect(read(-7)).toBe(0); expect(read(20)).toBe(0);
  }
});

it('things that come into view when a panel moves the picture aside are drawn, though the camera stands still', () => {
  const s = createStreet({ spec: demoStreet(), sky: SKY, quality: 'high' }), cam = new THREE.PerspectiveCamera(30, 1.5, 0.1, 2600), crowd = s.group.getObjectByName('street-cast')!.parent as THREE.LOD;
  cam.position.set(30, 30, 30); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); s.group.updateMatrixWorld(true);
  const places = () => { crowd.update(cam); return crowd.children.flatMap((o) => { const m = o as THREE.InstancedMesh; return m.isInstancedMesh ? [...(m.instanceMatrix.array as Float32Array).slice(0, m.count * 16)].filter((_, i) => i % 16 === 12) : []; }).sort().join(); };
  const before = places();
  cam.setViewOffset(1500, 1000, 400, 0, 1500, 1000);
  expect(places()).not.toBe(before);
  s.dispose();
});

it('only your eye says which house stands before the rooms: a mirror’s camera and the blind ones that draw shadows wake nothing', async () => {
  const wake = vi.fn(), s = createStreet({ spec: demoStreet(), sky: SKY, quality: 'low', wake }), crowd = s.group.getObjectByName('street-cast')!.parent as THREE.LOD;
  const at = (y: number, data = {}) => { const c = new THREE.PerspectiveCamera(70, 1.25, 0.1, 2600); c.position.set(1, y, 2); c.updateMatrixWorld(); Object.assign(c.userData, data); return c; };
  s.clearView(false, false, [[0, 0, 7]]); // the home open, or you walking in it
  s.group.updateMatrixWorld(true);
  const woken = async (c: THREE.Camera) => { wake.mockClear(); crowd.update(c); await Promise.resolve(); return wake.mock.calls.length; };
  const you = at(8);
  await woken(you); await woken(you);
  expect(await woken(you)).toBe(0); // you stand still
  for (const other of [at(-1e5, { blind: true }), at(-1e4, { blind: true }), at(30, { mirror: true })]) {
    expect(await woken(other)).toBe(0);
    expect(await woken(you)).toBe(0);
  }
  s.dispose();
});

it('a shadow goes with its thing: from too far off to see anybody, nobody throws one', () => {
  const s = createStreet({ spec: demoStreet(), sky: SKY, quality: 'low' }), cam = new THREE.PerspectiveCamera(30, 0.5, 0.1, 2600), crowd = s.group.getObjectByName('street-people-shade')!.parent as THREE.LOD;
  const on = (h: number) => { cam.position.set(20, h, 20); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); s.group.updateMatrixWorld(true); crowd.update(cam); return [...((crowd.getObjectByName('street-people-shade') as THREE.Mesh).geometry.getAttribute('on').array as Float32Array)].reduce((a, b) => a + b, 0); };
  expect(on(30)).toBeGreaterThan(0);
  expect(on(900)).toBe(0);
  expect(on(30)).toBeGreaterThan(0);
  s.dispose();
});

describe('the street seen from the air', () => {
  const kinds = ['man', 'coat', 'pack', 'long', 'skirt'], isFolk = (n: string) => kinds.some((k) => n.startsWith(`street-${k}-`));
  const from = (s: Street, h: number) => { const cam = new THREE.PerspectiveCamera(30, 0.5, 0.1, 2600), crowd = s.group.getObjectByName('street-under')!.parent as THREE.LOD; cam.position.set(-h * 0.7, h, h * 0.7); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); s.group.updateMatrixWorld(true); crowd.update(cam); return crowd; };
  it('is still full of people on a phone, all the far ones in one draw', () => {
    const s = createStreet({ spec: demoStreet(), sky: SKY, quality: 'low' }), folk = from(s, 105).children.filter((o) => isFolk(o.name) && (o as THREE.InstancedMesh).count > 0) as THREE.InstancedMesh[];
    expect(folk.reduce((n, m) => n + m.count, 0)).toBeGreaterThan(30);
    expect(folk.length).toBe(1);
    s.dispose();
  });
  it('has a soft dark under everybody who is drawn, and none where nobody is', () => {
    const s = createStreet({ spec: demoStreet(), sky: SKY, quality: 'low' }), g = (h: number) => (from(s, h).getObjectByName('street-under') as THREE.Mesh).geometry;
    const lit = (h: number) => { const a = g(h), on = a.getAttribute('on'), blob = a.getAttribute('blob'); let n = 0; for (let i = 0; i < on.count; i += 4) if (blob.getW(i) > 1.5 && on.getX(i) > 0.5) n++; return n; };
    expect(lit(105)).toBeGreaterThan(30); expect(lit(900)).toBe(0);
    s.dispose();
  });
  it('has somebody on every crossing round the home', () => {
    const s = demoStreet(), near = s.crossings.filter((c) => Math.hypot(...c.at) < 48);
    expect(near.length).toBeGreaterThan(5);
    for (const c of near) expect(s.things.some((t) => t.kind === 'walker' && Math.hypot(t.at[0] - c.at[0], t.at[1] - c.at[1]) < c.length / 2 + 1), `${c.at}`).toBe(true);
  });
  it('gives the far town roofs with a slope to draw dormers on, and leaves them plain without a graphics card', () => {
    const slopes = () => { const s = createStreet({ spec: demoStreet(), sky: SKY, quality: 'high' }), a = (s.group.getObjectByName('street-far') as THREE.Mesh).geometry.getAttribute('at'); let n = 0; for (let i = 0; i < a.count; i++) if (a.getZ(i) < -1.5) n++; s.dispose(); return n; };
    expect(slopes()).toBeGreaterThan(500);
    drawPlain(true);
    try { expect(slopes()).toBe(0); } finally { drawPlain(false); }
  });
});

describe('the houses round the home stand out of their walls', () => {
  it('on a computer in the one mesh that was there, and nothing new without a graphics card', () => {
    const bits = (plain: boolean) => { if (plain) drawPlain(true); try { const s = createStreet({ spec: demoStreet(), sky: SKY, quality: 'high' }), all: THREE.Mesh[] = []; s.group.traverse((o) => { if (o.name === 'street-bits') all.push(o as THREE.Mesh); }); s.dispose(); expect(all).toHaveLength(1); return all[0]!.geometry.index!.count / 3; } finally { if (plain) drawPlain(false); } };
    expect(bits(false)).toBeGreaterThan(bits(true) + 30_000);
  });
});

describe('people on the street', () => {
  it('are caught in at least four steps of a walk, and no two on one crossing in the same one', () => {
    const spec = demoStreet(), s = createStreet({ spec, sky: SKY, quality: 'high' }), cam = new THREE.PerspectiveCamera(60, 1.6, 0.1, 2600), m = new THREE.Matrix4(), seen: { x: number; z: number; step: number; hair: number }[] = [];
    cam.position.set(0, 90, 60); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); s.group.updateMatrixWorld(true);
    s.group.traverse((o) => { if (o instanceof THREE.LOD) o.update(cam); });
    s.group.traverse((o) => { const p = o as THREE.InstancedMesh; if (!p.isInstancedMesh || !/^street-(man|coat|pack)-/.test(p.name)) return; const b = p.geometry.getAttribute('body'); for (let i = 0; i < p.count; i++) { p.getMatrixAt(i, m); seen.push({ x: m.elements[12]!, z: m.elements[14]!, step: b.getY(i), hair: Math.floor(b.getZ(i)) }); } });
    expect(new Set(seen.map((p) => p.step.toFixed(2))).size).toBeGreaterThanOrEqual(4);
    expect(new Set(seen.map((p) => p.hair)).size).toBeGreaterThanOrEqual(3);
    for (const c of spec.crossings.filter((o) => Math.hypot(...o.at) < 48)) {
      const on = seen.filter((p) => Math.hypot(p.x - c.at[0], -p.z - c.at[1]) < 3.5).map((p) => p.step.toFixed(2));
      expect(new Set(on).size, `${c.at}`).toBe(on.length);
    }
    s.dispose();
  });
});

it('with no moon up one side of the houses is a little paler, and still nothing throws a shadow', () => {
  const l = new StreetLight('low'), u = l.uniforms, night: StreetSky = { ...SKY, direction: { x: 0, y: -0.5, z: -0.8 }, sunIntensity: 0, lampGain: 1 };
  l.setSky({ ...night, side: { x: 2, y: 2, z: 0 } }, new THREE.Quaternion());
  expect(u.stSunTo.value.x).toBeCloseTo(Math.SQRT1_2); expect(u.stSunTo.value.z).toBeCloseTo(0);
  expect(u.stNoMoon.value).toBe(1); expect(u.stSunPart.value).toBe(0);
  const dark = u.stSunMap.value!.image.data as unknown as Uint16Array;
  expect(dark[dark.length / 2]).toBe(0x7bff); // all in the shade: no shadow has a side
  l.setSky(night, new THREE.Quaternion());
  expect(u.stSunTo.value.y).toBeLessThan(0);
  l.dispose();
});

describe('the ground past the near part (docs/STREET.md "Far away")', () => {
  it('still has its streets and green as one flat mesh, and only where there are any', () => {
    const made = (areas: unknown[], streets: unknown[]) => createStreet({ spec: readStreet({ v: 1, areas, streets }).spec, sky: SKY, quality: 'high' });
    const s = made([{ kind: 'grass', ring: [[400, 400], [440, 400], [440, 440], [400, 440]] }], [{ line: [[-500, 20], [500, 20]], width: 7, pavement: [2, 2] }]);
    const mesh = s.group.getObjectByName('street-beyond') as THREE.Mesh;
    expect(mesh.geometry.getAttribute('position').count).toBeGreaterThan(8);
    s.dispose();
    const small = made([], []);
    expect(small.group.getObjectByName('street-beyond')).toBeUndefined();
    small.dispose();
  });
});
