/** The light that bounces in the rooms (docs/LIVE-SUN.md "Light that bounces"): what the rays find, without a graphics card. */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { HomeLayout } from '../../shared/contract';
import { sameLight } from '../src/engine/light/bounce';
import { Bounce, faced, half, pack, ways, type BounceLight } from '../src/engine/light/bounce-rays';
import { CELLS } from '../src/engine/light/plan-map';
import { roomShapes } from '../src/engine/light/rooms';
import { photoWorld, type P3 } from '../src/lib/photo-rays';

type Room = HomeLayout['rooms'][number];
/** Two rooms side by side, 4 x 4 m each: x 0..4 and 4..8. The wall between them has a doorway, or none. */
const home = (door: boolean, floor: Room['floor'] = 'wood') => ({
  version: 1, unit: 'm', furniture: [], fixtures: [],
  rooms: [{ id: 'a', name: 'A', floor, polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] }, { id: 'b', name: 'B', floor, polygon: [[4, 0], [8, 0], [8, 4], [4, 4]] }],
  walls: [
    { a: [0, 0], b: [8, 0], height: 2.6, thickness: 0.2 }, { a: [8, 0], b: [8, 4], height: 2.6, thickness: 0.2 }, { a: [8, 4], b: [0, 4], height: 2.6, thickness: 0.2 }, { a: [0, 4], b: [0, 0], height: 2.6, thickness: 0.2 },
    { a: [4, 0], b: [4, 4], height: 2.6, thickness: 0.2, openings: door ? [{ at: 2, width: 1, kind: 'door' }] : [] },
  ],
}) as unknown as HomeLayout;
const LAMP: BounceLight = { lamps: [{ at: [2, 1.6, 2], light: [10, 10, 10], far: 0 }], panes: [0, 0, 0], sun: null };
function made(layout: HomeLayout) {
  const rooms = roomShapes(layout);
  return new Bounce({ world: photoWorld(layout), boxes: rooms.list.map((r) => r.box), map: { ...rooms.home.map, cells: CELLS } }, [], { step: 0.4, rays: 96 });
}
const look = (b: Bounce, s: number, p: P3, n: P3) => [...b.look(s, p, n, [0, 0, 0])] as [number, number, number];

describe('the light that bounces', () => {
  it('spreads its rays evenly', () => {
    const all = ways(160);
    for (let q = 0; q < 3; q++) expect(Math.abs(all.reduce((s, d) => s + d[q]!, 0) / 160)).toBeLessThan(0.01);
  });

  it('keeps the energy of a lamp in a shut room: about what its walls send round', () => {
    const b = made(home(false)), [g] = b.light(LAMP);
    let mean = 0;
    for (let k = 0; k < g!.data.length; k += 12) mean += g!.data[k]! / (g!.data.length / 12);
    // The lamp's flux over the room's surface, times what its surfaces (walls 0.76, ceiling 0.82, floor 0.27) send back four times over.
    const S = 2 * 3.8 * 3.8 + 4 * 3.8 * 2.6, r = (0.76 * 4 * 3.8 * 2.6 + (0.82 + 0.27) * 3.8 * 3.8) / S, want = ((10 * 4 * Math.PI) / S) * (r + r ** 2 + r ** 3 + r ** 4) / Math.PI;
    expect(mean).toBeGreaterThan(0.75 * want);
    expect(mean).toBeLessThan(1.2 * want);
  });

  it('lets nothing through a wall, and through a doorway less the further in', () => {
    const shut = made(home(false)), open = made(home(true));
    shut.light(LAMP); open.light(LAMP);
    expect(look(shut, 1, [4.4, 1, 2], [-1, 0, 0])).toEqual([0, 0, 0]);
    const near = look(open, 1, [4.6, 0.1, 2], [0, 1, 0])[1], far = look(open, 1, [7.6, 0.1, 2], [0, 1, 0])[1];
    expect(far).toBeGreaterThan(0);
    expect(near).toBeGreaterThan(2 * far);
  });

  it('colours a wall by the floor under it, most near the floor', () => {
    const wood = made(home(false, 'wood')), tile = made(home(false, 'tile'));
    wood.light(LAMP); tile.light(LAMP);
    const warm = (b: Bounce, y: number) => { const c = look(b, 0, [0.2, y, 2], [1, 0, 0]); return c[0] / c[2]; };
    expect(warm(wood, 0.2)).toBeGreaterThan(1.05 * warm(tile, 0.2));
    expect(warm(wood, 0.2)).toBeGreaterThan(warm(wood, 2.3));
  });

  it('is nothing with the lamp off, and comes back the same', () => {
    const b = made(home(true)), was = b.light(LAMP).map((g) => g.data.slice());
    b.light({ ...LAMP, lamps: [{ ...LAMP.lamps[0]!, light: [0, 0, 0] }] }).forEach((g) => expect(g.data.every((v) => v === 0)).toBe(true));
    b.light(LAMP).forEach((g, i) => expect(g.data).toEqual(was[i]));
  });

  it('lets the sun in by a window and no other way', () => {
    const l = home(false);
    (l.walls[0]!.openings as unknown) = [{ id: 'w', at: 2, width: 1.4, kind: 'window' }];
    const b = made(l);
    b.light({ lamps: [], panes: [0, 0, 0], sun: { to: new THREE.Vector3(0, 0.6, -0.8).toArray() as unknown as P3, light: [5, 5, 5] } });
    expect(look(b, 0, [2, 2, 2], [0, -1, 0])[0]).toBeGreaterThan(0);
    expect(look(b, 1, [6, 2, 2], [0, -1, 0])[0]).toBe(0);
  });

  it('is never below nothing, and packs each room round one', () => {
    expect(faced(1, 0.9, 0, 0, [-1, 0, 0])).toBeGreaterThanOrEqual(0);
    for (const v of [0, 1, 0.3337, -2.5, 40]) expect(THREE.DataUtils.fromHalfFloat(half(v))).toBeCloseTo(v, 1.5);
    const b = made(home(true)), p = pack(b.light(LAMP)), at = (x: number, y: number) => [0, 1, 2, 3].map((q) => THREE.DataUtils.fromHalfFloat(p.data[(y * p.width + x) * 4 + q]!));
    for (const s of [0, 1]) {
      const [nx, nz, u, v] = at(2 * s + 1, 0) as [number, number, number, number], ny = b.grids[s]!.n[1];
      expect([nx, nz]).toEqual([b.grids[s]!.n[0], b.grids[s]!.n[2]]);
      let sum = 0;
      for (let j = 0; j < ny * nx; j++) for (let i = 0; i < nz; i++) sum += at(u + j, v + i)[0]! / (nx * ny * nz);
      expect(sum).toBeCloseTo(1, 1);
    }
  });

  it('asks again for another light, not for the same one a little stronger', () => {
    const k = (f: number, x = 2): BounceLight => ({ ...LAMP, lamps: [{ at: [x, 1.6, 2], light: [10 * f, 8 * f, 6 * f], far: 0 }] });
    expect(sameLight(null, k(1))).toBe(false);
    expect(sameLight(k(1), k(1.3))).toBe(true);
    expect(sameLight(k(1), k(1, 2.5))).toBe(false);
    expect(sameLight(k(1), { ...k(1), panes: [3, 3, 3] })).toBe(false);
  });
});
