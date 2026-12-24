/**
 * The few shapes everything code-built is made of, and `Kit`, which puts a piece together and draws each of its
 * materials once (docs/MATERIALS.md "Made by code"). Pictures are laid on in real size as a shape is made (uv.ts).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { plainOf, use } from './library';
import { M } from './palette';
import { metresOf, metreUv } from './uv';

export const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Builders subtract fixed amounts from the item's size, so very small items must not go negative. */
const least = (n: number) => Math.max(n, 0.004);

/**
 * A box with its edges rounded over `r`, in `steps` per side of each edge: light runs softly round it, for a tenth of
 * the corners three's own rounded box has. `r` 0: a plain box.
 */
export function roundBox(w: number, h: number, d: number, r = 0.004, steps = 1): THREE.BufferGeometry {
  const W = least(w), H = least(h), D = least(d);
  r = Math.min(r, W / 2 - 1e-3, H / 2 - 1e-3, D / 2 - 1e-3);
  if (!(r > 1e-4)) return new THREE.BoxGeometry(W, H, D);
  const half = [W / 2, H / 2, D / 2] as const, pos: number[] = [], nor: number[] = [], index: number[] = [];
  /** Where the lines of a side lie: close together at both ends, for the round, and one step over the flat middle. */
  const lines = (e: number) => {
    const out: number[] = [];
    for (let i = 0; i <= steps; i++) out.push(-e + r * (1 - Math.tan(((steps - i) / steps) * (Math.PI / 4))));
    return [...out, ...out.map((v) => -v).reverse()];
  };
  for (const axis of [0, 1, 2] as const) for (const side of [-1, 1]) {
    const a = (axis + 1) % 3, b = (axis + 2) % 3, la = lines(half[a]!), lb = lines(half[b]!), base = pos.length / 3;
    for (const vb of lb) for (const va of la) {
      const p = [0, 0, 0];
      p[axis] = side * half[axis]!; p[a] = va; p[b] = vb;
      const inner = p.map((v, k) => Math.max(-half[k]! + r, Math.min(half[k]! - r, v)));
      const n = p.map((v, k) => v - inner[k]!), l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
      for (let k = 0; k < 3; k++) { nor.push(n[k]! / l); pos.push(inner[k]! + (n[k]! / l) * r); }
    }
    const N = la.length;
    for (let j = 0; j < lb.length - 1; j++) for (let i = 0; i < N - 1; i++) {
      const q = base + j * N + i;
      if (side > 0) index.push(q, q + 1, q + N + 1, q, q + N + 1, q + N);
      else index.push(q, q + N + 1, q + 1, q, q + N, q + N + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(index);
  return g;
}

/**
 * Every corner has a colour and a place on the picture, needed or not: one kind of corner for the whole home, so the
 * graphics card has one thing to get ready for it (docs/MATERIALS.md "One shader").
 */
export function complete(geo: THREE.BufferGeometry, mat: THREE.Material, colour = '#ffffff'): THREE.BufferGeometry {
  if (!(mat as THREE.MeshStandardMaterial).vertexColors) return geo;
  if (!geo.getAttribute('color')) paint(geo, colour);
  if (!geo.getAttribute('uv')) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
  return geo;
}

/** The same shape seen from behind too, as corners of its own: cloth and leaves then need no shader of their own. */
export function bothSides(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), n = geo.getAttribute('position').count;
  for (const [name, a] of Object.entries(geo.attributes) as [string, THREE.BufferAttribute][]) {
    const was = a.array as Float32Array, all = new Float32Array(was.length * 2);
    all.set(was);
    all.set(name === 'normal' ? was.map((v) => -v) : was, was.length);
    g.setAttribute(name, new THREE.BufferAttribute(all, a.itemSize));
  }
  const front = geo.index ? [...geo.index.array] : Array.from({ length: n }, (_, i) => i), all = [...front];
  for (let i = 0; i < front.length; i += 3) all.push(front[i]! + n, front[i + 2]! + n, front[i + 1]! + n);
  g.setIndex(all);
  g.userData = { ...geo.userData };
  geo.dispose();
  return g;
}

/** One mesh of a shape, its picture laid on in metres (`at`: where the shape stands, so neighbours carry on). */
export function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, cast = true, at?: readonly [number, number, number]): THREE.Mesh {
  const metres = metresOf(mat);
  if (metres) metreUv(geo, metres, at);
  // These read what they are made of from their place on a picture: all of this shape is white paint.
  else if (mat === M.trim || mat === M.gloss) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.getAttribute('position').count * 2), 2));
  complete(geo, mat);
  use(mat);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

