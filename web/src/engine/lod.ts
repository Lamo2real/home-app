/**
 * The same shape with fewer triangles, for when it is so far away that nobody can tell (docs/LIVE-SUN.md "Shapes from far
 * away"): in a fly-in the whole home is no wider than a hand, yet every tile, cushion and curtain fold in it was drawn in full.
 * Corners of a piece that lie in the same small cell and face the same way become one of them, and what is left without a surface goes.
 * It takes no new corners: the simpler shape is another list of triangles over the ones the graphics card already has.
 */
import * as THREE from 'three';

/** How far a corner may move, m: about a point of the picture where these are used. */
export const CELL = { small: 0.022, big: 0.012 } as const;
/** And in the home's shadow, m: a point of the sun's shadow map is larger still while the whole building throws one. */
export const SHADOW_CELL = { small: 0.04, big: 0.012 } as const;
/** Not worth it for less than this many triangles, nor when more than this share of them stays. */
const LEAST = 300, WORTH = 0.75;
/** Time to make them in one frame, ms. */
const BUDGET_MS = 3;

/** Corners at the very same spot are one here (a file, and loose triangles, have them many times over). */
function weld(pos: ArrayLike<number>, n: number): Uint32Array {
  const at = new Map<number, number>(), of = new Uint32Array(n), q = (v: number) => Math.round(v * 5000) & 0x1ffff;
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    const k = (q(pos[p]!) * 0x20000 + q(pos[p + 1]!)) * 0x20000 + q(pos[p + 2]!), was = at.get(k);
    if (was === undefined) at.set(k, i);
    of[i] = was ?? i;
  }
  return of;
}

/**
 * Which piece of the shape each corner belongs to, and how large that piece's own cells may be: a chair's leg, a rail or a
 * cord is thinner than a cell, and would be gone. A piece's surface over its length says how thick it is. `sheets`: a leaf is a
 * sheet, not a rod: it keeps its outline with far fewer corners across (for a shadow; its bend shows only in the light).
 */
function pieces(pos: ArrayLike<number>, n: number, index: ArrayLike<number> | null, count: number, cell: number, sheets = false): { of: Uint32Array; cells: Float32Array } {
  const up = weld(pos, n);
  const top = (i: number) => { while (up[i] !== i) { up[i] = up[up[i]!]!; i = up[i]!; } return i; };
  for (let i = 0; i + 2 < count; i += 3) {
    const a = top(index ? index[i]! : i), b = top(index ? index[i + 1]! : i + 1), c = top(index ? index[i + 2]! : i + 2), m = Math.min(a, b, c);
    up[a] = up[b] = up[c] = m;
  }
  const ids = new Map<number, number>(), of = new Uint32Array(n), box: number[] = [], area: number[] = [], way: number[] = [];
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    const r = top(i);
    let id = ids.get(r);
    if (id === undefined) { id = ids.size; ids.set(r, id); area.push(0); way.push(0, 0, 0); box.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity); }
    of[i] = id;
    for (let k = 0; k < 3; k++) { const v = pos[p + k]!, j = id * 6 + k; if (v < box[j]!) box[j] = v; if (v > box[j + 3]!) box[j + 3] = v; }
  }
  for (let i = 0; i + 2 < count; i += 3) {
    const a = (index ? index[i]! : i) * 3, b = (index ? index[i + 1]! : i + 1) * 3, c = (index ? index[i + 2]! : i + 2) * 3;
    const x = pos[b]! - pos[a]!, y = pos[b + 1]! - pos[a + 1]!, z = pos[b + 2]! - pos[a + 2]!, u = pos[c]! - pos[a]!, v = pos[c + 1]! - pos[a + 1]!, w = pos[c + 2]! - pos[a + 2]!;
    const id = of[a / 3]!, i0 = y * w - z * v, i1 = z * u - x * w, i2 = x * v - y * u;
    area[id]! += Math.hypot(i0, i1, i2) / 2;
    way[id * 3]! += i0 / 2; way[id * 3 + 1]! += i1 / 2; way[id * 3 + 2]! += i2 / 2;
  }
  // The sides of a closed shape look every way, and as much one way as the other; a sheet's look one way.
  const open = (i: number, s: number) => Math.hypot(way[i * 3]!, way[i * 3 + 1]!, way[i * 3 + 2]!) > 0.6 * s;
  return { of, cells: Float32Array.from(area, (s, i) => Math.max(1e-4, Math.min(cell, s / ((sheets && open(i, s) ? 2.2 : 6) * Math.max(1e-6, Math.hypot(box[i * 6 + 3]! - box[i * 6]!, box[i * 6 + 4]! - box[i * 6 + 1]!, box[i * 6 + 5]! - box[i * 6 + 2]!)))))) };
}

