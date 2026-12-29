/**
 * Walking outside in the whole engine (docs/WALK.md "Outside"): when it can be done, the way out onto the street and back,
 * your feet on the ground there, and nothing drawn while you stand. jsdom has no WebGL: a stand-in draws.
 */
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineEvents, House } from '../src/engine';
import { demoStreet } from '../src/engine/street/demo';
import { planToEnu } from '../src/lib/building';
import { KERB_M } from '../src/lib/street-sizes';
import { groundAt, readStreet } from '../src/lib/street-spec';
import { demoHomeLayout } from '../src/providers/demo';
import { serveShipped } from './street-files';

const scenes: THREE.Scene[] = [];
vi.mock('three', async (importOriginal) => {
  const real = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap = { enabled: false, type: real.PCFShadowMap as number, autoUpdate: true, needsUpdate: false };
    outputColorSpace = ''; toneMapping = 0; toneMappingExposure = 1; autoClear = true;
    getRenderTarget() { return null; } setRenderTarget() {} clear() {}
    private scissor = false;
    setPixelRatio() {} getPixelRatio() { return 1; } setClearColor() {} setSize() {} dispose() {}
    compile() { return new Set<THREE.Material>(); }
    getScissorTest() { return this.scissor; } setScissorTest(on: boolean) { this.scissor = on; } getScissor(v: THREE.Vector4) { return v; } setScissor() {}
    render(scene: THREE.Scene) { if (!this.scissor) scenes.push(scene); this.shadowMap.needsUpdate = false; }
  }
  return { ...real, WebGLRenderer: FakeRenderer };
});
/** The shaders of the first picture: built at once, unless a test holds them back. */
let shaders: Promise<void> | null = null;
vi.mock('../src/engine/compile-wait', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/engine/compile-wait')>();
  // (The first picture's are those of the whole scene, asked for with a patience; a street's are built as ever.)
  return { ...real, compileAndWait: (...args: Parameters<typeof real.compileAndWait>) => (shaders && args.length > 5 ? shaders.then(() => real.compileAndWait(...args)) : real.compileAndWait(...args)) };
});
const { createHouse } = await import('../src/engine');

let now = 1000, queue: FrameRequestCallback[] = [];
const frame = (ms = 16) => { now += ms; const q = queue; queue = []; for (const cb of q) cb(now); };
const settle = (limit = 1500) => { for (let i = 0; i < limit && queue.length; i++) frame(); };
beforeAll(() => { const c = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' }; HTMLCanvasElement.prototype.getContext = ((kind: string) => (kind === '2d' ? c : null)) as never; });
beforeEach(() => {
  scenes.length = 0; queue = []; serveShipped();
  vi.spyOn(performance, 'now').mockImplementation(() => now); vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { queue.push(cb); return queue.length; }); vi.stubGlobal('cancelAnimationFrame', () => { queue = []; });
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const spec = readStreet(demoStreet()).spec;
const LIMIT = 150_000;

/** The demo home in the Outside view or at home, and what it said. */
async function house(startView: 'home' | 'building') {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 1512 }); Object.defineProperty(el, 'clientHeight', { value: 982 });
  const h = await createHouse(el, { layout: demoHomeLayout(), timeOfDay: 'afternoon', startView });
  const said: { walk: EngineEvents['walk'][]; outside: boolean[]; step: EngineEvents['step'][]; other: string[] } = { walk: [], outside: [], step: [], other: [] };
  h.on('walk', (e) => said.walk.push(e));
  h.on('outside', (e) => said.outside.push(e.ready));
  h.on('step', (e) => said.step.push(e));
  h.on('aim', () => said.other.push('aim'));
  h.on('wall', () => said.other.push('wall'));
  settle();
  return { h, said };
}
const stands = async (h: House) => { await vi.waitFor(() => { settle(); expect(h.street.on && !h.street.making).toBe(true); }, { timeout: 60_000 }); settle(); };
async function outside() {
  const it = await house('building');
  it.h.setStreet(spec); await stands(it.h);
  expect(it.h.walkOutside('touch')).toBe(true);
  // The person comes in from his file a moment later.
  await vi.waitFor(() => { settle(); expect(it.h.walkFigure?.shown).toBe(1); expect(it.h.drawing).toBe(false); }, { timeout: 60_000 });
  return it;
}
const last = () => scenes.at(-1)!;
const rig = () => last().getObjectByName('walk')!;
/** The scene y of the street under a spot on the plan, from where the street stands in the scene. */
function streetHeight([x, z]: readonly [number, number]) {
  const street = last().getObjectByName('street')!, host = street.position;
  const [e, n] = planToEnu([x, z], (-street.rotation.y * 180) / Math.PI, [host.x, host.z]);
  return [host.y + groundAt(spec.ground, e, n), host.y + groundAt(spec.ground, e, n) + KERB_M];
}
const key = (type: 'keydown' | 'keyup', code: string) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code }));
/** Holds a key for so many frames. */
function hold(code: string, frames: number) { key('keydown', code); for (let i = 0; i < frames; i++) frame(); key('keyup', code); settle(); }
const far = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

