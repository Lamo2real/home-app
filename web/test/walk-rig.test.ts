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
import { WalkRig, type OutdoorPlace } from '../src/engine/walk-rig';
import { turnBetween, type CameraWorld, type Figure } from '../src/lib/third-person';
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

describe('changing over to the view from behind', () => {
  it('comes to rest, with what was under the dot still there, on every wide screen and at every pace', () => {
    // From here the outer edge of the picture looks along a side wall: the turn away from it and the aim went after each other for ever.
    const layout = demo as unknown as HomeLayout, world = walkWorld(layout), yaw = -Math.PI, still = { forward: 0, right: 0 } as WalkInput;
    for (const aspect of [1.4, 1.6, 1.65, 1.7, 1.78, 2]) for (const dt of [1 / 60, 0.1, 0.45]) {
      const rig = new WalkRig('first', () => false, () => {});
      rig.walls = 'open';
      const tilt = rig.startPitch; // your own eyes'
      rig.enter(layout, world, [-2.445, -1.5], yaw, tilt, aspect);
      const far = (p: THREE.Vector3, y: number, pitch: number) => new THREE.Vector3(0, 0, -2.4).applyQuaternion(rig.view(y, pitch).q).add(p), eye = rig.view(yaw, tilt).pos, aim = far(eye, yaw, tilt);
      rig.setCamera('third', [aim.x, aim.y, aim.z]);
      let at = { yaw, pitch: tilt, more: true }, t = 0;
      while (at.more && t < 12) { at = rig.step({ world, input: still, yaw: at.yaw, pitch: at.pitch, aspect, dt }); t += dt; }
      expect([aspect, dt, at.more]).toEqual([aspect, dt, false]);
      const v = rig.view(at.yaw, at.pitch), dir = new THREE.Vector3(0, 0, -1).applyQuaternion(v.q), to = aim.clone().sub(v.pos).normalize();
      expect(dir.angleTo(to)).toBeLessThan(0.03);
      // And it stays there: a later picture does not turn it anew.
      const next = rig.step({ world, input: still, yaw: at.yaw, pitch: at.pitch, aspect, dt });
      expect([next.more, next.yaw, rig.view(next.yaw, next.pitch).q.angleTo(v.q) < 1e-3]).toEqual([false, at.yaw, true]);
    }
  });
  it('comes to rest also where each hair of a turn moves the camera by another', () => {
    const layout = demo as unknown as HomeLayout, world = walkWorld(layout), still = { forward: 0, right: 0 } as WalkInput;
    for (const [x, z, yaw] of [[-3, -1.5, Math.PI / 2], [-4, 0.5, -Math.PI], [-3, -0.1, -Math.PI]] as const) {
      const rig = new WalkRig('first', () => false, () => {}), tilt = rig.startPitch;
      rig.walls = 'open';
      rig.enter(layout, world, [x, z], yaw, tilt, 1.78);
      const { pos, q } = rig.view(yaw, tilt), aim = new THREE.Vector3(0, 0, -2.4).applyQuaternion(q).add(pos);
      rig.setCamera('third', [aim.x, aim.y, aim.z]);
      let at = { yaw: yaw as number, pitch: tilt, more: true }, t = 0;
      while (at.more && t < 8) { at = rig.step({ world, input: still, yaw: at.yaw, pitch: at.pitch, aspect: 1.78, dt: 1 / 60 }); t += 1 / 60; }
      expect([x, z, at.more]).toEqual([x, z, false]);
    }
  });
});

