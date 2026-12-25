/** Walls, furniture and lamps fading for the camera behind you (docs/WALK.md "Walls open for the camera"): the drawn home, with no renderer. */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { buildShutDoors, M, SHADOW_LAYER } from '../src/engine/build';
import { LayoutView } from '../src/engine/layout-view';
import { Kit } from '../src/engine/materials/shapes';
import { cutPiece, shareOf, WalkOpen } from '../src/engine/walk-open';
import { cameraAt, moveRig, ownEyes, THIRD } from '../src/lib/third-person';
import { walkRoomAt, walkWorld } from '../src/lib/walk';
import { openWorld, type Sight } from '../src/lib/walk-walls';

beforeAll(() => {
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

const layout = demo as unknown as HomeLayout;
/** You here, looking that way, for a while already. */
function sight(me: [number, number], yaw: number): Sight {
  const ground = walkWorld(layout), rig = moveRig(openWorld(layout), ground, ownEyes(me, yaw), me, yaw, THIRD.pitch, { camera: 'third', aspect: 1.5, dt: 0, instant: true });
  const cam = cameraAt(rig, yaw, THIRD.pitch);
  return { me, room: walkRoomAt(ground, me), cam, on: cam, yaw, pitch: THIRD.pitch, arm: rig.arm, still: 1 };
}
const BATH = sight([2.8, 2.6], Math.PI), BEDROOM = sight([-3.9, 1.3], 3.5), BY_THE_BED = sight([-4.4, 2.5], -Math.PI / 2), LAMP = sight([-1.9, 0.05], Math.PI / 2);

function dressed() {
  const model = new LayoutView(layout, 16), doors = buildShutDoors(layout), open = new WalkOpen();
  model.root.updateMatrixWorld(true);
  open.warm = true;
  open.dress(layout, { walls: model.walls, doors, objectFor: (r) => model.objectFor(r) });
  let now = 1000;
  /** Frames of 16 ms for this long; whether there is more to draw. */
  const run = (s: Sight | null, ms: number, instant = false) => { let more = true; for (let t = 0; t < ms; t += 16) more = open.tick(s, now += 16, instant); return more; };
  return { model, doors, open, run };
}
const meshes = (o: THREE.Object3D) => { const all: THREE.Mesh[] = []; o.traverse((m) => { if ((m as THREE.Mesh).isMesh) all.push(m as THREE.Mesh); }); return all; };
/** A wall's drawn meshes that show, with where along it they are. */
function shown(model: LayoutView, index: number, beams = false) {
  const wall = model.walls!.children.find((w) => w.userData.index === index)!;
  return meshes(wall).filter((m) => m.visible && (m.name === 'open-beam') === beams).map((m) => {
    const b = new THREE.Box3().setFromBufferAttribute(m.geometry.getAttribute('position') as THREE.BufferAttribute);
    return { m, from: +(m.position.x + b.min.x).toFixed(2), to: +(m.position.x + b.max.x).toFixed(2) };
  });
}
/** What a drawn home looks like: every mesh, whether it shows, what it is made of and its layers. */
const looks = (o: THREE.Object3D) => meshes(o).map((m) => [m.uuid, m.visible, (m.material as THREE.Material).uuid, m.layers.mask]);

describe('an open door in the front of the picture', () => {
  it('its share of the picture: what is outside it, or behind the camera, does not count', () => {
    const cam = new THREE.PerspectiveCamera(90, 1, 0.1, 50), m = () => { cam.updateMatrixWorld(); return new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); };
    const board = (x0: number, x1: number, z: number) => [[x0, -1], [x1, -1], [x1, 1], [x0, 1]].map(([x, y]) => new THREE.Vector3(x, y, z));
    expect(shareOf(board(-1, 1, -1), m())).toBeCloseTo(1);
    expect(shareOf(board(-1, 0, -2), m())).toBeCloseTo(1 / 8);
    expect(shareOf(board(0.5, 9, -1), m())).toBeCloseTo(1 / 4);
    expect(shareOf(board(0.5, 9, -1), m(), true)).toBeCloseTo(17 / 4); // and what is past the sides
    expect(shareOf(board(-1, 1, 1), m())).toBe(0);
    // Right beside you, from behind the camera to well ahead: no more than half the picture, and a number.
    const beside = shareOf([[0.3, -1, 1], [0.3, -1, -3], [0.3, 1, -3], [0.3, 1, 1]].map((p) => new THREE.Vector3(...p)), m());
    expect(beside).toBeGreaterThan(0.2);
    expect(beside).toBeLessThanOrEqual(0.5);
  });
  it('goes whole when it would fill more than a fifth, and comes back; the wall it stands against stays', () => {
    const { model, open } = dressed(), wall = model.walls!.children.find((w) => w.userData.index === 4)!, there = () => meshes(wall).filter((m) => m.visible).length;
    const lens = new THREE.PerspectiveCamera(55, 1.25, 0.05, 50), all = there();
    let now = 1000;
    /** From the living room, `far` from that wall, straight at the open door beside the office's doorway. */
    const at = (far: number, ms: number) => {
      lens.position.set(-0.96, 1.2, 0.74 - far); lens.rotation.set(0, Math.PI, 0);
      const me: [number, number] = [-0.96, 0.5], cam = lens.position.toArray(), s: Sight = { me, room: 'living', cam, on: cam, yaw: Math.PI, pitch: 0, arm: far, still: 0 };
      let more = true;
      for (let t = 0; t < ms; t += 16) more = open.tick(s, now += 16, false, lens);
      return more;
    };
    expect([at(5, 900), there()]).toEqual([false, all]);
    expect([at(1.8, 48), there()]).toEqual([true, all]); // on its way
    expect([at(1.8, 900), there()]).toEqual([false, all - 1]);
    expect(open.open.walls).toEqual([]);
    expect([at(5, 900), there()]).toEqual([false, all]);
  });
});

describe('walls', () => {
  it('are cut where another wall meets them, only while you walk: all is as it was afterwards', () => {
    const model = new LayoutView(layout, 16), before = looks(model.root), open = new WalkOpen();
    open.warm = true;
    open.dress(layout, { walls: model.walls, doors: null, objectFor: (r) => model.objectFor(r) });
    // Wall 4 runs along the bedroom and the office; the wall between those two meets it 4 m along.
    const cuts = shown(model, 4).filter(({ m }) => m.userData.wallPiece);
    expect(cuts.some((c) => c.to === 4)).toBe(true);
    expect(cuts.some((c) => c.from === 4)).toBe(true);
    expect(cuts.every((c) => c.to <= 4 || c.from >= 4)).toBe(true);
    // A cut piece of what hangs on the wall lets a click through to the wall, as the whole one does.
    const hangs = shown(model, 4).filter(({ m }) => m.userData.dressing);
    expect(hangs.length).toBeGreaterThan(1);
    for (const { m } of hangs) expect(Object.hasOwn(m, 'raycast')).toBe(true);
    for (let i = 0; i < 40; i++) open.tick(BATH, 1000 + i * 16, false);
    open.undress();
    expect(looks(model.root)).toEqual(before);
  });
  it('fade evenly, without grain, and are gone, with lintel, cap and frame, from corner to corner; the wall next to it stays', () => {
    const { model, run } = dressed();
    expect(run(BATH, 100)).toBe(true);
    // The bathroom's top wall is wall 5 from 1.2 m on, where the office's side wall meets it. Its open door's leaf lies over that corner, and goes with it.
    const parts = shown(model, 5).filter((p) => p.to > 1.2), half = parts.map((p) => p.m.material as THREE.MeshStandardMaterial);
    // All of it: the wall with its cut top (one mesh), its tiles, and the frame, lintel and skirting in one; and the open door, which can go on its own.
    expect(half).toHaveLength(4);
    expect(Math.max(...parts.map((p) => new THREE.Box3().setFromObject(p.m).max.y))).toBeCloseTo(2.5078, 3);
    for (const m of half) { expect(m.transparent).toBe(true); expect(m.alphaHash).toBe(false); expect(m.depthWrite).toBe(true); expect(m.opacity).toBeGreaterThan(0.2); expect(m.opacity).toBeLessThan(0.8); }
    expect(run(BATH, 150)).toBe(false);
    expect(shown(model, 5).filter((p) => p.to > 1.2)).toHaveLength(0);
    const rest = shown(model, 5);
    expect(rest.length).toBeGreaterThan(0);
    for (const { m, to } of rest) { expect(to).toBeLessThanOrEqual(1.2); expect([M.wall, M.trim]).toContain(m.material); }
  });
  it('a small room is looked into past plain plaster on both sides of its open wall: no hall, no ends of walls; nowhere else, and not in a mirror', () => {
    const { model, open, run } = dressed(), wings = () => meshes(model.walls!).filter((m) => m.name === 'open-wing' && m.visible);
    run(BEDROOM, 400);
    expect(wings()).toHaveLength(0);
    run(BATH, 400);
    expect(wings()).toHaveLength(1);
    const b = new THREE.Box3().setFromObject(wings()[0]!);
    expect(b.max.z).toBeCloseTo(b.min.z, 5); // flat, in line with the open wall, on its far side
    expect(b.min.z).toBeLessThan(0.8);
    const xs = [...(wings()[0]!.geometry.getAttribute('position').array as Float32Array)].filter((_, i) => i % 3 === 0);
    expect(xs.some((x) => x > 1.95 && x < 3.65)).toBe(false); // and nothing in the opening itself
    open.whole(true);
    expect(wings()).toHaveLength(0);
    open.whole(false);
    expect(wings()).toHaveLength(1);
    run(null, 2000);
    expect(wings()).toHaveLength(0);
  });
  it('leave a beam under the ceiling, where two rooms with their own light meet; it goes when the wall is back', () => {
    const { model, run } = dressed();
    expect(shown(model, 5, true)).toHaveLength(0);
    run(BATH, 400);
    const beams = shown(model, 5, true), b = new THREE.Box3().setFromObject(beams[0]!.m);
    expect(beams).toHaveLength(1);
    expect([b.min.y, b.max.y]).toEqual([expect.closeTo(2.43, 3), expect.closeTo(2.5, 3)]);
    run(null, 900);
    expect(shown(model, 5, true)).toHaveLength(0);
  });
  it('keep the sun out while they are gone: their shadow-only twins are untouched', () => {
    const { model, run } = dressed(), before = looks(model.wallShadows!);
    run(BATH, 400);
    expect(looks(model.wallShadows!)).toEqual(before);
    expect(meshes(model.wallShadows!).every((m) => m.castShadow && m.layers.mask === 1 << SHADOW_LAYER)).toBe(true);
  });
  it('take their glass along at once: a photo of the view would hang in the air', () => {
    const { model, run } = dressed(), glass = () => shown(model, 3).filter(({ m }) => m.material === M.glass).length;
    expect(glass()).toBe(2);
    run(BY_THE_BED, 32); // the camera is out through the bedroom's outer wall
    expect(glass()).toBe(1);
    run(null, 900);
    expect(glass()).toBe(2);
  });
  it('take a shut front door along', () => {
    const { doors, run } = dressed(), all = meshes(doors);
    expect(all.every((m) => m.visible)).toBe(true);
    run(sight([4.6, 1.2], Math.PI / 2), 400); // in the hall, the camera out past the wall with the front door
    expect(all.every((m) => !m.visible)).toBe(true);
    run(null, 900);
    expect(all.every((m) => m.visible)).toBe(true);
  });
});

describe('furniture and lamps', () => {
  it('a piece in the way goes, and still throws its shadow', () => {
    const { model, run } = dressed(), wardrobe = meshes(model.objectFor({ kind: 'furniture', id: 'bedroom-wardrobe' })!), was = wardrobe.map((m) => m.material);
    run(BEDROOM, 400);
    for (const m of wardrobe) { expect(m.visible).toBe(true); expect(m.material).toBe(M.shadowOnly); }
    expect(wardrobe.some((m) => m.castShadow)).toBe(true);
    run(null, 900);
    expect(wardrobe.map((m) => m.material)).toEqual(was);
  });
  it("a lamp's body goes, never its light nor its pool on the floor", () => {
    const { model, run } = dressed(), v = model.fixtures.get('f-living-reading')!;
    v.light!.intensity = 3;
    v.pool.visible = true;
    run(LAMP, 400);
    const body = meshes(v.group).filter((m) => m.userData.glow === undefined);
    expect(body.length).toBeGreaterThan(2);
    expect(body.every((m) => m.material === M.shadowOnly)).toBe(true);
    expect(v.light!.intensity).toBe(3);
    expect([v.light!.visible, v.pool.visible, v.pool.layers.mask, v.group.visible]).toEqual([true, true, 1, true]);
  });
  it('switched while it fades it shows its new light', () => {
    const { model, run } = dressed(), v = model.fixtures.get('f-living-reading')!, glow = v.emitters[0]!;
    run(LAMP, 60);
    glow.emissive.set('#ff0000'); glow.emissiveIntensity = 2;
    run(LAMP, 20);
    const worn = meshes(v.group).map((m) => m.material as THREE.MeshStandardMaterial).find((m) => m.emissive && m.emissiveIntensity === 2)!;
    expect(worn).not.toBe(glow);
    expect(worn.emissive.getHexString()).toBe('ff0000');
  });
  it('what hangs on a wall that has gone takes its glow along', () => {
    const { model, run } = dressed(), v = model.fixtures.get('f-living-tv')!;
    run(sight([-4.2, -0.4], -Math.PI / 2), 400); // the camera is out behind the TV
    expect([v.pool, ...v.glows].every((g) => g.layers.mask === 0)).toBe(true);
    run(null, 900);
    expect([v.pool, ...v.glows].every((g) => g.layers.mask === 1)).toBe(true);
  });
});

describe('the whole of it', () => {
  it('says what is open, so nothing you see through can be aimed at', () => {
    const { model, open, run } = dressed();
    run(BATH, 400);
    const gone = meshes(model.walls!.children.find((w) => w.userData.index === 5)!).filter((m) => !m.visible && open.isOpen(m));
    expect(gone.length).toBeGreaterThanOrEqual(3); // the wall, its tiles, its frame and skirting
    expect(open.isOpen(meshes(model.objectFor({ kind: 'furniture', id: 'bath-toilet' })!)[0]!)).toBe(true);
    expect(open.isOpen(meshes(model.objectFor({ kind: 'furniture', id: 'bath-tub' })!)[0]!)).toBe(false);
    expect(open.isOpen(null)).toBe(false);
  });
  it('before its look has been drawn once nothing fades: it goes and comes at once', () => {
    const { model, open, run } = dressed();
    open.warm = false;
    run(BATH, 16);
    expect(shown(model, 5).filter((p) => p.to > 1.2)).toHaveLength(0);
    expect(shown(model, 5).every(({ m }) => !(m.material as THREE.Material).transparent || m.material === M.glass)).toBe(true);
  });
  it('the plan changing under your feet leaves open what is open', () => {
    const { model, doors, open, run } = dressed();
    run(BATH, 400);
    open.undress();
    open.dress(layout, { walls: model.walls, doors, objectFor: (r) => model.objectFor(r) }, true);
    expect(shown(model, 5).filter((p) => p.to > 1.2)).toHaveLength(0);
    expect(run(BATH, 16)).toBe(false);
  });
  it('is shut again after the walk, with nothing more to draw', () => {
    const { open, run } = dressed();
    run(BATH, 400);
    expect(open.shut).toBe(false);
    expect(run(null, 900)).toBe(false);
    expect(open.shut).toBe(true);
    expect(open.open).toEqual({ walls: [], things: [] });
  });
});

describe('with Reduce Motion', () => {
  it('what was open is shut in one frame once the camera is in your eyes; it need not wait as it does otherwise', () => {
    const { open, run } = dressed();
    run(BATH, 400, true);
    expect(open.shut).toBe(false);
    expect(run(null, 16, true)).toBe(false);
    expect(open.shut).toBe(true);
    run(BATH, 400);
    expect(run(null, 16)).toBe(true);
    expect(open.shut).toBe(false);
  });
});

describe('cutPiece', () => {
  it('cuts a box shut at the corner, and the picture on it stays where it was', () => {
    const box = new THREE.BoxGeometry(4, 2.5, 0.2), g = cutPiece(box, new THREE.Matrix4(), -1, 0.5);
    const pos = g.getAttribute('position'), uv = g.getAttribute('uv'), n = g.getAttribute('normal');
    let front = 0, ends = 0;
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getX(i)).toBeGreaterThanOrEqual(-1); expect(pos.getX(i)).toBeLessThanOrEqual(0.5);
      if (n.getZ(i) > 0.9) { front++; expect(uv.getX(i)).toBeCloseTo((pos.getX(i) + 2) / 4, 5); } // left to right over the whole 4 m
      if (Math.abs(n.getX(i)) > 0.9) ends++;
    }
    expect(front).toBe(6);
    expect(ends).toBe(12); // both cut ends are shut
  });
  it('leaves nothing standing on the cut of a thing that is wholly on its other side', () => {
    // A door's leaf across the cut, and the frame of the next doorway past it, drawn as one mesh.
    const kit = new Kit().box(M.trim, 2, 2, 0.04, 0, 0, 0.02, 0).box(M.trim, 0.07, 2.2, 0.2, 3, 0, 0.1, 0), m = kit.build().children[0] as THREE.Mesh;
    const g = cutPiece(m.geometry, new THREE.Matrix4(), -Infinity, 0.5), pos = g.getAttribute('position');
    let deep = 0, area = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const t = new THREE.Triangle(...[0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]);
      if (t.getArea() > 1e-9) { area += t.getArea(); deep = Math.max(deep, t.a.z, t.b.z, t.c.z); }
    }
    expect(area).toBeGreaterThan(5.9); // the leaf's own part of it, shut at the cut
    expect(deep).toBeCloseTo(0.04, 5);
  });
  it('takes an open door with its doorway, all of it: no slice of the leaf stays behind on the other side of the corner', () => {
    const kit = new Kit();
    kit.with = 1; // the doorway
    kit.box(M.trim, 2, 2, 0.04, 0, 0, 0.02, 0);
    kit.with = null;
    kit.box(M.trim, 0.07, 2.2, 0.2, 3, 0, 0.1, 0);
    const m = kit.build().children[0] as THREE.Mesh;
    const wide = (lo: number, hi: number) => {
      const pos = cutPiece(m.geometry, new THREE.Matrix4(), lo, hi).getAttribute('position');
      let area = 0;
      for (let i = 0; i < pos.count; i += 3) {
        const t = new THREE.Triangle(...[0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(pos, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]);
        if (t.a.z < 0.05 && t.b.z < 0.05 && t.c.z < 0.05 && Math.max(t.a.x, t.b.x, t.c.x) < 2) area += t.getArea();
      }
      return area;
    };
    expect(wide(-Infinity, 0.5)).toBeCloseTo(0, 6);
    expect(wide(0.5, Infinity)).toBeCloseTo(2 * (2 * 2 + 2 * 0.04 + 2 * 0.04), 4);
  });
  it('works in the frame of the wall, whatever its own', () => {
    const into = new THREE.Matrix4().makeTranslation(3, 0, 0), g = cutPiece(new THREE.BoxGeometry(2, 1, 1), into, -Infinity, 3.25);
    g.computeBoundingBox();
    expect([g.boundingBox!.min.x, g.boundingBox!.max.x]).toEqual([-1, 0.25]);
  });
});
