/**
 * Leaves out what walls hide while you walk (docs/WALK.md "Cheap"; lib/walk-seen.ts says what). Only what a thing looks
 * like goes, never its light or its shadow: the home's one shadow mesh (light/caster.ts) draws those, and what still
 * throws its own stays. What hangs on the walls (curtains, tiles, pictures) is left out for one picture at a time: when walls
 * open for the camera behind you, those meshes are taken apart and put back by engine/walk-open.ts.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../shared/contract';
import { clearOfWalls, hidden, solids, type Solid } from '../lib/walk-seen';
import { WALL_HEIGHT } from './build';

type Thing = { box: { x0: number; x1: number; z0: number; z1: number }; meshes: THREE.Mesh[]; off: THREE.Mesh[] };
type Parts = { objectFor(ref: { kind: 'furniture' | 'fixture'; id: string }): THREE.Object3D | null };

export class WalkHide {
  private things: Thing[] | null = null;
  private walls: Solid[] = [];

  /** The plan or what stands in it changed: everything is looked up again. */
  reset() { this.show(); this.things = null; }
  /** Everything is drawn again. */
  show() { for (const t of this.things ?? []) this.back(t); }
  /** For a mirror (engine/mirrors.ts), which sees past the walls the camera does not: all of it stands there; `false`: as it was. */
  whole(on: boolean) { for (const t of this.things ?? []) for (const m of t.off) m.visible = on; }
  /** Tests: how many things are left out now. */
  get count() { return (this.things ?? []).filter((t) => t.off.length).length; }

  /** `open`: the walls that are open for the camera behind you. */
  update(layout: HomeLayout, parts: Parts, eye: THREE.Vector3, open: readonly number[]) {
    this.things ??= this.look(layout, parts);
    const c = [eye.x, eye.z] as const, walls = open.length ? this.walls.filter((w) => !open.includes(w.wall)) : this.walls;
    const able = eye.y < WALL_HEIGHT && clearOfWalls(c, this.walls);
    for (const t of this.things) {
      if (!able || !hidden(c, walls, t.box)) this.back(t);
      else if (!t.off.length) for (const m of t.meshes) if (m.visible && !m.castShadow) { m.visible = false; t.off.push(m); }
    }
  }

  private readonly veiled: THREE.Mesh[] = [];
  private readonly boxes = new WeakMap<THREE.BufferGeometry, THREE.Box3>();

  private readonly sees = new THREE.Frustum();
  private readonly view = new THREE.Matrix4();

  /** What hangs on walls you cannot see goes, just for this picture: `unveil` right after it. After `update`. */
  veil(walls: THREE.Object3D | null, eye: THREE.Vector3, open: readonly number[], camera: THREE.Camera | null = null) {
    // A long wall's box says more than the ball round it: what of it is behind you, or beside the picture, goes too.
    if (camera) this.sees.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const c = [eye.x, eye.z] as const, solid = open.length ? this.walls.filter((w) => !open.includes(w.wall)) : this.walls;
    if (!walls || !(eye.y < WALL_HEIGHT) || !clearOfWalls(c, this.walls)) return;
    for (const wall of walls.children) for (const group of wall.children) if (group.name === 'dressing') group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible || m.children.length) return;
      let b = this.boxes.get(m.geometry);
      if (!b) {
        m.updateWorldMatrix(true, false);
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        this.boxes.set(m.geometry, (b = m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld).expandByScalar(0.03)));
      }
      if (!b.isEmpty() && ((camera && !this.sees.intersectsBox(b)) || hidden(c, solid, { x0: b.min.x, x1: b.max.x, z0: b.min.z, z1: b.max.z }))) { m.visible = false; this.veiled.push(m); }
    });
  }
  unveil() { for (const m of this.veiled) m.visible = true; this.veiled.length = 0; }

  private back(t: Thing) { for (const m of t.off) m.visible = true; t.off.length = 0; }

  private look(layout: HomeLayout, parts: Parts): Thing[] {
    this.walls = solids(layout, WALL_HEIGHT);
    const b = new THREE.Box3(), own = new THREE.Box3(), out: Thing[] = [];
    for (const [kind, list] of [['furniture', layout.furniture], ['fixture', layout.fixtures]] as const) for (const { id } of list) {
      const root = parts.objectFor({ kind, id }), meshes: THREE.Mesh[] = [];
      if (!root) continue;
      root.updateWorldMatrix(true, true);
      b.makeEmpty();
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        // A mesh that carries others, a light say, stays: they would go with it. So does a lamp's glow on the wall: that is the engine's to show.
        if (!m.isMesh || m.children.length || m.userData.glow !== undefined || m.userData.decor) return;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        b.union(own.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
        meshes.push(m);
      });
      if (meshes.length) out.push({ meshes, off: [], box: { x0: b.min.x - 0.03, x1: b.max.x + 0.03, z0: b.min.z - 0.03, z1: b.max.z + 0.03 } });
    }
    return out;
  }
}
