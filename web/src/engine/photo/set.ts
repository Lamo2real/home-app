/**
 * The home, set up to be photographed (docs/LOOK.md "Photographs"): a copy of what the 3D view shows, joined into one
 * mesh per material so a picture takes a few dozen drawings and not hundreds, with its walls at full height, its ceilings
 * in and its way out shut. It has a scene and lights of its own: the view on screen is never touched.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { HomeLayout } from '../../../../shared/contract';
import { buildCeiling, buildShutDoors, disposeObject, M, SHADOW_LAYER, type FixtureView } from '../build';

export type HomeModel = { layout: HomeLayout; root: THREE.Object3D; fixtures: ReadonlyMap<string, FixtureView> };
export type SetLamp = {
  lightId: string; kind: string; roomId: string;
  bulbs: THREE.MeshStandardMaterial[]; shades: THREE.MeshStandardMaterial[];
  /** What it casts shadows with: left out of its own light. */
  casts: THREE.Mesh | null;
  at: THREE.Vector3; aim: { to: THREE.Vector3; angle: number } | null;
};
export type PhotoSet = { scene: THREE.Scene; lamps: SetLamp[]; box: THREE.Box3; dispose(): void };

const L0 = new THREE.Layers();
type Std = THREE.MeshStandardMaterial;
type Piece = { g: THREE.BufferGeometry; mat: THREE.Material; receive: boolean; cast: boolean };

