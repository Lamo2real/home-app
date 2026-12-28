/**
 * The fly-in from the whole building (docs/BUILDING.md "The fly-in"): the camera never passes through a wall, the
 * lamps' buttons and the rooms' tags wait until you are inside, and the flight's first frame was drawn once beforehand
 * (into a corner, with nothing culled) so no frame of it stalls, again after the light changes. jsdom has no WebGL: a
 * renderer that records what it is asked to draw stands in.
 */
import type * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { buildingHeights } from '../src/lib/building';
import { outsideBy } from '../src/lib/facade';
import { CUT_FLOOR, FLY_MS } from '../src/engine/light/cut';
import { demoHomeLayout, DEMO_BUILDING } from '../src/providers/demo';

type Render = { scene: THREE.Scene; camera: THREE.PerspectiveCamera; shadow: boolean };
const renders: Render[] = [];
const compiles: THREE.Object3D[] = [];
/** Whether the graphics card has finished the shaders it was asked for. */
let built = true;

vi.mock('three', async (importOriginal) => {
  const real = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap = { enabled: false, type: real.PCFShadowMap as number, autoUpdate: true, needsUpdate: false };
    outputColorSpace = '';
    toneMapping = 0;
    toneMappingExposure = 1;
    private pr = 1;
    setPixelRatio(p: number) { this.pr = p; }
    getPixelRatio() { return this.pr; }
    setClearColor() {}
    setSize() {}
    dispose() {}
    compile() { return new Set<THREE.Material>(built ? [] : [new real.MeshBasicMaterial()]); }
    properties = { has: () => true, get: () => ({ currentProgram: { isReady: () => built } }) };
    private scissorTest = false;
    getScissorTest() { return this.scissorTest; }
    setScissorTest(on: boolean) { this.scissorTest = on; }
    getScissor(v: THREE.Vector4) { return v; }
    setScissor() {}
    private into: THREE.WebGLRenderTarget | null = null;
    getRenderTarget() { return this.into; }
    setRenderTarget(to: THREE.WebGLRenderTarget | null) { this.into = to; }
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
      // compileTour draws each tour look into one pixel: counted apart from real frames.
      if (this.scissorTest) { compiles.push(scene); return; }
      if (this.into) return; // the sun's picture of the house (house/sun-map.ts) is not a frame on the screen
      renders.push({ scene, camera, shadow: this.shadowMap.needsUpdate });
      this.shadowMap.needsUpdate = false;
    }
  }
  return { ...real, WebGLRenderer: FakeRenderer };
});

const { createHouse } = await import('../src/engine');

// ---------- time and frames under the test's control ----------

let now = 1000;
let rafQueue: FrameRequestCallback[] = [];
/** One frame, `ms` after the last one. */
function frame(ms = 16) {
  now += ms;
  const q = rafQueue;
  rafQueue = [];
  for (const cb of q) cb(now);
}
/** Frames every 16 ms until nothing more is booked (or a limit). */
function settle(limit = 1000) {
  for (let i = 0; i < limit && rafQueue.length; i++) frame();
}

const W = 1512, H = 982;

beforeAll(() => {
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

let reduce = false;
beforeEach(() => {
  renders.length = 0;
  compiles.length = 0;
  rafQueue = [];
  reduce = false;
  built = true;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; });
  vi.stubGlobal('cancelAnimationFrame', () => { rafQueue = []; });
  // The canvas has a size at once, as in a browser.
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {},
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

void demo;
const layout: HomeLayout = demoHomeLayout();

async function house(l: HomeLayout = layout, startView?: 'home' | 'building', grid?: boolean) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: W });
  Object.defineProperty(el, 'clientHeight', { value: H });
  const h = await createHouse(el, { layout: l, timeOfDay: 'night', startView, grid });
  settle();
  return h;
}


const camera = () => renders.at(-1)!.camera;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits for the warm-up's `n`th corner draw (a slow machine takes longer than any fixed sleep), then a moment for one too many. */
async function compiled(n: number, after: number) {
  await vi.waitFor(() => expect(compiles.length).toBeGreaterThanOrEqual(n), { timeout: 20_000 });
  await wait(after);
}

