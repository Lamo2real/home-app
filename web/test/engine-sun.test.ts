import * as THREE from 'three';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import { SHADOW_LAYER, buildShadowRoof, wallTop } from '../src/engine/build';
import { LayoutView } from '../src/engine/layout-view';
import {
  MAX_SHADOW_RADIUS, MIN_SHADOW_RADIUS, fitSunShadow, resolveLiveSky, safeColor, shadowBiasFor, shadowRadiusFor,
  type LiveSky,
} from '../src/engine/sun';
import demo from '../src/engine/demo-layout.json';
import { liveMood, MOODS, PRESET_SUN } from '../src/engine/light/moods';
import { skyState } from '../src/engine/light';

// ---------- a renderer that records what the engine asks of it (jsdom has no WebGL) ----------

type Render = { scene: THREE.Scene; camera: THREE.Camera; shadowUpdate: boolean };
const renders: Render[] = [];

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
    render(scene: THREE.Scene, camera: THREE.Camera) {
      renders.push({ scene, camera, shadowUpdate: this.shadowMap.needsUpdate });
      // three clears the flag after a manual shadow pass.
      this.shadowMap.needsUpdate = false;
    }
  }
  return { ...real, WebGLRenderer: FakeRenderer };
});

const { createHouse, presetSky, PRESET_SHADOW_SOFTNESS } = await import('../src/engine');

let rafQueue: FrameRequestCallback[] = [];
function flushFrames() {
  for (let i = 0; i < 20 && rafQueue.length; i++) {
    const q = rafQueue;
    rafQueue = [];
    for (const cb of q) cb(performance.now() + 10_000);
  }
}

beforeAll(() => {
  // jsdom has no 2D canvas; the light-pool texture only needs a gradient to paint with.
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});

beforeEach(() => {
  renders.length = 0;
  rafQueue = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafQueue.push(cb); return rafQueue.length; });
  vi.stubGlobal('cancelAnimationFrame', () => { rafQueue = []; });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});

// ---------- a small flat: two rooms, a south window, a north window, a door ----------

const flat = (): HomeLayout => ({
  version: 1, name: 'Test', placeholder: false,
  rooms: [
    { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] },
    { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[4, 0], [8, 0], [8, 3], [4, 3]] },
  ],
  walls: [
    { a: [0, 0], b: [8, 0], thickness: 0.2, openings: [{ at: 6, width: 1.2, kind: 'window', sill: 0.9, head: 2.1 }] },
    { a: [8, 0], b: [8, 3], thickness: 0.2 },
    // South wall (plan down = +z): a wide window at x 1.4..2.6.
    { a: [0, 3], b: [8, 3], thickness: 0.2, openings: [{ at: 2, width: 1.2, kind: 'window', sill: 0.6, head: 2.2 }] },
    { a: [0, 3], b: [0, 0], thickness: 0.2 },
    { a: [4, 0], b: [4, 3], openings: [{ at: 1.5, width: 0.9, kind: 'door' }] },
  ],
  furniture: [],
  fixtures: [{ id: 'c1', kind: 'ceiling', roomId: 'a', position: [2, 2.45, 1.5], hueLightId: 'l1' }],
});

const live = (over: Partial<LiveSky> = {}): LiveSky => ({
  direction: [0, Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)], // 30° high in the south (plan down, +z)
  sunColor: '#fff1dc', sunIntensity: 2.4,
  hemiSky: '#cdd9e6', hemiGround: '#4a3b2f', hemiIntensity: 0.8,
  exposure: 1, lampGain: 0.6, shadowSoftness: 0.1,
  ...over,
});

/** Everything the sun's shadow pass draws: visible, casting, and on a layer the shadow camera sees. */
function shadowCasters(root: THREE.Object3D, shadowCamera: THREE.Camera) {
  const out: THREE.Mesh[] = [];
  root.traverseVisible((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.castShadow && m.layers.test(shadowCamera.layers)) out.push(m);
  });
  return out;
}