/** The material as a photograph needs it: lit only by the photograph's own lights. */
function plain(m: THREE.Material): Std | null {
  if ((m as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
    const b = m as THREE.MeshBasicMaterial;
    if (b.transparent || b.blending !== THREE.NormalBlending || !b.colorWrite) return null; // glows and shadow stand-ins
    return new THREE.MeshStandardMaterial({ color: b.color, map: b.map, roughness: 0.9, side: b.side, shadowSide: THREE.DoubleSide });
  }
  if (!(m as Std).isMeshStandardMaterial) return null;
  const c = m.clone() as Std;
  c.emissive.setRGB(0, 0, 0);
  c.emissiveIntensity = 1;
  c.stencilWrite = false;
  c.clippingPlanes = null;
  c.colorWrite = c.depthWrite = true;
  if ((c as THREE.MeshPhysicalMaterial).transmission) (c as THREE.MeshPhysicalMaterial).transmission = 0;
  c.shadowSide = THREE.DoubleSide;
  // The sky comes from a few hundred single directions here: on a smooth floor they would all mirror, and bleach it.
  c.roughness = Math.max(c.roughness, 0.7);
  if (c.roughnessMap) { c.roughnessMap = null; }
  return c;
}

/** The home may be cut open just now: a photograph takes each thing whole (engine/home-cut.ts). */
const wholeOf = (m: THREE.Mesh) => (m.userData.whole ?? m.geometry) as THREE.BufferGeometry;

/** One mesh's shape in the home's own metres, as loose triangles; `part`: one group of a mesh with several materials. */
function shape(m: THREE.Mesh, at: THREE.Matrix4, part: { start: number; count: number } | null): THREE.BufferGeometry {
  const src = wholeOf(m);
  const g = src.index ? src.toNonIndexed() : src.clone();
  g.morphAttributes = {};
  for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal' && n !== 'uv' && n !== 'color') g.deleteAttribute(n);
  if (part) for (const [n, a] of Object.entries(g.attributes)) {
    const k = a.itemSize, end = Math.min(a.count, part.start + part.count);
    g.setAttribute(n, new THREE.BufferAttribute((a.array as Float32Array).slice(part.start * k, end * k), k, a.normalized));
  }
  g.clearGroups();
  if (!g.attributes.normal) g.computeVertexNormals();
  const n = g.attributes.position!.count;
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  g.applyMatrix4(at);
  // Mirrored: turn the triangles round, or they show their backs.
  if (at.determinant() < 0) for (const a of Object.values(g.attributes)) {
    const k = a.itemSize, v = a.array as Float32Array;
    for (let i = 0; i + 2 < a.count; i += 3) for (let c = 0; c < k; c++) { const x = v[(i + 1) * k + c]!; v[(i + 1) * k + c] = v[(i + 2) * k + c]!; v[(i + 2) * k + c] = x; }
  }
  return g;
}

/** Built a little at a time: every `yield` is a good moment to stop. */
export function* buildSet(home: HomeModel, top: number): Generator<void, PhotoSet> {
  const scene = new THREE.Scene();
  const made = new Map<THREE.Material, Std | null>();
  const mine = (m: THREE.Material) => { let c = made.get(m); if (c === undefined) { c = plain(m); made.set(m, c); } return c; };
  const trash: { dispose(): void }[] = [], instanced: THREE.InstancedMesh[] = [];
  const hidden = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, shadowSide: THREE.DoubleSide });
  trash.push(hidden);
  // Each lamp is photographed apart, and its glow on the floor not at all: the light itself makes it.
  const apart = new Set<THREE.Object3D>();
  for (const f of home.fixtures.values()) { apart.add(f.group).add(f.pool); f.glows.forEach((g) => apart.add(g)); }

  /** Walks the model with sums of its own: the view may have lowered a wall to show what is behind it. */
  function* walk(o: THREE.Object3D, parent: THREE.Matrix4, into: Piece[], start = false): Generator<void, void> {
    // What hangs on a wall that is lowered just now is only put aside (engine/index.ts lowerWalls); so is a lamp on the ceiling (hangLamps).
    if ((!o.visible && o.name !== 'dressing' && !o.userData.aloft) || (!start && apart.has(o))) return;
    const s = o.scale, full = (o.userData as { wall?: boolean }).wall ? new THREE.Vector3(s.x, 1, s.z) : s;
    const at = (o.matrixAutoUpdate ? new THREE.Matrix4().compose(o.position, o.quaternion, full) : o.matrix.clone()).premultiply(parent);
    const near = (o as THREE.LOD).isLOD ? (o as THREE.LOD).levels[0]?.object : null;
    if (near) { const was = near.visible; near.visible = true; const it = walk(near, at, into); for (;;) { near.visible = true; const r = it.next(); near.visible = was; if (r.done) return; yield; } }
    const m = o as THREE.Mesh;
    if (m.isMesh && !m.userData.cutTop && m.layers.test(L0) && !(m as THREE.SkinnedMesh).isSkinnedMesh) {
      const list = Array.isArray(m.material) ? m.material : [m.material];
      list.forEach((orig, i) => {
        const mat = orig.visible && orig !== M.glass ? mine(orig) : null;
        if (!mat) return;
        if ((m as THREE.InstancedMesh).isInstancedMesh) {
          const src = m as THREE.InstancedMesh, c = new THREE.InstancedMesh(src.geometry, mat, src.count), one = new THREE.Matrix4();
          for (let k = 0; k < src.count; k++) { src.getMatrixAt(k, one); c.setMatrixAt(k, one.premultiply(at)); }
          if (src.instanceColor) c.instanceColor = src.instanceColor.clone() as THREE.InstancedBufferAttribute;
          c.castShadow = src.castShadow || src.userData.casts === true; c.receiveShadow = src.receiveShadow; c.frustumCulled = false;
          instanced.push(c);
          return;
        }
        const groups = Array.isArray(m.material) ? wholeOf(m).groups.filter((g) => g.materialIndex === i) : [null];
        for (const g of groups) into.push({ g: shape(m, at, g && { start: g.start, count: g.count }), mat, receive: m.receiveShadow, cast: m.castShadow || m.userData.casts === true });
      });
      yield;
    }
    for (const c of o.children) yield* walk(c, at, into);
  }

  /** One mesh for each material to look at, and one mesh nobody sees for all their shadows. */
  const join = (list: Piece[]): THREE.Mesh | null => {
    const by = new Map<string, Piece[]>();
    for (const p of list) { const k = p.mat.uuid + p.receive + !!p.g.attributes.color, l = by.get(k); if (l) l.push(p); else by.set(k, [p]); }
    for (const l of by.values()) {
      const g = mergeGeometries(l.map((p) => p.g), false);
      if (!g) continue;
      const m = new THREE.Mesh(g, l[0]!.mat);
      m.receiveShadow = l[0]!.receive; m.frustumCulled = false;
      trash.push(g); scene.add(m);
    }
    const casts = list.filter((p) => p.cast).map((p) => { const c = new THREE.BufferGeometry(); c.setAttribute('position', p.g.attributes.position!); return c; });
    const g = casts.length ? mergeGeometries(casts, false) : null;
    list.forEach((p) => p.g.dispose());
    if (!g) return null;
    const m = new THREE.Mesh(g, hidden);
    m.castShadow = true; m.frustumCulled = false; m.layers.set(SHADOW_LAYER);
    trash.push(g); scene.add(m);
    return m;
  };

  const pieces: Piece[] = [], still = new THREE.Matrix4();
  yield* walk(home.root, still, pieces, true);
  const extras = new THREE.Group();
  extras.add(buildCeiling(home.layout.rooms, home.layout.walls), buildShutDoors(home.layout));
  yield* walk(extras, still, pieces, true);
  disposeObject(extras);
  join(pieces);
  yield;

  // Lids over the ceilings and under the floors keep the sky out where walls and floors only just meet. Shadow only.
  const box = new THREE.Box3();
  for (const w of home.layout.walls) for (const [x, z] of [w.a, w.b]) { box.expandByPoint(new THREE.Vector3(x, 0, z)); box.expandByPoint(new THREE.Vector3(x, top, z)); }
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
    for (const [y, h] of [[top + 0.18, 0.34], [-0.24, 0.36]] as const) {
      const g = new THREE.BoxGeometry(size.x + 0.5, h, size.z + 0.5), lid = new THREE.Mesh(g, hidden);
      lid.position.set(mid.x, y, mid.z); lid.castShadow = true; lid.layers.set(SHADOW_LAYER);
      trash.push(g); scene.add(lid);
    }
  }

  const lamps: SetLamp[] = [];
  const std = (l: readonly THREE.Material[]) => l.map((m) => made.get(m)).filter((m): m is Std => !!m);
  for (const v of home.fixtures.values()) {
    v.group.updateWorldMatrix(true, true);
    const list: Piece[] = [];
    yield* walk(v.group, v.group.parent?.matrixWorld ?? still, list, true);
    const casts = join(list), l = v.light as THREE.SpotLight | null;
    lamps.push({
      lightId: v.fixture.hueLightId ?? '', kind: v.fixture.kind, roomId: v.fixture.roomId, bulbs: std(v.emitters), shades: std(v.shades), casts,
      at: l ? l.getWorldPosition(new THREE.Vector3()) : v.source.clone(),
      aim: l?.isSpotLight ? { to: l.target.getWorldPosition(new THREE.Vector3()), angle: l.angle } : null,
    });
    yield;
  }
  for (const m of instanced) scene.add(m);
  scene.updateMatrixWorld(true);
  return {
    scene, lamps, box,
    dispose() {
      trash.forEach((t) => t.dispose());
      instanced.forEach((m) => m.dispose());
      for (const m of made.values()) m?.dispose();
    },
  };
}
