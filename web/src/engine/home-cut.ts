/**
 * The open home is cut as a model is cut (docs/LOOK.md "The cut"): the outer walls on your side end at 0.4 of their height,
 * and the wall before the lamp whose panel is open has a gap in it, with everything in and on them ending there too: panes,
 * curtains, a wardrobe that stands against it. Real cuts through the shapes, closed on top, never a wall squeezed flat.
 * What is drawn changes, nothing else: shadows and photographs keep the whole shape (`userData.whole`).
 */
import * as THREE from 'three';
import type { Furniture, HomeLayout, Wall } from '../../../shared/contract';
import { furnitureSize } from '../lib/catalog';
import { WALL_HEIGHT, capOf, sashOf } from './build';
import { M, WALL_COLOR } from './materials/palette';
import { paint } from './materials/shapes';
import type { LayoutView } from './layout-view';

/** A cut wall keeps this share of its height (lib/room-sight.ts, house/front.ts). */
export const CUT_SHARE = 0.4;
/** From where to where along its wall a gap goes, m. */
export type Gap = readonly [number, number];
/** Which walls are cut, by their number: a gap, or 'all'. */
export type Cuts = ReadonlyMap<number, Gap | 'all'>;

/** What stands in the way as a wall does. The rest (a plant, a chair) hides little, and half of it would look broken. */
const TALL = new Set(['bookshelf', 'wardrobe', 'fridge', 'cabinet', 'counter', 'tv', 'mirror', 'shelf']);
/** What hangs on a wall goes with it once less than this share of it would be left. */
const LEAST = 0.45;

type Slab = { x0: number; x1: number; y: number };

/** The mesh's shape in the frame of `to`, without what is over `y` between x0 and x1. Null: nothing was in the way. `edge` gets the box round the cut there. */
function cutShape(src: THREE.BufferGeometry, to: THREE.Matrix4, { x0, x1, y }: Slab, edge?: THREE.Box3): THREE.BufferGeometry | null {
  const pos = src.getAttribute('position'), n = pos.count, at = new Float32Array(n * 3), v = new THREE.Vector3();
  let touched = false;
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(to).toArray(at, i * 3);
    if (v.y > y + 1e-4) touched = true;
  }
  if (!touched) return null;
  const names = Object.keys(src.attributes), attrs = names.map((k) => src.getAttribute(k)), out: number[][] = names.map(() => []);
  const index = src.index, groups = src.groups.length ? src.groups : [{ start: 0, count: index ? index.count : n, materialIndex: 0 }];
  const made = new THREE.BufferGeometry(), ids: number[] = [], again = new Int32Array(n).fill(-1);
  let count = 0;
  // A corner is three of the source's with their weights, so any cut of a cut is still exact.
  type Corner = { p: readonly [number, number, number]; w: readonly [number, number, number] };
  let tri: [number, number, number] = [0, 0, 0];
  const put = (c: Corner) => {
    attrs.forEach((a, k) => { for (let j = 0; j < a.itemSize; j++) out[k]!.push(c.w[0] * a.getComponent(tri[0], j) + c.w[1] * a.getComponent(tri[1], j) + c.w[2] * a.getComponent(tri[2], j)); });
    return count++;
  };
  const whole = (i: number) => {
    if (again[i]! < 0) { attrs.forEach((a, k) => { for (let j = 0; j < a.itemSize; j++) out[k]!.push(a.getComponent(i, j)); }); again[i] = count++; }
    ids.push(again[i]!);
  };
  /** The part of `poly` on the side of a plane where axis * sign <= at * sign, and the rest. */
  const split = (poly: Corner[], axis: 0 | 1, where: number, sign: 1 | -1): [Corner[], Corner[]] => {
    const keep: Corner[] = [], rest: Corner[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]!, da = (a.p[axis] - where) * sign, db = (b.p[axis] - where) * sign;
      (da <= 0 ? keep : rest).push(a);
      if ((da <= 0) === (db <= 0)) return;
      const t = da / (da - db), mix = (p: readonly [number, number, number], q: readonly [number, number, number]) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t] as const;
      const c: Corner = { p: mix(a.p, b.p), w: mix(a.w, b.w) };
      keep.push(c); rest.push(c);
      if (axis === 1) edge?.expandByPoint(v.set(...c.p));
    });
    return [keep, rest];
  };
  const fan = (poly: Corner[]) => {
    if (poly.length < 3) return;
    const at0 = poly.map(put);
    for (let i = 1; i + 1 < at0.length; i++) ids.push(at0[0]!, at0[i]!, at0[i + 1]!);
  };
  for (const g of groups) {
    const start = ids.length, end = Math.min(g.start + g.count, index ? index.count : n);
    for (let i = g.start; i + 2 < end; i += 3) {
      tri = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
      const [a, b, c] = tri, xs = [at[a * 3]!, at[b * 3]!, at[c * 3]!], ys = [at[a * 3 + 1]!, at[b * 3 + 1]!, at[c * 3 + 1]!];
      if (Math.max(...ys) <= y || Math.max(...xs) <= x0 || Math.min(...xs) >= x1) { whole(a); whole(b); whole(c); continue; }
      if (Math.min(...ys) >= y && Math.min(...xs) >= x0 && Math.max(...xs) <= x1) continue;
      let poly: Corner[] = tri.map((q, k) => ({ p: [at[q * 3]!, at[q * 3 + 1]!, at[q * 3 + 2]!], w: [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0] }));
      let side: Corner[];
      [side, poly] = split(poly, 0, x0, 1); fan(side);
      [side, poly] = split(poly, 0, x1, -1); fan(side);
      fan(split(poly, 1, y, 1)[0]);
    }
    if (src.groups.length) made.addGroup(start, ids.length - start, g.materialIndex);
  }
  if (!ids.length) { attrs.forEach((a, k) => { for (let j = 0; j < a.itemSize; j++) out[k]!.push(0); }); ids.push(0, 0, 0); }
  names.forEach((k, i) => made.setAttribute(k, new THREE.BufferAttribute(new Float32Array(out[i]!), attrs[i]!.itemSize)));
  made.setIndex(ids);
  return made;
}