/** Whether a point is in the sun: a ray toward the sun meets no caster. */
function sunlit(root: THREE.Object3D, p: THREE.Vector3, toSun: THREE.Vector3) {
  root.updateMatrixWorld(true);
  const cam = new THREE.OrthographicCamera();
  cam.layers.enable(SHADOW_LAYER);
  const ray = new THREE.Raycaster(p.clone().addScaledVector(toSun, 0.01), toSun.clone().normalize());
  const hits: THREE.Intersection[] = [];
  // Shadow stand-ins are unpickable (raycast is a no-op on the instance): use the mesh test itself.
  for (const m of shadowCasters(root, cam)) THREE.Mesh.prototype.raycast.call(m, ray, hits);
  return hits.length === 0;
}

// ---------- pure parts ----------

describe('engine sun: resolving a live sky', () => {
  it('keeps a valid sky as it is and normalises the direction', () => {
    const s = resolveLiveSky(live({ direction: [0, 2, 2] }));
    expect(s.castShadow).toBe(true);
    expect(s.sunIntensity).toBe(2.4);
    expect(s.direction.length()).toBeCloseTo(1, 9);
    expect(s.direction.y).toBeCloseTo(Math.SQRT1_2, 9);
    expect(s).toMatchObject({ sunColor: '#fff1dc', hemiSky: '#cdd9e6', hemiGround: '#4a3b2f', hemiIntensity: 0.8, exposure: 1, lampGain: 0.6, shadowSoftness: 0.1 });
  });

  it('turns the sun off below the horizon, on the horizon and at ~0 intensity', () => {
    for (const p of [
      live({ direction: [0, -0.2, 1] }),
      live({ direction: [1, 0, 0] }),
      live({ sunIntensity: 0 }),
      live({ sunIntensity: 1e-5 }),
      live({ sunIntensity: -3 }),
    ]) {
      const s = resolveLiveSky(p);
      expect(s.castShadow).toBe(false);
      expect(s.sunIntensity).toBe(0);
    }
  });

  it('survives broken input without NaN reaching the scene', () => {
    const s = resolveLiveSky({
      direction: [NaN, Infinity, 0] as never, sunColor: 'not a colour', sunIntensity: NaN,
      hemiSky: 42 as never, hemiGround: '', hemiIntensity: -1, exposure: 0, lampGain: NaN, shadowSoftness: 7,
    });
    expect(s.castShadow).toBe(false);
    expect(Number.isFinite(s.direction.x + s.direction.y + s.direction.z)).toBe(true);
    expect(s.sunIntensity).toBe(0);
    expect(s.hemiIntensity).toBe(0);
    expect(s.exposure).toBe(1);
    expect(s.lampGain).toBe(1);
    expect(s.shadowSoftness).toBe(1);
    expect(new THREE.Color(s.sunColor).getHexString()).toMatch(/^[0-9a-f]{6}$/);
    const zero = resolveLiveSky(live({ direction: [0, 0, 0] }));
    expect(zero.castShadow).toBe(false);
  });

  it('accepts hex and css colour functions only', () => {
    expect(safeColor('#abc', '#000000')).toBe('#abc');
    expect(safeColor(' #A1B2C3 ', '#000000')).toBe('#A1B2C3');
    expect(safeColor('rgb(10, 20, 30)', '#000000')).toBe('rgb(10, 20, 30)');
    expect(safeColor('red; background:url(x)', '#000000')).toBe('#000000');
    expect(safeColor(undefined, '#111111')).toBe('#111111');
  });
});

describe('engine sun: shadow softness', () => {
  it('grows with softness, clamped to the range PCF handles', () => {
    const texel = 0.006;
    const r = [0, 0.25, 0.5, 0.75, 1].map((s) => shadowRadiusFor(s, texel));
    for (let i = 1; i < r.length; i++) expect(r[i]!).toBeGreaterThanOrEqual(r[i - 1]!);
    expect(r[0]).toBeGreaterThanOrEqual(MIN_SHADOW_RADIUS);
    expect(r[0]).toBeLessThan(3); // crisp patches on a clear day
    expect(r[4]).toBe(MAX_SHADOW_RADIUS);
    expect(shadowRadiusFor(NaN, texel)).toBe(r[0]);
    expect(shadowRadiusFor(0.5, 0)).toBe(MIN_SHADOW_RADIUS);
  });

  it('is a world width: a coarser shadow map needs a smaller radius', () => {
    expect(shadowRadiusFor(0.4, 0.012)).toBeLessThan(shadowRadiusFor(0.4, 0.006));
  });

  it('keeps the depth bias near a fixed world distance', () => {
    expect(shadowBiasFor(1, 41)).toBeCloseTo(-0.015 / 40, 9);
    expect(shadowBiasFor(5, 5)).toBe(-0.002);
    expect(shadowBiasFor(1, 101)).toBeGreaterThan(shadowBiasFor(1, 41));
  });
});