const ink = new THREE.Color();
/** Colours every corner of a shape. */
export function paint(geo: THREE.BufferGeometry, colour: string): THREE.BufferGeometry {
  ink.set(colour);
  const n = geo.getAttribute('position').count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = ink.r; c[i * 3 + 1] = ink.g; c[i * 3 + 2] = ink.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

/** A seeded random number generator (Lehmer): the same furniture looks the same on every build. */
export function seeded(seed: number) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
}

/** A rounded box whose bottom sits at y. */
export function block(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, r = 0.03, steps = r > 0.02 ? 3 : 1) {
  const m = mesh(roundBox(w, h, d, r, steps), mat);
  m.position.set(x, y + h / 2, z);
  return m;
}

/** Marks something that only dresses the home: it is never picked, never counted in its size, never in the way. */
export function dressing<T extends THREE.Object3D>(o: T): T {
  o.traverse((c) => { c.raycast = () => {}; c.userData.decor = true; c.userData.dressing = true; });
  return o;
}

type Vec = readonly [number, number, number];

/**
 * Puts a piece together out of shapes; everything of one material becomes one mesh (one draw), and so does everything
 * without a picture, whatever it is made of (library.ts `plain`).
 */
export class Kit {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly quiet = new Set<THREE.Material>();
  private readonly plain = new Set<THREE.Material>();
  private details: Kit | null = null;
  /** What is added now belongs to this door that stands open (1, 2, ...; 0: to none): walking, it can go on its own (walk-open.ts). */
  leaf = 0;
  /** Shifts the picture from part to part, so two boards never show the same grain. */
  private n = 0;
  /** What is added now belongs to whatever stands at this place along the wall, and is never cut (walk-open.ts `cutPiece`). */
  with: number | null = null;
  /** `whole`: the tour shows the piece as one box, so its details need no meshes of their own. */
  constructor(seed = 0, private readonly whole = false) { this.n = seed % 97; }

  /** Legs, doors, handles: meshes of their own, that the tour's outlines leave out as thin (engine/blueprint.ts `isThin`). */
  get detail(): Kit { return this.whole ? this : (this.details ??= new Kit(this.n + 31)); }

