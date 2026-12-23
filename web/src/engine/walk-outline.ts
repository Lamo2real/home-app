/**
 * The line round the lamp you can switch while you walk (docs/WALK.md "Lamps"): thin, just as wide near and far, round
 * what you see of the lamp and nothing else. A light line with a dark one outside it, so it shows on a white wall by day
 * and in a dark room. It comes in a moment and stands still: no pulse and no glow.
 *
 * Drawn after the picture, on top of it. The lamp's own pixels are marked (the stencil), then the lamp is drawn again a
 * line's width to every side: what is not marked is the line. Where you, or a chair, stand in front of the lamp the line
 * goes on, faint: a lamp you are right in front of would be hidden behind you, line and all.
 */
import * as THREE from 'three';

/** How wide the light line and the dark one outside it are, CSS pixels, and how long the line takes to come or go, s. */
const LINE = { light: 2, dark: 1, s: 0.12 } as const;
/** How strong the dark line is, and the light one behind something. */
const DIM = { dark: 0.45, behind: 0.28 } as const;
const LIGHT = '#fff4dc', DARK = '#14181d', OFF = '#b4bac2';
/** Drawn a line's width aside in so many directions. */
const ROUND = 16;

const VERTEX = `
uniform vec2 aside;
void main() {
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #ifdef ROUND
  float a = 6.2831853 * float(gl_InstanceID) / float(ROUND);
  p.xy += vec2(cos(a), sin(a)) * aside * p.w;
  #endif
  gl_Position = p;
}`;
const FRAGMENT = 'uniform vec4 colour; void main() { gl_FragColor = colour; }';

/** `line`: a line's width to every side, where nothing is marked; else the lamp itself, only marked. `behind`: also behind something. */
function material(line: boolean, behind = false) {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide, transparent: true, depthWrite: false, toneMapped: false, colorWrite: line,
    defines: line ? { ROUND } : {}, uniforms: { aside: { value: new THREE.Vector2() }, colour: { value: new THREE.Vector4() } },
    depthTest: !behind, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    stencilWrite: true, stencilRef: 1, stencilFunc: line ? THREE.NotEqualStencilFunc : THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  });
  return m;
}

/** What of a lamp has a line round it: its solid parts, not its glow on the floor or the wall. */
export function partsOf(lamp: THREE.Object3D): THREE.Mesh[] {
  const parts: THREE.Mesh[] = [];
  lamp.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && !m.userData.decor && (m.material as THREE.Material).blending !== THREE.AdditiveBlending) parts.push(m); });
  return parts;
}

export class WalkOutline {
  private readonly root = new THREE.Group();
  private readonly light = material(true);
  private readonly dark = material(true);
  private readonly faint = material(true, true);
  /** In the order they are drawn: what you see of the lamp and its two lines, then what is behind something. */
  private readonly passes = [material(false), this.light, this.dark, material(false, true), this.faint];
  private lamp: THREE.Object3D | null = null;
  private parts: THREE.Mesh[] = [];
  /** How much of the line is there, 0..1, and how much there should be. */
  private k = 0;
  private want = 0;
  private works = true;
  private last = 0;

  constructor(private readonly r: THREE.WebGLRenderer) {
    this.root.matrixWorldAutoUpdate = false;
  }

  /** The line goes round this lamp, or away. `works`: it can be switched; the line of one that Hue can't reach is dull. True when that is new. */
  show(lamp: THREE.Object3D | null, works = true): boolean {
    for (const m of [this.light, this.faint]) m.uniforms.colour!.value.set(...new THREE.Color().setStyle(works ? LIGHT : OFF, THREE.LinearSRGBColorSpace).toArray(), 1);
    const want = lamp ? 1 : 0, fresh = want !== this.want || (!!lamp && (lamp !== this.lamp || works !== this.works));
    this.want = want;
    this.works = works;
    if (lamp && lamp !== this.lamp) { this.k = 0; this.wear(lamp); }
    return fresh;
  }

  /** Drawn once round this lamp where nobody sees it, so its shaders are built before the first one you walk up to. */
  warm(lamp: THREE.Object3D, camera: THREE.Camera) {
    if (this.shows || this.isWarm) return;
    this.isWarm = true;
    this.show(lamp);
    this.draw(camera, 0, true);
    this.drop();
  }
  private isWarm = false;

  /** Gone at once. */
  drop() { this.want = this.k = 0; this.wear(null); }

  /** A line is there, or on its way. */
  get shows(): boolean { return this.k > 0 || this.want > 0; }
  /** Tests: how much of it is there, 0..1. */
  get shown(): number { return this.k; }

  private wear(lamp: THREE.Object3D | null) {
    for (const o of this.root.children as THREE.Mesh[]) (o as THREE.InstancedMesh).dispose?.();
    this.root.clear();
    this.lamp = lamp;
    this.parts = lamp ? partsOf(lamp) : [];
    for (const { geometry } of this.parts) this.passes.forEach((m, i) => {
      const o = m.colorWrite ? new THREE.InstancedMesh(geometry, m, ROUND) : new THREE.Mesh(geometry, m);
      o.renderOrder = i;
      o.frustumCulled = o.matrixAutoUpdate = o.matrixWorldAutoUpdate = false;
      this.root.add(o);
    });
  }

  /** Over the picture just drawn. `instant`: it is there or gone at once. True while it is still coming or going. */
  draw(camera: THREE.Camera, now: number, instant = false): boolean {
    if (!this.shows) { this.last = 0; return false; }
    const step = instant ? 1 : this.last ? Math.min(now - this.last, 100) / 1000 / LINE.s : 0, { r, want } = this;
    this.k = want ? Math.min(1, this.k + step) : Math.max(0, this.k - step);
    const more = this.k !== want;
    this.last = more ? now : 0;
    if (!this.k) { if (!want) this.wear(null); return more; }
    if (!r.clearStencil || !r.getSize) return more; // a test's stand-in
    const size = r.getSize(new THREE.Vector2()), { light, dark, faint, root, passes } = this;
    this.parts.forEach((p, i) => { for (let n = 0; n < passes.length; n++) root.children[i * passes.length + n]!.matrixWorld.copy(p.matrixWorld); });
    for (const [m, px] of [[light, LINE.light], [dark, LINE.light + LINE.dark], [faint, LINE.light]] as const) m.uniforms.aside!.value.set((2 * px) / size.x, (2 * px) / size.y);
    light.uniforms.colour!.value.w = this.k;
    faint.uniforms.colour!.value.w = DIM.behind * this.k;
    dark.uniforms.colour!.value.set(...new THREE.Color().setStyle(DARK, THREE.LinearSRGBColorSpace).toArray(), DIM.dark * this.k);
    const clears = r.autoClear;
    try {
      r.autoClear = false;
      r.clearStencil();
      r.render(root, camera);
    } finally { r.autoClear = clears; }
    return more;
  }

  dispose() {
    this.wear(null);
    for (const m of this.passes) m.dispose();
  }
}
