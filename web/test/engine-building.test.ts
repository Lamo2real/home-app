/** engine/building.ts: the building drawn around the home (docs/BUILDING.md "How it is drawn"). */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { LayoutRoom } from '../../shared/contract';
import { BuildingView } from '../src/engine/building';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { buildingHeights } from '../src/lib/building';
import { PARAPET_M } from '../src/lib/facade';
import { DEMO_BUILDING } from '../src/providers/demo';

const rooms: LayoutRoom[] = [
  { id: 'a', name: 'A', archetype: 'living_room', polygon: [[-5, -3], [0, -3], [0, 3], [-5, 3]] },
  { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[0, -3], [5, -3], [5, 3], [0, 3]] },
];
/** The house's shared numbers (engine/house/material.ts): what its shaders read. */
const uni = (v: BuildingView) => v.house.uniforms;
const mesh = (v: BuildingView, name: string) => v.root.getObjectByName(name) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
/** Where the home's own windows are: the middle of every opening its shader marks as the home's (plan x, z). */
function homeWindows(v: BuildingView): [number, number][] {
  const g = mesh(v, 'home-floor-windows').geometry, pos = g.getAttribute('position'), info = g.getAttribute('hsInfo'), out: [number, number][] = [];
  for (let i = 0; i < pos.count; i += 4) if (info.getW(i) & 1) out.push([(pos.getX(i) + pos.getX(i + 1)) / 2, (pos.getZ(i) + pos.getZ(i + 1)) / 2]);
  return out;
}

