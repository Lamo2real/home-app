/**
 * Puts folds in the jeans of the person you walk with, takes every painted cloud of light and wear out of his clothes, and gives his
 * skin its tone and his hair a soft end at the nape and the forehead (docs/WALK.md "The figure"):
 *   node web/scripts/person-folds.mjs person-6.bin person-10.bin [side of the new picture, px]
 *
 * Cloth that hangs on a leg is creased behind the knee, dragged from the seat to the thigh, twisted down the calf and piled
 * up on the shoe. Each fold here is a ridge at a place on the leg. They go three ways into the file: the corners of the
 * mesh move out with them, so the leg has no ruled edge; a picture like the sweater's says how deep the cloth lies (red) and
 * how it leans (green, blue), so the room's light draws them. Light and shade come from the room, never from the picture: what the
 * cloth's own picture has is what cloth has, uneven threads, and dye rubbed off where denim rubs (thigh, knee, seat, the backs of
 * its creases). All made by code.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const [input, output, side = '1024'] = process.argv.slice(2), SIDE = +side;
/** The file's own measure: 1 is this many metres, and its middle is so high over the floor. */
const M = 0.9;
const file = gunzipSync(readFileSync(input)), length = file.readUInt32LE(12), gltf = JSON.parse(file.subarray(20, 20 + length)), bin = Buffer.from(file.subarray(28 + length));
const mesh = gltf.meshes.find((m) => m.name === 'jeans').primitives[0], material = gltf.materials[mesh.material];
const at = (accessor) => { const a = gltf.accessors[accessor], v = gltf.bufferViews[a.bufferView]; return { from: (v.byteOffset ?? 0) + (a.byteOffset ?? 0), stride: v.byteStride, count: a.count, type: a.componentType }; };
const pos = at(mesh.attributes.POSITION), nor = at(mesh.attributes.NORMAL), tex = at(mesh.attributes.TEXCOORD_0), ids = at(mesh.indices);
const P = [], N = [], T = [], I = [];
const { offset, scale } = material.normalTexture.extensions.KHR_texture_transform;
for (let i = 0; i < pos.count; i++) {
  const p = pos.from + i * (pos.stride ?? 6), n = nor.from + i * (nor.stride ?? 3), t = tex.from + i * (tex.stride ?? 4);
  P.push([0, 2, 4].map((k) => (bin.readInt16LE(p + k) / 32767) * M));
  N.push([0, 1, 2].map((k) => bin.readInt8(n + k) / 127));
  T.push([0, 2].map((k) => (bin.readUInt16LE(t + k) / 65535) * scale[k / 2] + offset[k / 2]));
}
for (let i = 0; i < ids.count; i++) I.push(ids.type === 5125 ? bin.readUInt32LE(ids.from + i * 4) : bin.readUInt16LE(ids.from + i * 2));

// ---- where a point is on its leg: how far round it (0 in front, pi behind, out to the side of its own leg first) and how high over the floor ----
const SLABS = 24, axis = [0, 1].map(() => Array.from({ length: SLABS }, () => [0, 0, 0]));
const slab = (y) => Math.min(SLABS - 1.001, Math.max(0, (y / 0.95) * SLABS));
for (const [x, y, z] of P) { const s = axis[+(x < 0)][Math.floor(slab(y + M))]; s[0] += x; s[1] += z; s[2]++; }
for (const leg of axis) for (const s of leg) if (s[2]) { s[0] /= s[2]; s[1] /= s[2]; }
const onLeg = ([x, y, z]) => {
  const leg = +(x < 0), up = y + M, s = slab(up - 0.95 / SLABS / 2), i = Math.floor(s), a = axis[leg][i], b = axis[leg][Math.min(SLABS - 1, i + 1)], k = s - i;
  const [cx, cz] = b[2] && a[2] ? [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] : a;
  return { leg, up, round: Math.atan2((x - cx) * (leg ? -1 : 1), z - cz) };
};

