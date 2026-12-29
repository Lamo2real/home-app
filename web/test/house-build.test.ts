/** The house's triangles, made from its HouseSpec (docs/BUILDING.md "How it is built"). Numbers only, no WebGL. */
import { describe, expect, it } from 'vitest';
import { doorWays } from '../src/engine/build';
import { autoHouse } from '../src/engine/house/auto';
import { buildHouse, insetRing, onRoofs, openingLine, PIECES, roofRoom, type HouseMesh } from '../src/engine/house/build';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { HouseModel } from '../src/engine/house';
import { AJAR, CRACKS, OPEN, TEAR, type Panes, type Solid } from '../src/engine/house/mesh';
import { pointInRing } from '../src/lib/building';
import { houseMaterials, shopGlows, SHOPS, shopsOf, sortOf, wordStrokes } from '../src/engine/house/shops';
import { drawPlain } from '../src/engine/light/no-card';
import { bayLine, cleanHouse, houseHoles, housePlace, type HousePoint, type HouseSpec } from '../src/lib/house-spec';
import { DEMO_BUILDING } from '../src/providers/demo';
import type { Building, LayoutRoom, Wall } from '../../shared/contract';

/** A brick house of 10 x 8 m on two floors, the walls 6 m high, the home upstairs. */
const plain = (more: Partial<HouseSpec['bodies'][number]> = {}): HouseSpec => ({
  version: 1,
  frame: { on: 'plan', at: [0, 0], turn: 0 },
  ground: 0,
  materials: { wall: { kind: 'brick', colour: '#885544' }, roof: { kind: 'tiles', colour: '#774433' }, trim: { kind: 'plaster', colour: '#dddddd' } },
  windows: { w: { kind: 'window', width: 1.2, height: 1.4, reveal: 0.15 } },
  bodies: [{
    name: 'house', outline: [[0, 0], [10, 0], [10, 8], [0, 8]], foot: 0, top: 6, floors: [0, 3],
    fronts: [{ edges: [0], walls: [{ material: 'wall' }], windows: [{ window: 'w', x: [2, 5, 8], z: [0.8, 3.8] }] }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }],
    roof: { material: 'roof' }, ...more,
  }],
  home: { body: 0, floor: 1 },
});
const build = (s: HouseSpec, mine?: (x: number, z: number) => boolean) => {
  expect(cleanHouse(structuredClone(s)).error).toBeNull();
  return buildHouse(s, housePlace(s), mine);
};
type V = [number, number, number];
const at = (a: number[], i: number): V => [a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!];
/** Every triangle: its corners, its size, the way it is wound and the way it says it faces. */
function* triangles(s: Solid | Panes): Generator<{ p: [V, V, V]; area: number; way: V; said: V; first: number }> {
  for (let i = 0; i < s.index.length; i += 3) {
    const k = s.index.slice(i, i + 3), p = k.map((j) => at(s.pos, j)) as [V, V, V], u = p[1].map((v, j) => v - p[0][j]!) as V, w = p[2].map((v, j) => v - p[0][j]!) as V;
    const c: V = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...c);
    yield { p, area: l / 2, way: c.map((v) => v / (l || 1)) as V, said: at(s.nor, k[0]!), first: k[0]! };
  }
}
const all = (m: HouseMesh): (Solid | Panes)[] => [...Object.values(m.solid), ...Object.values(m.panes)];
const ys = (s: Solid | Panes) => s.pos.filter((_, i) => i % 3 === 1);

