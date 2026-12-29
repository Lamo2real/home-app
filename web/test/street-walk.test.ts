/** Walking outside (docs/WALK.md "Outside"): what you stand on, what stops you and the camera, and where you begin. */
import { describe, expect, it } from 'vitest';
import { LOOK } from '../src/engine/street/pack';
import { bush, cafe, pine } from '../src/engine/street/shapes';
import { grownTree } from '../src/engine/street/trees';
import { demoStreet } from '../src/engine/street/demo';
import { driving } from '../src/engine/street/traffic';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { housePlace, housePoint } from '../src/lib/house-spec';
import { pointInPolygon, type Point } from '../src/lib/layout-edit';
import { streetWalk, type Entrance, type StreetWalkInput } from '../src/lib/street-walk';
import { GROWN, HANGS, KERB_M } from '../src/lib/street-sizes';
import { readStreet, type StreetSpec } from '../src/lib/street-spec';
import { cameraAt, moveRig, ownEyes } from '../src/lib/third-person';
import { pushOut, step, WALK, yawTowards, type WalkWorld } from '../src/lib/walk';
import { DEMO_BUILDING, DEMO_SITE } from '../src/providers/demo';

/** A square ring in [east, north] or on the plan, by its middle and half sides. */
const box = (x: number, y: number, hw: number, hd: number): [number, number][] => [[x - hw, y - hd], [x + hw, y - hd], [x + hw, y + hd], [x - hw, y + hd]];
const house = (outline: [number, number][], more: object = {}) => ({ outline, eaves: 9, roof: { top: 10 }, ...more });
/** One street that runs east, its middle 10 m south of the home's pin: on the plan (north up) at z = 10. */
const STREET = { line: [[-60, -10], [60, -10]], width: 8, pavement: [3, 3], paving: 'asphalt' };
const town = (more: object = {}): StreetSpec => readStreet({ v: 1, credits: [], streets: [STREET], ...more }).spec;
/** Your building: 10 by 8 m, its front wall at z = 4, toward the street. */
const MINE = { outline: box(0, 0, 5, 4), holes: [], top: 9 };
const DOOR: Entrance = { at: [1, 4.55], n: [0, 1], kind: 'door' };
const input = (spec = town(), more: Partial<StreetWalkInput> = {}): StreetWalkInput => ({
  spec, cars: spec.cars, things: spec.things, spot: { origin: [0, 0], northDeg: 0, ground: -6 }, hidden: () => false,
  house: { rings: [MINE], entrances: [DOOR] }, middle: [0, 0], radius: 95, ...more,
});
const walk = (more: object = {}, over: Partial<StreetWalkInput> = {}) => streetWalk(input(town(more), over));
/** Put into the middle of something, you are moved out of it: further than half your own width. */
const stopped = (w: WalkWorld, p: Point): boolean => { const q = pushOut(w, p); return Math.hypot(q[0] - p[0], q[1] - p[1]) > WALK.radius / 2; };

describe('what you stand on', () => {
  it('the road lies a kerb under the pavement', () => {
    const s = walk();
    expect(s.height(0, 10)).toBeCloseTo(-6);
    expect(s.height(0, 15)).toBeCloseTo(-6 + KERB_M);
    expect(s.height(0, 5)).toBeCloseTo(-6 + KERB_M);
  });
  it('follows a slope, and north is turned with the plan', () => {
    // Rises one metre for every ten to the north.
    const ground = [{ x: -100, y: -100, cell: 100, cols: 3, rows: 3, cm: [-1000, -1000, -1000, 0, 0, 0, 1000, 1000, 1000] }];
    const up = walk({ ground, streets: [] }), turned = walk({ ground, streets: [] }, { spot: { origin: [0, 0], northDeg: 180, ground: -6 } });
    expect(up.height(0, -20)).toBeCloseTo(-6 + 2 + KERB_M);
    expect(up.height(0, 20)).toBeCloseTo(-6 - 2 + KERB_M);
    expect(turned.height(0, 20)).toBeCloseTo(-6 + 2 + KERB_M);
  });
});

