/**
 * The darkroom (docs/LOOK.md "Photographs"): adds light to a picture, puts the layers of light together in a scene's
 * colours, and develops the sum as a camera would. All of it is flat drawings on the graphics chip, in 16-bit numbers:
 * phones cannot add up in 32.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { RGB3 } from '../../lib/photo-rays';

const VERTEX = 'varying vec2 u; void main() { u = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const ADD = `
uniform sampler2D t; uniform vec3 k; uniform float ka; uniform vec3 cap; uniform float packed; varying vec2 u;
void main() {
  vec4 c = texture2D(t, u);
  if (packed > 0.5) c = vec4(c.rgb * exp2(floor(c.a * 255.0 + 0.5) - 128.0), 0.0);
  gl_FragColor = vec4(min(c.rgb, cap) * k, c.a * ka);
}`;

/** Light that is finished, in half the memory: 8 bits a colour and one step of brightness for all three. No share of the frame. */
const PACK = `
uniform sampler2D t; varying vec2 u;
void main() {
  vec3 c = max(texture2D(t, u).rgb, 0.0);
  float e = ceil(log2(max(max(c.r, c.g), max(c.b, 1e-30))));
  gl_FragColor = vec4(floor(c * exp2(-e) * 255.0 + 0.5) / 255.0, clamp(e + 128.0, 0.0, 255.0) / 255.0);
}`;

/** How bright, as a number an 8-bit picture can hold in two parts. Only what is inside the home counts. */
const METER = `
uniform sampler2D t; varying vec2 u;
void main() {
  vec4 c = texture2D(t, u);
  float l = (log2(1e-4 + dot(max(c.rgb, 0.0), vec3(0.2126, 0.7152, 0.0722))) + 14.0) / 28.0;
  float v = clamp(l, 0.0, 1.0) * 255.0;
  gl_FragColor = vec4(floor(v) / 255.0, fract(v), step(0.99, c.a), 1.0);
}`;

