/** The one shadow of what stands in the home: engine/light/caster.ts (docs/LIVE-SUN.md "Shadows"). */
import * as THREE from 'three';
import { expect, it } from 'vitest';
import { HomeCaster } from '../src/engine/light/caster';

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
