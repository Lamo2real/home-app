/**
 * The sky (docs/LIVE-SUN.md "The skies"): one prepared sky is the picture behind everything, the soft light from every side
 * and what glass mirrors. Its picture is turned so its sun stands where the light really comes from, and brought to the
 * mood's strength; the ground's own colour fills the half below the horizon, so walls take a warm bounce from the street.
 * The light is made once per change of sky, when the next picture is drawn, never per frame. Until a photograph has come (or
 * when it never does), the same sky is painted from a small table of its colours (skies.ts); it is asked for once the first
 * picture is on the screen. A phone gets a smaller map of the light, and holds only the sky that shows.
 */
import * as THREE from 'three';
import { UltraHDRLoader } from 'three/examples/jsm/loaders/UltraHDRLoader.js';
import { lum, type Mood, type Rgb, type SkyName } from './moods';
import { smallScreen } from './pace';
import { lt } from './shared';
import { compileAndWait, type Compiler } from '../compile-wait';
import { SKY_PICTURES, SKY_ROWS, SKY_TURNS } from './skies';

/** The sides of the cube the light map is made of: on a big screen (three.js's own size), and on a phone (a quarter of the memory). */
const MAP_SIDE = 256, MAP_SIDE_PHONE = 128;

/** three.js's maker of light maps, with a cube of our own size: from a scene it knows only the big one. */
class LightMaker extends THREE.PMREMGenerator {
  constructor(renderer: THREE.WebGLRenderer, side: number) {
    super(renderer);
    const own = this as unknown as { _setSize(n: number): void }, was = own._setSize;
    own._setSize = (n) => was.call(this, Math.min(n, side));
  }

  /** Has its own shader and those of `also` (what it is made from) built in the background: then making a map never holds the page up. */
  prepare(renderer: THREE.WebGLRenderer, side: number, also: THREE.Object3D[], current: () => boolean): Promise<boolean> {
    const own = this as unknown as { _setSize(n: number): void; _allocateTargets(): THREE.WebGLRenderTarget; _blurMaterial: THREE.Material | null };
    own._setSize(side);
    const to = own._allocateTargets(), all = new THREE.Scene(), was = renderer.getRenderTarget();
    if (own._blurMaterial) all.add(new THREE.Mesh(new THREE.PlaneGeometry(), own._blurMaterial));
    const homes = also.map((o) => o.parent);
    all.add(...also);
    renderer.setRenderTarget(to);
    const ready = compileAndWait(renderer as unknown as Compiler, all, new THREE.PerspectiveCamera(), current);
    renderer.setRenderTarget(was);
    also.forEach((o, i) => { if (homes[i]) homes[i]!.add(o); else o.removeFromParent(); });
    return ready.then((ok) => { to.dispose(); return ok; });
  }

  /** Gives back what it only works with; three.js makes that again for the next map. */
  tidy() { (this as unknown as { _pingPongRenderTarget: THREE.WebGLRenderTarget | null })._pingPongRenderTarget?.dispose(); }
}

