/** The house's triangles, made from its HouseSpec (docs/BUILDING.md "How it is built"). Numbers only, no WebGL. */
import { describe, expect, it } from 'vitest';
import { autoHouse } from '../src/engine/house/auto';
import { buildHouse, insetRing, openingLine, PIECES, roofRoom, type HouseMesh } from '../src/engine/house/build';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import type { Panes, Solid } from '../src/engine/house/mesh';
import { cleanHouse, houseEdges, houseHoles, housePlace, type HousePoint, type HouseSpec } from '../src/lib/house-spec';
import { DEMO_BUILDING } from '../src/providers/demo';
import type { Building } from '../../shared/contract';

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

  it('stands wherever the frame puts it: turned, moved, and the same size', () => {
    const s = plain(), m = buildHouse(s, housePlace({ frame: { on: 'map', at: [40, 20], turn: 30 } }, 0, [0, 0])), xs = m.solid.home.pos.filter((_, i) => i % 3 === 0), zs = m.solid.home.pos.filter((_, i) => i % 3 === 2);
    expect(Math.hypot(xs[0]! - 40, zs[0]! + 20)).toBeLessThan(0.01);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(10 * Math.cos(Math.PI / 6) + 8 * Math.sin(Math.PI / 6), 1);
    for (const t of triangles(m.solid.home)) if (t.area > 1e-6) expect(t.way[0] * t.said[0] + t.way[1] * t.said[1] + t.way[2] * t.said[2]).toBeGreaterThan(0.99);
  });

  it('marks the home\'s windows: those the spec names, else those the home\'s rooms are behind', () => {
    const home = (m: HouseMesh) => Object.entries(m.panes).flatMap(([p, q]) => q.info.filter((v, i) => i % 4 === 3 && v).map(() => p)).length / 4;
    expect(home(build(plain()))).toBe(0);
    expect(home(build(plain(), (x) => x > 4))).toBe(2);
    const named = plain(); named.home.windows = [{ edge: 0, x: [1, 3] }];
    const m = build(named, () => true);
    expect(home(m)).toBe(1);
    expect(m.panes.below.info.filter((_, i) => i % 4 === 3)).not.toContain(1);
  });

  it('carries mouldings round a corner, and round the bay windows when asked', () => {
    const wall = [{ material: 'wall' }], bays = [{ x: [2, 5] as [number, number], z: [3, 6] as [number, number], out: 0.8, shape: 'box' as const, faces: [{ walls: wall }] }];
    const trim = (round?: boolean | number[]) => ({ z: 5, profile: [[0, 0], [0.1, 0], [0.1, 0.2], [0, 0.2]] as HousePoint[], material: 'trim', ...(round === undefined ? {} : { round }) });
    const reach = (round?: boolean | number[]) => {
      const m = build(plain({ fronts: [{ edges: [0], walls: wall, bays }, { edges: [1, 2, 3], walls: wall }], trims: [trim(round)] }));
      const p = (['home'] as const).flatMap((k) => [...triangles(m.solid[k])].filter((t) => m.solid[k].mat[t.first * 3] === 2).flatMap((t) => t.p));
      return { front: Math.max(...p.map((q) => q[2])), right: Math.max(...p.map((q) => q[0])), left: Math.min(...p.map((q) => q[0])) };
    };
    const near = (a: Record<string, number>, b: Record<string, number>) => Object.entries(b).forEach(([k, v]) => expect(a[k], k).toBeCloseTo(v, 6));
    near(reach(), { front: 0.1, right: 10.1, left: -0.1 });
    near(reach(true), { front: 0.9, right: 10.1, left: -0.1 });
    near(reach([0]), { front: 0.9 });
    near(reach([1]), { front: 0.1 });
  });

  it('lets a door through a moulding, with what frames it', () => {
    const s = plain({ trims: [{ z: 0.4, profile: [[0.06, -0.4], [0.06, 0], [0, 0.05]], material: 'trim', edges: [0] }] });
    s.windows.d = { kind: 'door', width: 1, height: 2.2, surround: { material: 'trim', width: 0.2, out: 0.1 } };
    s.bodies[0]!.fronts[0]!.windows = [{ window: 'd', x: [4], z: [0] }, { window: 'w', x: [2, 6], z: [0.8] }];
    const m = build(s), p = [...triangles(m.solid.below)].filter((t) => m.solid.below.mat[t.first * 3] === 2 && t.said[2] > 0.99 && t.p.every((q) => Math.abs(q[2] - 0.06) < 1e-6));
    expect(p.reduce((n, t) => n + t.area, 0)).toBeCloseTo((10 - 1.4) * 0.4, 6);
    for (const t of p) { const x = (t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3; expect(x < 3.3 || x > 4.7).toBe(true); }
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
    for (let i = 0; i < r.pos.length / 3; i++) (r.mat[i * 3 + 2] ? lids : rest).add(Math.round(at(r.pos, i)[1] * 100) / 100);
    // The band where the walls are cut lies just under the home's floor, the roof on the walls' top.
    expect([...lids].sort((a, b) => a - b)).toEqual([-0.02, 3]);
    expect(Math.max(...rest)).toBeGreaterThan(4.2);
    for (const p of ['below', 'home', 'above'] as const) expect(m.solid[p].mat.filter((_, i) => i % 3 === 2)).not.toContain(1);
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

  it('has every one of the demo\'s openings drawn', () => {
    const b = DEMO_HOUSE.bodies[0]!, edges = houseEdges(b), n = b.fronts.reduce((k, f) => k + f.edges.length * houseHoles(f, DEMO_HOUSE.windows).length + (f.bays ?? []).reduce((j, y) => j + Array.from({ length: 3 }, (_, i) => houseHoles(y.faces[Math.min(i, y.faces.length - 1)]!, DEMO_HOUSE.windows).length).reduce((a, c) => a + c, 0), 0), 0);
    expect(edges).toHaveLength(8);
    expect(build(DEMO_HOUSE).windows).toBe(n + (b.roof.dormers ?? []).reduce((k, d) => k + d.x.length, 0));
  });
});