describe('the fly-in (docs/BUILDING.md "The fly-in")', () => {
  it('draws the flight\'s first frame once beforehand, and again after the light changes, then nothing while still', async () => {
    const h = await house(layout, 'building');
    expect(h.view).toBe('building');
    await compiled(1, 20);
    // One corner draw with the home shown (the prewarm), then the building again at once.
    expect(compiles.length).toBe(1);
    const prewarm = compiles[0] as THREE.Scene;
    expect(prewarm.getObjectByName('building')).toBeTruthy();
    // The corner showed the opened house, and so did its shadow: the whole house's is drawn again with it.
    expect(renders.at(-1)!.shadow).toBe(true);
    const frames = h.frames;
    h.setTimeOfDay('afternoon');
    settle();
    await compiled(2, 400);
    expect(compiles.length).toBe(2);
    settle();
    expect(h.frames - frames).toBeLessThan(4);
    h.dispose();
  });

  it('settles outside even when the browser has not yet reported the size, and the late report does not stop it', async () => {
    let report = () => {};
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { report = cb; } observe() {} disconnect() {} });
    const h = await house(layout, 'building');
    expect(h.settleOutside(2000)).toBe(2000);
    frame();
    const at = () => camera().position.clone();
    const early = at();
    report();
    frame();
    // Still on its way: the report moved nothing to the end.
    expect(at().distanceTo(early)).toBeGreaterThan(0);
    expect(rafQueue.length).toBeGreaterThan(0);
    h.dispose();
  });

  it('never flies through a wall, and keeps the lamps and room names hidden until inside', async () => {
    const h = await house(layout, 'building');
    const anchors: Record<string, { visible: boolean }>[] = [];
    h.on('anchors', (a) => anchors.push(a));
    const b = DEMO_BUILDING, hh = buildingHeights(b);
    h.goInside();
    for (let i = 0; i < 120 && rafQueue.length; i++) {
      frame();
      const cam = camera();
      const d = outsideBy([cam.position.x, cam.position.z], b.footprint, b.holes ?? []);
      // Never inside the walls' volume, and close to a wall only well above the home's floor.
      if (d === 0) expect(cam.position.y).toBeGreaterThan(hh.home[1]);
      if (d < 2) expect(cam.position.y).toBeGreaterThan(hh.home[0]);
    }
    expect(h.view).toBe('home');
    // While the building still stood round the camera, no lamp or room anchor was shown; at the end they are.
    const lampIds = (a: Record<string, { visible: boolean }>) => Object.keys(a).filter((k) => !k.startsWith('building:') && !k.startsWith('tour:'));
    const early = anchors.slice(0, 5);
    for (const a of early) for (const k of lampIds(a)) expect(a[k]!.visible, k).toBe(false);
    const last = anchors.at(-1)!;
    expect(lampIds(last).some((k) => last[k]!.visible)).toBe(true);
    h.dispose();
  });

  it('goes in in under two and a half seconds: high over the roof until the floors above are cut away, then down', async () => {
    const h = await house(layout, 'building');
    const hh = buildingHeights(DEMO_BUILDING);
    const start = camera().position.clone();
    const t0 = now;
    h.goInside();
    let ended = 0;
    // The first frame starts where the camera was: the home view's zoom limit does not pull it in at once.
    frame();
    expect(camera().position.distanceTo(start)).toBeLessThan(2);
    for (let i = 0; i < 400 && rafQueue.length; i++) {
      frame();
      const cam = camera();
      // Stage 1 (the first 40 % of the time, while the floors above still show): over the eaves, never at a wall or
      // the courtyard's ground.
      if (now - t0 < FLY_MS * 0.4) expect(cam.position.y, `at ${now - t0} ms`).toBeGreaterThanOrEqual(hh.eaves);
      ended = now - t0;
    }
    expect(h.view).toBe('home');
    expect(ended).toBeGreaterThanOrEqual(FLY_MS - 20);
    expect(ended).toBeLessThan(FLY_MS + 400);
    h.dispose();
  });

  /** What the shaders of the floors below read (house/material.ts): how high they stand, where their shadow is cut, how open the cut is. */
  const cutOf = () => {
    const m = (renders.at(-1)!.scene.getObjectByName('below')! as THREE.Mesh).material as THREE.Material, s = { uniforms: {} as Record<string, { value: number }>, vertexShader: '', fragmentShader: '' };
    m.onBeforeCompile(s as never, null as never);
    return { at: s.uniforms.hsCut!.value, shadow: s.uniforms.hsShadowCut!.value, open: s.uniforms.hsCutOpen!.value };
  };

  it('all over the home\'s floor lifts off in one piece early on the way in, so by halfway the home lies open, and is back on the way out', async () => {
    const h = await house(layout, 'building');
    expect(cutOf()).toEqual({ at: 1e6, shadow: 1e6, open: 0 });
    const roof = renders.at(-1)!.scene.getObjectByName('roof')!, from = camera().position.y;
    let on = 0, away = 0, last = 0, gone = 0;
    const t0 = now;
    h.goInside();
    for (let i = 0; i < 240 && rafQueue.length; i++) {
      frame();
      const c = cutOf();
      // Whole, or open on the floor line: never a height in between, which would cut through windows.
      expect([1e6, CUT_FLOOR]).toContain(c.at);
      expect(c.shadow).toBe(c.at);
      if (!gone && !roof.visible) gone = now - t0;
      if (c.at > 1e5) { on++; expect(roof.visible).toBe(true); expect(roof.position.y).toBe(0); expect(away).toBe(0); }
      else { away++; expect(roof.position.y).toBeGreaterThanOrEqual(last); last = roof.position.y; if (on) expect(camera().position.y).toBeLessThan(from); }
    }
    // The whole house is seen first; then there is time to see the roof go, and it has gone before the middle of the way.
    expect(on * 16).toBeGreaterThan(FLY_MS * 0.1);
    expect(away).toBeGreaterThan(20);
    expect(gone).toBeGreaterThan(FLY_MS * 0.25);
    expect(gone).toBeLessThan(FLY_MS * 0.4);
    expect(roof.visible).toBe(false);
    settle();
    expect(cutOf()).toEqual({ at: CUT_FLOOR, shadow: CUT_FLOOR, open: 1 });
    h.showBuilding();
    settle();
    expect(cutOf()).toEqual({ at: 1e6, shadow: 1e6, open: 0 });
    h.dispose();
  });

  it('Home stands in its own house, cut open at its floor, never on a grid; the camera leaves at once, and light may change on the way', async () => {
    const h = await house(layout, 'home');
    const start = camera().position.clone(), scene = renders.at(-1)!.scene, outside = scene.getObjectByName('building')!;
    expect(outside.visible).toBe(true);
    expect(cutOf().at).toBe(CUT_FLOOR);
    expect(h.groundGrid.shown).toBe(false);
    expect(scene.getObjectByName('slab')!.layers.mask).toBe(0); // the house's own floor carries it
    built = false; // a slow graphics card
    h.showBuilding();
    for (let i = 0; i < 5; i++) frame();
    h.setTimeOfDay('sunset');
    for (let i = 0; i < 35; i++) frame();
    expect(camera().position.distanceTo(start)).toBeGreaterThan(3);
    expect(outside.visible).toBe(true);
    settle();
    expect(h.view).toBe('building');
    expect(cutOf().at).toBe(1e6);
    h.goInside();
    settle();
    expect(outside.visible).toBe(true);
    expect(cutOf().at).toBe(CUT_FLOOR);
    h.dispose();
  });

  it('walking, the house stands whole round you for the view out of the windows, and is cut open again from above', async () => {
    reduce = true;
    const h = await house(layout, 'home');
    expect(h.walk(layout.rooms.find((r) => r.archetype === 'living_room')!.id)).toBe(true);
    settle();
    expect(cutOf().at).toBe(1e6);
    h.leaveWalk();
    settle();
    expect(cutOf().at).toBe(CUT_FLOOR);
    h.dispose();
  });

  it('frames a building afresh when another one is chosen while the building view shows', async () => {
    const h = await house(layout, 'building');
    const before = camera().position.clone();
    const moved = { ...DEMO_BUILDING, osmId: 'way/2', footprint: DEMO_BUILDING.footprint.map(([x, z]) => [x * 4 + 60, z * 4] as [number, number]), holes: undefined };
    h.setLayout({ ...layout, building: moved });
    settle();
    expect(h.view).toBe('building');
    const after = camera().position;
    expect(after.distanceTo(before)).toBeGreaterThan(20);
    h.dispose();
  });

  it('is not built anew for every step of a drag on the Plan, only once when Home shows again', async () => {
    const h = await house(layout, 'building');
    const standing = () => (renders.at(-1)!.scene as THREE.Scene).getObjectByName('building')!;
    const before = standing(), scene = renders.at(-1)!.scene;
    h.setActive(false);
    let l = layout;
    for (let i = 1; i <= 5; i++) {
      l = { ...l, rooms: l.rooms.map((r, k) => (k ? r : { ...r, polygon: r.polygon.map(([x, z]) => [x, z + 0.01] as [number, number]) })) };
      h.setLayout(l);
      expect(scene.getObjectByName('building')).toBe(before);
    }
    h.setActive(true);
    settle();
    const after = standing();
    expect(after).not.toBe(before);
    // Nothing changed since: it stays.
    h.setActive(false);
    h.setActive(true);
    settle();
    expect(standing()).toBe(after);
    // A building taken away goes at once.
    h.setActive(false);
    h.setLayout({ ...l, building: undefined });
    expect(scene.getObjectByName('building')).toBeUndefined();
    h.dispose();
  });

  it('keeps the whole ground inside the far plane, zoomed out as far as you may', async () => {
    const h = await house(layout, 'building');
    h.orbitForTests({ distance: 600, polar: 0.98 });
    settle();
    const cam = camera();
    // The far plane is past the camera's distance plus the ground's reach, so it never cuts the ground in a line.
    expect(cam.far).toBeGreaterThan(600 + 80);
    h.dispose();
  });
});
