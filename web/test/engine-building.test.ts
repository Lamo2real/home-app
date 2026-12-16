/** engine/building.ts: the building drawn around the home (docs/BUILDING.md "How it is drawn"). */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { LayoutRoom } from '../../shared/contract';
import { BuildingView } from '../src/engine/building';
import { buildingHeights } from '../src/lib/building';
import { DEMO_BUILDING } from '../src/providers/demo';

const rooms: LayoutRoom[] = [
  { id: 'a', name: 'A', archetype: 'living_room', polygon: [[-5, -3], [0, -3], [0, 3], [-5, 3]] },
  { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[0, -3], [5, -3], [5, 3], [0, 3]] },
];
const opacity = (v: BuildingView, name: string) => ((v.root.getObjectByName(name) as THREE.Mesh).material as THREE.Material).opacity;

describe('the building around the home (docs/BUILDING.md "How it is drawn")', () => {
  it('draws the floors below, the home floor, the floors above, the roof and the ground', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    for (const name of ['below', 'home-floor', 'home-floor-base', 'home-floor-top', 'above', 'roof', 'ground', 'home:a', 'home:b']) {
      expect(v.root.getObjectByName(name), name).toBeTruthy();
    }
    const h = buildingHeights(DEMO_BUILDING);
    expect(v.bounds.min.y).toBeCloseTo(h.ground);
    expect(v.bounds.max.y).toBeCloseTo(h.top);
    // The Your home button sits on the glass band of the wall between the home and the camera.
    const front = v.facadeToward(new THREE.Vector3(0, 30, -80));
    expect(front.toArray()).toEqual([0, (h.home[0] + h.home[1]) / 2, -4]);
    expect(v.facadeToward(new THREE.Vector3(0, 30, 80)).z).toBe(8); // the courtyard side
    expect(v.facadeToward(new THREE.Vector3(0, 30, 0)).toArray()).toEqual([0, (h.home[0] + h.home[1]) / 2, 0]);
    expect(v.pickables.map((o) => o.name).sort()).toEqual(['home-floor', 'home:a', 'home:b']);
    // A window bay per 3 m of wall: the 34 m front gets 11 bays (u runs 0..11), and v counts floors from the ground.
    const uv = ((v.root.getObjectByName('above') as THREE.Mesh).geometry.getAttribute('uv') as THREE.BufferAttribute);
    expect(uv.getX(1)).toBe(11);
    expect(uv.getY(0)).toBeCloseTo(4);
    expect(uv.getY(2)).toBeCloseTo(6);
    v.dispose();
  });

  it('a ground-floor home in a one-floor house: no floors below or above, a pitched roof', () => {
    const v = new BuildingView({ ...DEMO_BUILDING, holes: undefined, levels: 1, floor: 0, roof: 'pitched', roofHeight: 2 }, rooms, 1);
    expect(v.root.getObjectByName('below')).toBeUndefined();
    expect(v.root.getObjectByName('above')).toBeUndefined();
    expect(v.root.getObjectByName('roof-top')).toBeTruthy();
    v.dispose();
  });

  it('fades the floors above first, then the rest, and hides everything at 0', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    v.setFade(1);
    expect(opacity(v, 'above')).toBe(1);
    expect(opacity(v, 'home-floor')).toBeCloseTo(0.45);
    v.setFade(0.5);
    expect(opacity(v, 'above')).toBeLessThan(0.2);
    expect(opacity(v, 'below')).toBeGreaterThan(0.7);
    v.setFade(0);
    expect(v.root.visible).toBe(false);
    v.dispose();
  });

  it('pins the photo from above at the origin, turned by north', () => {
    const v = new BuildingView({ ...DEMO_BUILDING, origin: [2, 3] }, rooms, 1);
    v.setGround({ image: document.createElement('canvas'), west: -100, east: 100, south: -80, north: 80 }, 90);
    const photo = v.root.getObjectByName('ground-photo') as THREE.Mesh;
    expect(photo.position.x).toBeCloseTo(2);
    expect(photo.position.z).toBeCloseTo(3);
    expect(photo.rotation.y).toBeCloseTo(-Math.PI / 2);
    // North (+y of the picture) points where north is on the plan: 90° clockwise from plan up is +x.
    photo.updateMatrixWorld();
    const n = new THREE.Vector3(0, 80, 0).applyMatrix4(photo.matrixWorld);
    expect(n.x).toBeCloseTo(82);
    expect(n.z).toBeCloseTo(3);
    v.setGround(null, 90);
    expect(v.root.getObjectByName('ground-photo')).toBeUndefined();
    v.dispose();
  });

  it('lights the windows at night', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    v.setGlow(0.9);
    expect(((v.root.getObjectByName('above') as THREE.Mesh).material as THREE.MeshStandardMaterial).emissiveIntensity).toBe(0.9);
    v.dispose();
  });
});
