import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { HomeLayout, HomeState, Light, TimeOfDay } from '../../../shared/contract';
import { lightRgb } from '../lib/color';
import {
  buildFixture, buildFloors, buildFurniture, buildWalls, pointInPolygon, sourceOffset, type FixtureView,
} from './build';

export type Quality = 'high' | 'low';
export type Anchor = { x: number; y: number; visible: boolean };
export type EngineEvents = {
  select: { kind: 'fixture' | 'room' | 'none'; id: string | null };
  move: { fixtureId: string; position: [number, number, number]; roomId: string | null };
  anchors: Record<string, Anchor>;
  frame: { count: number };
};
type Handler<K extends keyof EngineEvents> = (e: EngineEvents[K]) => void;

export type House = {
  setLayout(layout: HomeLayout): void;
  setState(home: HomeState | null, pending: Set<string>): void;
  setTimeOfDay(t: TimeOfDay): void;
  focusRoom(roomId: string | null): void;
  setEditMode(on: boolean): void;
  setActive(active: boolean): void;
  /** Start dragging a lamp; pass the pointer so the lamp keeps its offset under the finger. */
  beginDrag(fixtureId: string, clientX?: number, clientY?: number): void;
  dragTo(clientX: number, clientY: number): void;
  /** Ends a drag. Emits 'move' (and returns true) only if the lamp actually moved. */
  endDrag(): boolean;
  resetView(): void;
  on<K extends keyof EngineEvents>(event: K, fn: Handler<K>): () => void;
  readonly frames: number;
  dispose(): void;
};

type Sky = { sun: string; sunIntensity: number; sunDir: [number, number, number]; sky: string; ground: string; hemi: number; exposure: number; lampGain: number };

export const SKIES: Record<TimeOfDay, Sky> = {
  sunrise: { sun: '#ffb47e', sunIntensity: 1.7, sunDir: [6, 3.2, 4], sky: '#f3c7a1', ground: '#3b2b22', hemi: 0.75, exposure: 1.0, lampGain: 0.7 },
  afternoon: { sun: '#fff3e2', sunIntensity: 2.8, sunDir: [3, 9, 5], sky: '#dde6ec', ground: '#5c4b3c', hemi: 1.1, exposure: 0.95, lampGain: 0.55 },
  sunset: { sun: '#ff9659', sunIntensity: 1.6, sunDir: [-7, 2.6, 3], sky: '#e9a07a', ground: '#2b1f19', hemi: 0.55, exposure: 1.05, lampGain: 0.85 },
  blue_hour: { sun: '#7389c4', sunIntensity: 0.35, sunDir: [-5, 4, -4], sky: '#4c5e8e', ground: '#16120f', hemi: 0.32, exposure: 1.15, lampGain: 1 },
  night: { sun: '#8ea2d6', sunIntensity: 0.16, sunDir: [-3, 8, -5], sky: '#26304e', ground: '#0d0b0a', hemi: 0.16, exposure: 1.2, lampGain: 1 },
};

