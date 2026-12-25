/**
 * The light that bounces round in the home (docs/LIVE-SUN.md "Light that bounces"), followed with rays instead of guessed: how much
 * comes from which side at points a hand or two apart in every room. The floor sends its colour up a wall, a cupboard darkens the
 * corner beside it, a lit room shines in by an open door and is gone at the far wall.
 *
 * What a ray meets is kept (`Bounce`), so another lamp or another sky is only added up again. Only what bounced is in it: the
 * lamps', the windows' and the sun's own light is drawn with real shadows (still.ts). Pure: no graphics card, no page (it runs
 * in bounce.worker.ts).
 */
import { cast, type P3, type PhotoWorld, type RGB3 } from '../../lib/photo-rays';

/** A space of the home (plan-map.ts): its box on the plan, min x, min z, max x, max z. */
export type BounceHome = {
  world: PhotoWorld; boxes: readonly (readonly [number, number, number, number])[];
  /** Which space every spot is in, as plan-map.ts draws it: `cells` a side, four numbers a cell, the first is the space. */
  map: { box: readonly [number, number, number, number]; data: Uint8Array; cells: number };
};
/** How finely: points this far apart, m, and rays from each. */
export type Care = { step: number; rays: number };
export type BounceLamp = { at: P3; light: RGB3; /** How far it reaches, m (0: for ever). */ far: number; /** Only this way, within this angle: a spot. */ aim?: P3; cos?: number };
export type BouncePane = { at: P3; into: readonly [number, number]; w: number; h: number };
export type BounceLight = {
  lamps: BounceLamp[];
  /** A square metre of each window. */
  panes: RGB3;
  /** Toward the sun, and its light on what faces it. */
  sun: { to: P3; light: RGB3 } | null;
};
/** One space's points: the first of them, how far apart, how many along x, y, z. For each point twelve numbers: for red, green and blue how much there is, and which way it comes from. */
export type Grid = { lo: P3; step: P3; n: readonly [number, number, number]; data: Float32Array };

/** What a ray met: up to four spots of one small piece of a surface. */
type Patch = { at: P3[]; n: P3; albedo: RGB3; space: number; direct: [number, number, number] };

/** A piece of a surface, m. */
const PIECE = 0.3;
/** Clear of the walls, m. */
const CLEAR = 0.16;
/** How often it goes round. */
const TURNS = 4;
/** What furniture is taken for: wood and cloth of any colour. */
const THING: RGB3 = [0.45, 0.4, 0.34];