// ---- the folds ----
let seed = 11;
const any = (from, to) => { seed = (seed * 16807) % 2147483647; return from + ((to - from) * seed) / 2147483647; };
/** A ridge round the leg: its middle, how far it goes to each side (radians), how much higher its outer end is, how it sags, how high and wide it is, m. */
const FOLDS = [0, 1].map(() => [
  // from the seat, dragged out and down
  ...[0.755, 0.715, 0.672].map((up) => ({ mid: Math.PI + any(-0.5, 0.1), half: any(0.85, 1.2), up: up + any(-0.008, 0.008), rise: any(-0.05, -0.02), sag: any(-0.016, -0.006), high: any(0.0032, 0.005), wide: any(0.011, 0.016) })),
  // behind the knee, one across the other
  ...[0.575, 0.54, 0.51, 0.478, 0.445].map((up, i) => ({ mid: Math.PI + any(-0.45, 0.45), half: any(0.7, 1.25), up: up + any(-0.006, 0.006), rise: (i % 2 ? 1 : -1) * any(0.015, 0.045), sag: any(-0.012, 0.012), high: any(0.0042, 0.0066), wide: any(0.0085, 0.012) })),
  // twisted down the calf
  ...[0.36, 0.29, 0.235].map((up, i) => ({ mid: Math.PI + any(-0.8, 0.8), half: any(1, 1.5), up, rise: [1, 0.35, 0.8][i] * any(0.05, 0.1), sag: any(-0.02, 0.02), high: any(0.003, 0.0046), wide: any(0.013, 0.018) })),
  // piled up on the shoe, all the way round
  ...[0.168, 0.13, 0.095, 0.064].flatMap((up, i) => [0, 1].map((k) => ({ mid: Math.PI * k + any(-0.6, 0.6), half: any(1.3, 2.1), up: up + any(-0.009, 0.009), rise: any(-0.028, 0.028), sag: any(-0.014, 0.014), high: any(0.0048, 0.0074) - i * 0.0004, wide: any(0.0095, 0.013) }))),
  // in front: at the hip and over the knee
  ...[0.8, 0.765, 0.735].map((up) => ({ mid: any(-0.5, 0.1), half: any(0.6, 0.9), up, rise: any(0.02, 0.05), sag: any(-0.01, 0), high: any(0.0025, 0.004), wide: any(0.009, 0.012) })),
  ...[0.56, 0.47].map((up) => ({ mid: any(-0.4, 0.4), half: any(0.8, 1.2), up, rise: any(-0.03, 0.03), sag: any(-0.02, 0.02), high: any(0.0025, 0.004), wide: any(0.011, 0.015) })),
]);
// (Whole numbers of waves round the leg: it closes behind.)
const wave = (x, y, k) => Math.sin(x * 2 + k) * Math.sin(y * 31 + 1.7 * k + 1.3 * Math.sin(x + k)) + 0.6 * Math.sin(x * 5 + y * 23 + 2.4 * k);
/** How far the cloth stands out here, m. */
const height = (p) => {
  const { leg, up, round } = onLeg(p);
  let h = 0.0009 * wave(round, up, leg * 3 + 1);
  for (const f of FOLDS[leg]) {
    let d = round - f.mid;
    d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
    const t = d / f.half;
    if (Math.abs(t) >= 1) continue;
    const taper = Math.cos((t * Math.PI) / 2) ** 0.8, line = f.up + f.rise * t + f.sag * Math.cos((t * Math.PI) / 2) + 0.004 * Math.sin(round * 3 + f.up * 90);
    const off = (up - line) / (f.wide * (0.55 + 0.45 * taper));
    if (Math.abs(off) > 4) continue;
    // Its under side is steeper, with a crease below it.
    h += f.high * taper * (Math.exp(-off * off * (off < 0 ? 1.7 : 0.8)) - 0.55 * Math.exp(-((off + 1.55) ** 2) * 2.2));
  }
  return h * Math.min(1, Math.max(0, (0.86 - up) / 0.1)) * Math.min(1, Math.max(0, (up - 0.03) / 0.02));
};

// ---- where the dye has gone ----
const bell = (v, mid, wide) => Math.exp(-(((v - mid) / wide) ** 2));
/** How much of the indigo is rubbed off here, 0..1: long and soft down the front of the thigh to the knee, fainter behind, and on the back of each crease. */
const worn = (p, h) => {
  const { up, round } = onLeg(p), front = bell(round, 0.1, 0.75), behind = bell(Math.PI - Math.abs(round), 0, 0.8);
  const long = front * (0.75 * bell(up, 0.64, 0.13) + 0.55 * bell(up, 0.48, 0.06) + 0.2 * bell(up, 0.3, 0.12)) + behind * (0.5 * bell(up, 0.79, 0.06) + 0.34 * bell(up, 0.63, 0.1) + 0.3 * bell(up, 0.32, 0.13)) + 0.3 * bell(up, 0.03, 0.025);
  return Math.min(1, long + 0.3 * Math.max(0, Math.min(1, (h - 0.0008) / 0.005))) * Math.min(1, Math.max(0, (0.87 - up) / 0.04));
};