describe('a house from its spec', () => {
  it('turns every triangle the way it says it faces', () => {
    for (const s of all(build(DEMO_HOUSE))) for (const t of triangles(s)) if (t.area > 1e-3) {
      const facing = t.way[0] * t.said[0] + t.way[1] * t.said[1] + t.way[2] * t.said[2];
      if (facing < 0.95) throw new Error(`a triangle at ${t.p[0].map((v) => v.toFixed(2)).join()} is wound ${t.way.map((v) => v.toFixed(2)).join()} but says ${t.said.map((v) => v.toFixed(2)).join()}`);
    }
  });

  it('closes every kind of bay window from below and above, with a foot and a roof or without', () => {
    const shapes = [{ shape: 'box' }, { shape: 'canted', cant: 0.6 }, { shape: 'pointed', cant: 0.4 }, { shape: 'round' }] as const;
    for (const k of shapes) for (const dressed of [false, true]) {
      const bay = { ...k, x: [3, 6] as HousePoint, z: [2, 5] as HousePoint, out: 0.8, faces: [{ walls: [{ material: 'wall' }] }], ...(dressed ? { foot: { material: 'trim', down: 0.6 }, roof: { material: 'roof', rise: 0.5 } } : {}) };
      const m = build(plain({ fronts: [{ edges: [0], walls: [{ material: 'wall' }], bays: [bay] }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }] }));
      const line = bayLine(bay), covers = Math.abs(line.reduce((t, p, i) => { const q = line[(i + 1) % line.length]!; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
      // Seen straight from below and straight from above, what stands before the wall is as big as the bay: no hole in it.
      let under = 0, over = 0;
      for (const s of all(m)) for (const t of triangles(s)) if (t.p.every((q) => q[2] > -1e-6)) { const flat = t.area * t.way[1]; if (flat < 0) under -= flat; else over += flat; }
      const name = `${k.shape}${dressed ? ', dressed' : ''}`;
      expect(under, name).toBeGreaterThan(covers - 1e-4);
      expect(over, name).toBeGreaterThan(covers - 1e-4);
      if (!dressed) { expect(under, name).toBeCloseTo(covers, 4); expect(over, name).toBeCloseTo(covers, 4); }
      for (const s of all(m)) for (const t of triangles(s)) if (t.area > 1e-5) expect(t.way[0] * t.said[0] + t.way[1] * t.said[1] + t.way[2] * t.said[2], name).toBeGreaterThan(0.95);
    }
  });

  it('carries a bay on a foot of flat stones, the same on both sides', () => {
    const bay = { shape: 'canted' as const, cant: 0.7, x: [3, 6] as HousePoint, z: [2, 5] as HousePoint, out: 0.8, faces: [{ walls: [{ material: 'wall' }] }], foot: { material: 'trim', down: 0.6 } };
    const m = build(plain({ fronts: [{ edges: [0], walls: [{ material: 'wall' }], bays: [bay] }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }] })), TRIM = 2;
    const foot = [...triangles(m.solid.below)].filter((t) => m.solid.below.mat[t.first * 4] === TRIM && t.area > 1e-6 && t.said[1] < 0.9); // but for the lip's narrow top
    expect(foot.length).toBeGreaterThan(20);
    // Three walls, so three ways to face at every height: a twisted stone would be folded and face more ways.
    const ways = new Set(foot.map((t) => `${Math.min(...t.p.map((q) => q[1])).toFixed(3)} ${Math.max(...t.p.map((q) => q[1])).toFixed(3)} ${t.said.map((v) => v.toFixed(2)).join()}`)), heights = new Set([...ways].map((w) => w.split(' ').slice(0, 2).join()));
    expect(ways.size).toBe(heights.size * 3);
    const size = (left: boolean) => foot.filter((t) => Math.abs(t.said[0]) > 0.01 && t.said[0] < 0 === left).reduce((n, t) => n + t.area, 0);
    expect(size(true)).toBeCloseTo(size(false), 6);
    // It starts under the bay and ends in the wall, 0.6 m lower.
    const low = Math.min(...foot.flatMap((t) => t.p.map((q) => q[1])));
    expect(low).toBeCloseTo(2 - 3 - 0.6, 6);
    for (const t of foot) for (const q of t.p) if (q[1] < low + 1e-6) expect(q[2]).toBeCloseTo(0, 6);
  });

  it('rounds a wide arch finely enough that its corners do not show', () => {
    const w = { width: 2.4, height: 2.7, head: 'segment' as const, rise: 0.4 }, arc = openingLine(w).slice(2);
    for (let i = 1; i < arc.length - 1; i++) {
      const a = Math.atan2(arc[i]![1] - arc[i - 1]![1], arc[i]![0] - arc[i - 1]![0]), b = Math.atan2(arc[i + 1]![1] - arc[i]![1], arc[i + 1]![0] - arc[i]![0]), turn = Math.abs(b - a);
      expect((Math.min(turn, 2 * Math.PI - turn) * 180) / Math.PI).toBeLessThan(8);
    }
  });

  it('covers each wall once, all of it but its openings', () => {
    const m = build(plain());
    let front = 0, back = 0;
    for (const p of ['below', 'home', 'above'] as const) for (const t of triangles(m.solid[p])) {
      if (t.said[2] > 0.99 && t.p.every((q) => Math.abs(q[2]) < 1e-6)) front += t.area; // the plan's z runs down: the first wall looks down the plan
      if (t.said[2] < -0.99 && t.p.every((q) => Math.abs(q[2] + 8) < 1e-6)) back += t.area;
    }
    expect(front).toBeCloseTo(10 * 6 - 6 * 1.2 * 1.4, 4);
    expect(back).toBeCloseTo(60, 4);
    // Every opening is filled, as deep in the wall as it says.
    expect(m.windows).toBe(6);
    for (const p of ['below', 'home'] as const) for (const z of m.panes[p].pos.filter((_, i) => i % 3 === 2)) expect(z).toBeCloseTo(-0.15, 6);
  });

  it('comes apart at the home\'s floor: below, the home\'s floor, above, the roof', () => {
    const m = build(DEMO_HOUSE), [y0, y1] = m.heights.home;
    expect(Math.max(...ys(m.panes.below))).toBeLessThanOrEqual(y0);
    expect(Math.min(...ys(m.panes.home))).toBeGreaterThanOrEqual(y0);
    expect(Math.max(...ys(m.panes.home))).toBeLessThanOrEqual(y1);
    expect(Math.min(...ys(m.panes.above))).toBeGreaterThanOrEqual(y1);
    // No wall is drawn across a cut: each piece's own big walls end at it.
    for (const [p, from, to] of [['below', -Infinity, y0], ['home', y0, y1], ['above', y1, Infinity]] as const) for (const t of triangles(m.solid[p])) {
      if (t.area < 3 || Math.abs(t.said[1]) > 0.1) continue;
      expect(Math.min(...t.p.map((q) => q[1]))).toBeGreaterThanOrEqual(from - 1e-6);
      expect(Math.max(...t.p.map((q) => q[1]))).toBeLessThanOrEqual(to + 1e-6);
    }
    expect(m.tallest).toBeGreaterThan(m.heights.top);
  });

  it.each<[string, Building]>([
    ['the demo\'s block without a spec', DEMO_BUILDING],
    ['a small house with a pitched roof', { ...DEMO_BUILDING, footprint: [[0, 0], [9, 0], [9, 7], [0, 7]], holes: undefined, levels: 2, floor: 0, roof: 'pitched' }],
    ['a tower', { ...DEMO_BUILDING, footprint: [[0, 0], [24, 0], [24, 24], [0, 24]], holes: undefined, levels: 22, floor: 9 }],
    ['a huge block', { ...DEMO_BUILDING, footprint: [[0, 0], [180, 0], [180, 90], [0, 90]], holes: [[[16, 16], [164, 16], [164, 74], [16, 74]]], levels: 8, floor: 2 }],
    ['one floor', { ...DEMO_BUILDING, holes: undefined, levels: 1, floor: 0 }],
    ['a slanted outline', { ...DEMO_BUILDING, footprint: [[0, 0], [14, 3], [19, 12], [9, 21], [-3, 11]], holes: undefined, levels: 5, floor: 4, roof: 'pitched' }],
  ])('builds %s within the budget, all of it facing out', (_, b) => {
    const m = build(autoHouse(b));
    expect(m.triangles).toBeGreaterThan(100);
    expect(m.triangles).toBeLessThan(80_000);
    expect(PIECES.filter((p) => m.solid[p].triangles).length + Object.values(m.panes).filter((p) => p.triangles).length).toBeLessThanOrEqual(7);
    for (const s of all(m)) for (const v of s.pos) expect(Number.isFinite(v)).toBe(true);
    for (const s of all(m)) for (const t of triangles(s)) if (t.area > 1e-5) expect(t.way[0] * t.said[0] + t.way[1] * t.said[1] + t.way[2] * t.said[2]).toBeGreaterThan(0.5);
  });

  it('has a few cracks in its plaster, each a strip that starts right beside an opening', () => {
    const m = build(autoHouse(DEMO_BUILDING)); let cracks = 0;
    for (const s of PIECES.map((p) => m.solid[p])) for (let i = 0; i < s.uv.length; i += 2) if (Math.floor(s.uv[i]! / TEAR + 0.25) === CRACKS) cracks++;
    expect(cracks / 2).toBeGreaterThan(3); expect(cracks / 2).toBeLessThanOrEqual(80);
  });

  it('dresses a house without a spec as such houses are: all of it within the spec\'s own rules, whatever the outline', () => {
    const seen = { bays: 0, balconies: 0, gables: 0, dormers: 0, quoins: 0 };
    for (let k = 0; k < 240; k++) {
      const a = 8 + ((k * 7.3) % 60), d = 7 + ((k * 3.7) % 24), flat = k % 2 === 0;
      const footprint: [number, number][] = k % 3 ? [[0, 0], [a, 0], [a, d], [0, d]] : [[0, 0], [a, 0], [a, d], [a / 2, d], [a / 2, d + 9], [0, d + 9]];
      const s = autoHouse({ ...DEMO_BUILDING, footprint, holes: undefined, levels: 1 + (k % 11), floor: 0, levelHeight: 2.6 + (k % 7) * 0.15, roof: flat ? 'flat' : 'pitched' }), b = s.bodies[0]!;
      expect(cleanHouse(structuredClone(s)), `${a} x ${d}`).toEqual({ spec: s, error: null });
      if (b.fronts.some((f) => f.bays?.length)) seen.bays++;
      if (b.fronts.some((f) => f.balconies?.length)) seen.balconies++;
      if (b.roof.gable) seen.gables++;
      if (b.roof.dormers?.length) seen.dormers++;
      if (b.quoins?.length) seen.quoins++;
      if (flat) expect(b.roof.gable ?? b.roof.dormers).toBeUndefined();
      expect(autoHouse({ ...DEMO_BUILDING, footprint, holes: undefined, levels: 1 + (k % 11), floor: 0, levelHeight: 2.6 + (k % 7) * 0.15, roof: flat ? 'flat' : 'pitched' })).toEqual(s);
    }
    // Some have each of these, never all of them.
    for (const [what, n] of Object.entries(seen)) { expect(n, what).toBeGreaterThan(15); expect(n, what).toBeLessThan(225); }
  });

  const made = (w: number, d: number, more: Partial<Building> = {}, at = 0): Building => ({ ...DEMO_BUILDING, footprint: [[at, 0], [at + w, 0], [at + w, d], [at, d]], holes: undefined, levels: 2, floor: 0, roof: 'pitched', ...more });
  const doorsOf = (s: HouseSpec, window = 'door') => s.bodies[0]!.fronts.flatMap((f) => (f.windows ?? []).filter((g) => g.window === window).flatMap((g) => g.x));

  it('gives neighbouring small houses their own paint and door, each with a way in at the front and the back', () => {
    const row = Array.from({ length: 12 }, (_, k) => autoHouse(made(9, 7, {}, k * 11)));
    expect(new Set(row.map((s) => s.materials.wall!.colour)).size).toBeGreaterThan(3);
    expect(new Set(row.map((s) => s.windows.door!.colour)).size).toBeGreaterThan(2);
    for (const s of row) {
      expect(cleanHouse(structuredClone(s)).error).toBeNull();
      expect(doorsOf(s)).toHaveLength(1);
      expect(doorsOf(s, 'back')).toHaveLength(1);
    }
  });

  it('puts nothing over a front door that would poke into the eaves or through the cornice', () => {
    for (let k = 0; k < 60; k++) for (const [levels, levelHeight] of [[1, 2.6], [1, 3], [2, 2.6], [5, 2.6], [5, 3.4]] as const) {
      const s = autoHouse(made(9 + (k % 5), 7, { levels, levelHeight }, k * 17)), door = s.windows.door!, b = s.bodies[0]!, low = levels > 2 ? b.floors![1]! : b.top;
      const top = door.surround?.top, lip = door.surround?.width ?? 0;
      // How far up each thing over a door reaches (build.ts `opening`).
      const reach = door.height + 0.03 + Math.max(door.lamp ? 0.51 : 0, top === 'gable' ? lip + 0.15 + 0.2 * (door.width + 2 * lip + 0.14) : top === 'hood' ? lip + 0.15 : top === 'key' ? lip + 0.1 : lip);
      expect(reach, `${k}: ${levels} floors of ${levelHeight} m, ${top ?? 'lamp'}`).toBeLessThan(levels === 2 ? low + 0.8 : low);
    }
  });

  const WALLS = ['plaster #ddd3bd', 'plaster #cfa287', 'plaster #cfa287', 'brick #8c5645', 'plaster #ddd3bd', 'brick #7f5a4c'];

  // A person's house must not change under them: the walls of a house known only from the map come from its outline alone.
  it('keeps the walls a house had before: brick stays brick, and no colour changes', () => {
    const walls = ([[9, 7, 2], [12, 9, 2], [20, 14, 3], [30, 14, 5], [24, 12, 8], [72, 12, 5]] as const).map(([w, d, levels]) => { const m = autoHouse(made(w, d, { levels })).materials.wall!; return `${m.kind} ${m.colour}`; });
    expect(walls).toEqual(WALLS);
  });

  it('gives a long block a door for every stair, a good way apart', () => {
    const s = autoHouse(made(72, 12, { levels: 5 }));
    expect(cleanHouse(structuredClone(s)).error).toBeNull();
    const long = s.bodies[0]!.fronts.map((f) => (f.windows ?? []).filter((g) => g.window === 'door' || g.window === 'stair').flatMap((g) => g.x).sort((p, q) => p - q)).filter((x) => x.length > 1);
    expect(long.length).toBeGreaterThan(0);
    for (const x of long) x.slice(1).forEach((v, i) => expect(v - x[i]!).toBeGreaterThan(10));
    // The further doors are framed, in the front door's quiet colour: no bright slabs between the shops.
    expect(s.windows.stair).toMatchObject({ colour: s.windows.door!.colour, surround: { material: 'trim' } });
    expect(['#4b3322', '#2f3b3f']).toContain(s.windows.door!.colour);
    expect(build(s).triangles).toBeLessThan(80_000);
  });

  it('keeps the roof the map says round a courtyard, unless the wings are too narrow to carry one', () => {
    const court = (in_: number): Building => made(30, 30, { levels: 4, holes: [[[in_, in_], [30 - in_, in_], [30 - in_, 30 - in_], [in_, 30 - in_]]] });
    const wide = autoHouse(court(9)), narrow = autoHouse(court(1.5));
    expect(cleanHouse(structuredClone(wide)).error).toBeNull();
    expect(wide.bodies[0]!.roof.slopes).toBeDefined();
    expect(narrow.bodies[0]!.roof.slopes).toBeUndefined();
    expect(build(wide).heights.top).toBeGreaterThan(build(autoHouse({ ...court(9), roof: 'flat' })).heights.top);
  });

  it('stands wherever the frame puts it: turned, moved, and the same size', () => {
    const s = plain(), m = buildHouse(s, housePlace({ frame: { on: 'map', at: [40, 20], turn: 30 } }, 0, [0, 0])), xs = m.solid.home.pos.filter((_, i) => i % 3 === 0), zs = m.solid.home.pos.filter((_, i) => i % 3 === 2);
    expect(Math.hypot(xs[0]! - 40, zs[0]! + 20)).toBeLessThan(0.01);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(10 * Math.cos(Math.PI / 6) + 8 * Math.sin(Math.PI / 6), 1);
    for (const t of triangles(m.solid.home)) if (t.area > 1e-6) expect(t.way[0] * t.said[0] + t.way[1] * t.said[1] + t.way[2] * t.said[2]).toBeGreaterThan(0.99);
  });

  it('marks the home\'s windows: those the spec names, else those the home\'s rooms are behind', () => {
    const home = (m: HouseMesh) => Object.entries(m.panes).flatMap(([p, q]) => q.info.filter((v, i) => i % 4 === 3 && v & 1).map(() => p)).length / 4;
    expect(home(build(plain()))).toBe(0);
    expect(home(build(plain(), (x) => x > 4))).toBe(2);
    const named = plain(); named.home.windows = [{ edge: 0, x: [1, 3] }];
    const m = build(named, () => true);
    expect(home(m)).toBe(1);
    expect(m.panes.below.info.filter((v, i) => i % 4 === 3 && v)).toEqual([]);
  });

  it('marks the piece of wall right before the home\'s rooms, with its windows, and nothing else', () => {
    // The home upstairs, behind the front wall from x 4 on: the wall is one piece from 3 to 4.4, so it is parted there.
    const s = plain({ things: [{ kind: 'chimney', at: [8, 1], size: [0.8, 0.8, 1.2], material: 'wall' }], trims: [{ z: 4, profile: [[0, 0], [0.1, 0], [0.1, 0.2], [0, 0.2]], material: 'trim' }] });
    const mine = (x: number, z: number) => x > 4 && x < 9.4 && z > -1.05, m = build(s, mine), none = build(s);
    let out = 0;
    for (const p of PIECES) for (const t of triangles(m.solid[p])) {
      const mark = m.solid[p].mat[t.first * 4 + 2]! >> 1, x = (t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3;
      if (!mark) continue;
      expect(p).toBe('home');
      expect(x).toBeGreaterThan(4 - 1e-6); expect(x).toBeLessThan(9.4 + 0.13);
      if (t.said[2] > 0.99 && t.p.every((q) => Math.abs(q[2]) < 1e-6)) out += t.area;
    }
    // All of the wall that is before the rooms, to a quarter of a metre: 3 m high, less its two windows.
    expect(out).toBeGreaterThan((9.4 - 4 - 0.26) * 3 - 2 * 1.2 * 1.4);
    expect(out).toBeLessThan((9.4 - 4 + 0.26) * 3 - 2 * 1.2 * 1.4);
    const panes = (k: HouseMesh) => Object.entries(k.panes).flatMap(([p, q]) => q.info.flatMap((v, i) => (i % 16 === 3 && v & 2 ? [p] : [])));
    expect(panes(m)).toEqual(['home', 'home']);
    // Without rooms nothing is marked, and the house is the same but for the two extra seams.
    expect(panes(none)).toEqual([]);
    for (const p of PIECES) expect(none.solid[p].mat.filter((v, i) => i % 4 === 2 && v & 2)).toEqual([]);
    expect(m.triangles - none.triangles).toBeLessThan(40);
    // The shader reads the marks apart: what closes the house from above, and what is before the rooms.
    const kinds = (k: HouseMesh, q: 'home' | 'roof') => { const g = k.solid[q].geometry().getAttribute('hsMat'); return [...new Set(Array.from({ length: g.count }, (_, i) => g.getZ(i)))].sort(); };
    expect(kinds(m, 'home')).toEqual([0, 2]);
    expect(kinds(m, 'roof')).toEqual([0, 1]);
  });

  it('takes corner stones round the corner, also onto a wall that has none of its own, and never over a window', () => {
    const stones = { edges: [0], material: 'trim', z: [1, 5] as HousePoint, long: 0.6, short: 0.4, height: 0.4, out: 0.04 };
    const m = build(plain({ quoins: [stones] })), t = PIECES.flatMap((p) => [...triangles(m.solid[p])].filter((v) => m.solid[p].mat[v.first * 4] === 2));
    // On the wall with stones, and round both its corners on the walls next door; seen along the wall, the joints are no gaps.
    for (const [side, x] of [[1, 10], [-1, 0]] as const) {
      expect(t.some((v) => v.said[0] * side > 0.99 && v.p.every((q) => Math.abs(q[0] - x - side * 0.04) < 1e-6))).toBe(true);
      const back = t.filter((v) => v.said[0] * side > 0.99 && v.p.every((q) => Math.abs(q[0] - x) > 0.025 && Math.abs(q[0] - x) < 0.035 && q[2] < 0.04)).reduce((n, v) => n + v.area, 0);
      expect(back).toBeGreaterThan(4 * 0.38);
    }
    // A window half a metre from the corner: the stones stop before its frame.
    const near = build(plain({ quoins: [stones], fronts: [{ edges: [0], walls: [{ material: 'wall' }], windows: [{ window: 'w', x: [1.1], z: [0.8, 3.8] }] }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }] }));
    for (const p of PIECES) for (const v of triangles(near.solid[p])) if (near.solid[p].mat[v.first * 4] === 2 && v.said[2] > 0.99) for (const q of v.p) if (q[0] < 5) expect(q[0]).toBeLessThan(0.5);
  });

  it('runs a rain pipe down the wall, in the pieces the house comes apart in', () => {
    const pipe = { edge: 0, x: 9.5, z: [0.3, 5.8] as HousePoint, material: 'trim' }, m = build(plain({ pipes: [pipe] })), y0 = m.heights.home[0];
    const of = (p: 'below' | 'home') => [...triangles(m.solid[p])].filter((v) => m.solid[p].mat[v.first * 4] === 2).flatMap((v) => v.p);
    expect(of('below').length).toBeGreaterThan(20); expect(of('home').length).toBeGreaterThan(20);
    for (const q of [...of('below'), ...of('home')]) { expect(Math.abs(q[0] - 9.5)).toBeLessThan(0.12); expect(q[2]).toBeGreaterThan(-0.02); expect(q[2]).toBeLessThan(0.22); }
    expect(Math.max(...of('below').map((q) => q[1]))).toBeLessThan(y0 + 0.06);
    expect(cleanHouse(structuredClone(plain({ pipes: [{ ...pipe, edge: 9 }] }))).error).toContain('pipes[0].edge');
  });

  it('gives everything on a wall that wall\'s number, and a house apart none', () => {
    // The demo house: the flat pieces of a wall have its number, and what has a number is near that wall.
    const m = build(DEMO_HOUSE), edges = m.rings.reduce((n, r) => n + r.outline.length + r.holes.flat().length, 0);
    expect(m.walls).toHaveLength(edges);
    const seen = new Set<number>(), same = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-3);
    let right = 0, wrong = 0;
    for (const p of PIECES) for (const t of triangles(m.solid[p])) {
      const k = m.solid[p].mat[t.first * 4 + 3]!, w = m.walls[k - 1], off = (q: V, [nx, nz, c]: [number, number, number]) => nx * q[0] + nz * q[2] - c;
      seen.add(k);
      // Its own wall's bays stand out of it, its windows are sunk, its slope of the roof and its dormers lie behind it (a house lower than the home's floor keeps its roof with the floors below).
      if (w) for (const q of t.p) { expect(off(q, w)).toBeLessThan(1.6); expect(off(q, w)).toBeGreaterThan(p === 'roof' || p === 'below' ? -3.2 : -0.6); }
      const flat = p === 'roof' ? undefined : m.walls.find((n) => t.said[0] * n[0] + t.said[2] * n[1] > 0.999 && t.p.every((q) => Math.abs(off(q, n)) < 1e-4));
      if (flat) { if (w && same(w, flat)) right += t.area; else wrong += t.area; }
    }
    // Only where a moulding stops at a corner does its end lie flat in the next wall's line.
    expect(right).toBeGreaterThan(1500);
    expect(wrong / right).toBeLessThan(0.001);
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: edges + 1 }, (_, i) => i));
    // A house across the yard is seen from all sides; one built onto the home's is not.
    const near = (x: number): HouseSpec['bodies'][number] => ({ ...plain().bodies[0]!, name: 'next', outline: [[x, 0], [x + 6, 0], [x + 6, 8], [x, 8]], fronts: [{ edges: [0, 1, 2, 3], walls: [{ material: 'wall' }] }] });
    const two = (x: number) => { const s = plain(); s.bodies = [...s.bodies, near(x)]; return build(s); };
    expect(two(10).walls).toHaveLength(8);
    const apart = two(20);
    expect(apart.walls).toHaveLength(4);
    for (const p of PIECES) for (const t of triangles(apart.solid[p])) if (t.p[0][0] > 15) expect(apart.solid[p].mat[t.first * 4 + 3]).toBe(0);
  });

  it('carries mouldings round a corner, and round the bay windows when asked', () => {
    const wall = [{ material: 'wall' }], bays = [{ x: [2, 5] as [number, number], z: [3, 6] as [number, number], out: 0.8, shape: 'box' as const, faces: [{ walls: wall }] }];
    const trim = (round?: boolean | number[]) => ({ z: 5, profile: [[0, 0], [0.1, 0], [0.1, 0.2], [0, 0.2]] as HousePoint[], material: 'trim', ...(round === undefined ? {} : { round }) });
    const reach = (round?: boolean | number[]) => {
      const m = build(plain({ fronts: [{ edges: [0], walls: wall, bays }, { edges: [1, 2, 3], walls: wall }], trims: [trim(round)] }));
      const p = (['home'] as const).flatMap((k) => [...triangles(m.solid[k])].filter((t) => m.solid[k].mat[t.first * 4] === 2).flatMap((t) => t.p));
      return { front: Math.max(...p.map((q) => q[2])), right: Math.max(...p.map((q) => q[0])), left: Math.min(...p.map((q) => q[0])) };
    };
    const near = (a: Record<string, number>, b: Record<string, number>) => Object.entries(b).forEach(([k, v]) => expect(a[k], k).toBeCloseTo(v, 6));
    near(reach(), { front: 0.1, right: 10.1, left: -0.1 });
    near(reach(true), { front: 0.9, right: 10.1, left: -0.1 });
    near(reach([0]), { front: 0.9 });
    near(reach([1]), { front: 0.1 });
  });

  it('gives a balcony a handrail over its front, and ends of another make, when the spec has them', () => {
    const wall = [{ material: 'wall' }], rail = { kind: 'sheet' as const, material: 'trim', height: 1 };
    const balcony = (more: object) => build(plain({ fronts: [{ edges: [0], walls: wall, balconies: [{ x: [3, 6], z: [3.1], out: 1, slab: { material: 'trim', thick: 0.15 }, rail: { ...rail, ...more } }] }, { edges: [1, 2, 3], walls: wall }] }));
    /** What stands out of the front wall: how high each material goes, and which of them face sideways over the floor. */
    const out = (m: HouseMesh) => {
      const s = m.solid.home, t = [...triangles(s)].filter((v) => v.p.some((q) => q[2] > 0.5)), of = (v: { first: number }) => s.mat[v.first * 4]!;
      return { high: [0, 1, 2].map((k) => Math.max(0, ...t.filter((v) => of(v) === k).flatMap((v) => v.p.map((q) => q[1])))), ends: [...new Set(t.filter((v) => Math.abs(v.said[0]) > 0.99 && v.area > 0.3).map(of))].sort() };
    };
    const [WALL, ROOF, TRIM] = [0, 1, 2], bare = out(balcony({})), full = out(balcony({ sides: 'wall', grip: 'roof' }));
    expect(bare.high[TRIM!]).toBeCloseTo(0.1 + 1 + 0.045, 6);
    expect(bare.high[ROOF!]).toBe(0);
    expect(bare.ends).toEqual([TRIM]);
    expect(full.high[ROOF!]).toBeCloseTo(0.1 + 1 + 0.045 + 0.105, 6);
    expect(full.high[TRIM!]).toBeCloseTo(bare.high[TRIM!]!, 6);
    expect(full.ends).toEqual([WALL]);
  });

  it('draws a balcony of the home\'s own only with a door out to it, and keeps its window', () => {
    const s = plain();
    s.windows.main = { kind: 'window', width: 1, height: 1.4 };
    s.windows.french = { kind: 'window', width: 1, height: 2.2 };
    s.bodies[0]!.fronts[0]!.windows = [{ window: 'main', x: [1], z: [3.8] }, { window: 'french', x: [4.5, 8.5], z: [3.1] }];
    s.bodies[0]!.fronts[0]!.balconies = [3.5, 7.5].map((x) => ({ x: [x, x + 2] as HousePoint, z: [3.1], out: 1, slab: { material: 'trim', thick: 0.15 }, rail: { kind: 'sheet' as const, material: 'trim', height: 1 } }));
    expect(cleanHouse(structuredClone(s)).error).toBeNull();
    /** How far a balcony stands out before the front wall (z 0), between x0 and x1. */
    const out = (m: HouseMesh, x0: number, x1: number) => Math.max(0, ...PIECES.flatMap((p) => [...triangles(m.solid[p])].flatMap((t) => t.p.filter((q) => q[0] > x0 && q[0] < x1).map((q) => q[2]))));
    // The home's rooms are behind the wall from x 3 to 6.
    const mine = (x: number, z: number) => x > 3 && x < 6 && z > -1.05;
    const none = buildHouse(s, housePlace(s), mine);
    expect(out(none, 3.5, 5.5)).toBeLessThan(0.1);
    expect(out(none, 7.5, 9.5)).toBeGreaterThan(0.9);
    // The door-high window there is an ordinary one now; the neighbour's stays a door.
    const panes = (m: HouseMesh) => m.panes.home.win.filter((_, i) => i % 4 === 3).map((v) => Math.round(v * 10) / 10);
    expect(new Set(panes(none))).toEqual(new Set([1.4, 2.2]));
    expect(panes(none).filter((v) => v === 2.2).length).toBe(panes(buildHouse(s, housePlace(s))).filter((v) => v === 2.2).length / 2);
    // With a door of the plan behind it, it is theirs to have.
    expect(out(buildHouse(s, housePlace(s), mine, [[4.5, -0.3, 1, 0]]), 3.5, 5.5)).toBeGreaterThan(0.9);
    // A door elsewhere, or one in the middle of the home, is no way out to it.
    expect(out(buildHouse(s, housePlace(s), mine, [[4.5, -3, 1, 0], [7, -0.3, 1, 0]]), 3.5, 5.5)).toBeLessThan(0.1);
    // A wide door that opens partly onto it is a way out too.
    expect(out(buildHouse(s, housePlace(s), mine, [[5.9, -0.15, 1, 0, 1.2]]), 3.5, 5.5)).toBeGreaterThan(0.9);
    // Nor is a door in a partition that only comes near the outside wall.
    expect(out(buildHouse(s, housePlace(s), mine, [[4.5, -0.9, 0, 1]]), 3.5, 5.5)).toBeLessThan(0.1);
  });

  it('keeps a window where a sunk balcony had only doors, and leaves a neighbour\'s by the corner', () => {
    const s = plain();
    s.windows.main = { kind: 'window', width: 1, height: 1.4 };
    s.windows.glass = { kind: 'door', width: 1, height: 2.2 };
    const rail = { kind: 'sheet' as const, material: 'trim', height: 1 }, slab = { material: 'trim', thick: 0.15 };
    s.bodies[0]!.fronts[0]!.windows = [];
    s.bodies[0]!.fronts[0]!.balconies = [{ x: [3.5, 6.5], z: [3.1], out: 0, deep: 1.2, slab, rail, back: { walls: [{ material: 'wall' }], windows: [{ window: 'glass', x: [0.8, 2.2], z: [0.05] }] } }];
    expect(cleanHouse(structuredClone(s)).error).toBeNull();
    const panes = (m: HouseMesh) => m.panes.home.win.filter((_, i) => i % 4 === 3).map((v) => Math.round(v * 10) / 10);
    const mine = (x: number, z: number) => x > 2 && x < 8 && z > -1.05;
    expect(new Set(panes(buildHouse(s, housePlace(s))))).toEqual(new Set([2.2]));
    expect(new Set(panes(buildHouse(s, housePlace(s), mine)))).toEqual(new Set([1.4]));
    // The home ends at 6.2 (and `mine` reaches 1.05 m on): a balcony from 6.8 is the neighbour's.
    s.bodies[0]!.fronts[0]!.balconies = [{ x: [6.8, 9.2], z: [3.1], out: 1, slab, rail }];
    const near = (x: number, z: number) => x > 1 && x < 7.25 && z > -1.05;
    const far = PIECES.flatMap((p) => [...triangles(buildHouse(s, housePlace(s), near).solid[p])].flatMap((t) => t.p.map((q) => q[2])));
    expect(Math.max(...far)).toBeGreaterThan(0.9);
  });

  it('lets a door through a moulding, with what frames it', () => {
    const s = plain({ trims: [{ z: 0.4, profile: [[0.06, -0.4], [0.06, 0], [0, 0.05]], material: 'trim', edges: [0] }] });
    s.windows.d = { kind: 'door', width: 1, height: 2.2, surround: { material: 'trim', width: 0.2, out: 0.1 } };
    s.bodies[0]!.fronts[0]!.windows = [{ window: 'd', x: [4], z: [0] }, { window: 'w', x: [2, 6], z: [0.8] }];
    const m = build(s), p = [...triangles(m.solid.below)].filter((t) => m.solid.below.mat[t.first * 4] === 2 && t.said[2] > 0.99 && t.p.every((q) => Math.abs(q[2] - 0.06) < 1e-6));
    expect(p.reduce((n, t) => n + t.area, 0)).toBeCloseTo((10 - 1.4) * 0.4, 6);
    for (const t of p) { const x = (t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3; expect(x < 3.3 || x > 4.7).toBe(true); }
  });

  it.each(['gable', 'round', 'flat'] as const)('ends a dormer\'s roof on the big one, never in the air: %s', (top) => {
    // Rises 2 m over 1 m, then 0.2 m over 1 m: a gable as high as this would stand over all of it.
    const slopes = [{ in: 1, up: 2, material: 'roof' }, { in: 1, up: 0.2, material: 'roof' }];
    for (const height of [1.4, 2.1]) {
      const s = plain({ roof: { material: 'roof', slopes, dormers: [{ edge: 0, x: [5], z: 6.1, window: 'attic', width: 1.4, height, back: 0.1, deep: 1.7, material: 'trim', roof: 'trim', top }] } });
      s.windows.attic = { kind: 'window', width: 0.8, height: 1 };
      const m = build(s), r = m.solid.roof, y0 = m.heights.eaves;
      const deepest = Math.min(...[...triangles(r)].filter((t) => r.mat[t.first * 4] === 2).flatMap((t) => t.p.map((q) => q[2])));
      expect(deepest).toBeLessThan(-0.5);
      // What lies furthest back is on the roof there, to a few centimetres.
      const roof = (d: number) => y0 + (d < 1 ? 2 * d : 2 + 0.2 * Math.min(1, d - 1));
      for (const t of triangles(r)) if (r.mat[t.first * 4] === 2) for (const q of t.p) if (q[2] < deepest + 0.02) expect(q[1] - roof(-q[2])).toBeLessThan(0.1);
      for (const t of triangles(r)) if (t.area > 1e-3) expect(t.way[0] * t.said[0] + t.way[1] * t.said[1] + t.way[2] * t.said[2]).toBeGreaterThan(0.9);
    }
  });

  it('stops a roof\'s slopes before they meet, over a narrow wing and round a courtyard', () => {
    const ring: HousePoint[] = [[0, 0], [20, 0], [20, 6], [0, 6]];
    expect(roofRoom([ring], () => true)).toBeCloseTo(3, 3);
    // Only the long sides slope: the ends are gables.
    expect(roofRoom([ring], (_, k) => k % 2 === 0)).toBeCloseTo(3, 3);
    expect(roofRoom([[[0, 0], [20, 0], [20, 20], [0, 20]], [[5, 5], [5, 15], [15, 15], [15, 5]]], () => true)).toBeCloseTo(2.5, 2);
    const m = build(plain({ roof: { material: 'roof', slopes: [{ in: 9, up: 6, material: 'roof' }] } })), top = Math.max(...ys(m.solid.roof));
    expect(top).toBeGreaterThan(m.heights.eaves + 2.4);
    expect(top).toBeLessThan(m.heights.eaves + 6 * (4 / 9) + 0.01);
    for (const [x, , z] of Array.from({ length: m.solid.roof.pos.length / 3 }, (_, i) => at(m.solid.roof.pos, i))) { expect(x).toBeGreaterThan(-1e-6); expect(x).toBeLessThan(10 + 1e-6); expect(-z).toBeGreaterThan(-1e-6); expect(-z).toBeLessThan(8 + 1e-6); }
  });

  it('tells what closes the house from above from what stands on it, for the cut', () => {
    const m = build({ ...plain({ things: [{ kind: 'chimney', at: [5, 4], size: [0.8, 0.8, 1.2], material: 'wall' }] }) }), r = m.solid.roof, lids = new Set<number>(), rest = new Set<number>();
    for (let i = 0; i < r.pos.length / 3; i++) (r.mat[i * 4 + 2] ? lids : rest).add(Math.round(at(r.pos, i)[1] * 100) / 100);
    // The roof lies on the walls' top. The cut's own look is a piece apart (house-section.test.ts).
    expect([...lids]).toEqual([3]);
    expect(Math.max(...rest)).toBeGreaterThan(4.2);
    for (const p of ['below', 'home', 'above'] as const) expect(m.solid[p].mat.filter((_, i) => i % 4 === 2)).not.toContain(1);
  });
});