/** `count` ways, evenly spread all round. */
export function ways(count: number): P3[] {
  return Array.from({ length: count }, (_, i) => {
    const y = 1 - (2 * i + 1) / count, r = Math.sqrt(1 - y * y), a = i * 2.399963229728653;
    return [Math.cos(a) * r, y, Math.sin(a) * r] as const;
  });
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Bounce {
  readonly grids: Grid[];
  private readonly patches: Patch[] = [];
  /** For every point and every ray, the piece it met (-1: none), a space after another. */
  private readonly met: Int32Array[];
  /** Points inside a thing or a wall: they take what the points round them have. */
  private readonly dead: Uint8Array[];
  private readonly dirs: P3[];

  constructor(private readonly home: BounceHome, private readonly panes: readonly BouncePane[], care: Care) {
    this.dirs = ways(care.rays);
    const { world, boxes } = home, known = new Map<string, number>();
    this.grids = boxes.map(([x0, z0, x1, z1]) => {
      const lo: P3 = [x0 + CLEAR, 0.07, z0 + CLEAR], hi: P3 = [x1 - CLEAR, world.top - 0.07, z1 - CLEAR];
      const n = lo.map((v, i) => Math.max(2, Math.ceil((hi[i]! - v) / care.step) + 1)) as [number, number, number];
      return { lo, n, step: lo.map((v, i) => Math.max(1e-3, (hi[i]! - v) / (n[i]! - 1))) as unknown as P3, data: new Float32Array(n[0] * n[1] * n[2] * 12) };
    });
    this.met = this.grids.map((g) => new Int32Array(g.n[0] * g.n[1] * g.n[2] * care.rays).fill(-1));
    this.dead = this.grids.map((g) => new Uint8Array(g.n[0] * g.n[1] * g.n[2]));
    this.grids.forEach((g, s) => this.each(g, (p, k) => {
      if (this.at(p[0], p[2]) !== s || this.within(p)) { this.dead[s]![k] = 1; return; }
      this.dirs.forEach((d, r) => {
        const h = cast(world, p, d);
        if (h.what === 'out' || h.what === 'window') return;
        const q: P3 = [p[0] + d[0] * h.t + h.n[0] * 0.01, p[1] + d[1] * h.t + h.n[1] * 0.01, p[2] + d[2] * h.t + h.n[2] * 0.01];
        const key = `${h.what}${h.id}|${h.n.map((v) => Math.round(v * 9)).join()}|${q.map((v) => Math.floor(v / PIECE)).join()}`;
        let i = known.get(key);
        if (i === undefined) {
          i = this.patches.push({ at: [], n: h.n, albedo: h.what === 'thing' ? THING : h.albedo, space: this.at(q[0] + h.n[0] * 0.15, q[2] + h.n[2] * 0.15), direct: [0, 0, 0] }) - 1;
          known.set(key, i);
        }
        const { at } = this.patches[i]!;
        if (at.length < 4 && !at.some((a) => Math.hypot(a[0] - q[0], a[1] - q[1], a[2] - q[2]) < PIECE / 4)) at.push(q);
        this.met[s]![k * this.dirs.length + r] = i;
      });
    }));
  }

  private each(g: Grid, fn: (p: P3, k: number) => void) {
    const [nx, ny, nz] = g.n;
    for (let j = 0, k = 0; j < ny; j++) for (let l = 0; l < nz; l++) for (let i = 0; i < nx; i++, k++) fn([g.lo[0] + i * g.step[0], g.lo[1] + j * g.step[1], g.lo[2] + l * g.step[2]], k);
  }

  private at(x: number, z: number): number {
    const { box, data, cells } = this.home.map, i = Math.floor(((x - box[0]) / (box[2] - box[0])) * cells), j = Math.floor(((z - box[1]) / (box[3] - box[1])) * cells);
    if (!(i >= 0 && j >= 0 && i < cells && j < cells)) return -1;
    const s = data[(j * cells + i) * 4]!;
    return s < this.home.boxes.length ? s : -1;
  }

  /** Inside something solid. */
  private within([x, y, z]: P3) {
    return this.home.world.blocks.some((b) => {
      const px = x - b.x, pz = z - b.z, u = px * b.ax[0] + pz * b.ax[1];
      if (y < b.y0 || y > b.y1 || Math.abs(u) > b.hw || Math.abs(px * b.az[0] + pz * b.az[1]) > b.hd) return false;
      return !b.holes?.some((h) => !h.glass && u > h.from && u < h.to && y > h.y0 && y < h.y1);
    });
  }

  private clear(a: P3, d: P3, len: number, spare: number) { return cast(this.home.world, a, d, len).t >= len - spare; }

  /** The lamps', the windows' and the sun's own light on one spot of a surface, as the shaders work it out (shaders.ts ltPane, three's getDistanceAttenuation). */
  private lit(p: P3, n: P3, light: BounceLight, out: [number, number, number]) {
    for (const l of light.lamps) {
      const v = [l.at[0] - p[0], l.at[1] - p[1], l.at[2] - p[2]] as const, d2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2], len = Math.sqrt(d2) || 1e-3, d: P3 = [v[0] / len, v[1] / len, v[2] / len];
      const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
      if (c <= 0 || (l.far > 0 && len > l.far)) continue;
      if (l.aim && -(d[0] * l.aim[0] + d[1] * l.aim[1] + d[2] * l.aim[2]) < (l.cos ?? 0)) continue;
      // (A lamp is as large as its shade: right beside it there is no end to how bright it is.)
      const k = (c / (d2 + 0.03)) * (l.far > 0 ? Math.max(0, 1 - (len / l.far) ** 4) ** 2 : 1);
      if (Math.max(...l.light) * k < 1e-5 || !this.clear(p, d, len, 0.22)) continue;
      for (let q = 0; q < 3; q++) out[q]! += l.light[q]! * k;
    }
    if (Math.max(...light.panes) > 0) for (const w of this.panes) for (let i = 0; i < 4; i++) {
      const u = (i % 2 ? 0.25 : -0.25) * w.w, y = w.at[1] + (i > 1 ? 0.25 : -0.25) * w.h;
      const v = [w.at[0] - w.into[1] * u - p[0], y - p[1], w.at[2] + w.into[0] * u - p[2]] as const, d2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2], len = Math.sqrt(d2) || 1e-3, d: P3 = [v[0] / len, v[1] / len, v[2] / len];
      const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2], side = -(d[0] * w.into[0] + d[2] * w.into[1]);
      if (c <= 0 || side <= 0.02 || !this.clear(p, d, len, 0.05)) continue;
      const k = ((w.w * w.h) / 4) * c * side * smooth(0.1, 0.34, side) * (0.95 + 0.6 * d[1]) / (d2 + 0.12);
      if (k > 0) for (let q = 0; q < 3; q++) out[q]! += light.panes[q]! * k;
    }
    const s = light.sun, c = s ? s.to[0] * n[0] + s.to[1] * n[1] + s.to[2] * n[2] : 0;
    if (s && c > 0) {
      const what = cast(this.home.world, p, s.to).what;
      if (what === 'window' || what === 'out') for (let q = 0; q < 3; q++) out[q]! += s.light[q]! * c;
    }
  }

  /** What comes from all sides at a spot that faces `n`, over pi: what a white surface there would show. */
  look(s: number, p: P3, n: P3, out: [number, number, number]) {
    const g = this.grids[s];
    out[0] = out[1] = out[2] = 0;
    if (!g) return out;
    const f = [0, 1, 2].map((i) => Math.min(g.n[i]! - 1, Math.max(0, (p[i]! - g.lo[i]!) / g.step[i]!))), o = f.map((v, i) => Math.min(g.n[i]! - 2, Math.floor(v)));
    const sum = new Float64Array(12);
    for (let c = 0; c < 8; c++) {
      const a = c & 1, b = (c >> 1) & 1, e = c >> 2, w = [a, b, e].reduce((m, v, i) => m * (v ? f[i]! - o[i]! : 1 - f[i]! + o[i]!), 1);
      const k = (((o[1]! + b) * g.n[2] + o[2]! + e) * g.n[0] + o[0]! + a) * 12;
      if (w > 0) for (let q = 0; q < 12; q++) sum[q]! += w * g.data[k + q]!;
    }
    for (let q = 0; q < 3; q++) out[q] = faced(sum[q * 4]!, sum[q * 4 + 1]!, sum[q * 4 + 2]!, sum[q * 4 + 3]!, n);
    return out;
  }

  /** All of it for this light, into `grids`. */
  light(light: BounceLight): Grid[] {
    const one: [number, number, number] = [0, 0, 0], R = this.dirs.length;
    for (const p of this.patches) {
      p.direct = [0, 0, 0];
      for (const a of p.at) this.lit(a, p.n, light, p.direct);
      for (let q = 0; q < 3; q++) p.direct[q]! /= p.at.length * Math.PI;
    }
    for (const g of this.grids) g.data.fill(0);
    const sent = new Float32Array(this.patches.length * 3);
    for (let turn = 0; turn < TURNS; turn++) {
      // What each piece sends back: its own light, and what came round so far.
      this.patches.forEach((p, i) => {
        this.look(p.space, p.at[0]!, p.n, one);
        for (let q = 0; q < 3; q++) sent[i * 3 + q] = p.albedo[q]! * (p.direct[q]! + one[q]!);
      });
      this.grids.forEach((g, s) => {
        const met = this.met[s]!, dead = this.dead[s]!, { data } = g;
        for (let k = 0; k < dead.length; k++) {
          if (dead[k]) continue;
          const sum = new Float64Array(12);
          for (let r = 0; r < R; r++) {
            const i = met[k * R + r]!;
            if (i < 0) continue;
            const d = this.dirs[r]!;
            for (let q = 0; q < 3; q++) { const v = sent[i * 3 + q]!; sum[q * 4]! += v; sum[q * 4 + 1]! += v * d[0]; sum[q * 4 + 2]! += v * d[1]; sum[q * 4 + 3]! += v * d[2]; }
          }
          for (let q = 0; q < 12; q++) data[k * 12 + q] = sum[q]! / R;
        }
        spread(g, dead);
      });
    }
    this.grids.forEach((g) => soften(g));
    return this.grids;
  }
}