const wallH = (w: Wall) => (w.height && w.height > 0 ? w.height : WALL_HEIGHT);
const thick = (w: Wall) => (w.thickness && w.thickness > 0 ? w.thickness : 0.12);
const long = (w: Wall) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

/** A gap wide enough for what must be seen through it: never through a door's frame, and no stump of a wall left at its end. */
export function gapFor(w: Wall, from: number, to: number, was?: Gap | 'all'): Gap {
  const len = long(w);
  let a = from - 0.6, b = to + 0.6;
  for (const o of w.openings ?? []) {
    const l = o.at - o.width / 2 - 0.14, r = o.at + o.width / 2 + 0.14;
    if (a > l && a < r) a = l;
    if (b > l && b < r) b = r;
  }
  const gap: Gap = [a < 0.6 ? -1 : a, b > len - 0.6 ? len + 1 : b];
  // It stays as it is while that does: it doesn't creep along the wall as the home turns.
  return was && was !== 'all' && was[0] <= from - 0.3 && was[1] >= to + 0.3 && was[1] - was[0] < gap[1] - gap[0] + 1.2 ? was : gap;
}

/** Where the solid wall is at this height, between x0 and x1. */
function solidAt(w: Wall, y: number, x0: number, x1: number): [number, number][] {
  let left: [number, number][] = [[Math.max(x0, -thick(w) / 2), Math.min(x1, long(w) + thick(w) / 2)]];
  for (const o of w.openings ?? []) {
    if (!(o.width > 0) || y < (o.kind === 'door' ? 0 : o.sill ?? 0.45) || y > (o.head ?? (o.kind === 'door' ? 2.1 : 2.15))) continue;
    const l = o.at - o.width / 2, r = o.at + o.width / 2;
    left = left.flatMap(([p, q]): [number, number][] => (r <= p || l >= q ? [[p, q]] : [[p, Math.max(p, l)], [Math.min(q, r), q]]));
  }
  return left.filter(([p, q]) => q - p > 1e-3);
}

