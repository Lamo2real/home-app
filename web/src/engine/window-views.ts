/**
 * The views out of the windows in 3D (docs/WINDOW-VIEWS.md "In 3D"). Round each window with photos stands a curved
 * wall of them, BACKDROP.radius metres out: straight out shows the 'front' photo, to the sides the 'left' and
 * 'right' ones, blended where they meet (lib/window-views.ts viewWeights), and the 'day' and 'night' photos
 * crossfade as the time of day changes.
 *
 * Drawn only while walking (from the dollhouse the walls would stand in the way of the home), and only where window
 * glass of that window was drawn (the stencil, set by the glass in build.ts), so a backdrop never shows inside
 * another room or through another window.
 * Photos load when a walk starts, only for the windows of the room you stand in, the current time's first; they
 * are freed when you leave that room or the walk ends. Nothing draws while nothing changes.
 */
import * as THREE from 'three';
import type { HomeLayout, WindowViews, WindowViewTime } from '../../../shared/contract';
import { WALK } from '../lib/walk';
import {
  ANGLE_DEG, ANGLES, BACKDROP, FADE_MS, findWindow, TIMES, viewSlots, viewWeights, windowFrame, type ViewSlot, type ViewSlots,
} from '../lib/window-views';
import { registerMaterial } from './light/materials';
import { drawsPlain } from './light/no-card';
import { M } from './materials/palette';

/** Loads one photo as a texture, at most `maxSide` pixels on its long side. */
export type LoadTexture = (slot: ViewSlot, maxSide: number) => Promise<THREE.Texture>;

/** Drawn after the glass (renderOrder 0), so the stencil is set when the backdrops test it. */
const AFTER_GLASS = 10;
/** The glass once more, over the photos: what it mirrors of the lit room lies over the view as over anything outside. */
const OVER_PHOTOS = AFTER_GLASS + 1;
const PANE = new THREE.BoxGeometry(1, 1, 0.02);
const stencils = new Map<string, number>();
/**
 * The stencil number a window's glass writes and only its own view tests (1..255), so the view of one window never
 * shows through another's glass. The same for an id for as long as the page is open.
 */
export function windowStencil(id: string): number {
  let n = stencils.get(id);
  if (n === undefined) { n = (stencils.size % 255) + 1; stencils.set(id, n); }
  return n;
}
/** As build.ts draws a window that does not say. */
const WINDOW = { sill: 0.45, head: 2.15 } as const;
/** Columns of the curved wall: one every 2.5 degrees, fine enough for the blend weights to be smooth. */
const COLUMNS = 76;
/** How far up and down the photos reach from eye height, degrees. */
const REACH = 60;

const HALF_TAN = Math.tan((BACKDROP.half * Math.PI) / 180);

const vertexShader = /* glsl */ `
attribute vec3 weights;
attribute vec2 at;
varying vec3 vWeights;
varying vec2 vAt;
void main() {
  vWeights = weights;
  vAt = at;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // It looks BACKDROP.radius metres away, but nothing built outside from BACKDROP.hides on may stand in front of the real
  // view: its depth is that nearer place's, k of the way along the same line of sight.
  vec2 cam = cameraPosition.xz - modelMatrix[3].xz, way = (modelMatrix * vec4(position, 1.0)).xz - cameraPosition.xz;
  float a = dot(way, way), b = dot(cam, way);
  float k = (sqrt(max(0.0, b * b - a * (dot(cam, cam) - ${(BACKDROP.hides ** 2).toFixed(1)}))) - b) / a;
  gl_Position.z += projectionMatrix[3][2] * (1.0 / k - 1.0);
}`;

