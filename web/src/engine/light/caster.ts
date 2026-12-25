/**
 * One shadow for the whole home (docs/LIVE-SUN.md "Shadows"): everything in it that throws one, as two colourless meshes
 * drawn in the shadow pass only: the walls, and what stands in the rooms. Drawing the sun's shadow again is then two calls for
 * the home instead of some four hundred, so it can follow the cut of the fly-in, and the still view can draw it for every
 * picture. What hangs on the walls and stands out from them (curtains, radiators, open doors: `userData.leans`, how far
 * from the wall's middle that begins) is only in here,
 * and comes last: a window's own light (`userData.pane` on its shadow's camera) goes past it, as a curtain is no wall to it.
 * Its shapes are a little simpler than what is drawn (engine/lod.ts): corners closer together than a point of the shadow are one.
 * Made again when the plan changes. The lamps are left out: their shades would shut their own light in.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { M, SHADOW_LAYER } from '../build';
import { coarseLoose, coarseSolid } from '../lod';

const under = (o: THREE.Object3D | null, root: THREE.Object3D) => {
  for (let p = o; p; p = p.parent) if (p === root) return true;
  return false;
};
const standIn = (o: THREE.Object3D | null) => {
  for (let p = o; p; p = p.parent) if (p.userData.shadowOnly) return true;
  return false;
};

/** What `leaveOut` knows an open door by (`leaf`: its number in the drawn piece `m`): it goes for the camera on its own, the rest of its wall stays. */
export const leafKey = (m: THREE.Mesh, leaf: number) => `${m.uuid}:${leaf}`;

/**
 * A curtain's shadow ends this far under its rod, m. A lamp standing close by shines up past it, and every fold would draw a grey scratch on the wall over the
 * rod; so it falls behind the cloth, where nobody sees it. Further down than that its folds go flat, and lie behind the cloth itself, over `FLATTENS` m: else the
 * shade of one fold on the next would end in a straight line across the curtain.
 */
const UNDER_ROD = 0.16, FLATTENS = [0.2, 0.95] as const;
function lowerTop(g: THREE.BufferGeometry) {
  const p = (g.getAttribute('position') as THREE.BufferAttribute).array;
  let top = -Infinity, back = Infinity;
  for (let i = 1; i < p.length; i += 3) { top = Math.max(top, p[i]!); back = Math.min(back, Math.abs(p[i + 1]!)); }
  for (let i = 1; i < p.length; i += 3) {
    const z = p[i + 1]!, flat = 1 - THREE.MathUtils.smoothstep(top - p[i]!, ...FLATTENS);
    p[i + 1] = Math.sign(z) * (Math.abs(z) + (back - 0.012 - Math.abs(z)) * flat);
    p[i] = Math.min(p[i]!, top - UNDER_ROD);
  }
}

/** Keeps only the triangles that reach further from the middle of the wall (z = 0) than `from`, and of those the ones `which` picks. */
function standsOut(g: THREE.BufferGeometry, from: number, which: (corner: number) => boolean) {
  const p = (g.getAttribute('position') as THREE.BufferAttribute).array, keep: number[] = [];
  for (let i = 0; i < p.length; i += 9) if (which(i / 3) && Math.max(Math.abs(p[i + 2]!), Math.abs(p[i + 5]!), Math.abs(p[i + 8]!)) > from) for (let k = 0; k < 9; k++) keep.push(p[i + k]!);
  g.setAttribute('position', new THREE.Float32BufferAttribute(keep, 3));
}

export class HomeCaster {
  /** What stands in the rooms, and the walls round them. */
  things: THREE.Mesh | null = null;
  walls: THREE.Mesh | null = null;
  /** The sun's light stands in for the light that comes round in a room (light/still.ts): the walls give that light, they do not keep it off. */
  wallsRest = false;
  private made = false;
  private off: THREE.Mesh[] = [];
  /** Where in `things` each part's corners are, and what has gone from it. */
  private spans = new Map<THREE.Mesh | string, [number, number]>();
  private gone = new Map<THREE.Mesh | string, { y: number; at: Float32Array }>();

  /** `cell`: how far a corner may move, m (engine/lod.ts). `shines`: whether the light from far away (the sun, or a piece of the sky) gives any light now; at night there is no shadow of it to draw. */
  constructor(private readonly home: THREE.Object3D, private readonly shines: () => boolean = () => true, private readonly cell = 0) {}