export class HomeCut {
  private now = new Map<number, Gap | 'all'>();
  private walls = new Map<number, THREE.Object3D[]>();
  /** Pieces cut now, and by what. */
  private things = new Map<string, { key: string; extra: THREE.Object3D[]; meshes: THREE.Mesh[] }>();
  /** How high a cut piece still stands, for its shadow (light/caster.ts). */
  readonly heights = new Map<THREE.Mesh, number>();
  private readonly made = new Map<THREE.Mesh, THREE.BufferGeometry>();

  /** Which walls are cut now. */
  get cuts(): Cuts { return this.now; }

  /** A lamp that went with its wall. */
  gone(id: string): boolean { return this.things.get(id)?.key === 'gone'; }

  /** `hides`: whether a piece stands between you and the open lamp. True when the picture changed. */
  update(model: LayoutView, cuts: Cuts, hides: (f: Furniture) => boolean): boolean {
    const layout = model.layout;
    let changed = false;
    for (const wall of model.walls?.children ?? []) {
      const i = wall.userData.index as number, want = cuts.get(i), has = this.now.get(i);
      if (!wall.userData.wall || String(want) === String(has)) continue;
      changed = true;
      this.mend(this.walls.get(i));
      this.walls.delete(i);
      if (want) { this.now.set(i, want); this.walls.set(i, this.cutWall(wall, layout.walls[i]!, want)); } else this.now.delete(i);
    }
    for (const f of layout.furniture) {
      if (!TALL.has(f.kind)) continue;
      const y = this.heightAt(f, layout, hides), key = y === null ? '' : String(y), has = this.things.get(f.id);
      if ((has?.key ?? '') === key) continue;
      changed = true;
      if (has) { this.mend(has.meshes); has.extra.forEach((o) => this.drop(o)); this.things.delete(f.id); }
      const obj = y === null ? null : model.objectFor({ kind: 'furniture', id: f.id });
      if (!obj) continue;
      const cut = this.cutThing(obj, f, y!);
      for (const m of cut.meshes) this.heights.set(m, cut.hung ? -Infinity : y!);
      this.things.set(f.id, { key, ...cut });
    }
    // A light fixed to a wall that is cut goes with it; its button still says where it is.
    for (const f of layout.fixtures) {
      if (f.kind !== 'strip' && f.kind !== 'wall') continue;
      const low = this.lowAt([f.position[0], f.position[2]], 0.2, layout), key = low !== null && f.position[1] > low ? 'gone' : '', has = this.things.get(f.id);
      if ((has?.key ?? '') === key) continue;
      changed = true;
      if (has) { this.mend(has.meshes); this.things.delete(f.id); }
      const v = key ? model.fixtures.get(f.id) : undefined;
      if (v) this.things.set(f.id, { key, extra: [], meshes: [v.group, v.pool, ...v.glows].flatMap((o) => this.cutAll(o, null, { x0: -Infinity, x1: Infinity, y: -100 })) });
    }
    return changed;
  }

  /** All of it whole again: before a walk, the tour, or when the plan changes. */
  clear(): boolean {
    if (!this.walls.size && !this.things.size) return false;
    for (const m of [...this.made.keys()]) this.mend([m]);
    for (const l of this.walls.values()) this.mend(l);
    for (const t of this.things.values()) t.extra.forEach((o) => this.drop(o));
    this.now.clear(); this.walls.clear(); this.things.clear();
    return true;
  }

