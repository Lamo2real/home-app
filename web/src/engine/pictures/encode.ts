/**
 * Pictures for the graphics card in a quarter or an eighth of the memory (docs/MATERIALS.md "Graphics memory"): the
 * card's own block formats, written here, off the page's own time (squeeze.worker.ts). Pure: arrays in, arrays out.
 *
 * - BC1 (computers) and ETC1, which every ETC2 card reads (phones), for colours: half a byte a point.
 * - BC5 (computers) for two numbers a point, one byte; phones keep those as they are, two bytes.
 */
export type Level = { data: Uint8Array; width: number; height: number };

const LIN = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const SRGB = Uint8Array.from({ length: 4097 }, (_, i) => { const v = i / 4096; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });

/** Half as wide and high, as the card makes its smaller copies: colours are mixed as light. */
export function halved(p: Level, colour: boolean): Level {
  const { width: w, height: h, data } = p, W = Math.max(1, w >> 1), H = Math.max(1, h >> 1), out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const y0 = Math.min(h - 1, y * 2), y1 = Math.min(h - 1, y * 2 + 1), x0 = Math.min(w - 1, x * 2), x1 = Math.min(w - 1, x * 2 + 1);
    const a = (y0 * w + x0) * 4, b = (y0 * w + x1) * 4, c = (y1 * w + x0) * 4, d = (y1 * w + x1) * 4, o = (y * W + x) * 4;
    for (let q = 0; q < 3; q++) out[o + q] = colour
      ? SRGB[Math.round((LIN[data[a + q]!]! + LIN[data[b + q]!]! + LIN[data[c + q]!]! + LIN[data[d + q]!]!) * 1024)]!
      : (data[a + q]! + data[b + q]! + data[c + q]! + data[d + q]! + 2) >> 2;
    out[o + 3] = 255;
  }
  return { data: out, width: W, height: H };
}

/** The picture and all its smaller copies, down to one point. */
export function pyramid(p: Level, colour: boolean): Level[] {
  const all = [p];
  for (let l = p; l.width > 1 || l.height > 1;) all.push(l = halved(l, colour));
  return all;
}

const px = new Float32Array(48);
/** One block of 4 x 4 points; past the edge the last ones again. */
function take(p: Level, bx: number, by: number) {
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const s = (Math.min(p.height - 1, by * 4 + y) * p.width + Math.min(p.width - 1, bx * 4 + x)) * 4, o = (y * 4 + x) * 3;
    px[o] = p.data[s]!; px[o + 1] = p.data[s + 1]!; px[o + 2] = p.data[s + 2]!;
  }
}
function blocks(p: Level, bytes: number, one: (out: Uint8Array, at: number) => void): Level {
  const bw = Math.ceil(p.width / 4), bh = Math.ceil(p.height / 4), data = new Uint8Array(bw * bh * bytes);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { take(p, x, y); one(data, (y * bw + x) * bytes); }
  return { data, width: p.width, height: p.height };
}
const within = (v: number, top: number) => (v < 0 ? 0 : v > top ? top : v);

// ---------- BC1 ----------

