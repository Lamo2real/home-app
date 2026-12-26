/**
 * Your shadow in the sun while you walk (docs/WALK.md "Cheap"). The home's shadows are drawn once and kept, so a figure
 * that moves would leave its own behind; drawing the whole home's again for it takes 700 draw calls a frame, not 290. So the home's
 * sun map is kept without the figure: for each step it is copied back and only the figure is drawn over it. The picture is
 * the same to the last pixel.
 *
 * A renderer that can't do it this way (a test's stand-in, another kind of shadow) draws the whole map again.
 */
import * as THREE from 'three';
import { compileAndWait, type Compiler } from './compile-wait';

/** What three.js keeps of a map on the graphics chip. */
type Inside = Omit<THREE.WebGLRenderer, 'properties'> & { properties?: { get(o: object): { __webglFramebuffer?: WebGLFramebuffer } } };

/** Sees nothing: drawing with it draws the shadows alone. */
const blind = () => { const c = new THREE.PerspectiveCamera(1, 1, 0.01, 0.02); c.position.y = -1e4; c.lookAt(0, -2e4, 0); c.userData.blind = true; return c; };

/**
 * The scene's shadows alone, with a camera that sees nothing. What is never left out by where it stands (you, the street) would
 * still be drawn once more, into nothing: once the shadows are made, the camera is on no layer at all.
 */
export function drawShadows(r: THREE.WebGLRenderer, scene: THREE.Scene, eye: THREE.Camera) {
  const map = r.shadowMap as THREE.WebGLShadowMap & { render?: (...a: unknown[]) => void }, own = map.render, { mask } = eye.layers;
  if (own) map.render = (...a) => { own.apply(map, a); eye.layers.mask = 0; };
  try { r.render(scene, eye); } finally { if (own) map.render = own; eye.layers.mask = mask; }
}

export class FigureShadow {
  private readonly nowhere = blind();
  private readonly depths = new WeakMap<THREE.Material, THREE.MeshDepthMaterial>();
  private readonly made: THREE.MeshDepthMaterial[] = [];
  /** The sun's map without the figure, and whether it is still the home as it stands. */
  private kept: THREE.WebGLRenderTarget | null = null;
  private fresh = false;
  private readonly able: boolean;

  /** `figure`: the group it is in, a child of the scene. */
  constructor(private readonly r: THREE.WebGLRenderer, private readonly scene: THREE.Scene, private readonly sun: THREE.DirectionalLight, private readonly figure: THREE.Object3D) {
    const i = r as unknown as Inside, map = r.shadowMap;
    this.able = !!i.properties && typeof i.getContext === 'function' && typeof i.initRenderTarget === 'function' && map.type !== THREE.VSMShadowMap;
    if (!this.able) return;
    // Whoever asks for the home's shadows to be drawn again, the kept ones are old from then on.
    let due = map.needsUpdate;
    Object.defineProperty(map, 'needsUpdate', { configurable: true, get: () => due, set: (v: boolean) => { due = v; if (v) this.fresh = false; } });
  }

  /**
   * Before a picture is drawn: `moved`, the figure moved, came or went in the sun; `there`, it casts one now. Leaves the
   * sun's map right for it, or asks for all of it to be drawn with the picture.
   */
  update(moved: boolean, there: boolean, camera: THREE.Camera) {
    const { r } = this, map = r.shadowMap;
    if (!moved && !(there && map.needsUpdate)) return;
    if (!this.able || !this.sun.castShadow) { map.needsUpdate = true; return; }
    try {
      if (!this.fresh && !this.keep(camera)) { map.needsUpdate = true; return; }
      this.copy(this.kept!, this.sun.shadow.map!);
      if (there) this.draw();
    } catch (e) {
      console.warn('Lumen: could not draw your shadow by itself', e);
      map.needsUpdate = true;
    }
  }