const DEVELOP = `
uniform sampler2D t; uniform vec3 wb; uniform float ev; uniform float day; uniform float low; uniform float punch; uniform float crisp;
uniform sampler2D street; uniform float lift; uniform mat3 look; uniform vec2 lens; uniform vec3 eye; uniform vec2 px; uniform float rise; uniform sampler2D shade; uniform float deep; varying vec2 u;
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float puff(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(rnd(i), rnd(i + vec2(1.0, 0.0)), f.x), mix(rnd(i + vec2(0.0, 1.0)), rnd(i + 1.0), f.x), f.y); }
/* The sky: deep overhead, pale at the edge, with soft clouds by day. */
vec3 air(vec3 d) {
  vec3 up = mix(vec3(0.010, 0.016, 0.034), mix(vec3(0.22, 0.46, 0.98), vec3(0.95, 0.58, 0.60), low), day);
  vec3 edge = mix(vec3(0.030, 0.034, 0.048), mix(vec3(0.72, 0.98, 1.30), vec3(2.6, 1.1, 0.4), low), day);
  float h = max(d.y, 0.0);
  vec2 q = d.xz / (h + 0.12) * 1.3;
  float c = puff(q) * 0.5 + puff(q * 2.3 + 7.0) * 0.27 + puff(q * 5.1 + 3.0) * 0.15 + puff(q * 11.0) * 0.08;
  return mix(mix(edge, up, 1.0 - exp(-3.2 * h)), mix(vec3(1.45), vec3(1.9, 1.05, 0.72), low), smoothstep(0.5, 0.78, c) * 0.9 * day * smoothstep(0.02, 0.2, h));
}
/* A made-up yard, where the real street is not at hand: houses across, side by side, each of its own height and colour,
   under the sky. 15 m away on every side; behind the home's own building they are the next houses, further off. */
vec3 yard(vec3 d) {
  float own = step(1e-6, lift), R = mix(15.0, 34.0, own);
  vec2 far = (sign(d.xz) * R - eye.xz * 0.4) / (abs(d.xz) + 1e-5) * sign(d.xz);
  bool side = far.x < far.y; float t = min(far.x, far.y), y = eye.y + d.y * t, s = side ? eye.z + d.z * t + 90.0 : eye.x + d.x * t + 40.0;
  float house = floor(s / 13.0), tint = rnd(vec2(house, side ? 1.0 : 2.0)), x = fract(s / 13.0) * 13.0;
  float eaves = mix(2.3, 0.4, own) + 1.6 * rnd(vec2(house, 5.0)), rise = 2.0;
  if (abs(x - 3.0 - 5.0 * tint) < 0.45 && y > eaves && y < eaves + rise + 0.9) return mix(vec3(0.012), vec3(0.34, 0.20, 0.15), day); // a chimney
  if (y > eaves + rise) return air(d);
  vec3 wall = mix(vec3(0.020, 0.019, 0.021), mix(vec3(0.66, 0.52, 0.33), vec3(0.62, 0.57, 0.49), tint) * (side ? 0.9 : 1.05), day) * mix(vec3(1.0), vec3(1.4, 0.92, 0.66), low);
  if (y > eaves) return mix(vec3(0.012, 0.012, 0.015), mix(vec3(0.33, 0.13, 0.085), vec3(0.17, 0.18, 0.19), step(0.55, tint)), day) * (0.92 + 0.12 * step(0.12, fract(s / 0.6))) * (1.0 + 0.1 * (y - eaves));
  if (y > eaves - 0.35) return wall * 1.25;
  wall *= (1.0 - 0.10 * smoothstep(3.0, -8.0, y) + 0.02 * (rnd(floor(vec2(s, y) * 30.0)) - 0.5)) * (1.0 - 0.35 * step(x, 0.12));
  vec2 g = vec2(s / 2.6, (y - eaves + 24.8) / 3.1), q = (fract(g) - vec2(0.5, 0.56)) * vec2(2.6, 3.1); float n = rnd(floor(g));
  vec2 a = abs(q) - vec2(0.55, 0.80);
  if (max(a.x, a.y) > 0.09) return q.y < -0.89 && q.y > -0.97 && abs(q.x) < 0.72 ? wall * 1.2 : wall;
  vec3 paint = mix(vec3(0.035), vec3(0.72, 0.71, 0.67), day);
  if (max(a.x, a.y) > 0.0 || abs(q.x) < 0.035 || abs(q.y - 0.32) < 0.03) return paint;
  vec3 lit = mix(vec3(1.0, 0.62, 0.30), vec3(1.0, 0.74, 0.46), rnd(floor(g) + 3.0)) * (0.35 + 0.4 * n) * (0.75 + 0.25 * smoothstep(-0.8, 0.8, q.y));
  vec3 glass = mix(n > 0.66 ? lit : vec3(0.012, 0.014, 0.019), vec3(0.17, 0.20, 0.23) + 0.10 * smoothstep(-0.8, 0.8, q.y), day);
  return mix(glass, paint * 0.8, step(0.36, abs(q.x)) * step(0.45, rnd(floor(g) + 7.0)) * 0.8); // curtains
}
/* Where neither the street nor the home's own building stands, the made-up houses and the sky show. */
vec3 outside(vec2 p) {
  vec3 d = normalize(look * vec3((p.x * 2.0 - 1.0) * lens.x, (p.y * 2.0 - 1.0 + rise) * lens.y, -1.0));
  if (lift <= 0.0) return yard(d);
  vec4 s = texture2D(street, p);
  // By day it has an exposure of its own (lift), the one it has when you walk there, whatever the room was set to: so the sun and the shade out there keep their
  // contrast and paint its colour. (The film multiplies by the room's: taken out here.)
  vec3 far = mix(min(s.rgb * lift, 6.0), min(s.rgb * lift, 40.0) / max(wb * ev, vec3(1e-4)), day);
  return far + (s.a < 0.999 ? (1.0 - clamp(s.a, 0.0, 1.0)) * yard(d) : vec3(0.0));
}
/* The film's curve (AgX's shape, fitted by a polynomial): lamps turn white gently instead of clipping. */
vec3 curve(vec3 x) { vec3 a = x * x, b = a * a; return 15.5 * b * a - 40.14 * b * x + 31.96 * b - 6.868 * a * x + 0.4298 * a + 0.1191 * x - 0.00232; }
vec3 film(vec3 c) {
  c = mat3(0.842479, 0.0423283, 0.0423757, 0.0784336, 0.8784686, 0.0784336, 0.0792237, 0.0791661, 0.879143) * c;
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  c = pow(max(curve(c), 0.0), vec3(punch));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (c - l) * (1.04 + 0.26 * day);
  c = mat3(1.196879, -0.0528969, -0.0529716, -0.0980209, 1.1519031, -0.0980435, -0.0990297, -0.0989612, 1.1510737) * c;
  return clamp(c, 0.0, 1.0);
}
/* The room and what is outside go through the film apart: a bright sky added first would eat the edge of every window bar
   and leave it in steps. */
vec3 at(vec2 p) {
  vec4 s = texture2D(t, p);
  float a = clamp(s.a, 0.0, 1.0);
  vec3 c = max(s.rgb, 0.0) / max(a, 0.004) * wb * ev;
  // What shines or lies in the full sun has no shade in it.
  c *= mix(1.0, texture2D(shade, p).r, deep * (1.0 - smoothstep(1.5, 5.0, max(c.r, c.g))));
  c = a > 0.004 ? film(c) : vec3(0.0);
  return a < 0.996 ? mix(film(outside(p)), c, a) : c;
}
void main() {
  vec2 p = vec2(u.x, 1.0 - u.y);
  vec3 c = at(p), n = (at(p + vec2(px.x, 0.0)) + at(p - vec2(px.x, 0.0)) + at(p + vec2(0.0, px.y)) + at(p - vec2(0.0, px.y))) * 0.25;
  // Averaging many drawings leaves a picture a little soft: a touch of sharpness, never enough for a rim round things.
  // One of few drawings (crisp 0) still has grain on its edges, and is left as it is.
  gl_FragColor = vec4(clamp(c + crisp * clamp((c - n) * 0.8, -0.05, 0.05), 0.0, 1.0), 1.0);
}`;