describe('the builder\'s tools', () => {
  it('moves a ring in, each wall by its own distance', () => {
    const r: HousePoint[] = [[0, 0], [10, 0], [10, 8], [0, 8]], near = (a: HousePoint[], b: HousePoint[]) => a.forEach((p, i) => { expect(p[0]).toBeCloseTo(b[i]![0], 6); expect(p[1]).toBeCloseTo(b[i]![1], 6); });
    near(insetRing(r, [1, 1, 1, 1]), [[1, 1], [9, 1], [9, 7], [1, 7]]);
    near(insetRing(r, [2, 0, 2, 0]), [[0, 2], [10, 2], [10, 6], [0, 6]]);
    near(insetRing(r, [-1, -1, -1, -1]), [[-1, -1], [11, -1], [11, 9], [-1, 9]]);
  });

  it('draws straight, shallow and round tops', () => {
    expect(openingLine({ width: 2, height: 3 })).toEqual([[0, 0], [2, 0], [2, 3], [0, 3]]);
    for (const head of ['segment', 'round'] as const) {
      const l = openingLine({ width: 2, height: 3, head, rise: 0.4 }), rise = head === 'round' ? 1 : 0.4;
      expect(Math.max(...l.map((p) => p[1]))).toBeCloseTo(3, 6);
      expect(l[2]).toEqual([2, 3 - rise]);
      expect(l.at(-1)).toEqual([0, 3 - rise]);
    }
  });

  it('leaves a few windows open, each with its sash beside it, never on the home\'s floor', () => {
    const m = build(DEMO_HOUSE), seeds = (p: Panes) => p.info.filter((_, i) => i % 4 === 1), open = [m.panes.below, m.panes.above].map((p) => seeds(p).filter((n, i, l) => n >= OPEN && n !== l[i - 1]).length), all = m.windows;
    expect(open[0]! + open[1]!).toBeGreaterThan(all / 40);
    expect(open[0]! + open[1]!).toBeLessThan(all / 5);
    expect(m.panes.home.info.filter((n, i) => i % 4 === 1 && n >= AJAR)).toEqual([]);
    // A sash is seen from both sides: two panes, four corners each.
    for (const p of [m.panes.below, m.panes.above]) expect(p.info.filter((n, i) => i % 4 === 1 && n === AJAR).length % 8).toBe(0);
    const sashes = [m.panes.below, m.panes.above].reduce((n, p) => n + p.info.filter((v, i) => i % 4 === 1 && v === AJAR).length / 8, 0);
    expect(sashes).toBeGreaterThan(all / 40);
  });

  it('gives two shop windows beside each other one shop, and the next one another', () => {
    expect(shopsOf([20.95, 3, 6.35, 9.7, 13.05, 24.3, 31].map((x, at) => ({ x, at })))).toEqual([[1, 2], [3, 4], [0, 5], [6]]);
    for (let i = 0; i < 12; i++) expect(sortOf(i)).not.toBe(sortOf(i + 1));
    expect(new Set(SHOPS.map((_, i) => sortOf(i))).size).toBe(SHOPS.length);
    // The number the shader reads (house/material.ts): what every shop of the demo sells, never one that means an open sash.
    const names = Object.keys(DEMO_HOUSE.windows), m = build(DEMO_HOUSE), sold = new Set<number>();
    for (let i = 0; i < m.panes.below.info.length; i += 4) if (names[m.panes.below.info[i]!] === 'shop') { expect(m.panes.below.info[i + 1]).toBeLessThan(AJAR); sold.add(m.panes.below.info[i + 1]! % SHOPS.length); }
    expect(sold.size).toBe(SHOPS.length);
  });

  it('writes over a shop what it sells, and lets its awning out over the pavement', () => {
    for (const { word } of SHOPS) { const w = wordStrokes(word, 0.3); expect(w.wide, word).toBeLessThan(2.2); for (const q of w.strokes) for (const [x] of q) expect(Math.abs(x), word).toBeLessThan(w.wide / 2 + 0.05); }
    const names = Object.keys(houseMaterials(DEMO_HOUSE)), s = build(DEMO_HOUSE).solid.below, used = (q: Solid) => new Set(q.mat.filter((_, i) => i % 4 === 0).map((n) => names[n]!));
    expect([...used(s)]).toEqual(expect.arrayContaining(['~letters', '~board', '~wine', '~red', '~green', '~cream']));
    // No rain pipe runs down before a shop's window, and only its own things are lit at night.
    for (const b of DEMO_HOUSE.bodies) for (const p of b.pipes ?? []) for (const f of b.fronts) if (f.edges.includes(p.edge)) for (const h of houseHoles(f, DEMO_HOUSE.windows)) if (h.window === 'shop') expect(p.x < h.x[0] - 0.05 || p.x > h.x[1] + 0.05, `pipe ${p.x}`).toBe(true);
    expect(shopGlows(names).map((g, i) => g > 0 === names[i]!.startsWith('~'))).not.toContain(false);
    // A house with no shop keeps its own materials.
    expect(houseMaterials(plain())).toEqual(plain().materials);
    drawPlain(true);
    try { expect([...used(build(DEMO_HOUSE).solid.below)].filter((n) => n.startsWith('~'))).toEqual([]); } finally { drawPlain(false); }
  });

  it('moves a shop\'s word aside for a pipe or a bay, and leaves it out where there is no room', () => {
    const shop = (more: Partial<HouseSpec['bodies'][number]>, bays?: NonNullable<HouseSpec['bodies'][number]['fronts'][number]['bays']>): HouseSpec => {
      const s = plain(more);
      s.windows.shop = { kind: 'shop', width: 2, height: 1.9 };
      s.bodies[0]!.fronts[0] = { edges: [0], walls: [{ material: 'wall' }], windows: [{ window: 'shop', x: [3, 6], z: [0.5] }], ...(bays ? { bays } : {}) };
      return s;
    };
    const word = (s: HouseSpec) => { const n = Object.keys(houseMaterials(s)).indexOf('~letters'), m = build(s), xs = PIECES.flatMap((p) => m.solid[p].pos.filter((_, i) => i % 3 === 0 && m.solid[p].mat[(i / 3) * 4] === n)); return xs.length ? [Math.min(...xs), Math.max(...xs)] as const : null; };
    const [a, b] = word(shop({}))!;
    expect((a + b) / 2).toBeCloseTo(4.5, 1);
    const [c, d] = word(shop({ pipes: [{ edge: 0, x: 4.5, z: [0, 5], material: 'trim' }] }))!;
    expect(c > 4.6 || d < 4.4).toBe(true);
    const bay = (x: [number, number]) => word(shop({}, [{ x, z: [3.2, 5], out: 0.8, shape: 'box', faces: [{ walls: [{ material: 'wall' }] }] }]));
    const [e] = bay([2, 4.2])!;
    expect(e).toBeGreaterThan(4.2);
    expect(bay([0.5, 9.5])).toBeNull();
  });

  it('adds no open sash, no flowers, no lamp and no walkway without a graphics card', () => {
    const names = Object.keys(DEMO_HOUSE.materials), used = (m: HouseMesh) => new Set(PIECES.flatMap((p) => m.solid[p].mat.filter((_, i) => i % 4 === 0).map((n) => names[n]!)));
    expect([...used(build(DEMO_HOUSE))]).toEqual(expect.arrayContaining(['leaves', 'bloom', 'clay']));
    drawPlain(true);
    try {
      const m = build(DEMO_HOUSE), mats = used(m);
      for (const n of ['leaves', 'bloom', 'clay']) expect(mats.has(n), n).toBe(false);
      for (const p of Object.values(m.panes)) expect(p.info.filter((n, i) => i % 4 === 1 && n >= AJAR)).toEqual([]);
    } finally { drawPlain(false); }
  });

  it('lays the sweep\'s walkway over the roof, on feet, clear of all that stands there', () => {
    const b = DEMO_HOUSE.bodies[1]!, w = b.things!.find((t) => t.kind === 'walkway')!, box = (t: typeof w) => [t.at[0] - t.size[0] / 2, t.at[0] + t.size[0] / 2, t.at[1] - t.size[1] / 2, t.at[1] + t.size[1] / 2] as const, a = box(w);
    for (const t of b.things!) if (t !== w) { const q = box(t); expect(q[0] > a[1] || q[1] < a[0] || q[2] > a[3] || q[3] < a[2], `${t.kind} ${t.at}`).toBe(true); }
    const none = build({ ...DEMO_HOUSE, bodies: DEMO_HOUSE.bodies.map((q) => (q === b ? { ...b, things: b.things!.filter((t) => t !== w) } : q)) });
    expect(build(DEMO_HOUSE).triangles - none.triangles).toBeLessThan(400);
  });

  it('has every one of the demo\'s openings drawn', () => {
    const count = DEMO_HOUSE.bodies.map((b) => { const n = b.fronts.reduce((k, f) => k + f.edges.length * houseHoles(f, DEMO_HOUSE.windows).length + (f.bays ?? []).reduce((j, y) => j + Array.from({ length: 3 }, (_, i) => houseHoles(y.faces[Math.min(i, y.faces.length - 1)]!, DEMO_HOUSE.windows).length).reduce((a, c) => a + c, 0), 0), 0); return n + (b.roof.dormers ?? []).reduce((k, d) => k + d.x.length, 0); });
    expect(count.every((n) => n > 0)).toBe(true);
    expect(build(DEMO_HOUSE).windows).toBe(count.reduce((a, n) => a + n, 0));
  });
});