  /** The cut wall nearest to this spot, within `near` of its face: the height it is cut at. */
  private lowAt([x, z]: readonly [number, number], near: number, layout: HomeLayout): number | null {
    for (const [i, gap] of this.now) {
      const w = layout.walls[i]!, len = long(w), ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, dx = x - w.a[0], dz = z - w.a[1];
      const along = dx * ux + dz * uz, off = Math.abs(dx * uz - dz * ux) - thick(w) / 2;
      if (off < near && along > (gap === 'all' ? 0 : gap[0]) && along < (gap === 'all' ? len : gap[1])) return wallH(w) * CUT_SHARE;
    }
    return null;
  }

  private heightAt(f: Furniture, layout: HomeLayout, hides: (f: Furniture) => boolean): number | null {
    const [w, h, d] = furnitureSize(f), turn = ((f.rotation ?? 0) * Math.PI) / 180, tall = f.kind === 'counter' ? WALL_HEIGHT : f.position[1] + h;
    if (tall <= WALL_HEIGHT * CUT_SHARE + 0.02) return null;
    const at = (x: number, z: number) => [f.position[0] + x * Math.cos(turn) + z * Math.sin(turn), f.position[2] - x * Math.sin(turn) + z * Math.cos(turn)] as const;
    // Its back, or a side that stands against the wall.
    for (const [x, z] of [[0, -d / 2], [-w / 4, -d / 2], [w / 4, -d / 2]] as const) { const low = this.lowAt(at(x, z), 0.16, layout); if (low !== null) return low; }
    return hides(f) ? WALL_HEIGHT * CUT_SHARE : null;
  }

