/** The open home cut as a model is cut: engine/home-cut.ts (docs/LOOK.md "The cut"). */
import * as THREE from 'three';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { CUT_SHARE, gapFor, HomeCut } from '../src/engine/home-cut';
import { WALL_HEIGHT } from '../src/engine/build';
import { LayoutView } from '../src/engine/layout-view';

const layout = demo as unknown as HomeLayout, LOW = WALL_HEIGHT * CUT_SHARE;
let model: LayoutView, cut: HomeCut;
beforeEach(() => { model = new LayoutView(layout, 16); cut = new HomeCut(); });
afterEach(() => { cut.clear(); });

const wall = (i: number) => model.walls!.children.find((w) => w.userData.index === i)!;
/** The highest corner drawn between two places along the plan's x, or of all of it. */
function top(o: THREE.Object3D, from = -Infinity, to = Infinity): number {
  let high = -Infinity;
  const v = new THREE.Vector3();
  o.updateWorldMatrix(true, true);
  o.traverse((c) => {
    const g = (c as THREE.Mesh).isMesh ? (c as THREE.Mesh).geometry : null, p = g?.getAttribute('position');
    if (p) for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(c.matrixWorld); if (v.x > from && v.x < to) high = Math.max(high, v.y); }
  });
  return high;
}
const shapes = () => { const out: THREE.BufferGeometry[] = []; model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) out.push((o as THREE.Mesh).geometry); }); return out; };

it('ends a wall on your side, what hangs on it and what stands against it at one height; and all of it is whole again', () => {
  const before = shapes(), wardrobe = model.objectFor({ kind: 'furniture', id: 'bedroom-wardrobe' })!, tv = model.objectFor({ kind: 'furniture', id: 'living-tv' })!;
  expect(top(wardrobe)).toBeGreaterThan(2);
  expect(cut.update(model, new Map([[3, 'all']]), () => false)).toBe(true);
  expect(top(wall(3))).toBeLessThan(LOW + 0.03);
  expect(top(wardrobe)).toBeLessThan(LOW + 0.01);
  expect(top(tv)).toBeLessThan(0.01 + 1.25); // gone: only one point of it is left
  expect(cut.gone('f-living-tv')).toBe(true);
  // The one against another wall stands.
  expect(top(model.objectFor({ kind: 'furniture', id: 'office-shelf' })!)).toBeGreaterThan(1.8);
  expect(cut.update(model, new Map([[3, 'all']]), () => false)).toBe(false);
  cut.clear();
  expect(shapes()).toEqual(before);
  expect(cut.heights.size).toBe(0);
});

it('opens a gap before the lamp, never through a door, and the rest of the wall stands', () => {
  const w = layout.walls[4]!, gap = gapFor(w, 3.9, 4.2);
  for (const o of w.openings ?? []) for (const x of gap) expect(Math.abs(x - o.at)).toBeGreaterThanOrEqual(o.width / 2);
  cut.update(model, new Map([[4, gap]]), () => false);
  const [a, b] = [w.a[0] + gap[0], w.a[0] + gap[1]];
  expect(top(wall(4), a + 0.01, b - 0.01)).toBeLessThan(LOW + 0.03);
  expect(top(wall(4), -Infinity, a - 0.01)).toBeGreaterThan(2.4);
  // It does not creep along as the home turns a little.
  expect(gapFor(w, 4, 4.3, gap)).toBe(gap);
});