describe('engine sun: fitting the shadow box to the home', () => {
  const bounds = new THREE.Box3(new THREE.Vector3(-3, -0.34, 1), new THREE.Vector3(9, 2.52, 7));

  /** Projects points through a real three.js DirectionalLight shadow, set up from the fit. */
  function project(fit: ReturnType<typeof fitSunShadow>, pts: THREE.Vector3[]) {
    const light = new THREE.DirectionalLight();
    light.position.copy(fit.position);
    light.target.position.copy(fit.target);
    light.updateMatrixWorld(true);
    light.target.updateMatrixWorld(true);
    const c = light.shadow.camera;
    Object.assign(c, { left: fit.left, right: fit.right, top: fit.top, bottom: fit.bottom, near: fit.near, far: fit.far });
    c.updateProjectionMatrix();
    light.shadow.updateMatrices(light);
    return pts.map((p) => p.clone().applyMatrix4(c.matrixWorldInverse).applyMatrix4(c.projectionMatrix));
  }

  const corners = (b: THREE.Box3) => {
    const out: THREE.Vector3[] = [];
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(new THREE.Vector3(x, y, z));
    return out;
  };

  for (const [name, dir] of [
    ['high south', new THREE.Vector3(0, 0.9, 0.44)],
    ['low west', new THREE.Vector3(-0.98, 0.12, 0.15)],
    ['straight overhead', new THREE.Vector3(0, 1, 0)],
    ['north-east', new THREE.Vector3(0.5, 0.5, -0.7)],
  ] as const) {
    it(`covers the whole home with the sun ${name}`, () => {
      const fit = fitSunShadow(bounds, dir, -0.34);
      for (const v of project(fit, corners(bounds))) {
        expect(Math.abs(v.x)).toBeLessThanOrEqual(1 + 1e-6);
        expect(Math.abs(v.y)).toBeLessThanOrEqual(1 + 1e-6);
        expect(Math.abs(v.z)).toBeLessThanOrEqual(1 + 1e-6);
      }
      // The light sits along the sun from the centre of the home.
      const toLight = fit.position.clone().sub(fit.target).normalize();
      expect(toLight.distanceTo(dir.clone().normalize())).toBeLessThan(1e-9);
      expect(fit.target.distanceTo(bounds.getCenter(new THREE.Vector3()))).toBeLessThan(1e-9);
      expect(fit.near).toBeGreaterThan(0);
    });
  }

  it('is tight: no wider than the home (plus margin) seen from the sun', () => {
    const fit = fitSunShadow(bounds, new THREE.Vector3(0, 1, 0), -0.34, 0.3);
    // From straight above the box is the plan footprint plus the margin on each side.
    // (three nudges a camera looking straight down by a hair, hence 2 decimals.)
    expect(fit.right - fit.left).toBeCloseTo(12.6, 2);
    expect(fit.top - fit.bottom).toBeCloseTo(6.6, 2);
    // A 12 m flat no longer gets the old fixed 18 m box.
    expect(Math.max(fit.right - fit.left, fit.top - fit.bottom)).toBeLessThan(18);
  });

  it('follows a moved home (recomputed from bounds, not around the origin)', () => {
    const far = bounds.clone().translate(new THREE.Vector3(40, 0, -25));
    const fit = fitSunShadow(far, new THREE.Vector3(0.3, 0.8, 0.5), -0.34);
    for (const v of project(fit, corners(far))) expect(Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z))).toBeLessThanOrEqual(1 + 1e-6);
  });

  it('reaches deep enough for the long shadow a low sun throws on the ground', () => {
    const dir = new THREE.Vector3(0, 0.2, 1).normalize();
    const fit = fitSunShadow(bounds, dir, -0.34);
    const top = new THREE.Vector3(3, 2.52, 1);
    const groundHit = top.clone().addScaledVector(dir, -(2.52 + 0.34) / dir.y);
    const [v] = project(fit, [groundHit]);
    expect(Math.abs(v!.x)).toBeLessThanOrEqual(1 + 1e-6);
    expect(Math.abs(v!.y)).toBeLessThanOrEqual(1 + 1e-6);
    expect(v!.z).toBeLessThanOrEqual(1 + 1e-6);
  });
});

