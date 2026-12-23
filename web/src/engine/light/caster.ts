/**
 * One shadow for the whole home (docs/LIVE-SUN.md "Shadows"): everything in it that throws one, as one colourless mesh
 * drawn in the shadow pass only. Drawing the sun's shadow again is then one call for the home instead of some four hundred, so it
 * can follow the cut of the fly-in, and the still view can draw it for every picture. Made again when the plan changes.
 * The lamps are left out: their shades would shut their own light in.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SHADOW_LAYER } from '../build';

const under = (o: THREE.Object3D | null, root: THREE.Object3D) => {
  for (let p = o; p; p = p.parent) if (p === root) return true;
  return false;
};

export class HomeCaster {
  private mesh: THREE.Mesh | null = null;
  private off: THREE.Mesh[] = [];

  constructor(private readonly home: THREE.Object3D) {}

  /** Throws the one mesh away: the parts throw their own shadows again. */
  clear() {
    for (const m of this.off) m.castShadow = true;
    this.off = [];
    if (this.mesh) { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.removeFromParent(); }
    this.mesh = null;
  }

  get made() { return !!this.mesh; }

  /** Makes it, once until the next `clear`. `apart`: what comes and goes by itself (the roof in Live) and keeps its own. */
  make(lamps: Iterable<THREE.Object3D>, apart: (THREE.Object3D | null)[]) {
    if (this.mesh) return;
    const skip = new Set<THREE.Object3D>();
    for (const l of lamps) l.traverse((o) => skip.add(o));
    const own = apart.filter((o): o is THREE.Object3D => !!o);
    this.home.updateMatrixWorld(true);
    const inv = this.home.matrixWorld.clone().invert(), at = new THREE.Matrix4();
    const parts: THREE.BufferGeometry[] = [];
    this.home.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.castShadow || own.some((a) => under(m, a))) return;
      m.castShadow = false;
      this.off.push(m);
      if (skip.has(m)) return;
      const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', (src.getAttribute('position') as THREE.BufferAttribute).clone());
      if (src !== m.geometry) src.dispose();
      parts.push(g.applyMatrix4(at.multiplyMatrices(inv, m.matrixWorld)));
    });
    if (!parts.length) return;
    const all = mergeGeometries(parts);
    for (const g of parts) g.dispose();
    const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    mat.shadowSide = THREE.DoubleSide;
    this.mesh = new THREE.Mesh(all, mat);
    this.mesh.name = 'home-shadow';
    this.mesh.userData = { shadowOnly: true };
    this.mesh.castShadow = true;
    this.mesh.layers.set(SHADOW_LAYER);
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    // three asks the main camera's layers in the shadow pass, so it is in the main pass too: there it draws nothing.
    this.mesh.onBeforeRender = () => all.setDrawRange(0, 0);
    this.mesh.onBeforeShadow = () => all.setDrawRange(0, Infinity);
    this.home.add(this.mesh);
  }
}
