/** The figure you walk with (docs/WALK.md "The figure"; src/engine/avatar.ts): its size, its shadow, how it stands and strides, and that it holds still. */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AVATAR_EYE, makeAvatar, type Avatar, type AvatarPose } from '../src/engine/avatar';
import { WALK } from '../src/lib/walk';

const pose = (over: Partial<AvatarPose> = {}): AvatarPose =>
  ({ pos: [0, 0], heading: 0, turn: 0, speed: 0, phase: 0, anim: 'idle', look: { yaw: 0, pitch: 0 }, ...over });

const meshes = (a: Avatar) => {
  const list: THREE.SkinnedMesh[] = [];
  a.object.traverse((o) => { if (o instanceof THREE.SkinnedMesh) list.push(o); });
  return list;
};

/** Every point of the figure where its bones put it now, in the room. */
function points(a: Avatar): THREE.Vector3[] {
  a.object.updateMatrixWorld(true);
  return meshes(a).flatMap((m) => {
    const at = m.geometry.getAttribute('position');
    return Array.from({ length: at.count }, (_, i) => m.applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(at, i)).applyMatrix4(m.matrixWorld));
  });
}
const span = (list: readonly number[]) => [Math.min(...list), Math.max(...list)] as const;
/** Ready in this pose: everything it eases has landed. */
function settled(over: Partial<AvatarPose>, a = makeAvatar()): Avatar {
  a.setPose(pose(over));
  for (let i = 0; i < 400 && a.tick(1 / 60); i++) { /* on */ }
  return a;
}