// ---- the picture: every point of it is somewhere on the jeans ----
const lie = new Float32Array(SIDE * SIDE), lean = new Float32Array(SIDE * SIDE * 2), known = new Uint8Array(SIDE * SIDE), wear = new Float32Array(SIDE * SIDE);
const add = (a, b, k) => a.map((v, i) => v + b[i] * k), sub = (a, b) => a.map((v, i) => v - b[i]), unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
for (let i = 0; i < I.length; i += 3) {
  const tri = I.slice(i, i + 3), [a, b, c] = tri.map((k) => P[k]), [s, t, u] = tri.map((k) => T[k].map((v) => v * SIDE));
  const e1 = sub(t, s), e2 = sub(u, s), area = e1[0] * e2[1] - e1[1] * e2[0];
  if (Math.abs(area) < 1e-6) continue;
  const p1 = sub(b, a), p2 = sub(c, a), right = unit(p1.map((v, k) => (v * e2[1] - p2[k] * e1[1]) / area)), down = unit(p1.map((v, k) => (p2[k] * e1[0] - v * e2[0]) / area)), e = 0.0008;
  const lo = [0, 1].map((k) => Math.max(0, Math.floor(Math.min(s[k], t[k], u[k])) - 1)), hi = [0, 1].map((k) => Math.min(SIDE - 1, Math.ceil(Math.max(s[k], t[k], u[k])) + 1));
  for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
    const q = [x + 0.5 - s[0], y + 0.5 - s[1]], m = (q[0] * e2[1] - q[1] * e2[0]) / area, n = (e1[0] * q[1] - e1[1] * q[0]) / area, o = y * SIDE + x, inside = m >= 0 && n >= 0 && m + n <= 1;
    if (known[o] === 2 || (!inside && (known[o] || Math.min(m, n, 1 - m - n) < -0.6))) continue;
    const p = add(add(a, p1, m), p2, n), h = height(p);
    lie[o] = h; wear[o] = worn(p, h); lean[o * 2] = (height(add(p, right, e)) - h) / e; lean[o * 2 + 1] = (height(add(p, down, e)) - h) / e;
    known[o] = inside ? 2 : 1;
  }
}
const folds = Buffer.alloc(SIDE * SIDE * 4, 255);
for (let o = 0; o < SIDE * SIDE; o++) {
  const byte = (v) => Math.round(128 + 127 * Math.max(-1, Math.min(1, v)));
  folds.set([known[o] ? Math.round(255 * Math.max(0.1, Math.min(1, 0.84 + 0.16 * Math.tanh(lie[o] / 0.0025) + Math.min(0, lie[o]) * 90))) : 214, byte(known[o] ? lean[o * 2] : 0), byte(known[o] ? lean[o * 2 + 1] : 0)], o * 4);
}

// ---- the corners go out with them ----
for (let i = 0; i < pos.count; i++) {
  const h = Math.max(-0.0005, height(P[i])), p = pos.from + i * (pos.stride ?? 6);
  P[i].forEach((v, k) => bin.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(((v + N[i][k] * h) / M) * 32767))), p + k * 2));
}
const box = gltf.accessors[mesh.attributes.POSITION], all = [0, 1, 2].map((k) => Array.from({ length: pos.count }, (_, i) => bin.readInt16LE(pos.from + i * (pos.stride ?? 6) + k * 2)));
box.min = all.map((v) => Math.min(...v)); box.max = all.map((v) => Math.max(...v));