// ---------- the model: sun only through the openings ----------

describe('engine sun: light enters through the windows', () => {
  const toSun = new THREE.Vector3(0, Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)); // 30° high, south (+z)

  it('window glass never casts a shadow; drawn walls leave casting to full-height twins', () => {
    const v = new LayoutView(flat(), 16);
    let glass = 0;
    v.walls!.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if ((m.material as THREE.Material & { transparent?: boolean }).transparent) { glass++; expect(m.castShadow).toBe(false); }
      if (m.userData.wallPiece) expect(m.castShadow).toBe(false);
    });
    expect(glass).toBe(2);
    let twins = 0;
    v.wallShadows!.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      twins++;
      expect(m.castShadow).toBe(true);
      expect(m.layers.mask).toBe(1 << SHADOW_LAYER);
    });
    expect(twins).toBeGreaterThan(5);
  });

  it('shadow stand-ins are never picked and draw nothing in the main pass', () => {
    const v = new LayoutView(flat(), 16);
    v.shadowRoof = true;
    v.root.updateMatrixWorld(true);
    const picker = new THREE.Raycaster();
    v.root.traverse((o) => {
      if (!o.userData.shadowOnly || !(o as THREE.Mesh).isMesh) return;
      expect(o.layers.test(picker.layers)).toBe(false);
      const mat = (o as THREE.Mesh).material as THREE.Material;
      expect(mat.colorWrite).toBe(false);
      expect(mat.depthWrite).toBe(false);
    });
    // Straight down into room A (away from its lamp): the floor, not the roof lid above it.
    const ray = new THREE.Raycaster(new THREE.Vector3(1, 10, 0.7), new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObject(v.root, true);
    expect(hits[0]?.object.name).toBe('floor:a');
    expect(hits.some((x) => x.object.userData.shadowOnly)).toBe(false);
  });

  it('a patch of sun falls on the floor behind the window, the rest of the room is shaded', () => {
    const v = new LayoutView(flat(), 16);
    v.shadowRoof = true;
    // Through the south window (x 1.4..2.6, sill 0.6, head 2.2) at 30°: the patch lands ~0.6..2.5 m inside.
    const inPatch = new THREE.Vector3(2, 0, 3 - 1.5);
    expect(sunlit(v.root, inPatch, toSun)).toBe(true);
    // Beside the window the solid wall blocks the sun.
    expect(sunlit(v.root, new THREE.Vector3(0.6, 0, 2.2), toSun)).toBe(false);
    // Room B's south wall has no window: dark.
    expect(sunlit(v.root, new THREE.Vector3(6, 0, 1.5), toSun)).toBe(false);
  });

  it('the dollhouse cut does not let sun in over a lowered wall', () => {
    const v = new LayoutView(flat(), 16);
    v.shadowRoof = true;
    v.walls!.traverse((o) => { if (o.userData.wall && o.userData.exterior) o.scale.y = 0.4; });
    expect(sunlit(v.root, new THREE.Vector3(0.6, 0, 2.2), toSun)).toBe(false);
    expect(sunlit(v.root, new THREE.Vector3(2, 0, 1.5), toSun)).toBe(true);
  });

  it('the roof keeps a high sun out; without it (fixed moods) the open dollhouse is lit from above', () => {
    const v = new LayoutView(flat(), 16);
    const overhead = new THREE.Vector3(0.1, 1, 0.1).normalize();
    const mid = new THREE.Vector3(6, 0, 1.5);
    v.shadowRoof = true;
    expect(sunlit(v.root, mid, overhead)).toBe(false);
    v.shadowRoof = false;
    expect(sunlit(v.root, mid, overhead)).toBe(true);
  });

  it('balconies stay open to the sky, and there is no roof without walls', () => {
    const l = flat();
    l.rooms.push({ id: 'bal', name: 'Balcony', archetype: 'balcony', polygon: [[0, 3], [4, 3], [4, 4.5], [0, 4.5]] });
    const roof = buildShadowRoof(l.rooms, l.walls);
    expect(roof.children.map((c) => c.name).sort()).toEqual(['roof:a', 'roof:b']);
    expect(roof.children[0]!.position.y).toBe(2.5);
    expect(buildShadowRoof(l.rooms, []).children).toHaveLength(0);
    expect(wallTop([{ a: [0, 0], b: [1, 0], height: 3.1 }, { a: [0, 0], b: [0, 1] }])).toBe(3.1);
    expect(wallTop([{ a: [0, 0], b: [0, 0], height: 9 }])).toBe(0);
  });

  it('roof and wall twins follow edits, keep the roof switch, and free their geometry once', () => {
    const v = new LayoutView(flat(), 16);
    v.shadowRoof = true;
    const oldRoof = v.roof!;
    const oldTwins = v.wallShadows!;
    const disposed = new Map<THREE.BufferGeometry, number>();
    v.walls!.traverse((o) => {
      const g = (o as THREE.Mesh).geometry;
      if (g && !disposed.has(g)) { disposed.set(g, 0); g.addEventListener('dispose', () => disposed.set(g, disposed.get(g)! + 1)); }
    });
    const next = flat();
    next.walls[2]!.openings = [];
    v.sync(next);
    expect(v.roof).not.toBe(oldRoof);
    expect(oldRoof.parent).toBeNull();
    expect(oldTwins.parent).toBeNull();
    expect(v.roof!.visible).toBe(true);
    for (const n of disposed.values()) expect(n).toBe(1);
    // No window any more: the old patch is gone.
    expect(sunlit(v.root, new THREE.Vector3(2, 0, 1.5), toSun)).toBe(false);
    // An edit that touches only furniture keeps the same roof.
    const roof = v.roof;
    v.sync({ ...next, furniture: [{ id: 's', kind: 'sofa', roomId: 'a', position: [1, 0, 1], size: [2, 0.8, 0.9] }] });
    expect(v.roof).toBe(roof);
  });
});

