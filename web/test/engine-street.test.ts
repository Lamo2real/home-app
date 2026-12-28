/**
 * The street in the whole engine (docs/STREET.md "In the app"): it shows round the building and while you walk, never
 * in the tour's blueprint look, and the home's own ground gives way to it. jsdom has no WebGL: a stand-in draws.
 */
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { House } from '../src/engine';
import { demoStreet } from '../src/engine/street/demo';
import { buildingHeights } from '../src/lib/building';
import { readStreet } from '../src/lib/street-spec';
import { DEMO_BUILDING, demoHomeLayout } from '../src/providers/demo';
import { serveShipped } from './street-files';

const scenes: THREE.Scene[] = [];
vi.mock('three', async (importOriginal) => {
  const real = await importOriginal<typeof import('three')>();
  class FakeRenderer {
    domElement = document.createElement('canvas');
    shadowMap = { enabled: false, type: real.PCFShadowMap as number, autoUpdate: true, needsUpdate: false };
    outputColorSpace = ''; toneMapping = 0; toneMappingExposure = 1;
    private scissor = false;
    setPixelRatio() {} getPixelRatio() { return 1; } setClearColor() {} setSize() {} dispose() {}
    compile() { return new Set<THREE.Material>(); }
    getScissorTest() { return this.scissor; } setScissorTest(on: boolean) { this.scissor = on; } getScissor(v: THREE.Vector4) { return v; } setScissor() {}
    render(scene: THREE.Scene) { if (!this.scissor) scenes.push(scene); this.shadowMap.needsUpdate = false; }
  }
  return { ...real, WebGLRenderer: FakeRenderer };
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
async function house(startView: 'home' | 'building', layout = demoHomeLayout()): Promise<House> {
  const el = document.createElement('div');
  Object.defineProperty(el, 'clientWidth', { value: 1512 }); Object.defineProperty(el, 'clientHeight', { value: 982 });
  const h = await createHouse(el, { layout, timeOfDay: 'afternoon', startView });
  settle();
  return h;
}
/** The street in place, with everything it loads. Making it is real work: the limits are for a slow machine, not a quick one. */
const stands = async (h: House) => { await vi.waitFor(() => { settle(); expect(h.street.on && !h.street.making).toBe(true); }, { timeout: 60_000 }); settle(); };
const LIMIT = 150_000;
const look = () => { const s = scenes.at(-1)!, seen = (n: string) => { const o = s.getObjectByName(n); return !!o && o.visible && o.layers.mask !== 0; }; return { street: !!s.getObjectByName('street') && seen('street-host'), plate: seen('far-ground') }; };

describe('the street in the engine', () => {
  it('stands round the building, on its ground, in place of the plain ground, and nothing moves on', async () => {
    const h = await house('building');
    expect(look()).toEqual({ street: false, plate: true });
    h.setStreet(spec); settle();
    // Nothing is drawn while it is being made, but the picture is not finished either: one more comes when it stands.
    expect(h.street.making).toBe(true); expect(h.drawing).toBe(true);
    await stands(h); expect(h.drawing).toBe(false);
    expect(look()).toEqual({ street: true, plate: false });
    expect(scenes.at(-1)!.getObjectByName('street')!.position.y).toBeCloseTo(buildingHeights(DEMO_BUILDING).ground);
    expect(h.street.triangles).toBeGreaterThan(50_000); expect(h.street.triangles).toBeLessThanOrEqual(600_000);
    const n = h.frames; await new Promise((r) => setTimeout(r, 120)); settle(); expect(h.frames - n).toBeLessThanOrEqual(1); expect(queue).toHaveLength(0);
    h.setStreet(null); settle(); expect(look()).toEqual({ street: false, plate: true });
    h.dispose();
  }, LIMIT);

  it('lies at the foot of the home\'s own house, where its file says the pavement is', async () => {
    const h = await house('building');
    // A metre more between the pavement and the floors than the building saved in the app works out to.
    h.setHouse({ ...DEMO_HOUSE, ground: DEMO_HOUSE.ground - 1 }); settle();
    h.setStreet(spec); await stands(h);
    const scene = scenes.at(-1)!, at = scene.getObjectByName('street')!.position.y;
    expect(at).toBeCloseTo(buildingHeights(DEMO_BUILDING).ground - 1);
    expect(scene.getObjectByName('ground')!.position.y).toBeCloseTo(at - 0.03);
    h.dispose();
  }, LIMIT);

  it('stands round the open home too, and is there when you walk', async () => {
    const h = await house('home'); h.setStreet(spec); await stands(h); expect(look()).toEqual({ street: true, plate: false });
    // It was told where your rooms and building are, to keep out of them (docs/STREET.md "Nothing of it in your home").
    const wires = scenes.at(-1)!.getObjectByName('street-wires') as THREE.LineSegments;
    expect((wires.material as THREE.ShaderMaterial).uniforms.stKeep!.value.image.width).toBeGreaterThan(100);
    const room = demoHomeLayout().rooms.find((r) => r.archetype === 'living_room')!.id;
    expect(h.walk(room)).toBe(true); await stands(h); expect(look().street).toBe(true);
    h.dispose();
  }, LIMIT);

  it('is never in the blueprint tour, and comes back after it', async () => {
    const h = await house('building'); h.setStreet(spec); await stands(h);
    h.tour.start({ top: 0, right: 0, bottom: 0, left: 0 }); settle();
    h.tour.show({ kind: 'home' } as never, { cut: true } as never); settle();
    expect(look().street).toBe(false);
    h.tour.end(); h.showBuilding(); settle(); expect(look().street).toBe(true);
    h.dispose();
  }, LIMIT);

  it('needs a building: a home without one stands on its own disc as before', async () => {
    const { building: _none, ...bare } = demoHomeLayout(); void _none;
    const h = await house('home', bare as ReturnType<typeof demoHomeLayout>); h.setStreet(spec); h.walk(bare.rooms[0]!.id); settle(); await new Promise((r) => setTimeout(r, 60)); settle();
    expect(h.street).toMatchObject({ on: false, making: false }); h.dispose();
  }, 20_000);
});
