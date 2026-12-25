/** What shadows are drawn with is made ready with everything else (engine/light/shadow-ready.ts, docs/LIVE-SUN.md "A first visit"). */
import * as THREE from 'three';
import { expect, test } from 'vitest';
import { shadowLooks } from '../src/engine/light/shadow-ready';

const box = new THREE.BoxGeometry();
function home() {
  const scene = new THREE.Scene(), sun = new THREE.DirectionalLight(), lamp = new THREE.PointLight(), renderer = {};
  const wall = new THREE.Mesh(box, new THREE.MeshStandardMaterial()), chair = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: 'red' }));
  const leaves = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, map: new THREE.Texture(), alphaTest: 0.4 }));
  const many = new THREE.InstancedMesh(box, wall.material, 3), rug = new THREE.Mesh(box, new THREE.MeshStandardMaterial());
  for (const o of [wall, chair, leaves, many]) o.castShadow = true;
  scene.add(sun, lamp, wall, chair, leaves, many, rug);
  return { renderer, scene, sun, lamp, wall, chair, leaves, many, looks: () => shadowLooks(renderer, scene, scene) };
}

test('nothing without a light that throws shadows', () => {
  expect(home().looks()).toEqual([]);
});

test('one of each kind that throws a shadow, as three.js itself would draw it', () => {
  const { sun, wall, leaves, many, looks } = home();
  sun.castShadow = true;
  const all = looks();
  expect(all.map((t) => t.o)).toEqual([wall, leaves, many]); // the chair is as the wall, the rug throws none
  expect(all.every((t) => (t.look as THREE.MeshDepthMaterial).isMeshDepthMaterial)).toBe(true);
  const [plain, cut] = all.map((t) => t.look as THREE.MeshDepthMaterial);
  expect([plain!.side, plain!.map]).toEqual([THREE.BackSide, null]); // the far side of a closed shape
  expect([cut!.side, cut!.alphaTest, cut!.map]).toEqual([THREE.DoubleSide, 0.4, leaves.material.map]);
});

test('a lamp that shines all round has looks of its own, and they are kept from one time to the next', () => {
  const { sun, lamp, looks } = home();
  sun.castShadow = lamp.castShadow = true;
  const all = looks();
  expect(all.filter((t) => (t.look as THREE.MeshDistanceMaterial).isMeshDistanceMaterial)).toHaveLength(3);
  expect(looks().map((t) => t.look)).toEqual(all.map((t) => t.look));
  expect(new Set(looks().map((t) => t.look))).toEqual(new Set(all.map((t) => t.look)));
});

test('a thing with a shadow look of its own keeps it, and what is left out of every picture is left out here', () => {
  const { sun, wall, chair, looks } = home(), own = new THREE.MeshDepthMaterial();
  sun.castShadow = true;
  wall.customDepthMaterial = own;
  chair.layers.mask = 0;
  const all = looks();
  expect(all.find((t) => t.o === wall)!.look).toBe(own);
  expect(all.some((t) => t.o === chair)).toBe(false);
});
