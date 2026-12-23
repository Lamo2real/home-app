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
import { FLIGHT_MS } from '../src/lib/flight';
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
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
      // compileTour draws each tour look into one pixel: counted apart from real frames.
      if (this.scissorTest) { compiles.push(scene); return; }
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

describe('the fly-in (docs/BUILDING.md "The fly-in")', () => {
  it('draws the flight\'s first frame once beforehand, and again after the light changes, then nothing while still', async () => {
    const h = await house(layout, 'building');
    expect(h.view).toBe('building');
    await wait(20);
    // Two corner draws with the home shown (the prewarm: the house solid, then see-through), then the building again at once.
    expect(compiles.length).toBe(2);
    const prewarm = compiles[0] as THREE.Scene;
    expect(prewarm.getObjectByName('building')).toBeTruthy();
    // The corner showed the opened house, and so did its shadow: the whole house's is drawn again with it.
    expect(renders.at(-1)!.shadow).toBe(true);
    const frames = h.frames;
    h.setTimeOfDay('afternoon');
    settle();
    await wait(400);
    expect(compiles.length).toBe(4);
    settle();
    expect(h.frames - frames).toBeLessThan(4);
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

  it('goes in in two stages over about 2 s: high over the roof until the floors above have gone, then down', async () => {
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
      if (now - t0 < FLIGHT_MS * 0.4) expect(cam.position.y, `at ${now - t0} ms`).toBeGreaterThanOrEqual(hh.eaves);
      ended = now - t0;
    }
    expect(h.view).toBe('home');
    expect(ended).toBeGreaterThanOrEqual(FLIGHT_MS - 20);
    expect(ended).toBeLessThan(FLIGHT_MS + 400);
    h.dispose();
  });

  it('opened inside the home, the camera leaves at once and the house comes in when it can be drawn: no frame waits for it', async () => {
    const h = await house(layout, 'home');
    const start = camera().position.clone(), outside = renders.at(-1)!.scene.getObjectByName('building')!;
    expect(outside.visible).toBe(false);
    built = false;
    h.showBuilding();
    for (let i = 0; i < 40; i++) frame();
    expect(camera().position.distanceTo(start)).toBeGreaterThan(3);
    expect(outside.visible).toBe(false);
    built = true;
    await wait(40);
    frame();
    expect(outside.visible).toBe(true);
    expect(renders.at(-1)!.shadow).toBe(true);
    settle();
    expect(h.view).toBe('building');
    // From then on it is there from the first frame, both ways.
    h.goInside();
    frame();
    expect(outside.visible).toBe(true);
    settle();
    expect(outside.visible).toBe(false);
    h.showBuilding();
    for (let i = 0; i < 4; i++) frame();
    expect(outside.visible).toBe(true);
    h.dispose();
  });

  it('the light changed while you were inside: the next flight out waits for the house in that light; in a flight it stays', async () => {
    const h = await house(layout, 'building');
    const outside = renders.at(-1)!.scene.getObjectByName('building')!;
    h.goInside();
    for (let i = 0; i < 5; i++) frame();
    h.setTimeOfDay('sunset');
    frame();
    expect(outside.visible).toBe(true);
    settle();
    h.setTimeOfDay('afternoon');
    settle();
    built = false;
    h.showBuilding();
    for (let i = 0; i < 10; i++) frame();
    expect(outside.visible).toBe(false);
    built = true;
    await wait(40);
    frame();
    expect(outside.visible).toBe(true);
    h.dispose();
  });

  it('a slow graphics card: landed outside, your home stays in view until the house is there', async () => {
    const h = await house(layout, 'home');
    const scene = renders.at(-1)!.scene, outside = scene.getObjectByName('building')!;
    const homes = () => scene.children.filter((o) => o !== outside && o.visible && !(o as THREE.Light).isLight).length;
    const inside = homes();
    built = false;
    h.showBuilding();
    settle();
    expect(outside.visible).toBe(false);
    expect(homes()).toBeGreaterThanOrEqual(inside - 1); // the grid has gone, the home has not
    built = true;
    await wait(40);
    settle();
    expect(outside.visible).toBe(true);
    expect(homes()).toBeLessThan(inside - 1);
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
