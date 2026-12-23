/**
 * The sky (docs/LIVE-SUN.md "The skies"): one prepared sky is the picture behind everything, the soft light from every side
 * and what glass mirrors. Its picture is turned so its sun stands where the light really comes from, and brought to the
 * mood's strength; the ground's own colour fills the half below the horizon, so walls take a warm bounce from the street.
 * The light is made once per change of sky, never per frame. Until a picture has come (or when it never does), the same
 * sky is painted from a small table of its colours (skies.ts).
 */
import * as THREE from 'three';
import { UltraHDRLoader } from 'three/examples/jsm/loaders/UltraHDRLoader.js';
import { lum, type Mood, type Rgb, type SkyName } from './moods';
import { lt } from './shared';
import { SKY_PICTURES, SKY_ROWS, SKY_TURNS } from './skies';

/** The sun in the soft light is cut at this: it shines by itself, with its own shadows. */
const SUN_CUT = 4;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = p.xyww;
}`;
const FRAGMENT = /* glsl */ `
uniform sampler2D tSky; uniform sampler2D tSharp; uniform float uSharp; uniform float uYaw; uniform vec3 uGain; uniform float uSat; uniform float uClamp;
uniform float uHeight; uniform vec3 uGround; uniform vec3 uCity; uniform vec4 ltHaze; uniform vec4 ltOut; uniform float uSeen;
varying vec3 vDir;
// A finished picture brought back to light: the ACES curve (three.js's fit) the other way round.
vec3 toLight(vec3 c) {
  c = mat3(0.64304, 0.05927, 0.00596, 0.31119, 0.93144, 0.06393, 0.04578, 0.00930, 0.93012) * c;
  c = clamp(c, 0.0, 0.985);
  vec3 a = 1.0 - 0.983729 * c, b = 0.0245786 - 0.4329510 * c, d = -0.000090537 - 0.238081 * c;
  vec3 v = (-b + sqrt(max(b * b - 4.0 * a * d, 0.0))) / (2.0 * a);
  return max(mat3(1.76474, -0.14702, -0.03634, -0.67578, 1.16025, -0.16244, -0.08896, -0.01322, 1.19877) * v, 0.0) * 0.6;
}
vec2 at(vec3 d) { return vec2(atan(d.z, d.x) * 0.15915494309 + 0.5, asin(clamp(d.y, -1.0, 1.0)) * 0.31830988618 + 0.5); }
vec3 skyAt(vec3 d) {
  float c = cos(uYaw), s = sin(uYaw);
  vec2 uv = at(vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z));
  // The seam behind the camera's back: no jump of the picture's fine levels where it closes.
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);
  vec3 col = textureGrad(tSky, uv, dx, dy).rgb;
  if (uSharp > 0.0) {
    vec2 k = vec2(1.0, 1.7778); // the sharp picture leaves out what is far below the horizon
    vec3 fine = toLight(textureGrad(tSharp, vec2(uv.x, (uv.y * 180.0 - 78.75) / 101.25), dx * k, dy * k).rgb) * uSharp;
    // Its brightest parts are cut (it is a finished picture): there the light map's own light stays.
    col = mix(fine, max(fine, col), smoothstep(0.6, 1.4, dot(col, vec3(0.2126, 0.7152, 0.0722))));
  }
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= min(1.0, uClamp / max(l, 1e-4));
  l = min(l, uClamp);
  // A town at night: its own warm glow along the horizon.
  return max(vec3(0.0), mix(vec3(l), col, uSat)) * uGain + uCity * exp(-max(d.y, 0.0) * 7.0);
}
void main() {
  vec3 d = normalize(vDir);
  vec3 col;
  if (d.y >= 0.0) col = skyAt(d);
  else {
    // Below the horizon the plain ground goes on for ever, lost in the same haze as everything else.
    float far = uHeight / max(-d.y, 1e-4) * ltHaze.w;
    col = mix(skyAt(normalize(vec3(d.x, 0.004, d.z))), uGround, exp(-far * far));
  }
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

/** The sharp pictures' light against the light maps' (they were finished at their own exposures): measured once each. */
const SHARP: Record<SkyName, number> = { morning: 1, day: 1, low: 1, winter: 1, golden: 1, blue: 1, night: 1, overcast: 1 };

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
  /** The sky's and the sun's light on flat ground. */
  readonly flatSky = new THREE.Color();
  readonly flatSun = new THREE.Color();
  /** Just over the horizon: the haze's colour. */
  readonly horizon = new THREE.Color();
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
  private pmrem: THREE.PMREMGenerator | null = null;
  private env: THREE.WebGLRenderTarget | null = null;
  private showing: SkyName | null = null;
  private gone = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly small: boolean,
    /** A picture came for the sky that shows. */
    private readonly came: () => void, private readonly load: SkyLoader = loadSky,
  ) {
    const own = {
      tSky: { value: null }, tSharp: { value: null }, uSharp: { value: 0 }, uYaw: { value: 0 }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uSat: { value: 1 },
      uGround: { value: new THREE.Color() }, uCity: { value: new THREE.Color() },
    };
    const material = (o: Record<string, THREE.IUniform>, toneMapped: boolean) => new THREE.ShaderMaterial({
      uniforms: { ...own, ltHaze: lt.ltHaze, ltOut: lt.ltOut, ltWb: lt.ltWb, ...o }, vertexShader: VERTEX, fragmentShader: FRAGMENT,
      side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped,
    });
    this.dome = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), material({ uClamp: { value: 12 }, uHeight: { value: 60 }, uSeen: { value: 1 } }, true));
    this.dome.name = 'sky';
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.dome.raycast = () => {};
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
    const picture = this.picture(name);
    u.tSky!.value = picture;
    const sharp = this.sharp.get(name), seen = !!sharp && this.ready.has(sharp);
    u.tSharp!.value = seen ? sharp : null;
    u.uSharp!.value = seen ? SHARP[name] : 0;
    // Turned so its sun stands where the light comes from (its height stays the picture's own).
    u.uYaw!.value = (p.sun[0] / 360 - 0.5) * Math.PI * 2 - Math.atan2(sun.z, sun.x);
    const l = lum(p.light), k = mood.skyE / l;
    (u.uGain!.value as THREE.Vector3).set(k * mood.tint[0], k * mood.tint[1], k * mood.tint[2]);
    u.uSat!.value = mood.sat;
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

  /** The map of light, made again from the sky as it stands (a new sky, or a graphics card that lost it). */
  light() {
    // A stand-in renderer (tests) has no graphics card to make it on.
    if (typeof this.renderer.setRenderTarget !== 'function' || typeof this.renderer.getContext !== 'function') { this.made++; return; }
    this.pmrem ??= new THREE.PMREMGenerator(this.renderer);
    const old = this.env;
    this.env = this.pmrem.fromScene(this.envScene, 0, 0.1, 10);
    old?.dispose();
    this.scene.environment = this.env.texture;
    this.made++;
  }

  /** The graphics card lost everything it held: its tools too. */
  lost() {
    this.pmrem?.dispose();
    this.pmrem = null;
    this.env?.dispose();
    this.env = null;
  }

  /** The picture of a sky as far as it has come: the photograph, or the painted one while that loads. */
  private picture(name: SkyName): THREE.DataTexture {
    const have = this.pictures.get(name);
    if (have) return have;
    if (!this.asked.has(name)) {
      this.asked.add(name);
      this.load(name, this.small).then((t) => {
        if (this.gone) { t.dispose(); return; }
        this.pictures.set(name, t);
        this.painted.get(name)?.dispose();
        this.painted.delete(name);
        if (this.showing === name) this.came();
      }).catch(() => { /* the painted sky stays */ });
    }
    let t = this.painted.get(name);
    if (!t) { t = paintedSky(name); this.painted.set(name, t); }
    return t;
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
      t.minFilter = THREE.LinearMipmapLinearFilter;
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
    const w = 32, h = 16, rgb = new Float32Array(w * h * 3), N = 4;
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
        const m = Math.min(1, SUN_CUT / Math.max(l, 1e-4));
        l = Math.min(l, SUN_CUT);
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
