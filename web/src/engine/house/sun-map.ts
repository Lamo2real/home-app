/**
 * The sun on the house's own yard walls while you look out of the home (docs/BUILDING.md "Out of the windows"): one picture
 * of how far each spot of the house lies from the sun, so eaves, sills, balconies, dormers and the wings throw their real shadows
 * on the wall across. The engine's own sun map is kept for the rooms, where its edges have to be sharp. Drawn once, and
 * again only when the sun has moved: nothing is drawn for it from one frame to the next.
 */
import * as THREE from 'three';
import { NO_SUN, type HouseUniforms } from './material';

/** A sun that has turned less than this, as the cosine, still throws the same shadows. */
const SAME = Math.cos((0.4 * Math.PI) / 180);
/** Room round the house in the map, metres. */
const RIM = 0.5;

/** Read by the shaders as `hsSunlit` (material.ts). */
export class SunMap {
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly camera = new THREE.OrthographicCamera();
  private readonly scene = new THREE.Scene();
  private readonly material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, fog: false, toneMapped: false });
  private readonly box = new THREE.Box3();

  constructor(private readonly u: HouseUniforms, meshes: readonly THREE.Mesh[], private readonly size: number) {
    this.scene.matrixWorldAutoUpdate = false;
    for (const m of meshes) {
      const copy = new THREE.Mesh(m.geometry, this.material);
      copy.frustumCulled = false;
      this.scene.add(copy);
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      this.box.union(m.geometry.boundingBox!);
    }
  }

  /** `to`: toward the sun, or null when it is down. */
  draw(renderer: THREE.WebGLRenderer, to: THREE.Vector3 | null) {
    const at = this.u.hsSunTo.value;
    if (!to || to.y < 0.05) { at.w = 0; return; }
    if (at.w > 0 && at.x * to.x + at.y * to.y + at.z * to.z > SAME) return;
    if (!this.target) {
      const depth = new THREE.DepthTexture(this.size, this.size, THREE.UnsignedIntType);
      depth.compareFunction = THREE.LessEqualCompare;
      depth.minFilter = depth.magFilter = THREE.LinearFilter;
      this.target = new THREE.WebGLRenderTarget(this.size, this.size, { format: THREE.RedFormat, depthTexture: depth, generateMipmaps: false });
      this.u.hsSunMap.value = depth;
    }
    const c = this.camera, mid = this.box.getCenter(new THREE.Vector3()), far = this.box.getSize(new THREE.Vector3()).length() / 2 + RIM;
    c.position.copy(mid).addScaledVector(to, far);
    c.lookAt(mid);
    c.updateMatrixWorld();
    const p = new THREE.Vector3(), seen = new THREE.Box3();
    for (let i = 0; i < 8; i++) seen.expandByPoint(p.set(i & 1 ? this.box.max.x : this.box.min.x, i & 2 ? this.box.max.y : this.box.min.y, i & 4 ? this.box.max.z : this.box.min.z).applyMatrix4(c.matrixWorldInverse));
    c.left = seen.min.x - RIM; c.right = seen.max.x + RIM; c.bottom = seen.min.y - RIM; c.top = seen.max.y + RIM;
    c.near = 0.01; c.far = 2 * far;
    c.updateProjectionMatrix();
    const was = renderer.getRenderTarget(), clear = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, c);
    renderer.setRenderTarget(was);
    renderer.autoClear = clear;
    this.u.hsSunAt.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    at.set(to.x, to.y, to.z, Math.max(c.right - c.left, c.top - c.bottom) / this.size);
  }

  dispose() {
    this.target?.depthTexture?.dispose();
    this.target?.dispose();
    this.material.dispose();
    this.u.hsSunMap.value = NO_SUN;
    this.u.hsSunTo.value.w = 0;
  }
}
