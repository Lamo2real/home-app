/**
 * The floor pictures of the Plan's picture look, worked out pixel by pixel (docs/LAYOUT-EDITOR.md
 * "The picture look", drawing UI-PLAN-002 FLOORS): oak boards with soft grain inside each board,
 * tiles and stone slabs with their own tones and a darker grout, carpet with a nap, and the woven
 * field of a rug. Pure: each returns RGBA bytes that ui/plan/textures.ts and ui/plan/lightmap.ts put
 * on a canvas once per floor and density, so vitest covers it and nothing runs per frame. Every
 * picture repeats without a seam. No light is painted in (no glints or sweeps): only the material.
 */
import { plankLayout, seeded, TILE_M } from './plan-look';

export type RGB = readonly [number, number, number];
export type Pixels = { w: number; h: number; data: Uint8ClampedArray };

/** Pale natural oak (not honey) and the darker late wood of its grain. Boards differ by about 5 %. */
export const OAK: RGB = [222, 191, 152];
const OAK_LATE: RGB = [170, 136, 100];
/** How far apart, in lightness, two boards can be (sheet FLOORS: ≤ 5 %). */
export const BOARD_SPREAD = 0.05;

/** A wrapping grid of random values, sampled smoothly: soft noise that tiles (x, y in grid cells). */
function lattice(cx: number, cy: number, rnd: () => number) {
  const g = new Float32Array(cx * cy);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const x0 = ((xi % cx) + cx) % cx, x1 = (x0 + 1) % cx, y0 = ((yi % cy) + cy) % cy, y1 = (y0 + 1) % cy;
    const a = g[y0 * cx + x0]!, b = g[y0 * cx + x1]!, c = g[y1 * cx + x0]!, d = g[y1 * cx + x1]!;
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

/** White noise for one pixel, -0.5..0.5, the same every time. */
function hash(x: number, y: number, seed: number): number {
  let t = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y + seed * 7919, 0x165667b1);
  t = Math.imul(t ^ (t >>> 15), 0x85ebca6b);
  t ^= t >>> 13;
  return ((t >>> 0) / 4294967296) - 0.5;
}

const put = (d: Uint8ClampedArray, i: number, r: number, g: number, b: number) => { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; };

/**
 * One repeat of the oak floor, `w` × `h` pixels (TILE_M.wood). Each board: one tone, long soft grain
 * lines that wave along it (now and then an arch, as on flat-sawn oak, or a small knot), fine fibres,
 * and a faint bevel at its edges and ends.
 */