describe('the building around the home (docs/BUILDING.md "How it is drawn")', () => {
  it('draws the floors below, the home floor, the floors above, the roof and the ground, in few draw calls', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    for (const name of ['house', 'below', 'below-windows', 'home-floor', 'home-floor-windows', 'above', 'above-windows', 'roof', 'contact-shadow', 'ground']) {
      expect(v.root.getObjectByName(name), name).toBeTruthy();
    }
    let calls = 0, triangles = 0;
    v.root.traverse((o) => { if (o instanceof THREE.Mesh) { calls++; triangles += (o.geometry.getIndex()?.count ?? o.geometry.getAttribute('position').count) / 3; } });
    expect(calls).toBeLessThan(12);
    expect(triangles).toBeLessThan(80_000);
    const h = buildingHeights(DEMO_BUILDING);
    expect(v.bounds.min.y).toBeCloseTo(h.ground);
    // A flat roof has a parapet: the walls stand that much over the eaves.
    expect(v.bounds.max.y).toBeCloseTo(h.top + PARAPET_M);
    // The Your home button sits on the home's floor of the wall between the home and the camera.
    const [y0, y1] = v.house.heights.home;
    expect(y0).toBeCloseTo(0);
    expect(y1).toBeCloseTo(DEMO_BUILDING.levelHeight);
    const front = v.facadeToward(new THREE.Vector3(0, 30, -80));
    expect(front.toArray()).toEqual([0, (y0 + y1) / 2, -4]);
    expect(v.facadeToward(new THREE.Vector3(0, 30, 80)).z).toBe(8); // the courtyard side
    expect(v.facadeToward(new THREE.Vector3(0, 30, 0)).toArray()).toEqual([0, (y0 + y1) / 2, 0]);
    expect(v.pickables.map((o) => o.name).sort()).toEqual(['home-floor', 'home-floor-windows']);
    // Each piece stands on its own floors: nothing of one hangs in another by more than a sill or a moulding.
    const span = (name: string) => { const g = mesh(v, name).geometry; g.computeBoundingBox(); return g.boundingBox!; };
    expect(span('below-windows').max.y).toBeLessThanOrEqual(y0 + 0.01);
    expect(span('home-floor-windows').min.y).toBeGreaterThanOrEqual(y0 - 0.01);
    expect(span('home-floor-windows').max.y).toBeLessThanOrEqual(y1 + 0.01);
    expect(span('above-windows').min.y).toBeGreaterThanOrEqual(y1 - 0.01);
    v.dispose();
  });

  it('every wall and window faces out of the building, the courtyard\'s into the courtyard', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    let seen = 0;
    for (const name of ['below-windows', 'home-floor-windows', 'above-windows']) {
      const g = mesh(v, name).geometry, pos = g.getAttribute('position') as THREE.BufferAttribute, nor = g.getAttribute('normal') as THREE.BufferAttribute, index = g.getIndex()!;
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, index.getX(i + k))) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
        const n = new THREE.Vector3().fromBufferAttribute(nor, index.getX(i));
        // The corners run counter-clockwise seen from outside: what WebGL calls the front.
        expect(b.clone().sub(a).cross(c.clone().sub(a)).dot(n)).toBeGreaterThan(0);
        const x = (a.x + b.x + c.x) / 3, z = (a.z + b.z + c.z) / 3;
        const yard = x > -0.5 && x < 12.5 && z > 7.5 && z < 16.5;
        const away = yard ? [6 - x, 12 - z] : [x - 5, z - 9];
        // Towards the middle of the courtyard, or away from the middle of the house.
        if (Math.abs(n.x) > 0.9) expect(n.x * away[0]!, `window at ${x},${z}`).toBeGreaterThan(0);
        if (Math.abs(n.z) > 0.9) expect(n.z * away[1]!, `window at ${x},${z}`).toBeGreaterThan(0);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(400);
    v.dispose();
  });

  it('a ground-floor home in a one-floor house: no floors below or above, a pitched roof', () => {
    const b = { ...DEMO_BUILDING, holes: undefined, levels: 1, floor: 0, roof: 'pitched' as const, roofHeight: 2 };
    const v = new BuildingView(b, rooms, 1);
    // Under the floor there is only the house's own foot, without a window.
    const foot = mesh(v, 'below').geometry;
    foot.computeBoundingBox();
    expect(foot.boundingBox!.max.y).toBeLessThanOrEqual(0.01);
    expect(v.root.getObjectByName('below-windows')).toBeUndefined();
    expect(v.root.getObjectByName('above-windows')).toBeUndefined();
    // The roof rises from the eaves to its ridge.
    const g = mesh(v, 'roof').geometry, h = buildingHeights(b);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeGreaterThanOrEqual(h.top - 0.02);
    expect(v.bounds.max.y).toBeCloseTo(h.top);
    v.dispose();
  });

  it('is cut open from the top down, then what is left fades, and everything is hidden at 0', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1), u = uni(v), [floor, ceiling] = v.house.heights.home;
    v.setFade(1);
    // Whole: nothing is cut and nothing is see-through.
    expect(v.cutAt).toBe(Infinity);
    expect(u.hsCut.value).toBeGreaterThan(1e5);
    expect(u.hsFade.value).toBe(1);
    expect(mesh(v, 'above').material.transparent).toBe(false);
    let last = Infinity;
    for (let s = 0.99; s > 0; s -= 0.01) {
      v.setFade(s);
      // It only ever comes down, never under the home's floor.
      expect(v.cutAt).toBeLessThanOrEqual(last + 1e-9);
      expect(v.cutAt).toBeGreaterThan(floor - 0.02);
      expect(u.hsCut.value).toBe(v.cutAt);
      // Nothing fades before the home stands open.
      if (u.hsFade.value < 1) expect(v.cutAt).toBeLessThan(floor + 0.05);
      last = v.cutAt;
    }
    v.setFade(0.5);
    expect(v.cutAt).toBeLessThan(ceiling + 2);
    expect(u.hsFade.value).toBe(1);
    v.setFade(0.05);
    expect(mesh(v, 'below').material.transparent).toBe(true);
    v.setFade(0);
    expect(v.root.visible).toBe(false);
    expect(v.shadowCut).toBeNull();
    v.setFade(1);
    expect(v.root.visible).toBe(true);
    expect(mesh(v, 'below').material.transparent).toBe(false);
    v.dispose();
  });

  it('can stay: the house opens the same way and then stands open under the home', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    v.stays = true;
    v.setFade(0);
    expect(v.root.visible).toBe(true);
    expect(uni(v).hsFade.value).toBe(1);
    expect(v.cutAt).toBeCloseTo(-0.015);
    expect(uni(v).hsLid.value).toBe(1);
    expect((v.root.getObjectByName('ground') as THREE.Mesh<THREE.BufferGeometry, THREE.Material>).material.opacity).toBe(1);
    expect(v.solidTop()).toBeCloseTo(-0.015);
    v.dispose();
  });

  it('lets you look out: while you are inside it stands whole, but for the wall right before your rooms', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1), u = uni(v), now = () => [u.hsCut.value, u.hsShadowCut.value, u.hsLid.value, u.hsOut.value];
    v.stays = v.lookOut = true;
    v.setFade(0);
    expect(now()).toEqual([1e6, 1e6, 0, 1]);
    expect(v.root.visible).toBe(true);
    expect(v.shadowCut).toBe(Infinity); // so the engine draws the sun's shadow anew
    // Only what stands before the rooms is marked, and there is some of it.
    const marked = (name: string, at: string, k: number) => { const a = mesh(v, name).geometry.getAttribute(at), all = Array.from({ length: a.count }, (_, i) => (a.getComponent(i, k) & 2) > 0); return all.some((m) => m) && all.some((m) => !m); };
    expect(marked('home-floor', 'hsMat', 2)).toBe(true);
    expect(marked('home-floor-windows', 'hsInfo', 3)).toBe(true);
    expect(marked('below', 'hsMat', 2)).toBe(false);
    // Of the walls you are behind only odd edges would show, so they are left out too, wherever you walk: standing in the
    // front room (the front is at z -4, the yard from z 8 on), and out in the yard. Edges: the street 0, the yard 4 to 7.
    const eye = new THREE.PerspectiveCamera(), hidden = (x: number, z: number) => {
      eye.position.set(x, 1.6, z); eye.updateMatrixWorld();
      mesh(v, 'home-floor').onBeforeRender({} as THREE.WebGLRenderer, new THREE.Scene(), eye, mesh(v, 'home-floor').geometry, mesh(v, 'home-floor').material, null as unknown as THREE.Group);
      return Array.from({ length: 8 }, (_, i) => i).filter((i) => (u.hsBehind.value[(i + 1) >> 5]! >> ((i + 1) & 31)) & 1);
    };
    const front = hidden(-3, -2), yard = hidden(6, 12);
    expect(front).toContain(0);
    expect(front.filter((i) => i > 3)).toHaveLength(2); // the yard's near side and its left one; the other two face you
    expect(yard).toEqual([0, 1, 2, 3]);
    // From above it is open again, and without `stays` there is nothing to look out of.
    v.lookOut = false;
    v.setFade(0);
    expect(now()).toEqual([-0.015, -0.015, 1, 0]);
    v.stays = false; v.lookOut = true;
    v.setFade(0);
    expect(u.hsOut.value).toBe(0);
    expect(v.root.visible).toBe(false);
    v.dispose();
  });

  it('its shadow is cut with it, and once more when the home stands open, not in every picture after that', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1), seen = new Set<number | null>();
    v.setFade(1);
    expect(v.shadowCut).toBe(Infinity);
    for (let s = 0.55; s > 0; s -= 0.005) { v.setFade(s); seen.add(v.shadowCut); }
    const low = [...seen].filter((c) => c! < v.house.heights.home[1]);
    expect(low).toEqual([-0.015]);
    expect(uni(v).hsShadowCut.value).toBe(-0.015);
    v.dispose();
  });

  it('lays the sharp photo on the flat roof, where each corner lies on it; never a made-up ground', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1), u = uni(v);
    const canvas = () => document.createElement('canvas');
    const sharp = { image: canvas(), west: -80, east: 80, south: -80, north: 80 };
    v.setGround([sharp, { image: canvas(), west: -400, east: 400, south: -400, north: 400 }], 0);
    expect(v.roofShowsPhoto).toBe(true);
    expect(u.hsPhoto.value).toBe(mesh(v, 'ground-photo-1').material.map);
    // The corner at plan (22, -4) is 22 m east and 4 m north of the origin (north up the plan).
    const at = (w: THREE.Vector4, x: number, z: number) => w.x * x + w.y * z + w.z;
    expect(at(u.hsPhotoU.value, 22, -4)).toBeCloseTo((22 + 80) / 160);
    expect(at(u.hsPhotoV.value, 22, -4)).toBeCloseTo((4 + 80) / 160);
    // Only the roof's own flat top takes it.
    expect(u.hsMatD.value.filter((m) => m.z > 0)).toHaveLength(1);
    // Turned: with north to the right of the plan the same corner lies 22 m north and 4 m west.
    v.setGround(sharp, 90);
    expect(at(u.hsPhotoU.value, 22, -4)).toBeCloseTo((-4 + 80) / 160);
    expect(at(u.hsPhotoV.value, 22, -4)).toBeCloseTo((22 + 80) / 160);
    v.setGround([{ ...sharp, roof: false }], 0);
    expect(v.roofShowsPhoto).toBe(false);
    // A photo that does not cover the whole roof is not laid on it.
    v.setGround({ ...sharp, east: 20 }, 0);
    expect(v.roofShowsPhoto).toBe(false);
    v.setGround(sharp, 0);
    v.setGround(null, 0);
    expect(v.roofShowsPhoto).toBe(false);
    expect(u.hsMatD.value.every((m) => m.z === 0)).toBe(true);
    v.dispose();
  });

  it('a home\'s own house keeps its own roof under a photo', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1, 180, { house: DEMO_HOUSE });
    expect(v.ownHouse).toBe(true);
    v.setGround({ image: document.createElement('canvas'), west: -80, east: 80, south: -80, north: 80 }, 180);
    expect(v.root.getObjectByName('ground-photo')).toBeTruthy();
    expect(v.roofShowsPhoto).toBe(false);
    v.dispose();
  });

  it('lays a contact shadow at the wall foot that is seen from far away', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    const shadow = v.root.getObjectByName('contact-shadow') as THREE.Mesh;
    const col = shadow.geometry.getAttribute('color') as THREE.BufferAttribute;
    expect(col.itemSize).toBe(4);
    let darkest = 0;
    for (let i = 0; i < col.count; i++) darkest = Math.max(darkest, col.getW(i));
    expect(darkest).toBeGreaterThanOrEqual(0.4);
    expect(darkest).toBeLessThanOrEqual(0.5);
    v.dispose();
  });

  it('marks the windows of the home\'s own rooms, on its own floor, and no neighbour\'s', () => {
    for (const o of [{}, { house: DEMO_HOUSE }]) {
      const v = new BuildingView(DEMO_BUILDING, rooms, 1, 180, o), at = homeWindows(v);
      expect(at.length).toBeGreaterThanOrEqual(2);
      // The rooms lie behind the front from x -5 to 5.
      for (const [x, z] of at) { expect(x).toBeGreaterThan(-6); expect(x).toBeLessThan(6); expect(z).toBeLessThan(-3); }
      expect(mesh(v, 'below-windows').geometry.getAttribute('hsInfo').array.some((q, i) => i % 4 === 3 && q > 0)).toBe(false);
      expect(mesh(v, 'above-windows').geometry.getAttribute('hsInfo').array.some((q, i) => i % 4 === 3 && q > 0)).toBe(false);
      v.dispose();
    }
    // Without rooms no window is the home's.
    const none = new BuildingView(DEMO_BUILDING, [], 1);
    expect(homeWindows(none)).toEqual([]);
    none.dispose();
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

  it('lights the rooms at night and then the street; by day no lamp is on', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1), u = uni(v);
    const street = () => u.hsLamps.value.map((l) => l.w);
    v.setGlow(0);
    expect(u.hsLit.value).toBe(0);
    expect(Math.max(...street())).toBe(0);
    v.setGlow(0.45);
    expect(u.hsLit.value).toBeCloseTo(0.5);
    expect(Math.max(...street())).toBe(0);
    v.setGlow(0.9);
    expect(v.glow).toBe(0.9);
    expect(u.hsLit.value).toBeCloseTo(1);
    expect(Math.min(...street())).toBeGreaterThan(1);
    // Eight lamps stand round the house on the pavement, outside its walls, over the ground.
    for (const l of u.hsLamps.value) {
      expect(l.y).toBeCloseTo(v.bounds.min.y + 7);
      expect(l.x < -12 || l.x > 22 || l.z < -4 || l.z > 22).toBe(true);
    }
    // A street's own lamps take their place, and keep shining.
    v.setLamps([[1, 2, 3]]);
    expect(u.hsLamps.value[0]!.toArray().slice(0, 3)).toEqual([1, 2, 3]);
    expect(u.hsLamps.value[0]!.w).toBeGreaterThan(1);
    expect(u.hsLamps.value.slice(1).every((l) => l.w === 0)).toBe(true);
    // How bright they are told to be stays when the night falls further or the lamps move.
    v.setGlow(0.9, 2, 12);
    v.setGlow(0.9);
    v.setLamps([[1, 2, 3], [4, 5, 6]]);
    expect(u.hsGain.value).toBe(2);
    expect(street().slice(0, 3)).toEqual([12, 12, 0]);
    // Every wall shares one material, and every window another: two shader programs for the whole house.
    expect(mesh(v, 'above').material).toBe(mesh(v, 'below').material);
    expect(mesh(v, 'above-windows').material).toBe(mesh(v, 'below-windows').material);
    v.dispose();
  });

  it('the ground is lit like the house, by day and night: no navy plate, no grid', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1), plate = mesh(v, 'ground');
    expect(plate.material.isMeshStandardMaterial).toBe(true);
    expect(plate.material.depthWrite).toBe(false);
    expect(plate.receiveShadow).toBe(true);
    const c = plate.material.color.clone();
    // A paving grey: no channel stands out.
    expect(Math.max(c.r, c.g, c.b) / Math.min(c.r, c.g, c.b)).toBeLessThan(1.4);
    v.setGlow(0.9);
    expect(plate.material.color.equals(c)).toBe(true);
    expect(v.root.getObjectByName('building-grid')).toBeUndefined();
    // Its rim is clear, so it has no edge.
    const col = plate.geometry.getAttribute('color'), pos = plate.geometry.getAttribute('position');
    let rim = 0;
    for (let i = 0; i < col.count; i++) if (Math.hypot(pos.getX(i), pos.getZ(i)) > v.groundRadius - 0.01) { expect(col.getW(i)).toBeCloseTo(0); rim++; }
    expect(rim).toBeGreaterThan(30);
    v.dispose();
  });

  it('lays the photo in a wide and a sharp layer, each fading at its edge, the ground reaching past them', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 8);
    const canvas = () => document.createElement('canvas');
    v.setGround([{ image: canvas(), west: -60, east: 60, south: -60, north: 60 }, { image: canvas(), west: -400, east: 400, south: -400, north: 400 }], 0);
    const wide = v.root.getObjectByName('ground-photo') as THREE.Mesh, sharp = v.root.getObjectByName('ground-photo-1') as THREE.Mesh;
    expect((wide.geometry as THREE.PlaneGeometry).parameters.width).toBe(800);
    expect(sharp.renderOrder).toBeGreaterThan(wide.renderOrder);
    // On the ground, under the shadow at the walls' foot, over the plain ground; all of it after the house.
    const order = (name: string) => v.root.getObjectByName(name)!.renderOrder;
    expect(wide.renderOrder).toBeGreaterThan(order('ground'));
    expect(order('contact-shadow')).toBeGreaterThan(sharp.renderOrder);
    expect(order('ground')).toBeGreaterThan(Math.max(...['below', 'home-floor', 'above', 'roof'].map(order)));
    for (const m of [wide, sharp]) {
      const mat = m.material as THREE.MeshStandardMaterial;
      expect(mat.alphaMap).toBeTruthy();
      expect(mat.depthWrite).toBe(false);
      expect(mat.map!.anisotropy).toBe(8);
    }
    expect(v.reach).toBeGreaterThan(400);
    expect((v.root.getObjectByName('ground') as THREE.Mesh).scale.x * v.groundRadius).toBeGreaterThan(v.reach);
    v.setGround(null, 0);
    expect(v.root.getObjectByName('ground-photo')).toBeUndefined();
    expect((v.root.getObjectByName('ground') as THREE.Mesh).scale.x).toBe(1);
    v.dispose();
  });

  it('knows how high the walls still showing stand, for the flight over them', () => {
    const v = new BuildingView(DEMO_BUILDING, rooms, 1);
    const h = buildingHeights(DEMO_BUILDING);
    v.setFade(1);
    expect(v.solidTop()).toBeCloseTo(h.top + PARAPET_M);
    v.setFade(0.6); // the floors above are gone, or nearly
    expect(v.solidTop()).toBeLessThan(h.top);
    v.setFade(0.44); // the floors above have gone, the home's floor still stands
    expect(v.solidTop()).toBeLessThanOrEqual(v.house.heights.home[1]);
    expect(v.solidTop()).toBeGreaterThan(1);
    v.setFade(0);
    expect(v.solidTop()).toBeCloseTo(h.ground);
    v.dispose();
  });

  it('built anew after a room changed, it keeps the pictures of the one before', () => {
    const a = new BuildingView(DEMO_BUILDING, rooms, 1, 180, { house: DEMO_HOUSE }), gone = vi.fn();
    a.house.pictures.tone.addEventListener('dispose', gone);
    const b = new BuildingView(DEMO_BUILDING, [rooms[0]!], 1, 180, { house: DEMO_HOUSE, was: a });
    a.dispose();
    expect(b.house.pictures).toBe(a.house.pictures);
    expect(gone).not.toHaveBeenCalled();
    b.dispose();
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it('shows the home\'s own house only on its own building, with the floor Settings says', () => {
    // The demo's house on the demo's building, wherever the home is moved to in it.
    const own = new BuildingView({ ...DEMO_BUILDING, floor: 1 }, rooms, 1, 180, { house: DEMO_HOUSE });
    expect(own.ownHouse).toBe(true);
    expect(own.house.heights.ground).toBeCloseTo(-4.24);
    own.dispose();
    // Another building 60 m away: that building, not this house.
    const far = { ...DEMO_BUILDING, holes: undefined, footprint: DEMO_BUILDING.footprint.map(([x, z]) => [x + 60, z] as [number, number]) };
    const other = new BuildingView(far, rooms, 1, 180, { house: DEMO_HOUSE });
    expect(other.ownHouse).toBe(false);
    expect(other.bounds.min.x).toBeCloseTo(48);
    other.dispose();
    // A floor the house does not have: its top floor.
    const high = new BuildingView({ ...DEMO_BUILDING, levels: 30, floor: 25 }, rooms, 1, 180, { house: DEMO_HOUSE });
    expect(high.house.heights.ground).toBeCloseTo(-DEMO_HOUSE.bodies[0]!.floors.at(-1)!);
    high.dispose();
  });
});