describe('what only stands on a roof (the moon reaches it at night, docs/LIVE-SUN.md)', () => {
  it('is a dormer\'s sides and the chimneys, and nothing a wall is made of', () => {
    const names = Object.keys(DEMO_HOUSE.materials), up = names.filter((_, i) => onRoofs(DEMO_HOUSE)[i]);
    expect(up).toEqual(expect.arrayContaining(['dormer', 'sheetside', 'brick', 'cap']));
    for (const n of ['pipe', 'cream', 'roof', 'copper']) expect(up).not.toContain(n);
    // The same stone in a wall as well: that wall would shine at night, so it does not count.
    const wall = { ...DEMO_HOUSE, bodies: DEMO_HOUSE.bodies.map((b, i) => (i ? b : { ...b, pipes: [...(b.pipes ?? []), { edge: 0, x: 1, z: [0, 3] as [number, number], material: 'brick' }] })) };
    expect(onRoofs(wall)[names.indexOf('brick')]).toBe(false);
  });
});

describe('doorWays', () => {
  const wall = (z: number): Wall => ({ a: [0, z], b: [6, z], openings: [{ kind: 'door', at: 3, width: 1 }] } as Wall);
  const room = (z0: number, z1: number, archetype = 'living'): LayoutRoom => ({ id: `r${z0}`, name: 'Room', archetype, polygon: [[0, z0], [6, z0], [6, z1], [0, z1]] } as LayoutRoom);
  it('takes a door in an outside wall, and one out to a balcony drawn as a room, but not one between two rooms', () => {
    expect(doorWays([wall(0)], [room(-4, 0)])).toEqual([[3, 0, 1, 0, 0.5]]);
    expect(doorWays([wall(0)], [room(-4, 0), room(0, 1.5, 'balcony')])).toHaveLength(1);
    expect(doorWays([wall(-1.2)], [room(-4, -1.2), room(-1.2, 0)])).toEqual([]);
  });
});