describe('you from frame to frame', () => {
  it('breathes only while the camera itself moves, and asks for no frame for it', async () => {
    const { frame } = await walking(), breath = () => (pose as { breath?: number }).breath;
    frame(); const at = breath();
    for (let i = 0; i < 30; i++) expect(frame().more).toBe(false);
    expect(breath()).toBe(at); // something else draws, the camera is still
    for (let i = 0; i < 30; i++) expect(frame(-Math.PI / 2 + i * 0.01).more).toBe(false);
    expect(breath()! - at!).toBeCloseTo(30 * 0.016, 1);
  });
  it('his long soft shadow falls away from the room\'s light, whichever way he faces, and there is none without one', async () => {
    const { rig, frame } = await walking(), [x, z] = rig.pos;
    const shade = rig.root.children.find((o) => (o as THREE.Mesh).material instanceof THREE.MeshBasicMaterial) as THREE.Mesh;
    /** Where the far end of it is from him in the room, where it begins (between his shoes), and how dark it is. */
    const long = (light?: () => [number, number, number]) => {
      rig.tick(1e6, null, rig.view(0, 0).pos, light);
      shade.updateMatrixWorld(true);
      const { feet, away } = shade.userData as { feet: THREE.Vector4[]; away: THREE.Vector4 }, from = (k: number) => shade.localToWorld(new THREE.Vector3((feet[0]!.x + feet[1]!.x) / 2 + away.x * k, 0, (feet[0]!.y + feet[1]!.y) / 2 + away.y * k)).sub(new THREE.Vector3(x, 0, z));
      return { at: from(away.z), begins: from(0), dark: away.w, box: shade.geometry.getAttribute('position') };
    };
    frame();
    const right = long(() => [x + 2, 1.5, z]), ahead = long(() => [x, 1.5, z - 2]);
    expect(right.at.x).toBeLessThan(-0.3); expect(right.dark).toBeGreaterThan(0.3);
    expect(ahead.at.z).toBeGreaterThan(0.3); expect(Math.abs(ahead.at.x)).toBeLessThan(0.3);
    for (const s of [right, ahead]) expect(Math.hypot(s.begins.x, s.begins.z)).toBeLessThan(0.2); // it begins at his shoes
    expect(long().dark).toBe(0);
  });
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
  it('ready while nobody walks he asks for no picture: home at rest draws nothing; ready while you walk he does', async () => {
    const home = await start(), ready = home.rig.makeReady();
    await soon();
    him.came();
    expect(await ready).toBe(true);
    await soon();
    expect(home.changed).not.toHaveBeenCalled();
    const walk = await start();
    enter(walk.rig);
    await soon();
    expect(walk.changed).not.toHaveBeenCalled(); // on his way
    him.came();
    await soon();
    expect(walk.changed).toHaveBeenCalledTimes(1);
  });
  it('a slow line: nobody is drawn, never a cruder figure, and he fades in as soon as he is there', async () => {
    const { rig, frames } = await start();
    enter(rig);
    await soon();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.advanceTimersByTime(20_000);
    vi.useRealTimers();
    expect([walkers(rig), frames()]).toEqual([[], 0]);
    him.came();
    await soon();
    const first = frames(2)!;
    expect(first).toBeGreaterThan(0); expect(first).toBeLessThan(1);
    expect([walkers(rig), frames()]).toEqual([['him'], 1]);
  });
  it('stepping in before he is there: he is said to be on the way, so nobody takes the picture for finished, and no part of him is drawn', async () => {
    const { rig, frames } = await start();
    enter(rig);
    await soon();
    expect([rig.onTheWay, frames()]).toEqual([true, 0]);
    him.came();
    await soon();
    expect([rig.onTheWay, frames()]).toEqual([false, 1]);
  });
  it('no file: you walk without a figure, he is asked for again a little later, less and less often, and at the next walk', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}), { rig, frames } = await start();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const flush = async () => { await vi.dynamicImportSettled(); for (let i = 0; i < 8; i++) await Promise.resolve(); };
    enter(rig);
    await flush();
    let mine = him;
    him.failed(new Error('404'));
    await flush();
    expect([walkers(rig), frames(), warn.mock.calls.length]).toEqual([[], 0, 1]);
    vi.advanceTimersByTime(2900); await flush();
    expect(him).toBe(mine);
    vi.advanceTimersByTime(200); await flush();
    expect(him).not.toBe(mine);
    mine = him;
    him.failed(new Error('404'));
    await flush();
    vi.advanceTimersByTime(3100); await flush();
    expect(him).toBe(mine); // twice as long now
    rig.leave(true);
    vi.advanceTimersByTime(60_000); await flush();
    expect(him).toBe(mine); // nobody walks: nobody asks
    enter(rig);
    await flush();
    expect(him).not.toBe(mine);
    him.came();
    await flush();
    vi.useRealTimers();
    await soon();
    expect([walkers(rig), frames()]).toEqual([['him'], 1]);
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

describe('your hand', () => {
  type Pose = Figure & { reach?: { at: number[]; k: number } | null };
  const now = () => pose as Pose;
  /** Standing in the living room, looking east; frames of 1/60 s that also take a step of `input`. */
  async function there(calm = false) {
    const w = walkIn();
    file.came();
    await vi.waitFor(() => expect(w.changed).toHaveBeenCalled());
    w.frames(20);
    const go = (n: number, input: WalkInput = { forward: 0, right: 0 }) => Array.from({ length: n }, () => {
      w.rig.step({ world, input, yaw: -Math.PI / 2, pitch: -0.14, aspect: 1.25, dt: 1 / 60 });
      const { more } = w.frame();
      return { more, k: now().reach?.k ?? 0, heading: now().heading };
    });
    if (calm) vi.spyOn(w.rig as unknown as { reduced: () => boolean }, 'reduced').mockReturnValue(true);
    return { ...w, go };
  }
  const lamp: [number, number, number] = [-2.3, 1.2, -0.1], over: [number, number, number] = [-2, 2.45, -0.3];

  it('gets to a lamp in a quarter of a second and is back in under one; then nothing more is drawn', async () => {
    const { rig, go } = await there();
    expect(go(5).at(-1)).toMatchObject({ more: false, k: 0 });
    rig.reachFor(lamp);
    const all = go(60), at = all.findIndex((f) => f.k === 1);
    expect(at).toBeGreaterThan(8); expect(at).toBeLessThan(17);
    expect(all.slice(0, at).every((f, i) => !i || f.k >= all[i - 1]!.k)).toBe(true);
    const back = all.findIndex((f, i) => i > at && f.k === 0);
    expect(back).toBeLessThan(48);
    expect(all.at(-1)).toMatchObject({ more: false, k: 0 });
    expect(now().reach).toBeNull();
  });
  it('only points at what is out of reach, not quite so far', async () => {
    const { rig, go } = await there();
    rig.reachFor(over);
    expect(Math.max(...go(60).map((f) => f.k))).toBeCloseTo(0.8, 6);
  });
  it('a lamp behind you: you turn to it first, then reach; you stay turned to it', async () => {
    const { rig, go } = await there(), east = go(1)[0]!.heading;
    rig.reachFor([-3.7, 1.2, -0.1]);
    const all = go(90), sets = all.findIndex((f) => f.k > 0);
    expect(sets).toBeGreaterThan(3);
    expect(Math.abs(turnBetween(east, all[sets]!.heading))).toBeGreaterThan(1);
    expect(all.some((f) => f.k === 1)).toBe(true);
    expect(Math.abs(turnBetween(all.at(-1)!.heading, Math.PI / 2))).toBeLessThan(0.01);
    expect(all.at(-1)!.more).toBe(false);
  });
  it('walking past, a lamp in front gets a hand and one behind is let be', async () => {
    const { rig, go } = await there(), walk: WalkInput = { forward: 1, right: 0 };
    go(20, walk);
    rig.reachFor([rig.pos[0] - 1.5, 1.2, rig.pos[1]]);
    expect(go(80, { forward: 0.3, right: 0 }).every((f) => f.k === 0)).toBe(true);
    rig.reachFor([rig.pos[0] + 0.7, 1.2, rig.pos[1]]);
    expect(go(30, { forward: 0.3, right: 0 }).some((f) => f.k === 1)).toBe(true);
  });
  it('stays down with Reduce Motion, through your own eyes, and when you do not walk', async () => {
    const calm = await there(true);
    calm.rig.reachFor(lamp);
    expect(calm.go(30).every((f) => f.k === 0)).toBe(true);
    const { rig, go } = await there();
    rig.setCamera('first');
    go(60);
    rig.reachFor(lamp);
    rig.setCamera('third');
    expect(go(60).every((f) => f.k === 0)).toBe(true);
    rig.reachFor(lamp);
    rig.leave(true);
    rig.enter(layout, world, [-3, -0.1], -Math.PI / 2, rig.startPitch, 1.25);
    expect(go(30).every((f) => f.k === 0)).toBe(true);
  });
});

describe('your steps', () => {
  /** Which feet came down on the way, over `s` seconds of this. */
  const feet = (rig: WalkRig, s: number, input: WalkInput) => Array.from({ length: Math.round(s * 60) }, () => { rig.step({ world, input, yaw: -Math.PI / 2, pitch: -0.14, aspect: 1.25, dt: 1 / 60 }); return rig.landed; }).filter((f) => f !== null);
  it.each(['third', 'first'] as const)('left, right, left, seen from behind and through your own eyes; as many as your legs need (%s)', (camera) => {
    const rig = new WalkRig(camera, () => false, () => {});
    rig.enter(layout, world, [-4.3, -0.1], -Math.PI / 2, rig.startPitch, 1.25);
    const from = rig.pos[0], all = feet(rig, 1.9, { forward: 1, right: 0 }), gone = rig.pos[0] - from;
    expect(gone).toBeGreaterThan(2);
    expect(all.every((f, i) => !i || f !== all[i - 1])).toBe(true);
    expect(Math.abs(all.length - gone / 0.7)).toBeLessThan(1.6); // a step of 0.7 m
    expect(feet(rig, 0.6, { forward: 0, right: 0 }).length).toBeLessThan(2);
    expect(feet(rig, 1, { forward: 0, right: 0 })).toEqual([]);
  });
});

describe('walking outside, up and down the ground', () => {
  /** A street that climbs 0.1 m for each metre east, from 4 m up at x = 0; `wall`: a block across the way behind you, in scene y. */
  const hill = (x: number) => 4 + 0.1 * x;
  function street(wall = false, height: OutdoorPlace['height'] = hill): OutdoorPlace {
    const camera: CameraWorld = { solid: wall ? [{ c: [-1, 0], hw: 0.1, hd: 20, cos: 1, sin: 0, y0: 2, y1: 8 }] : [], top: Infinity, crowd: () => 0 };
    const near = { walk: { segs: [], boxes: [], rooms: [] }, camera };
    return { height, near: () => near };
  }
  const still: WalkInput = { forward: 0, right: 0 }, ahead: WalkInput = { forward: 1, right: 0 };
  const east = -Math.PI / 2;
  async function outside(place = street(), calm = false) {
    const changed = vi.fn(), rig = new WalkRig('third', () => calm, changed);
    rig.enter(layout, world, [0, 0], east, rig.startPitch, 1.25, true, place);
    file.came();
    await vi.waitFor(() => expect(changed).toHaveBeenCalled());
    let now = 1000;
    const tick = (sun: THREE.Vector3 | null = null, light?: () => [number, number, number]) => rig.tick(now += 16, sun, rig.view(east, rig.startPitch).pos, light);
    const go = (input: WalkInput, pitch = rig.startPitch) => rig.step({ world, input, yaw: east, pitch, aspect: 1.25, dt: 1 / 60 });
    return { rig, tick, go };
  }

  it('indoors everything is as it was: nothing is lifted, and no floor holds the camera but the rig\'s own', () => {
    const { rig } = walkIn();
    expect([rig.lift, rig.root.position.y]).toEqual([0, 0]);
    expect(rig.view(0, rig.startPitch).pos.y).toBe(rig.figure!.eye[1]);
    for (let i = 0; i < 30; i++) rig.step({ world, input: { forward: 1, right: 0 }, yaw: 0, pitch: -0.14, aspect: 1.25, dt: 1 / 60 });
    expect(rig.lift).toBe(0);
  });

  it('you stand on the ground at once as you come out, the camera up there with you, and your shade at your feet', async () => {
    const { rig, tick } = await outside();
    expect(rig.lift).toBe(4);
    for (let i = 0; i < 20; i++) tick();
    expect(rig.figure!.shown).toBe(1);
    const flat = new WalkRig('third', () => false, () => {});
    flat.enter(layout, world, [0, 0], east, flat.startPitch, 1.25, true, street(false, () => 0));
    const at = rig.view(east, rig.startPitch).pos, low = flat.view(east, flat.startPitch).pos;
    expect(at.y).toBeCloseTo(low.y + 4, 6);
    expect([at.x, at.z]).toEqual([low.x, low.z]);
    expect(rig.figure!.eye[1]).toBeCloseTo(at.y, 6);
    rig.root.updateMatrixWorld(true);
    const shade = rig.root.children.find((o) => (o as THREE.Mesh).material instanceof THREE.MeshBasicMaterial)!;
    expect(shade.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(4.018, 6);
  });

  it('follows the ground as you walk and comes to rest on it, asking for no more frames', async () => {
    const { rig, go } = await outside();
    let was = rig.lift;
    for (let i = 0; i < 60; i++) {
      expect(go(ahead).more).toBe(true);
      expect(rig.lift).toBeGreaterThan(was);
      expect(rig.lift).toBeLessThanOrEqual(hill(rig.pos[0]));
      was = rig.lift;
    }
    let more = true;
    for (let i = 0; i < 600 && more; i++) more = go(still).more;
    expect(more).toBe(false);
    expect(rig.lift).toBe(hill(rig.pos[0]));
    expect(go(still).more).toBe(false);
  });

  it('asks for frames while only the ground under you still moves', async () => {
    let up = 4;
    const { rig, go } = await outside(street(false, () => up));
    for (let i = 0; i < 600 && go(still).more; i++);
    expect(go(still).more).toBe(false);
    up = 4.2;
    expect(go(still).more).toBe(true);
    expect(rig.lift).toBeGreaterThan(4);
    expect(rig.lift).toBeLessThan(4.2);
    for (let i = 0; i < 120; i++) go(still);
    expect([rig.lift, go(still).more]).toEqual([4.2, false]);
  });

  it('keeps the camera over the ground where it rises behind you', async () => {
    const bank: OutdoorPlace['height'] = (x) => (x < -0.5 ? 9 : 4);
    const { rig, go } = await outside(street(false, bank));
    for (const pitch of [-0.5, 0, 0.6]) {
      go(still, pitch);
      const { pos } = rig.view(east, pitch);
      expect(pos.x).toBeLessThan(-0.5);
      expect(pos.y).toBeGreaterThanOrEqual(9.3 - 1e-9);
    }
  });

  it('puts the camera over what the street says it must be over, but never your own eyes', async () => {
    const roof: OutdoorPlace = { ...street(false, () => 0), floor: () => 3 };
    const { rig, go } = await outside(roof);
    go(still);
    expect(rig.view(east, rig.startPitch).pos.y).toBe(3);
    // And looks down by as much as it was raised, so you stay in the picture.
    const low = await outside({ ...roof, floor: () => -10 });
    low.go(still);
    const pitch = (r: typeof rig) => new THREE.Euler().setFromQuaternion(r.view(east, r.startPitch).q, 'YXZ').x;
    expect(pitch(rig)).toBeLessThan(pitch(low.rig) - 0.1);
    const eyes = new WalkRig('first', () => false, () => {});
    eyes.enter(layout, world, [0, 0], east, eyes.startPitch, 1.25, true, roof);
    expect(eyes.view(east, eyes.startPitch).pos.y).toBeLessThan(2);
  });

  it('lets you look up with a car or a van behind you: the more you look up, the more you see up', async () => {
    for (const roof of [2.1, 2.6]) {
      const { rig, go } = await outside({ ...street(false, () => 0), floor: () => roof });
      const seen = [0, 0.15, 0.3, 0.45, 0.6, 0.9, 1.2].map((pitch) => { go(still, pitch); for (let i = 0; i < 120; i++) go(still, pitch); return new THREE.Euler().setFromQuaternion(rig.view(east, pitch).q, 'YXZ').x; });
      seen.slice(1).forEach((p, i) => expect(p).toBeGreaterThan(seen[i]! + 0.05));
      expect(seen[4]).toBeGreaterThan(0.5);
    }
  });

  it('stops the camera at a wall given in the scene\'s own heights, not at your feet\'s', async () => {
    const free = (await outside()).rig.arm, { rig } = await outside(street(true));
    expect(rig.arm).toBeLessThan(1);
    expect(free).toBeGreaterThan(rig.arm + 0.5);
  });

  it('shows you up on the hill, throws no shadow into the home and asks neither sun nor room for light', async () => {
    const { rig, tick } = await outside(), light = vi.fn((): [number, number, number] => [2, 6, 0]);
    for (let i = 0; i < 20; i++) tick(new THREE.Vector3(0, 1, 1).normalize(), light);
    expect([rig.figure!.shown, rig.root.visible, rig.casts, rig.castsNew]).toEqual([1, true, false, false]);
    expect(light).not.toHaveBeenCalled();
  });

  it('leaving, the figure fades where it stood; gone at once or walking in again, you are down', async () => {
    const { rig, tick } = await outside();
    for (let i = 0; i < 20; i++) tick();
    rig.leave();
    expect(rig.lift).toBe(4);
    for (let i = 0; i < 30; i++) tick();
    expect([rig.root.visible, rig.lift]).toEqual([false, 4]);
    rig.enter(layout, world, [-3, -0.1], east, rig.startPitch, 1.25);
    expect(rig.lift).toBe(0);
    rig.enter(layout, world, [0, 0], east, rig.startPitch, 1.25, true, street());
    rig.leave(true);
    expect([rig.lift, rig.view(east, 0).pos.y < 3]).toEqual([0, true]);
  });
});
