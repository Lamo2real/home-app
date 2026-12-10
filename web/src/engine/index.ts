import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { HomeLayout, HomeState, Light, TimeOfDay } from '../../../shared/contract';
import { lightRgb } from '../lib/color';
import { SHADOW_LAYER, disposeObject } from './build';
import { LayoutView, type EngineRef } from './layout-view';
import { fitSunShadow, resolveLiveSky, shadowBiasFor, shadowRadiusFor, type LiveSky, type ResolvedSky } from './sun';

export type { EngineRef } from './layout-view';
export type { LiveSky } from './sun';

export type Quality = 'high' | 'low';
export type Anchor = { x: number; y: number; visible: boolean };
export type EngineEvents = {
  /** A tap. Furniture is reported as itself only in edit mode; otherwise a tap on it is a tap on its room. */
  select: { kind: 'fixture' | 'furniture' | 'room' | 'none'; id: string | null };
  /** A lamp or piece of furniture dragged to a new place (edit mode, on release). Height is kept. */
  move: { kind: EngineRef['kind']; id: string; position: [number, number, number]; roomId: string | null };
  anchors: Record<string, Anchor>;
  frame: { count: number };
};
type Handler<K extends keyof EngineEvents> = (e: EngineEvents[K]) => void;

export type House = {
  /** Redraws only what changed; keeps the camera. During a drag the new layout waits for the drop. */
  setLayout(layout: HomeLayout): void;
  setState(home: HomeState | null, pending: Set<string>): void;
  /** One of the fixed moods (preset mode). Switches Live off. */
  setTimeOfDay(t: TimeOfDay): void;
  /**
   * The real sky right now (Live mode, docs/LIVE-SUN.md). Switches the fixed moods off. The rooms
   * get a shadow-only roof so the sun comes in through the window openings only. Draws one frame
   * and one shadow pass per call; a sun below the horizon or ~0 intensity is off and casts nothing.
   */
  setLiveSky(sky: LiveSky): void;
  /** Which kind of sky was applied last. */
  readonly skyMode: SkyMode;
  focusRoom(roomId: string | null): void;
  /** On: lamps and furniture can be dragged, and a tap on furniture selects it. */
  setEditMode(on: boolean): void;
  setActive(active: boolean): void;
  /**
   * Start dragging a lamp or a piece of furniture across the floor (its height is kept). A bare
   * string is a fixture id. Pass the pointer so the item keeps its offset under the finger.
   * In edit mode the engine also starts these drags itself when furniture is pressed on the canvas.
   */
  beginDrag(target: EngineRef | string, clientX?: number, clientY?: number): void;
  dragTo(clientX: number, clientY: number): void;
  /** Ends a drag. Emits 'move' (and returns true) only if the item actually moved. */
  endDrag(): boolean;
  /** Outlines a lamp or piece of furniture in the accent colour; null clears. Kept across edits. */
  highlight(ref: EngineRef | null): void;
  /** The lamp or piece of furniture under a screen point, if any. */
  pick(clientX: number, clientY: number): EngineRef | null;
  resetView(): void;
  on<K extends keyof EngineEvents>(event: K, fn: Handler<K>): () => void;
  readonly frames: number;
  dispose(): void;
};

export type SkyMode = 'preset' | 'live';

type Sky = { sun: string; sunIntensity: number; sunDir: [number, number, number]; sky: string; ground: string; hemi: number; exposure: number; lampGain: number };

