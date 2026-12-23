/**
 * A character from a file behind the small door of engine/avatar.ts (docs/WALK.md "The figure"): it comes later than you
 * do, it may not come at all, and its hair may be cut out of a picture. A stand-in plays it here; the figure built from code
 * has its own tests (avatar), and so has walking in the engine (engine-walk).
 */
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { WalkRig } from '../src/engine/walk-rig';
import { walkWorld } from '../src/lib/walk';

const skin = new THREE.MeshStandardMaterial(), hair = new THREE.MeshStandardMaterial({ alphaTest: 0.34 });
let file: { came: () => void; failed: (e: Error) => void };

vi.mock('../src/engine/avatar', () => ({
  makeAvatar: () => {
    const object = new THREE.Group();
    object.add(new THREE.Mesh(new THREE.BoxGeometry(), skin), new THREE.Mesh(new THREE.BoxGeometry(), [hair]));
    return { object, load: () => new Promise<void>((came, failed) => { file = { came, failed }; }), setPose() {}, tick: () => false, dispose() {} };
  },
}));

const layout = demo as unknown as HomeLayout, world = walkWorld(layout);

/** In the living room, with room for the camera behind you. */
function walkIn(prepare?: (o: THREE.Object3D) => Promise<unknown>) {
  const changed = vi.fn(), rig = new WalkRig('third', () => false, changed, prepare);
  rig.enter(layout, world, [-3, -0.1], -Math.PI / 2, rig.startPitch, 1.25);
  expect(rig.arm).toBeGreaterThan(1.5);
  let now = 1000;
  /** One frame: how much of it is drawn, and whether another frame is asked for. */
  const frame = () => { const more = rig.tick(now += 16, null); return { more, shown: rig.figure!.shown }; };
  return { rig, changed, frame, frames: (n: number) => Array.from({ length: n }, frame) };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('a character from a file', () => {
  it('is not there before its file is, and waiting for it costs no frames; then it comes in softly', async () => {
    const { rig, changed, frames } = walkIn();
    for (const f of frames(20)) expect(f).toEqual({ more: false, shown: 0 });
    expect(rig.root.visible).toBe(false);
    file.came();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1)); // the engine draws
    const seen = frames(20);
    expect(seen.filter((f) => f.shown > 0 && f.shown < 1).length).toBeGreaterThan(3);
    expect(seen.at(-1)).toEqual({ more: false, shown: 1 });
    expect(rig.root.visible).toBe(true);
  });

  it('comes in once the graphics chip is ready to draw it, as it will be drawn: it never holds up the camera on its way', async () => {
    let ready = () => {}, asked: unknown[] = [];
    const { rig, changed, frames } = walkIn((o) => { asked = [o, skin.alphaHash, hair.alphaHash]; return new Promise<void>((r) => { ready = r; }); });
    expect(asked).toEqual([]); // nothing to draw yet
    skin.alphaHash = false;
    file.came();
    await vi.waitFor(() => expect(asked).toEqual([rig.root, true, false]));
    for (const f of frames(20)) expect(f).toEqual({ more: false, shown: 0 });
    expect(changed).not.toHaveBeenCalled();
    ready();
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(frames(20).at(-1)).toEqual({ more: false, shown: 1 });
  });

  it('that never comes leaves you walking, without a figure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { rig, changed, frames } = walkIn();
    file.failed(new Error('no file'));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    const from = rig.pos;
    for (let i = 0; i < 60; i++) rig.step({ world, input: { forward: 1, right: 0 }, yaw: -Math.PI / 2, pitch: -0.14, aspect: 1.25, dt: 1 / 60 });
    expect(rig.pos[0] - from[0]).toBeGreaterThan(0.8);
    for (const f of frames(20)) expect(f).toEqual({ more: false, shown: 0 });
    expect(rig.root.visible).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });

  it('comes and goes grain by grain, but its cut-out hair stays a cut-out: it is never grainy while it stands there', async () => {
    const { rig, changed, frame } = walkIn();
    file.came();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    const all = () => [skin.alphaHash, hair.alphaHash, skin.opacity, hair.opacity];
    for (let i = 0; i < 20; i++) { const { shown } = frame(); expect(all()).toEqual([true, false, shown, shown]); }
    expect(all()).toEqual([true, false, 1, 1]);
    rig.setCamera('first');
    for (let i = 0; i < 60; i++) {
      rig.step({ world, input: { forward: 0, right: 0 }, yaw: -Math.PI / 2, pitch: -0.14, aspect: 1.25, dt: 1 / 60 });
      const { shown } = frame();
      expect(all()).toEqual([true, false, shown, shown]);
    }
    expect(all()).toEqual([true, false, 0, 0]);
  });
});