describe('what you can’t go through', () => {
  const more = {
    houses: [house(box(30, 0, 4, 4))],
    cars: [{ at: [10, -13], angle: 90, kind: 'estate' }],
    trees: [{ at: [-10, 0], height: 14, crown: 4, kind: 'lime' }],
    lamps: [{ at: [-14, 0], height: 6, kind: 'park' }, { at: [-18, 0], height: 6, kind: 'post', angle: 90 }],
    things: [{ at: [14, 0], kind: 'bench', row: 3 }, { at: [-10, 3], kind: 'flowers' }, { at: [-6, -5], kind: 'walker' }],
    areas: [{ ring: box(0, 30, 6, 6), kind: 'water' }],
  };
  const s = walk(more), at = (p: Point) => stopped(s.near(p).walk, p);
  it('your wall, a neighbour’s, a car, a trunk, posts, a row of benches and water', () => {
    expect(at([2, 4.05])).toBe(true);
    expect(at([26.05, 1])).toBe(true);
    expect(at([10, 13])).toBe(true);
    expect(at([11.9, 13])).toBe(true); // it lies along the street: 2.4 m each way
    expect(at([10, 14.3])).toBe(false);
    expect(at([-10, 0])).toBe(true);
    expect(at([-14, 0])).toBe(true);
    expect(at([-18.9, 0])).toBe(true); // a post stands 0.9 m behind where its lamp hangs
    expect(at([14, 0])).toBe(true);
    expect(at([14 + 3.52, 0])).toBe(true); // the third bench of the row
    expect(at([2, -24.05])).toBe(true);
  });
  it('flowers and open ground don’t, and a person is no wider than a person', () => {
    expect(at([-10, -3])).toBe(false);
    expect(at([0, 7])).toBe(false);
    expect(at([-6, 5])).toBe(true);
    expect(at([-6, 5.6])).toBe(false);
  });
  it('what is not drawn is not solid', () => {
    const gone = walk(more, { hidden: (x) => Math.abs(x - 10) < 0.1 });
    expect(stopped(gone.near([10, 13]).walk, [10, 13])).toBe(false);
    expect(gone.near([10, 13]).camera.solid.some((b) => Math.abs(b.c[0] - 10) < 0.1)).toBe(false);
  });
  it('the limit ends a long walk', () => {
    const w = walk({}, { radius: 30 });
    let p: Point = [0, 15];
    for (let i = 0; i < 600; i++) p = step(w.near(p).walk, p, -Math.PI / 2, { forward: 1, right: 0, run: true }, 0.1);
    expect(p[0]).toBeGreaterThan(24);
    expect(Math.hypot(...p)).toBeLessThan(30);
  });
  it('a long wall whose middle is far off is there; what is round you is kept for 3 m', () => {
    const long = walk({ houses: [house(box(100, 0, 90, 4))] }), a = long.near([11, 4]);
    expect(stopped(a.walk, [11, 4])).toBe(true);
    expect(long.near([13, 4])).toBe(a);
    expect(long.near([15, 4])).not.toBe(a);
    expect(a.walk.rooms).toEqual([]);
    expect(a.camera.top).toBe(Infinity);
  });
});

