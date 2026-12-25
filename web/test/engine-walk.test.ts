/**
 * Walking in the engine (docs/WALK.md "Seen from behind", CONTRACT v1.21): from behind you or through your own eyes, the V
 * key, what the dot in the middle reaches, the sun's shadow, no frames while you stand still, and Reduce Motion. The pure
 * parts have their own tests (walk, third-person, gait, avatar). jsdom has no WebGL: a renderer that records what it is
 * asked to draw stands in.
 */
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout, TimeOfDay } from '../../shared/contract';
import { NEAR, nearFor } from '../src/engine/camera-fit';
import demo from '../src/engine/demo-layout.json';
import { cameraWorld, inSun, THIRD, type Vec3, type WalkCamera } from '../src/lib/third-person';
import { isFree, WALK, walkWorld } from '../src/lib/walk';
import type { WalkWalls } from '../src/lib/walk-walls';
import { hueHome, light } from './fake-provider';

type Render = { scene: THREE.Scene; camera: THREE.PerspectiveCamera; shadow: boolean };
const renders: Render[] = [];

vi.mock('three', async (importOriginal) => {
  const real = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap = { enabled: false, type: real.PCFShadowMap as number, autoUpdate: true, needsUpdate: false };
    outputColorSpace = '';
    toneMapping = 0;
    toneMappingExposure = 1;
    setPixelRatio() {}
    getPixelRatio() { return 1; }
    setClearColor() {}
    setSize() {}
    dispose() {}
    compile() { return new Set<THREE.Material>(); }
    getScissorTest() { return false; }
    setScissorTest() {}
    getScissor(v: THREE.Vector4) { return v; }
    setScissor() {}
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
      renders.push({ scene, camera, shadow: this.shadowMap.needsUpdate });
      this.shadowMap.needsUpdate = false;
    }
  }
  return { ...real, WebGLRenderer: FakeRenderer };
});

const { createHouse } = await import('../src/engine');
type House = Awaited<ReturnType<typeof createHouse>>;

// ---------- time and frames under the test's control ----------

let now = 1000;
let raf: FrameRequestCallback[] = [];
function frame(ms = 16) {
  now += ms;
  const q = raf;
  raf = [];
  for (const cb of q) cb(now);
}
/** Frames until nothing more is booked; says how long that took, ms. */
function settle(limit = 1000) {
  const t0 = now;
  for (let i = 0; i < limit && raf.length; i++) frame();
  expect(raf).toHaveLength(0);
  return now - t0;
}
const advance = (ms: number) => { for (let t = 0; t < ms; t += 16) frame(); };

const W = 1224, H = 982;
beforeAll(() => {
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

let reduce = false;
const made: House[] = [];
beforeEach(() => {
  renders.length = 0;
  raf = [];
  reduce = false;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { raf.push(cb); return raf.length; });
  vi.stubGlobal('cancelAnimationFrame', () => { raf = []; });
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  for (const h of made.splice(0)) h.dispose(); // their keys are read on the window
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const layout = demo as unknown as HomeLayout;

async function house(o: { walkCamera?: WalkCamera; walkWalls?: WalkWalls; layout?: HomeLayout; timeOfDay?: TimeOfDay } = {}) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: W });
  Object.defineProperty(el, 'clientHeight', { value: H });
  document.body.append(el);
  const h = await createHouse(el, { layout: o.layout ?? layout, timeOfDay: o.timeOfDay ?? 'night', walkCamera: o.walkCamera, walkWalls: o.walkWalls });
  made.push(h);
  const canvas = el.querySelector('canvas')!;
  Object.defineProperty(canvas, 'clientWidth', { value: W });
  Object.defineProperty(canvas, 'clientHeight', { value: H });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: W, height: H, right: W, bottom: H, x: 0, y: 0, toJSON() {} });
  settle();
  return { h, canvas };
}
/** Lets the figure's promise come through (it is made the first time you walk seen from behind). */
const dressed = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
/** Walking, standing at a place of the test's own choice and looking a way. */
async function walking(at: [number, number], yaw: number, pitch: number = THIRD.pitch, o: Parameters<typeof house>[0] = {}) {
  const w = await house(o);
  expect(w.h.walk('living')).toBe(true);
  await dressed();
  settle();
  w.h.placeForTests(at, yaw, pitch);
  settle();
  return w;
}
const camera = () => renders.at(-1)!.camera;
const figure = () => renders.at(-1)!.scene.getObjectByName('walk')!;
const key = (code: string, type: 'keydown' | 'keyup' = 'keydown', extra: KeyboardEventInit = {}, on: EventTarget = document.body) =>
  on.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...extra }));
/** A finger's tap (a mouse would ask to be locked first). */
function tap(canvas: HTMLCanvasElement, x: number, y: number) {
  for (const type of ['pointerdown', 'pointerup']) {
    const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true });
    Object.assign(e, { pointerId: 3, pointerType: 'touch', isPrimary: true });
    canvas.dispatchEvent(e);
  }
}
/** Where a place in the home is on the screen, px. */
function onScreen(p: [number, number, number]) {
  const v = new THREE.Vector3(...p).project(camera());
  return { x: (v.x * 0.5 + 0.5) * W, y: (-v.y * 0.5 + 0.5) * H };
}

