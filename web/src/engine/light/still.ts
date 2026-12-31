/**
 * The still view (docs/LIVE-SUN.md "A still view gets better"). When nothing moves the picture is drawn many times over, each time
 * with the camera part of a pixel aside and every light standing somewhere else on itself: the sun within its disc, the sky
 * as one direction after another with a real shadow, each lamp and each window as a small area. The average is what a camera
 * would see: soft shadows, darker corners, light only where it can reach, clean edges. It fades in over the plain picture (with
 * Reduce Motion it takes its place at once), and then it stops: no frames while nothing changes. Any change and the plain view
 * is back on the very next frame.
 *
 * It never holds the page up: a few milliseconds of work a frame, and nothing more is sent before the graphics card is
 * done with the last of it.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { FixtureView } from '../build';
import { SHADOW_LAYER } from '../build';
import { resolveFixture } from '../../lib/catalog';
import { compileAndWait, flatReady, type Compiler } from '../compile-wait';
import { smoothstep } from './ease';
import { isFinished } from './materials';
import { SUN_LEAST, type Mood } from './moods';
import { smallScreen } from './pace';
import { windowKey, windowLight, type RoomShape } from './rooms';
import { lt, put } from './shared';
import type { SkyView } from './sky';
import type { Warmer } from './warm';

/** What the picture is of: the building from outside, the open home from above, or a room you stand in. */
export type Place = 'outside' | 'open' | 'inside';
export type StillHost = {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; sun: THREE.DirectionalLight; sky: SkyView;
  mood(): Mood;
  /** Toward the sun. */
  toSun(): THREE.Vector3;
  place(): Place;
  /** What the sky's shadows are drawn for, and what the sun's are. */
  boxes(): { sky: THREE.Box3; sun: THREE.Box3 };
  fixtures(): Iterable<FixtureView>;
  /** The windows of the rooms you see while standing in one. */
  windows(): RoomShape['windows'];
  /** Whether that room has no lamp on, 0..1. */
  dark?(): number;
  /** Whether you stand in a room of white tiles. */
  tiled?(): boolean;
  /** The lid that keeps Live's sun out of the open home: the sky still comes in from above. */
  lid(): THREE.Object3D | null;
  /** What stands in the rooms with you: this alone keeps off the light that comes round from the walls. */
  things(): (THREE.Object3D | null)[];
  /** The walls' own shadow rests for the sun's light (light/caster.ts), and is back. */
  restWalls(on: boolean): void;
  /** No fading in: the finished picture takes the plain one's place at once. */
  reducedMotion(): boolean;
  warmer: Warmer;
  /** It is finished; `easily`: hardly any of its pictures took long. */
  finished?(easily: boolean): void;
  /** Just before picture `i` is drawn, with its lights set: what a mirror in it shows (engine/mirrors.ts). */
  before?(i: number): void;
};

/** Evenly spread points in the unit square (the R2 sequence), and on a line. */
const r2 = (i: number, k: 0 | 1) => (0.5 + (i + 1) * (k ? 0.5698402909980532 : 0.7548776662466927)) % 1;
/** Standing in a room, how much larger than its shade a lamp is taken: its shadows go soft with distance. */
const SOFTER = 2.5;
/** Standing in a room at night, how much wider the moon is taken, and never less than so many degrees: a patch with an edge to it looks like a leak of light. */
const MOON_SOFT = 2.8, MOON_LEAST = 1.1;
/** How wide the sun or the moon is taken, degrees: from the street as the mood has it. In a room by day too, so its patch on the floor has the window's own shape, bars and all. */
export const sunWide = (disc: number, inside: boolean, day: number) => (inside ? MOON_SOFT * Math.max(MOON_LEAST, disc) * (1 - day) + disc * day : disc);
/**
 * How far aside picture `i` is taken, in parts of a point, -0.5 to 0.5 across and down. The sun has every fourth picture and each window or
 * lamp one in so many: these steps go evenly over the point in any second to eighth picture too. (R2's do not: every fourth
 * one stands in nearly the same place, and all that the sun lights had stair-stepped edges.)
 */
export const jitter = (i: number): [number, number] => [((0.5 + (i + 1) * 0.0438) % 1) - 0.5, ((0.5 + (i + 1) * 0.1061) % 1) - 0.5];
const r1 = (i: number) => (0.5 + (i + 1) * 0.6180339887498949) % 1;

type Lamp = {
  spot: boolean; pos: THREE.Vector3; color: THREE.Color; intensity: number; distance: number;
  /** Half its size, metres, along x, y, z; or, for a window, along the wall and up. */
  size: [number, number, number]; along?: THREE.Vector3;
  /** What its shade lets out (build.ts). */
  shade?: number;
  aim?: THREE.Vector3; angle?: number; penumbra?: number;
  /** A window: how near one of its points may light a thing, m². */
  wide?: number;
};

