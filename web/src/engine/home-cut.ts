/**
 * The open home is cut as a model is cut (docs/LOOK.md "The cut"): the outer walls on your side end about 30 cm over the floor,
 * and the wall before the lamp whose panel is open goes down to the same height, with everything in and on them ending there too: panes,
 * curtains. A wardrobe that stands against it is a low one, whole, with a top of its own. Real cuts through the shapes, closed on top, never a wall squeezed flat.
 * What is drawn changes, nothing else: shadows and photographs keep the whole shape (`userData.whole`).
 */
import * as THREE from 'three';
import type { Furniture, HomeLayout, Wall } from '../../../shared/contract';
import { furnitureSize } from '../lib/catalog';
import { smoothstep } from './light/ease';
import { CUT_SHARE } from '../lib/room-sight';
import { OUTSIDE_WALL } from '../lib/walk';
import { WALL_HEIGHT, backOf, buildFurnitureItem, capOf, caseBack, lowWallCap, sashOf } from './build';
import { lowTop } from './furniture/pieces';
import { M, disposeObject } from './materials/palette';
import type { LayoutView } from './layout-view';

/** Which walls are cut, by their number. */
export type Cuts = ReadonlyMap<number, 'all'>;
/** What stands against a cut wall keeps this share of a wall's height: lower, a bookcase would be a box. */
export const PIECE_SHARE = 0.4;
/** On a wall that is all the way down only its skirting stays, m: no half of a radiator and no foot of a door. */
const SKIRT = 0.11;
/** Behind a kitchen an outer wall that is cut stays this high, m: cupboards on the open edge of a floor looked as if they would fall. A hand over the worktop, and under the sill of a kitchen's window. */
const BEHIND_KITCHEN = 1;
/** How long an inner wall takes to go down or up, ms. */
const GLIDE = 320;

/** What stands in the way as a wall does. The rest (a plant, a chair) hides little, and half of it would look broken. */
const TALL = new Set(['bookshelf', 'wardrobe', 'fridge', 'cabinet', 'counter', 'tv', 'mirror', 'shelf']);
/** Furniture that is not cut: a low one of the same make stands in its place, with its own top, doors and books. Sliced open it looked unfinished. */
const LOWERED = new Set(['bookshelf', 'wardrobe', 'cabinet', 'fridge']);
/** What hangs on a wall goes with it once less than this share of it would be left. */
const LEAST = 0.45;


/** The mesh's shape in the frame of `to`, without what is over `y`. Null: nothing was in the way. `edge` gets the box round the cut there. */
function cutShape(src: THREE.BufferGeometry, to: THREE.Matrix4, y: number, edge?: THREE.Box3): THREE.BufferGeometry | null {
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
  /** The part of `poly` under the cut. */
  const under = (poly: Corner[]): Corner[] => {
    const keep: Corner[] = [];
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]!, da = a.p[1] - y, db = b.p[1] - y;
      if (da <= 0) keep.push(a);
      if ((da <= 0) === (db <= 0)) return;
      const t = da / (da - db), mix = (p: readonly [number, number, number], q: readonly [number, number, number]) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t] as const;
      const c: Corner = { p: mix(a.p, b.p), w: mix(a.w, b.w) };
      keep.push(c);
      edge?.expandByPoint(v.set(...c.p));
    });
    return keep;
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
      const [a, b, c] = tri, ys = [at[a * 3 + 1]!, at[b * 3 + 1]!, at[c * 3 + 1]!];
      if (Math.max(...ys) <= y) { whole(a); whole(b); whole(c); continue; }
      if (Math.min(...ys) >= y) continue;
      fan(under(tri.map((q, k) => ({ p: [at[q * 3]!, at[q * 3 + 1]!, at[q * 3 + 2]!], w: [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0] }))));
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

