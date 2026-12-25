/** The shaders are made ready a few at a time (engine/light/warm.ts, docs/LIVE-SUN.md "A first visit"). */
import * as THREE from 'three';
import { expect, test } from 'vitest';
import { Warmer } from '../src/engine/light/warm';

/** Ten things, each with a shader of its own, and what each drawing showed. */
function ten() {
  const scene = new THREE.Scene(), ids = new Map<THREE.Material, number>(), shown: number[] = [];
  for (let i = 0; i < 10; i++) {
    const m = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    ids.set(m.material, i);
    scene.add(m);
  }
  const renderer = {
    properties: { get: (m: THREE.Material) => ({ currentProgram: { id: ids.get(m) } }) },
    render: () => { shown.push(scene.children.filter((o) => o.layers.mask !== 0).length); },
  } as unknown as THREE.WebGLRenderer;
  return { scene, shown, warmer: new Warmer(renderer) };
}
const camera = new THREE.PerspectiveCamera();

test('one shader at a time while they are slow, more once they come quickly', () => {
  const { scene, shown, warmer } = ten();
  warmer.took(500);
  warmer.step(scene, camera, 'walk');
  warmer.took(5);
  warmer.step(scene, camera, 'walk');
  expect(shown).toEqual([1, 3]);
});

test('never fewer than `least`, and every shader is drawn once', () => {
  const { scene, shown, warmer } = ten();
  warmer.least = 3;
  let more = true;
  while (more) { warmer.took(500); more = warmer.step(scene, camera, 'walk'); }
  expect(shown).toEqual([3, 3, 3, 1]);
  expect(scene.children.every((o) => o.layers.mask === 1)).toBe(true);
});

test('a busy machine takes long for every picture: more at a time all the same while the shaders add nothing to it', () => {
  const { scene, shown, warmer } = ten();
  warmer.took(70); // the first says only what a picture costs here
  warmer.step(scene, camera, 'walk');
  warmer.took(72);
  warmer.step(scene, camera, 'walk');
  warmer.took(140);
  warmer.step(scene, camera, 'walk');
  expect(shown).toEqual([1, 3, 1]);
});