const pick = new Uint8Array(16), ends = new Float32Array(6), pal = new Float32Array(12), five = (v: number) => Math.round(within(v, 255) * 31 / 255), six = (v: number) => Math.round(within(v, 255) * 63 / 255);
/** The two ends as the block holds them; `pal` is what the card makes of them. */
function endsOf(): [number, number] {
  const c = [0, 0];
  for (let e = 0; e < 2; e++) {
    const r = five(ends[e * 3]!), g = six(ends[e * 3 + 1]!), b = five(ends[e * 3 + 2]!);
    c[e] = (r << 11) | (g << 5) | b;
  }
  if (c[0]! < c[1]!) c.reverse();
  for (let e = 0; e < 2; e++) { pal[e * 3] = ((c[e]! >> 11) * 255) / 31; pal[e * 3 + 1] = (((c[e]! >> 5) & 63) * 255) / 63; pal[e * 3 + 2] = ((c[e]! & 31) * 255) / 31; }
  for (let q = 0; q < 3; q++) { pal[6 + q] = (2 * pal[q]! + pal[3 + q]!) / 3; pal[9 + q] = (pal[q]! + 2 * pal[3 + q]!) / 3; }
  return c as [number, number];
}
function choose(): number {
  let sum = 0;
  for (let i = 0; i < 16; i++) {
    let best = 1e9;
    for (let k = 0; k < 4; k++) {
      const r = px[i * 3]! - pal[k * 3]!, g = px[i * 3 + 1]! - pal[k * 3 + 1]!, b = px[i * 3 + 2]! - pal[k * 3 + 2]!, e = r * r + 2 * g * g + b * b;
      if (e < best) { best = e; pick[i] = k; }
    }
    sum += best;
  }
  return sum;
}
const SHARE = [1, 0, 2 / 3, 1 / 3];
function bc1(out: Uint8Array, at: number) {
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < 48; i += 3) { mr += px[i]!; mg += px[i + 1]!; mb += px[i + 2]!; }
  mr /= 16; mg /= 16; mb /= 16;
  let rr = 0, rg = 0, rb = 0, gg = 0, gb = 0, bb = 0;
  for (let i = 0; i < 48; i += 3) { const r = px[i]! - mr, g = px[i + 1]! - mg, b = px[i + 2]! - mb; rr += r * r; rg += r * g; rb += r * b; gg += g * g; gb += g * b; bb += b * b; }
  // The way the block's colours spread the most.
  let x = 1, y = 1, z = 1;
  for (let i = 0; i < 4; i++) {
    const a = rr * x + rg * y + rb * z, b = rg * x + gg * y + gb * z, c = rb * x + gb * y + bb * z, n = Math.hypot(a, b, c);
    if (n < 1e-6) break;
    x = a / n; y = b / n; z = c / n;
  }
  const n = Math.hypot(x, y, z); x /= n; y /= n; z /= n;
  let lo = 1e9, hi = -1e9;
  for (let i = 0; i < 48; i += 3) { const t = (px[i]! - mr) * x + (px[i + 1]! - mg) * y + (px[i + 2]! - mb) * z; if (t < lo) lo = t; if (t > hi) hi = t; }
  ends.set([mr + hi * x, mg + hi * y, mb + hi * z, mr + lo * x, mg + lo * y, mb + lo * z]);
  let c = endsOf(), err = choose(), kept = pick.slice();
  // Once more with the ends that suit those choices best.
  for (let turn = 0; turn < 2 && err > 0; turn++) {
    let aa = 0, ab = 0, b2 = 0;
    const A = [0, 0, 0], B = [0, 0, 0];
    for (let i = 0; i < 16; i++) {
      const a = SHARE[pick[i]!]!, b = 1 - a;
      aa += a * a; ab += a * b; b2 += b * b;
      for (let q = 0; q < 3; q++) { A[q]! += a * px[i * 3 + q]!; B[q]! += b * px[i * 3 + q]!; }
    }
    const det = aa * b2 - ab * ab;
    if (Math.abs(det) < 1e-6) break;
    for (let q = 0; q < 3; q++) { ends[q] = (A[q]! * b2 - B[q]! * ab) / det; ends[3 + q] = (B[q]! * aa - A[q]! * ab) / det; }
    const c2 = endsOf(), e2 = choose();
    if (e2 >= err) break;
    c = c2; err = e2; kept = pick.slice();
  }
  out[at] = c[0] & 255; out[at + 1] = c[0] >> 8; out[at + 2] = c[1] & 255; out[at + 3] = c[1] >> 8;
  // Two ends alike: every point takes the first (the others would mean "see-through").
  for (let r = 0; r < 4; r++) out[at + 4 + r] = c[0] === c[1] ? 0 : kept[r * 4]! | (kept[r * 4 + 1]! << 2) | (kept[r * 4 + 2]! << 4) | (kept[r * 4 + 3]! << 6);
}

// ---------- BC5: two numbers, each in 8 steps between a block's highest and lowest ----------

function bc4(out: Uint8Array, at: number, q: number) {
  let lo = 255, hi = 0;
  for (let i = q; i < 48; i += 3) { const v = px[i]!; if (v < lo) lo = v; if (v > hi) hi = v; }
  out[at] = hi; out[at + 1] = lo;
  if (hi === lo) return;
  let bits = 0, have = 0, o = at + 2;
  for (let i = q; i < 48; i += 3) {
    const step = Math.round(((hi - px[i]!) * 7) / (hi - lo));
    bits |= (step === 0 ? 0 : step === 7 ? 1 : step + 1) << have;
    have += 3;
    while (have >= 8) { out[o++] = bits & 255; bits >>= 8; have -= 8; }
  }
}

// ---------- ETC1 ----------