/**
 * One step of a blur that minds edges: a spot takes the light of the spots round it that lie on the same flat surface, so
 * grain and streaks go and corners stay sharp. The colour of the things themselves is taken out first and put back last.
 */
const SMOOTH = `
uniform sampler2D t; uniform sampler2D base; uniform sampler2D geo; uniform vec2 px; uniform float wide; uniform float keep; uniform float div; uniform float mul; varying vec2 u;
bool other(vec4 g0, vec2 step) { vec4 g = texture2D(geo, u + step); return dot(g.xyz, g0.xyz) < 0.9 || abs(g.w - g0.w) > 0.04; }
vec3 light(vec2 q) { vec3 c = texture2D(t, q).rgb; return mix(c, c / max(texture2D(base, q).rgb, 1e-3), div); }
void main() {
  vec4 g0 = texture2D(geo, u);
  vec3 c0 = light(u), sum = vec3(0.0);
  float l0 = dot(c0, vec3(0.33)), w = 0.0;
  // On the line between two surfaces a spot holds a little of both: it is right as it is.
  if (dot(g0.xyz, g0.xyz) < 0.5 || other(g0, vec2(px.x, 0.0)) || other(g0, vec2(-px.x, 0.0)) || other(g0, vec2(0.0, px.y)) || other(g0, vec2(0.0, -px.y))) { sum = c0; w = 1.0; }
  else for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) {
    vec2 q = u + vec2(float(i), float(j)) * px * wide;
    vec4 g = texture2D(geo, q);
    vec3 c = light(q);
    float a = i == 0 ? 0.375 : abs(float(i)) < 1.5 ? 0.25 : 0.0625, b = j == 0 ? 0.375 : abs(float(j)) < 1.5 ? 0.25 : 0.0625;
    float k = a * b * pow(max(dot(g0.xyz, g.xyz), 0.0), 24.0) * exp(-abs(g.w - g0.w) / 0.03) * exp(-abs(dot(c, vec3(0.33)) - l0) / (keep * l0 + 1e-6));
    sum += c * k; w += k;
  }
  sum /= max(w, 1e-6);
  gl_FragColor = vec4(sum * mix(vec3(1.0), max(texture2D(base, u).rgb, 1e-3), mul), 1.0);
}`;
/**
 * The soft shade where things meet: under a sofa, behind a cupboard, along a skirting board. The few hundred lights of a photograph reach
 * a little too well into such corners. Every spot's place is worked out from the surface it lies on (`faces`); what rises round it within
 * half a metre takes light from it. 1: open.
 */
