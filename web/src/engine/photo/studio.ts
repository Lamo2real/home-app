/**
 * Photographs of the home, taken by the app itself (docs/LOOK.md "Photographs"). Light adds up, so a room is drawn once
 * for each light on its own (the sky, the sun, each lamp and its shade), in plain white, from many spots inside that light
 * so its shadows are soft, and with the light that bounces off walls and floors. Every scene, brightness and colour is
 * then only a sum of those layers. Nothing here touches the picture on screen: it has a scene of its own, works a few
 * drawings at a time when asked to, and puts the renderer back as it was after each step.
 */
import * as THREE from 'three';
import { compileAndWait, flatReady, type Compiler } from '../compile-wait';
import { noCard } from '../light/no-card';
import { cast, photoWorld, type P3, type PhotoWorld, type RGB3 } from '../../lib/photo-rays';
import { brightness, coolness, dimness, exposure, lampShare, lifted, seenLamp, whiteBalance, type PhotoSky } from '../../lib/photo-sky';
import { inPicture, PHOTO_ASPECT, pictureRay, type PhotoSpot } from '../../lib/photo-spot';
import { SHADOW_LAYER } from '../build';
import { rehearse } from '../materials/library';
import { smallScreen } from '../light/pace';
import { slimShadow } from '../light/still';
import { darkroom, faces, NO_CAP, paper, type Darkroom } from './prints';
import { buildSet, type HomeModel, type PhotoSet, type SetLamp } from './set';

/** What the light layers must hold: how carefully the sky, whether the sun and from where, and which lamps. */
export type PhotoWant = { sky: 'day' | 'night'; sun: P3 | null; lamps: readonly string[] };
export type PhotoLight = { sky: PhotoSky; lamps: ReadonlyMap<string, { rgb: RGB3; level: number }>; /** 1: a lamp of the room itself is on; 0.5: only a light from the next room; 0: none. */ lit: number };
export type PhotoSession = {
  /** Draws the layers that are missing; each step is a drawing or two. Yields a promise when it has to wait. */
  draw(want: PhotoWant): Generator<void | Promise<unknown>, void>;
  print(light: PhotoLight): Promise<Blob | null>;
  /** The graphics were lost since it was opened, and its layers with them: open another. */
  readonly over: boolean;
  /** `next`: another room of the same home comes right after: the copy of the home and its shaders are handed on. */
  close(next?: boolean): void;
};
/**
 * What a home brings in only after its first picture: the pictures of its surfaces, the models of its furniture. `begin`
 * asks for them if nothing has yet (Rooms opened first); 'missing': they have come, but not all of them.
 */
export type Finer = { begin(): void; state(): 'coming' | 'here' | 'missing'; /** While you walk: what is open for the camera behind you stands there again (`false`: open as it was). */ whole?(on: boolean): void };
/** What stands out of the windows: the street (engine/street/in-home.ts) and before it the home's own building, `house`. */
export type Outside = { /** A photograph is about to use the graphics card. */ busy?(): void; readonly on: boolean; readonly house: boolean; want(): void; lend(night: boolean, street: boolean, use: (scene: THREE.Scene, lift: number) => void): boolean; /** Draws the next thing whose shader is new to such a picture; true while there are more (light/warm.ts). */ step?(scene: THREE.Scene, eye: THREE.Camera): boolean };
export type Studio = {
  /** The street outside is there to be photographed; `want` asks for it. Without it a made-up yard stands outside. */
  readonly street: { readonly on: boolean; want(): void };
  /** Whether the home is as fine as it gets; asks for what is still missing. */
  finer(): ReturnType<Finer['state']>;
  open(o: { roomId: string; spot: PhotoSpot; width: number; height: number; world?: PhotoWorld; /** The real street outside, when there is one. */ street?: boolean; /** 1: as good as it gets; less: fewer drawings. */ care?: number }): PhotoSession;
  /** Runs a step with the renderer set for photographs, then puts it back. */
  own<T>(go: () => T): T;
  /** Resolves when the graphics chip has done what it was given. */
  settled(): Promise<void>;
  /** False when the graphics are lost or cannot do this. */
  readonly able: boolean;
  /** No graphics chip at all: the processor draws, which would take minutes. */
  readonly weak: boolean;
};