// Six photos: day left, front, right, then night. vAt.x: degrees from straight out; vAt.y: height above the eye
// over the distance. Each photo is spread over its own BACKDROP.half either side; ImageBitmaps are not flipped.
const fragmentShader = /* glsl */ `
uniform sampler2D t0; uniform sampler2D t1; uniform sampler2D t2;
uniform sampler2D t3; uniform sampler2D t4; uniform sampler2D t5;
uniform float uAspect[6];
uniform float uDim[6];
uniform float uNight;
varying vec3 vWeights;
varying vec2 vAt;
vec3 photo(sampler2D t, float center, float aspect, float dim) {
  float u = 0.5 + (vAt.x - center) / ${(2 * BACKDROP.half).toFixed(1)};
  float v = 0.5 + vAt.y * aspect / ${(2 * HALF_TAN).toFixed(6)};
  return texture2D(t, vec2(clamp(u, 0.0, 1.0), 1.0 - clamp(v, 0.0, 1.0))).rgb * dim;
}
const float LEFT_DEG = ${ANGLE_DEG.left.toFixed(1)};
const float RIGHT_DEG = ${ANGLE_DEG.right.toFixed(1)};
void main() {
  vec3 day = photo(t0, LEFT_DEG, uAspect[0], uDim[0]) * vWeights.x + photo(t1, 0.0, uAspect[1], uDim[1]) * vWeights.y
    + photo(t2, RIGHT_DEG, uAspect[2], uDim[2]) * vWeights.z;
  vec3 night = photo(t3, LEFT_DEG, uAspect[3], uDim[3]) * vWeights.x + photo(t4, 0.0, uAspect[4], uDim[4]) * vWeights.y
    + photo(t5, RIGHT_DEG, uAspect[5], uDim[5]) * vWeights.z;
  gl_FragColor = vec4(mix(day, night, uNight), 1.0);
  #include <colorspace_fragment>
}`;