describe('walking outside in the engine', () => {
  it('can be done in the Outside view once the street stands, and says so once', async () => {
    const { h, said } = await house('home');
    h.setStreet(spec); await stands(h);
    expect(h.outsideReady).toBe(false); expect(h.walkOutside()).toBe(false); expect(said.outside).toEqual([]);
    h.showBuilding(); settle(); await stands(h);
    expect(h.outsideReady).toBe(true); expect(said.outside).toEqual([true]);
    h.setStreet(null); settle();
    expect(h.outsideReady).toBe(false); expect(h.walkOutside()).toBe(false); expect(said.outside).toEqual([true, false]);
    h.dispose();
  }, LIMIT);

  it('goes in to a room pressed while you are out, and does not scope the Outside view to it', async () => {
    const { h, said } = await outside();
    const room = demoHomeLayout().rooms.find((r) => r.archetype === 'living_room')!.id;
    h.focusRoom(room); settle();
    expect(h.walking).toBe(false); expect(h.view).toBe('home');
    expect(said.walk.at(-1)).toEqual({ on: false, roomId: null, outside: true });
    h.dispose();
  }, LIMIT);

  it('puts you on the street, walks with the keys on the ground there, and draws nothing while you stand', async () => {
    const { h, said } = await outside();
    expect(h.walking).toBe(true); expect(h.view).toBe('building'); expect(h.outsideReady).toBe(false); expect(said.outside).toEqual([true, false]);
    expect(said.walk).toEqual([{ on: true, roomId: null, outside: true }]);
    expect(h.walkSpot).toMatchObject({ roomId: null, outside: true });
    expect(queue).toHaveLength(0);
    const from = h.walkSpot!.pos;
    // Back from the door, and to a side: one of the ways is open.
    hold('KeyS', 40); hold('KeyA', 40);
    const to = h.walkSpot!.pos;
    expect(far(from, to)).toBeGreaterThan(0.5);
    expect(said.step.length).toBeGreaterThan(0); expect(said.step.every((s) => s.floor === 'stone')).toBe(true);
    const feet = rig().position.y;
    expect(streetHeight(to).some((y) => Math.abs(y - feet) < 0.01)).toBe(true);
    expect(last().getObjectByName('street-host')!.visible).toBe(true);
    const n = h.frames; await new Promise((r) => setTimeout(r, 120)); settle(); expect(h.frames - n).toBeLessThanOrEqual(1); expect(queue).toHaveLength(0);
    // Nothing is pressed out here, and the ways in and out of the building do nothing.
    expect(h.walkOutside()).toBe(false); h.walkUse(); h.walkMeasure(); h.goInside(); h.showBuilding(); settle();
    expect(h.walk(demoHomeLayout().rooms[0]!.id)).toBe(false);
    expect(h.view).toBe('building'); expect(h.walking).toBe(true); expect(said.other).toEqual([]);
    h.dispose();
  }, LIMIT);

  it('keeps you out of walls when a test puts you somewhere, and changes eyes with V', async () => {
    const { h } = await outside();
    const at = h.walkSpot!.pos;
    h.placeForTests([at[0], at[1]], 1, 0); settle();
    expect(far(h.walkSpot!.pos, at)).toBeLessThan(0.1); expect(h.walkSpot!.yaw).toBeCloseTo(1); expect(h.walkSpot!.outside).toBe(true);
    expect(streetHeight(at).some((y) => Math.abs(y - rig().position.y) < 0.01)).toBe(true);
    key('keydown', 'KeyV'); settle();
    expect(h.walkCamera).toBe('first'); expect(h.walking).toBe(true);
    h.dispose();
  }, LIMIT);

  it('leaves to the Outside view, and walking indoors is as before', async () => {
    const { h, said } = await outside();
    h.leaveWalk(); settle();
    expect(h.walking).toBe(false); expect(h.walkSpot).toBeNull(); expect(h.view).toBe('building');
    expect(said.walk.at(-1)).toEqual({ on: false, roomId: null, outside: true });
    expect(h.outsideReady).toBe(true); expect(rig().position.y).toBe(0); expect(rig().visible).toBe(false);
    h.goInside(); settle();
    const room = demoHomeLayout().rooms.find((r) => r.archetype === 'living_room')!.id;
    expect(h.walk(room, undefined, 'touch')).toBe(true); settle();
    expect(h.walkSpot).toMatchObject({ roomId: room }); expect(h.walkSpot!.outside).toBeUndefined(); expect(rig().position.y).toBe(0);
    expect(said.walk.at(-1)).toEqual({ on: true, roomId: room });
    h.dispose();
  }, LIMIT);

  it.each([
    ['the street goes', (h: House) => h.setStreet(null), 'building'],
    ['the home is arranged', (h: House) => h.setEditMode(true), 'home'],
    ['the view is reset', (h: House) => h.resetView(), 'building'],
    ['the tour starts', (h: House) => h.tour.start({ top: 0, right: 0, bottom: 0, left: 0 }), 'building'],
    ['the building goes', (h: House) => { const { building: _gone, ...bare } = demoHomeLayout(); void _gone; h.setLayout(bare as ReturnType<typeof demoHomeLayout>); }, 'home'],
  ] as const)('is over at once when %s', async (_, happen, view) => {
    const { h, said } = await outside();
    happen(h); settle();
    expect(h.walking).toBe(false); expect(h.view).toBe(view);
    expect(said.walk.at(-1)).toEqual({ on: false, roomId: null, outside: true });
    h.dispose();
  }, LIMIT);
});

describe('before the first picture is ready', () => {
  it('cannot be done: there would be no street, no cars and nobody to see', async () => {
    // As on a graphics card, whose shaders are built before the first picture: held back here until the test says.
    const { HomeLight } = await import('../src/engine/light/home-light');
    vi.spyOn(HomeLight.prototype, 'warms', 'get').mockReturnValue(true);
    let built!: () => void;
    shaders = new Promise<void>((r) => { built = r; });
    const { h, said } = await house('building');
    h.setStreet(spec); await stands(h);
    expect(h.outsideReady).toBe(false); expect(h.walkOutside('touch')).toBe(false); expect(said.outside).toEqual([]);
    built();
    await vi.waitFor(() => { frame(400); expect(h.outsideReady).toBe(true); }, { timeout: 60_000 });
    shaders = null;
    h.dispose();
  }, LIMIT);
});