// ---- his sweater hangs in soft rolls over its hem ----
// The corners of the cloth over the ribs lay in creases that went into each other: from behind it looked like a tear. They are
// smoothed until it is one soft roll, and the rest of his back and chest a little; what is sewn to the ribs, and the sleeves, stay.
{
  const wool = gltf.meshes.find((m) => m.name === 'sweater').primitives[0], p = at(wool.attributes.POSITION), n = at(wool.attributes.NORMAL), t = at(wool.indices);
  const has = Array.from({ length: p.count }, (_, i) => [0, 2, 4].map((k) => (bin.readInt16LE(p.from + i * (p.stride ?? 6) + k) / 32767) * M)), one = new Map(), of = has.map((v) => { const key = v.map((x) => Math.round(x * 5e3)).join(); if (!one.has(key)) one.set(key, one.size); return one.get(key); });
  let where = []; has.forEach((v, i) => { where[of[i]] = v; });
  const by = where.map(() => new Set()), edges = new Map(), tris = [];
  for (let i = 0; i < t.count; i += 3) {
    const q = [0, 1, 2].map((k) => of[t.type === 5125 ? bin.readUInt32LE(t.from + (i + k) * 4) : bin.readUInt16LE(t.from + (i + k) * 2)]);
    if (new Set(q).size < 3) continue;
    tris.push(q);
    for (const [a, b] of [[q[0], q[1]], [q[1], q[2]], [q[2], q[0]]]) { by[a].add(b); by[b].add(a); const e = a < b ? `${a},${b}` : `${b},${a}`; edges.set(e, (edges.get(e) ?? 0) + 1); }
  }
  const sewn = new Set([...edges].filter(([, many]) => many === 1).flatMap(([e]) => e.split(',').map(Number))), ramp = (v, a, b) => { const k = Math.max(0, Math.min(1, (v - a) / (b - a))); return k * k * (3 - 2 * k); };
  const start = where.map((v) => [...v]), much = where.map(([x, y], i) => (1 - ramp(Math.abs(x), 0.2, 0.24)) * (sewn.has(i) ? 0 : 0.25 + 0.75 * (1 - ramp(y + M, 1.12, 1.2))));
  const faces = () => { const out = where.map(() => [0, 0, 0]); for (const [a, b, c] of tris) { const u = sub(where[b], where[a]), v = sub(where[c], where[a]), w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; for (const k of [a, b, c]) out[k] = add(out[k], w, 1); } return out.map(unit); };
  // Each corner goes where the cloth round it, laid out flat as it was knitted, would have it: so no stitch is pulled.
  const uv = at(wool.attributes.TEXCOORD_0), flat = has.map((_, i) => [0, 1].map((k) => bin.readUInt16LE(uv.from + i * (uv.stride ?? 4) + k * 2) / 65535)), WIDE = 0.019, to = where.map(() => [0, 0, 0, 0]);
  has.forEach((v, i) => {
    if (!much[of[i]]) return;
    let w0 = 0, wu = 0, wv = 0, uu = 0, vv = 0, uw = 0; const s = [0, 0, 0], su = [0, 0, 0], sv = [0, 0, 0];
    flat.forEach(([a, b], j) => {
      const u = a - flat[i][0], h = b - flat[i][1], d = (u * u + h * h) / (WIDE * WIDE);
      if (d > 9 || Math.hypot(...sub(has[j], v)) > 0.14) return;
      const w = Math.exp(-d / 2); w0 += w; wu += w * u; wv += w * h; uu += w * u * u; vv += w * h * h; uw += w * u * h;
      for (const k of [0, 1, 2]) { s[k] += w * has[j][k]; su[k] += w * u * has[j][k]; sv[k] += w * h * has[j][k]; }
    });
    // The middle of the plane that fits them best.
    const A = uu * vv - uw * uw, B = uw * wv - wu * vv, C = wu * uw - uu * wv, det = w0 * A + wu * B + wv * C;
    const mid = Math.abs(det) > 1e-12 * w0 ** 3 ? s.map((x, k) => (x * A + su[k] * B + sv[k] * C) / det) : v;
    mid.forEach((x, k) => { to[of[i]][k] += x; }); to[of[i]][3]++;
  });
  where = where.map((v, i) => (to[i][3] ? v.map((x, k) => x + (to[i][k] / to[i][3] - x) * much[i]) : v));
  const lean = faces();
  let far = 0;
  for (let i = 0; i < p.count; i++) {
    const o = of[i], k = Math.min(1, much[o] * 1.6 + (sewn.has(o) && where[o][1] + M < 1.15 ? 0.7 : 0));
    where[o].forEach((v, c) => bin.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round((v / M) * 32767))), p.from + i * (p.stride ?? 6) + c * 2));
    far = Math.max(far, Math.hypot(...sub(where[o], start[o])));
    const was = [0, 1, 2].map((c) => bin.readInt8(n.from + i * (n.stride ?? 3) + c) / 127), s = was[0] * lean[o][0] + was[1] * lean[o][1] + was[2] * lean[o][2] < 0 && k < 1 ? -1 : 1;
    unit(was.map((v, c) => v * (1 - k) + s * lean[o][c] * k)).forEach((v, c) => bin.writeInt8(Math.round(v * 127), n.from + i * (n.stride ?? 3) + c));
  }
  console.log('sweater: corners', where.length, 'sewn', sewn.size, 'moved at most', far.toFixed(3), 'm');
}

// ---- the shade painted on the corners goes: `pits` in person.ts works it out from how he stands ----
const PAINT = { jeans: 0.18, sweater: 0.4, rib: 0.55 };
for (const m of gltf.meshes) for (const p of m.primitives) {
  const left = PAINT[gltf.materials[p.material].name];
  if (left === undefined) continue;
  const c = at(p.attributes.COLOR_0);
  for (let i = 0; i < c.count; i++) for (const k of [0, 1, 2]) { const o = c.from + i * (c.stride ?? 4) + k; bin.writeUInt8(Math.round(255 - (255 - bin.readUInt8(o)) * left), o); }
}

