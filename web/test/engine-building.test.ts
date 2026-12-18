/** engine/building.ts: the building drawn around the home (docs/BUILDING.md "How it is drawn"). */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { LayoutRoom } from '../../shared/contract';
import { BuildingView } from '../src/engine/building';
import { buildingHeights } from '../src/lib/building';
import { PARAPET_M } from '../src/lib/facade';
import { DEMO_BUILDING } from '../src/providers/demo';

const rooms: LayoutRoom[] = [
  { id: 'a', name: 'A', archetype: 'living_room', polygon: [[-5, -3], [0, -3], [0, 3], [-5, 3]] },
  { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[0, -3], [5, -3], [5, 3], [0, 3]] },
];
const opacity = (v: BuildingView, name: string) => ((v.root.getObjectByName(name) as THREE.Mesh).material as THREE.Material).opacity;

describe('the building around the home (docs/BUILDING.md "How it is drawn")', () => {
  it('draws the floors below, the home floor, the floors above, the roof and the ground', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    for (const name of ['below', 'home-floor', 'home-floor-base', 'home-floor-top', 'above', 'roof', 'parapet', 'contact-shadow', 'ground', 'home:a', 'home:b']) {
      expect(v.root.getObjectByName(name), name).toBeTruthy();
    }
    const h = buildingHeights(DEMO_BUILDING);
    expect(v.bounds.min.y).toBeCloseTo(h.ground);
    // A flat roof has a parapet: the walls stand that much over the eaves.
    expect(v.bounds.max.y).toBeCloseTo(h.top + PARAPET_M);
    // The Your home button sits on the glass band of the wall between the home and the camera.
    const front = v.facadeToward(new THREE.Vector3(0, 30, -80));
    expect(front.toArray()).toEqual([0, (h.home[0] + h.home[1]) / 2, -4]);
    expect(v.facadeToward(new THREE.Vector3(0, 30, 80)).z).toBe(8); // the courtyard side
    expect(v.facadeToward(new THREE.Vector3(0, 30, 0)).toArray()).toEqual([0, (h.home[0] + h.home[1]) / 2, 0]);
    expect(v.pickables.map((o) => o.name).sort()).toEqual(['home-floor', 'home:a', 'home:b']);
    // A window bay per 3 m of wall: the 34 m front gets 11 bays of 34/11 m, laid end to end with the other walls' bays in
    // one window table; y counts floors from the ground, w is one floor's height.
    const above = (v.root.getObjectByName('above') as THREE.Mesh).geometry;
    const fac = above.getAttribute('facade') as THREE.BufferAttribute;
    const spans = new Set<number>();
    for (let i = 0; i < fac.count; i += 4) spans.add(Math.round((fac.getX(i + 1) - fac.getX(i)) * 1000) / 1000);
    expect([...spans].sort((a, b) => a - b)).toEqual([3, 4, 9, 11]);
    expect(fac.getY(0)).toBeCloseTo(4);
    expect(fac.getY(2)).toBeCloseTo(6);
    expect(fac.getW(0)).toBe(3);
    // Every wall faces out of the building (the courtyard's into the courtyard): a front face for a camera outside.
    above.computeBoundingBox();
    const pos = above.getAttribute('position') as THREE.BufferAttribute, nor = above.getAttribute('normal') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += 4) {
      const x = (pos.getX(i) + pos.getX(i + 1)) / 2, z = (pos.getZ(i) + pos.getZ(i + 1)) / 2;
      const outer = x <= -12 + 1e-6 || x >= 22 - 1e-6 || z <= -4 + 1e-6 || z >= 22 - 1e-6;
      const out = outer ? [x - 5, z - 9] : [6 - x, 12 - z]; // away from the middle; for the courtyard, towards its middle
      expect(nor.getX(i) * out[0]! + nor.getZ(i) * out[1]!, `wall at ${x},${z}`).toBeGreaterThan(0);
    }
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
    // The home's floor is opaque: no see-through band, no gap between the floors.
    expect(opacity(v, 'home-floor')).toBe(1);
    expect(opacity(v, 'parapet')).toBe(1);
    v.setFade(0.5);
    expect(opacity(v, 'above')).toBeLessThan(0.2);
    expect(opacity(v, 'below')).toBeGreaterThan(0.7);
    v.setFade(0);
    expect(v.root.visible).toBe(false);
    v.dispose();
  });

  it('lays the sharp photo on the flat roof, where each corner lies on it; never a made-up ground', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    const canvas = () => document.createElement('canvas');
    const sharp = { image: canvas(), west: -80, east: 80, south: -80, north: 80 };
    v.setGround([sharp, { image: canvas(), west: -400, east: 400, south: -400, north: 400 }], 0);
    expect(v.roofShowsPhoto).toBe(true);
    const roof = v.root.getObjectByName('roof') as THREE.Mesh;
    const mat = roof.material as THREE.MeshStandardMaterial;
    expect(mat.map).toBe((v.root.getObjectByName('ground-photo-1') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>).material.map);
    // 10 % darker than the ground.
    expect(mat.color.r).toBeCloseTo(0.9);
    // The corner at plan (22, -4) is 22 m east and 4 m north of the origin (north up the plan).
    const pos = roof.geometry.getAttribute('position') as THREE.BufferAttribute, uv = roof.geometry.getAttribute('uv') as THREE.BufferAttribute;
    const i = Array.from({ length: pos.count }, (_, k) => k).find((k) => Math.abs(pos.getX(k) - 22) < 1e-6 && Math.abs(pos.getZ(k) + 4) < 1e-6)!;
    expect(uv.getX(i)).toBeCloseTo((22 + 80) / 160);
    expect(uv.getY(i)).toBeCloseTo((4 + 80) / 160);
    v.setGround([{ ...sharp, roof: false }], 0);
    expect(v.roofShowsPhoto).toBe(false);
    v.setGround(null, 0);
    expect(v.roofShowsPhoto).toBe(false);
    v.dispose();
  });

  it('lays a contact shadow at the wall foot that is seen from far away, and fades the home floor outside the home in the fly-in', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    const shadow = v.root.getObjectByName('contact-shadow') as THREE.Mesh;
    const col = shadow.geometry.getAttribute('color') as THREE.BufferAttribute;
    expect(col.itemSize).toBe(4);
    let darkest = 0;
    for (let i = 0; i < col.count; i++) darkest = Math.max(darkest, col.getW(i));
    expect(darkest).toBeGreaterThanOrEqual(0.4);
    expect(darkest).toBeLessThanOrEqual(0.5);
    const fc = ((v.root.getObjectByName('home-floor') as THREE.Mesh).material as THREE.Material).userData.fc as { fcClip: { value: THREE.Vector4 }; fcClipOut: { value: number } };
    expect(fc.fcClip.value.x).toBeCloseTo(-5.6);
    expect(fc.fcClip.value.z).toBeCloseTo(5.6);
    v.setFade(1);
    expect(fc.fcClipOut.value).toBe(1);
    v.setFade(0.35);
    expect(fc.fcClipOut.value).toBe(0);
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

  it('lights the windows at night; the ground and roof turn navy, never black, with a light edge on the parapet', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    const fc = (name: string) => ((v.root.getObjectByName(name) as THREE.Mesh).material as THREE.Material).userData.fc as Record<string, { value: number }>;
    v.setGlow(0.9);
    expect(v.glow).toBe(0.9);
    expect(fc('above').fcGlow!.value).toBe(0.9);
    expect(fc('above').fcHome!.value).toBe(0);
    expect(fc('home-floor').fcHome!.value).toBe(1);
    expect(v.nightness).toBe(1);
    expect(opacity(v, 'roof-edge')).toBeGreaterThan(0.5);
    // The roof keeps a navy floor at night: its shader lifts it to the navy look (no pure black).
    const roof = (v.root.getObjectByName('roof') as THREE.Mesh).material as THREE.Material;
    expect((roof.userData.nv as { nvNight: { value: number } }).nvNight.value).toBe(1);
    v.setGlow(0);
    expect(v.nightness).toBe(0);
    expect(opacity(v, 'roof-edge')).toBe(0);
    // Every wall shares one shader program: the same function builds it.
    const mat = (name: string) => (v.root.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material;
    expect(mat('above').onBeforeCompile).toBe(mat('below').onBeforeCompile);
    v.dispose();
  });

  it('lays the photo in a wide and a sharp layer, each fading at its edge, the navy reaching past them; no grid on a photo', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 8);
    const canvas = () => document.createElement('canvas');
    v.setGround([{ image: canvas(), west: -60, east: 60, south: -60, north: 60 }, { image: canvas(), west: -400, east: 400, south: -400, north: 400 }], 0);
    const wide = v.root.getObjectByName('ground-photo') as THREE.Mesh, sharp = v.root.getObjectByName('ground-photo-1') as THREE.Mesh;
    expect((wide.geometry as THREE.PlaneGeometry).parameters.width).toBe(800);
    expect(sharp.renderOrder).toBeGreaterThan(wide.renderOrder);
    for (const m of [wide, sharp]) {
      const mat = m.material as THREE.MeshStandardMaterial;
      expect(mat.alphaMap).toBeTruthy();
      expect(mat.depthWrite).toBe(false);
      expect(mat.map!.anisotropy).toBe(8);
    }
    expect(v.reach).toBeGreaterThan(400);
    expect((v.root.getObjectByName('ground') as THREE.Mesh).scale.x * v.groundRadius).toBeGreaterThan(v.reach);
    expect(v.root.getObjectByName('building-grid')!.visible).toBe(false);
    v.setGround(null, 0);
    expect(v.root.getObjectByName('ground-photo')).toBeUndefined();
    expect(v.root.getObjectByName('building-grid')!.visible).toBe(true);
    v.dispose();
  });

  it('knows how high the walls still showing stand, for the flight over them', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    const h = buildingHeights(DEMO_BUILDING);
    v.setFade(1);
    expect(v.solidTop()).toBeCloseTo(h.top + PARAPET_M);
    v.setFade(0.3); // the floors above have gone, the home's floor still stands
    expect(v.solidTop()).toBeCloseTo(h.home[1]);
    v.setFade(0);
    expect(v.solidTop()).toBeCloseTo(h.ground);
    v.dispose();
  });
});
