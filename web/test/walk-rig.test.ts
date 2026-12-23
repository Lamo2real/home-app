/**
 * You from frame to frame (docs/WALK.md "Seen from behind"): the figure walks on when you change eyes, and is gone before the
 * camera is in its head. And a character from a file behind the small door of engine/avatar.ts ("The figure"): it comes later
 * than you do, it may not come at all, and its hair may be cut out of a picture. A stand-in plays it here; the figure built
 * from code has its own tests (avatar), and so has walking in the engine (engine-walk).
 */
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { WalkRig } from '../src/engine/walk-rig';
import { turnBetween, type Figure } from '../src/lib/third-person';
import { WALK, walkWorld, type WalkInput } from '../src/lib/walk';

const skin = new THREE.MeshStandardMaterial(), hair = new THREE.MeshStandardMaterial({ alphaTest: 0.34 });
let file: { came: () => void; failed: (e: Error) => void };
/** What the figure was asked to look like last. */
let pose: Figure;

vi.mock('../src/engine/avatar', () => ({
  makeAvatar: () => {
    const object = new THREE.Group();
    object.add(new THREE.Mesh(new THREE.BoxGeometry(), skin), new THREE.Mesh(new THREE.BoxGeometry(), [hair]));
    return { object, load: () => new Promise<void>((came, failed) => { file = { came, failed }; }), setPose(p: Figure) { pose = p; }, tick: () => false, dispose() {} };
  },
}));

/** The person from his file (engine/person.ts): here a stand-in too, who comes or fails when a test says so. */
let him: { came: () => void; failed: (e: Error) => void; asked: string[]; gone: number };
vi.mock('../src/engine/person', () => ({
  loadPerson: (url: string) => new Promise((ok, failed) => {
    const object = new THREE.Group();
    object.name = 'him';
    object.add(new THREE.Mesh(new THREE.BoxGeometry(), skin));
    him = { asked: [url], gone: 0, failed, came: () => ok({ object, load: async () => {}, setPose(p: Figure) { pose = p; }, tick: () => false, dispose() { him.gone++; } }) };
  }),
}));

const layout = demo as unknown as HomeLayout, world = walkWorld(layout);

/** In the living room, with room for the camera behind you. */
function walkIn(prepare?: (o: THREE.Object3D) => Promise<unknown>) {
  const changed = vi.fn(), rig = new WalkRig('third', () => false, changed, prepare);
  rig.enter(layout, world, [-3, -0.1], -Math.PI / 2, rig.startPitch, 1.25);
  expect(rig.arm).toBeGreaterThan(1.5);
  let now = 1000;
  /** One frame: how much of it is drawn, and whether another frame is asked for. */
  const frame = (yaw = -Math.PI / 2, pitch = rig.startPitch) => { const more = rig.tick(now += 16, null, rig.view(yaw, pitch).pos); return { more, shown: rig.figure!.shown }; };
  return { rig, changed, frame, frames: (n: number) => Array.from({ length: n }, () => frame()) };
}
/** The same, the figure there; `go`: a frame of walking, 1/60 s, looking this way. */
async function walking() {
  const w = walkIn();
  file.came();
  await vi.waitFor(() => expect(w.changed).toHaveBeenCalled());
  expect(w.frames(20).at(-1)!.shown).toBe(1);
  const go = (input: WalkInput, yaw = -Math.PI / 2, pitch = w.rig.startPitch) => {
    w.rig.step({ world, input, yaw, pitch, aspect: 1.25, dt: 1 / 60 });
    return { ...w.frame(yaw, pitch), body: pose, far: w.rig.view(yaw, pitch).pos.distanceTo(new THREE.Vector3(w.rig.pos[0], WALK.eye, w.rig.pos[1])) };
  };
  return { ...w, go };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('you from frame to frame', () => {
  it('changing to your own eyes in mid-step, the body you still see walks on: it does not swing round or stand still', async () => {
    const { rig, go } = await walking();
    rig.enter(layout, world, [-3.9, 0], -Math.PI / 2, rig.startPitch, 1.25, false);
    const left: WalkInput = { forward: 0, right: -1 }; // you look east and walk north, past the coffee table
    for (let i = 0; i < 40; i++) go(left);
    const before = go(left).body;
    expect(Math.abs(turnBetween(before.heading, -Math.PI / 2))).toBeGreaterThan(1.4);
    rig.setCamera('first');
    let was = before, seen = 0;
    for (let i = 0; i < 60; i++) {
      const { shown, body } = go(left);
      if (!shown) break;
      seen++;
      expect(Math.abs(turnBetween(was.heading, body.heading))).toBeLessThan(0.1);
      expect(body.anim).toBe('walk');
      expect((body.phase - was.phase + 1) % 1).toBeGreaterThan(0.005);
      expect((body.phase - was.phase + 1) % 1).toBeLessThan(0.04);
      was = body;
    }
    expect(seen).toBeGreaterThan(4);
    // Gone, you just stand where you look, and stop the moment you let go.
    go(left);
    expect(rig.figure!.heading).toBeCloseTo(-Math.PI / 2, 6);
    const at = rig.pos;
    go({ forward: 0, right: 0 });
    expect(rig.pos).toEqual(at);
  });

  it('is gone before the camera is in its head: running, turning quickly and walking towards the camera', async () => {
    const { go } = await walking();
    let seed = 11, inside = 0, yaw = -Math.PI / 2, pitch = -0.14, turn = 0, input: WalkInput = { forward: 1, right: 0, run: true };
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60 * 150; i++) {
      if (i % 20 === 0) turn = rnd() < 0.3 ? (rnd() - 0.5) * 0.7 : 0; // a flick of the mouse over a few frames
      if (i % 20 < 6) yaw += turn;
      if (i % 90 === 0) { input = { forward: rnd() < 0.3 ? -1 : 1, right: Math.round(rnd() * 2 - 1), run: rnd() < 0.6 }; pitch = -0.5 + rnd() * 0.9; }
      const { shown, far } = go(input, yaw, pitch);
      if (far > 0.2) continue;
      inside++;
      expect(shown).toBe(0);
    }
    expect(inside).toBeGreaterThan(200);
  });
});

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