// ---- the hair painted on his nape ends softly ----
// The hair that is painted on his skin, under the locks, ended in a row of dark teeth. Which points of his skin's picture are how far up the nape:
const skin = gltf.meshes.find((m) => m.name === 'skin').primitives[0], flesh = gltf.materials[skin.material], FACE = 1024, nape = new Float32Array(FACE * FACE);
{
  const p = at(skin.attributes.POSITION), t = at(skin.attributes.TEXCOORD_0), n = at(skin.indices), tr = flesh.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform;
  const place = (i) => [0, 2, 4].map((k) => bin.readInt16LE(p.from + i * (p.stride ?? 6) + k) / 32767), on = (i) => [0, 1].map((k) => ((bin.readUInt16LE(t.from + i * (t.stride ?? 4) + k * 2) / 65535) * tr.scale[k] + tr.offset[k]) * FACE);
  const soft = (v, from, to) => { const k = Math.max(0, Math.min(1, (v - from) / (to - from))); return k * k * (3 - 2 * k); };
  for (let i = 0; i < n.count; i += 3) {
    const tri = [0, 1, 2].map((k) => (n.type === 5125 ? bin.readUInt32LE(n.from + (i + k) * 4) : bin.readUInt16LE(n.from + (i + k) * 2))), [a, b, c] = tri.map(place);
    if (Math.min(a[1], b[1], c[1]) > 0.85 || Math.max(a[1], b[1], c[1]) < 0.7 || Math.min(a[2], b[2], c[2]) > 0.02) continue;
    const [s, u, w] = tri.map(on), e1 = sub(u, s), e2 = sub(w, s), area = e1[0] * e2[1] - e1[1] * e2[0];
    if (Math.abs(area) < 1e-6) continue;
    for (let y = Math.floor(Math.min(s[1], u[1], w[1])) - 5; y <= Math.max(s[1], u[1], w[1]) + 5; y++) for (let x = Math.floor(Math.min(s[0], u[0], w[0])) - 5; x <= Math.max(s[0], u[0], w[0]) + 5; x++) {
      if (x < 0 || y < 0 || x >= FACE || y >= FACE) continue;
      const q = [x + 0.5 - s[0], y + 0.5 - s[1]], m = (q[0] * e2[1] - q[1] * e2[0]) / area, o = (e1[0] * q[1] - e1[1] * q[0]) / area, r = 1 - m - o, edge = 5 / Math.sqrt(Math.abs(area));
      if (Math.min(m, o, r) < -edge) continue;
      const up = a[1] * r + b[1] * m + c[1] * o, back = a[2] * r + b[2] * m + c[2] * o;
      nape[y * FACE + x] = Math.max(nape[y * FACE + x], (1 - soft(up, 0.79, 0.838)) * (1 - soft(back, -0.03, 0.02)));
    }
  }
}