/** The light on a surface that faces `n`, from how much there is and which way it comes from: never below nothing (shaders.ts `ltBaked` does the same). */
export function faced(a: number, x: number, y: number, z: number, n: P3): number {
  if (a <= 0) return 0;
  const t = (x * n[0] + y * n[1] + z * n[2]) / a, v2 = (x * x + y * y + z * z) / (a * a);
  return (a * (1 + t) * (1 + t)) / (1 + v2 / 3);
}

/** Points inside things take the middle of those round them that are not, further in with every turn. */
function spread(g: Grid, dead: Uint8Array) {
  const [nx, ny, nz] = g.n, open = dead.slice(), near = [-1, 1, -nx, nx, -nx * nz, nx * nz];
  for (let turn = 0; turn < Math.max(nx, ny, nz); turn++) {
    const now: number[] = [];
    for (let j = 0, k = 0; j < ny; j++) for (let l = 0; l < nz; l++) for (let i = 0; i < nx; i++, k++) {
      if (!open[k]) continue;
      const has = [i > 0, i < nx - 1, l > 0, l < nz - 1, j > 0, j < ny - 1];
      let c = 0;
      for (let e = 0; e < 6; e++) if (has[e] && !open[k + near[e]!]) { if (!c) g.data.fill(0, k * 12, k * 12 + 12); c++; for (let q = 0; q < 12; q++) g.data[k * 12 + q]! += g.data[(k + near[e]!) * 12 + q]!; }
      if (c) { for (let q = 0; q < 12; q++) g.data[k * 12 + q]! /= c; now.push(k); }
    }
    if (!now.length) return;
    for (const k of now) open[k] = 0;
  }
}

