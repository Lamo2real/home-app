/**
 * Where furniture stands the floor is darker (docs/LIVE-SUN.md "Shadows"): the soft shadow every thing has at its foot,
 * whatever the light. Seen from below, once per plan: the lower a thing hangs over the floor the more light it keeps off,
 * smeared as wide as such light does. The floor's shader looks it up while the view moves; the still view works it out for real.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { compileAndWait, type Compiler } from '../compile-wait';
import type { Box } from './plan-map';
import { SHADOW_LAYER } from '../build';
import { maps, shared } from './shared';

const SIDE = 512;
/** How soft, metres: close to the thing, and round it. */
const NEAR_M = 0.055, WIDE_M = 0.17;

const FULL = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export class FloorContact {
  private readonly to = new THREE.WebGLRenderTarget(SIDE, SIDE, { depthBuffer: false, generateMipmaps: false });
  // (Both are kept: thrown away right after their first picture, the graphics card would still be building them.)
  private readonly low = new THREE.ShaderMaterial({
    // (Of all that is over a spot each number is the largest there is.)
    side: THREE.DoubleSide, toneMapped: false, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    vertexShader: 'varying float vY; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vY = p.y; gl_Position = projectionMatrix * viewMatrix * p; }',
    // The first: what is right at the floor. The second: what is over it, up to a table's height. The third: how high up it goes, for the wall behind it.
    fragmentShader: 'varying float vY; void main() { float y = max(vY, 0.0); gl_FragColor = vec4(exp(-y / 0.07), exp(-y / 0.42), min(y / 2.4, 1.0), 1.0); }',
  });
  private readonly smear = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false, vertexShader: FULL,
    uniforms: { t: { value: null }, near: { value: new THREE.Vector2() }, wide: { value: new THREE.Vector2() }, last: { value: 0 } },
    fragmentShader: `uniform sampler2D t; uniform vec2 near; uniform vec2 wide; uniform float last; varying vec2 vUv;
      void main() {
        vec3 s = vec3(0.0); float n = 0.0;
        for (int i = -8; i <= 8; i++) {
          float x = float(i) / 4.0, k = exp(-0.5 * x * x);
          s += k * vec3(texture2D(t, vUv + near * x).r, texture2D(t, vUv + wide * x).gb); n += k;
        }
        s /= n;
        gl_FragColor = last > 0.5 ? vec4(min(0.8, 0.95 * s.x + 1.3 * s.y), 0.0, s.z, 1.0) : vec4(s, 1.0);
      }`,
  });

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    maps.ltFloorMap.value = shared(this.to.texture);
  }

  /** What is still to be drawn, while its shaders are built in the background. */
  private waits: [THREE.Mesh | null, Box] | null = null;
  private built = false;
  private gone = false;

  /**
   * Its two shaders, built in the background: the first picture of a visit does not wait for them (docs/LIVE-SUN.md "A first visit").
   * Until this is done `draw` only keeps in mind what to draw.
   */
  async prepare(): Promise<void> {
    if (this.built) return;
    const { renderer } = this, both = new THREE.Scene(), target = renderer.getRenderTarget(), one = new THREE.PlaneGeometry();
    both.add(new THREE.Mesh(one, this.low), new THREE.Mesh(one, this.smear));
    renderer.setRenderTarget(this.to);
    const ready = compileAndWait(renderer as unknown as Compiler, both, new THREE.OrthographicCamera(), () => !this.gone);
    renderer.setRenderTarget(target);
    await ready;
    if (this.gone || this.built) return;
    this.built = true;
    if (this.waits) this.draw(...this.waits);
  }

  /** Draws it for what stands in the home (`things`: one mesh, light/caster.ts); `box`: what the picture covers. */
  draw(things: THREE.Mesh | null, box: Box) {
    if (!this.built) { this.waits = [things, box]; return; }
    this.waits = null;
    const { renderer } = this;
    const from = new THREE.WebGLRenderTarget(SIDE, SIDE, { depthBuffer: false, generateMipmaps: false }), mid = new THREE.WebGLRenderTarget(SIDE, SIDE, { depthBuffer: false, generateMipmaps: false });
    const w = box[2] - box[0], d = box[3] - box[1];
    // From under the floor, looking up: x and z run as they do in the picture.
    const cam = new THREE.OrthographicCamera(-w / 2, w / 2, d / 2, -d / 2, 0, 2.35);
    cam.position.set((box[0] + box[2]) / 2, -0.05, (box[1] + box[3]) / 2);
    cam.up.set(0, 0, 1);
    cam.lookAt(cam.position.x, 1, cam.position.z);
    cam.layers.set(SHADOW_LAYER);
    const { low, smear } = this;
    const was = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), auto: renderer.shadowMap.needsUpdate };
    const quad = new FullScreenQuad(smear), scene = new THREE.Scene();
    renderer.shadowMap.needsUpdate = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(from);
    renderer.clear();
    if (things) {
      const m = new THREE.Mesh(things.geometry, low), range = { ...things.geometry.drawRange };
      m.layers.set(SHADOW_LAYER);
      m.frustumCulled = false;
      things.updateWorldMatrix(true, false);
      m.applyMatrix4(things.matrixWorld);
      things.geometry.setDrawRange(0, Infinity);
      scene.add(m);
      renderer.render(scene, cam);
      things.geometry.setDrawRange(range.start, range.count);
    }
    const u = smear.uniforms;
    for (const [turn, a, b] of [[0, from, mid], [1, mid, this.to]] as const) {
      u.t!.value = a.texture; u.last!.value = turn;
      (u.near!.value as THREE.Vector2).set(turn ? 0 : NEAR_M / w, turn ? NEAR_M / d : 0);
      (u.wide!.value as THREE.Vector2).set(turn ? 0 : WIDE_M / w, turn ? WIDE_M / d : 0);
      renderer.setRenderTarget(b);
      quad.render(renderer);
    }
    renderer.setRenderTarget(was.target);
    renderer.setClearColor(was.color, was.alpha);
    renderer.shadowMap.needsUpdate = was.auto;
    // (Not the quad: every such quad in the app draws the same triangle.)
    from.dispose(); mid.dispose();
  }

  dispose() { this.gone = true; this.to.dispose(); this.low.dispose(); this.smear.dispose(); }
}