describe('what the camera stays out of', () => {
  it('a building from under the ground, and wider where things hang out overhead', () => {
    const w = walk(), { solid } = w.near([0, 4]).camera;
    expect(Math.min(...solid.map((b) => b.y0))).toBeLessThanOrEqual(-6.8);
    expect(solid.some((b) => b.hd === 1.4 && b.y1 === 10)).toBe(true);
    expect(w.crosses([0, -4, 20], [0, -4, 0])).toBe(true);
    expect(w.crosses([0, 30, 20], [0, 30, 0])).toBe(false);
  });
  it('leaves and cloth that hang low, not a high crown', () => {
    const trees = [{ at: [0, 0], height: 6, crown: 2.6, kind: 'cherry' }, { at: [20, 0], height: 16, crown: 4.5, kind: 'lime' }, { at: [-20, 0], height: 1.5, crown: 0.9, kind: 'bush' }];
    const w = walk({ trees, things: [{ at: [40, 0], kind: 'cafe' }, { at: [-40, 0], kind: 'shelter' }], houses: [] }, { house: { rings: [], entrances: [] } });
    // Seen from beside them: under a low one the camera has a ring of its own instead (below).
    const round = (x: number) => w.near([x, 5]).camera.solid.filter((b) => Math.hypot(b.c[0] - x, b.c[1]) < 0.1);
    const [cherry] = round(0);
    expect(cherry!.y0).toBeGreaterThan(-6 + 1); expect(cherry!.y0).toBeLessThan(-6 + 2.9); expect(cherry!.y1).toBeGreaterThan(-6 + 5.5);
    expect(cherry!.round).toBeGreaterThan(2); expect(cherry!.round).toBeLessThan(3.6);
    expect(round(20)).toHaveLength(0);
    expect(round(-20)[0]!.hw).toBeLessThan(0.9);
    const parasol = round(40)[0]!;
    expect(parasol.y0).toBeCloseTo(-6 + KERB_M + 2.02); expect(parasol.round).toBeGreaterThan(1); expect(parasol.round).toBeLessThan(1.33);
    expect(round(-40)[0]!.y1).toBeCloseTo(-6 + KERB_M + 2.62);
    // The walker goes under the leaves: only the trunk stops.
    expect(stopped(w.near([0, 0]).walk, [1.2, 0])).toBe(false);
  });
  it('comes close behind you while leaves hang about your head, and only then', () => {
    const trees = [{ at: [0, -20], height: 5.5, crown: 2.6, kind: 'cherry' }], w = walk({ trees, houses: [] }, { house: { rings: [], entrances: [] } });
    const arm = (me: Point) => {
      const { walk: ground, camera } = w.near(me), lift = w.height(...me), flat = { ...camera, solid: camera.solid.map((b) => ({ ...b, y0: b.y0 - lift, y1: b.y1 - lift })) };
      return Math.max(...[0, 1, 2, 3].map((i) => moveRig(flat, ground, ownEyes(me, (i * Math.PI) / 2), me, (i * Math.PI) / 2, -0.14, { camera: 'third', aspect: 1.6, dt: 0, instant: true }).arm));
    };
    expect(arm([1.2, 20])).toBeLessThan(1.6); // on the plan the tree stands at z 20
    expect(arm([1.2, 20])).toBeGreaterThan(0.6);
    expect(arm([12, 20])).toBeGreaterThan(2.5);
    expect(w.near([1.2, 20]).walk).toBe(w.near([1.2, 20]).walk);
  });
  it('the sizes are those the shapes are drawn with', () => {
    const measure = (g: ReturnType<typeof cafe>, leaves: boolean) => {
      const p = g.getAttribute('position'), look = g.getAttribute('look'), y: number[] = [], r: number[] = [];
      for (let i = 0; i < p.count; i++) if (!leaves || Math.round(look.getZ(i)) === LOOK.leaf) { y.push(p.getY(i)); r.push(Math.hypot(p.getX(i), p.getZ(i))); }
      y.sort((a, b) => a - b); r.sort((a, b) => a - b);
      return { low: y[Math.floor(y.length * 0.01)]!, high: y.at(-1)!, wide: r[Math.floor((r.length - 1) * 0.98)]! };
    };
    for (const name of ['lime', 'cherry'] as const) {
      const m = measure(grownTree(name, 1), true);
      expect(Math.abs(m.low - HANGS[name].under), name).toBeLessThan(0.15);
      expect(Math.abs(m.high - HANGS[name].top), name).toBeLessThan(0.15);
      expect(Math.abs(m.wide - HANGS[name].reach), name).toBeLessThan(0.2);
      expect(GROWN[name][0]).toBeLessThanOrEqual(HANGS[name].top);
    }
    expect(Math.abs(measure(bush(150), false).wide * 1.1 - HANGS.bush.reach)).toBeLessThan(0.1);
    expect(Math.abs(measure(pine(12), true).low - HANGS.pine.under)).toBeLessThan(0.02);
    expect(Math.abs(measure(pine(12), true).wide * 4.6 - HANGS.pine.reach)).toBeLessThan(0.05);
    const c = cafe(), p = c.getAttribute('position'), cloth: number[] = [];
    for (let i = 0; i < p.count; i++) if (Math.hypot(p.getX(i), p.getZ(i)) > 1.2) cloth.push(p.getY(i));
    expect(Math.min(...cloth)).toBeCloseTo(HANGS.parasol.under);
    expect(measure(c, false).high).toBeCloseTo(HANGS.parasol.top);
    expect(measure(c, false).wide).toBeCloseTo(HANGS.parasol.reach, 1);
  });
  it('never goes into a building, whichever way you look along a front', () => {
    const spec = town({ houses: [house(box(11, 0, 4, 4))] }), w = streetWalk(input(spec)), start = w.start()!;
    const inside = [MINE.outline, box(11, 0, 4, 4)];
    let without = 0;
    for (const x of [start.pos[0], -3, 4.9, 6, 9]) for (let i = 0; i < 24; i++) for (const pitch of [-0.5, -0.15, 0.2, 0.6]) {
      const me: Point = [x, 4.35], yaw = (i / 24) * Math.PI * 2, { walk: ground, camera } = w.near(me), lift = w.height(...me);
      const flat = { ...camera, solid: camera.solid.map((b) => ({ ...b, y0: b.y0 - lift, y1: b.y1 - lift })) };
      const rig = moveRig(flat, ground, ownEyes(me, yaw), me, yaw, pitch, { camera: 'third', aspect: 1.6, dt: 0, instant: true });
      const [cx, , cz] = cameraAt(rig, yaw, pitch);
      const [ox, , oz] = cameraAt(moveRig({ ...flat, solid: [] }, ground, ownEyes(me, yaw), me, yaw, pitch, { camera: 'third', aspect: 1.6, dt: 0, instant: true }), yaw, pitch);
      if (inside.some((ring) => pointInPolygon([ox, oz], ring))) without++;
      for (const ring of inside) expect(pointInPolygon([cx, cz], ring), `at ${x}, ${i}, ${pitch}`).toBe(false);
    }
    expect(without).toBeGreaterThan(50); // with nothing in its way it would be inside, often
  });
});

