/**
 * One shadow for the whole home (docs/LIVE-SUN.md "Shadows"): everything in it that throws one, as two colourless meshes
 * drawn in the shadow pass only: the walls, and what stands in the rooms. Drawing the sun's shadow again is then two calls for
 * the home instead of some four hundred, so it can follow the cut of the fly-in, and the still view can draw it for every
 * picture. Made again when the plan changes. The lamps are left out: their shades would shut their own light in.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SHADOW_LAYER } from '../build';

const under = (o: THREE.Object3D | null, root: THREE.Object3D) => {
  for (let p = o; p; p = p.parent) if (p === root) return true;
  return false;
};
const standIn = (o: THREE.Object3D | null) => {
  for (let p = o; p; p = p.parent) if (p.userData.shadowOnly) return true;
  return false;
};

export class HomeCaster {
  /** What stands in the rooms, and the walls round them. */
  things: THREE.Mesh | null = null;
  walls: THREE.Mesh | null = null;
  /** The sun's light stands in for the light that comes round in a room (light/still.ts): the walls give that light, they do not keep it off. */
  wallsRest = false;
  private made = false;
  private off: THREE.Mesh[] = [];

  constructor(private readonly home: THREE.Object3D) {}

  /** Throws the meshes away: the parts throw their own shadows again. */
  clear() {
    for (const m of this.off) { m.castShadow = true; m.userData.casts = false; }
    this.off = [];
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
    const parts: { things: THREE.BufferGeometry[]; walls: THREE.BufferGeometry[] } = { things: [], walls: [] };
    this.home.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.castShadow || own.some((a) => under(m, a))) return;
      m.castShadow = false;
      m.userData.casts = true; // a photograph has a scene of its own and asks each part (photo/set.ts)
      this.off.push(m);
      if (skip.has(m)) return;
      const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', (src.getAttribute('position') as THREE.BufferAttribute).clone());
      if (src !== m.geometry) src.dispose();
      parts[standIn(m) ? 'walls' : 'things'].push(g.applyMatrix4(at.multiplyMatrices(inv, m.matrixWorld)));
    });
    this.things = this.merged('home-things', parts.things, () => true);
    this.walls = this.merged('home-shadow', parts.walls, (from) => !(this.wallsRest && (from as THREE.OrthographicCamera).isOrthographicCamera));
    return true;
  }

  private merged(name: string, parts: THREE.BufferGeometry[], casts: (from: THREE.Camera) => boolean): THREE.Mesh | null {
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
    mesh.onBeforeShadow = (_r, _o, _c, from) => all.setDrawRange(0, casts(from) ? Infinity : 0);
    this.home.add(mesh);
    return mesh;
  }
}
