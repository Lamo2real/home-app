/** Where two floors meet, and a TV's backlight: engine/thresholds.ts, engine/light/backlight.ts (docs/MATERIALS.md). */
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import type { Fixture, Furniture, LayoutRoom } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { buildFloors } from '../src/engine/build';
import { glasses } from '../src/engine/furniture/mirror';
import { drawPiece } from '../src/engine/furniture/pieces';
import { backlight, findBacklights, shineBack } from '../src/engine/light/backlight';
import { drawPlain } from '../src/engine/light/no-card';
import { endOf, floorJoints } from '../src/engine/thresholds';

const room = (id: string, floor: string, polygon: [number, number][], archetype = 'living_room') => ({ id, name: id, floor, polygon, archetype }) as unknown as LayoutRoom;

describe('thresholds', () => {
  const parquet = room('a', 'wood', [[0, 0], [4, 0], [4, 3], [0, 3]]), hall = room('b', 'stone', [[4, 1], [6, 1], [6, 5], [4, 5]], 'hallway');
  it('lie along the stretch two different floors share, and nowhere else', () => {
    const [j, ...more] = floorJoints([parquet, hall]);
    expect(more).toEqual([]);
    expect([j!.a, j!.b].sort((p, q) => p[1] - q[1])).toEqual([[4, 1], [4, 3]]);
    expect(floorJoints([parquet, { ...hall, floor: 'wood' }])).toEqual([]);
    expect(floorJoints([parquet, room('c', 'stone', [[5, 0], [6, 0], [6, 3], [5, 3]])])).toEqual([]);
  });
  it('are cut slantwise at a corner, stop at the side of one that goes on, and end in line where the next begins', () => {
    const go = { a: [0, 0], b: [2, 0] } as const, on = { a: [2, 0], b: [4, 0] } as const, down = { a: [2, 0], b: [2, 2] } as const;
    expect(endOf([go], go, go.b)(0.02)).toBeCloseTo(0.035); // under a wall
    const corner = endOf([go, down], go, go.b), other = endOf([go, down], down, down.a);
    // Its right, looking out over its end (z runs down the plan), is the inside of the corner.
    expect([corner(0.035), corner(0), corner(-0.035)]).toEqual([-0.035, 0, 0.035].map((v) => expect.closeTo(v, 6)));
    expect([other(0.035), other(-0.035)]).toEqual([0.035, -0.035].map((v) => expect.closeTo(v, 6)));
    expect(endOf([go, on, down], go, go.b)(0.02)).toBe(0);
    expect(endOf([go, on, down], down, down.a)(0.02)).toBeCloseTo(-0.023);
    const all = { a: [0, 0], b: [4, 0] } as const;
    expect(endOf([all, down], down, down.a)(0)).toBeCloseTo(-0.023);
  });
  it('are one draw for a whole home, over the joint, and only dress it', () => {
    const floors = buildFloors(demo.rooms as unknown as LayoutRoom[]), strips = floors.getObjectByName('thresholds')!, meshes: THREE.Mesh[] = [];
    floors.updateMatrixWorld(true);
    strips.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    expect(meshes).toHaveLength(1);
    expect(meshes[0]!.userData.dressing).toBe(true);
    const box = new THREE.Box3().setFromObject(strips);
    expect(box.max.y).toBeCloseTo(0.009, 3);
    expect(box.min.y).toBeLessThan(0);
    expect(new THREE.Box3().setFromObject(floors.getObjectByName('slab')!).max.x).toBeGreaterThan(box.max.x);
    drawPlain(true);
    expect(buildFloors(demo.rooms as unknown as LayoutRoom[]).getObjectByName('thresholds')).toBeUndefined();
    drawPlain(false);
  });
});

describe('a TV that is off', () => {
  const tv = { id: 't', kind: 'tv', roomId: 'a', position: [-5.02, 1.25, -1.6], rotation: 90, size: [1.4, 0.8, 0.05] } as unknown as Furniture;
  const strip = { id: 's', kind: 'strip', roomId: 'a', position: [-5.07, 1.25, -1], rotation: 90, length: 1.2 } as unknown as Fixture;
  afterEach(() => { drawPlain(false); for (const o of [...glasses.keys()]) o.geometry.dispose(); });
  it('is black glass the room is seen in, but plain without a graphics card', () => {
    const { obj } = drawPiece(tv);
    expect(glasses.size).toBe(1);
    expect([...glasses.values()][0]!.faint).toBe(true);
    expect(new THREE.Box3().setFromObject(obj).getSize(new THREE.Vector3()).z).toBeCloseTo(0.05, 3);
    for (const o of [...glasses.keys()]) o.geometry.dispose();
    drawPlain(true);
    drawPiece(tv);
    expect(glasses.size).toBe(0);
  });
  it('has its backlight on the wall round it, in the strip\'s colour, and none when the strip is somewhere else', () => {
    const { blAt, blTo, blTint } = backlight, blue = new THREE.Color(0.1, 0.2, 1);
    findBacklights({ furniture: [tv], fixtures: [strip] });
    expect(blTint.value[0]!.length()).toBe(0);
    shineBack('s', blue, 0.5);
    expect(blTint.value[0]!.z).toBeGreaterThan(5 * blTint.value[0]!.x);
    expect([blAt.value[0]!.w, blTo.value[0]!.x, blTo.value[0]!.z]).toEqual([0.7, 1, 0.4]);
    findBacklights({ furniture: [tv], fixtures: [{ ...strip, position: [-3, 1.25, -1] } as Fixture] });
    shineBack('s', blue, 0.5);
    expect(blTint.value[0]!.length()).toBe(0);
    findBacklights({ furniture: [tv], fixtures: [strip] }); // moved back: it shines as it did
    expect(blTint.value[0]!.length()).toBeGreaterThan(0);
  });
});