const TABLE = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]] as const;
const HALVES = [0, 1].map((flip) => [0, 1].map((h) => Array.from({ length: 16 }, (_, i) => i).filter((i) => (flip ? i >> 3 : (i & 3) >> 1) === h)));
const off = new Float32Array(8);
type Side = { table: number; hi: number; lo: number; err: number };
/** The best steps of light for one half of a block round its colour. */
function side(at: readonly number[], r: number, g: number, b: number): Side {
  let most = 0, own = 0;
  for (let k = 0; k < 8; k++) {
    const i = at[k]! * 3, x = px[i]! - r, y = px[i + 1]! - g, z = px[i + 2]! - b, d = (x + y + z) / 3;
    off[k] = d; most = Math.max(most, Math.abs(d)); own += x * x + y * y + z * z - 3 * d * d;
  }
  const best: Side = { table: 0, hi: 0, lo: 0, err: 1e12 };
  for (let t = 0; t < 8; t++) {
    const [a, c] = TABLE[t]!, mid = (a + c) / 2;
    if (t && a > most) break;
    let err = own, hi = 0, lo = 0;
    for (let k = 0; k < 8; k++) {
      const d = off[k]!, m = Math.abs(d), far = m > mid, e = m - (far ? c : a), i = at[k]!, bit = ((i & 3) << 2) | (i >> 2);
      err += 3 * e * e;
      if (d < 0) hi |= 1 << bit;
      if (far) lo |= 1 << bit;
    }
    if (err < best.err) { best.table = t; best.hi = hi; best.lo = lo; best.err = err; }
  }
  return best;
}
const x5 = (v: number) => (v << 3) | (v >> 2), x4 = (v: number) => v * 17;
function etc1(out: Uint8Array, at: number) {
  let least = 1e12;
  for (let flip = 0; flip < 2; flip++) {
    const mean = HALVES[flip]!.map((h) => [0, 1, 2].map((q) => h.reduce((s, i) => s + px[i * 3 + q]!, 0) / 8));
    const f = mean.map((m) => m.map(five)), near = f[0]!.every((v, q) => f[1]![q]! - v >= -4 && f[1]![q]! - v <= 3);
    const c = near ? f : mean.map((m) => m.map((v) => Math.round(v / 17))), wide = near ? x5 : x4;
    const s = c.map((v, h) => side(HALVES[flip]![h]!, wide(v[0]!), wide(v[1]!), wide(v[2]!))), err = s[0]!.err + s[1]!.err;
    if (err >= least) continue;
    least = err;
    for (let q = 0; q < 3; q++) out[at + q] = near ? (c[0]![q]! << 3) | ((c[1]![q]! - c[0]![q]!) & 7) : (c[0]![q]! << 4) | c[1]![q]!;
    out[at + 3] = (s[0]!.table << 5) | (s[1]!.table << 2) | (near ? 2 : 0) | flip;
    const hi = s[0]!.hi | s[1]!.hi, lo = s[0]!.lo | s[1]!.lo;
    out[at + 4] = hi >> 8; out[at + 5] = hi & 255; out[at + 6] = lo >> 8; out[at + 7] = lo & 255;
  }
}

export type Way = 'bc1' | 'bc5' | 'etc' | 'rg';
export const ENCODE: Record<Way, (p: Level) => Level> = {
  bc1: (p) => blocks(p, 8, bc1),
  bc5: (p) => blocks(p, 16, (out, at) => { bc4(out, at, 0); bc4(out, at + 8, 1); }),
  etc: (p) => blocks(p, 8, etc1),
  rg: (p) => { const n = p.width * p.height, data = new Uint8Array(n * 2); for (let i = 0; i < n; i++) { data[i * 2] = p.data[i * 4]!; data[i * 2 + 1] = p.data[i * 4 + 1]!; } return { data, width: p.width, height: p.height }; },
};

/**
 * What a picture is: 'colour'; 'two' when two of its numbers say it all (a relief, whose third follows from them, or one
 * with nothing in the third; a relief that was smoothed until it is no longer one step long is not); null when it needs all it has (it is see-through somewhere, or its three numbers differ).
 */
export function sortOf(p: Level, colour: boolean): 'colour' | 'two' | null {
  const { data } = p;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return null;
  if (colour) return 'colour';
  let none = true, unit = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 2]! > 1) none = false;
    if (i % 116 === 0) { n++; const l = Math.hypot(data[i]! - 127.5, data[i + 1]! - 127.5, data[i + 2]! - 127.5) / 127.5; if (l > 0.85 && l < 1.15 && data[i + 2]! > 127) unit++; }
  }
  return none || unit > n * 0.93 ? 'two' : null;
}