// ---- packed again, its pictures by a browser ----
const viewOf = (texture) => { const t = gltf.textures[texture]; return gltf.images[t.extensions?.EXT_texture_webp?.source ?? t.source].bufferView; };
const bytes = gltf.bufferViews.map((v) => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)), blue = viewOf(material.pbrMetallicRoughness.baseColorTexture.index), face = viewOf(flesh.pbrMetallicRoughness.baseColorTexture.index);
const sweater = gltf.materials.find((m) => m.name === 'sweater'), wool = viewOf(sweater.pbrMetallicRoughness.baseColorTexture.index), ease = viewOf(sweater.occlusionTexture.index), pores = viewOf(flesh.normalTexture.index);
const browser = await chromium.launch(), page = await browser.newPage();
const made = await page.evaluate(async ({ SIDE, folds, wear, blue, wool, ease, face, pores, nape, FACE }) => {
  const read = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const webp = async (c, quality) => { const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality })).arrayBuffer()); let s = ''; for (const v of b) s += String.fromCharCode(v); return btoa(s); };
  const c = new OffscreenCanvas(SIDE, SIDE);
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(read(folds)), SIDE, SIDE), 0, 0);
  /** A picture's points, and the picture they go back in. */
  const open = async (b) => { const p = await createImageBitmap(new Blob([read(b)], { type: 'image/webp' })), c = new OffscreenCanvas(p.width, p.height), g = c.getContext('2d'); g.drawImage(p, 0, 0); const px = g.getImageData(0, 0, c.width, c.height); return { c, px: px.data, W: c.width, H: c.height, shut: () => g.putImageData(px, 0, 0) }; };
  /** `v` smoothed over `r` points to each side, three times: soft. `round`: the picture goes on at its other edge. */
  const soften = (v, W, H, r, round = false) => {
    r = Math.max(1, Math.round(r));
    let a = Float32Array.from(v), b = new Float32Array(v.length);
    for (let pass = 0; pass < 6; pass++) {
      const [n, m, dx, dy] = pass % 2 ? [H, W, W, 1] : [W, H, 1, W], to = (i) => (round ? (i + n) % n : Math.max(0, Math.min(n - 1, i)));
      for (let j = 0; j < m; j++) {
        let sum = 0;
        for (let i = -r; i <= r; i++) sum += a[j * dy + to(i) * dx];
        for (let i = 0; i < n; i++) { b[j * dy + i * dx] = sum / (2 * r + 1); sum += a[j * dy + to(i + r + 1) * dx] - a[j * dy + to(i - r) * dx]; }
      }
      [a, b] = [b, a];
    }
    return a;
  };
  /** `v` smoothed down each column (or, turned, along each row), `r` points each way, twice. */
  const along = (v, W, H, r, turned = false) => { r = Math.max(1, Math.round(r)); const dx = turned ? H : 1, dy = turned ? 1 : W; let a = v; for (let pass = 0; pass < 2; pass++) { const b = new Float32Array(a.length); for (let x = 0; x < W; x++) { let sum = 0; const at = (y) => a[x * dx + Math.max(0, Math.min(H - 1, y)) * dy]; for (let y = -r; y <= r; y++) sum += at(y); for (let y = 0; y < H; y++) { b[x * dx + y * dy] = sum / (2 * r + 1); sum += at(y + r + 1) - at(y - r); } } a = b; } return a; };
  let seed = 5;
  const any = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  /** Soft specks about `r` points wide, about -1..1. */
  const specks = (W, H, r) => { const v = soften(Float32Array.from({ length: W * H }, () => any() - 0.5), W, H, r), s = Math.sqrt(v.reduce((n, x) => n + x * x, 0) / v.length); return v.map((x) => Math.max(-2.5, Math.min(2.5, x / s)) / 2); };
  const grey = ({ px }) => Float32Array.from({ length: px.length / 4 }, (_, o) => (px[o * 4] + px[o * 4 + 1] + px[o * 4 + 2]) / 3);

  // Denim: indigo threads of uneven thickness along the leg, a pale one across them showing here and there, and more of it where the dye has gone.
  // Of the file's own picture only what is finer than a seam is left.
  const INDIGO = [58, 66, 80], RUBBED = [116, 126, 137], d = await open(blue), blues = grey(d), wide = soften(blues, d.W, d.H, d.W / 170), gone = new Float32Array(read(wear).buffer), px = d.W / 1024;
  const thread = (long, across) => { let v = Float32Array.from({ length: d.W * d.H }, () => any() - 0.5); v = along(v, d.W, d.H, long * px); if (across) v = along(v, d.H, d.W, across, true); const s = Math.sqrt(v.reduce((n, x) => n + x * x, 0) / v.length); return v.map((x) => Math.max(-2.5, Math.min(2.5, x / s)) / 2); };
  const slub = thread(17, 0), yarn = thread(42, 1), weft = specks(d.W, d.H, 1), uneven = specks(d.W, d.H, 26 * px);
  for (let o = 0; o < blues.length; o++) {
    const p = o * 4, by = blues[o] / Math.max(1, wide[o]) - 1, w = gone[Math.floor((((o / d.W) | 0) * SIDE) / d.H) * SIDE + Math.floor(((o % d.W) * SIDE) / d.W)];
    if (d.px[p] > d.px[p + 2] - 14) continue;
    const fine = 1 + 0.9 * Math.max(-0.45, Math.min(0.3, by)), rub = Math.max(0, Math.min(1, w * (0.62 + 0.3 * uneven[o] + 0.3 * yarn[o]) + (0.05 + 0.13 * w) * (slub[o] + 0.8 * weft[o])));
    d.px.set(INDIGO.map((v, n) => (v + (RUBBED[n] - v) * rub) * fine * (1 + 0.07 * slub[o] + 0.05 * yarn[o])), p);
  }
  d.shut();
  // Wool: the stitches stay, the clouds go; the yarn is spun of lighter and darker grey, so one stitch is not quite as the next.
  const k = await open(wool), knit = grey(k), cloud = soften(knit, k.W, k.H, k.W / 34, true), mid = knit.reduce((n, v) => n + v, 0) / knit.length;
  const spun = [k.W / 210, k.W / 90].map((r) => { const v = soften(Float32Array.from({ length: knit.length }, () => any() - 0.5), k.W, k.H, r, true), s = Math.sqrt(v.reduce((n, x) => n + x * x, 0) / v.length); return v.map((x) => x / s); });
  for (let o = 0; o < knit.length; o++) { const v = ((mid * knit[o]) / cloud[o]) * (1 + 0.02 * spun[0][o] + 0.008 * spun[1][o]); k.px.set([v, v, v], o * 4); }
  k.shut();
  // Between its folds the relief of the sweater was uneven all over: only the folds stay.
  const q = await open(ease);
  for (let p = 0; p < q.px.length; p += 4) {
    const lean = Math.hypot(q.px[p + 1] - 128, q.px[p + 2] - 128), some = Math.max(0, Math.min(1, (lean - 6) / 20)), keep = some * some * (3 - 2 * some);
    q.px[p + 1] = 128 + (q.px[p + 1] - 128) * keep; q.px[p + 2] = 128 + (q.px[p + 2] - 128) * keep;
    q.px[p] = Math.min(255, 255 - (255 - q.px[p] - 10) * Math.max(keep, Math.min(1, (255 - q.px[p]) / 70)));
  }
  // And they were drawn with a hard pen, two and two alike. Soft and shallow they are cloth; over the hem the cloth itself rolls (above), and there is hardly any picture of it.
  {
    const parts = [0, 1, 2].map((c) => Float32Array.from({ length: q.W * q.H }, (_, o) => q.px[o * 4 + c])), soft = parts.map((v) => soften(v, q.W, q.H, (6 * q.W) / 1024));
    for (let y = 0; y < q.H; y++) for (let x = 0; x < q.W; x++) {
      const o = y * q.W + x, v = y / q.H, u = x / q.W, hem = v < 0.6 ? Math.max(0, Math.min(1, (v - 0.36) / 0.05)) : 0, left = u < 0.24 ? 1 : u < 0.46 ? 0.7 : u < 0.63 ? 0.75 : 0.95, keep = (1 - 0.8 * hem) * (v < 0.6 ? left : 1);
      q.px[o * 4] = 255 - (255 - soft[0][o]) * 0.6 * keep;
      for (const c of [1, 2]) q.px[o * 4 + c] = 128 + (soft[c][o] - 128) * keep;
    }
  }
  q.shut();
  const own = await createImageBitmap(new Blob([read(face)], { type: 'image/webp' })), e = new OffscreenCanvas(own.width, own.height), f = e.getContext('2d'), low = new Float32Array(read(nape).buffer);
  f.drawImage(own, 0, 0);
  const pf = f.getImageData(0, 0, e.width, e.height), dark = (o) => pf.data[o] + pf.data[o + 1] + pf.data[o + 2] < 400;
  const near = (y, x) => low[Math.floor((y / e.height) * FACE) * FACE + Math.floor((x / e.width) * FACE)];
  // The bare skin there, all of it together, is the colour that the hair goes over into.
  const bare = [0, 0, 0, 0];
  for (let y = 0; y < e.height; y++) for (let x = 0; x < e.width; x++) { const o = (y * e.width + x) * 4; if (near(y, x) > 0.9 && !dark(o)) { for (const k of [0, 1, 2]) bare[k] += pf.data[o + k]; bare[3]++; } }
  for (let y = 0; y < e.height; y++) for (let x = 0; x < e.width; x++) {
    const o = (y * e.width + x) * 4, k = near(y, x), lum = (pf.data[o] + pf.data[o + 1] + pf.data[o + 2]) / 3, full = (bare[0] + bare[1] + bare[2]) / 3 / bare[3];
    if (!k || !bare[3]) continue;
    const by = k * Math.max(0, Math.min(1, ((full - lum) / full) * 4));
    for (const n of [0, 1, 2]) pf.data[o + n] += (bare[n] / bare[3] - pf.data[o + n]) * by;
  }
  // ---- his face ----
  const W = e.width, H = e.height, size = W / 1024, inFace = (x, y) => x < 0.52 * W && y < 0.66 * H && !(x > 0.32 * W && y > 0.52 * H), brow = (x, y) => x > 0.155 * W && x < 0.365 * W && y > 0.26 * H && y < 0.335 * H;
  // The pieces of his ears and nape have white points at their edges, seen as specks beside his ears: they take the bare skin's colour.
  for (let y = Math.floor(0.6 * H); y < H; y++) for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; if (pf.data[p] - pf.data[p + 2] < 34 && pf.data[p] > 120) for (const n of [0, 1, 2]) pf.data[p + n] = bare[n] / bare[3]; }
  const lum = Float32Array.from({ length: W * H }, (_, o) => (pf.data[o * 4] + pf.data[o * 4 + 1] + pf.data[o * 4 + 2]) / 3);
  // Where hair is painted over the forehead and the temples it ended in one row of spikes: it gets thinner hair by hair instead.
  const hair = lum.map((v, o) => (inFace(o % W, (o / W) | 0) && !brow(o % W, (o / W) | 0) ? Math.max(0, Math.min(1, (135 - v) / 55)) : 0)), near2 = soften(hair, W, H, 7 * size), beside = soften(hair, W, H, 15 * size);
  const free = hair.map((v, o) => (v < 0.02 && inFace(o % W, (o / W) | 0) && lum[o] > 100 ? 1 : 0)), under = [0, 1, 2].map((n) => soften(free.map((v, o) => v * pf.data[o * 4 + n]), W, H, 16 * size)), freeNear = soften(free, W, H, 16 * size);
  const single = soften(Float32Array.from({ length: W * H }, () => any()), W, H, 1), tone = [specks(W, H, 3 * size), specks(W, H, 11 * size), specks(W, H, 34 * size)], dots = specks(W, H, 1);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = y * W + x, p = o * 4;
    if (inFace(x, y) && freeNear[o] > 0.01 && beside[o] > 0.01 && near2[o] < 0.995) {
      const full = Math.max(near2[o], 0.8 * Math.min(1, beside[o] * 1.7) ** 1.3), some = Math.max(0, Math.min(1, (full - 0.5) * 1.6 + 0.5 + (single[o] - 0.5) * 3 * (1 - Math.abs(2 * full - 1)))) * Math.min(1, full * 4);
      for (const n of [0, 1, 2]) pf.data[p + n] = (under[n][o] / freeNear[o]) * (1 - 0.16 * Math.min(1, beside[o] * 3)) * (1 - some) + [40, 34, 30][n] * some;
    }
    // Skin is never one colour: blood shows through in patches, pores are a little darker; two faint lines cross the forehead.
    const bare = Math.max(0, Math.min(1, (pf.data[p] - 120) / 50));
    if (!bare) continue;
    pf.data[p + 1] += Math.max(0, pf.data[p] - pf.data[p + 1] - 58) * 0.7; // nor is his nose painted red
    const u = x / W, v = y / H, line = inFace(x, y) && u > 0.14 && u < 0.38 ? [0.175, 0.213].reduce((s, at) => s + Math.exp(-(((v - at - 0.008 * Math.cos((u - 0.26) * 26)) / 0.0034) ** 2)), 0) * Math.min(1, (0.12 - Math.abs(u - 0.26)) * 22) : 0;
    const red = 0.026 * tone[1][o] + 0.012 * tone[2][o], dark = 1 + 0.02 * tone[0][o] + 0.022 * tone[1][o] - 0.03 * Math.max(0, dots[o]) - 0.08 * line;
    pf.data[p] *= 1 + (dark * (1 + 0.35 * red) - 1) * bare; pf.data[p + 1] *= 1 + (0.99 * dark * (1 - red) - 1) * bare; pf.data[p + 2] *= 1 + (0.995 * dark * (1 - 1.2 * red) - 1) * bare;
  }
  f.putImageData(pf, 0, 0);
  // And never smooth: pores and small unevenness in its relief, so that it does not shine like wax.
  const h = await open(pores), rough = [specks(h.W, h.H, 1), specks(h.W, h.H, (3 * h.W) / 1024)], up = (x, y) => 0.55 * rough[0][Math.min(h.H - 1, y) * h.W + Math.min(h.W - 1, x)] + 1.5 * rough[1][Math.min(h.H - 1, y) * h.W + Math.min(h.W - 1, x)];
  for (let y = 0; y < h.H; y++) for (let x = 0; x < h.W; x++) { const p = (y * h.W + x) * 4, here = up(x, y); h.px[p] += 20 * (here - up(x + 1, y)); h.px[p + 1] += 20 * (here - up(x, y + 1)); }
  h.shut();
  return [await webp(c, 0.8), await webp(d.c, SIDE > 600 ? 0.86 : 0.8), await webp(k.c, 0.86), await webp(h.c, 0.8), await webp(q.c, 0.8), await webp(e, SIDE > 600 ? 0.94 : 0.85), bare.map((v) => v / bare[3]).join()];
}, { SIDE, folds: folds.toString('base64'), wear: Buffer.from(wear.buffer).toString('base64'), blue: bytes[blue].toString('base64'), wool: bytes[wool].toString('base64'), ease: bytes[ease].toString('base64'), face: bytes[face].toString('base64'), pores: bytes[pores].toString('base64'), nape: Buffer.from(nape.buffer).toString('base64'), FACE });
await browser.close();
const [relief, cloth, stitches, bumps, calm, own] = made.slice(0, 6).map((s) => Buffer.from(s, 'base64'));
bytes[blue] = cloth;
bytes[wool] = stitches;
bytes[pores] = bumps;
bytes[ease] = calm;
bytes[face] = own;
bytes.push(relief);
gltf.bufferViews.push({ buffer: 0, byteLength: relief.length });
gltf.images.push({ bufferView: bytes.length - 1, mimeType: 'image/webp' });
gltf.textures.push({ ...gltf.textures[material.normalTexture.index], source: undefined, extensions: { EXT_texture_webp: { source: gltf.images.length - 1 } } });
material.occlusionTexture = { index: gltf.textures.length - 1, extensions: { KHR_texture_transform: { offset, scale } } };
let from = 0;
const parts = bytes.map((b, i) => { const pad = Buffer.alloc((4 - (b.length % 4)) % 4); Object.assign(gltf.bufferViews[i], { byteOffset: from, byteLength: b.length }); from += b.length + pad.length; return Buffer.concat([b, pad]); });
gltf.buffers = [{ byteLength: from }];
const text = Buffer.from(JSON.stringify(gltf)), json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]), head = Buffer.alloc(12), chunk = (n, kind) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.writeUInt32LE(kind, 4); return b; };
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + from, 8);
const packed = gzipSync(Buffer.concat([head, chunk(json.length, 0x4e4f534a), json, chunk(from, 0x004e4942), ...parts]), { level: 9 });
writeFileSync(output, packed);
console.log(output, packed.length, 'relief', relief.length, 'cloth', cloth.length, 'skin', own.length, made[6]);