describe('where you begin', () => {
  it('on the pavement before the door, facing it', () => {
    const s = walk().start()!;
    expect(s.pos[0]).toBeCloseTo(1); expect(s.pos[1]).toBeCloseTo(5.95);
    // Forward is (-sin, -cos): toward the wall, which lies up the plan.
    expect(-Math.sin(s.yaw)).toBeCloseTo(0); expect(-Math.cos(s.yaw)).toBeCloseTo(-1);
  });
  /** Four houses round a yard: no one of them holds it. */
  const yard = [{ outline: box(0, -10, 12, 2), holes: [], top: 9 }, { outline: box(0, 10, 12, 2), holes: [], top: 9 }, { outline: box(-10, 0, 2, 8), holes: [], top: 9 }, { outline: box(10, 0, 2, 8), holes: [], top: 9 }];
  const inYard: Entrance = { at: [0, -7.45], n: [0, 1], kind: 'door' }, garage: Entrance = { at: [4, 12.55], n: [0, 1], kind: 'garage' };
  it('not in a yard that no street reaches, though the door there is nearer', () => {
    const w = walk({ streets: [{ ...STREET, line: [[-60, -18], [60, -18]] }] }, { house: { rings: yard, entrances: [inYard, garage] } });
    const s = w.start()!;
    expect(s.pos[0]).toBeCloseTo(4); expect(s.pos[1]).toBeCloseTo(13.95); // the garage: no door will do
  });
  it('before the middle of the street when no way in will do, and nowhere without a street', () => {
    const none = { house: { rings: [MINE], entrances: [] } };
    const s = walk({}, none).start()!;
    expect(s.pos[0]).toBeCloseTo(0); expect(s.pos[1]).toBeCloseTo(5);
    expect(yawTowards(s.pos, [0, 0])).toBeCloseTo(s.yaw);
    expect(walk({ streets: [] }, none).start()).toBeNull();
    expect(walk({ streets: [] }).start()).toBeNull();
  });
});

