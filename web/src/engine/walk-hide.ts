/**
 * Leaves out what walls hide while you walk (docs/WALK.md "Cheap"; lib/walk-seen.ts says what). Only what a thing looks
 * like goes, never its light or its shadow: the home's one shadow mesh (light/caster.ts) draws those, and what still
 * throws its own stays. What hangs on the walls (curtains, tiles, pictures) is left out for one picture at a time: when walls
 * open for the camera behind you, those meshes are taken apart and put back by engine/walk-open.ts.
 */
import * as THREE from 'three';
import type { HomeLayout } from '../../../shared/contract';
import { clearOfWalls, hidden, solids, type Solid } from '../lib/walk-seen';
import { pointInPolygon } from '../lib/layout-edit';
import { WALL_HEIGHT } from './build';

type Thing = { box: { x0: number; x1: number; z0: number; z1: number }; meshes: THREE.Mesh[]; off: THREE.Mesh[] };
type Parts = { objectFor(ref: { kind: 'furniture' | 'fixture'; id: string }): THREE.Object3D | null };

export class WalkHide {
  private things: Thing[] | null = null;
  private walls: Solid[] = [];

  /** The plan or what stands in it changed: everything is looked up again. */
  reset() { this.show(); this.things = this.holes = null; }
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
      else if (!t.off.length) for (const m of t.meshes) if (m.visible && !m.castShadow) { m.visible = false; m.userData.walled = true; t.off.push(m); }
    }
  }

  private readonly veiled: THREE.Mesh[] = [];
  private readonly boxes = new WeakMap<THREE.BufferGeometry, THREE.Box3>();

  /** What leads outside: which wall it is in, its box on the plan, and its corners a little before and behind the wall. */
  private holes: { wall: number; box: Thing['box']; at: THREE.Vector3[] }[] | null = null;
  private outer = new Set<number>();
  private lookOut(layout: HomeLayout) {
    this.holes = []; this.outer.clear();
    layout.walls.forEach((w, wall) => {
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (!(len > 1e-3)) return;
      const ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, deep = (w.thickness || 0.12) / 2 + 0.06;
      const room = (t: number, side: number) => layout.rooms.some((r) => r.polygon.length > 2 && pointInPolygon([w.a[0] + ux * t - uz * side * (deep + 0.2), w.a[1] + uz * t + ux * side * (deep + 0.2)], r.polygon));
      const out = (t: number) => !room(t, 1) || !room(t, -1);
      for (let t = 0.1; t < len; t += 0.25) if (out(t)) { this.outer.add(wall); break; }
      for (const o of w.openings ?? []) {
        if (!out(o.at)) continue;
        const at: THREE.Vector3[] = [], y0 = o.kind === 'window' ? o.sill ?? 0.45 : 0, y1 = o.head ?? 2.15;
        for (const e of [-1, 1]) for (const side of [-1, 1]) for (const y of [y0 - 0.05, y1 + 0.05]) at.push(new THREE.Vector3(w.a[0] + ux * (o.at + e * (o.width / 2 + 0.05)) - uz * side * deep, y, w.a[1] + uz * (o.at + e * (o.width / 2 + 0.05)) + ux * side * deep));
        const xs = at.map((p) => p.x), zs = at.map((p) => p.z);
        this.holes!.push({ wall, at, box: { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) } });
      }
    });
  }

  /**
   * The part of the picture the outside can show in (sectors.ts `outlook`): round every window that no wall hides. Null: all of it, as
   * when a wall to the outside is open for the camera, or the camera is not in the home. In steps, so the street is not sorted anew for every move.
   */
  outlook(layout: HomeLayout, camera: THREE.PerspectiveCamera, open: readonly number[]): [number, number, number, number] | null {
    const c = [camera.position.x, camera.position.z] as const;
    if (!this.holes) this.lookOut(layout);
    if (!this.walls.length || !(camera.position.y < WALL_HEIGHT) || open.some((w) => this.outer.has(w)) || !clearOfWalls(c, this.walls) || !layout.rooms.some((r) => r.polygon.length > 2 && pointInPolygon([c[0], c[1]], r.polygon))) return null;
    const solid = open.length ? this.walls.filter((w) => !open.includes(w.wall)) : this.walls, box: [number, number, number, number] = [1, -1, 1, -1], p = new THREE.Vector3();
    camera.updateMatrixWorld();
    for (const h of this.holes!) {
      if (hidden(c, solid, h.box)) continue;
      const at = h.at.map((q) => p.copy(q).applyMatrix4(camera.matrixWorldInverse).z), behind = at.filter((z) => z > -0.05).length;
      if (behind === at.length) continue;
      if (behind) return null; // partly beside you
      const ends = h.at.map((q) => { p.copy(q).project(camera); return [p.x, p.y] as const; }), xs = ends.map((q) => q[0]), ys = ends.map((q) => q[1]);
      const own = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)] as const;
      if (own[0] > 1 || own[1] < -1 || own[2] > 1 || own[3] < -1) continue;
      box[0] = Math.min(box[0], own[0]); box[1] = Math.max(box[1], own[1]); box[2] = Math.min(box[2], own[2]); box[3] = Math.max(box[3], own[3]);
    }
    const step = (v: number, up: 1 | -1) => Math.max(-1, Math.min(1, (up > 0 ? Math.ceil(v * 5 + 0.1) : Math.floor(v * 5 - 0.1)) / 5));
    return box[0] >= box[1] ? [0.99, 1, 0.99, 1] : [step(box[0], -1), step(box[1], 1), step(box[2], -1), step(box[3], 1)];
  }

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

  /** `walled`: a photograph of the home has it all the same (engine/photo/set.ts). */
  private back(t: Thing) { for (const m of t.off) { m.visible = true; m.userData.walled = false; } t.off.length = 0; }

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