const EAST = -Math.PI / 2, SOUTH = Math.PI, WEST = Math.PI / 2, NORTH = 0;
/** The reading lamp between the living room's sofa and the hall, and free floor either side of it. */
const LAMP = layout.fixtures.find((f) => f.kind === 'floor_lamp' && f.position[0] === -0.9)!;

describe('seen from behind', () => {
  it('is how you walk unless you chose your own eyes: the camera glides in over your shoulder and you stand in the picture', async () => {
    const { h } = await house();
    expect(h.walkCamera).toBe('third');
    expect(h.walkFigure).toBeNull();
    expect(figure().visible).toBe(false);
    h.walk('living');
    await dressed();
    const took = settle();
    expect(took).toBeGreaterThan(850);
    expect(took).toBeLessThan(1400);
    const f = h.walkFigure!;
    expect(f).toMatchObject({ camera: 'third', shown: 1, still: true, anim: 'idle', speed: 0 });
    expect(f.arm).toBeGreaterThan(1.5);
    const cam = camera();
    expect(cam.position.toArray()).toEqual(f.eye);
    const s = h.walkSpot!;
    expect(s.pos).toEqual(f.pos); // you, not the camera
    expect(Math.hypot(cam.position.x - s.pos[0], cam.position.z - s.pos[1])).toBeGreaterThan(1.5);
    // It looks the way you do, and you are in front of it.
    const look = cam.getWorldDirection(new THREE.Vector3());
    expect(Math.atan2(-look.x, -look.z)).toBeCloseTo(s.yaw, 6);
    expect((s.pos[0] - cam.position.x) * look.x + (s.pos[1] - cam.position.z) * look.z).toBeGreaterThan(1.5);
    expect(cam.fov).toBeLessThan(WALK.fov);
    expect(figure().visible).toBe(true);
  });

  it('through your own eyes nothing is different from before: at eye height, the wide lens, no figure', async () => {
    const { h } = await walking([-3, -0.1], EAST, -0.07, { walkCamera: 'first' });
    expect(h.walkCamera).toBe('first');
    expect(camera().position.toArray()).toEqual([-3, WALK.eye, -0.1]);
    expect(camera().fov).toBeCloseTo(WALK.fov, 2);
    expect(figure().visible).toBe(false);
    key('KeyW');
    advance(500);
    key('KeyW', 'keyup');
    settle();
    const p = h.walkSpot!.pos;
    expect(p[0]).toBeGreaterThan(-2.5);
    expect(camera().position.toArray()).toEqual([p[0], WALK.eye, p[1]]);
  });

  it('V changes over and back and says so; held down it changes once, and in a text field it is a letter', async () => {
    const { h } = await walking([-3, -0.1], EAST);
    const said: WalkCamera[] = [];
    h.on('walkcamera', (e) => said.push(e.camera));
    key('KeyV');
    for (let i = 0; i < 5; i++) key('KeyV', 'keydown', { repeat: true });
    expect(said).toEqual(['first']);
    const took = settle();
    expect(took).toBeLessThan(1500);
    expect(camera().position.toArray()).toEqual([-3, WALK.eye, -0.1]);
    expect(h.walkFigure!.shown).toBe(0);
    key('KeyV');
    settle();
    expect(said).toEqual(['first', 'third']);
    expect(h.walkFigure!.shown).toBe(1);
    h.setWalkCamera('third'); // already so
    expect(said).toHaveLength(2);
    const field = document.createElement('input');
    document.body.append(field);
    key('KeyV', 'keydown', {}, field);
    key('KeyV', 'keydown', { metaKey: true });
    expect(h.walkCamera).toBe('third');
    h.leaveWalk();
    settle();
    key('KeyV'); // not walking: not read
    expect(said).toHaveLength(2);
  });

  it('what the dot is on stays under it while the camera changes over', async () => {
    const { h } = await walking([-3, -0.1], EAST, -0.07);
    const aimed: (string | null)[] = [];
    // Turn until the lamp is under the dot from behind.
    h.on('aim', (e) => aimed.push(e.fixtureId));
    const s = h.walkSpot!, f = h.walkFigure!;
    const far = Math.hypot(LAMP.position[0] - s.pos[0], LAMP.position[2] - s.pos[1]);
    h.look(-Math.asin(f.side / far) / WALK.lookPerPx, 0);
    settle();
    expect(aimed.at(-1)).toBe(LAMP.id);
    key('KeyV');
    settle();
    expect(aimed.at(-1)).toBe(LAMP.id);
    expect(camera().position.x).toBe(s.pos[0]);
    key('KeyV');
    settle();
    expect(aimed.at(-1)).toBe(LAMP.id);
  });

  it('changed while still gliding in, you do not blink: the figure that is there fades, or comes back from what is left', async () => {
    const { h } = await house();
    h.walk('living');
    await dressed();
    advance(400);
    expect(h.walkFigure!.shown).toBe(1);
    key('KeyV'); key('KeyV', 'keyup');
    const shown = Array.from({ length: 5 }, () => { frame(); return h.walkFigure!.shown; });
    expect(shown[0]).toBeGreaterThan(0.8);
    shown.reduce((was, now) => { expect(was - now).toBeGreaterThan(0.05); expect(was - now).toBeLessThan(0.2); return now; });
    key('KeyV'); key('KeyV', 'keyup');
    frame();
    expect(h.walkFigure!.shown).toBeGreaterThan(shown[4]!);
    settle();
    expect(h.walkFigure!.shown).toBe(1);
  });

  it('changed while still gliding in, it lands in the new place', async () => {
    const { h } = await house();
    h.walk('living');
    await dressed();
    advance(300);
    h.setWalkCamera('first');
    settle();
    const p = h.walkSpot!.pos;
    expect(camera().position.toArray()).toEqual([p[0], WALK.eye, p[1]]);
    expect(camera().fov).toBeCloseTo(WALK.fov, 2);
    // Before walking in at all, it is just remembered.
    h.leaveWalk();
    settle();
    h.setWalkCamera('third');
    expect(h.walkFigure).toBeNull();
    h.walk('living');
    settle();
    expect(h.walkFigure!.arm).toBeGreaterThan(1.5);
  });
});

