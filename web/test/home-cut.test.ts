/** The open home cut as a model is cut: engine/home-cut.ts (docs/LOOK.md "The cut"). */
import * as THREE from 'three';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { HomeCut, PIECE_SHARE, wholeWalls } from '../src/engine/home-cut';
import { CUT_SHARE } from '../src/lib/room-sight';
import { WALL_HEIGHT } from '../src/engine/build';
import { M, WALL_COLOR } from '../src/engine/materials/palette';
import { OUTSIDE_WALL } from '../src/lib/walk';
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
    if (c.parent?.name === 'on-top') return; // (the blankets and books that stand on a low piece)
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

it('leaves a low wall behind the kitchen, just under the worktop, on to the corner and the inner wall; and cuts the rest to the floor', () => {
  const before = shapes(), worktop = 0.9;
  /** How far a wall stands higher than its cut, along itself. */
  const low = (i: number) => {
    const w = layout.walls[i]!, len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), v = new THREE.Vector3();
    let from = Infinity, to = -Infinity, high = -Infinity;
    wall(i).updateWorldMatrix(true, true);
    wall(i).traverse((o) => {
      const p = (o as THREE.Mesh).isMesh && o.userData.cutTop ? (o as THREE.Mesh).geometry.getAttribute('position') : null;
      for (let k = 0; p && k < p.count; k++) {
        v.fromBufferAttribute(p, k).applyMatrix4(o.matrixWorld);
        if (v.y < LOW + 0.1) continue;
        const along = ((v.x - w.a[0]) * (w.b[0] - w.a[0]) + (v.z - w.a[1]) * (w.b[1] - w.a[1])) / len;
        from = Math.min(from, along); to = Math.max(to, along); high = Math.max(high, v.y);
      }
    });
    return { from, to, high };
  };
  cut.update(model, new Map([[0, 'all'], [1, 'all']]), () => false);
  // The north wall: from the fridge to the corner. The east wall: from the corner to the wall of the hall, 3.2 m on.
  const north = low(0), east = low(1);
  expect(north.from).toBeCloseTo(3.35 - 0.65 / 2 + 5.2 - 0.02, 2);
  expect(north.to).toBeCloseTo(10.4 + 0.12, 2);
  expect(east.from).toBeCloseTo(-0.12, 2);
  expect(east.to).toBeCloseTo(3.2 + 0.06 + 0.02, 2);
  // It hides nothing that stands on the worktop, and the two never fight for a pixel at the corner.
  for (const w of [north, east]) { expect(w.high).toBeLessThan(worktop); expect(w.high).toBeGreaterThan(worktop - 0.05); }
  expect(north.high).not.toBeCloseTo(east.high, 4);
  // The bedroom's wall has no kitchen: low from end to end.
  cut.update(model, new Map([[2, 'all']]), () => false);
  expect(top(wall(2))).toBeLessThan(LOW + 0.03);
  cut.clear();
  expect(shapes()).toEqual(before);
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

it('no piece of furniture is sliced: a low one with its own top, doors and books stands where a tall one was in the way, and has a back', () => {
  const y = WALL_HEIGHT * PIECE_SHARE, count = (o: THREE.Object3D) => { let n = 0; o.traverse(() => { n++; }); return n; };
  const pieces = ['living-shelf', 'bedroom-wardrobe'].flatMap((id) => { const o = model.objectFor({ kind: 'furniture', id }); return o ? [o] : []; });
  expect(pieces).toHaveLength(2);
  const was = new Map(pieces.map((o) => [o, count(o)])), own = new Map(pieces.map((o) => [o, [...o.children]]));
  cut.update(model, new Map(layout.walls.map((_, i) => [i, 'all'] as const)), () => false);
  for (const o of pieces) {
    // Nothing of the tall one is drawn, and all of the low one is whole: only its shadow and its photograph are still the tall one's.
    for (const c of own.get(o)!) expect(top(c)).toBe(-Infinity);
    const low = o.children.filter((c) => !own.get(o)!.includes(c));
    expect(low).toHaveLength(1);
    expect(top(low[0]!)).toBeCloseTo(y, 1);
    let lid = 0, back = 0;
    const [a, b, c, box] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Box3().setFromObject(low[0]!).getSize(new THREE.Vector3())];
    low[0]!.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (!mesh.isMesh) return;
      expect(mesh.castShadow).toBe(false);
      expect(mesh.userData.cutTop).toBe(true);
      expect(mesh.userData.whole).toBeUndefined();
      if (mesh.material === M.wall) { back++; return; }
      const p = mesh.geometry.getAttribute('position'), index = mesh.geometry.index;
      for (let i = 0, n = index?.count ?? p.count; i < n; i += 3) {
        [a, b, c].forEach((v, k) => v.fromBufferAttribute(p, index ? index.getX(i + k) : i + k).applyMatrix4(m.matrixWorld));
        if ([a, b, c].every((v) => Math.abs(v.y - y) < 0.004)) lid += Math.max(0, b.clone().sub(a).cross(c.clone().sub(a)).y / 2);
      }
    });
    expect(back).toBe(1);
    expect(lid).toBeGreaterThan(box.x * box.z * 0.75); // closed on top
  }
  cut.clear();
  for (const o of pieces) expect(count(o)).toBe(was.get(o));
});

it('an outer wall ends in stone where the wall it meets is cut, and nowhere inside a room', () => {
  const stone = new THREE.Color(WALL_COLOR.outside), inside = new THREE.Color(WALL_COLOR.inside);
  /** The colour of the wall's faces that look along its own z or at its end, at `x` along it. */
  const at = (i: number, x: number, z: number) => {
    let got = '';
    wall(i).children.forEach((c) => {
      const m = c as THREE.Mesh, g = m.geometry, p = g?.getAttribute('position'), col = g?.getAttribute('color'), n = g?.getAttribute('normal'), index = g?.index;
      if (!m.userData.wallPiece || m.material !== M.wall || !p || !col || !n || !index) return;
      for (let k = 0; k < index.count; k += 3) {
        const q = [0, 1, 2].map((j) => index.getX(k + j)), xs = q.map((j) => p.getX(j));
        if (Math.abs(n.getZ(q[0]!) - z) > 0.01 || x < Math.min(...xs) || x > Math.max(...xs)) continue;
        const c0 = new THREE.Color(col.getX(q[0]!), col.getY(q[0]!), col.getZ(q[0]!));
        got = Math.abs(c0.r - stone.r) < 0.01 ? 'stone' : Math.abs(c0.r - inside.r) < 0.01 ? 'paint' : 'other';
      }
    });
    return got;
  };
  layout.walls.forEach((w, i) => {
    if ((w.thickness ?? 0.12) < OUTSIDE_WALL) return;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    for (const z of [1, -1]) for (const x of [0, len]) expect(at(i, x, z)).toBe('stone');
    expect([at(i, 0.3, 1), at(i, 0.3, -1)].sort()).toEqual(['paint', 'stone']);
  });
});