/** Which corners stand for which: for each, the one nearest the middle of those in its cell. `normals`: only those that face the same way are one. */
function gather(pos: ArrayLike<number>, n: number, index: ArrayLike<number> | null, count: number, cell: number, normals: ArrayLike<number> | null): Uint32Array {
  const part = pieces(pos, n, index, count, cell, !normals), cells = new Map<number, number>(), of = new Uint32Array(n), sum: number[] = [];
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    let side = 0;
    if (normals) {
      const x = normals[p]!, y = normals[p + 1]!, z = normals[p + 2]!, a = Math.abs(x), b = Math.abs(y), c = Math.abs(z);
      side = a >= b && a >= c ? (x < 0 ? 1 : 2) : b >= c ? (y < 0 ? 3 : 4) : z < 0 ? 5 : 6;
    }
    const id = part.of[i]!, e = part.cells[id]!, at = (v: number) => Math.floor(v / e) & 0x7ff;
    const k = (((id % 0x20000) * 8 + side) * 0x800 + at(pos[p]!)) * 0x400000 + at(pos[p + 1]!) * 0x800 + at(pos[p + 2]!);
    let c = cells.get(k);
    if (c === undefined) { c = cells.size; cells.set(k, c); sum.push(0, 0, 0, 0); }
    of[i] = c;
    const s = c * 4;
    sum[s]! += pos[p]!; sum[s + 1]! += pos[p + 1]!; sum[s + 2]! += pos[p + 2]!; sum[s + 3]!++;
  }
  const best = new Uint32Array(cells.size), near = new Float64Array(cells.size).fill(Infinity);
  for (let i = 0, p = 0; i < n; i++, p += 3) {
    const c = of[i]!, s = c * 4, m = sum[s + 3]!, d = (pos[p]! - sum[s]! / m) ** 2 + (pos[p + 1]! - sum[s + 1]! / m) ** 2 + (pos[p + 2]! - sum[s + 2]! / m) ** 2;
    if (d < near[c]!) { near[c] = d; best[c] = i; }
  }
  for (let i = 0; i < n; i++) of[i] = best[of[i]!]!;
  return of;
}

/** The triangles that still have a surface, each once. */
function left(of: Uint32Array, index: ArrayLike<number> | null, count: number): number[] {
  const out: number[] = [], seen = new Set<number>(), had = new Set<string>(), big = of.length > 100_000;
  for (let i = 0; i + 2 < count; i += 3) {
    let a = of[index ? index[i]! : i]!, b = of[index ? index[i + 1]! : i + 1]!, c = of[index ? index[i + 2]! : i + 2]!;
    if (a === b || b === c || a === c) continue;
    // Turned so that its lowest number comes first: the way it faces stays.
    while (a > b || a > c) [a, b, c] = [b, c, a];
    if (big) { const k = `${a},${b},${c}`; if (had.has(k)) continue; had.add(k); } else { const k = (a * 131072 + b) * 131072 + c; if (seen.has(k)) continue; seen.add(k); }
    out.push(a, b, c);
  }
  return out;
}