describe('no frames while nothing moves', () => {
  it('stands perfectly still from behind; after a walk it comes to rest within two seconds', async () => {
    const { h } = await walking([-3, -0.1], EAST);
    const n = h.frames;
    advance(3000);
    expect(h.frames).toBe(n);
    key('KeyW');
    advance(400);
    expect(h.walkFigure!.anim).toBe('walk');
    expect(h.walkFigure!.speed).toBeGreaterThan(1);
    key('KeyW', 'keyup');
    expect(settle()).toBeLessThan(2000);
    expect(h.walkFigure).toMatchObject({ anim: 'idle', speed: 0, still: true });
    const m = h.frames;
    advance(3000);
    expect(h.frames).toBe(m);
  });

  it('a slow machine walks as far as a fast one', async () => {
    const far = async (ms: number) => {
      const { h } = await walking([-3, -0.1], EAST);
      key('KeyW');
      frame(ms); // the first frame starts the clock
      for (let t = 0; t < 960; t += ms) frame(ms);
      const x = h.walkSpot!.pos[0];
      key('KeyW', 'keyup');
      settle();
      return x + 3;
    };
    const slow = await far(48), fast = await far(8);
    expect(fast).toBeGreaterThan(1);
    expect(Math.abs(slow - fast)).toBeLessThan(0.02);
  });
});

describe('what the dot and a tap reach', () => {
  it('your own figure is not in the way: a tap on your head reaches the lamp it hides', async () => {
    const { h, canvas } = await walking([-3, -0.1], EAST, -0.07);
    const chosen: unknown[] = [];
    h.on('select', (e) => chosen.push(e));
    // Turn until your head is right in front of the lamp's shade.
    const f = h.walkFigure!, far = -0.9 + 3;
    h.look(Math.atan2(f.side, f.arm) / WALK.lookPerPx, 0);
    settle();
    const shade = onScreen([LAMP.position[0], 1.45, LAMP.position[2]]), head = onScreen([-3, 1.62, -0.1]);
    expect(far).toBeGreaterThan(2);
    expect(Math.hypot(shade.x - head.x, shade.y - head.y)).toBeLessThan(45); // a head is some 90 px wide here
    tap(canvas, shade.x, shade.y);
    expect(chosen).toEqual([{ kind: 'fixture', id: LAMP.id }]);
  });

  it('what stands between the camera and you is passed over; ahead of you it is not', async () => {
    const room: HomeLayout = {
      version: 1, name: 't', placeholder: false,
      rooms: [{ id: 'living', name: 'A', archetype: 'living_room', polygon: [[0, 0], [6, 0], [6, 6], [0, 6]] }],
      walls: [{ a: [0, 0], b: [6, 0] }, { a: [6, 0], b: [6, 6] }, { a: [6, 6], b: [0, 6] }, { a: [0, 6], b: [0, 0] }],
      fixtures: [{ id: 'low', kind: 'table_lamp', roomId: 'living', position: [3, 0.8, 3.6] }],
      furniture: [{ id: 't', kind: 'side_table', roomId: 'living', position: [3, 0, 3.6], size: [0.4, 0.8, 0.4] }],
    } as unknown as HomeLayout;
    const { h, canvas } = await walking([3, 3], NORTH, THIRD.pitch, { layout: room });
    const chosen: unknown[] = [];
    h.on('select', (e) => chosen.push(e));
    const eye = h.walkFigure!.eye;
    expect(h.walkFigure!.arm).toBeGreaterThan(1.8);
    expect(eye[2]).toBeGreaterThan(4.6); // the lamp is between
    const lamp: [number, number, number] = [3, 1.1, 3.6];
    let p = onScreen(lamp);
    expect(p.y).toBeLessThan(H); // in the picture
    tap(canvas, p.x, p.y);
    expect(chosen).toEqual([]);
    h.placeForTests([3, 2.2], SOUTH, THIRD.pitch);
    settle();
    p = onScreen(lamp);
    tap(canvas, p.x, p.y);
    expect(chosen).toEqual([{ kind: 'fixture', id: 'low' }]);
  });

  it('a wall on your side is measured where you tap it; its far side, which only the camera sees, is not', async () => {
    const { h, canvas } = await walking([-3.2, -0.1], WEST);
    const walls: { wallIndex: number; at: [number, number] }[] = [];
    h.on('wall', (e) => walls.push(e));
    const p = onScreen([-5.1, 1.9, -0.6]); // between the television and the window
    tap(canvas, p.x, p.y);
    expect(walls).toHaveLength(1);
    expect(layout.walls[walls[0]!.wallIndex]).toMatchObject({ a: [-5.2, 3.8], b: [-5.2, -3.8] });
    expect(walls[0]!.at[0]).toBeCloseTo(-5.1, 1);
    expect(walls[0]!.at[1]).toBeCloseTo(-0.6, 1);
    // Just inside the bathroom, looking in: the camera is still out in the hall, and sees the hall side of the wall you came through.
    const hallSide: [number, number, number] = [2.3, 1.2, 0.74];
    h.placeForTests([2.8, 0.95], SOUTH, 0);
    settle();
    expect(camera().position.z).toBeLessThan(0.7);
    const q = onScreen(hallSide);
    expect(q.x).toBeGreaterThan(0);
    expect(q.x).toBeLessThan(W);
    tap(canvas, q.x, q.y);
    expect(walls).toHaveLength(1);
    // From the hall it is yours to measure.
    h.placeForTests([2.9, 0.2], SOUTH, 0);
    settle();
    const r = onScreen(hallSide);
    tap(canvas, r.x, r.y);
    expect(walls).toHaveLength(2);
    expect(layout.walls[walls[1]!.wallIndex]).toMatchObject({ a: [0.6, 0.8], b: [3.8, 0.8] });
  });
});

