/** The open home cut as a model is cut: engine/home-cut.ts (docs/LOOK.md "The cut"). */
import * as THREE from 'three';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { HomeCut, PIECE_SHARE, wholeWalls } from '../src/engine/home-cut';
import { CUT_SHARE } from '../src/lib/room-sight';
import { WALL_HEIGHT } from '../src/engine/build';
import { LayoutView } from '../src/engine/layout-view';

const layout = demo as unknown as HomeLayout, LOW = WALL_HEIGHT * CUT_SHARE;
let model: LayoutView, cut: HomeCut;
beforeEach(() => { model = new LayoutView(layout, 16); cut = new HomeCut(); });
afterEach(() => { cut.clear(); });

const wall = (i: number) => model.walls!.children.find((w) => w.userData.index === i)!;
/** (A shape that is cut away whole keeps one point, which draws nothing.) The highest corner drawn between two places along the plan's x, or of all of it. */
function top(o: THREE.Object3D, from = -Infinity, to = Infinity): number {
  let high = -Infinity;
  const v = new THREE.Vector3();
  o.updateWorldMatrix(true, true);
  o.traverse((c) => {
    const g = (c as THREE.Mesh).isMesh ? (c as THREE.Mesh).geometry : null, p = g?.getAttribute('position');
    if (p && p.count > 1) for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(c.matrixWorld); if (v.x > from && v.x < to) high = Math.max(high, v.y); }
  });
  return high;
}
const shapes = () => { const out: THREE.BufferGeometry[] = []; model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push((o as THREE.Mesh).geometry); }); return out; };

it('ends a wall on your side about 30 cm over the floor, takes what hangs on it away and cuts what stands against it; and all of it is whole again', () => {
  const before = shapes(), wardrobe = model.objectFor({ kind: 'furniture', id: 'bedroom-wardrobe' })!, tv = model.objectFor({ kind: 'furniture', id: 'living-tv' })!;
  expect(top(wardrobe)).toBeGreaterThan(2);
  expect(cut.update(model, new Map([[3, 'all']]), () => false)).toBe(true);
  expect(LOW).toBeCloseTo(0.3, 5);
  expect(top(wall(3))).toBeLessThan(LOW + 0.03);
  expect(top(wardrobe)).toBeCloseTo(WALL_HEIGHT * PIECE_SHARE, 2); // lower it would be a box
  expect(top(tv)).toBeLessThan(0.01 + 1.25); // gone: only one point of it is left
  expect(cut.gone('f-living-tv')).toBe(true);
  // The one against another wall stands.
  expect(top(model.objectFor({ kind: 'furniture', id: 'office-shelf' })!)).toBeGreaterThan(1.8);
  expect(cut.update(model, new Map([[3, 'all']]), () => false)).toBe(false);
  cut.clear();
  expect(shapes()).toEqual(before);
  expect(cut.heights.size).toBe(0);
});

it('takes an inner wall down all along its line, a little at a time, and up again; at once without a clock', () => {
  const line = wholeWalls(layout.walls, [4]), cuts = new Map([...line].map((i) => [i, 'all'] as const)), none = () => false;
  // The two walls in one line, with the doors in them; none of those that meet them, and no outer wall.
  expect([...line]).toEqual([4, 5]);
  expect([...wholeWalls(layout.walls, [6])]).toEqual([6]);
  const before = shapes();
  cut.update(model, cuts, none, 1000);
  expect(cut.moving).toBe(true);
  let last = 2.6;
  for (const t of [1080, 1160, 1240, 1400]) {
    cut.update(model, cuts, none, t);
    const now = top(wall(4));
    expect(now).toBeLessThan(last);
    expect(top(wall(5))).toBeCloseTo(now, 1); // both at one height
    last = now;
  }
  expect(cut.moving).toBe(false);
  // One height from end to end: no stump of it stands.
  for (const i of line) expect(top(wall(i))).toBeLessThan(LOW + 0.03);
  expect(top(wall(6))).toBeGreaterThan(2.4);
  expect(cut.update(model, cuts, none, 1500)).toBe(false);
  cut.update(model, new Map(), none, 2000);
  expect(cut.cuts.size).toBe(0);
  expect(cut.moving).toBe(true);
  cut.update(model, new Map(), none, 2400);
  expect(shapes()).toEqual(before);
  cut.update(model, cuts, none);
  expect(cut.moving).toBe(false);
  expect(top(wall(4))).toBeLessThan(LOW + 0.03);
});