describe('the person from his file', () => {
  const enter = (rig: WalkRig) => rig.enter(layout, world, [-3, -0.1], -Math.PI / 2, rig.startPitch, 1.25);
  const walkers = (rig: WalkRig) => rig.root.children.filter((o) => o.type === 'Group').map((o) => o.name);
  const soon = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r)); };
  const start = async () => {
    const changed = vi.fn(), rig = new WalkRig('third', () => false, changed, undefined, '/assets/person/x.bin');
    let now = 1000;
    const frames = (n = 20) => { for (let i = 0; i < n; i++) rig.tick(now += 16, null, rig.view(-Math.PI / 2, rig.startPitch).pos); return rig.figure?.shown; };
    return { rig, changed, frames };
  };
  afterEach(() => vi.useRealTimers());

  it('fetched while you are at home he walks in with you; fetched once', async () => {
    const { rig, frames } = await start(), ready = rig.makeReady();
    await soon();
    expect(him.asked).toEqual(['/assets/person/x.bin']);
    him.came();
    expect(await ready).toBe(true);
    const mine = him;
    enter(rig);
    expect([walkers(rig), frames()]).toEqual([['him'], 1]);
    await rig.makeReady();
    expect(him).toBe(mine);
    rig.dispose();
    expect(him.gone).toBe(1);
  });
  it('a slow line: after a moment the figure built from code walks, and he takes over at the next walk, never in the middle of one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { rig, frames } = await start();
    enter(rig);
    await vi.dynamicImportSettled();
    expect([walkers(rig), frames()]).toEqual([[], 0]);
    vi.advanceTimersByTime(1600);
    file.came();
    vi.useRealTimers();
    await soon();
    expect([walkers(rig), frames()]).toEqual([[''], 1]);
    him.came();
    await soon();
    expect([walkers(rig), frames()]).toEqual([[''], 1]);
    enter(rig); // looking about from where you stand: still the same walk
    expect(walkers(rig)).toEqual(['']);
    rig.leave(true);
    frames();
    enter(rig);
    await soon();
    expect([walkers(rig), frames()]).toEqual([['him'], 1]);
  });
  it('no file, no matter: the figure built from code walks, and nobody asks again and again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), { rig, frames } = await start();
    enter(rig);
    await soon();
    const mine = him;
    him.failed(new Error('404'));
    await soon();
    file.came();
    await soon();
    expect([walkers(rig), frames(), warn.mock.calls.length]).toEqual([[''], 1, 1]);
    rig.leave(true);
    enter(rig);
    await rig.makeReady();
    expect(him).toBe(mine);
  });
  it('through your own eyes he is not fetched; and one that comes after the view is gone is let go of', async () => {
    const changed = vi.fn(), own = new WalkRig('first', () => false, changed, undefined, '/assets/person/y.bin'), was = him;
    enter(own);
    await own.makeReady();
    await soon();
    expect(him).toBe(was);
    const { rig } = await start(), ready = rig.makeReady();
    await soon();
    rig.dispose();
    him.came();
    await ready;
    expect(him.gone).toBe(1);
  });
});