describe('the figure and the sun', () => {
  /** The sample home with a wide window low in the west, so a broad patch of evening sun lies on open floor. */
  const layout: HomeLayout = { ...demo as unknown as HomeLayout, walls: (demo as unknown as HomeLayout).walls.map((w) => ({ ...w, ...(w.openings ? { openings: w.openings.map((o) => (o.id === 'win-10' ? { ...o, at: 5.4, width: 1.6 } : o)) } : {}) })) };
  /** Toward the sun as the engine draws it while you walk: a mood's own then comes in at the windows of the room you walked into (docs/LIVE-SUN.md "The moods"). */
  let sun: Vec3 = [0, 1, 0];
  const lit = (p: readonly [number, number]) => inSun(layout, [...p], sun);
  async function findSun() {
    const { h } = await walking([-2, -1.6], WEST, THIRD.pitch, { timeOfDay: 'sunset', layout });
    settle();
    const s = renders.at(-1)!.scene.children.find((o): o is THREE.DirectionalLight => (o as THREE.DirectionalLight).isDirectionalLight && o.castShadow)!;
    sun = s.position.clone().sub(s.target.position).normalize().toArray() as Vec3;
    h.dispose();
  }
  /** Walks sideways (left) from a place, and says for every drawn frame whether you stood in the sun and the shadow was drawn again. */
  async function walkLeft(at: [number, number], timeOfDay: TimeOfDay, camera: WalkCamera = 'third') {
    const { h } = await walking(at, WEST, THIRD.pitch, { timeOfDay, walkCamera: camera, layout });
    const out: { lit: boolean; shadow: boolean }[] = [];
    key('KeyA');
    for (let i = 0; i < 90; i++) {
      const n = renders.length;
      frame();
      if (renders.length > n) out.push({ lit: lit(h.walkSpot!.pos), shadow: renders.at(-1)!.shadow });
    }
    key('KeyA', 'keyup');
    settle();
    return out;
  }

  it('its shadow is drawn again while it walks through the light from a window, and no longer than that', async () => {
    // The low sun comes in by a window: from the patch of light out into the shade, with nothing in the way.
    await findSun();
    const ground = walkWorld(layout), path = [0, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4];
    let at: [number, number] | null = null;
    for (let x = -4.8; x < 0.4 && !at; x += 0.1) for (let z = -3.4; z < -0.8 && !at; z += 0.1) {
      if (lit([x, z]) && lit([x, z + 0.4]) && !lit([x, z + 1]) && path.every((d) => isFree(ground, [x, z + d]))) at = [x, z];
    }
    expect(at).not.toBeNull();
    const frames = await walkLeft(at!, 'sunset');
    const inIt = frames.filter((f) => f.lit), out = frames.filter((f) => !f.lit);
    expect(inIt.length).toBeGreaterThan(5);
    expect(out.length).toBeGreaterThan(5);
    expect(inIt.slice(2).every((f) => f.shadow)).toBe(true);
    expect(out.filter((f) => f.shadow).length).toBeLessThanOrEqual(1); // the frame it steps out
  });

  it('standing in the sun it is there once, then costs nothing; through your own eyes there is none to draw', async () => {
    const frames = await walkLeft([-3, -0.6], 'sunset', 'first');
    expect(frames.length).toBeGreaterThan(20);
    expect(frames.some((f) => f.shadow)).toBe(false);
  });
});