/** How strong each kind of lamp is, candela-like: only their proportions matter, the camera sets the rest. */
const POWER: Record<string, number> = { ceiling: 7, pendant: 5, chandelier: 8, wall: 2.6, floor_lamp: 4.5, table_lamp: 2.4, spot: 4, track: 4.5, recessed: 5, strip: 2.6, bulb: 4 };
/** The wall right behind a TV with its backlight full on, after dark and by day: brighter than the room, and still seen in daylight. */
const HALO_NIGHT = 5, HALO_DAY = 12;
/** Drawings for each layer at full care: directions of sky, spots on the sun, spots inside a lamp, and rays that bounce. */
const COUNT = { shape: 12, sky: 200, skyBounce: 72, nightSky: 72, nightSkyBounce: 30, sun: 36, sunBounce: 40, lamp: 14, lampBounce: 26, glow: 6 };

/** Copying the home goes on for this long at a time, ms. */
const COPY_MS = 5;

const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
/** The same numbers every time, so the same home gives the same photograph. */
const dice = (seed: number) => { let q = seed; return () => ((q = (q * 16807) % 2147483647) - 1) / 2147483646; };
const v3 = (p: P3) => new THREE.Vector3(p[0], p[1], p[2]);
const p3 = (v: THREE.Vector3): P3 => [v.x, v.y, v.z];

/** Which sky a direction shows: part above, part edge, or the light the street throws back up. */
const skyParts = (y: number): [string, number][] => { if (y < 0) return [['skyG', 1]]; const t = (1 - y) ** 3; return [['skyZ', 1 - t], ['skyH', t]]; };

