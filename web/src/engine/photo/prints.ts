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
uniform sampler2D t; uniform vec3 k; uniform float ka; uniform vec3 cap; varying vec2 u;
void main() { vec4 c = texture2D(t, u); gl_FragColor = vec4(min(c.rgb, cap) * k, c.a * ka); }`;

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
uniform sampler2D t; uniform vec3 wb; uniform float ev; uniform float day; uniform float low; uniform float punch; varying vec2 u;
float rnd(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
/* A made-up street, out of focus: it is only ever seen through a window. */
vec3 outside(vec2 p) {
  const float top = 0.6;
  vec3 up = mix(vec3(0.010, 0.020, 0.045), mix(vec3(0.62, 0.78, 1.0), vec3(0.95, 0.58, 0.60), low), day);
  vec3 edge = mix(vec3(0.022, 0.032, 0.06), mix(vec3(1.25, 1.36, 1.45), vec3(3.4, 1.25, 0.36), low), day);
  vec3 sky = mix(edge, up, smoothstep(top, 1.05, p.y));
  vec2 g = vec2(p.x * 12.0, (top - p.y) * 8.0), f = abs(fract(g) - 0.5);
  float pane = (1.0 - smoothstep(0.10, 0.34, f.x)) * (1.0 - smoothstep(0.14, 0.40, f.y));
  float lit = step(0.72, rnd(floor(g)));
  // At sunset the houses stand in its light, and their windows show the sky.
  vec3 wall = mix(vec3(0.018, 0.018, 0.022), vec3(0.95, 0.80, 0.58), day) * mix(vec3(1.0), vec3(1.5, 0.92, 0.62), low);
  vec3 glass = mix(mix(vec3(0.010, 0.012, 0.016), vec3(1.0, 0.56, 0.20), lit * 0.55), vec3(0.42, 0.46, 0.50), day);
  glass = mix(glass, edge * 0.55, low * 0.8);
  return mix(mix(wall, glass, pane), sky, smoothstep(top - 0.035, top + 0.045, p.y));
}
/* The film's curve (AgX's shape, fitted by a polynomial): lamps turn white gently instead of clipping. */
vec3 curve(vec3 x) { vec3 a = x * x, b = a * a; return 15.5 * b * a - 40.14 * b * x + 31.96 * b - 6.868 * a * x + 0.4298 * a + 0.1191 * x - 0.00232; }
void main() {
  vec2 p = vec2(u.x, 1.0 - u.y);
  vec4 s = texture2D(t, p);
  float a = clamp(s.a, 0.0, 1.0);
  vec3 c = max(s.rgb, 0.0) * wb * ev + (1.0 - a) * outside(p);
  c = mat3(0.842479, 0.0423283, 0.0423757, 0.0784336, 0.8784686, 0.0784336, 0.0792237, 0.0791661, 0.879143) * c;
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
  c = pow(max(curve(c), 0.0), vec3(punch));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (c - l) * 1.04;
  c = mat3(1.196879, -0.0528969, -0.0529716, -0.0980209, 1.1519031, -0.0980435, -0.0990297, -0.0989612, 1.1510737) * c;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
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
  const add = flat(ADD, { t: { value: null }, k: { value: new THREE.Vector3(1, 1, 1) }, ka: { value: 0 }, cap: { value: new THREE.Vector3() } }, true);
  const meter = flat(METER, { t: { value: null } });
  const develop = flat(DEVELOP, { t: { value: null }, wb: { value: new THREE.Vector3(1, 1, 1) }, ev: { value: 1 }, day: { value: 0 }, low: { value: 0 }, punch: { value: 1.2 } });
  const smooth = flat(SMOOTH, { t: { value: null }, base: { value: null }, geo: { value: null }, px: { value: new THREE.Vector2() }, wide: { value: 1 }, keep: { value: 1 }, div: { value: 0 }, mul: { value: 0 } });
  const quad = new FullScreenQuad(add);
  let canvas: HTMLCanvasElement | null = null;
  const draw = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) => { quad.material = m; renderer.setRenderTarget(to); quad.render(renderer); };
  /** Adds one picture to another: `k` times its colours, `ka` times how much of the frame it fills. */
  const addTo = (to: THREE.WebGLRenderTarget, from: THREE.WebGLRenderTarget, k: RGB3 | number, ka = 0, cap: RGB3 = NO_CAP) => {
    const u = add.uniforms;
    u.t!.value = from.texture; u.ka!.value = ka;
    (u.k!.value as THREE.Vector3).set(...(typeof k === 'number' ? [k, k, k] as const : k));
    (u.cap!.value as THREE.Vector3).set(...cap);
    draw(add, to);
  };
  return {
    addTo,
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
    async develop(sum: THREE.WebGLRenderTarget, o: { lift: (average: number) => number; wb: RGB3; day: number; low: number }, own: (go: () => void) => void): Promise<Blob | null> {
      const w = sum.width, h = sum.height, small = print8(METER_W, METER_H), big = print8(w, h);
      try {
        own(() => { meter.uniforms.t!.value = sum.texture; draw(meter, small); });
        const m = new Uint8Array(METER_W * METER_H * 4);
        await renderer.readRenderTargetPixelsAsync(small, 0, 0, METER_W, METER_H, m);
        let s = 0, n = 0;
        for (let i = 0; i < m.length; i += 4) if (m[i + 2]! > 127) { s += ((m[i]! + m[i + 1]! / 255) / 255) * 28 - 14; n++; }
        const u = develop.uniforms;
        own(() => {
          u.t!.value = sum.texture; u.ev!.value = o.lift(2 ** (s / Math.max(1, n))); u.day!.value = o.day; u.low!.value = o.low; u.punch!.value = 1.2 - 0.06 * o.day;
          (u.wb!.value as THREE.Vector3).set(...o.wb);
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
        return await new Promise<Blob | null>((ok) => canvas!.toBlob(ok, 'image/jpeg', 0.85));
      } finally { small.dispose(); big.dispose(); }
    },
    dispose() { add.dispose(); smooth.dispose(); meter.dispose(); develop.dispose(); quad.dispose(); canvas = null; },
  };
}