  /** Throws the meshes away: the parts throw their own shadows again. */
  clear() {
    for (const m of this.off) { m.castShadow = true; m.userData.casts = false; }
    this.off = [];
    this.spans.clear();
    this.gone.clear();
    for (const m of [this.things, this.walls]) if (m) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.removeFromParent(); }
    this.things = this.walls = null;
    this.made = false;
  }

  /** Makes them, once until the next `clear`; true when it did. `apart`: what comes and goes by itself (the roof in Live) and keeps its own. */
  make(lamps: Iterable<THREE.Object3D>, apart: (THREE.Object3D | null)[]): boolean {
    if (this.made) return false;
    this.made = true;
    const skip = new Set<THREE.Object3D>();
    for (const l of lamps) l.traverse((o) => skip.add(o));
    const own = apart.filter((o): o is THREE.Object3D => !!o);
    this.home.updateMatrixWorld(true);
    const inv = this.home.matrixWorld.clone().invert(), at = new THREE.Matrix4();
    const parts: Record<'things' | 'leans' | 'walls', THREE.BufferGeometry[]> = { things: [], leans: [], walls: [] }, corners = { things: 0, leans: 0 }, hung: (THREE.Mesh | string)[] = [];
    this.home.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !(m.castShadow || m.userData.leans) || own.some((a) => under(m, a))) return;
      if (m.castShadow) {
        m.castShadow = false;
        m.userData.casts = true; // a photograph has a scene of its own and asks each part (photo/set.ts)
        this.off.push(m);
      }
      if (skip.has(m)) return;
      const shape = (m.userData.whole as THREE.BufferGeometry | undefined) ?? m.geometry; // cut only for the eye (home-cut.ts)
      const thing = !m.userData.leans && !standIn(m), few = thing && this.cell ? coarseSolid(shape, this.cell) : shape;
      const src = few.index ? few.toNonIndexed() : few;
      const { leaves, parts: starts } = shape.userData as { leaves?: number[]; parts?: number[] };
      // Open doors one by one (0: all the rest of what hangs on the wall).
      for (const leaf of m.userData.leans && leaves && starts ? [0, ...new Set(leaves.filter(Boolean))] : [0]) {
        const g = new THREE.BufferGeometry(), key = leaf ? leafKey(m, leaf) : m;
        g.setAttribute('position', (src.getAttribute('position') as THREE.BufferAttribute).clone());
        if (m.userData.leans) standsOut(g, m.userData.leans as number, (c) => !leaves || !starts || (leaves[starts.findLastIndex((s) => s <= c)] || 0) === leaf);
        if (m.material === M.curtain) lowerTop(g);
        if (m.userData.leans && this.cell) g.setAttribute('position', new THREE.BufferAttribute(coarseLoose((g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array, this.cell), 3));
        const kind = standIn(m) ? 'walls' : m.userData.leans ? 'leans' : 'things', n = g.getAttribute('position').count;
        if (kind !== 'walls') { this.spans.set(key, [corners[kind], n]); if (kind === 'leans') hung.push(key); corners[kind] += n; }
        if (n) parts[kind].push(g.applyMatrix4(at.multiplyMatrices(inv, m.matrixWorld)));
      }
      if (src !== shape) src.dispose();
    });
    for (const key of hung) this.spans.get(key)![0] += corners.things;
    this.things = this.merged('home-things', [...parts.things, ...parts.leans], (from) => (from.userData.pane ? corners.things : Infinity));
    this.walls = this.merged('home-shadow', parts.walls, (from) => !(this.wallsRest && (from as THREE.OrthographicCamera).isOrthographicCamera) ? Infinity : 0);
    return true;
  }

  /**
   * These have faded away for the camera (walk-open.ts): what is not seen darkens no floor. Their corners are folded into one
   * point, and back when they are there again. `low`: these end at a height, m, where the home is cut open (home-cut.ts).
   * True when that changed anything.
   */
  leaveOut(gone: Iterable<THREE.Mesh | string>, low: Iterable<readonly [THREE.Mesh, number]> = []): boolean {
    const { things } = this;
    if (!things) return false;
    const now = new Map<THREE.Mesh | string, number>();
    for (const [m, y] of low) if (this.spans.has(m)) now.set(m, y);
    for (const m of gone) if (this.spans.has(m)) now.set(m, -Infinity);
    if (now.size === this.gone.size && [...now].every(([m, y]) => this.gone.get(m)?.y === y)) return false;
    const a = things.geometry.getAttribute('position') as THREE.BufferAttribute, all = a.array as Float32Array;
    for (const m of new Set([...now.keys(), ...this.gone.keys()])) {
      const was = this.gone.get(m), y = now.get(m);
      if (was?.y === y) continue;
      const [from, n] = this.spans.get(m)!, start = from * 3, end = start + n * 3;
      if (was) { all.set(was.at, start); this.gone.delete(m); }
      if (y !== undefined) {
        this.gone.set(m, { y, at: all.slice(start, end) });
        // A triangle wholly over the cut goes; one across it ends there.
        for (let i = start; i < end; i += 9) {
          if (Math.min(all[i + 1]!, all[i + 4]!, all[i + 7]!) >= y) all.fill(0, i, Math.min(end, i + 9));
          else for (const k of [1, 4, 7]) all[i + k] = Math.min(all[i + k]!, y);
        }
      }
      a.addUpdateRange(start, n * 3);
    }
    a.needsUpdate = true;
    return true;
  }

  private merged(name: string, parts: THREE.BufferGeometry[], casts: (from: THREE.Camera) => number): THREE.Mesh | null {
    if (!parts.length) return null;
    const all = mergeGeometries(parts);
    for (const g of parts) g.dispose();
    const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    mat.shadowSide = THREE.DoubleSide;
    const mesh = new THREE.Mesh(all, mat);
    mesh.name = name;
    mesh.userData = { shadowOnly: true };
    mesh.castShadow = true;
    mesh.layers.set(SHADOW_LAYER);
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    // three asks the main camera's layers in the shadow pass, so it is in the main pass too: there it draws nothing.
    mesh.onBeforeRender = () => all.setDrawRange(0, 0);
    mesh.onBeforeShadow = (_r, _o, _c, from) => all.setDrawRange(0, (from as THREE.OrthographicCamera).isOrthographicCamera && !this.shines() ? 0 : casts(from));
    this.home.add(mesh);
    return mesh;
  }
}