/** The page's own work in one frame, ms at most. */
const FRAME_MS = 7;
/** The working pictures are given back this long after the still view is done (the finished one stays). */
const REST_MS = 400;
type Frame = { fullWidth: number; fullHeight: number; offsetX: number; offsetY: number; width: number; height: number };
/**
 * The camera's window for a picture of `w` x `h` points, moved by a part of a point: moved aside and made smaller as it
 * was (`f`: Home beside an open panel), or the whole picture. For setViewOffset.
 */
export function nudged(f: Frame | null, w: number, h: number, dx: number, dy: number): [number, number, number, number, number, number] {
  const kx = f ? w / f.width : 1, ky = f ? h / f.height : 1;
  return [f ? f.fullWidth * kx : w, f ? f.fullHeight * ky : h, (f?.offsetX ?? 0) * kx + dx, (f?.offsetY ?? 0) * ky + dy, w, h];
}

/** The graphics card may be busy with something else: this long is waited for one picture, ms, and for several sent together. Nothing more is sent meanwhile. */
const PATIENCE_MS = 5000, PATIENCE_MANY_MS = 15_000;
/** One picture at a time and it still takes this long, ms: the next one waits a moment, so the page itself gets its turn at the graphics card. */
const SLOW_MS = 250, BREAK_MS = 100;
/** This long for one picture, or for all that are left, this many times in a row: the device is too slow for so many. A machine that is only busy gets every one of them, later. */
const TOO_SLOW_MS = 600, TOO_LONG_MS = 90_000, SLOW_TIMES = 4;
/** Given up twice, it is not tried again for this long, ms: the plain view stays, and nothing is drawn. */
const RETRY_MS = 30_000;

/** All of them go when the view has moved for this long. */
const MOVING_MS = 700;
/** With fewer pictures than this what hangs on the walls (curtains, radiators) keeps only the sun off: a handful of its other shadows never run into one another, they are sooty patches on the wall. */
const FEW = 64;
/** Bigger than this and the working pictures would take too much memory: no still view, pixels. */
const MAX_PIXELS = 9_500_000;
/**
 * A phone's working pictures (docs/LIVE-SUN.md "Graphics memory"). The average has this many pixels at most. Each picture has this share of its width
 * and height: every one is taken a little aside, so together they fill the average's finer pixels.
 */
const PHONE_PIXELS = 1_500_000, PHONE_SHARE = 0.8;
/** How much the finished picture is sharpened: a phone's is put together from coarser ones, and needs more. */
const SHARPER = { phone: 0.7, big: 0.25 } as const;

const HALF = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;

/** A light's shadow map with half of three.js's depth: that only sorts what is drawn into it, the shadow itself is kept in full in the colour. */
export function slimShadow(light: THREE.PointLight | THREE.SpotLight | THREE.DirectionalLight) {
  const { shadow } = light, size = shadow.mapSize.clone().multiply(shadow.getFrameExtents());
  if (shadow.map) return;
  shadow.map = new THREE.WebGLRenderTarget(size.x, size.y, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: new THREE.DepthTexture(size.x, size.y, THREE.UnsignedShortType),
  });
  shadow.camera.updateProjectionMatrix();
}

const FULL = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const HASH = 'float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }';


export class StillView {
  /** Pictures drawn so far, and how many there will be. */
  n = 0;
  /** How often it has put a picture on the screen. */
  shown = 0;
  running = false;
  done = false;
  /** Another picture is on the screen meanwhile (light/flame.ts): nothing is shown until the last one. */
  silent = false;
  private ready = false;
  /** Its shaders have been drawn with, one after another (warm.ts). */
  private warmed = false;
  /** Set after each batch: the graphics card has finished it once this says so. */
  private fence: WebGLSync | null = null;
  private sent = 0;
  private turn = 0;
  private sample: THREE.WebGLRenderTarget | null = null;
  private sum: THREE.WebGLRenderTarget | null = null;
  /** The picture on the screen: the plain one the average fades in over, and once that is done the finished one, point for point. */
  private plain: THREE.FramebufferTexture | null = null;
  private readonly add: THREE.ShaderMaterial;
  private readonly show: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private readonly point = new THREE.PointLight('#fff', 0, 8, 2);
  private readonly spot = new THREE.SpotLight('#fff', 0, 8, 1, 1, 2);
  private restore: (() => void) | null = null;
  private lamps: { point: Lamp[]; spot: Lamp[] } = { point: [], spot: [] };
  private lid: THREE.Object3D | null = null;
  /** Standing in a room: what throws the sun's shadow but not the room's own. */
  private solid: THREE.Object3D[] = [];
  private inside = false;
  private perStep = 2;
  private slow = 0;
  /** Batches sent, and how many of them took long for what was in them. */
  private batches = 0;
  private late = 0;
  /** Before this nothing more is sent. */
  private next = 0;
  /** The graphics card did something else since the last batch (the small photographs of the shelf): its time says nothing about this view. */
  private shared = false;
  /** How often it was given up since it was last finished, and when. */
  private failed = 0;
  private failedAt = 0;
  private rest = 0;
  private readonly phone = smallScreen();
  private readonly size = new THREE.Vector2();
  /** How large the average is, and each picture that goes into it. */
  private whole: [number, number] = [0, 0];
  private each: [number, number] = [0, 0];
  /** The working pictures are about to go, because the view moves. */
  private leaving = false;
  /** Where the picture is framed off the middle, as a share of the canvas (Home's room view beside its card). */
  private frame: Frame | null = null;