  private cutAll(root: THREE.Object3D, frame: THREE.Object3D | null, slab: Slab, edges?: Map<THREE.Mesh, THREE.Box3>): THREE.Mesh[] {
    root.updateWorldMatrix(true, true);
    const inv = frame ? frame.matrixWorld.clone().invert() : new THREE.Matrix4(), to = new THREE.Matrix4(), out: THREE.Mesh[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.bpOwn || (m as THREE.InstancedMesh).isInstancedMesh || !m.geometry.getAttribute('position') || m.userData.whole) return;
      const edge = new THREE.Box3(), g = cutShape(m.geometry, to.multiplyMatrices(inv, m.matrixWorld), slab, edge);
      if (!g) return;
      m.userData.whole = m.geometry;
      m.geometry = g;
      this.made.set(m, g);
      if (!edge.isEmpty()) edges?.set(m, edge);
      out.push(m);
    });
    return out;
  }

  private cutWall(wall: THREE.Object3D, w: Wall, gap: Gap | 'all'): THREE.Object3D[] {
    const y = wallH(w) * CUT_SHARE, t = thick(w), [x0, x1] = gap === 'all' ? [-Infinity, Infinity] : gap, was = wall.scale.y;
    wall.scale.y = 1;
    wall.updateMatrixWorld(true);
    // A curtain cut short is a row of rags: on a wall that is cut from end to end it goes.
    const cloth = new Set<THREE.Object3D>();
    if (gap === 'all') wall.traverse((o) => { if ((o as THREE.Mesh).material === M.curtain) cloth.add(o); });
    const out: THREE.Object3D[] = [...cloth].flatMap((o) => this.cutAll(o, wall, { x0, x1, y: -100 }));
    out.push(...this.cutAll(wall, wall, { x0, x1, y }));
    const index = wall.userData.index as number;
    wall.scale.y = was;
    const add = (g: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(g, M.wall);
      m.userData = { decor: true, cutTop: true };
      m.receiveShadow = true;
      m.raycast = () => {};
      wall.add(m); out.push(m);
    };
    for (const [p, q] of solidAt(w, y, x0, x1)) add(capOf(p, q, y, t, wall.userData.exterior as boolean, index));
    // A window that is cut: its frame and its pane, before the stone of the reveal. (The wall's own +z is the street's side or the room's.)
    const { nx, nz } = wall.userData as { nx: number; nz: number }, street = nz * (w.b[0] - w.a[0]) - nx * (w.b[1] - w.a[1]) > 0 ? 1 : -1;
    for (const o of w.openings ?? []) {
      const p = Math.max(x0, o.at - o.width / 2), q = Math.min(x1, o.at + o.width / 2);
      if (o.kind === 'window' && q - p > 0.05 && y > (o.sill ?? 0.45) && y < (o.head ?? 2.15)) add(sashOf(p, q, y, t, street));
    }
    // The ends of what still stands on both sides of the gap.
    if (gap !== 'all') for (const [x, way] of [[gap[0], 1], [gap[1], -1]] as const) {
      if (x <= -t / 2 || x >= long(w) + t / 2) continue;
      for (const [lo, hi] of (w.openings ?? []).filter((o) => Math.abs(o.at - x) < o.width / 2).map((o) => [o.head ?? 2.1, wallH(w)] as const).concat((w.openings ?? []).some((o) => Math.abs(o.at - x) < o.width / 2) ? [] : [[y, wallH(w)] as const])) {
        if (hi - lo > 0.01) add(paint(new THREE.PlaneGeometry(t, hi - lo).rotateY((way * Math.PI) / 2).translate(x, (lo + hi) / 2, 0), WALL_COLOR.inside));
      }
    }
    return out;
  }

  private cutThing(obj: THREE.Object3D, f: Furniture, y: number): { extra: THREE.Object3D[]; meshes: THREE.Mesh[]; hung: boolean } {
    const h = furnitureSize(f)[1], foot = f.position[1], hung = foot > 0.2 && (y - foot) / h < LEAST;
    const edges = new Map<THREE.Mesh, THREE.Box3>(), meshes = this.cutAll(obj, null, { x0: -Infinity, x1: Infinity, y: hung ? -100 : y }, edges);
    // Closed on top, in the stuff of its largest part.
    let best: [THREE.Mesh, THREE.Box3] | null = null, area = 0;
    for (const e of edges) { const s = e[1].getSize(new THREE.Vector3()), a = s.x * s.z; if (a > area) { area = a; best = e; } }
    if (!best || hung || area < 0.03 || f.kind === 'counter') return { extra: [], meshes, hung };
    const [m, box] = best, s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()), g = new THREE.PlaneGeometry(s.x, s.z).rotateX(-Math.PI / 2);
    const uv = g.getAttribute('uv') as THREE.BufferAttribute, src = m.geometry.getAttribute('color'), n = m.geometry.getAttribute('position').count;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s.x, uv.getY(i) * s.z);
    if (src) {
      const mean = [0, 1, 2].map((k) => { let sum = 0; for (let i = 0; i < n; i++) sum += src.getComponent(i, k); return sum / n; }), col = new Float32Array(uv.count * 3);
      for (let i = 0; i < uv.count; i++) col.set(mean, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    const top = new THREE.Mesh(g, Array.isArray(m.material) ? m.material[0]! : m.material);
    top.receiveShadow = true;
    top.raycast = () => {};
    top.userData = { decor: true, cutTop: true };
    top.position.copy(obj.worldToLocal(c.setY(y - 0.001)));
    top.quaternion.copy(obj.getWorldQuaternion(new THREE.Quaternion()).invert());
    obj.add(top);
    return { extra: [top], meshes, hung };
  }

  private mend(list: THREE.Object3D[] | undefined) {
    for (const o of list ?? []) {
      const m = o as THREE.Mesh, whole = m.userData.whole as THREE.BufferGeometry | undefined;
      if (m.userData.cutTop) { this.drop(m); continue; }
      if (!whole) continue;
      if (this.made.get(m) === m.geometry) m.geometry = whole;
      this.made.get(m)?.dispose();
      this.made.delete(m);
      delete m.userData.whole;
      this.heights.delete(m);
    }
  }

  private drop(o: THREE.Object3D) { o.removeFromParent(); (o as THREE.Mesh).geometry.dispose(); }
}
