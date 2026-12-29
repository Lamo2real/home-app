/**
 * How the street is lit (docs/STREET.md "Light"). Three's own materials, with a few lines added: the sun's shade, the
 * sky a place sees and the street lamps come from the flat maps in maps.ts, so nothing outside needs a shadow pass, a
 * real lamp or the home's own lamps. Haze goes in before the tone curve, so far houses sink into the sky's own colour.
 */
import * as THREE from 'three';
import { KEEP_GLSL, KeepOut } from './keep';
import type { StreetCar, StreetLamp, StreetSpec, GroundWeather, Season } from '../../lib/street-spec';
import { drawsPlain } from '../light/no-card';
import { POOLS } from '../light/pools';
import { homeOpen, PAST } from '../light/shared';
import { DOOR_LAMP, TOWN_LIGHT } from '../house/material';
import { GLOW, setGlowMap, streetGlow } from '../light/street-glow';
import { beams, driving } from './traffic';
import { areaOf, drawnIn, glowOf, groundMap, heightMap, lampMap, openMap, shadeMap, fillRing, type Area } from './maps';

export type Quality = 'high' | 'low';
/** The sky as the engine has it (engine/sun.ts `ResolvedSky` fits), and what lies on the ground. */
export type StreetSky = {
  /** Toward the sun (or the moon), in the scene. */
  direction: { x: number; y: number; z: number };
  /** At night with no moon up as a light: the side the town's sky is a little paler on, so a block keeps its corners. No shadow, no moon to be seen. */
  side?: { x: number; y: number; z: number };
  sunColor: string; sunIntensity: number; hemiSky: string; hemiGround: string; hemiIntensity: number;
  /** 0.55 by day .. 1 at night: from 0.6 up the street lamps come on. */
  lampGain: number;
  ground?: GroundWeather; season?: Season;
  /** How the picture is exposed. Lamps and lit windows are as bright on the screen whatever it is. */
  exposure?: number;
  /** The sky's own light just over the roofs and straight up, linear rgb, when a real sky is drawn behind the street. */
  haze?: readonly [number, number, number]; zenith?: readonly [number, number, number];
  /** How thick the air is, per metre; 0 when the scene draws its own haze. */
  air?: number;
};

const HALF: Record<Quality, number> = { high: 190, low: 150 }, SUN_CELLS: Record<Quality, number> = { high: 1024, low: 512 }, STILL_CELLS: Record<Quality, number> = { high: 400, low: 220 };

/** Many numbers to half floats at once (three's own does one at a time). Fine for heights: tiny ones become 0. */
export function toHalf(src: Float32Array, out: Uint16Array, stride: number, at: number): void {
  const b = new Uint32Array(src.buffer, src.byteOffset, src.length);
  for (let i = 0; i < b.length; i++) {
    const x = b[i]!, e = (x & 0x7fffffff) - 0x38000000;
    out[i * stride + at] = ((x >>> 16) & 0x8000) | (e < 0x800000 ? 0 : e > 0xf7fffff ? 0x7bff : e >>> 13);
  }
}
const signed = (v: number) => Math.round(255 * Math.min(1, Math.max(0, 0.5 + 0.5 * Math.sign(v) * Math.sqrt(Math.min(1, Math.abs(v) / 2)))));

export class StreetLight {
  readonly uniforms = {
    stSunMap: { value: null as THREE.DataTexture | null }, stStill: { value: null as THREE.DataTexture | null },
    /** West and south edge, 1 / width, softness of a shadow's edge in metres of height. */
    stMap: { value: new THREE.Vector4() },
    stLamp: { value: new THREE.Color(0, 0, 0) },
    stHaze: { value: new THREE.Color() }, stZenith: { value: new THREE.Color() }, stFar: { value: 0.0012 },
    /** The light the houses across send back: what glass and paint mirror, and what fills the shade. */
    stAcross: { value: new THREE.Color() }, stBounce: { value: new THREE.Color() },
    /** The way to the sun in the street's own axes, and how much of the light on open ground is the sun's. */
    stSunTo: { value: new THREE.Vector3(0, 1, 0) }, stSunPart: { value: 0 },
    /** Under a clear sky the eye is set for what lies in the sun: how much more of the sun there is out there, and how much less of the sky. Both 1 under cloud, at night, and without a graphics card. */
    stTone: { value: new THREE.Vector2(1, 1) },
    /** 1 while no moon is up as a light of its own (Live does not know its place): the walls' and roofs' side toward it is then a little paler. */
    stNoMoon: { value: 1 },
    /** 0 by day .. 1 at night; rain on the ground; snow on it. */
    stNight: { value: 0 }, stMoon: { value: 0 }, stWet: { value: 0 }, stSnow: { value: 0 },
    /** 1 in winter: bare ground and pale grass. */
    stBare: { value: 1 },
    /** Lit windows and lamp heads: how bright against a picture exposed at 1.2. */
    stGlowK: { value: 1 },
    /** The home lies open: at night the street beside it steps back, so the lit rooms are what you see first. */
    stHush: homeOpen, ...streetGlow,
  };
  readonly sunArea: Area; readonly stillArea: Area;
  private readonly high: Float32Array; private readonly withCars: Float32Array;
  private readonly shade: Float32Array; private readonly rim: Float32Array; private readonly half: Uint16Array;
  private glow: THREE.DataTexture | null = null;
  /** Lamps and cars that are not put there, being in your home (crowd.ts): they light nothing. */
  private gone: ReadonlySet<StreetLamp | StreetCar> = new Set();
  private pools: (() => { data: Uint8Array<ArrayBuffer>; glow?: Uint8Array<ArrayBuffer> }) | null = null;
  private carsInMap = false;
  private baked: { x: number; y: number; z: number } | null = null;