// ---------- the engine: modes, one frame per step, sun off at night ----------

describe('engine sun: house.setLiveSky', () => {
  async function house(layout: HomeLayout = flat()) {
    const el = document.createElement('div');
    const h = await createHouse(el, { layout, timeOfDay: 'afternoon' });
    flushFrames();
    renders.length = 0;
    const scene = (() => {
      h.setTimeOfDay('afternoon');
      flushFrames();
      const s = renders.at(-1)!.scene;
      renders.length = 0;
      return s;
    })();
    let sun!: THREE.DirectionalLight;
    let hemi!: THREE.HemisphereLight;
    scene.traverse((o) => {
      if ((o as THREE.DirectionalLight).isDirectionalLight) sun = o as THREE.DirectionalLight;
      if ((o as THREE.HemisphereLight).isHemisphereLight) hemi = o as THREE.HemisphereLight;
    });
    const roof = scene.getObjectByName('shadow-roof')!;
    return { h, scene, sun, hemi, roof };
  }

  it('renders exactly one frame with one shadow pass per call, and nothing in between', async () => {
    const { h } = await house();
    h.setLiveSky(live());
    flushFrames();
    expect(renders).toHaveLength(1);
    expect(renders[0]!.shadowUpdate).toBe(true);
    flushFrames();
    expect(renders).toHaveLength(1); // no loop
    h.setLiveSky(live({ direction: [0.1, 0.5, 0.86] }));
    flushFrames();
    expect(renders).toHaveLength(2);
    expect(renders[1]!.shadowUpdate).toBe(true);
    h.dispose();
  });

  it('applies the sky: one light, its colour and strength, along the sun from the home centre', async () => {
    const { h, sun, hemi, scene } = await house();
    const p = live({ sunIntensity: 2.1, hemiIntensity: 0.7, exposure: 1.1, shadowSoftness: 0 });
    h.setLiveSky(p);
    flushFrames();
    expect(h.skyMode).toBe('live');
    expect(sun.castShadow).toBe(true);
    // docs/LIVE-SUN.md "The moods": what the sun gives at this height, in Live's own colour.
    const m = liveMood(resolveLiveSky(p), false);
    expect(m.sunE).toBeGreaterThan(2);
    expect(sun.intensity).toBe(m.sunE);
    expect(sun.color.getHexString()).toBe(new THREE.Color('#fff1dc').getHexString());
    // The sky's light comes from its picture: no second, made-up light beside it.
    expect(hemi.intensity).toBe(0);
    expect(skyState()).toMatchObject({ sunStrength: m.sunE, night: 0 });
    expect(skyState().direction.distanceTo(new THREE.Vector3(...live().direction).normalize())).toBeLessThan(1e-6);
    const toLight = sun.position.clone().sub(sun.target.position).normalize();
    expect(toLight.distanceTo(new THREE.Vector3(...live().direction).normalize())).toBeLessThan(1e-6);
    // Target is the middle of the flat (0..8 x 0..3), not the world origin.
    expect(sun.target.position.x).toBeCloseTo(4, 1);
    expect(sun.target.position.z).toBeCloseTo(1.5, 1);
    // The shadow camera sees the stand-ins; clear sky: crisp.
    expect(sun.shadow.camera.layers.isEnabled(SHADOW_LAYER)).toBe(true);
    // three's shadow pass tests layers against the MAIN camera (WebGLShadowMap.renderObject): the
    // full-height wall twins and the roof lids only cast if the camera passed to render sees them.
    const cam = renders.at(-1)!.camera;
    let standIns = 0;
    scene.traverse((o) => {
      if (!o.userData.shadowOnly || !(o as THREE.Mesh).isMesh) return;
      standIns++;
      expect(o.layers.test(cam.layers)).toBe(true);
      expect(o.layers.test(sun.shadow.camera.layers)).toBe(true);
    });
    expect(standIns).toBeGreaterThan(5);
    expect(sun.shadow.radius).toBeLessThan(3);
    expect(scene).toBeTruthy();
    h.dispose();
  });

  it('cloud softens the shadow edge', async () => {
    const { h, sun } = await house();
    h.setLiveSky(live({ shadowSoftness: 0 }));
    const crisp = sun.shadow.radius;
    h.setLiveSky(live({ shadowSoftness: 0.9 }));
    expect(sun.shadow.radius).toBeGreaterThan(crisp * 2);
    expect(sun.shadow.radius).toBeLessThanOrEqual(MAX_SHADOW_RADIUS);
    h.dispose();
  });

  it('below the horizon or with no strength the sun throws no light and no shadow', async () => {
    const { h, sun } = await house();
    h.setLiveSky(live({ direction: [0, -0.3, 0.95] }));
    flushFrames();
    // No light, so no shadow either. It stays a light that casts, so day and night share one set of shaders.
    expect(sun.intensity).toBe(0);
    expect(sun.castShadow).toBe(true);
    expect(skyState()).toMatchObject({ sunStrength: 0, night: 1 });
    h.setLiveSky(live({ sunIntensity: 0.0001 }));
    expect(sun.intensity).toBe(0);
    expect(skyState().night).toBeLessThan(0.5); // by day behind the clouds, not night
    h.setLiveSky(live());
    expect(sun.intensity).toBeGreaterThan(1);
    h.dispose();
  });

  it('comes up from nothing: no jump as the sun crosses the horizon', async () => {
    const { h, sun } = await house();
    const at = (deg: number) => {
      h.setLiveSky(live({ direction: [0, Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)], sunIntensity: deg > 0 ? 0.4 : 0 }));
      return sun.intensity;
    };
    let was = at(-3);
    expect(was).toBe(0);
    for (let deg = -2.5; deg <= 6; deg += 0.5) { const is = at(deg); expect(Math.abs(is - was), `${deg}`).toBeLessThan(0.35); was = is; }
    expect(was).toBeGreaterThan(0.5);
    h.dispose();
  });

  it('draws nothing for a step of the sun too small to see, and one picture once the steps add up', async () => {
    const { h, sun } = await house();
    const at = (deg: number, over: Partial<LiveSky> = {}) => {
      h.setLiveSky(live({ direction: [0, Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)], ...over }));
      flushFrames();
      return renders.length;
    };
    const n = at(40);
    // Live asks every 30 s: an eighth of a degree at most.
    expect(at(40.12)).toBe(n);
    expect(at(40.24)).toBe(n);
    expect(at(40.36)).toBe(n);
    expect(at(40.6)).toBe(n + 1);
    expect(at(40.72)).toBe(n + 1);
    // A cloud is seen at once, though the sun stands still.
    const radius = sun.shadow.radius;
    expect(at(40.72, { shadowSoftness: 0.6 })).toBeGreaterThan(n + 1);
    expect(sun.shadow.radius).toBeGreaterThan(radius);
    h.dispose();
  });

  it('switches between live and the fixed moods; the roof blocks the sun only in live', async () => {
    const { h, sun, roof } = await house();
    expect(h.skyMode).toBe('preset');
    expect(roof.visible).toBe(false);
    h.setLiveSky(live({ direction: [0, -1, 0] }));
    expect(h.skyMode).toBe('live');
    expect(roof.visible).toBe(true);
    h.setTimeOfDay('sunset');
    flushFrames();
    expect(h.skyMode).toBe('preset');
    expect(roof.visible).toBe(false);
    // The mood is fully back, shadows included, even after a live night.
    expect(sun.castShadow).toBe(true);
    expect(sun.intensity).toBe(MOODS.sunset.sunE);
    expect(sun.color.getHexString()).toBe(new THREE.Color().setRGB(...MOODS.sunset.sun).getHexString());
    // Its sun stands at the mood's own height (docs/LIVE-SUN.md "The moods").
    const toLight = sun.position.clone().sub(sun.target.position).normalize();
    expect((Math.asin(toLight.y) * 180) / Math.PI).toBeCloseTo(PRESET_SUN.sunset[1], 3);
    expect(presetSky('sunset').shadowSoftness).toBe(PRESET_SHADOW_SOFTNESS);
    expect(renders.at(-1)!.shadowUpdate).toBe(true);
    h.dispose();
  });

  it('refits the shadow box when the layout changes', async () => {
    const { h, sun } = await house();
    h.setLiveSky(live());
    const before = sun.target.position.clone();
    const moved = flat();
    for (const r of moved.rooms) r.polygon = r.polygon.map(([x, z]) => [x + 20, z - 10]);
    for (const w of moved.walls) { w.a = [w.a[0] + 20, w.a[1] - 10]; w.b = [w.b[0] + 20, w.b[1] - 10]; }
    moved.fixtures = [];
    renders.length = 0;
    h.setLayout(moved);
    flushFrames();
    expect(sun.target.position.x - before.x).toBeCloseTo(20, 1);
    expect(sun.target.position.z - before.z).toBeCloseTo(-10, 1);
    expect(renders.at(-1)!.shadowUpdate).toBe(true);
    // Still along the live sun.
    const toLight = sun.position.clone().sub(sun.target.position).normalize();
    expect(toLight.distanceTo(new THREE.Vector3(...live().direction).normalize())).toBeLessThan(1e-6);
    h.dispose();
  });

  it('works on the demo apartment and keeps lamps lit through a sky change', async () => {
    const { h } = await house(demo as HomeLayout);
    h.setLiveSky(live({ lampGain: 1 }));
    h.setLiveSky(live({ lampGain: 0.5 }));
    flushFrames();
    expect(renders.length).toBeGreaterThan(0);
    h.dispose();
  });
});