describe('the ways in at the foot of the walls', () => {
  const windows = { door: { kind: 'door' as const, width: 1, height: 2.1, reveal: 0.15 }, gate: { kind: 'gate' as const, width: 2.4, height: 2.4, reveal: 0.2 }, garage: { kind: 'garage' as const, width: 2.6, height: 2.2, reveal: 0.2 }, w: { kind: 'window' as const, width: 1.2, height: 1.4, reveal: 0.15 } };
  const ways = () => plain({ fronts: [{ edges: [0], walls: [{ material: 'wall' }], windows: [{ window: 'door', x: [1.5], z: [0, 3] }, { window: 'gate', x: [4.5], z: [0] }, { window: 'garage', x: [8], z: [0] }, { window: 'w', x: [4.5], z: [3.5] }] }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }] });
  const house = () => ({ ...ways(), windows });

  it('are each named for what it is, out of the wall they are in; a door high up is none', () => {
    const { doors } = build(house());
    expect(doors.map((d) => d.kind).sort()).toEqual(['door', 'garage', 'gate']);
    for (const d of doors) { expect(Math.hypot(d.n[0], d.n[2])).toBeCloseTo(1, 6); expect(d.n[1]).toBeCloseTo(0, 6); }
  });

  it('are on the plan for the house as drawn, without a graphics card too', () => {
    const spec = house(), place = housePlace(spec);
    const full = new HouseModel(spec, place), seen = full.entrances;
    expect(seen.map((e) => e.kind).sort()).toEqual(['door', 'garage', 'gate']);
    const mesh = build(spec);
    expect(seen).toEqual(mesh.doors.map((d) => ({ at: [d.at[0], d.at[2]], n: [d.n[0], d.n[2]], kind: d.kind })));
    // Just out of the wall it is in: 0.55 m from the house's outline, not inside it.
    const ring = full.rings[0]!.outline;
    for (const e of seen) {
      expect(pointInRing(e.at, ring)).toBe(false);
      expect(pointInRing([e.at[0] - e.n[0] * 0.6, e.at[1] - e.n[1] * 0.6], ring)).toBe(true);
    }
    full.dispose();
    drawPlain(true);
    try {
      const bare = new HouseModel(spec, place);
      expect(bare.entrances).toEqual(seen);
      expect(bare.doors).toEqual([]); // no lamps are made for them
      bare.dispose();
    } finally { drawPlain(false); }
  });
});