describe('the doors out of the home', () => {
  it('are shut while you walk, and only then: a door you see, that keeps the sun out and is never in the way of a tap', async () => {
    const { h } = await house();
    const shut = () => renders.at(-1)!.scene.getObjectByName('shut-doors');
    expect(shut()).toBeUndefined();
    h.walk('hall');
    settle();
    const g = shut()!;
    let seen = true;
    g.traverseAncestors((o) => { seen &&= o.visible; });
    expect(seen).toBe(true);
    // One door, the front door (x 5.2, z 1.6 to 2.6), from the floor up to its head.
    const box = new THREE.Box3().setFromObject(g);
    expect([box.min.x, box.max.x].map((v) => Math.abs(v - 5.2) < 0.1)).toEqual([true, true]);
    [[box.min.z, 1.6], [box.max.z, 2.6], [box.min.y, 0], [box.max.y, 2.1]].forEach(([is, be]) => expect(is).toBeCloseTo(be!, 6));
    const parts: THREE.Mesh[] = [];
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o as THREE.Mesh); });
    expect(parts.every((m) => m.castShadow)).toBe(true);
    expect(new THREE.Raycaster(new THREE.Vector3(4, 1, 2.1), new THREE.Vector3(1, 0, 0)).intersectObject(g, true)).toEqual([]);
    // The plan changes under your feet: a room beyond it, and the door is open.
    h.setLayout({ ...layout, rooms: [...layout.rooms, { id: 'stairs', name: 'Stairs', archetype: 'other', polygon: [[5.3, 1], [7, 1], [7, 3], [5.3, 3]] }], walls: [...layout.walls] });
    settle();
    expect(shut()!.children).toHaveLength(0);
    h.leaveWalk();
    settle();
    expect(shut()).toBeUndefined();
  });
});

describe('Reduce Motion', () => {
  it('walking in, changing over and leaving are cuts; you still walk', async () => {
    reduce = true;
    const { h } = await house();
    h.walk('living');
    await dressed();
    expect(settle()).toBeLessThan(100);
    expect(h.walkFigure).toMatchObject({ shown: 1, still: true });
    key('KeyV');
    expect(settle()).toBeLessThan(100);
    const p = h.walkSpot!.pos;
    expect(camera().position.toArray()).toEqual([p[0], WALK.eye, p[1]]);
    key('KeyV');
    expect(settle()).toBeLessThan(100);
    expect(h.walkFigure!.arm).toBeGreaterThan(1.5);
    h.placeForTests([-3, -0.1], EAST, THIRD.pitch);
    settle();
    key('KeyW');
    advance(400);
    expect(h.walkFigure!.speed).toBeCloseTo(WALK.speed);
    key('KeyW', 'keyup');
    expect(settle()).toBeLessThan(100);
    expect(h.walkSpot!.pos[0]).toBeGreaterThan(-2.6);
    h.leaveWalk();
    expect(settle()).toBeLessThan(100);
    expect(figure().visible).toBe(false);
  });

  it('the first time, when the figure can only be drawn a moment after you stand there, it is there at once as well: it never comes grain by grain', async () => {
    reduce = true;
    const { h } = await house();
    h.walk('living');
    settle();
    expect(h.walkFigure).toMatchObject({ shown: 0, still: true });
    const n = renders.length;
    await dressed();
    settle();
    expect(h.walkFigure!.shown).toBe(1);
    expect(renders.length - n).toBeLessThanOrEqual(2);
  });
});