describe('the sample street', () => {
  const spec = demoStreet(), place = housePlace(DEMO_HOUSE, DEMO_SITE.northDeg, DEMO_BUILDING.origin as [number, number]);
  const on = (p: [number, number]) => housePoint(place, p) as Point;
  /** A way in on the yard house's back street side (its first edge), `x` metres along it. */
  const way = (x: number, kind: Entrance['kind']): Entrance => {
    const at = on([-5.4 + x, -4.55]), wall = on([-5.4 + x, -4]);
    return { at, n: [(at[0] - wall[0]) / 0.55, (at[1] - wall[1]) / 0.55], kind };
  };
  const DEMO = (): StreetWalkInput => ({
    spec, cars: [...spec.cars, ...driving(spec)], things: spec.things, spot: { origin: DEMO_BUILDING.origin as [number, number], northDeg: DEMO_SITE.northDeg, ground: -9.6 }, hidden: () => false,
    house: { rings: DEMO_HOUSE.bodies.map((b) => ({ outline: b.outline.map(on), holes: [], top: 8 })), entrances: [way(12.85, 'door'), way(18.95, 'garage')] },
    middle: [0, 0], radius: 95,
  });
  it('lets you walk from where you begin to the code pad', () => {
    const w = streetWalk(DEMO()), pad = on([14.1, -5]);
    let { pos } = w.start()!;
    for (let i = 0; i < 300 && Math.hypot(pos[0] - pad[0], pos[1] - pad[1]) > 0.5; i++) pos = step(w.near(pos).walk, pos, yawTowards(pos, pad), { forward: 1, right: 0 }, 1 / 30);
    expect(Math.hypot(pos[0] - pad[0], pos[1] - pad[1])).toBeLessThan(0.6);
  });
  it('looks at a few of its many solids each time', () => {
    const w = streetWalk(DEMO()), { pos } = w.start()!;
    w.near([pos[0] + 6, pos[1]]);
    expect(w.stats.solids).toBeGreaterThan(3000);
    expect(w.stats.looked).toBeGreaterThan(0);
    expect(w.stats.looked).toBeLessThan(w.stats.solids / 8);
  });
});

describe('the camera and a parked car', () => {
  // Parked across the street, 2 m behind you as you look at your own wall.
  const van = { at: [0, -9], angle: 90, kind: 'van' };
  const s = walk({ cars: [van] }), road = -6;
  it('passes over it, and does not come into your neck', () => {
    const me: Point = [0, 7.2], near = s.near(me), rig = moveRig({ ...near.camera, solid: near.camera.solid.map((b) => ({ ...b, y0: b.y0 - s.height(...me), y1: b.y1 - s.height(...me) })) }, near.walk, ownEyes(me), me, 0, -0.14, { camera: 'third', aspect: 1.6, dt: 0.016, instant: true });
    expect(rig.arm).toBeGreaterThan(2.5);
  });
  it('rides over its roof, comes down again beside it, and is no higher than the ground asks elsewhere', () => {
    expect(s.floor(0, 9)).toBeGreaterThan(road + 2.3);
    // Just past it, where the camera is when you stand close before the car, it still rides over the roof.
    expect(s.floor(0, 9 - 0.95 - 1)).toBeGreaterThan(road + 2.3);
    expect(s.floor(0, 9 - 0.95 - 2.8)).toBeCloseTo(s.height(0, 5.25) + 0.3);
    expect(s.floor(20, 9)).toBeCloseTo(s.height(20, 9) + 0.3);
    // No steps in it on the way down.
    for (let z = 4; z < 9; z += 0.05) expect(Math.abs(s.floor(0, z + 0.05) - s.floor(0, z))).toBeLessThan(0.2);
  });
});
