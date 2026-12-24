/** Simpler shapes from far away (engine/lod.ts; docs/LIVE-SUN.md "Shapes from far away"). */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FarShapes, coarse, coarseLoose, coarseSolid } from '../src/engine/lod';
import { onCeiling } from '../src/engine/furniture/lamps';

const tris = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
const box = (g: THREE.BufferGeometry) => {
  const b = new THREE.Box3(), v = new THREE.Vector3(), p = g.getAttribute('position'), n = g.index?.count ?? p.count;
  for (let i = 0; i < n; i++) b.expandByPoint(v.fromBufferAttribute(p, g.index ? g.index.getX(i) : i));
  return b;
};

describe('shapes from far away', () => {
  it('draws a finely made cushion with far fewer triangles, over the corners it has, and no smaller than it is', () => {
    const g = new THREE.SphereGeometry(0.2, 90, 60), c = coarse(g, 0.022);
    expect(tris(c)).toBeLessThan(tris(g) / 3);
    expect(c.getAttribute('position')).toBe(g.getAttribute('position'));
    expect(box(c).getSize(new THREE.Vector3()).x).toBeGreaterThan(0.37);
    expect(coarse(g, 0.022)).toBe(c);
  });

  it('keeps what is thinner than a cell: a chair leg never vanishes', () => {
    const leg = new THREE.CylinderGeometry(0.009, 0.009, 0.45, 24, 20);
    for (const g of [coarse(leg, 0.022), coarseSolid(leg, 0.04)]) {
      const s = box(g).getSize(new THREE.Vector3());
      expect(tris(g)).toBeGreaterThan(20);
      expect(s.y).toBeGreaterThan(0.42);
      expect(Math.min(s.x, s.z)).toBeGreaterThan(0.01);
    }
  });

  it('leaves small shapes and shapes in groups alone', () => {
    const small = new THREE.BoxGeometry(1, 1, 1), grouped = new THREE.BoxGeometry(1, 1, 1, 30, 30, 30);
    small.clearGroups();
    expect(coarse(small, 0.022)).toBe(small);
    expect(coarse(grouped, 0.022)).toBe(grouped);
  });

  it('makes loose triangles for a shadow fewer', () => {
    const pos = new THREE.SphereGeometry(0.2, 90, 60).toNonIndexed().getAttribute('position').array as Float32Array, out = coarseLoose(pos, 0.04);
    expect(out.length % 9).toBe(0);
    expect(out.length).toBeLessThan(pos.length / 4);
  });

  it('is in the picture only while it is drawn, and never where the home is near or cut open', () => {
    const home = new THREE.Group(), a = new THREE.Mesh(new THREE.SphereGeometry(0.2, 90, 60)), b = new THREE.Mesh(new THREE.SphereGeometry(0.2, 90, 60));
    b.userData.whole = a.geometry;
    home.add(a, b);
    const far = new FarShapes(home, 0.022), cam = new THREE.PerspectiveCamera(40), was = [a.geometry, b.geometry];
    far.on();
    expect(a.geometry).not.toBe(was[0]);
    expect(b.geometry).toBe(was[1]);
    far.off();
    expect([a.geometry, b.geometry]).toEqual(was);
    expect(far.far(cam, 1748, 60)).toBe(true);
    expect(far.far(cam, 1748, 4)).toBe(false);
  });
});

describe('lamps on the ceiling', () => {
  it('are those fixed right to it: one on a cord hangs from it', () => {
    const at = (kind: 'ceiling' | 'pendant' | 'spot' | 'floor_lamp', y: number) => onCeiling({ kind, position: [0, y, 0] }, 2.6);
    expect([at('ceiling', 2.5), at('spot', 2.55), at('pendant', 2.5), at('ceiling', 1.6), at('floor_lamp', 0)]).toEqual([true, true, false, false, false]);
  });
});