/** Those walls and the inner walls that go on from them in the same line: a wall goes down as far as it runs, never to a notch in the middle of it. */
export function wholeWalls(walls: readonly Wall[], some: Iterable<number>): Set<number> {
  const all = new Set(some), end = (p: readonly [number, number], q: readonly [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.02;
  // A Set is walked on to what is added to it on the way.
  for (const i of all) {
    const w = walls[i]!, l = long(w);
    walls.forEach((o, j) => {
      if (all.has(j) || thick(o) >= OUTSIDE_WALL || !(long(o) > 0)) return;
      const turn = ((w.b[0] - w.a[0]) * (o.b[1] - o.a[1]) - (w.b[1] - w.a[1]) * (o.b[0] - o.a[0])) / (l * long(o));
      if (Math.abs(turn) < 0.02 && (end(w.a, o.a) || end(w.a, o.b) || end(w.b, o.a) || end(w.b, o.b))) all.add(j);
    });
  }
  return all;
}

/** Where the solid wall is at this height. */
function solidAt(w: Wall, y: number): [number, number][] {
  let left: [number, number][] = [[-thick(w) / 2, long(w) + thick(w) / 2]];
  for (const o of w.openings ?? []) {
    if (!(o.width > 0) || y < (o.kind === 'door' ? 0 : o.sill ?? 0.45) || y > (o.head ?? (o.kind === 'door' ? 2.1 : 2.15))) continue;
    const l = o.at - o.width / 2, r = o.at + o.width / 2;
    left = left.flatMap(([p, q]): [number, number][] => (r <= p || l >= q ? [[p, q]] : [[p, Math.max(p, l)], [Math.min(q, r), q]]));
  }
  return left.filter(([p, q]) => q - p > 1e-3);
}

/** Where the kitchen's units stand with their backs to this wall, along it: pieces that follow on each other as one, and on to the wall's end where they reach the corner. */
function kitchenAt(w: Wall, layout: HomeLayout): [number, number][] {
  const len = long(w), ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, t = thick(w), found: [number, number][] = [];
  for (const f of layout.furniture) {
    if (f.kind !== 'counter' && f.kind !== 'fridge') continue;
    const [fw, , d] = furnitureSize(f), turn = ((f.rotation ?? 0) * Math.PI) / 180, dx = f.position[0] - (Math.sin(turn) * d) / 2 - w.a[0], dz = f.position[2] - (Math.cos(turn) * d) / 2 - w.a[1];
    const along = dx * ux + dz * uz, off = Math.abs(dx * uz - dz * ux) - t / 2;
    if (off > 0.16 || Math.abs(Math.cos(turn) * ux - Math.sin(turn) * uz) < 0.99 || along < 0 || along > len) continue;
    const p = along - fw / 2, q = along + fw / 2;
    found.push([p < 0.35 ? -t / 2 : p, q > len - 0.35 ? len + t / 2 : q]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const runs: [number, number][] = [];
  for (const [p, q] of found) { const last = runs.at(-1); if (last && p < last[1] + 0.3) last[1] = Math.max(last[1], q); else runs.push([p, q]); }
  return runs;
}

/** The same shape seen with another of its axes up: `cutShape` cuts what is over a height, so this cuts along a wall, or from below. */
const TURNED = { along: new THREE.Matrix4().makeRotationZ(Math.PI / 2), back: new THREE.Matrix4().makeRotationZ(-Math.PI / 2), down: new THREE.Matrix4().makeRotationZ(Math.PI) };

export class HomeCut {
  private now = new Map<number, 'all'>();
  private walls = new Map<number, THREE.Object3D[]>();
  /** How much of a wall stands, where that is not all of it; and those on their way. */
  private stands = new Map<number, number>();
  private moves = new Map<number, { from: number; to: number; t0: number }>();
  /** Pieces cut now, and by what. */
  private things = new Map<string, { key: string; extra: THREE.Object3D[]; meshes: THREE.Mesh[] }>();
  /** How high a cut piece still stands, for its shadow (light/caster.ts). */
  readonly heights = new Map<THREE.Mesh, number>();
  private readonly made = new Map<THREE.Mesh, THREE.BufferGeometry>();

  /** Which walls are cut now. */
  get cuts(): Cuts { return this.now; }

  /** A lamp that went with its wall. */
  gone(id: string): boolean { return this.things.get(id)?.key === 'gone'; }

  /** An inner wall is still on its way down or up: the next picture moves it on. */
  get moving(): boolean { return this.moves.size > 0; }

  /** `hides`: whether a piece stands between you and the open lamp. `now`: the clock, ms, for the inner walls to glide by; left out they are there at once. True when the picture changed. */
  update(model: LayoutView, cuts: Cuts, hides: (f: Furniture) => boolean, now?: number): boolean {
    const layout = model.layout;
    let changed = false;
    for (const wall of model.walls?.children ?? []) {
      const i = wall.userData.index as number, to = cuts.has(i) ? CUT_SHARE : 1, was = this.stands.get(i) ?? 1;
      if (!wall.userData.wall) continue;
      if (to < 1) this.now.set(i, 'all'); else this.now.delete(i);
      let share = to;
      if (now === undefined || wall.userData.exterior) this.moves.delete(i);
      else if (was !== to) {
        let m = this.moves.get(i);
        if (m?.to !== to) this.moves.set(i, m = { from: was, to, t0: now });
        const k = Math.min(1, Math.max(0, (now - m.t0) / GLIDE));
        if (k < 1) share = m.from + (to - m.from) * smoothstep(0, 1, k); else this.moves.delete(i);
      }
      if (share === was) continue;
      changed = true;
      this.mend(this.walls.get(i));
      this.walls.delete(i);
      if (share < 1) { this.stands.set(i, share); this.walls.set(i, this.cutWall(wall, layout.walls[i]!, share, layout)); } else this.stands.delete(i);
    }
    for (const f of layout.furniture) {
      if (!TALL.has(f.kind)) continue;
      const y = this.heightAt(f, layout, hides), key = y === null ? '' : String(y), has = this.things.get(f.id);
      if ((has?.key ?? '') === key) continue;
      changed = true;
      if (has) { this.mend(has.meshes); has.extra.forEach((o) => this.drop(o)); this.things.delete(f.id); }
      const obj = y === null ? null : model.objectFor({ kind: 'furniture', id: f.id });
      if (!obj) continue;
      const cut = this.cutThing(obj, f, y!, layout);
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
      if (v) this.things.set(f.id, { key, extra: [], meshes: [v.group, v.pool, ...v.glows].flatMap((o) => this.cutAll(o, null, -100)) });
    }
    return changed;
  }

  /** All of it whole again: before a walk, the tour, or when the plan changes. */
  clear(): boolean {
    if (!this.walls.size && !this.things.size) return false;
    for (const m of [...this.made.keys()]) this.mend([m]);
    for (const l of this.walls.values()) this.mend(l);
    for (const t of this.things.values()) t.extra.forEach((o) => this.drop(o));
    this.now.clear(); this.stands.clear(); this.moves.clear(); this.walls.clear(); this.things.clear();
    return true;
  }

  /** The cut wall nearest to this spot, within `near` of its face: the height it is cut at. */
  private lowAt([x, z]: readonly [number, number], near: number, layout: HomeLayout): number | null {
    for (const [i, share] of this.stands) {
      const w = layout.walls[i]!, len = long(w), ux = (w.b[0] - w.a[0]) / len, uz = (w.b[1] - w.a[1]) / len, dx = x - w.a[0], dz = z - w.a[1];
      const along = dx * ux + dz * uz, off = Math.abs(dx * uz - dz * ux) - thick(w) / 2;
      if (off < near && along > 0 && along < len) return wallH(w) * share;
    }
    return null;
  }

  private heightAt(f: Furniture, layout: HomeLayout, hides: (f: Furniture) => boolean): number | null {
    const [w, h, d] = furnitureSize(f), turn = ((f.rotation ?? 0) * Math.PI) / 180, tall = f.kind === 'counter' ? WALL_HEIGHT : f.position[1] + h;
    const least = WALL_HEIGHT * PIECE_SHARE;
    if (tall <= least + 0.02) return null;
    const at = (x: number, z: number) => [f.position[0] + x * Math.cos(turn) + z * Math.sin(turn), f.position[2] - x * Math.sin(turn) + z * Math.cos(turn)] as const;
    // Its back, or a side that stands against the wall.
    for (const [x, z] of [[0, -d / 2], [-w / 4, -d / 2], [w / 4, -d / 2]] as const) { const low = this.lowAt(at(x, z), 0.16, layout); if (low !== null) return low >= tall ? null : f.position[1] > 0.2 ? low : Math.max(least, low); }
    return hides(f) ? least : null;
  }

  private cutAll(root: THREE.Object3D, frame: THREE.Object3D | null, y: number, edges?: Map<THREE.Mesh, THREE.Box3>): THREE.Mesh[] {
    root.updateWorldMatrix(true, true);
    const inv = frame ? frame.matrixWorld.clone().invert() : new THREE.Matrix4(), to = new THREE.Matrix4(), out: THREE.Mesh[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || m.userData.bpOwn || (m as THREE.InstancedMesh).isInstancedMesh || !m.geometry.getAttribute('position') || m.userData.whole) return;
      const edge = new THREE.Box3(), g = cutShape(m.geometry, to.multiplyMatrices(inv, m.matrixWorld), y, edge);
      if (!g) return;
      m.userData.whole = m.geometry;
      m.geometry = g;
      this.made.set(m, g);
      if (!edge.isEmpty()) edges?.set(m, edge);
      out.push(m);
    });
    return out;
  }

  private cutWall(wall: THREE.Object3D, w: Wall, share: number, layout: HomeLayout): THREE.Object3D[] {
    const h = wallH(w), y = h * share, t = thick(w), was = wall.scale.y;
    wall.scale.y = 1;
    wall.updateMatrixWorld(true);
    // A curtain cut short is a row of rags: it goes. What else hangs on the wall sinks a little faster than the wall, to its skirting.
    const cloth: THREE.Object3D[] = [], hung: THREE.Object3D[] = [], sunk = SKIRT + ((h - SKIRT) * (share - CUT_SHARE)) / (1 - CUT_SHARE);
    wall.traverse((o) => { if ((o as THREE.Mesh).material === M.curtain) cloth.push(o); else if (o.name === 'dressing') hung.push(o); });
    const out: THREE.Object3D[] = cloth.flatMap((o) => this.cutAll(o, wall, -100));
    for (const o of hung) out.push(...this.cutAll(o, wall, sunk));
    // Behind the kitchen a low piece of the wall itself stays, under a coping of its own.
    const low: THREE.BufferGeometry[] = [];
    if (wall.userData.exterior) for (const [from, to] of kitchenAt(w, layout)) for (const [p, q] of solidAt(w, BEHIND_KITCHEN)) {
      const a = Math.max(p, from), b = Math.min(q, to);
      if (b - a < 0.3 || BEHIND_KITCHEN < y + 0.2) continue;
      const inv = wall.matrixWorld.clone().invert();
      wall.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.material !== M.wall || !m.userData.wallPiece) return;
        const to_ = inv.clone().multiply(m.matrixWorld);
        let g = m.geometry;
        for (const [turn, at] of [[null, BEHIND_KITCHEN], [TURNED.down, -y], [TURNED.along, b], [TURNED.back, -a]] as const) {
          const cut = cutShape(g, turn ? turn.clone().multiply(to_) : to_, at);
          if (cut && g !== m.geometry) g.dispose();
          g = cut ?? g;
        }
        if (g === m.geometry) return;
        if (g.getAttribute('position').count > 1) low.push(g.applyMatrix4(to_)); else g.dispose();
      });
      low.push(lowWallCap(a, b, BEHIND_KITCHEN, y, t));
    }
    out.push(...this.cutAll(wall, wall, y));
    const index = wall.userData.index as number;
    wall.scale.y = was;
    const add = (g: THREE.BufferGeometry) => {
      const m = new THREE.Mesh(g, M.wall);
      m.userData = { decor: true, cutTop: true };
      m.receiveShadow = true;
      m.raycast = () => {};
      wall.add(m); out.push(m);
    };
    low.forEach(add);
    for (const [p, q] of solidAt(w, y)) add(capOf(p, q, y, t, wall.userData.exterior as boolean, index));
    // A window that is cut: its frame and its pane, before the stone of the reveal. (The wall's own +z is the street's side or the room's.)
    const { nx, nz } = wall.userData as { nx: number; nz: number }, street = nz * (w.b[0] - w.a[0]) - nx * (w.b[1] - w.a[1]) > 0 ? 1 : -1;
    for (const o of w.openings ?? []) {
      const p = o.at - o.width / 2, q = o.at + o.width / 2;
      if (o.kind === 'window' && q - p > 0.05 && y > (o.sill ?? 0.45) && y < (o.head ?? 2.15)) add(sashOf(p, q, y, t, street));
    }
    return out;
  }

  private cutThing(obj: THREE.Object3D, f: Furniture, y: number, layout: HomeLayout): { extra: THREE.Object3D[]; meshes: THREE.Mesh[]; hung: boolean } {
    const h = furnitureSize(f)[1], foot = f.position[1], hung = foot > 0.2 && (y - foot) / h < LEAST;
    if (!hung && LOWERED.has(f.kind)) {
      const [w, , d] = furnitureSize(f), low = buildFurnitureItem({ ...f, position: [0, 0, 0], rotation: 0, size: [w, y - foot, d] }), meshes = this.cutAll(obj, null, -100);
      // From behind, once the wall is down, a case has a back of thin board.
      if (f.kind === 'bookshelf' || f.kind === 'wardrobe') low.add(new THREE.Mesh(caseBack(w, d, y - foot, f.kind === 'bookshelf'), M.wall), lowTop(w, d, y - foot, f.kind === 'bookshelf'));
      // (The whole piece throws the shadow, down to this height: `heights`.)
      low.traverse((o) => { o.castShadow = false; o.userData = { ...o.userData, decor: true, cutTop: true }; });
      obj.add(low);
      return { extra: [low], meshes, hung };
    }
    const edges = new Map<THREE.Mesh, THREE.Box3>(), meshes = this.cutAll(obj, null, hung ? -100 : y, edges);
    // Closed on top, in the stuff of its largest part.
    let best: [THREE.Mesh, THREE.Box3] | null = null, area = 0;
    for (const e of edges) { const s = e[1].getSize(new THREE.Vector3()), a = s.x * s.z; if (a > area) { area = a; best = e; } }
    if (f.kind === 'counter') {
      // Its back, and an end of it that stands against a low wall too.
      const [w, , d] = furnitureSize(f), turn = ((f.rotation ?? 0) * Math.PI) / 180, extra: THREE.Object3D[] = [];
      for (const [x, z, way, wide] of [[0, -d / 2, 0, w], [-w / 2, 0, 1, d], [w / 2, 0, -1, d]] as const) {
        if (this.lowAt([f.position[0] + x * Math.cos(turn) + z * Math.sin(turn), f.position[2] - x * Math.sin(turn) + z * Math.cos(turn)], 0.16, layout) === null) continue;
        const back = new THREE.Mesh(backOf(wide, h - 0.04, -0.008), M.wall);
        back.position.set(x, 0, z);
        back.rotation.y = (way * Math.PI) / 2;
        back.raycast = () => {};
        back.userData = { decor: true, cutTop: true };
        obj.add(back);
        extra.push(back);
      }
      return { extra, meshes, hung };
    }
    if (!best || hung || area < 0.03) return { extra: [], meshes, hung };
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

  private drop(o: THREE.Object3D) { o.removeFromParent(); disposeObject(o); }
}