  /**
   * A shape already where it belongs. `colour`: for the materials that take it from their corners. With `userData.laid`
   * its picture is laid by where it stands, so tiles carry on from one part to the next.
   */
  add(mat: THREE.Material, geo: THREE.BufferGeometry, colour?: string): this {
    if (this.leaf) geo.userData.leaf = this.leaf;
    const metres = metresOf(mat);
    this.n++;
    if (metres && !plainOf(mat)) metreUv(geo, metres, geo.userData.laid ? [0, 0, 0] : [this.n * 0.377, this.n * 0.213, this.n * 0.591]);
    else geo.deleteAttribute('uv');
    const p = plainOf(mat);
    complete(geo, mat, colour ?? p?.colour);
    if (p) {
      const uv = geo.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, p.at, 0.5);
      this.plain.add(mat);
      mat = M.trim;
    }
    if (this.with !== null) geo.userData.with = this.with;
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, (list = []));
    list.push(geo);
    return this;
  }

  /** A box by its size, its foot's middle at (x, y, z), its edges rounded over `r`. */
  box(mat: THREE.Material, w: number, h: number, d: number, x = 0, y = 0, z = 0, r = 0.003, colour?: string, steps = 1): this {
    return this.add(mat, roundBox(w, h, d, r, steps).translate(x, y + least(h) / 2, z), colour);
  }

  /** An upright round post, from `y` up `h`; `r1` its top when that differs. */
  post(mat: THREE.Material, r: number, h: number, x = 0, y = 0, z = 0, r1 = r, segments = 14, colour?: string): this {
    return this.add(mat, new THREE.CylinderGeometry(r1, r, least(h), segments).translate(x, y + least(h) / 2, z), colour);
  }

  /** A round bar from one point to another. */
  bar(mat: THREE.Material, a: Vec, b: Vec, r: number, segments = 8, colour?: string): this {
    const from = new THREE.Vector3(...a), to = new THREE.Vector3(...b), dir = to.clone().sub(from), len = Math.max(1e-3, dir.length());
    const g = new THREE.CylinderGeometry(r, r, len, segments);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
    return this.add(mat, g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), colour);
  }

  /** A round pipe through points. */
  pipe(mat: THREE.Material, points: Vec[], r: number, segments = 8, colour?: string): this {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.25);
    return this.add(mat, new THREE.TubeGeometry(curve, points.length * 5, r, segments), colour);
  }

  /** Something turned on a lathe: [radius, height] from bottom to top. */
  turned(mat: THREE.Material, profile: [number, number][], x = 0, y = 0, z = 0, segments = 24, colour?: string): this {
    return this.add(mat, new THREE.LatheGeometry(profile.map(([r, v]) => new THREE.Vector2(Math.max(r, 1e-4), v)), segments).translate(x, y, z), colour);
  }

  /** These parts throw no shadow of their own (thin, or lying flat on something). */
  noShadow(...mats: THREE.Material[]): this {
    for (const m of mats) this.quiet.add(m);
    return this;
  }

  get empty() { return this.parts.size === 0 && !this.details; }

  /** The meshes, one per material, in a group (a new one, or yours). */
  build(into: THREE.Group = new THREE.Group()): THREE.Group {
    const plain = [...this.plain];
    for (const [kind, list] of this.parts) {
      const mat = kind === M.trim && plain.some((m) => plainOf(m)!.shiny) ? M.gloss : kind;
      use(mat);
      const mixed = list.some((g) => !g.index) && list.some((g) => g.index);
      const same = mixed ? list.map((g) => (g.index ? g.toNonIndexed() : g)) : list;
      const sizes = new Map(same.map((g) => [g, g.index?.count ?? g.getAttribute('position').count]));
      const geo = same.length === 1 ? same[0]! : mergeGeometries(same)!;
      if (same.length > 1 || mixed) for (const g of new Set([...list, ...same])) if (g !== geo) g.dispose();
      const m = new THREE.Mesh(geo, mat);
      // Where each part begins, for a wall that is cut while you walk (walk-open.ts `cutPiece`).
      if (same.length > 1) { let at = 0; geo.userData = { ...geo.userData, parts: same.map((g) => { const was = at; at += sizes.get(g)!; return was; }), with: list.map((g) => (g.userData.with as number | undefined) ?? null) }; }
      const leaves = same.map((g) => (g.userData.leaf as number | undefined) ?? 0);
      if (leaves.some(Boolean) && same.length > 1) geo.userData = { ...geo.userData, leaves };
      m.castShadow = kind === M.trim ? plain.some((q) => !this.quiet.has(q)) : !this.quiet.has(mat);
      m.receiveShadow = true;
      into.add(m);
    }
    this.parts.clear();
    this.plain.clear();
    if (this.details) {
      const from = into.children.length;
      this.details.build(into);
      for (const m of into.children.slice(from)) m.userData.bpThin = true;
    }
    return into;
  }
}