const GAIN: Record<string, number> = { ceiling: 7, pendant: 5, floor_lamp: 4.5, table_lamp: 2.4, strip: 2.6, spot: 3.2, bulb: 4 };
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
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
  sun.shadow.mapSize.setScalar(quality === 'high' ? 2048 : 1024);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 4;
  const sc = sun.shadow.camera;
  sc.left = -9; sc.right = 9; sc.top = 9; sc.bottom = -9; sc.near = 0.5; sc.far = 40;
  scene.add(sun, sun.target);

  const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.ShadowMaterial({ opacity: 0.25 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.34;
  ground.receiveShadow = true;
  scene.add(ground);

  const world = new THREE.Group();
  scene.add(world);
  let structure: THREE.Group | null = null;
  let structureKey = '';
  let layout = opts.layout;
  let views = new Map<string, FixtureView>();
  const tweens = new Map<string, LampTween>();
  const maxLights = quality === 'high' ? 16 : 8;
  let bounds = new THREE.Box3();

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
    if (!structure) return;
    camDir.copy(camera.position).sub(controls.target);
    camDir.y = 0;
    if (camDir.lengthSq() < 1e-6) return;
    camDir.normalize();
    let changed = false;
    structure.traverse((o) => {
      const u = o.userData as { wall?: boolean; exterior?: boolean; nx?: number; nz?: number };
      if (!u.wall || !u.exterior) return;
      const target = u.nx! * camDir.x + u.nz! * camDir.z > 0.3 ? 0.4 : 1;
      if (o.scale.y !== target) { o.scale.y = target; changed = true; }
    });
    if (changed) renderer.shadowMap.needsUpdate = true;
  }

  // ---------- building ----------

  function build(next: HomeLayout) {
    layout = next;
    const key = JSON.stringify([next.rooms, next.walls, next.furniture]);
    if (key !== structureKey) {
      if (structure) { world.remove(structure); disposeTree(structure); }
      structure = new THREE.Group();
      structure.add(buildFloors(next), buildWalls(next.walls), buildFurniture(next.furniture));
      world.add(structure);
      structureKey = key;
      bounds = new THREE.Box3().setFromObject(structure);
    }
    for (const v of views.values()) { world.remove(v.group); disposeTree(v.group); }
    views = new Map();
    tweens.clear();
    next.fixtures.forEach((f, i) => {
      const v = buildFixture(f, i < maxLights);
      views.set(f.id, v);
      world.add(v.group);
    });
    renderer.shadowMap.needsUpdate = true;
    anchorsDirty = true;
  }

  function applyLamp(fixtureId: string, color: THREE.Color, intensity: number) {
    const v = views.get(fixtureId);
    if (!v) return;
    const gain = GAIN[v.fixture.kind] ?? 4;
    for (const m of v.emitters) {
      m.emissive.copy(color);
      m.emissiveIntensity = intensity > 0 ? 0.25 + intensity * 2.2 : 0;
      m.color.set(intensity > 0 ? '#fffaf2' : '#d8d1c6');
    }
    if (v.light) {
      v.light.color.copy(color);
      v.light.intensity = Math.pow(intensity, 1.15) * gain * currentSky.lampGain;
    }
    (v.pool.material as THREE.MeshBasicMaterial).color.copy(color).multiplyScalar(intensity * 0.42 * currentSky.lampGain);
    v.pool.visible = intensity > 0.002;
  }

  let currentSky = SKIES[opts.timeOfDay ?? 'night'];
  let lastHome: HomeState | null = null;

  function setTimeOfDay(t: TimeOfDay) {
    const s = SKIES[t];
    currentSky = s;
    sun.color.set(s.sun);
    sun.intensity = s.sunIntensity;
    sun.position.set(...s.sunDir).normalize().multiplyScalar(18);
    hemi.color.set(s.sky);
    hemi.groundColor.set(s.ground);
    hemi.intensity = s.hemi;
    renderer.toneMappingExposure = s.exposure;
    (ground.material as THREE.ShadowMaterial).opacity = Math.min(0.32, s.sunIntensity * 0.12);
    renderer.shadowMap.needsUpdate = true;
    if (lastHome) setState(lastHome, pending, true);
    requestRender();
  }

  function setState(home: HomeState | null, nextPending: Set<string>, instant = false) {
    lastHome = home;
    pending = nextPending;
    const byId = new Map<string, Light>(home?.lights.map((l) => [l.id, l]) ?? []);
    const now = performance.now();
    let changed = instant;
    for (const [id, v] of views) {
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
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    center.y = 0;
    // Portrait screens: turn the home so its long side runs up the screen.
    const portrait = camera.aspect < 0.9;
    const longX = size.x >= size.z;
    const azimuth = portrait === longX ? -0.62 + Math.PI / 2 : -0.62;
    return viewFor(center, Math.hypot(size.x, size.z) * (portrait ? 0.86 : 0.8), portrait ? 0.78 : 0.86, azimuth);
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
    const room = layout.rooms.find((r) => r.id === roomId);
    if (!room) return;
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
    for (const r of layout.rooms) {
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

  let down: { x: number; y: number; t: number } | null = null;
  const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = (e: PointerEvent) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const quick = performance.now() - down.t < 600;
    down = null;
    if (moved > 6 || !quick) return;
    toNdc(e.clientX, e.clientY);
    const hits = raycaster.intersectObjects(world.children, true);
    for (const hit of hits) {
      if (!hit.object.visible) continue; // raycasting ignores `visible`; hidden things must not be picked
      let o: THREE.Object3D | null = hit.object;
      while (o && !o.userData?.kind) o = o.parent;
      if (!o) continue;
      if (o.userData.kind === 'fixture') { emit('select', { kind: 'fixture', id: o.userData.id }); return; }
      if (o.userData.kind === 'room') { emit('select', { kind: 'room', id: o.userData.id }); return; }
      if (o.userData.kind === 'furniture' && o.userData.roomId) { emit('select', { kind: 'room', id: o.userData.roomId }); return; }
    }
    emit('select', { kind: 'none', id: null });
  };
  renderer.domElement.addEventListener('pointerdown', onDown);
  renderer.domElement.addEventListener('pointerup', onUp);

  // ---------- edit: drag a lamp across the floor ----------

  // The pointer is projected onto a level plane at the hotspot's own height (the lamp's light
  // source), not the floor: under the angled camera a floor hit lands metres behind a ceiling lamp.
  let dragging: FixtureView | null = null;
  let grab: { dx: number; dz: number } | null = null;
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();

  function pointerOnPlane(clientX: number, clientY: number) {
    toNdc(clientX, clientY);
    return raycaster.ray.intersectPlane(plane, hit);
  }

  function beginDrag(fixtureId: string, clientX?: number, clientY?: number) {
    dragging = views.get(fixtureId) ?? null;
    controls.enabled = !dragging;
    grab = null;
    if (!dragging) return;
    plane.constant = -dragging.source.y;
    if (clientX !== undefined && clientY !== undefined && pointerOnPlane(clientX, clientY)) {
      grab = { dx: dragging.group.position.x - hit.x, dz: dragging.group.position.z - hit.z };
    }
  }

  function dragTo(clientX: number, clientY: number) {
    if (!dragging) return;
    if (!pointerOnPlane(clientX, clientY)) return;
    // No grab point from beginDrag: keep the lamp where it was relative to the first move.
    grab ??= { dx: dragging.group.position.x - hit.x, dz: dragging.group.position.z - hit.z };
    const x = THREE.MathUtils.clamp(hit.x + grab.dx, bounds.min.x + 0.15, bounds.max.x - 0.15);
    const z = THREE.MathUtils.clamp(hit.z + grab.dz, bounds.min.z + 0.15, bounds.max.z - 0.15);
    dragging.group.position.x = x;
    dragging.group.position.z = z;
    dragging.source.set(x, dragging.group.position.y + sourceOffset(dragging.fixture.kind), z);
    anchorsDirty = true;
    requestRender();
  }

  function endDrag(): boolean {
    const v = dragging;
    dragging = null;
    grab = null;
    controls.enabled = true;
    if (!v) return false;
    const p = v.group.position;
    const [x0, , z0] = v.fixture.position;
    // A tap (or a wobble under the threshold) is not a move: nothing to save.
    if (Math.abs(p.x - x0) < 0.005 && Math.abs(p.z - z0) < 0.005) return false;
    const position: [number, number, number] = [round2(p.x), round2(p.y), round2(p.z)];
    const room = layout.rooms.find((r) => pointInPolygon([p.x, p.z], r.polygon));
    v.fixture = { ...v.fixture, position, roomId: room?.id ?? v.fixture.roomId };
    renderer.shadowMap.needsUpdate = true;
    emit('move', { fixtureId: v.fixture.id, position, roomId: room?.id ?? null });
    requestRender();
    return true;
  }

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

  build(opts.layout);
  setTimeOfDay(opts.timeOfDay ?? 'night');
  // device-pixel-content-box also fires when only the pixel density changes (Chromium, Firefox);
  // Safari does not know it and throws, so it falls back to the CSS box plus the media query.
  try { ro.observe(el, { box: 'device-pixel-content-box' }); } catch { ro.observe(el); }
  onDprChange();

  const house: House = {
    setLayout(next) {
      if (dragging) return;
      build(next);
      if (lastHome) setState(lastHome, pending, true);
      requestRender();
    },
    setState: (h, p) => setState(h, p),
    setTimeOfDay,
    focusRoom,
    setEditMode(on) { if (!on) endDrag(); },
    setActive(a) {
      active = a;
      if (!a && raf) { cancelAnimationFrame(raf); raf = 0; }
      // Shadows too: a context restored while hidden comes back with empty shadow maps.
      if (a) { renderer.shadowMap.needsUpdate = true; anchorsDirty = true; requestRender(); }
    },
    beginDrag, dragTo, endDrag,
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
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      disposeTree(scene);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
  return house;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function disposeTree(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
  });
}