  constructor(private readonly h: StillHost, public total: number, private readonly tooSlow: () => void) {
    this.add = new THREE.ShaderMaterial({
      uniforms: { t: { value: null }, n: { value: 0 }, aside: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false, transparent: true, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation, vertexShader: FULL,
      // One very bright picture never leaves a speck, and a bright lamp keeps its colour. The sum has 10 bits: after n pictures it rounds each new one to n / 1024
      // of itself, always the same way on a plain wall, and rings would appear. A little noise of that size evens it out.
      fragmentShader: `uniform sampler2D t; uniform float n; uniform vec2 aside; varying vec2 vUv; ${HASH}
        void main() {
          // Each picture was taken a little aside: it is put back in its place, so coarser ones add up to a fine one.
          vec4 c = texture2D(t, vUv + aside);
          c.rgb *= min(1.0, 24.0 / max(1e-3, max(c.r, max(c.g, c.b))));
          vec3 r = vec3(hash(gl_FragCoord.xy + n), hash(gl_FragCoord.yx + n * 1.7), hash(gl_FragCoord.xy * 1.3 + n * 2.3));
          gl_FragColor = vec4(c.rgb * (1.0 + (r - 0.5) * n / 1024.0), min(c.a, 1.0));
        }`,
    });
    this.show = new THREE.ShaderMaterial({
      uniforms: { asIs: { value: false }, a: { value: null }, b: { value: null }, n: { value: 1 }, k: { value: 0 }, near: { value: 70 }, cell: { value: new THREE.Vector2() }, sharp: { value: 0 }, soft: { value: new THREE.Vector2() }, ltWb: lt.ltWb }, depthTest: false, depthWrite: false, vertexShader: FULL,
      fragmentShader: `uniform bool asIs; uniform sampler2D a; uniform sampler2D b; uniform float n; uniform float k; uniform float near; uniform vec2 cell; uniform float sharp; uniform vec2 soft; varying vec2 vUv; ${HASH}
        float seen(vec2 to) { return dot(texture2D(b, vUv + to * cell).rgb, vec3(0.3, 0.5, 0.2)) / n + 1e-4; }
        void main() {
          if (asIs) { gl_FragColor = texture2D(a, vUv); return; }
          vec4 light = texture2D(b, vUv) / n;
          // Seen from outside, the sky's shadows keep a faint regular grain: points next to each other that are nearly alike share their light. An edge is not alike.
          if (soft.x > 0.0) {
            vec4 sum = vec4(light.rgb, 1.0); float own = dot(light.rgb, vec3(0.3, 0.5, 0.2)) + 1e-4;
            for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
              if (i == 0 && j == 0) continue;
              vec3 c = texture2D(b, vUv + vec2(float(i), float(j)) * soft).rgb / n; float d = (dot(c, vec3(0.3, 0.5, 0.2)) - own) / own;
              sum += vec4(c, 1.0) * exp(-d * d * near - 0.25 * float(i * i + j * j));
            }
            light.rgb = sum.rgb / sum.a;
          }
          // Averaging takes the edge off fine things (the joints of a floor, a fringe): a point that differs from those beside it differs a little more. Only as light or dark,
          // never in colour. Past the lightest and darkest of them it goes a little way in a fine pattern, and not at all beside a lamp or a window: no edge gets a rim.
          float own = dot(light.rgb, vec3(0.3, 0.5, 0.2)) + 1e-4;
          vec4 by = vec4(seen(vec2(1.0, 0.0)), seen(vec2(-1.0, 0.0)), seen(vec2(0.0, 1.0)), seen(vec2(0.0, -1.0)));
          float lo = min(own, min(min(by.x, by.y), min(by.z, by.w))), hi = max(own, max(max(by.x, by.y), max(by.z, by.w)));
          float past = 0.4 * (hi - lo) * (1.0 - smoothstep(1.6, 3.0, hi / lo));
          light.rgb *= clamp(own * pow(own / dot(by, vec4(0.25)), sharp * k), lo - past, hi + past) / own;
          gl_FragColor = vec4(light.rgb, 1.0);
          ltKeep = light.a;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          if (k < 1.0) gl_FragColor.rgb = mix(texture2D(a, vUv).rgb, gl_FragColor.rgb, k);
          // Less than one step of noise: a smooth sky or wall never shows bands.
          gl_FragColor.rgb += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        }`,
    });
    this.point.castShadow = this.spot.castShadow = true;
    this.point.shadow.mapSize.setScalar(this.phone ? 192 : 512);
    this.spot.shadow.mapSize.setScalar(this.phone ? 512 : 1024);
    this.point.shadow.bias = -0.004; this.point.shadow.normalBias = 0.02; this.point.shadow.radius = 2;
    this.spot.shadow.bias = -0.0008; this.spot.shadow.normalBias = 0.03; this.spot.shadow.radius = 5;
    for (const l of [this.point, this.spot]) { l.visible = false; l.name = 'still-lamp'; l.shadow.camera.layers.enable(SHADOW_LAYER); l.shadow.camera.near = 0.05; }
    h.scene.add(this.point, this.spot, this.spot.target);
  }

  private get gl(): WebGL2RenderingContext { return this.h.renderer.getContext() as WebGL2RenderingContext; }

  /**
   * The plain view has just been drawn and nothing moves: begin. `quiet`: only the sun crept on (Live), so the finished
   * picture stays on the screen and the new one fades in over it, with no plain picture between.
   */
  begin(quiet = false) {
    const finished = quiet && this.done;
    this.stop();
    this.measure();
    const { x: w, y: h } = this.size;
    if (!w || !h || w * h > MAX_PIXELS || this.resigned) return;
    if ((this.sum && !this.fits()) || (this.plain && !this.held())) this.free();
    const kept = finished && this.held();
    this.target();
    this.sum ??= new THREE.WebGLRenderTarget(...this.whole, { ...HALF, depthBuffer: false });
    if (!this.plain) { this.plain = new THREE.FramebufferTexture(w, h); this.plain.colorSpace = THREE.NoColorSpace; }
    if (kept) this.putBack(); else this.keep();
    this.n = 0; this.done = false; this.running = true; this.slow = this.next = this.batches = this.late = 0;
    this.warm();
  }

  /** The finished picture once more, as it stands (the tab came back): nothing is worked out again. False without one. */
  redraw(): boolean {
    if (!this.done) return false;
    this.measure();
    if (!this.held()) return false;
    this.putBack();
    return true;
  }

  /** So few pictures that each one's shadows would show (a slow device), standing in a room. */
  private get few() { return this.inside && this.total < FEW; }

  /** What stands on the screen, copied off it. */
  private keep() {
    const { renderer } = this.h;
    renderer.setRenderTarget(null);
    // three thinks another texture already sits in slot 0 and would leave slot 1 active: the copy would hit the wrong one.
    renderer.state.activeTexture(this.gl.TEXTURE0);
    renderer.copyFramebufferToTexture(this.plain!);
  }
  /** And the same points put back. */
  private putBack() {
    this.shown++;
    const s = this.show.uniforms;
    s.asIs!.value = true; s.a!.value = this.plain; s.b!.value = null;
    this.toScreen();
    s.asIs!.value = false;
  }
  private toScreen() {
    this.h.renderer.setRenderTarget(null);
    this.quad.material = this.show;
    this.quad.render(this.h.renderer);
  }

  /** The canvas's size now, and what the average and each picture get of it. */
  private measure() {
    this.h.renderer.getDrawingBufferSize(this.size);
    const { x, y } = this.size, k = this.phone ? Math.min(1, Math.sqrt(PHONE_PIXELS / Math.max(1, x * y))) : 1, share = this.phone ? PHONE_SHARE : 1;
    this.whole = [Math.round(x * k), Math.round(y * k)];
    this.each = [Math.round(x * k * share), Math.round(y * k * share)];
  }
  /** Whether the kept picture is as large as the canvas. */
  private held() { return this.plain?.image.width === this.size.x && this.plain.image.height === this.size.y; }
  private fits() { return this.sum?.width === this.whole[0] && this.sum.height === this.whole[1]; }

  /** Something changed: the picture that was being made, or was finished, no longer holds. */
  drop() {
    this.halt();
    this.done = false;
    this.n = 0;
    // While the view goes on moving nobody needs its working pictures.
    if (this.leaving || !(this.sum || this.sample || this.plain)) return;
    if (this.rest) clearTimeout(this.rest);
    this.leaving = true;
    this.rest = window.setTimeout(() => { this.rest = 0; this.leaving = false; this.free(); }, MOVING_MS);
  }

  /** The view is hidden (another tab): nobody needs its working pictures. A finished picture stays, for when it comes back. */
  away() {
    const { done } = this;
    this.stop();
    if (done) this.giveBack(); else { this.n = 0; this.free(); }
  }

  /** Back to the plain view's own lights. Safe to call at any time. */
  stop() {
    if (this.rest) { clearTimeout(this.rest); this.rest = 0; }
    this.leaving = false;
    this.halt();
  }

  private halt() {
    this.turn++;
    if (this.fence) { this.gl.deleteSync(this.fence); this.fence = null; }
    this.restore?.();
    this.restore = null;
    this.running = false;
  }

  /** The graphics card lost everything: nothing here is left to give back. */
  lost() {
    this.fence = null;
    this.drop();
    this.free();
  }

  /**
   * A picture is drawn into a picture of light, not onto the screen, with two more shadowed lamps: other shaders. They are
   * made in the background first, so the still view never freezes the page.
   */
  private warm() {
    const { renderer, scene, camera } = this.h, turn = ++this.turn;
    this.ready = this.warmed = false;
    this.setUp();
    renderer.setRenderTarget(this.sample);
    const built = compileAndWait(renderer as unknown as Compiler, scene, camera, () => turn === this.turn, undefined, undefined, true);
    renderer.setRenderTarget(null);
    this.restore?.(); this.restore = null;
    const mine = () => turn === this.turn, gl = renderer as unknown as Compiler;
    void Promise.all([built, flatReady(gl, [this.add], this.sum, mine), flatReady(gl, [this.show], null, mine)]).then(() => { if (mine()) this.ready = true; });
  }

  /**
   * Another kind of picture's shaders, made and drawn with once ahead of time (the open home's, while the building still
   * stands): `place` sets that picture up and puts it back. The finished picture stays on the screen meanwhile. False when
   * `current()` turned false before the end.
   */
  async ahead(place: (then: () => void) => void, current: () => boolean): Promise<boolean> {
    const { renderer, scene, camera, warmer } = this.h;
    const shoot = <T>(draw: () => T) => {
      let out: T;
      place(() => {
        this.target();
        this.setUp();
        renderer.shadowMap.needsUpdate = false;
        renderer.setRenderTarget(this.sample);
        try { out = draw(); } finally { renderer.setRenderTarget(null); this.restore?.(); this.restore = null; }
      });
      return out!;
    };
    const mine = () => current() && !this.running;
    if (!mine() || !(await shoot(() => compileAndWait(renderer as unknown as Compiler, scene, camera, mine, undefined, undefined, true))) || !mine()) return false;
    return warmer.all(() => shoot(() => warmer.step(scene, camera, 'still')), mine);
  }

  /** The picture that each one is drawn into. */
  private target() {
    this.sample ??= new THREE.WebGLRenderTarget(...this.each, { ...HALF, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, stencilBuffer: true });
    slimShadow(this.point); slimShadow(this.spot);
  }

  /** Something else is about to use the graphics card. */
  share() { this.shared = true; }

  /** A few pictures more, and the average so far. True while there is more to do. */
  step(): boolean {
    if (!this.running || !this.sample || !this.sum || !this.plain) return false;
    if (!this.ready) return true;
    const { renderer } = this.h, gl = this.gl;
    if (this.fence) {
      // The graphics card is still at the last batch: send nothing, so a touch is answered at once.
      if (gl.getSyncParameter(this.fence, gl.SYNC_STATUS) !== gl.SIGNALED) {
        return performance.now() - this.sent < (this.perStep > 1 ? PATIENCE_MANY_MS : PATIENCE_MS) || this.giveUp();
      }
      gl.deleteSync(this.fence); this.fence = null;
      const took = performance.now() - this.sent, alone = !this.shared;
      this.shared = false;
      if (!this.warmed) this.h.warmer.took(took);
      else { this.batches++; if (took > SLOW_MS * this.perStep) this.late++; }
      if (this.n >= this.total) {
        this.stop();
        this.done = true;
        this.failed = 0;
        this.h.finished?.(this.late * 8 <= this.batches);
        this.rest = window.setTimeout(() => { this.rest = 0; this.giveBack(); }, REST_MS);
        return false;
      }
      const one = this.warmed && this.perStep === 1 && took > SLOW_MS, long = took > TOO_SLOW_MS || (took + BREAK_MS) * (this.total - this.n) > TOO_LONG_MS;
      if (alone) this.slow = one && long ? this.slow + 1 : 0;
      if (one) this.next = performance.now() + BREAK_MS;
      if (this.slow >= SLOW_TIMES) return this.giveUp();
      // About one or two frames of work at a time.
      if (took < 20 && this.perStep < 24) this.perStep++;
      else if (alone && took > 36 && this.perStep > 1) this.perStep = Math.max(1, Math.floor((this.perStep * 28) / took));
    }
    if (performance.now() < this.next) return true;
    if (!this.warmed) {
      this.setUp();
      renderer.setRenderTarget(this.sample);
      renderer.shadowMap.needsUpdate = false;
      const more = this.h.warmer.step(this.h.scene, this.h.camera, 'still');
      renderer.setRenderTarget(null);
      this.restore?.(); this.restore = null;
      this.warmed = !more;
      if (more) { this.sendOff(); return true; }
    }
    if (this.n === 0) {
      renderer.setRenderTarget(this.sum);
      this.clear();
      this.setUp();
    }
    // Not more than the graphics card did last time, and never more than about half a frame of the page's own time.
    const t0 = performance.now();
    for (let i = 0; i < this.perStep && this.n < this.total; i++) { this.one(this.n++); if (performance.now() - t0 > FRAME_MS) break; }
    // Between frames the renderer draws onto the canvas, as whoever comes next expects. With Reduce motion no picture is shown below, and
    // left aimed at the sum everything after it (a tour, a lamp, the tablet turned) was drawn where nobody sees it.
    renderer.setRenderTarget(null);
    const last = this.n >= this.total;
    if (last || !(this.silent || this.h.reducedMotion())) this.draw(this.n, last ? 1 : smoothstep(this.total * 0.12, this.total * 0.9, this.n));
    if (last) this.keep();
    this.sendOff();
    return true;
  }

  /** The camera as the view is framed, without the part of a point each picture of a still view is moved by. */
  steady(c: THREE.PerspectiveCamera) {
    if (!this.running) return;
    const f = this.frame;
    if (f) c.setViewOffset(f.fullWidth, f.fullHeight, f.offsetX, f.offsetY, f.width, f.height); else c.clearViewOffset();
  }

  /** Two tries went wrong a moment ago: the plain view is what there is for now. */
  get resigned() { return this.failed > 1 && performance.now() - this.failedAt < RETRY_MS; }

  /** This would take minutes. The plain view is drawn again (`tooSlow` asks for it), and once more it is tried with fewer pictures. */
  private giveUp(): false {
    this.drop();
    this.free();
    this.failed++;
    this.failedAt = performance.now();
    this.tooSlow();
    return false;
  }

  /** What was drawn goes to the graphics card; the fence says when it is done with it. */
  private sendOff() {
    const { gl } = this;
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this.sent = performance.now();
  }

  /** The average of `n` pictures onto the screen, `k` of it over the plain one. */
  private draw(n: number, k: number) {
    const s = this.show.uniforms;
    this.shown++;
    s.a!.value = this.plain; s.b!.value = this.sum!.texture; s.n!.value = n; s.k!.value = k;
    const [w, h] = this.whole;
    s.near!.value = this.few ? 30 : 70; // a handful of pictures leave a coarser grain
    if (this.h.place() === 'inside' && !this.few) (s.soft!.value as THREE.Vector2).set(0, 0); else (s.soft!.value as THREE.Vector2).set(1 / w, 1 / h);
    (s.cell!.value as THREE.Vector2).set(1 / w, 1 / h); s.sharp!.value = this.phone ? SHARPER.phone : SHARPER.big;
    this.toScreen();
  }

  private clear() {
    const { renderer } = this.h, was = renderer.getClearAlpha();
    const color = renderer.getClearColor(new THREE.Color());
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.setClearColor(color, was);
  }

  // ---------- the lights of a picture ----------

  /** Takes the plain view's lights aside and lines up the still view's own; `restore` puts everything back. */
  private setUp() {
    const { scene, sun, camera, renderer, sky } = this.h, place = this.h.place();
    const undo: (() => void)[] = [];
    const set = <T extends object, K extends keyof T>(o: T, k: K, v: T[K]) => { const was = o[k]; o[k] = v; undo.push(() => { o[k] = was; }); };
    // A picture that is framed off the middle (Home's room view, beside its card) stays framed so.
    const frame = camera.view?.enabled ? { ...camera.view } : null;
    this.frame = frame;
    const s = sun.shadow, c = s.camera;
    const keep = { color: sun.color.clone(), intensity: sun.intensity, pos: sun.position.clone(), target: sun.target.position.clone(), radius: s.radius, bias: s.bias, normalBias: s.normalBias, box: [c.left, c.right, c.top, c.bottom, c.near, c.far] as const };
    const mode = lt.ltMode.value.slice(), shade = lt.ltShade.value.slice(), lampRoom = lt.ltLampRoom.value.slice();
    undo.push(() => {
      sun.color.copy(keep.color); sun.intensity = keep.intensity; sun.position.copy(keep.pos); sun.target.position.copy(keep.target);
      s.radius = keep.radius; s.bias = keep.bias; s.normalBias = keep.normalBias;
      c.userData.pane = false;
      sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
      [c.left, c.right, c.top, c.bottom, c.near, c.far] = keep.box; c.updateProjectionMatrix();
      if (frame) camera.setViewOffset(frame.fullWidth, frame.fullHeight, frame.offsetX, frame.offsetY, frame.width, frame.height); else camera.clearViewOffset();
      lt.ltMode.value.set(mode); lt.ltShade.value.set(shade); lt.ltLampRoom.value.set(lampRoom);
      renderer.shadowMap.needsUpdate = true;
    });
    // A finished picture among all this light (a photo out of the window) goes back through the curve that is put over it later.
    const e = renderer.toneMappingExposure, wb = lt.ltWb.value;
    put('ltBack', wb[0]! * e, wb[1]! * e, wb[2]! * e, 1);
    undo.push(() => put('ltBack', 0, 0, 0, 0));
    put('ltLampRoom', 0, 0, 0, 0, 0);
    // Lamps as small areas with shadows, one after another; the plain view's own rest meanwhile.
    this.lid = place === 'open' && this.h.lid()?.visible ? this.h.lid() : null;
    if (this.lid) set(this.lid, 'visible', true);
    this.lamps = { point: [], spot: [] };
    for (const f of this.h.fixtures()) {
      const l = f.light;
      if (l) set(l as THREE.Light, 'visible', false);
      if (!l || !(l.intensity > 0) || place === 'outside') continue;
      const pos = l.getWorldPosition(new THREE.Vector3());
      if ((l as THREE.SpotLight).isSpotLight) {
        const sp = l as THREE.SpotLight;
        this.lamps.spot.push({ spot: true, pos, aim: sp.target.getWorldPosition(new THREE.Vector3()).sub(pos).normalize(), angle: Math.min(sp.angle, 1.35), penumbra: sp.penumbra, color: l.color.clone(), intensity: l.intensity, size: [0.03, 0.03, 0.03], distance: sp.distance });
      } else {
        // A floor lamp shines as large as its shade: no hard edge of its light on a ceiling, or past a door frame.
        const shade = f.fixture.kind === 'floor_lamp' ? 0.17 : Math.min(0.2, Math.max(0.09, (resolveFixture(f.fixture).shade?.diameter ?? 0) / 2));
        // Standing in the room its light also comes off the ceiling and the wall round it: a leaf's shadow is sharp on the pot and gone across the room.
        const wide = place === 'inside' ? Math.min(0.36, shade * SOFTER) : shade;
        this.lamps.point.push({ spot: false, pos, color: l.color.clone(), intensity: l.intensity, size: [wide, f.fixture.kind === 'floor_lamp' ? 0.12 : 0.07, wide], distance: (l as THREE.PointLight).distance, shade: (l.userData.shade as number | undefined) ?? 0 });
      }
    }
    // Standing inside, each window is a lamp as large as its glass: its light is the sky and the houses across.
    const day = lt.ltHaze.value[3]!, key = windowKey(day, this.h.dark?.() ?? 0), { r, g, b } = sky.wallSky, glass = new THREE.Color(...windowLight([r, g, b], lt.ltWb.value, day));
    if (place === 'inside') for (const w of this.h.windows()) {
      this.lamps.spot.push({
        spot: true, pos: w.at.clone().addScaledVector(w.normal, w.deep), aim: w.normal.clone(), angle: 1.38, penumbra: 1, color: glass.clone(), wide: 0.12,
        intensity: (w.w * w.h * key) / Math.PI, size: [w.w / 2, w.h / 2, 0], along: new THREE.Vector3(-w.normal.z, 0, w.normal.x), distance: 0,
      });
    }
    this.point.intensity = this.spot.intensity = 0;
    set(this.point as THREE.Light, 'visible', true);
    set(this.spot as THREE.Light, 'visible', true);
    // Shadows that are painted for the moving view rest: here they are real. A finished picture takes its share out of the
    // alpha, so the curve knows it by that (ltKeep).
    scene.traverse((o) => {
      if (o.userData.painted && o.visible) set(o, 'visible', false);
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!m || !isFinished(m)) return;
      set(m, 'blending', THREE.CustomBlending); set(m, 'blendSrcAlpha', THREE.ZeroFactor); set(m, 'blendDstAlpha', THREE.OneMinusSrcAlphaFactor);
    });
    this.inside = place === 'inside';
    this.solid = [];
    if (this.inside) {
      const mine = new Set<THREE.Object3D>();
      for (const t of this.h.things()) t?.traverse((o) => mine.add(o));
      scene.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh && o.castShadow && !mine.has(o)) this.solid.push(o); });
      const { solid } = this;
      undo.push(() => { for (const o of solid) o.castShadow = true; this.h.restWalls(false); });
    }
    this.restore = () => { for (const f of undo.reverse()) f(); };
  }

  private placeLamp(l: THREE.PointLight | THREE.SpotLight, e: Lamp, i: number, count: number) {
    const a = r2(i, 0) * 2 - 1, b = r2(i, 1) * 2 - 1, c = r1(i) * 2 - 1;
    if (e.along) l.position.copy(e.pos).addScaledVector(e.along, a * e.size[0]).setY(e.pos.y + b * e.size[1]);
    else l.position.set(e.pos.x + a * e.size[0], e.pos.y + b * e.size[1], e.pos.z + c * e.size[2]);
    l.color.copy(e.color); l.intensity = e.intensity * count; l.distance = e.distance;
    if (e.spot) {
      const s = l as THREE.SpotLight;
      s.angle = e.angle!; s.penumbra = e.penumbra!;
      s.target.position.copy(s.position).add(e.aim!); s.target.updateMatrixWorld();
      s.shadow.camera.far = e.distance || 14;
      s.shadow.camera.userData.pane = !!e.wide || this.few;
      lt.ltLampRoom.value[1] = e.wide ?? 0;
    } else { lt.ltLampRoom.value[2] = e.shade ?? 0; l.shadow.camera.userData.pane = this.few; }
    l.updateMatrixWorld();
  }

  /** One picture: the camera, the sun or one piece of the sky, one lamp of each kind; then into the sum. */
  private one(i: number) {
    const { renderer, scene, camera, sun, sky } = this.h, mood = this.h.mood(), dir = this.h.toSun(), boxes = this.h.boxes();
    const [w, h] = this.each, [ax, ay] = jitter(i);
    camera.setViewOffset(...nudged(this.frame, w, h, ax, ay));
    // One in four is the sun (when it shines), the rest the sky; each stands in for all of its kind.
    const sunny = mood.sunE > SUN_LEAST, part = sunny ? 4 : 1, isSun = sunny && i % part === 0;
    const j = Math.floor(i / part), nSun = Math.ceil(this.total / part), nSky = this.total - (sunny ? nSun : 0);
    const box = isSun ? boxes.sun : boxes.sky;
    const c = box.getCenter(new THREE.Vector3()), radius = box.getSize(new THREE.Vector3()).length() / 2 + 0.3, d = new THREE.Vector3();
    let share = 1;
    if (isSun) {
      const r = ((sunWide(mood.disc, this.inside, lt.ltHaze.value[3]!) * Math.PI) / 180) * Math.sqrt(r2(j, 0)), t = r2(j, 1) * Math.PI * 2;
      const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize(), up = new THREE.Vector3().crossVectors(side, dir).normalize();
      d.copy(dir).addScaledVector(side, r * Math.cos(t)).addScaledVector(up, r * Math.sin(t)).normalize();
      sun.color.setRGB(...mood.sun);
      sun.intensity = mood.sunE * (this.total / nSun);
    } else {
      // One in five looks at the ground: its light on the walls.
      const s = sunny ? i - j - 1 : i, down = s % 5 === 4, q = Math.floor(s / 5) * 4 + (s % 5);
      const nDown = Math.floor(nSky / 5), nUp = nSky - nDown;
      const y = down ? -Math.min(0.98, r2(s, 0)) : Math.max(0.015, r2(q, 0)), t = r2(down ? s : q, 1) * Math.PI * 2, f = Math.sqrt(1 - y * y);
      d.set(Math.cos(t) * f, y, Math.sin(t) * f);
      if (down) sun.color.copy(sky.groundLight); else sky.toward(d, sun.color);
      share = down ? nDown : nUp;
      sun.intensity = (2 * Math.PI * this.total) / share;
    }
    if (this.lid) this.lid.visible = isSun;
    // In a room the light that comes round comes from its walls, ceiling and floor: only what stands in it keeps that off.
    if (this.inside) { for (const o of this.solid) o.castShadow = isSun; this.h.restWalls(!isSun); }
    put('ltMode', 1, isSun ? 0 : 1, this.inside ? 1 : 0, isSun ? 0 : sun.intensity);
    const texel = (2 * radius) / sun.shadow.mapSize.x;
    sun.target.position.copy(c); sun.position.copy(c).addScaledVector(d, radius + 1);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    const sc = sun.shadow.camera;
    sc.userData.pane = this.few && !isSun;
    sc.left = sc.bottom = -radius; sc.right = sc.top = radius; sc.near = 0.1;
    sc.far = 2 * radius + 1 + Math.min(300, (2 * radius) / Math.max(0.05, Math.abs(d.y)));
    sc.updateProjectionMatrix();
    // A piece of the sky is as wide as its share of it: that is how fast its shadows go soft. In the map's own measures.
    const wide = isSun ? 0 : Math.sqrt(2 / share), range = sc.far - sc.near;
    put('ltShade', i + 1, 0, (wide * range) / (2 * radius), 1.4 / range);
    sun.shadow.radius = 1.6; sun.shadow.normalBias = Math.max(0.01, texel * (isSun ? 1.7 : 2)); sun.shadow.bias = isSun ? -0.0002 : -0.012 / range;
    const { point, spot } = this.lamps;
    if (point.length) this.placeLamp(this.point, point[i % point.length]!, Math.floor(i / point.length), point.length);
    if (spot.length) this.placeLamp(this.spot, spot[i % spot.length]!, Math.floor(i / spot.length), spot.length);
    lt.ltLampRoom.value[3] = this.inside && this.h.tiled?.() ? 1 : 0;
    renderer.shadowMap.needsUpdate = true;
    this.h.before?.(i);
    renderer.setRenderTarget(this.sample);
    this.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(this.sum);
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    this.add.uniforms.t!.value = this.sample!.texture; this.add.uniforms.n!.value = i;
    (this.add.uniforms.aside!.value as THREE.Vector2).set(-ax / w, ay / h);
    this.quad.material = this.add;
    this.quad.render(renderer);
    renderer.autoClear = auto;
  }

  /** The working pictures go; the finished one stays for `redraw` and a quiet new start, as it stands on the screen: half the memory of the sum. */
  private giveBack() {
    this.sample?.dispose(); this.sum?.dispose();
    this.sample = this.sum = null;
    for (const { shadow } of [this.point, this.spot]) { shadow.map?.dispose(); shadow.map = null; }
  }

  private free() { this.giveBack(); this.plain?.dispose(); this.plain = null; }

  dispose() {
    this.stop();
    this.free();
    this.add.dispose(); this.show.dispose();
    this.point.dispose(); this.spot.dispose();
    this.point.removeFromParent(); this.spot.removeFromParent(); this.spot.target.removeFromParent();
  }
}