describe('in and out', () => {
  it('walking, the picture starts nearer to the camera (it stands close to walls), and until the glide out has left the wall; else as on Home', async () => {
    const { h } = await house();
    /** How far in front of the camera the picture starts, as the graphics chip gets it. */
    const starts = () => { const e = camera().projectionMatrix.elements; return e[14]! / (e[10]! - 1); };
    settle();
    const home = starts();
    // On Home it stands well off: the picture starts further out with the distance, so a tile and the plaster under it never fight for a pixel.
    expect(home).toBeGreaterThan(NEAR);
    expect(home).toBeLessThanOrEqual(nearFor(1000));
    h.walk('living');
    await dressed();
    settle();
    expect(starts()).toBeCloseTo(THIRD.near, 4);
    h.leaveWalk();
    frame();
    expect(starts()).toBeCloseTo(THIRD.near, 4);
    settle();
    expect(starts()).toBeGreaterThan(NEAR); // the room you left, seen from less far off than the whole home
    expect(starts()).toBeLessThanOrEqual(home);
    // A room shown on Home cuts the glide short.
    h.walk('living');
    settle();
    h.leaveWalk();
    frame();
    h.tour.start({ top: 120, right: 440, bottom: 120, left: 440 }, { fill: false, endAt: 'home' });
    frame();
    frame();
    expect(starts()).toBeCloseTo(NEAR, 4); // still close to the rooms, and no longer as near as walking
  });

  it('the camera comes in and goes out over the walls, never through one: every room, also when you change eyes on the way in', async () => {
    const { h } = await house();
    const solid = cameraWorld(layout).solid;
    const through = () => {
      const p = camera().position;
      return solid.some((b) => {
        const x = p.x - b.c[0], z = p.z - b.c[1];
        return p.y > b.y0 && p.y < b.y1 && Math.abs(x * b.cos - z * b.sin) < b.hw && Math.abs(x * b.sin + z * b.cos) < b.hd;
      });
    };
    let n = 0;
    const watch = (what: string, ms = Infinity) => { for (let t = 0; t < ms && raf.length; t += 16) { frame(); n++; expect(through(), what).toBe(false); } };
    for (const { id } of layout.rooms) for (const v of [false, true]) {
      expect(h.walk(id)).toBe(true);
      if (v) { watch(`into ${id}`, 450); key('KeyV'); }
      watch(`into ${id}`);
      h.leaveWalk();
      watch(`out of ${id}`);
    }
    expect(n).toBeGreaterThan(1000);
  });

  it('every room opens with a view of you: the camera has room behind you there', async () => {
    const { h } = await house();
    for (const { id } of layout.rooms) {
      h.walk(id);
      settle();
      expect(h.walkFigure!.arm, id).toBeGreaterThan(1.2);
      expect(h.walkSpot!.roomId, id).toBe(id);
      h.leaveWalk();
      settle();
    }
  });

  it('leaving takes the figure away with the camera on its way back, and nothing more is drawn', async () => {
    const { h } = await walking([-3, -0.1], EAST);
    h.leaveWalk();
    expect(h.walkFigure).toBeNull();
    advance(300);
    expect(figure().visible).toBe(false);
    settle();
    const n = h.frames;
    advance(1000);
    expect(h.frames).toBe(n);
  });

  it('a room shown on Home right after a walk: nobody stands in its picture, and the glide out does not take the camera back later', async () => {
    const show = (h: House) => h.tour.start({ top: 120, right: 440, bottom: 120, left: 440 }, { fill: false, endAt: 'home' });
    const { h } = await walking([-3, -0.1], EAST);
    h.leaveWalk();
    frame();
    show(h);
    frame();
    expect(figure().visible).toBe(false);
    settle();
    h.tour.end();
    settle();
    const at = camera().position.clone();
    const other = await house(); // where nobody ever walked
    show(other.h);
    settle();
    other.h.tour.end();
    settle();
    expect(camera().position.distanceTo(at)).toBeLessThan(1e-6);
  });

  it('a plan that changes under your feet moves you out of the new thing, the camera with you', async () => {
    const { h } = await walking([-3, -0.1], EAST);
    h.setLayout({ ...layout, furniture: [...layout.furniture, { id: 'new', kind: 'bookshelf', roomId: 'living', position: [-3.1, 0, -0.1], size: [0.8, 2, 0.8] } as HomeLayout['furniture'][number]] });
    settle();
    const { pos, eye } = h.walkFigure!;
    expect(Math.max(Math.abs(pos[0] + 3.1), Math.abs(pos[1] + 0.1))).toBeGreaterThanOrEqual(0.4 + WALK.radius - 1e-3);
    expect(Math.abs(eye[0] + 3.1) < 0.4 && Math.abs(eye[2] + 0.1) < 0.4).toBe(false);
    expect(camera().position.toArray()).toEqual(eye);
  });

  it('a wall that comes past you takes you and the camera along in one cut: you are never left outside your room', async () => {
    const { h } = await walking([-4.8, 0.1], EAST);
    const pull = (p: [number, number]): [number, number] => [p[0] < -3.5 ? p[0] + 1.2 : p[0], p[1]];
    h.setLayout({
      ...layout,
      walls: layout.walls.map((w) => ({ ...w, a: pull(w.a), b: pull(w.b) })),
      rooms: layout.rooms.map((r) => ({ ...r, polygon: r.polygon.map(pull) })),
    });
    frame();
    const { pos, eye } = h.walkFigure!;
    expect(pos[0]).toBeGreaterThan(-4 + WALK.radius);
    expect(pos[0]).toBeLessThan(-3.4);
    expect(h.walkSpot!.roomId).toBe('living');
    expect(eye[0]).toBeGreaterThan(-3.9); // the first picture already is from inside
    settle();
    expect(h.walkFigure!.pos).toEqual(pos);
  });

  it('keys held while the camera still glides in count from the moment you stand there; let go before, they do not', async () => {
    const { h } = await house();
    h.walk('living');
    await dressed();
    advance(300);
    const from = h.walkSpot!.pos;
    key('KeyW'); key('ShiftLeft');
    advance(300);
    expect(h.walkSpot!.pos).toEqual(from); // not before the camera is with you
    advance(900);
    expect(h.walkFigure!.anim).toBe('run');
    expect(h.walkFigure!.speed).toBeGreaterThan(2);
    key('KeyW', 'keyup'); key('ShiftLeft', 'keyup');
    settle();
    h.leaveWalk();
    settle();
    h.walk('living');
    advance(300);
    key('KeyW');
    advance(200);
    key('KeyW', 'keyup');
    settle();
    expect(h.walkSpot!.pos).toEqual(from);
  });

  it('gives the figure back to the GPU when the view goes', async () => {
    const { h } = await walking([-3, -0.1], EAST);
    const gone = vi.fn();
    let parts = 0;
    figure().traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { parts++; m.geometry.addEventListener('dispose', gone); (m.material as THREE.Material).addEventListener('dispose', gone); } });
    expect(parts).toBeGreaterThan(5);
    made.splice(made.indexOf(h), 1);
    h.dispose();
    expect(gone.mock.calls.length).toBeGreaterThanOrEqual(parts * 2);
  });

  it('looks north and south as well: the camera never leaves the home’s rooms behind you', async () => {
    const { h } = await walking([-3, -2.5], NORTH);
    expect(camera().position.z).toBeGreaterThan(h.walkSpot!.pos[1]);
  });
});