const CONTACT = `
uniform sampler2D geo; uniform mat3 look; uniform vec2 lens; uniform float rise; uniform vec3 eye; varying vec2 u;
vec3 place(vec2 p, vec4 g) { vec3 d = look * vec3((p.x * 2.0 - 1.0) * lens.x, (p.y * 2.0 - 1.0 + rise) * lens.y, -1.0); float f = dot(g.xyz, d); return eye + d * ((g.w - dot(g.xyz, eye)) / (abs(f) < 1e-4 ? -1e-4 : f)); }
void main() {
  vec4 g = texture2D(geo, u);
  if (dot(g.xyz, g.xyz) < 0.5) { gl_FragColor = vec4(1.0); return; }
  vec3 P = place(u, g); float far = max(length(P - eye), 0.4), shut = 0.0;
  vec2 cell = mod(floor(gl_FragCoord.xy), 4.0); float turn = (cell.x * 4.0 + cell.y) / 16.0 * 6.2832;
  for (int i = 0; i < 28; i++) {
    float k = (float(i) + 0.5) / 28.0, a = float(i) * 2.39996 + turn; vec2 q = u + vec2(cos(a), sin(a)) * k * REACH / far * 0.5 / lens;
    if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) continue;
    vec4 h = texture2D(geo, q);
    if (dot(h.xyz, h.xyz) < 0.5) continue;
    vec3 v = place(q, h) - P; float d = length(v);
    shut += max(dot(v, g.xyz) / max(d, 1e-3) - 0.08 - 0.012 / max(d, 0.02), 0.0) * (1.0 - smoothstep(0.15 * REACH, REACH, d));
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - shut / 28.0 * 2.6, 0.0, 1.0)), 1.0);
}`.replace(/REACH/g, '0.55');
/** Its four by four pattern evened out, on one surface at a time. */
const EVEN = `
uniform sampler2D t; uniform sampler2D geo; uniform vec2 px; varying vec2 u;
void main() {
  vec4 g0 = texture2D(geo, u); float sum = 0.0, w = 0.0;
  for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) {
    vec2 q = u + (vec2(float(i), float(j)) - 1.5) * px; vec4 g = texture2D(geo, q);
    float k = (dot(g.xyz, g0.xyz) > 0.8 || dot(g0.xyz, g0.xyz) < 0.5) && abs(g.w - g0.w) < 0.08 ? 1.0 : 0.001;
    sum += texture2D(t, q).r * k; w += k;
  }
  gl_FragColor = vec4(vec3(sum / w), 1.0);
}`;
/** Which way each spot faces, and which flat surface it lies on: two spots with the same four numbers are on one wall. */
export const faces = () => new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  vertexShader: `varying vec3 vN; varying vec3 vP;
void main() {
  vec4 p = vec4(position, 1.0); vec3 n = normal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
  #endif
  p = modelMatrix * p; vP = p.xyz; vN = mat3(modelMatrix) * n; gl_Position = projectionMatrix * viewMatrix * p;
}`,
  fragmentShader: 'varying vec3 vN; varying vec3 vP; void main() { vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; gl_FragColor = vec4(n, dot(n, vP)); }',
});