/** The curved wall in the window's own frame: +z is straight out, the eye at y = WALK.eye, the window at 0. */
export function backdropGeometry(): THREE.BufferGeometry {
  const r = BACKDROP.radius;
  const reach = Math.tan((REACH * Math.PI) / 180);
  const pos: number[] = [], weights: number[] = [], at: number[] = [], index: number[] = [];
  for (let c = 0; c <= COLUMNS; c++) {
    const deg = -BACKDROP.span + (2 * BACKDROP.span * c) / COLUMNS;
    const rad = (deg * Math.PI) / 180;
    const w = viewWeights(deg);
    for (const up of [-reach, reach]) {
      // Positive degrees are to the right as you look out along +z: that is -x.
      pos.push(-Math.sin(rad) * r, WALK.eye + up * r, Math.cos(rad) * r);
      weights.push(...w);
      at.push(deg, up);
    }
    if (c < COLUMNS) { const k = c * 2; index.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('weights', new THREE.Float32BufferAttribute(weights, 3));
  g.setAttribute('at', new THREE.Float32BufferAttribute(at, 2));
  g.setIndex(index);
  return g;
}

type Backdrop = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; slots: ViewSlots; roomId: string | null };
type Loaded = { texture: THREE.Texture | null; url: string; failed: boolean };

export class WindowViewLayer {
  /** Goes in the scene, outside the pickable world. The engine shows it while you stand in a room. */
  readonly root = new THREE.Group();
  private readonly geometry = backdropGeometry();
  private readonly backdrops = new Map<string, Backdrop>();
  /** Photos by file (lib viewKey): loaded, loading (texture null) or failed. */
  private readonly textures = new Map<string, Loaded>();
  private layout: HomeLayout;
  private views: WindowViews[] = [];
  private shown = false;
  /** The room you stand in, and the one the camera behind you is in: only their windows' photos are loaded and drawn. */
  private room: string | null = null;
  private also: string | null = null;
  private night = 0;
  private target = 0;
  private fade: { from: number; t0: number | null } | null = null;
  private disposed = false;

  constructor(layout: HomeLayout, private readonly load: LoadTexture, private readonly maxSide: number, private readonly changed: () => void) {
    this.layout = layout;
    this.root.name = 'window-views';
    this.root.visible = false;
  }

  setLayout(layout: HomeLayout) { this.layout = layout; this.rebuild(); }

  setViews(views: WindowViews[]) { this.views = views; this.rebuild(); }

  /** Walking: load what is needed and draw it. Not walking: free every photo. */
  setShown(on: boolean) {
    if (on === this.shown) return;
    this.shown = on;
    if (!on) { for (const key of [...this.textures.keys()]) this.free(key); this.fade = null; this.night = this.target; this.apply(); }
    this.request();
  }

  /**
   * The room you stand in now, and the one the camera is in. Another one than yours it looked from stays with yours, so a
   * camera going in and out of a doorway loads nothing twice; the photos of a room you left are freed.
   */
  setRoom(roomId: string | null, camera: string | null = null) {
    const also = camera && camera !== roomId ? camera : roomId === this.room ? this.also : null;
    if (roomId === this.room && also === this.also) return;
    this.room = roomId;
    this.also = also;
    this.rebuild();
  }

  /** 0 day .. 1 night. Fades while walking (once the photos it fades to are in), else at once. */
  setNight(n: number, instant = false) {
    if (Math.abs(n - this.target) < 1e-3 && !instant) return;
    this.target = n;
    if (instant || !this.shown) { this.night = n; this.fade = null; this.apply(); return; }
    this.fade = { from: this.night, t0: null };
    this.request();
  }

  /** One frame: true while the fade still runs. */
  tick(now: number): boolean {
    const f = this.fade;
    if (!f) return false;
    if (!this.ready(this.target >= 0.5 ? 'night' : 'day')) return false; // a load finishing books the next frame
    f.t0 ??= now;
    const k = Math.min(1, (now - f.t0) / FADE_MS);
    this.night = f.from + (this.target - f.from) * k;
    if (k >= 1) this.fade = null;
    this.apply();
    return this.fade !== null;
  }

  /** Tests: windows with a backdrop, those drawn now, photos loaded, and how far to night. */
  get stats() {
    return {
      windows: this.backdrops.size,
      drawn: [...this.backdrops.values()].filter((b) => b.mesh.visible).length,
      loaded: [...this.textures.values()].filter((t) => t.texture).length,
      night: this.night,
    };
  }

  dispose() {
    this.disposed = true;
    for (const key of [...this.textures.keys()]) this.free(key);
    for (const b of this.backdrops.values()) b.mesh.material.dispose();
    this.backdrops.clear();
    this.geometry.dispose();
  }

  private rebuild() {
    const want = new Map<string, ViewSlots>();
    for (const wv of this.views) {
      const slots = viewSlots(wv.views);
      if (slots && findWindow(this.layout, wv.windowId)) want.set(wv.windowId, slots);
    }
    for (const [id, b] of this.backdrops) {
      if (want.has(id)) continue;
      this.root.remove(b.mesh);
      b.mesh.material.dispose();
      this.backdrops.delete(id);
    }
    for (const [id, slots] of want) {
      const ref = findWindow(this.layout, id)!;
      const frame = windowFrame(this.layout, ref.wall, ref.index);
      if (!frame) continue;
      let b = this.backdrops.get(id);
      if (!b) {
        b = { mesh: this.makeMesh(windowStencil(id)), slots, roomId: frame.roomId };
        b.mesh.name = `window-view:${id}`;
        this.backdrops.set(id, b);
        this.root.add(b.mesh);
      }
      b.slots = slots;
      b.roomId = frame.roomId;
      b.mesh.position.set(frame.center[0], 0, frame.center[1]);
      b.mesh.rotation.y = Math.atan2(frame.out[0], frame.out[1]);
      const o = this.layout.walls[ref.wall]!.openings![ref.index]!, sill = o.sill ?? WINDOW.sill, head = o.head ?? WINDOW.head, pane = b.mesh.children[0];
      if (pane) { pane.position.y = (sill + head) / 2; pane.scale.set(Math.max(0.01, o.width), Math.max(0.01, head - sill), 1); }
    }
    const used = this.usedKeys();
    for (const key of [...this.textures.keys()]) if (!used.has(key)) this.free(key);
    this.apply();
    this.request();
  }

  private makeMesh(stencil: number) {
    const uniforms: Record<string, THREE.IUniform> = { uAspect: { value: new Array(6).fill(1) }, uDim: { value: new Array(6).fill(1) }, uNight: { value: 0 } };
    for (let i = 0; i < 6; i++) uniforms[`t${i}`] = { value: null };
    const m = registerMaterial(new THREE.ShaderMaterial({
      uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide, transparent: true, depthWrite: false, toneMapped: false,
      stencilWrite: true, stencilRef: stencil, stencilFunc: THREE.EqualStencilFunc,
      stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
    }), { outside: false, finished: true });
    const mesh = new THREE.Mesh(this.geometry, m);
    mesh.renderOrder = AFTER_GLASS;
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    if (!drawsPlain()) {
      const pane = new THREE.Mesh(PANE, M.glass);
      pane.renderOrder = OVER_PHOTOS;
      pane.raycast = () => {};
      pane.onBeforeRender = () => { M.glass.stencilRef = stencil; };
      mesh.add(pane);
    }
    return mesh;
  }

  /** The photos the backdrops show at the current mix: one time, or both while fading. */
  private usedKeys(times: readonly WindowViewTime[] = TIMES): Set<string> {
    const out = new Set<string>();
    for (const b of this.here()) for (const t of times) for (const a of ANGLES) out.add(b.slots[t][a].key);
    return out;
  }

  /** The backdrops of the windows of the room you stand in (and of the camera's). */
  private here(): Backdrop[] {
    return [...this.backdrops.values()].filter((b) => this.isHere(b));
  }

  private isHere(b: Backdrop) { return b.roomId !== null && (b.roomId === this.room || b.roomId === this.also); }

  private neededTimes(): WindowViewTime[] {
    const out: WindowViewTime[] = [];
    if (this.night < 1 - 1e-3 || this.target < 1 - 1e-3) out.push('day');
    if (this.night > 1e-3 || this.target > 1e-3) out.push('night');
    // The time it fades to first, so the fade starts as soon as possible.
    return this.target >= 0.5 ? out.reverse() : out;
  }

  /** Every photo of this time loaded, or failed (that backdrop then hides: the window looks as before). */
  private ready(time: WindowViewTime): boolean {
    for (const b of this.here()) {
      for (const a of ANGLES) {
        const t = this.textures.get(b.slots[time][a].key);
        if (!t?.texture && !t?.failed) return false;
      }
    }
    return true;
  }

  /** Starts loading what the current mix needs, if walking. */
  private request() {
    if (!this.shown || this.disposed) return;
    for (const time of this.neededTimes()) {
      for (const b of this.here()) for (const a of ANGLES) this.fetch(b.slots[time][a]);
    }
  }

  private fetch(slot: ViewSlot) {
    const got = this.textures.get(slot.key);
    // A failed photo is tried again only with a new link (the list is read again while walking).
    if (got && (!got.failed || got.url === slot.url)) return;
    const entry: Loaded = { texture: null, url: slot.url, failed: false };
    this.textures.set(slot.key, entry);
    this.load(slot, this.maxSide).then((texture) => {
      if (this.textures.get(slot.key) !== entry || this.disposed || !this.shown) { texture.dispose(); return; }
      entry.texture = texture;
      this.apply();
      this.changed();
    }, (e: unknown) => {
      if (this.textures.get(slot.key) !== entry) return;
      entry.failed = true;
      console.warn('A window view did not load.', e);
      this.changed(); // a fade waiting for it goes on
    });
  }

  private free(key: string) {
    this.textures.get(key)?.texture?.dispose();
    this.textures.delete(key);
  }

  /** Puts the photos and the mix on each backdrop; a backdrop shows only once every photo it draws now is in. */
  private apply() {
    const times = TIMES.filter((t) => (t === 'day' ? this.night < 1 - 1e-3 : this.night > 1e-3));
    for (const b of this.backdrops.values()) {
      const u = b.mesh.material.uniforms;
      let complete = this.shown && this.isHere(b);
      TIMES.forEach((t, ti) => ANGLES.forEach((a, ai) => {
        const i = ti * 3 + ai;
        const slot = b.slots[t][a];
        const tex = this.textures.get(slot.key)?.texture ?? null;
        u[`t${i}`]!.value = tex;
        (u.uAspect!.value as number[])[i] = slot.size[0] / Math.max(1, slot.size[1]);
        (u.uDim!.value as number[])[i] = slot.dim;
        if (!tex && times.includes(t)) complete = false;
      }));
      u.uNight!.value = this.night;
      b.mesh.visible = complete;
    }
  }
}