describe('lamps within reach', () => {
  const HUE = layout.fixtures.flatMap((f) => (f.hueLightId ? [f.hueLightId] : []));
  const home = (over: Partial<ReturnType<typeof light>> = {}, of: string | undefined = LAMP.hueLightId) => hueHome(HUE.map((id) => light(id, id === of ? over : {})));
  type Said = { aims: { fixtureId: string | null; near?: boolean }[]; picked: string[] };
  async function beside(at: [number, number], yaw: number, state = home(), o: Parameters<typeof house>[0] = {}) {
    const w = await walking([-3, -0.1], WEST, THIRD.pitch, o), said: Said = { aims: [], picked: [] };
    w.h.setState(state, new Set());
    settle();
    w.h.on('aim', (e) => said.aims.push(e));
    w.h.on('select', (e) => { if (e.kind === 'fixture') said.picked.push(e.id!); });
    w.h.placeForTests(at, yaw, THIRD.pitch);
    settle();
    return { ...w, said };
  }
  const BY: [number, number] = [LAMP.position[0] - 0.65, LAMP.position[2]];
  const yawOf = (h: House) => h.walkSpot!.yaw;

  it('walking up to one puts a line round it and says so, once; walking away takes it off; then nothing is drawn', async () => {
    const { h, said } = await beside(BY, EAST);
    expect(said.aims.at(-1)).toEqual({ fixtureId: LAMP.id, near: true });
    expect(said.aims).toHaveLength(1);
    expect(h.walkFigure!.outline).toBe(1);
    h.placeForTests([-3, -0.1], WEST, THIRD.pitch);
    settle();
    expect([said.aims.at(-1), h.walkFigure!.outline]).toEqual([{ fixtureId: null }, 0]);
    expect(raf).toHaveLength(0);
  });
  it('E switches it, once however long it is held, and your hand goes there; it does not turn you', async () => {
    const { h, said } = await beside(BY, EAST), yaw = yawOf(h);
    key('KeyE');
    for (let i = 0; i < 6; i++) { key('KeyE', 'keydown', { repeat: true }); frame(); }
    expect(said.picked).toEqual([LAMP.id]);
    expect(raf.length).toBeGreaterThan(0); // the hand is on its way
    key('KeyE', 'keyup');
    expect(settle()).toBeLessThan(1000);
    expect(yawOf(h)).toBe(yaw);
    key('KeyE'); key('KeyE', 'keyup'); key('Enter'); h.walkUse();
    expect(said.picked).toHaveLength(4);
    settle();
  });
  it('with no lamp near, E turns you to the right as it always did; one you come to on the way is not switched', async () => {
    const { h, said } = await beside([-1.6, -0.12], 0.9);
    expect(h.walkFigure!.outline).toBe(0);
    const yaw = yawOf(h);
    key('KeyE');
    advance(1500);
    for (let i = 0; i < 3; i++) key('KeyE', 'keydown', { repeat: true });
    expect(yaw - yawOf(h)).toBeGreaterThan(1.5);
    expect(said.aims.some((a) => a.fixtureId === LAMP.id)).toBe(true);
    expect(said.picked).toEqual([]);
    key('KeyE', 'keyup');
    settle();
  });
  it('one that Hue can’t reach is named and pressed all the same, so the app can say so; your hand stays down', async () => {
    const { h, said } = await beside(BY, EAST, home({ reachable: false }));
    expect([said.aims.at(-1)?.fixtureId, h.walkFigure!.outline]).toEqual([LAMP.id, 1]);
    key('KeyE');
    expect(said.picked).toEqual([LAMP.id]);
    expect(settle()).toBeLessThan(100);
  });
  it('a lamp with no Hue light behind it has no line, and E only turns you', async () => {
    const { h, said } = await beside(BY, EAST, hueHome([])), yaw = yawOf(h);
    expect([said.aims, h.walkFigure!.outline]).toEqual([[], 0]);
    key('KeyE');
    advance(300);
    key('KeyE', 'keyup');
    settle();
    expect([said.picked, yaw - yawOf(h) > 0.3]).toEqual([[], true]);
  });
  it('a finger need not hit it: a tap just beside it will do, one further off is the wall behind', async () => {
    const { h, said, canvas } = await beside([-3, -0.1], EAST), walls: number[] = [];
    h.on('wall', (e) => walls.push(e.wallIndex));
    const x = onScreen([LAMP.position[0], 1.45, LAMP.position[2]]).x;
    let edge = 0;
    const y = onScreen([LAMP.position[0], 1.45, LAMP.position[2]]).y;
    for (let d = 0; d < 200 && !edge; d += 4) { said.picked.length = 0; tap(canvas, x + d, y); settle(); if (!said.picked.includes(LAMP.id)) edge = d; }
    said.picked.length = 0;
    tap(canvas, x + edge - 8, y);
    expect(said.picked).toEqual([LAMP.id]);
    settle();
    tap(canvas, x + edge + 30, y);
    expect(said.picked).toEqual([LAMP.id]);
  });
});

