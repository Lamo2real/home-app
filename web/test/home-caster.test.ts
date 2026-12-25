/** The one shadow of what stands in the home: engine/light/caster.ts (docs/LIVE-SUN.md "Shadows"). */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { expect, it } from 'vitest';
import { M } from '../src/engine/build';
import { HomeCaster, leafKey } from '../src/engine/light/caster';

it('leaves out what has faded away for the camera, and has it back afterwards', () => {
  const home = new THREE.Group();
  const box = (x: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)); m.position.x = x; m.castShadow = true; home.add(m); return m; };
  const a = box(0), b = box(2);
  const c = new HomeCaster(home);
  expect(c.leaveOut([a])).toBe(false); // nothing made yet
  c.make([], []);
  const pos = c.things!.geometry.getAttribute('position'), all = [...pos.array], half = all.length / 2;
  expect(c.leaveOut([])).toBe(false);
  expect(c.leaveOut([b, new THREE.Mesh()])).toBe(true);
  expect([...pos.array].slice(0, half)).toEqual(all.slice(0, half));
  expect([...pos.array].slice(half).every((v) => v === 0)).toBe(true);
  expect(c.leaveOut([b])).toBe(false);
  expect(c.leaveOut([a])).toBe(true);
  expect(c.leaveOut([])).toBe(true);
  expect([...pos.array]).toEqual(all);
});

it('has what hangs on the walls in it, last, and a window\'s own light goes past that', () => {
  const home = new THREE.Group();
  const box = (x: number) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)); m.position.x = x; home.add(m); return m; };
  const curtain = box(5), chair = box(0);
  curtain.userData.leans = 0.2; chair.castShadow = true;
  const c = new HomeCaster(home);
  c.make([], []);
  const { geometry } = c.things!, pos = geometry.getAttribute('position'), half = pos.count / 2;
  expect(pos.getX(0)).toBeLessThan(1);
  expect(pos.getX(half)).toBeGreaterThan(4);
  const from = (pane: boolean) => { const cam = new THREE.PerspectiveCamera(); cam.userData.pane = pane; (c.things!.onBeforeShadow as (...a: unknown[]) => void)(null, null, null, cam); return geometry.drawRange.count; };
  expect(from(true)).toBe(half);
  expect(from(false)).toBe(Infinity);
  c.leaveOut([curtain]);
  expect(pos.getX(0)).not.toBe(0);
  expect(pos.getX(half)).toBe(0);
});

it('leaves out what lies flat on a wall: the rim of a picture throws no hollow square', () => {
  const home = new THREE.Group(), frame = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.2));
  frame.userData.leans = 0.13;
  home.add(frame);
  const c = new HomeCaster(home);
  c.make([], []);
  expect(c.things).toBeNull();
});

it('an open door that goes for the camera takes its own shadow along, and nothing else of its wall', () => {
  const home = new THREE.Group(), at = (x: number) => new THREE.BoxGeometry(1, 1, 1).toNonIndexed().translate(x, 0, 0);
  const g = mergeGeometries([at(0), at(10), at(20)]), n = g.getAttribute('position').count / 3;
  g.userData = { parts: [0, n, 2 * n], leaves: [0, 7, 0] };
  const wall = new THREE.Mesh(g);
  wall.userData.leans = 0.2;
  home.add(wall);
  const c = new HomeCaster(home);
  c.make([], []);
  const pos = c.things!.geometry.getAttribute('position'), all = [...pos.array], some = (lo: number, hi: number) => [...pos.array].some((v, i) => i % 3 === 0 && v > lo && v < hi);
  expect(pos.count).toBe(3 * n);
  expect(c.leaveOut([leafKey(wall, 7)])).toBe(true);
  expect([some(9, 11), some(19, 21), some(-1, 1)]).toEqual([false, true, true]);
  expect(c.leaveOut([])).toBe(true);
  expect([...pos.array]).toEqual(all);
});

it('is not drawn for a sun that gives no light, and always for a lamp', () => {
  const home = new THREE.Group(), chair = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  chair.castShadow = true;
  home.add(chair);
  let shines = true;
  const c = new HomeCaster(home, () => shines);
  c.make([], []);
  const from = (cam: THREE.Camera) => { (c.things!.onBeforeShadow as (...a: unknown[]) => void)(null, null, null, cam); return c.things!.geometry.drawRange.count; };
  expect(from(new THREE.OrthographicCamera())).toBe(Infinity);
  shines = false;
  expect(from(new THREE.OrthographicCamera())).toBe(0);
  expect(from(new THREE.PerspectiveCamera())).toBe(Infinity);
});

it('a curtain\'s shadow ends under its rod, and starts at the floor as before: no scratches on the wall over it', () => {
  const home = new THREE.Group(), curtain = new THREE.Mesh(new THREE.BoxGeometry(1, 2.4, 0.4), M.curtain);
  curtain.position.y = 1.2; curtain.userData.leans = 0.13;
  home.add(curtain);
  const c = new HomeCaster(home);
  c.make([], []);
  const { geometry } = c.things!;
  geometry.computeBoundingBox();
  expect(geometry.boundingBox!.max.y).toBeLessThan(2.3);
  expect(geometry.boundingBox!.max.y).toBeGreaterThan(2.1);
  expect(geometry.boundingBox!.min.y).toBeCloseTo(0);
});

it('a curtain\'s shadow lies flat behind its cloth toward the rod: the folds shade each other further down only, with no line across', () => {
  const home = new THREE.Group(), curtain = new THREE.Mesh(new THREE.BoxGeometry(1, 2.4, 0.06, 1, 24, 1).translate(0, 1.2, 0.2), M.curtain);
  curtain.userData.leans = 0.13;
  home.add(curtain);
  const c = new HomeCaster(home);
  c.make([], []);
  const p = c.things!.geometry.getAttribute('position'), front = (from: number, to: number) => Math.max(...Array.from({ length: p.count }, (_, i) => (p.getY(i) >= from && p.getY(i) <= to ? p.getZ(i) : -9)));
  expect(front(2.2, 2.3)).toBeLessThan(0.17);
  expect(front(1.7, 1.9)).toBeLessThan(0.225);
  expect(front(0, 1)).toBeCloseTo(0.23);
});