export function createStudio(renderer: THREE.WebGLRenderer, home: () => HomeModel, gone: () => boolean, late?: Finer, outside?: Outside): Studio {
  // Asked for only when a photograph is wanted: a home that never takes one is not touched.
  const context = () => renderer.getContext() as WebGL2RenderingContext;
  const able = () => { if (gone()) return false; const gl = context(); return !gl.isContextLost() && !!gl.getExtension('EXT_color_buffer_float'); };
  // A phone takes the graphics from an app that was away. When they come back, what was drawn before is gone.
  let life = 0;
  const built = (scene: THREE.Object3D, eye: THREE.Camera) => compileAndWait(renderer as unknown as Compiler, scene, eye, () => !gone(), undefined, 60_000);
  renderer.domElement.addEventListener('webglcontextlost', () => { life++; });
  /** The copy of the home the last session left for the next one, and the darkroom with its shaders. */
  let spare: { layout: HomeModel['layout']; life: number; set: PhotoSet; dark: Darkroom } | null = null;
  const clearSpare = () => { spare?.set.dispose(); spare?.dark.dispose(); spare = null; };
  const clear = new THREE.Color();
  const own = <T>(go: () => T): T => {
    const map = renderer.shadowMap, was = { auto: map.autoUpdate, needs: map.needsUpdate, clear: renderer.autoClear, alpha: renderer.getClearAlpha(), clip: renderer.clippingPlanes };
    renderer.getClearColor(clear);
    map.autoUpdate = true; renderer.autoClear = false; renderer.clippingPlanes = []; renderer.setClearColor(0x000000, 0);
    outside?.busy?.();
    try { return rehearse(go); } finally {
      renderer.setRenderTarget(null);
      map.autoUpdate = was.auto; map.needsUpdate = was.needs; renderer.autoClear = was.clear; renderer.clippingPlanes = was.clip; renderer.setClearColor(clear, was.alpha);
    }
  };

  const open: Studio['open'] = ({ roomId, spot, width: W, height: H, world: given, street = false, care = 1 }) => {
    const world = given ?? photoWorld(home().layout), born = life;
    const some = (n: number) => Math.max(4, Math.round(n * care));
    const rnd = dice(1234567), shake = dice(7654321);
    const layers = new Map<string, THREE.WebGLRenderTarget>();
    const has = new Set<string>();
    const layout = home().layout;
    let set: PhotoSet | null = null, dark: Darkroom | null = null, tmp: THREE.WebGLRenderTarget | null = null, geo: THREE.WebGLRenderTarget | null = null, shade: THREE.WebGLRenderTarget | null = null, closed = false, sunAt = '', outAt = '', outLift = 0;

    const cam = new THREE.PerspectiveCamera(spot.fov, PHOTO_ASPECT, 0.05, 120);
    cam.position.set(...spot.pos);
    cam.quaternion.setFromEuler(new THREE.Euler(spot.pitch, spot.yaw, 0, 'YXZ'));
    cam.layers.enable(SHADOW_LAYER);
    cam.updateMatrixWorld();
    /** The picture slid up or down behind the level lens (`shift`), and a hair to one side. */
    const frame = (c: THREE.PerspectiveCamera, x = 0, y = 0) => c.setViewOffset(W, H, x, y - ((spot.shift ?? 0) * H) / 2, W, H);
    frame(cam);

    // One lamp of each sort, moved about: the sky and the sun, a bare bulb, an aimed one, and light from everywhere.
    const dir = new THREE.DirectionalLight('#fff', 0), bulb = new THREE.PointLight('#fff', 0, 0, 2), beam = new THREE.SpotLight('#fff', 0, 0, 1, 0.6, 2), all = new THREE.HemisphereLight('#fff', '#fff', 0);
    all.groundColor.setRGB(0.75, 0.7, 0.65);
    for (const l of [dir, bulb, beam]) { l.castShadow = true; l.shadow.autoUpdate = false; l.shadow.camera.layers.enable(SHADOW_LAYER); }
    const stamp = W < 240; // as small as a stamp: a quarter of the points in its shadows do the same
    dir.shadow.mapSize.setScalar(smallScreen() || stamp ? 1024 : 2048); dir.shadow.normalBias = 0.0015; dir.shadow.radius = 0.8;
    /** A lamp's shadows, a side: on a phone's smaller picture fewer points do the same. */
    const lampMap = stamp ? 256 : smallScreen() ? 384 : 512;
    bulb.shadow.mapSize.setScalar(lampMap); bulb.shadow.camera.near = 0.03; bulb.shadow.camera.far = 30; bulb.shadow.bias = -0.004; bulb.shadow.normalBias = 0.03; bulb.shadow.radius = 2;
    beam.shadow.mapSize.setScalar(1024); beam.shadow.bias = -0.002; beam.shadow.normalBias = 0.02;
    const dimmed = () => { dir.intensity = bulb.intensity = beam.intensity = all.intensity = 0; };

    const layer = (name: string) => {
      let l = layers.get(name);
      if (!l) { l = paper(W, H); renderer.setRenderTarget(l); renderer.clear(); layers.set(name, l); }
      return l;
    };
    /** Nothing is added to these any more: they wait for the next photograph in half the memory. */
    const packUp = (...names: string[]) => { for (const n of names) { const l = layers.get(n); if (l && l.texture.type !== THREE.UnsignedByteType) layers.set(n, dark!.pack(l)); } };
    /** A lamp's shadow map goes: only the one in use is held (made with half of three.js's depth, light/still.ts `slimShadow`). */
    const rest = (l: THREE.PointLight | THREE.SpotLight | THREE.DirectionalLight) => { l.shadow.map?.dispose(); l.shadow.map = null; };
    /** The lamps' shadow maps, given back between two photographs. */
    const restShadows = () => { for (const l of [dir, bulb, beam]) rest(l); };
    /** One drawing, a hair off to one side (that smooths the edges), added to its layers. */
    const pass = (k: number, to: readonly (readonly [string, number])[], ka = 0, cap: RGB3 = NO_CAP) => {
      // By chance, never in step with the lights: a light that only comes from one side would else always meet the same
      // side of an edge, and leave it jagged.
      frame(cam, (shake() - 0.5) * 1.2, (shake() - 0.5) * 1.2);
      renderer.setRenderTarget(tmp);
      renderer.clear();
      renderer.render(set!.scene, cam);
      for (const [name, w] of to) if (w) dark!.addTo(layer(name), tmp!, k * w, ka, cap);
    };
    /** Which surface each spot of the picture lies on: once, straight on. */
    const survey = () => {
      const m = faces(), eye = cam.clone();
      eye.layers.set(0); frame(eye);
      geo = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
      set!.scene.overrideMaterial = m;
      renderer.setRenderTarget(geo); renderer.clear(); renderer.render(set!.scene, eye);
      set!.scene.overrideMaterial = null;
      m.dispose();
      shade = dark!.contact(geo, cam, spot.shift ?? 0);
    };
    /** The bounced light is collected apart and smoothed before it joins the rest. */
    const settle = (name: string, steps: number, keep: number, into = name) => {
      const l = layers.get(name);
      if (!l) return;
      dark!.smooth(l, layers.get('amb')!, geo!, steps, keep);
      if (into !== name) { dark!.addTo(layer(into), l, 1); l.dispose(); layers.delete(name); }
    };
    const shine = (d: P3) => {
      const c = set!.box.getCenter(new THREE.Vector3()), r = set!.box.getSize(new THREE.Vector3()).length() / 2 + 0.5, s = dir.shadow.camera;
      dir.position.copy(c).addScaledVector(v3(d), r + 2); dir.target.position.copy(c);
      dir.updateMatrixWorld(); dir.target.updateMatrixWorld();
      s.left = s.bottom = -r; s.right = s.top = r; s.near = 0.5; s.far = 2 * r + 4; s.updateProjectionMatrix();
      dir.shadow.bias = -Math.min(0.002, 0.015 / (s.far - s.near)); dir.shadow.needsUpdate = true;
    };
    /** A direction out of a surface, more often straight out than along it. */
    const scatter = (nrm: P3): P3 => {
      const u = rnd(), a = rnd() * 2 * Math.PI, r = Math.sqrt(u), N = v3(nrm);
      const t = (Math.abs(N.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).cross(N).normalize(), b = N.clone().cross(t);
      return p3(t.multiplyScalar(r * Math.cos(a)).addScaledVector(b, r * Math.sin(a)).addScaledVector(N, Math.sqrt(1 - u)).normalize());
    };
    /** Rays from a light: wherever one lands, that spot shines back in its own colour. */
    function* bounce(count: number, ray: () => { p: P3; d: P3; c: number; to: readonly (readonly [string, number])[] }): Generator<void, void> {
      dimmed();
      slimShadow(bulb);
      for (let i = 0; i < count; i++) {
        const from = ray(), to = from.to;
        let { p, d } = from, f: RGB3 = [from.c, from.c, from.c];
        for (let b = 0; b < 3; b++) {
          const hit = cast(world, p, d);
          if (hit.what === 'out' || hit.what === 'window') break;
          const at: P3 = [p[0] + d[0] * hit.t, p[1] + d[1] * hit.t, p[2] + d[2] * hit.t], nrm = hit.n;
          f = [f[0] * hit.albedo[0], f[1] * hit.albedo[1], f[2] * hit.albedo[2]];
          bulb.position.set(at[0] + nrm[0] * 0.07, at[1] + nrm[1] * 0.07, at[2] + nrm[2] * 0.07);
          bulb.color.setRGB(...f); bulb.intensity = 1 / (2 * Math.PI); bulb.updateMatrixWorld(); bulb.shadow.needsUpdate = true;
          // Light this near a wall would burn a spot into it: it counts as if it came from 80 cm away.
          pass(1 / count, to, 0, [f[0] * 0.062 + 1e-6, f[1] * 0.062 + 1e-6, f[2] * 0.062 + 1e-6]);
          yield;
          if (rnd() > 0.65) break;
          f = [f[0] / 0.65, f[1] / 0.65, f[2] / 0.65];
          p = [at[0] + nrm[0] * 0.02, at[1] + nrm[1] * 0.02, at[2] + nrm[2] * 0.02]; d = scatter(nrm);
        }
      }
      dimmed();
    }
    const small = (size: number) => { if (bulb.shadow.mapSize.x === size) return; bulb.shadow.mapSize.setScalar(size); rest(bulb); };

    /** The windows light comes in by: this room's own more often than the others'. */
    const panes = world.portals.map((q) => ({ q, w: q.area * (q.roomId === roomId ? 1 : 0.2) }));
    const through = (weigh: (q: (typeof panes)[number]['q']) => number) => {
      const list = panes.map((x) => ({ q: x.q, w: x.w * weigh(x.q), flux: x.q.area * weigh(x.q) })).filter((x) => x.w > 0), sum = list.reduce((a, x) => a + x.w, 0);
      return sum > 0 ? () => {
        let x = rnd() * sum, pick = list[0]!;
        for (const l of list) { pick = l; x -= l.w; if (x <= 0) break; }
        const { q } = pick, s = (rnd() * 2 - 1) * q.half;
        const p: P3 = [q.x + q.along[0] * s + q.into[0] * 0.16, q.y0 + rnd() * (q.y1 - q.y0), q.z + q.along[1] * s + q.into[1] * 0.16];
        return { q, p, flux: (pick.flux * sum) / pick.w };
      } : null;
    };

    function* sky(careful: boolean): Generator<void, void> {
      const N = some(careful ? COUNT.sky : stamp ? COUNT.nightSky / 2 : COUNT.nightSky), B = some(careful ? COUNT.skyBounce : stamp ? COUNT.nightSkyBounce / 2 : COUNT.nightSkyBounce);
      for (const k of ['skyZ', 'skyH', 'skyG']) { layers.get(k)?.dispose(); layers.delete(k); layer(k); }
      for (let i = 0; i < N; i++) {
        // Direction by direction, from high up to a good way below the edge.
        const y = 0.92 - ((i + 0.5) / N) * 1.42, a = 2 * Math.PI * halton(i + 1, 2), r = Math.sqrt(Math.max(0, 1 - y * y));
        dir.intensity = 2 * Math.PI * 1.42;
        shine([r * Math.cos(a), y, r * Math.sin(a)]);
        pass(1 / N, skyParts(y));
        yield;
      }
      dimmed();
      const from = through(() => 1);
      if (from) yield* bounce(B, () => { const { q, p, flux } = from(), d = scatter([q.into[0], 0, q.into[1]]); return { p, d, c: Math.PI * flux, to: skyParts(-d[1]) }; });
      for (const k of ['skyZ', 'skyH', 'skyG']) { settle(k, 5, 1.5); packUp(k); yield; }
    }
    function* sun(at: P3): Generator<void, void> {
      layers.get('sun')?.dispose(); layers.delete('sun'); layer('sun');
      const D = v3(at).normalize(), a = new THREE.Vector3(0, 1, 0).cross(D).normalize(), b = D.clone().cross(a), N = some(COUNT.sun);
      for (let i = 0; i < N; i++) {
        const r = Math.sqrt((i + 0.5) / N) * 0.02, w = i * 2.39996;
        dir.intensity = 1;
        shine(p3(D.clone().addScaledVector(a, r * Math.cos(w)).addScaledVector(b, r * Math.sin(w)).normalize()));
        pass(1 / N, [['sun', 1]]);
        yield;
      }
      dimmed();
      const from = through((q) => { const k = -(D.x * q.into[0] + D.z * q.into[1]); return k > 0.02 ? k : 0; });
      if (from) yield* bounce(some(COUNT.sunBounce), () => { const { p, flux } = from(); return { p, d: [-D.x, -D.y, -D.z], c: flux, to: [['sunB', 1]] }; });
      settle('sunB', 5, 1.5, 'sun');
      packUp('sun');
    }
    /** Whether a lamp can be seen, or lights anything that is: one two rooms away is left out. */
    const matters = (l: SetLamp): boolean => {
      if (l.roomId === roomId) return true;
      const at = p3(l.at), q = inPicture(spot, at);
      const clearTo = (to: P3, spare: number) => { const d = [to[0] - at[0], to[1] - at[1], to[2] - at[2]] as const, len = Math.hypot(...d); return len < 0.05 || cast(world, at, [d[0] / len, d[1] / len, d[2] / len], len + 1).t > len - spare; };
      if (q && Math.abs(q.u) < 1 && Math.abs(q.v) < 1 && clearTo(spot.pos, 0.2)) return true;
      let lit = 0;
      for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) {
        const d = pictureRay(spot, ((i + 0.5) / 12) * 2 - 1, ((j + 0.5) / 8) * 2 - 1), h = cast(world, spot.pos, d);
        if (h.what !== 'out' && h.what !== 'window' && h.t < 12 && clearTo([spot.pos[0] + d[0] * (h.t - 0.05), spot.pos[1] + d[1] * (h.t - 0.05), spot.pos[2] + d[2] * (h.t - 0.05)], 0.1)) lit++;
      }
      return lit >= 3;
    };
    function* lamp(l: SetLamp): Generator<void, void> {
      const name = `lamp:${l.lightId}`, glow = `glow:${l.lightId}`, G = some(COUNT.glow), N = some(COUNT.lamp), power = POWER[l.kind] ?? 4;
      // Its own glass and shade, in white.
      for (const m of l.bulbs) { m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = 1; }
      for (const m of l.shades) { m.emissive.set('#ffdc8a'); m.emissiveIntensity = 1 / 7.5; }
      // (One that is not in the picture at all has no glow in it: not drawn, and no memory for it. A shade is up to 60 cm round its middle.)
      const q = inPicture(spot, p3(l.at)), wide = 0.6 / (Math.tan((spot.fov * Math.PI) / 360) * Math.max(0.05, l.at.distanceTo(cam.position) - 0.6)), seen = l.at.distanceTo(cam.position) < 1.2 || (!!q && Math.abs(q.u) < 1 + wide && Math.abs(q.v) < 1 + wide);
      try { for (let i = 0; seen && i < G; i++) { pass(1 / G, [[glow, 1]]); yield; } } finally { for (const m of [...l.bulbs, ...l.shades]) m.emissive.setRGB(0, 0, 0); }
      if (l.halo) {
        l.halo.visible = true;
        try { for (let i = 0; i < G; i++) { pass(1 / G, [[`halo:${l.lightId}`, 1]]); yield; } } finally { l.halo.visible = false; }
      }
      const cap = l.casts, r = l.kind === 'ceiling' ? 0.16 : 0.09;
      if (cap) cap.castShadow = false;
      if (l.aim) slimShadow(beam); else { small(lampMap); slimShadow(bulb); }
      try {
        for (let i = 0; i < N; i++) {
          const j = new THREE.Vector3(rnd() - 0.5, (rnd() - 0.5) * 0.5, rnd() - 0.5).multiplyScalar(2 * r);
          if (l.aim) {
            beam.position.copy(l.at).add(j.multiplyScalar(0.4)); beam.target.position.copy(l.aim.to); beam.angle = Math.min(1.35, l.aim.angle); beam.intensity = power;
            beam.updateMatrixWorld(); beam.target.updateMatrixWorld(); beam.shadow.needsUpdate = true;
          } else {
            bulb.position.copy(l.at).add(j); bulb.color.setRGB(1, 1, 1); bulb.intensity = power; bulb.updateMatrixWorld(); bulb.shadow.needsUpdate = true;
          }
          pass(1 / N, [[name, 1]]);
          yield;
        }
        dimmed();
        rest(beam);
        settle(name, 2, 0.3);
        small(256);
        const wide = l.aim ? 2 * Math.PI * (1 - Math.cos(l.aim.angle)) : 4 * Math.PI, axis = l.aim ? l.aim.to.clone().sub(l.at).normalize() : null;
        yield* bounce(some(COUNT.lampBounce), () => {
          let d = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
          if (axis) d = axis.clone().addScaledVector(d, Math.tan(Math.min(1.2, l.aim!.angle)) * 0.7 * rnd()).normalize();
          return { p: p3(l.at), d: p3(d), c: power * wide, to: [['bounce', 1]] };
        });
        settle('bounce', 5, 1.5, name);
      } finally { if (cap) cap.castShadow = true; }
    }

    /** What stands outside, through every window: the home's own building round its yard and the real street, drawn as they are. */
    function* yard(night: boolean): Generator<void | Promise<unknown>, void> {
      layers.get('out')?.dispose(); layers.delete('out'); outLift = 0;
      if (stamp || !outside || !(street || outside.house)) return; // on so small a picture the made-up yard does
      const eye = cam.clone(), N = 6;
      eye.near = 0.4; eye.far = 2500; eye.layers.set(0); eye.updateProjectionMatrix();
      let ready: Promise<unknown> | null = null;
      outside.lend(night, street, (scene) => { renderer.setRenderTarget(tmp); ready = built(scene, eye); });
      if (!ready) return;
      yield ready;
      // One thing for each new shader at first: all of them at once would hold the page up (light/warm.ts).
      for (let more = !!outside.step; more && !over(); yield) {
        more = false;
        outside.lend(night, street, (scene) => { renderer.setRenderTarget(tmp); more = outside.step!(scene, eye); });
      }
      for (let i = 0; i < N; i++) {
        if (over()) return;
        frame(eye, shake() - 0.5, shake() - 0.5);
        const there = outside.lend(night, street, (scene, lift) => {
          renderer.setRenderTarget(tmp); renderer.clear(); renderer.render(scene, eye);
          outLift = lift;
        });
        if (!there) { outLift = 0; return; }
        dark!.addTo(layer('out'), tmp!, 1 / N, 1 / N);
        yield;
      }
    }

    /** The copy of the home, a few milliseconds of it at a time: with all its walls, whichever are open for the camera behind you just now. */
    function* copyHome(it: ReturnType<typeof buildSet>): Generator<void, PhotoSet> {
      for (;;) {
        const t0 = performance.now();
        late?.whole?.(true);
        try { do { const r = it.next(); if (r.done) return r.value; } while (performance.now() - t0 < COPY_MS); } finally { late?.whole?.(false); }
        yield;
      }
    }

    const over = () => closed || born !== life;
    return {
      get over() { return over(); },
      *draw(want) {
        if (over() || !able()) return;
        if (!set) {
          const left = spare;
          spare = null;
          if (left && left.layout === layout && left.life === life) { set = left.set; dark = left.dark; }
          else { left?.set.dispose(); left?.dark.dispose(); set = yield* copyHome(buildSet(home(), world.top)); }
          set.scene.add(dir, dir.target, bulb, beam, beam.target, all);
          set.scene.updateMatrixWorld(true);
          dark ??= darkroom(renderer);
          tmp = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType });
          // The shaders are built off to the side, so the view on screen never stops for them.
          yield (() => { renderer.setRenderTarget(tmp); return Promise.all([built(set!.scene, cam), flatReady(renderer as unknown as Compiler, dark!.looks, tmp, () => !gone())]); })();
        }
        if (over()) return;
        slimShadow(dir);
        if (!has.has('amb')) {
          has.add('amb');
          dimmed(); all.intensity = 1;
          const shapes = stamp ? COUNT.shape / 2 : COUNT.shape;
          for (let i = 0; i < shapes; i++) { pass(1 / shapes, [['amb', 1]], 1 / shapes); yield; }
          dimmed();
          survey();
          yield;
        }
        const s = want.sun ? want.sun.map((v) => v.toFixed(3)).join() : '';
        if (outAt !== want.sky + s) { yield* yard(want.sky === 'night'); outAt = want.sky + s; }
        if (over()) return;
        small(256);
        if (want.sky === 'day' ? !has.has('day') : !has.has('day') && !has.has('night')) { yield* sky(want.sky === 'day'); has.add(want.sky); }
        if (s && s !== sunAt) { small(256); yield* sun(want.sun!); sunAt = s; }
        rest(dir);
        for (const id of want.lamps) {
          if (has.has(id)) continue;
          has.add(id);
          for (const l of set.lamps) if (l.lightId === id && matters(l)) yield* lamp(l);
          packUp(`lamp:${id}`, `glow:${id}`, `halo:${id}`);
        }
        restShadows();
      },
      async print({ sky: S, lamps, lit }) {
        if (over() || !dark || !able()) return null;
        const sum = paper(W, H);
        const ours = [...lamps].filter(([id]) => set?.lamps.some((q) => q.lightId === id && q.roomId === roomId)).map(([, l]) => l), most = Math.max(0, ...ours.map((l) => l.level)), dim = lit === 1 ? dimness(most, stamp) : 0;
        // On a picture as small as a stamp light to work by has to tell itself from light to read by at a glance: brighter, and whiter.
        const cool = stamp && ours.length ? Math.min(...ours.map((l) => coolness(l.rgb))) * (1 - S.day) * (1 - dim) : 0, wb = whiteBalance(S.day, dim);
        try {
          own(() => {
            renderer.setRenderTarget(sum); renderer.clear();
            const put = (name: string, k: RGB3, ka = 0) => { const l = layers.get(name); if (l) dark!.addTo(sum, l, k, ka); };
            put('amb', S.amb, 1); put('skyZ', S.zenith); put('skyH', S.horizon); put('skyG', S.ground);
            if (S.sun) put('sun', S.sun);
            // By day a lit shade must still look lit next to a sunny wall, so what glows is drawn stronger then. A night light's own glass is no brighter than a candle.
            for (const [id, l] of lamps) {
              const i = Math.max(0.1, l.level), a = i ** 1.15 * lampShare(S.day), g = (2 + 47 * i) * (1 + 2.8 * S.day) * (1 - 0.35 * dim * (1 - S.day)), c = seenLamp(l.rgb, S.day);
              put(`lamp:${id}`, [c[0] * a, c[1] * a, c[2] * a]); put(`glow:${id}`, [c[0] * g, c[1] * g, c[2] * g]);
              const b = i * (HALO_NIGHT + (HALO_DAY - HALO_NIGHT) * S.day), deep = (v: number) => b * v ** 1.45;
              put(`halo:${id}`, [deep(c[0]), deep(c[1]), deep(c[2])]);
            }
          });
          const photo = await dark.develop(sum, { lift: (avg) => exposure(avg, S.day, lit, dim, Math.max(brightness(most), 0.8 * cool, stamp ? 0.6 * lifted(most) : 0)), wb: [wb[0] * (1 - 0.1 * cool), wb[1], wb[2] * (1 + 0.2 * cool)], day: S.day, low: S.low, crisp: care < 0.5 ? 0 : 1, cam, shift: spot.shift ?? 0, shade, street: outLift ? { picture: layers.get('out')!, lift: outLift } : null }, own);
          return over() ? null : photo;
        } finally { sum.dispose(); }
      },
      close(next = false) {
        if (closed) return;
        closed = true;
        if (next && set && dark && born === life) { set.scene.remove(dir, dir.target, bulb, beam, beam.target, all); clearSpare(); spare = { layout, life, set, dark }; set = dark = null; }
        else clearSpare();
        layers.forEach((l) => l.dispose()); layers.clear();
        tmp?.dispose(); geo?.dispose(); shade?.dispose(); dark?.dispose(); set?.dispose();
        for (const l of [dir, bulb, beam]) l.dispose();
        tmp = geo = shade = dark = set = null;
      },
    };
  };

  return {
    open, own,
    street: { get on() { return !!outside?.on; }, want: () => outside?.want() },
    finer() { late?.begin(); return late?.state() ?? 'here'; },
    settled: () => new Promise<void>((ok) => {
      const gl = context(), s = gl.isContextLost() ? null : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!s) { ok(); return; }
      gl.flush();
      const look = () => {
        if (gl.isContextLost() || gl.clientWaitSync(s, 0, 0) !== gl.TIMEOUT_EXPIRED) { gl.deleteSync(s); ok(); } else setTimeout(look, 3);
      };
      setTimeout(look, 1);
    }),
    get able() { return able(); },
    get weak() {
      return noCard(context());
    },
  };
}