export const SKIES: Record<TimeOfDay, Sky> = {
  sunrise: { sun: '#ffb47e', sunIntensity: 1.7, sunDir: [6, 3.2, 4], sky: '#f3c7a1', ground: '#3b2b22', hemi: 0.75, exposure: 1.0, lampGain: 0.7 },
  afternoon: { sun: '#fff3e2', sunIntensity: 2.8, sunDir: [3, 9, 5], sky: '#dde6ec', ground: '#5c4b3c', hemi: 1.1, exposure: 0.95, lampGain: 0.55 },
  sunset: { sun: '#ff9659', sunIntensity: 1.6, sunDir: [-7, 2.6, 3], sky: '#e9a07a', ground: '#2b1f19', hemi: 0.55, exposure: 1.05, lampGain: 0.85 },
  blue_hour: { sun: '#7389c4', sunIntensity: 0.35, sunDir: [-5, 4, -4], sky: '#4c5e8e', ground: '#16120f', hemi: 0.32, exposure: 1.15, lampGain: 1 },
  night: { sun: '#8ea2d6', sunIntensity: 0.16, sunDir: [-3, 8, -5], sky: '#26304e', ground: '#0d0b0a', hemi: 0.16, exposure: 1.2, lampGain: 1 },
};

/** Shadow softness of the fixed moods (0 crisp .. 1 soft). */
export const PRESET_SHADOW_SOFTNESS = 0.3;

/** A fixed mood as a resolved sky, so both modes go through one path. */
export function presetSky(t: TimeOfDay): ResolvedSky {
  const s = SKIES[t] ?? SKIES.night;
  const direction = new THREE.Vector3(...s.sunDir).normalize();
  return {
    sunColor: s.sun, sunIntensity: s.sunIntensity, direction, castShadow: direction.y > 0 && s.sunIntensity > 0,
    hemiSky: s.sky, hemiGround: s.ground, hemiIntensity: s.hemi, exposure: s.exposure, lampGain: s.lampGain,
    shadowSoftness: PRESET_SHADOW_SOFTNESS,
  };
}