const plainArray = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined) =>
  a && !(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && !a.normalized && a.itemSize === 3 ? (a as THREE.BufferAttribute).array : null;

const made = new WeakMap<THREE.BufferGeometry, Map<number, THREE.BufferGeometry>>();
/** Whether `coarse` has its answer already. */
export const coarseReady = (g: THREE.BufferGeometry, cell: number) => !!made.get(g)?.has(cell);

/** The simpler shape, made once and thrown away with the first; `g` itself where there is nothing to win. */
export function coarse(g: THREE.BufferGeometry, cell: number): THREE.BufferGeometry {
  let has = made.get(g);
  const was = has?.get(cell);
  if (was) return was;
  const pos = plainArray(g.getAttribute('position')), nor = plainArray(g.getAttribute('normal')), n = g.index ? g.index.count : g.getAttribute('position')?.count ?? 0;
  let out = g;
  if (pos && nor && n >= LEAST * 3 && !g.groups.length && !Object.keys(g.morphAttributes).length && g.drawRange.start === 0 && g.drawRange.count === Infinity) {
    const ids = left(gather(pos, pos.length / 3, g.index?.array ?? null, n, cell, nor), g.index?.array ?? null, n);
    if (ids.length && ids.length < n * WORTH) {
      out = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(g.attributes)) out.setAttribute(k, a);
      out.setIndex(ids);
      if (!g.boundingSphere) g.computeBoundingSphere();
      out.boundingSphere = g.boundingSphere;
      out.boundingBox = g.boundingBox;
      g.addEventListener('dispose', () => { out.dispose(); made.delete(g); });
    }
  }
  if (!has) made.set(g, (has = new Map()));
  has.set(cell, out);
  return out;
}

/** Loose triangles (three corners each) for a shadow, simplified: only where they are counts. */
export function coarseLoose(pos: Float32Array, cell: number): Float32Array {
  const n = pos.length / 3;
  if (n < LEAST * 3) return pos;
  const ids = left(gather(pos, n, null, n, cell, null), null, n);
  if (ids.length >= n * WORTH) return pos;
  const out = new Float32Array(ids.length * 3);
  ids.forEach((v, i) => { out[i * 3] = pos[v * 3]!; out[i * 3 + 1] = pos[v * 3 + 1]!; out[i * 3 + 2] = pos[v * 3 + 2]!; });
  return out;
}

const loose = new WeakMap<THREE.BufferGeometry, Map<number, Float32Array>>();
/** A thing's triangles for a shadow, simplified, as a shape of loose triangles: worked out once for each shape and kept. */
export function coarseSolid(g: THREE.BufferGeometry, cell: number): THREE.BufferGeometry {
  let has = loose.get(g), pos = has?.get(cell);
  if (!pos) {
    const all = plainArray(g.getAttribute('position')), index = g.index?.array ?? null, n = index ? index.length : (all?.length ?? 0) / 3;
    if (!all || n < LEAST * 3) return g;
    const ids = left(gather(all, all.length / 3, index, n, cell, null), index, n);
    pos = new Float32Array(ids.length * 3);
    for (let i = 0; i < ids.length; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = all[ids[i]! * 3 + k]!;
    if (!has) loose.set(g, (has = new Map()));
    has.set(cell, pos);
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
}

/** Puts the simpler shapes in for one picture of the home from far away, and takes them out again right after it. */
export class FarShapes {
  private list: THREE.Mesh[] | null = null;
  private readonly swapped: [THREE.Mesh, THREE.BufferGeometry][] = [];

  /** `home`: what the furniture, the walls and the lamps are in. */
  constructor(private readonly home: THREE.Object3D, readonly cell: number) {}

  /** The plan or what stands in it changed. */
  reset() { this.list = null; }

  /** Whether a corner may move that far unseen: `tall` points of the picture, the home's middle `away` m from the camera. */
  far(camera: THREE.PerspectiveCamera, tall: number, away: number): boolean {
    return (this.cell * tall) / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(0.1, away)) < 1.7;
  }

  /** `fits`: which of them; all when not said. */
  on(fits: (m: THREE.Mesh) => boolean = () => true) {
    if (!this.list) {
      this.list = [];
      this.home.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && !(m as THREE.InstancedMesh).isInstancedMesh && !(m as THREE.SkinnedMesh).isSkinnedMesh && !m.userData.shadowOnly && !m.userData.outline && !m.userData.bpOwn) this.list!.push(m);
      });
    }
    const until = performance.now() + BUDGET_MS;
    for (const m of this.list) {
      const g = m.geometry;
      // What is cut open just now is another shape every moment. A few are made in a picture, the rest in the next ones.
      if (!m.visible || m.userData.whole || !fits(m) || (!coarseReady(g, this.cell) && performance.now() > until)) continue;
      const c = coarse(g, this.cell);
      if (c !== g) { this.swapped.push([m, g]); m.geometry = c; }
    }
  }

  off() { for (const [m, g] of this.swapped) m.geometry = g; this.swapped.length = 0; }
}
