/**
 * Moving light in the picture (docs/LIVE-SUN.md "Moving light"). A candle or a fire in a lamp is shown without drawing the
 * home again and again: there are two pictures of it, one with those lamps at their highest and one at their lowest, both
 * with every shadow and all the light that comes back off the walls, and each frame mixes them. Near a lamp its own beat
 * counts most, so two candles never move together. One flat picture a frame, about thirty a second, and only while a lamp
 * plays, the view stands still and the page is seen.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/** Lamps with a beat of their own; more than this follow the nearest of them. */
export const MOST = 8;
/** At least this long between two pictures, ms. */
const EVERY_MS = 30;
/** The fine pair comes in over the first one in this long, ms. */
const OVER_MS = 700;

type Pair = { high: THREE.FramebufferTexture; low: THREE.FramebufferTexture };
/** Where a playing lamp stands in the picture, 0..1 from the lower left, and how high its light is now. */
export type Spark = { x: number; y: number; level: number };

export class Flame {
  /** The pair on the screen, and the one that comes in over it. */
  private pair: Pair | null = null;
  private next: Pair | null = null;
  private since = 0;
  private last = 0;
  private readonly size = new THREE.Vector2();
  private readonly quad = new FullScreenQuad();
  private readonly mat: THREE.ShaderMaterial;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        high: { value: null }, low: { value: null }, high2: { value: null }, low2: { value: null }, over: { value: 0 }, count: { value: 0 },
        sparks: { value: Array.from({ length: MOST }, () => new THREE.Vector3()) }, wide: { value: 1 }, seed: { value: 0 },
      },
      depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D high; uniform sampler2D low; uniform sampler2D high2; uniform sampler2D low2; uniform float over; uniform int count; uniform vec3 sparks[${MOST}]; uniform float wide; uniform float seed; varying vec2 vUv;
        vec3 lit(sampler2D a, sampler2D b, float k) { vec3 h = texture2D(a, vUv).rgb, l = texture2D(b, vUv).rgb; return max(mix(l * l, h * h, k), l * l * 0.35); }
        void main() {
          float sum = 0.0, all = 1e-5;
          for (int i = 0; i < ${MOST}; i++) {
            if (i >= count) break;
            vec2 d = (vUv - sparks[i].xy) * vec2(wide, 1.0);
            float w = 1.0 / (dot(d, d) + 0.004);
            sum += w * sparks[i].z; all += w;
          }
          // A little past both pictures: what flares up flares, and what sinks is dark for a moment.
          float k = sum / all * 1.32 - 0.2;
          vec3 c = lit(high, low, k);
          if (over > 0.0) c = mix(c, lit(high2, low2, k), over);
          float r = fract(sin(dot(gl_FragCoord.xy + seed, vec2(12.9898, 78.233))) * 43758.5453);
          gl_FragColor = vec4(sqrt(c) + (r - 0.5) / 255.0, 1.0);
        }`,
    });
    this.quad.material = this.mat;
  }

  get playing() { return !!this.pair; }

  /** What stands on the screen, copied off it. */
  shot(): THREE.FramebufferTexture {
    const { renderer } = this, gl = renderer.getContext();
    renderer.getDrawingBufferSize(this.size);
    const t = new THREE.FramebufferTexture(this.size.x, this.size.y);
    t.colorSpace = THREE.NoColorSpace;
    renderer.setRenderTarget(null);
    renderer.state.activeTexture(gl.TEXTURE0); // (see StillView.keep)
    renderer.copyFramebufferToTexture(t);
    return t;
  }

  /** A pair to show: at once when there is none, else it comes in over the one there is. */
  show(high: THREE.FramebufferTexture, low: THREE.FramebufferTexture, now: number) {
    if (!this.pair) { this.pair = { high, low }; this.last = 0; return; }
    if (this.next) { this.free(this.pair); this.pair = this.next; }
    this.next = { high, low };
    this.since = now;
  }

  /** One picture onto the screen. False when it was too soon for another; `must`: something else was drawn there. */
  draw(now: number, sparks: readonly Spark[], must = false): boolean {
    if (!this.pair || (!must && now - this.last < EVERY_MS)) return false;
    this.last = now;
    const u = this.mat.uniforms, over = this.next ? Math.min(1, Math.max(0, (now - this.since) / OVER_MS)) : 0;
    if (over >= 1) { this.free(this.pair); this.pair = this.next!; this.next = null; }
    const n = this.next ?? this.pair;
    u.high!.value = this.pair.high; u.low!.value = this.pair.low; u.high2!.value = n.high; u.low2!.value = n.low; u.over!.value = over >= 1 ? 0 : over;
    u.count!.value = Math.min(MOST, sparks.length);
    sparks.slice(0, MOST).forEach((s, i) => (u.sparks!.value as THREE.Vector3[])[i]!.set(s.x, s.y, s.level));
    u.wide!.value = this.size.x / Math.max(1, this.size.y); u.seed!.value = now % 97;
    this.renderer.setRenderTarget(null);
    this.quad.render(this.renderer);
    return true;
  }

  private free(p: Pair) { p.high.dispose(); p.low.dispose(); }
  /** The view moves, or nothing plays any more. */
  stop() {
    if (this.pair) this.free(this.pair);
    if (this.next) this.free(this.next);
    this.pair = this.next = null;
  }
  dispose() { this.stop(); this.mat.dispose(); this.quad.dispose(); }
}