  constructor(readonly quality: Quality, readonly keep = new KeepOut()) {
    Object.assign(this.uniforms, keep.uniforms);
    this.sunArea = areaOf(HALF[quality], SUN_CELLS[quality]);
    this.stillArea = areaOf(HALF[quality], STILL_CELLS[quality]);
    const S = this.sunArea, n = S.cells;
    this.high = new Float32Array(n * n);
    this.withCars = new Float32Array(n * n);
    this.shade = new Float32Array(n * n);
    this.rim = new Float32Array(n * n);
    this.half = new Uint16Array(n * n * 2);
    const sun = new THREE.DataTexture(this.half, n, n, THREE.RGFormat, THREE.HalfFloatType);
    sun.minFilter = sun.magFilter = THREE.LinearFilter;
    this.uniforms.stSunMap.value = sun;
    this.uniforms.stMap.value.set(S.x0, S.y0, 1 / S.size, 0.3);
  }

  /** Works the maps out, a piece at a time: whoever runs it may let the page draw in between. */
  *bake(spec: StreetSpec, houseBase: (i: number) => number): Generator<void, void> {
    const S = this.sunArea, ground = groundMap(spec, S);
    // Two cells in all round, height and edge alike: no wall throws scallops along its own foot, and edges stay straight lines.
    const rim = new Float32Array(this.rim.length), high = heightMap(spec, S, ground, houseBase, rim), inTwo = (m: Float32Array) => drawnIn(drawnIn(m, S), S);
    this.high.set(inTwo(high)); this.rim.set(inTwo(rim));
    this.withCars.set(this.high);
    // With a graphics card cars throw a shadow of their own (crowd.ts); without one it is in the map.
    this.carsInMap = drawsPlain() && spec.cars.length > 0;
    if (this.carsInMap) for (const c of spec.cars) {
      const w = (c.angle * Math.PI) / 180, fx = Math.sin(w), fy = Math.cos(w), box = (l: number, k: number): [number, number] => [c.at[0] + fx * l + fy * k, c.at[1] + fy * l - fx * k];
      const tall = c.kind === 'van' ? 1.9 : c.kind === 'suv' ? 1.45 : 1.2;
      fillRing(S, [[box(2.1, 0.85), box(-2.1, 0.85), box(-2.1, -0.85), box(2.1, -0.85)]], (i) => { this.withCars[i] = Math.max(this.withCars[i]!, ground[i]! + tall); });
    }
    yield;
    this.uniforms.stStill.value = yield* this.still(spec, houseBase);
  }