describe('a stick that looks round, and your steps', () => {
  it('turns the view as fast as it is pushed, stops at the top, and stops drawing when it is let go', async () => {
    const { h } = await walking([-3, -0.1], EAST);
    h.walkInput({ forward: 0, right: 0, look: [1, 0.5] });
    const yaw = h.walkSpot!.yaw, pitch = h.walkSpot!.pitch;
    advance(1000);
    expect(h.walkSpot!.yaw - yaw).toBeCloseTo(1, 1);
    expect(h.walkSpot!.pitch - pitch).toBeCloseTo(0.5, 1);
    h.walkInput({ forward: 0, right: 0, look: [0, 5] });
    advance(1000);
    const top = h.walkSpot!.pitch;
    advance(200);
    expect(h.walkSpot!.pitch).toBe(top);
    h.walkInput({ forward: 0, right: 0 });
    settle();
    expect(h.walkSpot!.pitch).toBe(top);
    h.walkLevel();
    settle();
    expect(h.walkSpot!.pitch).toBeCloseTo(THIRD.pitch, 6);
  });
  it('each foot that comes down is told, with the floor under it, and whether you run', async () => {
    const { h } = await walking([-4.2, -0.1], EAST), steps: { floor: string; run: boolean; left: boolean }[] = [];
    h.on('step', (e) => steps.push(e));
    key('KeyW');
    advance(1100);
    const walked = steps.splice(0);
    key('ShiftLeft');
    advance(700);
    key('ShiftLeft', 'keyup'); key('KeyW', 'keyup');
    settle();
    expect(walked.length).toBeGreaterThanOrEqual(2);
    expect(walked.every((s, i) => !s.run && s.floor === (layout.rooms.find((r) => r.id === 'living')!.floor ?? 'wood') && (!i || s.left !== walked[i - 1]!.left))).toBe(true);
    expect(steps.some((s) => s.run)).toBe(true);
  });
});

describe('walls that open for the camera behind you', () => {
  it('with your back to a wall you still see yourself from two metres; the wall is open, and shut again when you go on; at rest nothing is drawn', async () => {
    const { h } = await walking([-3, 0.1], NORTH, THIRD.pitch, { walkWalls: 'open' });
    const f = h.walkFigure!;
    expect(f.arm).toBeGreaterThan(1.8);
    expect(f.open.walls.length).toBeGreaterThan(0);
    expect(f.shown).toBe(1);
    expect(raf).toHaveLength(0);
    h.placeForTests([-2.9, 0], SOUTH, THIRD.pitch);
    settle();
    expect(h.walkFigure!.open.walls).toEqual([]);
  });
  it('set to stop the camera instead, they do at once; and back', async () => {
    const { h } = await walking([-3, 0.1], NORTH, THIRD.pitch, { walkWalls: 'open' });
    h.setWalkWalls('solid');
    settle();
    expect(h.walkWalls).toBe('solid');
    expect(h.walkFigure!.arm).toBeLessThan(1);
    expect(h.walkFigure!.open).toEqual({ walls: [], things: [] });
    h.setWalkWalls('open');
    settle();
    expect(h.walkFigure!.arm).toBeGreaterThan(1.8);
  });
  it('with Reduce Motion changing eyes is one picture, open walls or not', async () => {
    reduce = true;
    const { h } = await walking([-3, 0.1], NORTH, THIRD.pitch, { walkWalls: 'open' });
    expect(h.walkFigure!.open.walls.length).toBeGreaterThan(0);
    for (const [camera, open] of [['first', false], ['third', true]] as const) {
      const n = renders.length;
      h.setWalkCamera(camera);
      settle();
      expect(renders.length - n, camera).toBeLessThanOrEqual(2);
      expect(h.walkFigure!.open.walls.length > 0).toBe(open);
    }
  });
  it('leaving shuts them all: the home is as it was', async () => {
    const { h } = await walking([-3, 0.1], NORTH, THIRD.pitch, { walkWalls: 'open' });
    const meshes = () => { const all: string[] = []; renders.at(-1)!.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.parent?.userData.wall) all.push(`${m.visible} ${(m.material as THREE.Material).uuid}`); }); return all; };
    h.leaveWalk();
    settle();
    const after = meshes(), { h: other } = await house({ walkWalls: 'open' });
    expect(other.walking).toBe(false);
    expect(after.length).toBeGreaterThan(10);
    expect(new Set(after.map((m) => m.split(' ')[0]))).toEqual(new Set(['true']));
  });
});