/** The sun in the soft light is cut at this: it shines by itself, with its own shadows. */
const SUN_CUT = 4;
/** At night the picture's light goes up to this, less than twice what is overhead; and what that takes from the whole sky's light, given back to all of it. */
const MOON_CUT = 0.55, MOON_BACK = 1.16;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`;
const FRAGMENT = /* glsl */ `
#include <cube_uv_reflection_fragment>
uniform sampler2D tLight; uniform sampler2D tSky; uniform sampler2D tSharp; uniform float uSharp; uniform float uYaw; uniform vec3 uGain; uniform float uSat; uniform float uClamp; uniform float uMoon;
uniform float uHeight; uniform vec3 uGround; uniform vec3 uCity; uniform vec4 ltHaze; uniform vec4 ltOut; uniform vec4 ltHome; uniform float uSeen;
varying vec3 vDir;
vec2 at(vec3 d) { return vec2(atan(d.z, d.x) * 0.15915494309 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830988618 + 0.5); }
vec3 skyAt(vec3 d) {
  float c = cos(uYaw), s = sin(uYaw);
  vec2 uv = at(vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z));
  // The seam behind the camera's back: no jump of the picture's fine levels where it closes.
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);
  vec3 col;
  if (uSharp > 0.5) {
    // The sharp picture holds the very light of the light map, as c = L / (1 + L), but leaves out what is far below the horizon.
    vec2 k = vec2(1.0, 1.7778);
    col = min(textureGrad(tSharp, vec2(uv.x, (uv.y * 180.0 - 78.75) / 101.25), dx * k, dy * k).rgb, 0.985);
    col /= 1.0 - col;
  } else col = textureGrad(tSky, uv, dx, dy).rgb;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // The moon in the picture stands low and is far too bright for these exposures: a white glow. What is left is a paler sky there.
  float cut = min(1.0, uClamp / max(l, 1e-4)) / pow(1.0 + pow(l * uMoon, 3.0), 0.3333);
  col *= cut; l *= cut;
  // A town at night: its own warm glow along the horizon.
  return max(vec3(0.0), mix(vec3(l), col, uSat)) * uGain + uCity * exp(-max(d.y, 0.0) * 7.0);
}
void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyAt(normalize(vec3(d.x, max(d.y, 1e-4), d.z)));
  if (d.y < 0.0) {
    // Below the horizon the plain ground goes on for ever, lost in the same haze as everything else.
    float far = uHeight / max(-d.y, 1e-4) * ltHaze.x, t = exp(-far * far);
    #ifdef LT_BEHIND // (without a graphics card there is no such light: shaders.ts installPlain)
    col = ltBehind(tLight, d, t);
    #endif
    col = mix(col, uGround, t);
  }
  // Seen from a room by day the sky keeps its blue and the edges of its clouds: the picture is taken for the houses, and the sky is the brightest thing in it.
  if (uSeen > 0.5) { float in_ = ltHome.w * ltHaze.w * step(0.0, d.y); col = max(vec3(0.0), mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.0 + 0.7 * in_)) * (1.0 - 0.45 * in_); }
  // At night, over the roofs: a deep blue that grows darker the higher you look, paler where the town is.
  if (uSeen > 0.5) col *= mix(vec3(1.0), mix(vec3(0.72, 0.78, 0.86), vec3(0.2, 0.27, 0.42), smoothstep(0.0, 0.6, d.y)), ltHome.w * (1.0 - ltHaze.w));
  gl_FragColor = vec4(uSeen > 0.5 && ltOut.w > 0.5 ? col * ltOut.rgb : col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** The sky's light from a set of directions, for the still view's pictures: rgb per part of a small upper half. */
type Table = { w: number; h: number; rgb: Float32Array };

const half = THREE.DataUtils.toHalfFloat, full = THREE.DataUtils.fromHalfFloat;

/** A prepared sky painted from its small table of colours. */
export function paintedSky(name: SkyName): THREE.DataTexture {
  const w = 64, h = 32, data = new Uint16Array(w * h * 4), p = SKY_PICTURES[name], c = p.colours;
  const at = (row: number, turn: number, q: number) => c[(row * SKY_TURNS + turn) * 3 + q]! / 100;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const el = Math.max(0, ((y + 0.5) / h - 0.5) * Math.PI);
    const r = Math.min(SKY_ROWS - 1, Math.max(0, Math.sin(el) * SKY_ROWS - 0.5)), r0 = Math.floor(r), r1 = Math.min(SKY_ROWS - 1, r0 + 1);
    let turn = Math.abs(((x + 0.5) / w - p.sun[0] / 360) % 1);
    turn = Math.min(turn, 1 - turn) * 2;
    const t = Math.min(SKY_TURNS - 1, Math.max(0, turn * SKY_TURNS - 0.5)), t0 = Math.floor(t), t1 = Math.min(SKY_TURNS - 1, t0 + 1);
    for (let q = 0; q < 3; q++) {
      const lo = at(r0, t0, q) + (at(r0, t1, q) - at(r0, t0, q)) * (t - t0), hi = at(r1, t0, q) + (at(r1, t1, q) - at(r1, t0, q)) * (t - t0);
      data[(y * w + x) * 4 + q] = half(lo + (hi - lo) * (r - r0));
    }
    data[(y * w + x) * 4 + 3] = half(1);
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  return settle(tex);
}

/** Read smoothly, round and round. */
function settle<T extends THREE.Texture>(t: T): T {
  t.wrapS = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** Where the skies are served from; phones get the smaller set. */
const FOLDER = '/assets/sky/';

export type SkyLoader = (name: SkyName, small: boolean) => Promise<THREE.DataTexture>;
const loadSky: SkyLoader = async (name, small) => {
  const t = await new UltraHDRLoader().setDataType(THREE.HalfFloatType).loadAsync(`${FOLDER}${small ? 's/' : ''}${name}_env.jpg`);
  // The pictures' first row is their top; ours is read from the bottom up.
  return settle(t);
};

export class SkyView {
  readonly dome: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** The ground's own colour (its share of the light it sends back), for the bounce from below. */
  readonly ground = new THREE.Color(0.17, 0.17, 0.15);
  /** The ground's light as the sky and the sun make it. */
  readonly groundLight = new THREE.Color();
  /** The light on an upright wall in the open (sky and ground, no sun): what a window lets in. */
  readonly wallSky = new THREE.Color();
  /** What comes in at the windows of the room you stand in: that, and what a sunny house across sends back (home-light.ts). */
  readonly inSky = new THREE.Color();
  /** The sky's and the sun's light on flat ground. */
  readonly flatSky = new THREE.Color();
  readonly flatSun = new THREE.Color();
  /** Just over the horizon: the haze's colour. */
  readonly horizon = new THREE.Color();
  /** The simple first picture is drawn (quick.ts): it needs no map of light, and is not the one the photographs wait for. */
  resting = false;
  /** Counts the light maps made: a new one means a new picture is due. */
  made = 0;
  private table: Table | null = null;
  private readonly painted = new Map<SkyName, THREE.DataTexture>();
  private readonly pictures = new Map<SkyName, THREE.DataTexture>();
  private readonly asked = new Set<SkyName>();
  private readonly sharp = new Map<SkyName, THREE.Texture>();
  /** The sharp pictures that have come. */
  private readonly ready = new Set<THREE.Texture>();
  private readonly envScene = new THREE.Scene();
  private readonly envMat: THREE.ShaderMaterial;
  private readonly blank = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ name: 'PMREM.Background', side: THREE.BackSide, depthWrite: false, depthTest: false }));
  private pmrem: LightMaker | null = null;
  private env: THREE.WebGLRenderTarget | null = null;
  /** The map no longer fits the sky: it is made again just before the next picture. */
  private due = false;
  /** A picture has been on the screen: from now on the photographs may come, and take the page's time. */
  private seen: boolean;
  private readonly side: number;
  private readonly small: boolean;
  private aside = false;
  private showing: SkyName | null = null;
  private gone = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, small: boolean,
    /** A picture came for the sky that shows. */
    private readonly came: () => void, private readonly load: SkyLoader = loadSky,
  ) {
    const phone = smallScreen();
    this.small = small || phone;
    this.side = phone ? MAP_SIDE_PHONE : MAP_SIDE;
    this.seen = !this.real;
    const own = {
      tSky: { value: null }, tSharp: { value: null }, uSharp: { value: 0 }, uYaw: { value: 0 }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uSat: { value: 1 }, uMoon: { value: 0 },
      uGround: { value: new THREE.Color() }, uCity: { value: new THREE.Color() },
    };
    const material = (o: Record<string, THREE.IUniform>, toneMapped: boolean) => new THREE.ShaderMaterial({
      uniforms: { ...own, ltHaze: lt.ltHaze, ltOut: lt.ltOut, ltHome: lt.ltHome, ltWb: lt.ltWb, ...o }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped,
    });
    this.dome = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), material({ uClamp: { value: 12 }, uHeight: { value: 60 }, uSeen: { value: 1 }, tLight: { value: null } }, true));
    // It reads the light map as three.js's own materials do: made of cube sides of this size.
    this.dome.material.defines = {
      ENVMAP_TYPE_CUBE_UV: '', CUBEUV_TEXEL_WIDTH: 1 / (3 * this.side), CUBEUV_TEXEL_HEIGHT: 1 / (4 * this.side), CUBEUV_MAX_MIP: `${Math.log2(this.side)}.0`,
    };
    this.dome.name = 'sky';
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.dome.raycast = () => {};
    // The sky is the first thing drawn in every picture: the map is made here, once, however often the sky was set before.
    this.dome.onBeforeRender = () => { if (this.due && !this.resting) this.make(); };
    // (What is drawn into a corner to get things ready is not on the screen yet.)
    this.dome.onAfterRender = () => {
      if (this.seen || this.resting || this.renderer.getScissorTest()) return;
      this.seen = true;
      setTimeout(() => { if (!this.gone && this.showing) this.ask(this.showing); });
    };
    // What the light comes from: the same sky with its sun cut away, the ground sooner, no exposure.
    this.envMat = material({ uClamp: { value: SUN_CUT }, uHeight: { value: 4 }, uSeen: { value: 0 }, uSharp: { value: 0 } }, false);
    this.envScene.add(new THREE.Mesh(this.dome.geometry, this.envMat));
    // three.js builds a little shader for the back of every light map and throws it away at once. This draws nothing, but with
    // the very same shader: so it is built once, and not at every change of the sky.
    this.blank.geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Array<number>(9).fill(0), 3));
    this.blank.frustumCulled = false;
    this.envScene.add(this.blank);
  }

  /** Puts a mood's sky up and works out its light. `sun`: toward the sun. */
  set(mood: Mood, sun: THREE.Vector3) {
    const u = this.dome.material.uniforms, name = mood.sky, p = SKY_PICTURES[name];
    this.showing = name;
    // Only the sky that shows stays on the graphics card; three.js sends another one up again when it is wanted.
    for (const kept of [this.pictures, this.sharp]) for (const [n, t] of kept) if (n !== name) t.dispose();
    const picture = this.picture(name);
    u.tSky!.value = picture;
    const sharp = this.sharp.get(name), seen = !!sharp && this.ready.has(sharp);
    u.tSharp!.value = seen ? sharp : null;
    u.uSharp!.value = seen ? 1 : 0;
    // Turned so its sun stands where the light comes from (its height stays the picture's own).
    u.uYaw!.value = (p.sun[0] / 360 - 0.5) * Math.PI * 2 - Math.atan2(sun.z, sun.x);
    const l = lum(p.light), k = mood.skyE / l, up = name === 'night' ? k * MOON_BACK : k;
    (u.uGain!.value as THREE.Vector3).set(up * mood.tint[0], up * mood.tint[1], up * mood.tint[2]);
    u.uSat!.value = mood.sat;
    u.uMoon!.value = name === 'night' ? 1 / MOON_CUT : 0;
    const city = mood.street * 0.011 / Math.PI;
    (u.uCity!.value as THREE.Color).setRGB(1.7 * city, 1.15 * city, 0.7 * city);
    const flat = [0, 1, 2].map((i) => (l + (p.light[i]! - l) * mood.sat) * k * mood.tint[i]!) as Rgb;
    this.flatSky.setRGB(...flat);
    this.flatSun.setRGB(...mood.sun).multiplyScalar(mood.sunE * Math.max(0, sun.y));
    // The ground's light: what falls on it, times its colour; at night a little of the street lamps.
    const lamps = mood.street * 0.0012;
    this.groundLight.setRGB(
      (this.ground.r * (this.flatSun.r + flat[0])) / Math.PI + lamps,
      (this.ground.g * (this.flatSun.g + flat[1])) / Math.PI + lamps * 0.72,
      (this.ground.b * (this.flatSun.b + flat[2])) / Math.PI + lamps * 0.44,
    );
    (u.uGround!.value as THREE.Color).copy(this.groundLight);
    this.wallSky.setRGB(
      0.5 * flat[0] + 0.5 * Math.PI * this.groundLight.r, 0.5 * flat[1] + 0.5 * Math.PI * this.groundLight.g, 0.5 * flat[2] + 0.5 * Math.PI * this.groundLight.b,
    );
    this.table = this.makeTable(picture, u.uYaw!.value as number, u.uGain!.value as THREE.Vector3, mood.sat, u.uCity!.value as THREE.Color);
    this.horizonOf(this.table);
    this.light();
  }

  /** A graphics card to make the map on: a stand-in renderer (tests) has none. */
  private get real() { return typeof this.renderer.setRenderTarget === 'function' && typeof this.renderer.getContext === 'function'; }

  /** The map of light is to be made again from the sky as it stands (a new sky, or a graphics card that lost it). */
  light() {
    this.made++;
    if (!this.real) return;
    this.due = true;
    if (this.env) return;
    // An empty one of the same size until then, so the shaders are built for it.
    const map = new THREE.WebGLRenderTarget(3 * this.side, 4 * this.side, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
    map.texture.mapping = THREE.CubeUVReflectionMapping;
    this.put(map);
  }

  /** Has what makes the map built in the background, before the first full picture (docs/LIVE-SUN.md "A first visit"). */
  async prepare(): Promise<void> {
    if (!this.real || this.pmrem) return;
    const maker = this.pmrem = new LightMaker(this.renderer, this.side);
    await maker.prepare(this.renderer, this.side, [...this.envScene.children], () => !this.gone && this.pmrem === maker);
  }

  private make() {
    this.due = false;
    this.pmrem ??= new LightMaker(this.renderer, this.side);
    this.put(this.pmrem.fromScene(this.envScene, 0, 0.1, 10));
    this.pmrem.tidy();
  }

  private put(map: THREE.WebGLRenderTarget) {
    this.env?.dispose();
    this.env = map;
    this.setAside(this.aside);
    this.dome.material.uniforms.tLight!.value = map.texture;
  }

  /** On: the scene is drawn without the map (home-light.ts `old`). */
  setAside(on: boolean) {
    this.aside = on;
    this.scene.environment = on ? null : this.env?.texture ?? null;
  }

  /** The graphics card lost everything it held: its tools too. */
  lost() {
    this.pmrem?.dispose();
    this.pmrem = null;
    this.env?.dispose();
    this.env = null;
    this.dome.material.uniforms.tLight!.value = null;
  }

  /** The picture of a sky as far as it has come: the photograph, or the painted one while that loads. */
  private picture(name: SkyName): THREE.DataTexture {
    const have = this.pictures.get(name);
    if (have) return have;
    if (this.seen) this.ask(name);
    let t = this.painted.get(name);
    if (!t) { t = paintedSky(name); this.painted.set(name, t); }
    return t;
  }

  /** Fetches a sky's photograph, once. */
  private ask(name: SkyName) {
    if (this.asked.has(name)) return;
    this.asked.add(name);
    this.load(name, this.small).then((t) => {
      if (this.gone) { t.dispose(); return; }
      this.pictures.set(name, t);
      this.painted.get(name)?.dispose();
      this.painted.delete(name);
      if (this.showing === name) this.came();
    }).catch(() => { /* the painted sky stays */ });
  }

  /** The sky itself will be looked at (through a window, or from low down): its sharp picture is fetched, once. */
  lookAt() {
    const name = this.showing;
    if (!name || this.sharp.has(name) || typeof Image === 'undefined' || typeof this.renderer.getContext !== 'function') return;
    const t = new THREE.Texture();
    this.sharp.set(name, t);
    const img = new Image();
    img.onload = () => {
      if (this.gone || this.sharp.get(name) !== t) return;
      t.image = img;
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      // On a phone it is always seen larger than it is: no smaller copies of it.
      t.generateMipmaps = !this.small;
      t.minFilter = this.small ? THREE.LinearFilter : THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.needsUpdate = true;
      this.ready.add(t);
      if (this.showing === name) this.came();
    };
    img.onerror = () => { t.dispose(); };
    img.src = `${FOLDER}${this.small ? 's/' : ''}${name}_sky.webp`;
  }

  /** The sky from 32 x 16 directions of the upper half (rows from the horizon up), its sun cut. */
  private makeTable(t: THREE.DataTexture, yaw: number, gain: THREE.Vector3, sat: number, city: THREE.Color): Table {
    const w = 32, h = 16, rgb = new Float32Array(w * h * 3), N = 4, moon = this.envMat.uniforms.uMoon!.value as number;
    const src = t.image as unknown as { data: Uint16Array; width: number; height: number };
    // A loaded picture's rows run from the top; three.js turns it over when it reads it (flipY).
    const up = t.flipY;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const o = (j * w + i) * 3;
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
        const y = (j + (a + 0.5) / N) / h; // even in height: every row the same share of the sky
        const phi = ((i + (b + 0.5) / N) / w) * Math.PI * 2;
        const u = (((phi + yaw) / (Math.PI * 2) + 0.5) % 1 + 1) % 1, v = Math.asin(y) / Math.PI + 0.5;
        const px = Math.min(src.width - 1, Math.floor(u * src.width)), py = Math.min(src.height - 1, Math.floor((up ? 1 - v : v) * src.height));
        const k = (py * src.width + px) * 4;
        const c: Rgb = [full(src.data[k]!), full(src.data[k + 1]!), full(src.data[k + 2]!)];
        let l = lum(c);
        const m = Math.min(1, SUN_CUT / Math.max(l, 1e-4)) / Math.cbrt(1 + (l * moon) ** 3);
        l *= m;
        const e = Math.exp(-y * 7);
        rgb[o]! += (Math.max(0, l + (c[0] * m - l) * sat) * gain.x + city.r * e) / (N * N);
        rgb[o + 1]! += (Math.max(0, l + (c[1] * m - l) * sat) * gain.y + city.g * e) / (N * N);
        rgb[o + 2]! += (Math.max(0, l + (c[2] * m - l) * sat) * gain.z + city.b * e) / (N * N);
      }
    }
    return { w, h, rgb };
  }

  /** The sky's light from a direction above the horizon. */
  toward(d: THREE.Vector3, out: THREE.Color): THREE.Color {
    const t = this.table;
    if (!t) return out.setRGB(0, 0, 0);
    const phi = (Math.atan2(d.z, d.x) / (Math.PI * 2) + 1) % 1;
    const j = Math.min(t.h - 1, Math.max(0, Math.floor(d.y * t.h))), i = Math.min(t.w - 1, Math.floor(phi * t.w));
    const k = (j * t.w + i) * 3;
    return out.setRGB(t.rgb[k]!, t.rgb[k + 1]!, t.rgb[k + 2]!);
  }

  private horizonOf(t: Table) {
    const c: Rgb = [0, 0, 0];
    for (let i = 0; i < t.w; i++) for (let q = 0; q < 3; q++) c[q]! += (t.rgb[i * 3 + q]! + t.rgb[(t.w + i) * 3 + q]!) / (2 * t.w);
    this.horizon.setRGB(...c);
  }

  dispose() {
    this.gone = true;
    this.lost();
    for (const t of [...this.pictures.values(), ...this.painted.values(), ...this.sharp.values()]) t.dispose();
    this.dome.geometry.dispose();
    this.dome.material.dispose();
    this.envMat.dispose();
    this.blank.geometry.dispose();
    this.blank.material.dispose();
  }
}
