/**
 * Puts folds in the jeans, and a soft end to the hair painted on the nape, of the person you walk with (docs/WALK.md "The figure"):
 *   node web/scripts/person-folds.mjs person-6.bin person-7.bin [side of the new picture, px]
 *
 * Cloth that hangs on a leg is creased behind the knee, dragged from the seat to the thigh, twisted down the calf and piled
 * up on the shoe. Each fold here is a ridge at a place on the leg. They go three ways into the file: the corners of the
 * mesh move out with them, so the leg has no ruled edge; a picture like the sweater's says how deep the cloth lies (red) and
 * how it leans (green, blue), so the room's light draws them; and the blue is worn paler along their tops. All made by code.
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

// ---- the picture: every point of it is somewhere on the jeans ----
const lie = new Float32Array(SIDE * SIDE), lean = new Float32Array(SIDE * SIDE * 2), known = new Uint8Array(SIDE * SIDE);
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
    lie[o] = h; lean[o * 2] = (height(add(p, right, e)) - h) / e; lean[o * 2 + 1] = (height(add(p, down, e)) - h) / e;
    known[o] = inside ? 2 : 1;
  }
}
const folds = Buffer.alloc(SIDE * SIDE * 4, 255), worn = new Float32Array(SIDE * SIDE);
for (let o = 0; o < SIDE * SIDE; o++) {
  const byte = (v) => Math.round(128 + 127 * Math.max(-1, Math.min(1, v)));
  worn[o] = known[o] ? Math.max(-1, Math.min(1, lie[o] / 0.005)) : 0;
  folds.set([known[o] ? Math.round(255 * Math.max(0.1, Math.min(1, 0.84 + 0.16 * Math.tanh(lie[o] / 0.0025) + Math.min(0, lie[o]) * 90))) : 214, byte(known[o] ? lean[o * 2] : 0), byte(known[o] ? lean[o * 2 + 1] : 0)], o * 4);
}

// ---- the corners go out with them ----
for (let i = 0; i < pos.count; i++) {
  const h = Math.max(-0.0005, height(P[i])), p = pos.from + i * (pos.stride ?? 6);
  P[i].forEach((v, k) => bin.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(((v + N[i][k] * h) / M) * 32767))), p + k * 2));
}
const box = gltf.accessors[mesh.attributes.POSITION], all = [0, 1, 2].map((k) => Array.from({ length: pos.count }, (_, i) => bin.readInt16LE(pos.from + i * (pos.stride ?? 6) + k * 2)));
box.min = all.map((v) => Math.min(...v)); box.max = all.map((v) => Math.max(...v));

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
const browser = await chromium.launch(), page = await browser.newPage();
const made = await page.evaluate(async ({ SIDE, folds, worn, blue, face, nape, FACE }) => {
  const read = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const webp = async (c, quality) => { const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality })).arrayBuffer()); let s = ''; for (const v of b) s += String.fromCharCode(v); return btoa(s); };
  const c = new OffscreenCanvas(SIDE, SIDE);
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(read(folds)), SIDE, SIDE), 0, 0);
  const cloth = await createImageBitmap(new Blob([read(blue)], { type: 'image/webp' })), d = new OffscreenCanvas(cloth.width, cloth.height), g = d.getContext('2d');
  g.drawImage(cloth, 0, 0);
  const px = g.getImageData(0, 0, d.width, d.height), w = new Float32Array(read(worn).buffer);
  for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
    const o = (y * d.width + x) * 4, k = w[Math.floor((y / d.height) * SIDE) * SIDE + Math.floor((x / d.width) * SIDE)], [r, gr, b] = px.data.subarray(o, o + 3);
    // Orange thread stays as it is; dyed cloth is rubbed paler on a ridge and keeps its dye in a crease.
    if (r > b) continue;
    const pale = k > 0 ? 0.2 * k : 0, dark = k < 0 ? 1 + 0.3 * k : 1;
    px.data.set([(r + (150 - r) * pale) * dark, (gr + (163 - gr) * pale) * dark, (b + (182 - b) * pale) * dark], o);
  }
  g.putImageData(px, 0, 0);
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
  f.putImageData(pf, 0, 0);
  return [await webp(c, 0.8), await webp(d, SIDE > 600 ? 0.82 : 0.75), await webp(e, SIDE > 600 ? 0.94 : 0.85), bare.map((v) => v / bare[3]).join()];
}, { SIDE, folds: folds.toString('base64'), worn: Buffer.from(worn.buffer).toString('base64'), blue: bytes[blue].toString('base64'), face: bytes[face].toString('base64'), nape: Buffer.from(nape.buffer).toString('base64'), FACE });
await browser.close();
const [relief, cloth, own] = made.slice(0, 3).map((s) => Buffer.from(s, 'base64'));
bytes[blue] = cloth;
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
console.log(output, packed.length, 'relief', relief.length, 'cloth', cloth.length, 'skin', own.length, made[3]);