const GAIN: Record<string, number> = {
  ceiling: 7, pendant: 5, chandelier: 8, wall: 2.6, floor_lamp: 4.5, table_lamp: 2.4,
  spot: 4, track: 4.5, recessed: 5, strip: 2.6, bulb: 4,
};
/** Canvas resolution for this screen: capped so 3x phones and big monitors stay cheap. */
export function pixelRatioFor(devicePixelRatio: number, quality: Quality): number {
  return Math.min(devicePixelRatio || 1, quality === 'high' ? 2 : 1.5);
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

type LampTween = { from: THREE.Color; to: THREE.Color; fromI: number; toI: number; t0: number; dur: number; color: THREE.Color; intensity: number };

export async function createHouse(
  el: HTMLElement,
  opts: { layout: HomeLayout; timeOfDay?: TimeOfDay; quality?: Quality },
): Promise<House> {
  const quality: Quality = opts.quality ?? 'high';
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(pixelRatioFor(window.devicePixelRatio, quality));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  // PCF (not PCFSoft): the only filter that honours shadow.radius, which Live drives from cloud cover.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.touchAction = 'none';
  renderer.domElement.setAttribute('aria-hidden', 'true');
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.minPolarAngle = 0.12;
  controls.maxPolarAngle = 1.22;
  controls.minDistance = 4;
  controls.maxDistance = 40;
  controls.screenSpacePanning = false;
  controls.zoomToCursor = true;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  const hemi = new THREE.HemisphereLight('#ffffff', '#000000', 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffffff', 1);
  sun.castShadow = true;
  const shadowMapSize = quality === 'high' ? 2048 : 1024;
  sun.shadow.mapSize.setScalar(shadowMapSize);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 2;
  const sc = sun.shadow.camera;
  // The shadow pass also sees the shadow-only stand-ins (full-height walls, the roof).
  sc.layers.enable(SHADOW_LAYER);
  // three's shadow pass tests each object's layers against the MAIN camera, not the shadow camera
  // (WebGLShadowMap.renderObject), so the main camera must see SHADOW_LAYER too or the stand-ins
  // never cast. They draw nothing in the main pass (no colour, no depth write) and cannot be picked
  // (raycast is a no-op and the raycaster stays on layer 0).
  camera.layers.enable(SHADOW_LAYER);
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.ShadowMaterial({ opacity: 0.25 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.34;
  ground.receiveShadow = true;
  scene.add(ground);

  const world = new THREE.Group();
  scene.add(world);
  const tweens = new Map<string, LampTween>();
  const maxLights = quality === 'high' ? 16 : 8;
  const model = new LayoutView(opts.layout, maxLights);
  world.add(model.root);
  const views = model.fixtures;

  // ---------- render on demand ----------

  let frames = 0;
  let raf = 0;
  let active = true;
  let disposed = false;
  let cameraTween: { p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3; t0: number; dur: number } | null = null;
  let anchorsDirty = true;
  let pending = new Set<string>();
  const listeners: { [K in keyof EngineEvents]?: Set<Handler<K>> } = {};
  const emit = <K extends keyof EngineEvents>(k: K, e: EngineEvents[K]) => {
    (listeners[k] as Set<Handler<K>> | undefined)?.forEach((fn) => fn(e));
  };

  function requestRender() {
    if (!active || disposed || raf) return;
    raf = requestAnimationFrame(frame);
  }

  function frame(now: number) {
    raf = 0;
    let more = false;

    if (cameraTween) {
      const k = Math.min(1, (now - cameraTween.t0) / cameraTween.dur);
      const e = easeInOut(k);
      camera.position.lerpVectors(cameraTween.p0, cameraTween.p1, e);
      controls.target.lerpVectors(cameraTween.t0v, cameraTween.t1v, e);
      if (k >= 1) cameraTween = null; else more = true;
      anchorsDirty = true;
    }
    if (controls.update()) { more = true; anchorsDirty = true; }
    updateCutaway();

    for (const [id, tw] of tweens) {
      const k = Math.min(1, (now - tw.t0) / tw.dur);
      const e = easeOut(k);
      tw.color.copy(tw.from).lerp(tw.to, e);
      tw.intensity = tw.fromI + (tw.toI - tw.fromI) * e;
      applyLamp(id, tw.color, tw.intensity);
      if (k >= 1) tweens.delete(id); else more = true;
    }

    renderer.render(scene, camera);
    frames++;
    emit('frame', { count: frames });
    if (anchorsDirty) { anchorsDirty = false; emit('anchors', computeAnchors()); }
    if (more) requestRender();
  }

  controls.addEventListener('change', () => { anchorsDirty = true; requestRender(); });
  controls.addEventListener('start', () => { cameraTween = null; });

  // ---------- dollhouse cut: outer walls facing the camera drop to half height ----------

  const camDir = new THREE.Vector3();
  function updateCutaway() {
    const walls = model.walls;
    if (!walls) return;
    camDir.copy(camera.position).sub(controls.target);
    camDir.y = 0;
    if (camDir.lengthSq() < 1e-6) return;
    camDir.normalize();
    // Shadows do not change: full-height shadow-only twins (build.ts) block the sun, not these.
    walls.traverse((o) => {
      const u = o.userData as { wall?: boolean; exterior?: boolean; nx?: number; nz?: number };
      if (!u.wall || !u.exterior) return;
      o.scale.y = u.nx! * camDir.x + u.nz! * camDir.z > 0.3 ? 0.4 : 1;
    });
  }

  // ---------- building ----------

  /** Brings the drawing in step with a layout; returns whether anything was redrawn. */
  function build(next: HomeLayout): boolean {
    const r = model.sync(next);
    for (const id of tweens.keys()) if (r.fixtures.has(id) || !views.has(id)) tweens.delete(id);
    if (r.structure) fitShadow();
    if (r.structure || r.fixtures.size) renderer.shadowMap.needsUpdate = true;
    if (r.changed) {
      anchorsDirty = true;
      // New or changed lamps take the current light state at once (no fade in from dark).
      if (lastHome && r.fixtures.size) setState(lastHome, pending, true, r.fixtures);
    }
    return r.changed;
  }

  function applyLamp(fixtureId: string, color: THREE.Color, intensity: number) {
    const v = views.get(fixtureId);
    if (!v) return;
    const gain = GAIN[v.fixture.kind] ?? 4;
    for (const m of v.emitters) {
      m.emissive.copy(color);
      m.emissiveIntensity = intensity > 0 ? 0.25 + intensity * 2.2 : 0;
      m.color.set(intensity > 0 ? '#fffaf2' : ((m.userData.off as string | undefined) ?? '#d8d1c6'));
    }
    // Shades keep their own colour and glow through it, tinted by the lamp.
    for (const m of v.shades) {
      m.emissive.copy(color).multiply(m.color);
      m.emissiveIntensity = intensity > 0 ? 0.2 + intensity * 1.4 : 0;
    }
    if (v.light) {
      v.light.color.copy(color);
      v.light.intensity = Math.pow(intensity, 1.15) * gain * currentSky.lampGain;
    }
    for (const p of [v.pool, ...v.glows]) {
      const weight = (p.userData.glow as number | undefined) ?? 1;
      (p.material as THREE.MeshBasicMaterial).color.copy(color).multiplyScalar(intensity * 0.42 * weight * currentSky.lampGain);
      p.visible = intensity > 0.002 && weight > 0;
    }
  }

  let currentSky: ResolvedSky = presetSky(opts.timeOfDay ?? 'night');
  let skyMode: SkyMode = 'preset';
  let lastHome: HomeState | null = null;

  /** Fits the sun's shadow box tightly around the home, the light along the sun from its centre. */
  function fitShadow() {
    const fit = fitSunShadow(model.bounds, currentSky.direction, ground.position.y);
    sun.position.copy(fit.position);
    sun.target.position.copy(fit.target);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
    sc.left = fit.left; sc.right = fit.right; sc.top = fit.top; sc.bottom = fit.bottom;
    sc.near = fit.near; sc.far = fit.far;
    sc.updateProjectionMatrix();
    const texel = Math.max(fit.right - fit.left, fit.top - fit.bottom) / shadowMapSize;
    sun.shadow.radius = shadowRadiusFor(currentSky.shadowSoftness, texel);
    sun.shadow.bias = shadowBiasFor(fit.near, fit.far);
  }

  /** Lamps not mid-fade take the new lamp gain at once (fading ones pick it up on their next frame). */
  function reapplyLamps() {
    for (const [id, v] of views) {
      if (tweens.has(id) || !v.userColor || v.userIntensity === undefined) continue;
      applyLamp(id, v.userColor, v.userIntensity);
    }
  }

  function applySky(s: ResolvedSky, mode: SkyMode) {
    const lampGainChanged = Math.abs(s.lampGain - currentSky.lampGain) > 1e-6;
    currentSky = s;
    skyMode = mode;
    model.shadowRoof = mode === 'live';
    sun.color.set(s.sunColor);
    sun.intensity = s.castShadow ? s.sunIntensity : 0;
    sun.castShadow = s.castShadow;
    hemi.color.set(s.hemiSky);
    hemi.groundColor.set(s.hemiGround);
    hemi.intensity = s.hemiIntensity;
    renderer.toneMappingExposure = s.exposure;
    (ground.material as THREE.ShadowMaterial).opacity = s.castShadow ? Math.min(0.32, s.sunIntensity * 0.12) : 0;
    fitShadow();
    renderer.shadowMap.needsUpdate = true;
    if (lampGainChanged) reapplyLamps();
    requestRender();
  }

  function setTimeOfDay(t: TimeOfDay) {
    applySky(presetSky(t), 'preset');
  }

  function setLiveSky(p: LiveSky) {
    applySky(resolveLiveSky(p), 'live');
  }

  function setState(home: HomeState | null, nextPending: Set<string>, instant = false, only?: Set<string>) {
    lastHome = home;
    pending = nextPending;
    const byId = new Map<string, Light>(home?.lights.map((l) => [l.id, l]) ?? []);
    const now = performance.now();
    let changed = instant;
    for (const [id, v] of views) {
      if (only && !only.has(id)) continue;
      const l = v.fixture.hueLightId ? byId.get(v.fixture.hueLightId) : undefined;
      const on = !!l && l.on && l.reachable;
      const [r, g, b] = l ? lightRgb(l) : [1, 0.85, 0.7];
      const to = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
      const toI = on ? Math.max(0.04, l!.brightness / 100) : 0;
      const cur = tweens.get(id);
      if (instant) { applyLamp(id, to, toI); tweens.delete(id); v.userIntensity = toI; v.userColor = to; continue; }
      // Same target as last time: nothing to draw.
      if (v.userColor?.equals(to) && Math.abs((v.userIntensity ?? -1) - toI) < 1e-3) continue;
      const fromColor = cur?.color.clone() ?? v.userColor?.clone() ?? to.clone();
      const fromI = cur?.intensity ?? v.userIntensity ?? 0;
      v.userIntensity = toI;
      v.userColor = to;
      tweens.set(id, { from: fromColor, to, fromI, toI, t0: now, dur: 450, color: fromColor.clone(), intensity: fromI });
      changed = true;
    }
    if (changed) requestRender();
  }

  // ---------- camera ----------

  function homeView() {
    const bounds = model.bounds;
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    center.y = 0;
    // Portrait screens: turn the home so its long side runs up the screen.
    const portrait = camera.aspect < 0.9;
    const longX = size.x >= size.z;
    const azimuth = portrait === longX ? -0.62 + Math.PI / 2 : -0.62;
    const polar = portrait ? 0.78 : 0.86;
    const v = viewFor(center, Math.hypot(size.x, size.z) * (portrait ? 0.86 : 0.8), polar, azimuth);
    // The whole home and every lamp must be on screen and clear of the bars (a phone in portrait
    // crops the turned footprint otherwise): move back until they all project inside.
    if (bounds.isEmpty()) return v;
    const pts: THREE.Vector3[] = [];
    for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) pts.push(new THREE.Vector3(x, y, z));
    for (const [, f] of views) pts.push(f.source.clone());
    const dist = fitDistance(center, polar, azimuth, v.pos.distanceTo(center), pts);
    controls.maxDistance = Math.max(40, dist * 1.25); // a big home on a small phone may need to be further away
    return { pos: new THREE.Vector3().setFromSphericalCoords(dist, polar, azimuth).add(center), target: center.clone() };
  }

  /**
   * Where the home has to fit, in canvas pixels: under the top bar and the sky row, above the scene bar,
   * and 24 px in from every edge, so a 48 px lamp button centred on any lamp is whole and tappable.
   */
  function fitInsets(w: number) {
    const phone = w < 768;
    const top = 12 + 48 + 8 + 48 + 8; // S1 + top bar + S6 + sky row + S6
    const bottom = phone ? 12 + 48 + 8 : 12 + 60 + 8; // S9 + scene bar (chips on the phone) + S6
    const m = 24;
    return { l: m, r: m, t: top + m, b: bottom + m };
  }

  const fitCam = new THREE.PerspectiveCamera();
  const fitV = new THREE.Vector3();
  /** The smallest distance (not less than `base`) at which every point projects inside the free area. */
  function fitDistance(center: THREE.Vector3, polar: number, azimuth: number, base: number, pts: THREE.Vector3[]): number {
    const w = renderer.domElement.clientWidth || el.clientWidth;
    const h = renderer.domElement.clientHeight || el.clientHeight;
    if (!w || !h) return base;
    const ins = fitInsets(w);
    if (w - ins.l - ins.r < 40 || h - ins.t - ins.b < 40) return base; // too small to fit anything: keep the old framing
    fitCam.copy(camera);
    const fits = (d: number) => {
      fitCam.position.setFromSphericalCoords(d, polar, azimuth).add(center);
      fitCam.lookAt(center);
      fitCam.updateMatrixWorld();
      for (const p of pts) {
        fitV.copy(p).project(fitCam);
        if (fitV.z > 1) return false;
        const x = (fitV.x * 0.5 + 0.5) * w, y = (-fitV.y * 0.5 + 0.5) * h;
        if (x < ins.l || x > w - ins.r || y < ins.t || y > h - ins.b) return false;
      }
      return true;
    };
    if (fits(base)) return base;
    let lo = base, hi = base * 1.5;
    for (let i = 0; i < 8 && !fits(hi); i++) { lo = hi; hi *= 1.5; }
    if (!fits(hi)) return hi;
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
    return hi;
  }

  function viewFor(center: THREE.Vector3, span: number, polar: number, azimuth: number) {
    const aspect = Math.max(0.3, camera.aspect);
    const vfov = (camera.fov * Math.PI) / 180;
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
    const fit = Math.min(vfov, hfov);
    const dist = (span * 0.55) / Math.tan(fit / 2) + 1.2;
    const pos = new THREE.Vector3().setFromSphericalCoords(dist, polar, azimuth).add(center);
    return { pos, target: center.clone() };
  }

  function flyTo(v: { pos: THREE.Vector3; target: THREE.Vector3 }, dur = 750) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) dur = 0;
    if (dur === 0) {
      camera.position.copy(v.pos); controls.target.copy(v.target); cameraTween = null;
      controls.update(); anchorsDirty = true; requestRender(); return;
    }
    cameraTween = { p0: camera.position.clone(), p1: v.pos, t0v: controls.target.clone(), t1v: v.target, t0: performance.now(), dur };
    requestRender();
  }

  function focusRoom(roomId: string | null) {
    if (!roomId) { flyTo(homeView()); return; }
    const room = model.layout.rooms.find((r) => r.id === roomId);
    if (!room || !room.polygon?.length) return;
    const xs = room.polygon.map((p) => p[0]);
    const zs = room.polygon.map((p) => p[1]);
    const center = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) + 1.2;
    const sph = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    flyTo(viewFor(center, span, Math.min(0.95, Math.max(0.6, sph.phi)), sph.theta));
  }

  // ---------- anchors ----------

  const v3 = new THREE.Vector3();
  function computeAnchors(): Record<string, Anchor> {
    const out: Record<string, Anchor> = {};
    const w = renderer.domElement.clientWidth;
    const h = renderer.domElement.clientHeight;
    const project = (p: THREE.Vector3): Anchor => {
      v3.copy(p).project(camera);
      const x = (v3.x * 0.5 + 0.5) * w;
      const y = (-v3.y * 0.5 + 0.5) * h;
      return { x, y, visible: v3.z < 1 && x > -20 && y > -20 && x < w + 20 && y < h + 20 };
    };
    for (const [id, v] of views) out[id] = project(v.source);
    for (const r of model.layout.rooms) {
      if (!r.polygon?.length) continue;
      const xs = r.polygon.map((p) => p[0]);
      const zs = r.polygon.map((p) => p[1]);
      out[`room:${r.id}`] = project(new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0.05, (Math.min(...zs) + Math.max(...zs)) / 2));
    }
    return out;
  }

  // ---------- picking ----------

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function toNdc(clientX: number, clientY: number) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  }

  /** The first tagged thing under the pointer, skipping hidden objects and untagged ones (walls). */
  function hitTagged(clientX: number, clientY: number): THREE.Object3D | null {
    toNdc(clientX, clientY);
    const hits = raycaster.intersectObjects(world.children, true);
    for (const h of hits) {
      if (!h.object.visible) continue; // raycasting ignores `visible`; hidden things must not be picked
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData?.kind) o = o.parent;
      if (o) return o;
    }
    return null;
  }

  function pick(clientX: number, clientY: number): EngineRef | null {
    const o = hitTagged(clientX, clientY);
    const kind = o?.userData.kind;
    return kind === 'fixture' || kind === 'furniture' ? { kind, id: o!.userData.id as string } : null;
  }

  // ---------- edit: drag a lamp or a piece of furniture across the floor ----------

  // The pointer is projected onto a level plane at the item's own height (a lamp's light source,
  // a piece of furniture's base), not the floor: under the angled camera a floor hit lands metres
  // behind a ceiling lamp.
  let editMode = false;
  let dragging: EngineRef | null = null;
  let grab: { dx: number; dz: number } | null = null;
  let queuedLayout: HomeLayout | null = null;
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();

  function pointerOnPlane(clientX: number, clientY: number) {
    toNdc(clientX, clientY);
    return raycaster.ray.intersectPlane(plane, hit);
  }

  function beginDrag(target: EngineRef | string, clientX?: number, clientY?: number) {
    const ref: EngineRef = typeof target === 'string' ? { kind: 'fixture', id: target } : target;
    const obj = model.objectFor(ref);
    const height = model.dragHeight(ref);
    dragging = obj && height !== null ? { kind: ref.kind, id: ref.id } : null;
    controls.enabled = !dragging;
    grab = null;
    if (!dragging || !obj) return;
    plane.constant = -height!;
    if (clientX !== undefined && clientY !== undefined && pointerOnPlane(clientX, clientY)) {
      grab = { dx: obj.position.x - hit.x, dz: obj.position.z - hit.z };
    }
  }

  function dragTo(clientX: number, clientY: number) {
    if (!dragging) return;
    const obj = model.objectFor(dragging);
    if (!obj || !pointerOnPlane(clientX, clientY)) return;
    // No grab point from beginDrag: keep the item where it was relative to the first move.
    grab ??= { dx: obj.position.x - hit.x, dz: obj.position.z - hit.z };
    if (!model.moveTo(dragging, hit.x + grab.dx, hit.z + grab.dz)) return;
    anchorsDirty = true;
    requestRender();
  }

  function finishDrag(): EngineRef | null {
    const ref = dragging;
    dragging = null;
    grab = null;
    controls.enabled = true;
    return ref;
  }

  function flushQueuedLayout() {
    if (!queuedLayout) return;
    const next = queuedLayout;
    queuedLayout = null;
    if (build(next)) requestRender();
  }

  function endDrag(): boolean {
    const ref = finishDrag();
    if (!ref) return false;
    const done = model.commit(ref);
    if (done) {
      renderer.shadowMap.needsUpdate = true;
      emit('move', { kind: ref.kind, id: ref.id, position: done.position, roomId: done.roomId });
    }
    anchorsDirty = true;
    flushQueuedLayout();
    requestRender();
    return !!done;
  }

  /** A drag the browser took away (pointercancel): the item goes back, nothing is saved. */
  function cancelDrag() {
    const ref = finishDrag();
    if (!ref) return;
    model.revert(ref);
    anchorsDirty = true;
    flushQueuedLayout();
    requestRender();
  }

  // ---------- pointer: taps select, presses on furniture in edit mode drag it ----------

  const TAP_SLOP = 6;
  let down: { x: number; y: number; t: number; id: number } | null = null;
  let canvasDrag: { pointerId: number; x: number; y: number; moved: boolean } | null = null;

  // Capture phase: on the canvas itself this runs before OrbitControls' own listener, so a press
  // on furniture can switch orbiting off before the controls start a rotate.
  const onDown = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    if (!editMode || dragging || e.button > 0) return;
    const ref = pick(e.clientX, e.clientY);
    if (ref?.kind !== 'furniture') return;
    beginDrag(ref, e.clientX, e.clientY);
    if (!dragging) return;
    canvasDrag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  };
  const onMove = (e: PointerEvent) => {
    const d = canvasDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    // Jitter during a tap is not a drag.
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < TAP_SLOP) return;
    d.moved = true;
    dragTo(e.clientX, e.clientY);
  };
  const onUp = (e: PointerEvent) => {
    const d = canvasDrag;
    if (d && e.pointerId === d.pointerId) {
      canvasDrag = null;
      try { renderer.domElement.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      if (d.moved) { down = null; endDrag(); return; }
      cancelDrag(); // a press without a move: no drag, fall through to the tap
    }
    if (!down || e.pointerId !== down.id) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 600;
    down = null;
    if (moved > TAP_SLOP || !quick) return;
    const o = hitTagged(e.clientX, e.clientY);
    const kind = o?.userData.kind as string | undefined;
    const id = o?.userData.id as string | undefined;
    if (kind === 'fixture' || kind === 'room') emit('select', { kind, id: id! });
    else if (kind === 'furniture' && editMode) emit('select', { kind: 'furniture', id: id! });
    else if (kind === 'furniture' && o!.userData.roomId) emit('select', { kind: 'room', id: o!.userData.roomId as string });
    else emit('select', { kind: 'none', id: null });
  };
  const onCancel = (e: PointerEvent) => {
    if (down?.id === e.pointerId) down = null;
    if (canvasDrag?.pointerId !== e.pointerId) return;
    canvasDrag = null;
    cancelDrag();
  };
  renderer.domElement.addEventListener('pointerdown', onDown, { capture: true });
  renderer.domElement.addEventListener('pointermove', onMove);
  renderer.domElement.addEventListener('pointerup', onUp);
  renderer.domElement.addEventListener('pointercancel', onCancel);

  // ---------- size ----------

  let framed = false;
  const ro = new ResizeObserver(() => {
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    const first = !framed;
    framed = true;
    const pr = pixelRatioFor(window.devicePixelRatio, quality);
    if (renderer.getPixelRatio() !== pr) renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = `${w}px`;
    renderer.domElement.style.height = `${h}px`;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (first) { const v = homeView(); camera.position.copy(v.pos); controls.target.copy(v.target); controls.update(); }
    anchorsDirty = true;
    requestRender();
  });

  // Moving the window to a screen with another pixel density (or zooming) changes
  // devicePixelRatio without resizing the element, so the observer above never hears of it.
  let dprQuery: MediaQueryList | null = null;
  const onDprChange = () => {
    dprQuery?.removeEventListener('change', onDprChange);
    dprQuery = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`) ?? null;
    dprQuery?.addEventListener('change', onDprChange);
    const pr = pixelRatioFor(window.devicePixelRatio, quality);
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (disposed || !w || !h || renderer.getPixelRatio() === pr) return;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    renderer.shadowMap.needsUpdate = true;
    anchorsDirty = true;
    requestRender();
  };

  // iOS drops the GL context when the PWA is backgrounded or memory is tight. three rebuilds its
  // state on restore but draws nothing, and rendering here is on demand: redraw, shadows included.
  const onContextLost = (e: Event) => {
    e.preventDefault();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  };
  const onContextRestored = () => {
    renderer.shadowMap.needsUpdate = true;
    anchorsDirty = true;
    requestRender();
  };
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

  renderer.shadowMap.needsUpdate = true;
  setTimeOfDay(opts.timeOfDay ?? 'night');
  // device-pixel-content-box also fires when only the pixel density changes (Chromium, Firefox);
  // Safari does not know it and throws, so it falls back to the CSS box plus the media query.
  try { ro.observe(el, { box: 'device-pixel-content-box' }); } catch { ro.observe(el); }
  onDprChange();

  const house: House = {
    setLayout(next) {
      // Rebuilding under a dragged item would drop it from the pointer: apply on release.
      if (dragging) { queuedLayout = next; return; }
      if (build(next)) requestRender();
    },
    setState: (h, p) => setState(h, p),
    setTimeOfDay,
    setLiveSky,
    get skyMode() { return skyMode; },
    focusRoom,
    setEditMode(on) {
      editMode = on;
      if (!on) { canvasDrag = null; endDrag(); }
    },
    setActive(a) {
      active = a;
      if (!a && raf) { cancelAnimationFrame(raf); raf = 0; }
      // Shadows too: a context restored while hidden comes back with empty shadow maps.
      if (a) { renderer.shadowMap.needsUpdate = true; anchorsDirty = true; requestRender(); }
    },
    beginDrag, dragTo, endDrag, pick,
    highlight(ref) {
      const cur = model.highlighted;
      if (cur?.kind === ref?.kind && cur?.id === ref?.id) return;
      model.highlight(ref);
      requestRender();
    },
    resetView() { flyTo(homeView()); },
    on(event, fn) {
      const set = (listeners[event] ??= new Set() as never) as Set<typeof fn>;
      set.add(fn);
      return () => set.delete(fn);
    },
    get frames() { return frames; },
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      dprQuery?.removeEventListener('change', onDprChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onDown, { capture: true });
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('pointercancel', onCancel);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      model.dispose();
      disposeObject(scene);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
  return house;
}