describe('ways in at the foot of a house', () => {
  const windows: HouseSpec['windows'] = { d: { kind: 'door', width: 1, height: 2.2, reveal: 0.2 }, w: { kind: 'window', width: 1.2, height: 1.4, reveal: 0.15 } };
  const front = (z: number): HouseSpec => ({ ...plain({ fronts: [{ edges: [0], walls: [{ material: 'wall' }], windows: [{ window: 'd', x: [5], z: [z] }] }, { edges: [1, 2, 3], walls: [{ material: 'wall' }] }] }), windows });
  /** The lowest corner of what fills the front's opening, and whether a flat face is its step. */
  const foot = (z: number) => {
    const m = build(front(z)), panes = Object.values(m.panes).flatMap(ys);
    const steps = Object.values(m.solid).flatMap((s) => [...triangles(s)]).filter((t) => t.said[1] > 0.9 && t.area > 0.05 && t.p.every((p) => Math.abs(p[1] - (z + 0.12 - 0.08 - 3)) < 1e-4 && p[0] > 4.4 && p[0] < 5.6));
    // The builder's zero is the home's floor, 3 m up.
    return { low: Math.min(...panes) + 3, top: Math.max(...panes) + 3, steps: steps.length };
  };

  it('start at the pavement, a kerb over the ground that is given, on a step just under it; their tops stay where they were', () => {
    const f = foot(0);
    expect(f.low).toBeCloseTo(0.12, 4);
    expect(f.top).toBeCloseTo(2.2, 4);
    expect(f.steps).toBeGreaterThan(0);
  });

  it('are raised only as far as the pavement: a door up a step keeps its foot and its height', () => {
    const low = (z: number) => Math.min(...Object.values(build(front(z)).panes).flatMap(ys)) + 3;
    expect(low(0.06)).toBeCloseTo(0.12, 4);
    expect(low(0.6)).toBeCloseTo(0.6, 4);
  });

  it('rise by the kerb only where their foot is under the nominal ground, down a sloping street: they neither float nor grow short', () => {
    // The builder's zero is the home's floor, 3 m up; the nominal ground here is 1 m over the foot of the walls.
    const lowest = (z: number) => Math.min(...Object.values(build({ ...front(z), ground: 1 }).panes).flatMap(ys)) + 3;
    expect(lowest(0.5)).toBeCloseTo(0.5 + 0.12, 4);
    expect(lowest(0.95)).toBeCloseTo(0.95 + 0.12, 4);
  });

  it('never lay a floor in one plane with the pavement drawn under it, or the two would flicker', () => {
    // Given at the ground, a little over it, at the pavement, and down a sloping street: the pavement at the door is a kerb over the foot that was given.
    for (const [z, ground] of [[0, 0], [0.06, 0], [0.12, 0], [0.5, 1]] as const) {
      const m = build({ ...front(z), ground }), paving = z + 0.12 - 3, foot = Math.min(...Object.values(m.panes).flatMap(ys));
      const flat = Object.values(m.solid).flatMap((s) => [...triangles(s)]).filter((t) => t.said[1] > 0.9 && t.p.every((p) => p[0] > 4.4 && p[0] < 6.6 && Math.abs(p[1] - paving) < 0.3));
      expect(flat.length).toBeGreaterThan(0);
      for (const t of flat) for (const p of t.p) expect(Math.abs(p[1] - (ground > z ? paving : Math.max(z, 0.12) - 3))).toBeGreaterThan(0.03);
      // The leaf's foot is over the step, and the gap between them is closed: under the leaf and at both sides.
      const closing = Object.values(m.solid).flatMap((s) => [...triangles(s)]).filter((t) => Math.abs(t.said[1]) < 0.1 && t.p.every((p) => p[1] > foot - 0.081 && p[1] < foot + 1e-4));
      expect(closing.length).toBeGreaterThanOrEqual(6);
      // The wall below the way in stops at the step: nothing in front of the leaf stands up over it, like a low fence across the way in.
      const depth = Object.values(m.panes).flatMap((p) => p.pos.filter((_, i) => i % 3 === 2))[0]!;
      const fence = Object.values(m.solid).flatMap((s) => [...triangles(s)]).filter((t) => Math.abs(t.said[2]) > 0.9 && t.p.every((p) => p[0] > 4.499 && p[0] < 5.501) && t.p.some((p) => p[0] > 4.501) && Math.max(...t.p.map((p) => p[1])) > foot - 0.079 && Math.min(...t.p.map((p) => p[1])) < foot - 0.079 && t.p.some((p) => Math.abs(p[2] - depth) > 1e-3));
      expect(fence).toEqual([]);
    }
  });

  it('are left as they are high up', () => {
    const f = foot(3);
    expect(f.low).toBeCloseTo(3, 4);
    expect(f.steps).toBe(0);
  });

  it('a wide, low panel of one plain colour stands out of the wall as a sign box', () => {
    const spec = plain();
    spec.materials.box = { kind: 'plain', colour: '#999999' };
    const out = (material: string) => {
      const s = structuredClone(spec);
      s.bodies[0]!.fronts![0] = { edges: [0], walls: [{ material: 'wall' }], panels: [{ x: [2, 7], z: [2, 2.7], material }] };
      return build(s).solid.below.pos.concat(build(s).solid.home.pos).filter((_, i) => i % 3 === 2);
    };
    expect(Math.max(...out('box'))).toBeGreaterThan(Math.max(...out('trim')) + 0.05);
  });
});