  /** What never changes with the sky: how open each place is, and the lamps' light. */
  private *still(spec: StreetSpec, houseBase: (i: number) => number): Generator<void, THREE.DataTexture> {
    const a = this.stillArea, n = a.cells, ground = groundMap(spec, a), h = heightMap(spec, a, ground, houseBase), open = new Float32Array(n * n);
    for (let j = 0; j < n; j += 100) { openMap(h, a, ground, open, j, Math.min(n, j + 100)); yield; }
    this.pools = () => {
      const data = new Uint8Array(n * n * 4), shops = drawsPlain() ? undefined : new Float32Array(n * n * 3);
      const lamp = lampMap({ ...spec, lamps: spec.lamps.filter((l) => !this.gone.has(l)) }, a, h, ground, shops);
      const glow = shops && glowOf(a, h, ground, lamp.flat, shops); // what the lit ground sends back is without the headlights
      if (!drawsPlain()) beams(driving(spec).filter((c) => !this.gone.has(c)), a, lamp.flat, (k) => h[k]! <= ground[k]! + 0.5);
      for (let i = 0; i < n * n; i++) {
        // The rim says "open, no lamps": beyond the map everything reads it.
        const x = i % n, y = (i - x) / n, rim = x === 0 || y === 0 || x === n - 1 || y === n - 1;
        data[i * 4] = rim ? 200 : Math.round(open[i]! * 255);
        data[i * 4 + 1] = rim ? 0 : Math.round(255 * Math.sqrt(Math.min(1, lamp.flat[i]! / 2)));
        data[i * 4 + 2] = rim ? 128 : signed(lamp.east[i]!);
        data[i * 4 + 3] = rim ? 128 : signed(lamp.north[i]!);
      }
      return { data, glow };
    };
    const { data, glow } = this.pools();
    if (glow) {
      const g = this.glow = new THREE.DataTexture(glow, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
      g.minFilter = g.magFilter = THREE.LinearFilter; g.needsUpdate = true;
    }
    yield;
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }

  /** These lamps and cars are not put there, and no others: their light goes from the ground and the walls, or comes back. */
  leaveOut(gone: ReadonlySet<StreetLamp | StreetCar>): void {
    const still = this.uniforms.stStill.value;
    if (!still || !this.pools || (gone.size === this.gone.size && [...gone].every((g) => this.gone.has(g)))) return;
    this.gone = gone;
    const { data, glow } = this.pools();
    (still.image.data as Uint8Array).set(data); still.needsUpdate = true;
    if (glow && this.glow) { (this.glow.image.data as Uint8Array).set(glow); this.glow.needsUpdate = true; }
  }

  /** `turn`: from the scene's axes to the street's own; `at`: where its own zero lies in the scene. */
  setSky(s: StreetSky, turn: THREE.Quaternion, at?: THREE.Vector3): void {
    const u = this.uniforms, d = new THREE.Vector3(s.direction.x, s.direction.y, s.direction.z).normalize().applyQuaternion(turn);
    const night = THREE.MathUtils.smoothstep(s.lampGain, 0.58, 0.95), sky = new THREE.Color(s.hemiSky), sun = new THREE.Color(s.sunColor), PI = Math.PI;
    u.stNight.value = night;
    u.stMoon.value = THREE.MathUtils.smoothstep(s.lampGain, 0.775, 0.91);
    if (s.side) u.stSunTo.value.set(s.side.x, s.side.y, s.side.z).normalize().applyQuaternion(turn); else u.stSunTo.value.copy(d);
    const direct = d.y > 0.005 ? s.sunIntensity * d.y : 0;
    u.stNoMoon.value = direct > 0.02 ? 0 : 1;
    u.stSunPart.value = direct / Math.max(direct + s.hemiIntensity * 0.7, 1e-4);
    u.stWet.value = s.ground === 'wet' ? 1 : 0;
    u.stSnow.value = s.ground === 'snow' ? 1 : 0;
    if (s.season) u.stBare.value = s.season === 'winter' ? 1 : s.season === 'autumn' ? 0.45 : 0;
    u.stFar.value = s.air ?? 0.0012;
    // Light made by people: as bright in the picture whatever its exposure is.
    const own = 1.2 / Math.max(0.2, s.exposure ?? 1.2);
    u.stLamp.value.setRGB(1, 0.72, 0.47).multiplyScalar(6.6 * night * own);
    if (this.glow) {
      const A = this.stillArea, w = 2 * Math.atan2(turn.y, turn.w);
      setGlowMap(this.glow);
      u.stGlowAt.value.set(A.x0, A.y0, 1 / A.size, night * own);
      u.stGlowTurn.value.set(Math.cos(w), Math.sin(w), at?.x ?? 0, at?.z ?? 0);
    }
    u.stGlowK.value = own;
    // A sky sends out what falls on the ground over pi, and more than that low down. Under cloud it is as white as it is bright.
    const lum = 0.2126 * sky.r + 0.7152 * sky.g + 0.0722 * sky.b, k = s.hemiIntensity / PI, glow = night * 0.02 * own, clear = THREE.MathUtils.smoothstep(s.sunIntensity, 0.3, 1.6);
    const bright = drawsPlain() ? 0 : clear * (1 - night);
    u.stTone.value.set(1 + 0.16 * bright, 1 - 0.3 * bright);
    const low = 1.75, top = THREE.MathUtils.lerp(1.55, 0.95, clear);
    if (s.haze) u.stHaze.value.setRGB(...(s.haze as [number, number, number]));
    else u.stHaze.value.setRGB((sky.r * 0.6 + lum * 0.4) * k * low + glow, (sky.g * 0.6 + lum * 0.4) * k * low + glow * 0.78, (sky.b * 0.6 + lum * 0.4) * k * low + glow * 0.6);
    if (s.zenith) u.stZenith.value.setRGB(...(s.zenith as [number, number, number]));
    else u.stZenith.value.setRGB(sky.r * (1 - 0.42 * clear) * k * top + glow * 0.4, sky.g * (1 - 0.18 * clear) * k * top + glow * 0.34, sky.b * (1 + 0.12 * clear) * k * top + glow * 0.32);
    // Houses and street send back about two fifths: a third of what they see is in the sun, and half of the sky reaches them.
    const back = (c: number, h: number, a: number) => a * (c * direct * 0.42 + h * s.hemiIntensity * 0.55);
    const r = back(sun.r, sky.r, 0.4), g = back(sun.g, sky.g, 0.38), b2 = back(sun.b, sky.b, 0.35), spill = 0.05 * night * own;
    u.stBounce.value.setRGB(r + spill, g + spill * 0.7, b2 + spill * 0.42);
    u.stAcross.value.setRGB(r / PI + glow * 1.1, g / PI + glow * 0.75, b2 / PI + glow * 0.45);
    // The shade is worked out again only when the sun has moved by about half a degree.
    const b = this.baked;
    if (b && b.x * d.x + b.y * d.y + b.z * d.z > 0.99996) return;
    this.baked = { x: d.x, y: d.y, z: d.z };
    const flat = Math.hypot(d.x, d.z), rise = d.y / Math.max(flat, 1e-3), S = this.sunArea, to: [number, number] = [d.x, -d.z];
    if (d.y <= 0.005) this.half.fill(0x7bff); // the sun is down: everything is in the shade
    else { toHalf(shadeMap(this.high, S, to, rise, this.shade, this.rim), this.half, 2, 0); if (this.carsInMap) toHalf(shadeMap(this.withCars, S, to, rise, this.shade, this.rim), this.half, 2, 1); else for (let i = 0; i < this.half.length; i += 2) this.half[i + 1] = this.half[i]!; }
    // The rim is always in the sun, and beyond the map everything reads the rim.
    const n = S.cells; for (let i = 0; i < n; i++) for (const k2 of [i, (n - 1) * n + i, i * n, i * n + n - 1]) { this.half[k2 * 2] = this.half[k2 * 2 + 1] = d.y <= 0.005 ? 0x7bff : 0xfbff; }
    u.stMap.value.w = Math.min(1.4, 0.12 + rise * S.cell * 0.9);
    this.uniforms.stSunMap.value!.needsUpdate = true;
  }

  dispose(): void { this.uniforms.stSunMap.value?.dispose(); this.uniforms.stStill.value?.dispose(); if (this.glow) { if (streetGlow.stGlowMap.value === this.glow) setGlowMap(null); this.glow.dispose(); } }
}

export type Patch = {
  key: string;
  /** GLSL for the vertex shader: declarations, and lines after the corner's place is known (`stQ`, `stM`). */
  vertexHead?: string; vertex?: string;
  /** Lines that move a corner (`transformed`) before it is placed. */
  shape?: string;
  /** Height over the ground, for how much sky it sees. In the vertex shader. */
  rise?: string;
  fragmentHead?: string;
  /** Lines after the colour, the roughness, the normal, and for light it gives off itself. */
  color?: string; rough?: string; normal?: string; glow?: string;
  /** Lines right before the light is added up: `stLit` (sun 0..1), `stOpen` (sky 0..1) may change. */
  light?: string;
  /** Lines after the light is added up (`reflectedLight`). */
  last?: string;
  /** How far in front of the surface the maps are read, metres. */
  off?: number;
  /** Reads the shade with the cars in it: the ground only. */
  cars?: boolean;
  /** Mirrors the sky softly (paint, glass, wet ground): GLSL for how much, 0..1. */
  mirror?: string;
  /** What it mirrors of the road below it, against what it mirrors of the houses across (1: as much). */
  road?: number;
  /** What becomes of the light it mirrors: GLSL over `stIn`, that light. */
  seen?: string;
  uniforms?: Record<string, THREE.IUniform>;
};

const HEAD = /* glsl */ `${POOLS}
${GLOW}
varying vec3 vStP; varying vec3 vStN; varying float vStRise; varying vec3 vStW; varying vec3 vStWN;
uniform sampler2D stSunMap; uniform sampler2D stStill; uniform vec4 stMap;
uniform vec3 stLamp; uniform vec3 stHaze; uniform vec3 stZenith; uniform vec3 stAcross; uniform vec3 stBounce; uniform vec3 stSunTo; uniform float stGlowK; uniform float stHush; uniform float stBare; uniform float stSunPart; uniform vec2 stTone; uniform float stFar; uniform float stNight; uniform float stMoon; uniform float stNoMoon; uniform float stWet; uniform float stSnow;
float stHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
float stNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(stHash(i), stHash(i + vec2(1.0, 0.0)), f.x), mix(stHash(i + vec2(0.0, 1.0)), stHash(i + 1.0), f.x), f.y); }
// A pale trim or old copper under a dark sky: the eye has nothing to call it white by, so it stays near the wall it sits on and keeps little of its colour.
vec3 stOld(vec3 c) { return mix(vec3(1.0), 0.65 * mix(vec3(1.0), dot(c, vec3(0.2126, 0.7152, 0.0722)) / max(c, vec3(0.02)), 0.3) * vec3(1.08, 1.0, 0.8), smoothstep(0.0, 0.05, c.g - max(c.r, c.b))); }
vec3 stHeld(vec3 c) { float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); return mix(vec3(1.0), stOld(c) * mix(vec3(1.0), l / max(c, vec3(0.02)), 0.5) * mix(vec3(1.0), vec3(1.16, 0.99, 0.72), smoothstep(0.2, 0.5, l)) / (1.0 + 5.0 * max(l - 0.16, 0.0)), stMoon); }
// What is blue only because the night is: taken out of plaster, stone and tiles as the home's own house has it (engine/house/material.ts hsTown). What a lamp makes warm keeps its colour.
vec3 stTown(vec3 e, vec3 own, float k) { vec3 w = vec3(0.2126, 0.7152, 0.0722); float l = dot(e, w); return mix(e, l * mix(vec3(0.96, 1.0, 1.07), own / max(dot(own, w), 1e-3), 0.6), k * (0.2 + 0.65 * smoothstep(-0.35, 0.1, (e.b - e.r) / max(l, 1e-5)))); }
// The moon and the sky over a town on a roof, as the home's own house has it (engine/house/material.ts hsMoonlit).
// c: the roof's own colour. Pale ones are held back, and in the dark the eye sees less colour the further off: the home's own roof stays the clearest.
vec3 stMoonlit(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return stMoon * stOld(c) * vec3(1.04, 1.0, 0.9) * (0.03 + (0.075 + 0.04 * stNoMoon) * max(vStN.y, 0.0) + 0.26 * stNoMoon * max(dot(vStN, stSunTo), 0.0)) * mix(vec3(1.0), l / max(c, vec3(0.02)), 0.15) * mix(vec3(1.0), vec3(1.1, 1.0, 0.8), smoothstep(0.2, 0.5, l)) / (1.0 + 5.5 * l);
}
// The sky a surface mirrors in a direction: the houses across below the roofs, the sky above them.
vec3 stSkyTo(vec3 d, float open) {
  float edge = sqrt(max(0.0, 1.0 / max(open, 0.04) - 1.0)), up = d.y / max(length(d.xz), 1e-3);
  vec3 sky = mix(stHaze, stZenith, pow(clamp(d.y, 0.0, 1.0), 0.6));
  return mix(stAcross * (0.7 + 0.3 * clamp(up + 0.5, 0.0, 1.0)), sky, smoothstep(edge * 0.75 - 0.12, edge * 1.1 + 0.12, up));
}
`;

/** On the ground a shadow's edge is seen from close by and from the air: read in five places it is soft, and the map's own cells do not show in it. */
const EDGE = /* glsl */ `{ vec2 o = vec2(0.52, 0.22) * stMap.z, q = vec2(-o.y, o.x); vec4 d = vec4(texture2D(stSunMap, stUv + o).g, texture2D(stSunMap, stUv - o).g, texture2D(stSunMap, stUv + q).g, texture2D(stSunMap, stUv - q).g);
    stLit = 0.2 * (stLit + dot(smoothstep(vec4(-stMap.w), vec4(stMap.w), stAt.y - d), vec4(1.0))); }`;
/** The same with a graphics card: the further the roof that throws it, the softer its edge. A shadow gets higher toward its roof as fast as the sun stands high, and no further than the roof: asked at two places on the way there. */
const FAR_EDGE = /* glsl */ `{ vec2 to = vec2(stSunTo.x, -stSunTo.z); float run = max(length(to), 1e-3), up = stSunTo.y / run; to /= run;
    float near1 = max(stDark, texture2D(stSunMap, stUv + to * 1.2 * stMap.z).g), a1 = texture2D(stSunMap, stUv + to * 6.0 * stMap.z).g, a2 = texture2D(stSunMap, stUv + to * 13.0 * stMap.z).g;
    float off_ = 0.5 * smoothstep(1.0, 4.0, a1 - stAt.y) * step(near1 - 0.5, a1) + 0.5 * smoothstep(3.0, 9.0, a2 - stAt.y) * step(near1 - 0.5, a2), wide = mix(0.1, 0.24, off_), w = stMap.w * (0.26 + 0.26 * off_), turn = 6.2832 * stHash(floor(gl_FragCoord.xy)), sum = stLit;
    for (int i = 0; i < 8; i++) { float k = (float(i) + 0.5) / 8.0, at = float(i) * 2.39996 + 0.5 * turn; sum += smoothstep(-w, w, stAt.y - texture2D(stSunMap, stUv + vec2(cos(at), sin(at)) * sqrt(k) * wide * stMap.z).g); }
    stLit = sum / 9.0; }`;
/** Shade on the ground by day: only the sky lights it, so it is cooler than the sun beside it. Most of the sky's blue is taken out by walls, dust and the eye: what is left is the ground's own cool grey (ground.ts), and far off the air between adds blue of its own. */
const SHADE = /* glsl */ `{ const vec3 stEyeW = vec3(0.2126, 0.7152, 0.0722); float dim = (1.0 - stNight) * (1.0 - 0.92 * stLit); vec3 grey_ = 1.12 * diffuseColor.rgb / max(dot(diffuseColor.rgb, stEyeW), 1e-3) * mix(vec3(1.08, 1.0, 0.91), vec3(1.12, 1.0, 0.86), smoothstep(40.0, 130.0, length(vViewPosition)));
  reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, dot(reflectedLight.indirectDiffuse, stEyeW) * grey_, 0.9 * dim);
  #ifdef LT_LIT
  if (ltMode.y > 0.5) reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, dot(reflectedLight.directDiffuse, stEyeW) * grey_, 0.9 * dim); // the still view brings the sky as its light, a piece at a time
  #endif
  float g = dot(reflectedLight.indirectSpecular, vec3(0.2126, 0.7152, 0.0722)); reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, 0.6 * g * vec3(1.04, 1.0, 0.94), 0.9 * dim); }`;

/** Walls keep the town's grey-brown under a night sky, roofs and the ground most of it; nothing of it out of a room. */
const TOWN = /* glsl */ `{ float k = stMoon * mix(0.7, 1.0, stSide) * (vStRise > 0.5 ? 1.0 : 0.92); // asphalt and paving too: a road between two lamps is grey, not navy
  #ifdef LT_LIT
  k *= 1.0 - ltHome.w;
  #endif
  float roof_ = k * smoothstep(0.2, 0.5, vStN.y) * step(5.0, vStRise); // a roof mirrors a sky that is as good as black
  reflectedLight.directDiffuse = stTown(reflectedLight.directDiffuse, material.diffuseColor, k); reflectedLight.indirectDiffuse = stTown(reflectedLight.indirectDiffuse, material.diffuseColor, k); reflectedLight.indirectSpecular *= (1.0 - 0.5 * k) * (1.0 - 0.6 * roof_); reflectedLight.directSpecular *= (1.0 - 0.5 * k) * (1.0 - 0.6 * roof_);
  // Over the lamps the town's sky still gives roofs and upper walls a faint cool light, so they are not one flat black.
  reflectedLight.indirectDiffuse += k * (1.0 - stHush) * smoothstep(5.0, 13.0, vStRise) * stOpen * RECIPROCAL_PI * material.diffuseColor / (1.0 + 9.0 * dot(material.diffuseColor, vec3(0.2126, 0.7152, 0.0722))) * (1.0 + 0.8 * max(vStN.y, 0.0)) * vec3(0.066, 0.074, 0.088); }`; // what faces up sees most of that sky: a roof parts from the wall under it

/** Adds the street's light to one of three's standard materials. */
export function outside(m: THREE.MeshStandardMaterial, light: StreetLight, p: Patch): THREE.MeshStandardMaterial {
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, light.uniforms, p.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vStP; varying vec3 vStN; varying float vStRise; varying vec3 vStW; varying vec3 vStWN;\n${p.vertexHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
  ${p.shape ?? ''}
  vec4 stQ = vec4(transformed, 1.0); vec3 stM = objectNormal;
  #ifdef USE_INSTANCING
    stQ = instanceMatrix * stQ; stM = mat3(instanceMatrix) * stM;
  #endif
  vStP = stQ.xyz; vStN = normalize(stM); vStW = (modelMatrix * stQ).xyz; vStWN = normalize(mat3(modelMatrix) * stM); vStRise = ${p.rise ?? '0.0'};
  ${p.vertex ?? ''}`);
    // The home's lamps never reach the street: left out here, or every pixel outside would add up sixteen of them.
    const lights = THREE.ShaderChunk.lights_fragment_begin
      .replace(/#if \( NUM_(POINT|SPOT|RECT_AREA)_LIGHTS > 0 \)/g, '#if 0 && ( NUM_$1_LIGHTS > 0 )')
      .replace('getDirectionalLightInfo( directionalLight, directLight );', `getDirectionalLightInfo( directionalLight, directLight );
  #ifdef LT_LIT
    directLight.color *= (ltMode.y > 0.5 ? stOpen * stTone2.y : stLit * stTone2.x) * stHeld(diffuseColor.rgb) * (1.0 - 0.65 * ltHome.w * stNight * stSide); // the still view's one piece of the sky at a time (engine/light)
  #else
    directLight.color *= stLit * stTone2.x * stHeld(diffuseColor.rgb);
  #endif`);
    const off = (p.off ?? 0.6).toFixed(2);
    let f = shader.fragmentShader
      .replace('#define STANDARD', '#define STANDARD\n#undef USE_SHADOWMAP')
      .replace('#include <common>', `#include <common>\n${HEAD}\n${KEEP_GLSL}\n${p.fragmentHead ?? ''}`)
      // Nothing of the street shows in your home (keep.ts).
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n  if (stInHome(vStW)) discard;`)
      .replace('#include <lights_fragment_begin>', `
  vec3 stAt = vStP + vStN * ${off};
  vec2 stUv = (vec2(stAt.x, -stAt.z) - stMap.xy) * stMap.z;
  float stDark = texture2D(stSunMap, stUv).${p.cars ? 'g' : 'r'};
  float stLit = smoothstep(-stMap.w, stMap.w, stAt.y - stDark);
  ${p.cars ? (drawsPlain() ? EDGE : FAR_EDGE) : ''}
  vec4 stS = texture2D(stStill, stUv);
  float stLift = clamp(vStRise / 24.0, 0.0, 1.0);
  float stOpen = mix(stS.r, 1.0, stLift * stLift * (3.0 - 2.0 * stLift)), stSide = 1.0 - abs(vStN.y);
  // Next to a wall half the sky is hidden by the wall itself, and three's own light already counts that for a wall.
  stOpen = mix(stOpen, min(1.0, stOpen * 1.75), stSide);
  // Lamps: on the ground as they fall, on walls from where they stand; above the lamps little is left.
  // Each lamp is a cone that points down: a pool on the ground, dim between two of them; on a wall it ends in a soft edge about the first floor.
  float stFlat = 2.0 * stS.g * stS.g; stFlat *= 1.0 / (1.0 + 0.6 * stFlat); // brightest right under the head, and less with every metre: no rim anywhere
  stFlat *= mix(0.4, 1.16, smoothstep(0.0, 0.72, stFlat)); // each pool is its own, and its soft edge runs into the next one's: past it the road falls to a dim grey, never to black
  vec2 stTo = stS.ba * 2.0 - 1.0; stTo = sign(stTo) * stTo * stTo * 2.0;
  float stWall = max(0.0, dot(vStN.xz, vec2(stTo.x, -stTo.y))) + 0.08 * length(stTo); float stSpot = 1.35 * stWall * stWall / (stWall + 0.4);
  float stCone = mix(0.65, 1.0, smoothstep(0.0, 3.0, vStRise)) * (1.0 - smoothstep(3.0, 9.5, vStRise));
  // No two lamps in a street are of one age: a bulb is a little yellower or paler than its neighbour's.
  vec3 stBulb = mix(vec3(1.06, 0.95, 0.72), vec3(0.96, 1.03, 1.2), stNoise(vStP.xz * 0.045 + 17.0));
  vec3 stLamps = stLamp * stBulb * (max(vStN.y, 0.0) * stFlat * (1.0 - smoothstep(5.5, 8.5, vStRise)) + 0.6 * stSpot * stSide * stCone + 0.03 * stFlat * exp(-vStRise / 5.0));
  ${drawsPlain() ? `// What the lit pavement and the windows below send back up a wall: warm, weak, gone by the third floor.
  stLamps += stNight * stGlowK * stSide * vec3(0.66, 0.4, 0.21) * (0.1 + 0.9 * min(1.0, 0.8 * stFlat + stWall)) * exp(-vStRise * vStRise / 24.0);` : `// What the lit ground sends back up, read two metres before a wall and right under anything else (light/street-glow.ts); and each shop window's own light on the pavement before it.
  vec4 stGl = texture2D(stGlowMap, (vec2(vStP.x + 2.0 * vStN.x, -vStP.z - 2.0 * vStN.z) - stGlowAt.xy) * stGlowAt.z);
  stLamps += stGlowOf(stGl, vStN, vStRise) + stGlowAt.w * 11.0 * stGl.rgb * stGl.rgb * max(vStN.y, 0.0) * exp(-vStRise * 0.8);
  // The lamps over the home house's doors (light/street-glow.ts).
  stLamps += stDoorLight(vStW, vStWN, stGlowAt.w * ${DOOR_LAMP.toFixed(1)});
  // Where no lamp reaches, a town still has the light of its windows: warm on the walls, in soft patches, and a little on open ground.
  // A dark wall takes it as much as a pale one, or it is a black wall. Beside lamps it is not there at all.
  float stFill = stGlowAt.w * ${TOWN_LIGHT.toFixed(1)} * (1.0 - smoothstep(0.12, 0.42, stGl.a));
  #ifdef LT_LIT
  stFill *= 1.0 - ltHome.w; // out of a room the walls across have their own light, below
  #endif
  if (stFill > 0.0) stLamps += stFill * (stSide * vec3(0.05, 0.035, 0.023) / (0.1 + 1.5 * dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))) * (0.55 + 0.9 * ltPools(vStP, vStN)) * mix(1.0, 0.65, smoothstep(2.0, 20.0, vStRise)) * stOpen
    + max(vStN.y, 0.0) * (1.0 - smoothstep(0.5, 4.0, vStRise)) * stS.r * vec3(0.05, 0.036, 0.022)
    + max(vStN.y, 0.0) * smoothstep(4.0, 9.0, vStRise) * vec3(0.022, 0.015, 0.01) / (0.1 + 1.5 * dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)))); // the town's glow on a roof, a dark one too`}
  // Over that a wall has only the night: cool, and paler on the side of the house that faces the moon, so a block keeps its corners.
  stLamps += stMoon * stSide * vec3(0.9, 0.98, 1.1) * (0.018 + 0.4 * stNoMoon * max(dot(vStN, stSunTo), 0.0) * stHeld(diffuseColor.rgb)) * stOpen;
  // At night a yard or a lane is lit a little by the windows round it: warm, in soft patches, and none of it reaches the roofs.
  float stLow = stNight * (1.0 - smoothstep(4.0, 16.0, vStRise));
  stLamps += stLow * stGlowK * (0.35 + 0.65 * (1.0 - stS.r)) * (vec3(0.13, 0.095, 0.06) * (0.45 + 1.1 * stNoise(vStP.xz * 0.16 + 5.0)) * (1.0 - 0.5 * stS.r) + vec3(0.07, 0.1, 0.15));
  // Open ground between the lamps: what a town's lit sky and all its walls send down. Dark, but a crossing still reads.
  stLamps += stLow * stGlowK * stS.r * max(vStN.y, 0.0) * vec3(0.138, 0.152, 0.174);
  // Out of a lit room the walls across are seen with a wider eye: all of these windows' light, up to the roofs.
  #ifdef LT_LIT
  // Each lit window and lamp is a pool of its own on them (light/pools.ts); the ground sends a little up.
  stLamps += ltHome.w * stNight * stGlowK * stSide * (vec3(0.25, 0.175, 0.105) * (0.1 + 2.8 * ltPools(vStP, vStN)) + vec3(0.36, 0.245, 0.14) * exp(-vStRise / 6.0) + vec3(0.045));
  #endif
  vec2 stTone2 = stTone;
  #ifdef LT_LIT
  stTone2 = mix(stTone, vec2(1.0), ltHome.w); // out of a room the light outside is set for that room (engine/light)
  #endif
  ${p.light ?? ''}
  float stQuiet = 1.0 - stHush * stNight * mix(0.3, 0.62, max(vStN.y, 0.0)); stLamps *= stQuiet; stLit *= stQuiet;
  ${lights}`)
      // The street's lamps are in the maps already: a scene that adds some to everything outside leaves these out.
      .replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace('ltStreetTint.w > 0.5', 'false'))
      .replace('#include <lights_fragment_end>', `
  // At night the sky gives little: it is the moon that shows which way a wall or a roof faces.
  float stDusk = 1.0 - stNight * mix(0.45, 0.2, stLift); irradiance *= stDusk; iblIrradiance *= stDusk;
  irradiance = irradiance * stTone2.y * stOpen * stHeld(diffuseColor.rgb) + stBounce * (1.0 - 0.85 * stOpen) * (1.0 + 1.2 * (1.0 - stOpen) * (1.0 - stOpen)) * mix(1.0, 0.8, stSide) + stLamps;
  iblIrradiance *= stTone2.y * stOpen * stHeld(diffuseColor.rgb);
  // What mirrors the street does it itself, just below: the houses across stand in it, which no map of the sky knows.
  radiance *= ${p.mirror ? `1.0 - min(1.0, ${p.mirror})` : 'stOpen * stOpen'};
  #include <lights_fragment_end>
  ${p.cars ? SHADE : ''}
  ${drawsPlain() ? '' : TOWN}
  ${p.last ?? ''}
  ${p.mirror ? `{ vec3 stR = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
    vec3 stIn = stSkyTo(stR, stOpen);
    reflectedLight.indirectSpecular += (${p.mirror}) * (0.04 + 0.96 * pow(1.0 - saturate(dot(geometryNormal, geometryViewDir)), 5.0)) * (${p.seen ?? 'stIn'})${p.road === undefined ? '' : ` * mix(${p.road.toFixed(2)}, 1.0, smoothstep(-0.55, -0.02, stR.y))`}; }` : ''}`)
      .replace('#include <tonemapping_fragment>', `
  // From high up the air under you is thin: the town seen from far off stays a town and not a sheet of haze.
  float stAway = max(length(vViewPosition) - 0.7 * max(cameraPosition.y - 60.0, 0.0), 0.0);
  { float stD = stAway * stFar; gl_FragColor.rgb = mix(stHaze, gl_FragColor.rgb, exp(-stD * stD - stD * 0.12)); }
  #ifdef LT_LIT // from outside the town's own air lies between: past the home every street is paler and cooler than the one before it. Out of a room engine/light has it.
  { float stOn = max(stAway - 145.0 - ${PAST}, 0.0), stBetween = 1.0 - exp(-stOn * mix(0.0005, 0.0018, stNight) * smoothstep(0.0, 120.0, stOn) * (1.0 - ltHome.w)); gl_FragColor.rgb = mix(gl_FragColor.rgb, stHaze * mix(vec3(0.93, 1.08, 1.24), vec3(0.95, 0.76, 0.58), stNight), stBetween); }
  #endif
  #include <tonemapping_fragment>`);
    f = f.replace('#include <color_fragment>', `#include <color_fragment>\n${p.color ?? ''}
  // Pale felt, lead and tin look blue under a night sky: in the dark they are plain grey roofs. Red tiles stay red.
  { float l = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)), up = stMoon * smoothstep(0.2, 0.5, vStN.y) * step(5.0, vStRise);
    diffuseColor.rgb = mix(diffuseColor.rgb, l * vec3(1.05, 1.0, 0.92), up * max(0.95 * smoothstep(0.0, 0.12, (diffuseColor.b - diffuseColor.r) / max(l, 1e-3)), 0.9 * smoothstep(0.95, 0.99, vStN.y) * smoothstep(0.0, 0.02, max(diffuseColor.g, diffuseColor.b) - diffuseColor.r))) * (1.0 - 0.45 * up * smoothstep(0.1, 0.4, l)); }
  #ifdef LT_LIT // out of a room by day: as the home's own house has it (engine/house/material.ts seen)
  diffuseColor.rgb = mix(diffuseColor.rgb, 1.22 * pow(max(diffuseColor.rgb, 0.0), vec3(1.3)), ltHome.w * ltHaze.w);
  #endif`);
    if (p.rough) f = f.replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${p.rough}`);
    if (p.normal) f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${p.normal}`);
    if (p.glow) f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${p.glow}`);
    shader.fragmentShader = f;
  };
  m.defines = { ...m.defines, LT_OUTSIDE: '' };
  m.customProgramCacheKey = () => `street-${p.key}`;
  return m;
}