describe('the figure', () => {
  it('is as tall as a grown-up, with its eyes where yours are, and stands on the floor', () => {
    const [low, high] = span(points(settled({})).map((p) => p.y));
    expect(high).toBeGreaterThan(1.68);
    expect(high).toBeLessThan(1.8);
    expect(low).toBeGreaterThan(-0.004);
    expect(low).toBeLessThan(0.006);
    expect(Math.abs(AVATAR_EYE - WALK.eye)).toBeLessThan(0.02);
  });

  it('is about as wide as the room it takes up when it walks: along a wall no more than a sleeve goes in', () => {
    for (const at of [{}, { anim: 'walk', speed: 1.4, phase: 0.2 }, { anim: 'walk', speed: 1.4, phase: 0.5 }] as const) {
      const [left, right] = span(points(settled(at)).map((p) => p.x));
      expect(Math.max(-left, right)).toBeLessThan(WALK.radius + 0.03);
      expect(right - left).toBeGreaterThan(0.4);
    }
  });

  it('faces the way it is turned: toes and nose first', () => {
    /** How far the feet, and the head at the nose, reach before and behind you. */
    const reach = (heading: number, k: 'x' | 'z') => {
      const list = points(settled({ heading }));
      return [list.filter((p) => p.y < 0.06), list.filter((p) => p.y > 1.56 && p.y < 1.6)].map((part) => span(part.map((p) => p[k])));
    };
    // Yaw turns to the left: a quarter turn looks along -x.
    for (const [low, high] of [...reach(0, 'z'), ...reach(Math.PI / 2, 'x')]) expect(-low).toBeGreaterThan(high + 0.02);
  });

  it('stands where you stand', () => {
    const a = settled({ pos: [2.5, -1.25] });
    expect(a.object.position.toArray()).toEqual([2.5, 0, -1.25]);
  });

  it('its skin is on its bones the moment it moves: three.js leaves a frame out after one that drew the shadows', () => {
    const a = settled({});
    for (const over of [{ pos: [2.5, -1.25], heading: 1 }, { pos: [-3, 0.5], heading: -2, anim: 'walk', speed: 1.4, phase: 0.3 }] as const) {
      a.setPose(pose({ ...over, pos: [...over.pos] }));
      a.tick(1 / 60);
      const { bones, boneInverses, boneMatrices } = meshes(a)[0]!.skeleton;
      // What the graphics chip gets, against where the bones are.
      a.object.updateMatrixWorld(true);
      bones.forEach((b, i) => {
        const want = b.matrixWorld.clone().multiply(boneInverses[i]!).elements;
        want.forEach((v, k) => expect(boneMatrices[i * 16 + k]).toBeCloseTo(v, 5));
      });
      expect(new THREE.Vector3().setFromMatrixPosition(bones[0]!.matrixWorld).setY(0).distanceTo(new THREE.Vector3(over.pos[0], 0, over.pos[1]))).toBeLessThan(0.1);
    }
  });

  it('casts a shadow and takes one, all of it, and can be faded without a new shader', () => {
    const list = meshes(makeAvatar());
    expect(list.length).toBeGreaterThan(0);
    for (const m of list) {
      expect([m.castShadow, m.receiveShadow]).toEqual([true, true]);
      const material = m.material as THREE.MeshStandardMaterial;
      expect(material.isMeshStandardMaterial).toBe(true);
      expect([material.alphaHash, material.transparent, material.opacity, material.depthWrite]).toEqual([true, false, 1, true]);
    }
  });

  it('is seen from head to foot also where every lamp is off, and is no lamp itself', () => {
    for (const m of meshes(makeAvatar())) {
      const { emissive: c, emissiveIntensity } = m.material as THREE.MeshStandardMaterial;
      const own = emissiveIntensity * (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
      expect(own).toBeGreaterThan(0.0079);
      expect(own).toBeLessThan(0.03);
    }
  });

  it('has a face and hair that hold up from close by: nothing stands off the face, and the hairline has no steps', () => {
    // As it is built, before any bone moves it: socks and the whites of the eyes, skin, hair with brows and pupils, lips.
    const [, , whites, skin, dark, lips] = meshes(makeAvatar()).map((m) => new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })));
    const ray = new THREE.Raycaster();
    const reach = (m: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) => { ray.set(from, to); return ray.intersectObject(m)[0]?.distance ?? Infinity; };
    for (const part of [whites!, dark!, lips!]) {
      const at = part.geometry.getAttribute('position');
      let seen = 0;
      for (let i = 0; i < at.count; i++) {
        const p = new THREE.Vector3().fromBufferAttribute(at, i);
        if (Math.abs(p.y - AVATAR_EYE + (part === lips ? 0.07 : 0)) > 0.04 || p.z > -0.05) continue;
        seen++;
        expect(1 + p.z - reach(skin!, new THREE.Vector3(p.x, p.y, -1), new THREE.Vector3(0, 0, 1)), `${p.toArray().map((v) => v.toFixed(3))}`).toBeGreaterThan(-0.008);
      }
      expect(seen).toBeGreaterThan(20);
    }
    /** How high the hair begins, `a` degrees round from straight ahead. */
    const edge = (a: number) => {
      const out = new THREE.Vector3(Math.sin((a * Math.PI) / 180), 0, -Math.cos((a * Math.PI) / 180));
      let low = AVATAR_EYE - 0.1, high = AVATAR_EYE + 0.02;
      for (let i = 0; i < 8; i++) {
        const y = (low + high) / 2, from = out.clone().multiplyScalar(0.4).setY(y), to = out.clone().negate();
        if (reach(dark!, from, to) < reach(skin!, from, to)) high = y; else low = y;
      }
      return high;
    };
    const line = Array.from({ length: 24 }, (_, i) => edge(110 + i * 3)); // behind the ear to the nape
    for (let i = 1; i < line.length - 1; i++) expect(Math.abs(line[i]! - (line[i - 1]! + line[i + 1]!) / 2), `${110 + i * 3} degrees round`).toBeLessThan(0.003);
  });

  it('stays light enough for a phone', () => {
    const list = meshes(makeAvatar());
    expect(list.length).toBeLessThanOrEqual(6);
    expect(list.reduce((n, m) => n + m.geometry.index!.count / 3, 0)).toBeLessThan(32_000);
  });

  it.each([['walking', 'walk', 1.4], ['running', 'run', 2.8]] as const)('%s, its feet touch the floor and never go through it', (_, anim, speed) => {
    const a = makeAvatar();
    const lowest = Array.from({ length: 24 }, (_, i) => span(points(settled({ anim, speed, phase: i / 24 }, a)).map((p) => p.y))[0]);
    for (const low of lowest) expect(low).toBeGreaterThan(-0.012);
    expect(Math.min(...lowest)).toBeLessThan(0.006);
    // A walk always has a foot down; a run has moments with none.
    if (anim === 'walk') expect(Math.max(...lowest)).toBeLessThan(0.012);
    else expect(Math.max(...lowest)).toBeGreaterThan(0.02);
  });

  it('turns its head where you look, and its body stays', () => {
    const straight = points(settled({})), left = points(settled({ look: { yaw: 0.7, pitch: 0 } })), up = points(settled({ look: { yaw: 0, pitch: 0.4 } }));
    const nose = straight.reduce((m, p, i) => (p.y > 1.56 && p.y < 1.6 && p.z < straight[m]!.z ? i : m), straight.findIndex((p) => p.y > 1.56 && p.y < 1.6));
    expect(left[nose]!.x).toBeLessThan(straight[nose]!.x - 0.05);
    expect(up[nose]!.y).toBeGreaterThan(straight[nose]!.y + 0.02);
    straight.forEach((p, i) => { if (p.y < 0.8) expect(left[i]!.distanceTo(p)).toBeLessThan(p.y < 0.7 ? 1e-6 : 0.06); });
  });

  it('holds perfectly still when you stand: nothing left to draw', () => {
    const a = settled({ look: { yaw: 0.3, pitch: -0.1 } });
    const before = points(a).map((p) => p.toArray());
    expect(a.tick(1 / 60)).toBe(false);
    expect(a.tick(1)).toBe(false);
    expect(points(a).map((p) => p.toArray())).toEqual(before);
  });

  it('eases from standing to walking: busy, and never a jump', () => {
    const a = settled({});
    let was = points(a), phase = 0, busy = 0;
    for (let i = 0; i < 60; i++) {
      const dt = 1 / 60;
      phase = (phase + dt) % 1;
      a.setPose(pose({ anim: 'walk', speed: 1.4, phase }));
      if (a.tick(dt)) busy++;
      const now = points(a);
      const most = Math.max(...now.map((p, k) => p.distanceTo(was[k]!)));
      expect(most).toBeLessThan(0.085); // the quickest foot in the air, about 4.5 m/s past a body that stands here
      was = now;
    }
    expect(busy).toBeGreaterThan(5);
    expect(busy).toBeLessThan(60);
  });

  it('moves the same at 20 and at 120 frames a second', () => {
    const after = (fps: number) => {
      const a = settled({});
      a.setPose(pose({ anim: 'walk', speed: 1.4, phase: 0.3, look: { yaw: 0.5, pitch: 0.2 } }));
      for (let i = 0; i < 0.2 * fps; i++) a.tick(1 / fps);
      return points(a);
    };
    const slow = after(20), quick = after(120);
    expect(Math.max(...slow.map((p, i) => p.distanceTo(quick[i]!)))).toBeLessThan(0.002);
  });

  it('is ready at once, and gives everything back when it goes', async () => {
    const a = makeAvatar();
    await expect(a.load()).resolves.toBeUndefined();
    const freed = vi.fn(), list = meshes(a);
    for (const m of list) { m.geometry.addEventListener('dispose', freed); (m.material as THREE.Material).addEventListener('dispose', freed); }
    a.dispose();
    expect(freed).toHaveBeenCalledTimes(list.length * 2);
  });
});