export function woodPixels(w: number, h: number): Pixels {
  const T = TILE_M.wood, kx = w / T.w, ky = h / T.h;
  const data = new Uint8ClampedArray(w * h * 4);
  const groove = Math.max(1, Math.round(0.0015 * kx));
  const fib = new Float32Array(4096);
  { const r = seeded(77); for (let i = 0; i < fib.length; i++) fib[i] = r() - 0.5; }
  plankLayout().forEach((p, idx) => {
    const rnd = seeded(500 + idx * 13);
    const tone = 1 + (rnd() - 0.5) * BOARD_SPREAD * 0.8 + p.jitter * BOARD_SPREAD * 0.1;
    const warm = (rnd() - 0.5) * 0.012;
    const x0 = Math.round(p.x * kx), L = Math.round((p.x + p.w) * kx) - x0;
    const y0 = Math.round(p.y * ky), H = Math.round((p.y + p.h) * ky) - y0;
    if (L <= 0 || H <= 0) return;
    const lines = 4 + rnd() * 6;
    const lam1 = L * (0.5 + rnd() * 1.2), a1 = 0.08 + rnd() * 0.3, ph1 = rnd() * 6.283;
    const lam2 = L * (0.12 + rnd() * 0.18), a2 = 0.02 + rnd() * 0.06, ph2 = rnd() * 6.283;
    const arch = rnd() < 0.4 ? { c: L * (0.15 + rnd() * 0.7), r: L * (0.2 + rnd() * 0.3), a: 1.2 + rnd() * 2, v: 0.3 + rnd() * 0.4 } : null;
    const knot = rnd() < 0.08 ? { u: L * (0.15 + rnd() * 0.7), v: 0.3 + rnd() * 0.4, r: H * (0.08 + rnd() * 0.08) } : null;
    const strength = 0.16 + rnd() * 0.18;
    const fOff = Math.floor(rnd() * 4096);
    const slow = lattice(9, 3, rnd), streak = lattice(5, 14, rnd), fibre = lattice(10, 46, rnd);
    const warp = new Float32Array(L), fade = new Float32Array(L), archW = new Float32Array(L);
    for (let u = 0; u < L; u++) {
      warp[u] = a1 * Math.sin((6.283 * u) / lam1 + ph1) + a2 * Math.sin((6.283 * u) / lam2 + ph2);
      fade[u] = 0.55 + 0.9 * slow((u / L) * 9, 0.5);
      if (arch) { const d = (u - arch.c) / arch.r; archW[u] = Math.abs(d) < 1.6 ? Math.exp(-d * d * 1.4) : 0; }
    }
    const fibStep = Math.max(6, 0.03 * kx);
    for (let y = 0; y < H; y++) {
      const v = (y + 0.5) / H;
      const row = ((y0 + y) % h) * w;
      const fy = fOff + y * 131;
      const edge = y < groove ? 0.84 : y === groove ? 1.02 : y === H - 1 ? 0.96 : 1;
      const lowV = slow(0, v * 3) - 0.5;
      for (let u = 0; u < L; u++) {
        let ph = v * lines + warp[u]!;
        if (arch) { const dv = (v - arch.v) * 2.2; ph += archW[u]! * arch.a * Math.max(0, 1 - dv * dv); }
        let knotK = 0;
        if (knot) {
          const du = (u - knot.u) / (knot.r * 1.7), dv = ((v - knot.v) * H) / knot.r, d = Math.sqrt(du * du + dv * dv);
          if (d < 4) ph += (4 - d) * 0.35 * Math.sign(dv || 1);
          if (d < 1) knotK = (1 - d) * 0.6;
        }
        const s = 0.5 + 0.5 * Math.cos(6.283 * ph);
        const s2 = s * s, s4 = s2 * s2 * 0.35 + s2 * 0.4 + s * 0.25;
        const fu = u / fibStep, i0 = Math.floor(fu), t = fu - i0;
        const f = fib[(fy + i0 * 7) & 4095]! * (1 - t) + fib[(fy + i0 * 7 + 7) & 4095]! * t;
        let k = tone * (1 + f * 0.05 + (0.5 + 0.5 * Math.cos(2.03 * ph + 1) - 0.5) * 0.03 + lowV * 0.02 + (slow((u / L) * 9, v * 3) - 0.5) * 0.02 + (streak((u / L) * 5, v * 14) - 0.5) * 0.12 + (fibre((u / L) * 10 + warp[u]! * 0.3, v * 46) - 0.5) * 0.07);
        k *= edge * (u < groove ? 0.85 : u === groove ? 1.02 : u === L - 1 ? 0.96 : 1);
        const m = Math.min(1, s4 * strength * fade[u]! + knotK);
        const r = (OAK[0] * (1 - m) + OAK_LATE[0] * m) * k * (1 + warm);
        const g = (OAK[1] * (1 - m) + OAK_LATE[1] * m) * k;
        const b = (OAK[2] * (1 - m) + OAK_LATE[2] * m) * k * (1 - warm);
        put(data, (row + ((x0 + u) % w + w) % w) * 4, r, g, b);
      }
    }
  });
  return { w, h, data };
}

/**
 * One repeat of square tiles (`veins` false) or stone slabs (`veins` true): each tile its own tone
 * with a soft mottle and fine speckle, a narrow chamfer and a grout line about 25 % darker, at
 * least 2 pixels wide. Slabs get the soft bands and small pits of limestone, running on across them like one stone cut up.
 */
export function tilePixels(w: number, h: number, repeatM: number, size: number, base: RGB, seed: number, veins: boolean): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  const rnd = seeded(seed);
  const n = Math.max(1, Math.round(repeatM / size)), sx = w / n, sy = h / n, k = w / repeatM;
  const half = Math.max(1, Math.round(0.0016 * k));
  const tones = Array.from({ length: n * n }, () => [1 + (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.012] as const);
  const mottle = lattice(n * 5, n * 5, rnd), vein = lattice(n * 2, n * 2, rnd), fine = lattice(n * 18, n * 18, rnd);
  const grout = base.map((c) => c * 0.74) as unknown as RGB;
  for (let y = 0; y < h; y++) {
    const j = Math.min(n - 1, Math.floor(y / sy)), ty = y + 0.5 - j * sy, dy = Math.min(ty, sy - ty);
    for (let x = 0; x < w; x++) {
      const i = Math.min(n - 1, Math.floor(x / sx)), tx = x + 0.5 - i * sx, dx = Math.min(tx, sx - tx);
      const d = Math.min(dx, dy), o = (y * w + x) * 4;
      const noise = hash(x, y, seed);
      if (d < half) {
        const q = 1 + noise * 0.06;
        put(data, o, grout[0] * q, grout[1] * q, grout[2] * q);
        continue;
      }
      const [tk, hue] = tones[j * n + i]!;
      const gx = (x / w) * n, gy = (y / h) * n;
      let q = tk * (1 + (mottle(gx * 5, gy * 5) - 0.5) * 0.05 + (fine(gx * 18, gy * 18) - 0.5) * 0.025 + noise * 0.03);
      // A narrow chamfer: the tile's edge a little darker where it drops to the grout.
      if (d < half + 1.5) q *= 0.94 + 0.04 * (d - half) / 1.5;
      let r = base[0] * q * (1 + hue), g = base[1] * q, b = base[2] * q * (1 - hue);
      if (veins) {
        // Limestone: soft bands that lie one way through the stone, and a small pit now and then.
        const band = (vein(gx * 2, gy * 6) - 0.5) * 0.08;
        const pit = noise > 0.497 ? 0.12 : 0;
        r *= 1 + band - pit; g *= 1 + band - pit; b *= 1 + band * 1.1 - pit;
      }
      put(data, o, r, g, b);
    }
  }
  return { w, h, data };
}