/** A picture that collects light: 16 bit, no depth of its own. */
export const paper = (w: number, h: number) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const print8 = (w: number, h: number) => new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const flat = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, add = false) => new THREE.ShaderMaterial({
  uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, transparent: add,
  ...(add ? { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor } : { blending: THREE.NoBlending }),
});
const METER_W = 96, METER_H = 64;
export const NO_CAP: RGB3 = [1e4, 1e4, 1e4];

export type Darkroom = ReturnType<typeof darkroom>;
export function darkroom(renderer: THREE.WebGLRenderer) {
  const add = flat(ADD, { t: { value: null }, k: { value: new THREE.Vector3(1, 1, 1) }, ka: { value: 0 }, cap: { value: new THREE.Vector3() }, packed: { value: 0 } }, true);
  const pack = flat(PACK, { t: { value: null } });
  const meter = flat(METER, { t: { value: null } });
  const develop = flat(DEVELOP, { t: { value: null }, wb: { value: new THREE.Vector3(1, 1, 1) }, ev: { value: 1 }, day: { value: 0 }, low: { value: 0 }, punch: { value: 1.2 }, crisp: { value: 1 }, street: { value: null }, lift: { value: 0 }, look: { value: new THREE.Matrix3() }, lens: { value: new THREE.Vector2() }, px: { value: new THREE.Vector2() }, eye: { value: new THREE.Vector3() }, rise: { value: 0 }, shade: { value: null }, deep: { value: 0 } });
  const contact = flat(CONTACT, { geo: { value: null }, look: { value: new THREE.Matrix3() }, lens: { value: new THREE.Vector2() }, rise: { value: 0 }, eye: { value: new THREE.Vector3() } });
  const even = flat(EVEN, { t: { value: null }, geo: { value: null }, px: { value: new THREE.Vector2() } });
  const smooth = flat(SMOOTH, { t: { value: null }, base: { value: null }, geo: { value: null }, px: { value: new THREE.Vector2() }, wide: { value: 1 }, keep: { value: 1 }, div: { value: 0 }, mul: { value: 0 } });
  const quad = new FullScreenQuad(add);
  let canvas: HTMLCanvasElement | null = null;
  const draw = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => { quad.material = m; renderer.setRenderTarget(to); quad.render(renderer); };
  /** Adds one picture to another: `k` times its colours, `ka` times how much of the frame it fills. */
  const addTo = (to: THREE.WebGLRenderTarget, from: THREE.WebGLRenderTarget, k: RGB3 | number, ka = 0, cap: RGB3 = NO_CAP) => {
    const u = add.uniforms;
    u.t!.value = from.texture; u.ka!.value = ka; u.packed!.value = from.texture.type === THREE.UnsignedByteType ? 1 : 0;
    (u.k!.value as THREE.Vector3).set(...(typeof k === 'number' ? [k, k, k] as const : k));
    (u.cap!.value as THREE.Vector3).set(...cap);
    draw(add, to);
  };
  /** Where a flat drawing's rays start and go. */
  const aim = (u: Record<string, THREE.IUniform>, cam: THREE.PerspectiveCamera, shift: number) => {
    const ty = Math.tan((cam.fov * Math.PI) / 360);
    (u.look!.value as THREE.Matrix3).setFromMatrix4(cam.matrixWorld); (u.lens!.value as THREE.Vector2).set(ty * cam.aspect, ty); (u.eye!.value as THREE.Vector3).copy(cam.position); u.rise!.value = shift;
  };
  return {
    addTo,
    /** All it draws with, to be built before it is needed. */
    looks: [add, pack, smooth, contact, even, meter, develop] as const,
    /** The shade where things meet, from the surfaces in the picture. */
    contact(geo: THREE.WebGLRenderTarget, cam: THREE.PerspectiveCamera, shift: number): THREE.WebGLRenderTarget {
      const raw = print8(geo.width, geo.height), out = print8(geo.width, geo.height), u = contact.uniforms;
      aim(u, cam, shift); u.geo!.value = even.uniforms.geo!.value = geo.texture;
      draw(contact, raw);
      even.uniforms.t!.value = raw.texture; (even.uniforms.px!.value as THREE.Vector2).set(1 / geo.width, 1 / geo.height);
      draw(even, out);
      raw.dispose();
      return out;
    },
    /** The same light in half the memory, for `addTo` alone. The one it came from is given back. */
    pack(light: THREE.WebGLRenderTarget): THREE.WebGLRenderTarget {
      const to = print8(light.width, light.height);
      pack.uniforms.t!.value = light.texture;
      draw(pack, to);
      light.dispose();
      return to;
    },
    /** Takes the grain out of `light` (in place), `steps` times wider. `keep`: how different in brightness still counts as the same light. */
    smooth(light: THREE.WebGLRenderTarget, base: THREE.WebGLRenderTarget, geo: THREE.WebGLRenderTarget, steps: number, keep: number) {
      const u = smooth.uniforms, other = paper(light.width, light.height);
      let from = light, to = other;
      u.base!.value = base.texture; u.geo!.value = geo.texture; u.keep!.value = keep;
      (u.px!.value as THREE.Vector2).set(1 / light.width, 1 / light.height);
      for (let i = 0; i < steps; i++) {
        u.t!.value = from.texture; u.wide!.value = 2 ** i; u.div!.value = i === 0 ? 1 : 0; u.mul!.value = i === steps - 1 ? 1 : 0;
        draw(smooth, to);
        [from, to] = [to, from];
      }
      if (from !== light) { renderer.setRenderTarget(light); renderer.clear(); addTo(light, from, 1); }
      other.dispose();
    },
    /** `sum`: the mixed light. `lift`: from its average brightness, how much to lift it. Reads back without waiting on the chip. */
    async develop(sum: THREE.WebGLRenderTarget, o: { lift: (average: number) => number; wb: RGB3; day: number; low: number; crisp: number; cam: THREE.PerspectiveCamera; shift: number; shade: THREE.WebGLRenderTarget | null; street: { picture: THREE.WebGLRenderTarget; lift: number } | null }, own: (go: () => void) => void): Promise<Blob | null> {
      const w = sum.width, h = sum.height, small = print8(METER_W, METER_H), big = print8(w, h);
      try {
        own(() => { meter.uniforms.t!.value = sum.texture; draw(meter, small); });
        const m = new Uint8Array(METER_W * METER_H * 4);
        await renderer.readRenderTargetPixelsAsync(small, 0, 0, METER_W, METER_H, m);
        let s = 0, n = 0;
        for (let i = 0; i < m.length; i += 4) if (m[i + 2]! > 127) { s += ((m[i]! + m[i + 1]! / 255) / 255) * 28 - 14; n++; }
        const u = develop.uniforms;
        own(() => {
          u.t!.value = sum.texture; u.ev!.value = o.lift(2 ** (s / Math.max(1, n))); u.day!.value = o.day; u.low!.value = o.low; u.crisp!.value = o.crisp; u.punch!.value = 1.2 + 0.2 * o.day;
          (u.wb!.value as THREE.Vector3).set(...o.wb);
          (u.px!.value as THREE.Vector2).set(1 / w, 1 / h);
          u.street!.value = o.street?.picture.texture ?? null; u.lift!.value = o.street?.lift ?? 0;
          u.shade!.value = o.shade?.texture ?? null; u.deep!.value = o.shade ? 0.85 : 0;
          aim(u, o.cam, o.shift);
          draw(develop, big);
        });
        const px = new Uint8Array(w * h * 4);
        await renderer.readRenderTargetPixelsAsync(big, 0, 0, w, h, px);
        canvas ??= document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const g = canvas.getContext('2d');
        if (!g) return null;
        g.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0);
        // JPEG, never WebP: Safari cannot write it and hands back a PNG without saying so.
        return await new Promise<Blob | null>((ok) => canvas!.toBlob(ok, 'image/jpeg', 0.88));
      } finally { small.dispose(); big.dispose(); }
    },
    dispose() { add.dispose(); pack.dispose(); contact.dispose(); even.dispose(); smooth.dispose(); meter.dispose(); develop.dispose(); quad.dispose(); canvas = null; },
  };
}