/** A little of the points beside it into each: few rays leave no blotch. Within one space, so nothing gets through a wall. */
function soften(g: Grid) {
  const [nx, ny, nz] = g.n, n = [nx, nz, ny], by = [1, nx, nx * nz];
  for (let axis = 0; axis < 3; axis++) {
    const was = g.data.slice(), s = by[axis]!, m = n[axis]!;
    for (let k = 0; k < nx * ny * nz; k++) {
      const i = Math.floor(k / s) % m, a = i > 0 ? k - s : k, b = i < m - 1 ? k + s : k;
      for (let q = 0; q < 12; q++) g.data[k * 12 + q] = 0.5 * was[k * 12 + q]! + 0.25 * (was[a * 12 + q]! + was[b * 12 + q]!);
    }
  }
}

/** One picture for the graphics card: `width` x `height` points of four half numbers. */
export type Packed = { width: number; height: number; data: Uint16Array };
export const PACK_W = 512;

const f32 = new Float32Array(1), i32 = new Int32Array(f32.buffer);
/** A number as the graphics card's half of one. */
export function half(v: number): number {
  f32[0] = v;
  const x = i32[0]!, sign = (x >> 16) & 0x8000, e = ((x >> 23) & 0xff) - 112;
  if (e <= 0) return sign;
  if (e >= 31) return sign | 0x7bff;
  return Math.min(sign | 0x7bff, (sign | (e << 10) | ((x >> 13) & 0x3ff)) + ((x >> 12) & 1));
}

/**
 * The points as shares of the middle of their own space, colour by colour: how strong a room's light is altogether stays with home-light.ts.
 * First row: two points a space: where its first point stands (x, z) and one over how far apart they are; how many (x, z), and where they are kept.
 * Then the spaces, each layer beside the last, red over green over blue.
 */
export function pack(grids: readonly Grid[], even = 0.04): Packed {
  let x = 0, row = 1, high = 0;
  const at = grids.map(({ n: [nx, ny, nz] }) => {
    const w = nx * ny;
    if (x + w > PACK_W) { x = 0; row += high; high = 0; }
    const here = [x, row] as const;
    x += w; high = Math.max(high, nz * 3);
    return here;
  });
  const height = row + high, data = new Uint16Array(PACK_W * height * 4), put = (u: number, v: number, c: ArrayLike<number>) => { for (let q = 0; q < 4; q++) data[(v * PACK_W + u) * 4 + q] = half(c[q]!); };
  // A little that is the same everywhere: a room that hardly any light reaches is dark all over, not black with one bright corner.
  const mean = grids.map((g) => [0, 1, 2].map((q) => { let s = 0; for (let k = q * 4; k < g.data.length; k += 12) s += g.data[k]!; return s / (g.data.length / 12); }));
  const most = Math.max(1e-9, ...mean.flat());
  grids.forEach((g, s) => {
    const [nx, ny, nz] = g.n, [u, v] = at[s]!, fits = nx * ny <= PACK_W;
    put(s * 2, 0, [g.lo[0], g.lo[2], 1 / g.step[0], 1 / g.step[2]]);
    put(s * 2 + 1, 0, [fits ? nx : 0, nz, u, v]);
    if (!fits) return;
    for (let q = 0; q < 3; q++) {
      const e = even * most + 0.1 * mean[s]![q]!, k = 1 / (mean[s]![q]! + e);
      for (let j = 0, o = q * 4; j < ny; j++) for (let l = 0; l < nz; l++) for (let i = 0; i < nx; i++, o += 12) {
        const d = g.data;
        put(u + j * nx + i, v + q * nz + l, [(d[o]! + e) * k, d[o + 1]! * k, d[o + 2]! * k, d[o + 3]! * k]);
      }
    }
  });
  return { width: PACK_W, height, data };
}
