/**
 * Only the side of a large shape that the camera looks at is drawn (docs/LIVE-SUN.md "Shapes from far away"). The street and the building stand all
 * round the home in one shape each, so out of a window all of it was drawn for the little that shows. Its triangles are put in order by
 * the way they lie from the home, like slices of a cake: what a camera sees of it is then one run of them. The slices are tested whole,
 * so nothing that shows is ever left out, and it is still one draw. Shadows have all of it.
 */
import * as THREE from 'three';

const SLICES = 48;
/** Not worth it for less than this many triangles. */
const LEAST = 1500;

const seen = new THREE.Frustum(), view = new THREE.Matrix4(), crop = new THREE.Matrix4();

/**
 * Walking, the outside shows only through the windows: the part of `camera`'s picture that all of them lie in (-1 to 1: left, right,
 * foot, top), found by engine/walk-hide.ts. Null: anywhere in it. Any other camera (a mirror's) sees what it sees.
 */
export const outlook: { camera: THREE.Camera | null; box: readonly [number, number, number, number] | null } = { camera: null, box: null };
/** What `camera` sees of the outside, as a projection; `to` is given back. */
export function outward(camera: THREE.Camera, to: THREE.Matrix4): THREE.Matrix4 {
  to.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  if (outlook.camera !== camera || !outlook.box) return to;
  const [l, r, b, t] = outlook.box, x = 2 / Math.max(1e-3, r - l), y = 2 / Math.max(1e-3, t - b);
  return to.premultiply(crop.set(x, 0, 0, (-x * (l + r)) / 2, 0, y, 0, (-y * (b + t)) / 2, 0, 0, 1, 0, 0, 0, 0, 1));
}

/** The shortest run of slices, round the cake, that has every one that shows in it: the first, and how many. */
export function run(shows: readonly boolean[]): [number, number] {
  const n = shows.length;
  let gap = 0, end = 0;
  for (let i = 0, len = 0; i < 2 * n; i++) {
    len = shows[i % n] ? 0 : Math.min(n, len + 1);
    if (len > gap) { gap = len; end = i % n; }
  }
  return gap ? [(end + 1) % n, n - gap] : [0, n];
}

/** `x`, `z`: where the home stands, in the scene. */
export function bySector(mesh: THREE.Mesh, x: number, z: number) {
  const g = mesh.geometry, pos = g.getAttribute('position') as THREE.BufferAttribute | undefined, index = g.index, n = index?.count ?? 0;
  if (!index || !pos || n < LEAST * 3 || g.groups.length || g.userData.sectors || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
  g.userData.sectors = true;
  mesh.updateWorldMatrix(true, false);
  const at = mesh.worldToLocal(new THREE.Vector3(x, 0, z)), old = index.array, slice = new Uint8Array(n / 3), size = new Uint32Array(SLICES + 1), boxes = Array.from({ length: SLICES }, () => new THREE.Box3()), p = new THREE.Vector3();
  for (let t = 0; t < n; t += 3) {
    let a = 0, b = 0;
    for (let k = 0; k < 3; k++) { a += pos.getX(old[t + k]!); b += pos.getZ(old[t + k]!); }
    const s = Math.min(SLICES - 1, Math.floor((Math.atan2(b / 3 - at.z, a / 3 - at.x) / (2 * Math.PI) + 0.5) * SLICES));
    slice[t / 3] = s; size[s + 1]!++;
    for (let k = 0; k < 3; k++) boxes[s]!.expandByPoint(p.fromBufferAttribute(pos, old[t + k]!));
  }
  for (let s = 0; s < SLICES; s++) size[s + 1]! += size[s]!;
  // Twice round, so a run over the end is one run too.
  const next = size.slice(), out = new (old.constructor as Uint32ArrayConstructor)(2 * n);
  for (let t = 0; t < n; t += 3) { const to = 3 * next[slice[t / 3]!]!++; out[to] = old[t]!; out[to + 1] = old[t + 1]!; out[to + 2] = old[t + 2]!; }
  out.copyWithin(n, 0, n);
  g.setIndex(new THREE.BufferAttribute(out, 1));
  g.setDrawRange(0, n);
  if (!g.boundingSphere) g.computeBoundingSphere();
  const before = mesh.onBeforeRender, after = mesh.onAfterRender;
  mesh.onBeforeRender = function (...a) {
    before.apply(this, a);
    const [, , camera] = a;
    seen.setFromProjectionMatrix(outward(camera, view).multiply(mesh.matrixWorld));
    const [from, many] = run(boxes.map((b) => !b.isEmpty() && seen.intersectsBox(b))), to = from + many;
    const start = size[from]!, stop = to <= SLICES ? size[to]! : n / 3 + size[to - SLICES]!;
    g.setDrawRange(start * 3, (stop - start) * 3);
  };
  // Whoever else draws the shape (a shadow, the veil of the fly-in) has all of it.
  mesh.onAfterRender = function (...a) { g.setDrawRange(0, n); after.apply(this, a); };
}