/** One repeat of carpet: a warm greige pile, each tuft a little lighter or darker, with soft shading where the pile lies. */
export function carpetPixels(w: number, h: number, base: RGB = [203, 187, 168]): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  const rnd = seeded(5);
  const tuft = lattice(160, 160, rnd), lie = lattice(5, 5, rnd), mid = lattice(28, 28, rnd);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x / w, gy = y / h;
      const t = tuft(gx * 160, gy * 160) - 0.5;
      const q = 1 + t * 0.12 + (mid(gx * 28, gy * 28) - 0.5) * 0.05 + (lie(gx * 5, gy * 5) - 0.5) * 0.05 + hash(x, y, 5) * 0.07;
      put(data, (y * w + x) * 4, base[0] * q, base[1] * q, base[2] * q);
    }
  }
  return { w, h, data };
}

/** The rug's colours: cream field, sage and deep green blocks (the --plan-rug-* tokens). */
export const RUG: { field: RGB; sage: RGB; green: RGB } = { field: [234, 226, 211], sage: [168, 176, 152], green: [104, 118, 94] };

/**
 * One square repeat of the rug's woven field, `n` pixels: a soft two-tone check of blocks on cream,
 * every edge a little ragged as knots are, and the weave over all of it (weft rows, warp threads,
 * fibres), so it reads as a rug and not as printed squares. The repeat holds 4 × 4 cells of 20 cm.
 */
export function rugPixels(n: number): Pixels {
  const data = new Uint8ClampedArray(n * n * 4);
  const rnd = seeded(41);
  const rag = lattice(24, 24, rnd), heather = lattice(12, 12, rnd);
  const cells = 4, c = n / cells;
  const soft = Math.max(1, n / 160);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const gx = x / n, gy = y / n;
      const j = Math.floor(y / c), i = Math.floor(x / c);
      let col: RGB = RUG.field;
      let m = 0;
      if ((i + j) % 2 === 0) {
        // A block in the cell (inset 10 % across, 18 % down), its edge moved a little by the knots.
        const lx = x - i * c, ly = y - j * c;
        const jit = (rag(gx * 24, gy * 24) - 0.5) * soft * 1.2;
        const dx = Math.min(lx - c * 0.1, c * 0.9 - lx), dy = Math.min(ly - c * 0.18, c * 0.82 - ly);
        const d = Math.min(dx, dy) + jit;
        m = Math.max(0, Math.min(1, d / soft + 0.5));
        col = (i / 2 + j) % 2 < 1 ? RUG.green : RUG.sage;
      }
      const weft = (y % 3 === 0 ? -0.035 : y % 3 === 1 ? 0.02 : 0.01), warp = x % 2 ? 0.015 : -0.015;
      const q = 1 + weft + warp + hash(x, y, 41) * 0.08 + (heather(gx * 12, gy * 12) - 0.5) * 0.05;
      const r = (RUG.field[0] * (1 - m) + col[0] * m) * q, g = (RUG.field[1] * (1 - m) + col[1] * m) * q, b = (RUG.field[2] * (1 - m) + col[2] * m) * q;
      put(data, (y * n + x) * 4, r, g, b);
    }
  }
  return { w: n, h: n, data };
}

/** Mean lightness (0..255) of a box of pixels: for tests. */
export function meanLightness(p: Pixels, x0: number, y0: number, x1: number, y1: number): number {
  let s = 0, c = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * p.w + x) * 4; s += (p.data[o]! + p.data[o + 1]! + p.data[o + 2]!) / 3; c++; }
  return c ? s / c : 0;
}