  /** The home's shadows alone, drawn and kept. */
  private keep(camera: THREE.Camera): boolean {
    const { r, sun, nowhere } = this, was = this.figure.visible;
    nowhere.layers.mask = camera.layers.mask;
    this.figure.visible = false;
    r.shadowMap.needsUpdate = true;
    drawShadows(r, this.scene, nowhere);
    this.figure.visible = was;
    const map = sun.shadow.map;
    if (!map || r.shadowMap.needsUpdate) return false;
    if (this.kept && this.kept.width !== map.width) { this.kept.dispose(); this.kept = null; }
    if (!this.kept) {
      // With the same kind of depth (light/still.ts `slimShadow`): WebGL copies no depth onto another kind, and then nothing at all.
      const depth = map.depthTexture && new THREE.DepthTexture(map.width, map.height, map.depthTexture.type);
      this.kept = new THREE.WebGLRenderTarget(map.width, map.height, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, ...(depth ? { depthTexture: depth } : {}) });
      r.initRenderTarget(this.kept);
    }
    this.copy(map, this.kept);
    return this.fresh = true;
  }

  /** One map onto another of the same size, how far as well as what. */
  private copy(from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
    const { r } = this, gl = r.getContext() as WebGL2RenderingContext, known = (r as unknown as Inside).properties!;
    const of = (t: THREE.WebGLRenderTarget) => known.get(t).__webglFramebuffer ?? null;
    const { state } = r as unknown as { state: { bindFramebuffer(target: number, f: WebGLFramebuffer | null): void } };
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, of(from));
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, of(to));
    gl.blitFramebuffer(0, 0, from.width, from.height, 0, 0, to.width, to.height, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    // Both ends are let go by name: three.js remembers the one it reads from apart, and would read from the canvas next time.
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  /** The figure as the sun sees it, over what is there. */
  private draw() { this.shadowOnly(this.figure, this.sun.shadow.map, () => { this.r.render(this.figure, this.sun.shadow.camera); }); }

  /** Does `go` with `figure` in its shadow's looks, onto `map`; without what throws none, or with `only` one of its things. */
  private shadowOnly<T>(figure: THREE.Object3D, map: THREE.WebGLRenderTarget | null, go: () => T, only?: THREE.Object3D): T {
    const { r } = this, worn: [THREE.Mesh, THREE.Material, boolean][] = [];
    const clears = r.autoClear, target = r.getRenderTarget(), shown = figure.visible;
    figure.visible = true;
    figure.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      worn.push([m, m.material as THREE.Material, m.visible]);
      if (m.castShadow && (!only || only === m)) m.material = this.depthOf(m.material as THREE.MeshStandardMaterial); else m.visible = false;
    });
    try {
      r.autoClear = false;
      r.setRenderTarget(map);
      return go();
    } finally {
      r.setRenderTarget(target);
      r.autoClear = clears;
      for (const [m, material, visible] of worn) { m.material = material; m.visible = visible; }
      figure.visible = shown;
    }
  }

  /**
   * The figure's shadow has shaders of its own. Built when he first stood in the sun they held the page up for more than a second, so they are
   * built in the background before he comes in, and each is drawn with once onto a map of four points. `draws`: does a drawing again and
   * again until it says there is no more, the graphics card being done with the last one each time (light/warm.ts `all`).
   */
  async prepare(figure: THREE.Object3D, here: () => boolean, draws: (one: () => boolean) => Promise<unknown>) {
    const { r, sun } = this, map = sun.shadow.map;
    if (!this.able || !sun.castShadow || !here()) return;
    const things: THREE.Mesh[] = [];
    figure.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.castShadow) things.push(m); });
    const depth = map?.depthTexture && new THREE.DepthTexture(4, 4, map.depthTexture.type);
    const small = new THREE.WebGLRenderTarget(4, 4, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, ...(depth ? { depthTexture: depth } : {}) });
    try {
      // (Alone, in no light at all, as `draw` has it: what lights there are is written into every shader.)
      if (!(await this.shadowOnly(figure, small, () => compileAndWait(r as unknown as Compiler, { traverse: (f: (o: THREE.Object3D) => void) => things.forEach(f) } as unknown as THREE.Object3D, sun.shadow.camera, here, new THREE.Scene())))) return;
      await draws(() => {
        const next = things.pop();
        if (!next) return false;
        const culled = next.frustumCulled;
        next.frustumCulled = false;
        try { this.shadowOnly(figure, small, () => { r.render(figure, sun.shadow.camera); }, next); } finally { next.frustumCulled = culled; }
        return things.length > 0;
      });
    } finally { small.dispose(); depth?.dispose(); }
  }

  /** What three.js itself would draw it with: the far side of a closed shape, both sides of a sheet, and hair by its picture. */
  private depthOf(m: THREE.MeshStandardMaterial): THREE.MeshDepthMaterial {
    let d = this.depths.get(m);
    if (!d) {
      d = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking, side: m.side === THREE.DoubleSide ? THREE.DoubleSide : m.side === THREE.BackSide ? THREE.FrontSide : THREE.BackSide,
        ...(m.alphaTest && m.map ? { map: m.map, alphaTest: m.alphaTest } : {}),
      });
      this.depths.set(m, d);
      this.made.push(d);
    }
    return d;
  }

  /** Nobody walks: the copy goes, as large as the sun's map itself. The next walk makes it again. */
  rest() {
    if (!this.kept) return;
    this.kept.dispose();
    this.kept = null;
    this.fresh = false;
  }

  dispose() {
    this.rest();
    for (const d of this.made) d.dispose();
    if (this.able) Object.defineProperty(this.r.shadowMap, 'needsUpdate', { configurable: true, writable: true, value: this.r.shadowMap.needsUpdate });
  }
}
