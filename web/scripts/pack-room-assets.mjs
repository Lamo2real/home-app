/**
 * Packs the rooms' textures and furniture for the web (docs/MATERIALS.md "Making the files again").
 *
 *   node scripts/pack-room-assets.mjs --materials DIR --models DIR --models-phone DIR
 *
 * `--materials` holds manifest.json, indoor/ and s/indoor/ (WebP); `--models` and `--models-phone` hold the same .glb
 * files with large and small pictures. Everything in them is CC0. Written: public/assets/room (textures),
 * public/assets/furniture (one gzip file of plain numbers per piece, its pictures beside it) and
 * src/engine/materials/files.ts (the list the app reads). Every file name carries its content's hash, because the live
 * site keeps /assets/ for a year. No wasm and no new package: the live site's security header allows neither.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** The indoor surfaces that ship, and the maps each keeps (a nearly flat map is left out: a number does its work). */
const SURFACES = {
  oak_herringbone: ['color', 'normal', 'orm'], oak_plank: ['color', 'normal', 'orm'], tile_wall: ['color', 'normal', 'orm'],
  tile_floor: ['color', 'normal', 'orm'], wall_paint: ['normal'], rug_wool: ['color', 'normal'], fabric_linen: ['color', 'normal'],
  fabric_weave: ['color', 'normal'], oak_veneer: ['color', 'normal', 'orm'], walnut_veneer: ['color', 'normal', 'orm'],
  metal_brushed: ['color', 'orm'], marble: ['color', 'orm'],
};

/**
 * The pieces that ship. `fit`: the size its middle part has (what the owner's size is held against), when more than that
 * is drawn. `parts`: glTF material → the part it goes to; parts with the same name become one mesh (one draw), their
 * colours kept per corner. `paint`: a part with no picture, by its roughness and metalness.
 */
const PAINT = (rough, metal = 0) => ({ rough, metal });
const MODELS = {
  sofa: { fit: [2.3, 0.8, 0.95], parts: { fabric: 'fabric', accent: 'fabric', wood: PAINT(0.5) } },
  sofa_small: { fit: [1.7, 0.8, 0.95], parts: { fabric: 'fabric', accent: 'fabric', wood: PAINT(0.5) } },
  bed: { fit: [1.94, 0.55, 2.25], parts: { wool: 'wool', sheet: 'linen', duvet: 'linen', throw: 'throw', wood: PAINT(0.5) } },
  armchair: {}, coffee_table: {}, coffee_table_round: {}, tv_console: {}, chair: {}, nightstand: {}, plant: {}, plant_low: {},
  fridge: { parts: { '*': PAINT(0.32) } },
  sink: { fit: [0.6, 0.85, 0.45], parts: { chrome: PAINT(0.12, 1), '*': PAINT(0.22) } },
  toilet: { fit: [0.376, 0.42, 0.627], parts: { chrome: PAINT(0.12, 1), '*': PAINT(0.16) } },
  washing_machine: { parts: { chrome: PAINT(0.14, 1), '*': PAINT(0.3) } },
  vase_a: {}, vase_b: {}, bowl: {}, plant_small: {},
};

/**
 * How many dots across a picture may have (docs/MATERIALS.md "Two sizes"): a floor you stand on needs the most, a
 * relief half of what its colours need, and how glossy something is a quarter.
 */
export function most(dir, id, slot, small) {
  const floor = /^oak_(herringbone|plank)$/.test(id);
  if (dir === 'room') {
    if (slot === 'color') return small ? 1024 : floor ? 1280 : id === 'metal_brushed' ? 384 : /^(fabric|rug_wool|walnut|tile_wall)/.test(id) ? 768 : 1024;
    return slot === 'orm' ? 256 : floor && !small ? 1024 : 512;
  }
  if (slot === 'color') return small ? 512 : 768;
  return (slot === 'orm' ? 256 : 512) / (small ? 2 : 1);
}

const across = (b) => {
  const id = b.toString('latin1', 12, 16);
  return id === 'VP8X' ? b.readUIntLE(24, 3) + 1 : id === 'VP8L' ? (b.readUInt32LE(21) & 0x3fff) + 1 : b.readUInt16LE(26) & 0x3fff;
};
/** A picture made smaller, with `cwebp` (Homebrew: webp). One with see-through parts stays: it would get a dark rim. */
export function shrink(b, n) {
  if (across(b) <= n || b.includes('ALPH') || (b.toString('latin1', 12, 16) === 'VP8L' && b.readUInt32LE(21) & (1 << 28))) return b;
  const dir = mkdtempSync(join(tmpdir(), 'room-')), from = join(dir, 'a.webp'), to = join(dir, 'b.webp');
  writeFileSync(from, b);
  execFileSync('cwebp', ['-quiet', '-metadata', 'none', '-m', '6', '-q', '90', '-resize', String(n), '0', from, '-o', to]);
  const out = readFileSync(to);
  rmSync(dir, { recursive: true });
  return out;
}
/** The large and the small file of a picture; one file for both when they may be the same size. */
export function pair(dir, id, slot, large, small) {
  const [l, s] = [most(dir, id, slot, false), most(dir, id, slot, true)], little = shrink(small, s);
  return [across(small) >= l && across(large) > l ? shrink(small, l) : shrink(large, l), little];
}

/**
 * A glazed tile's relief with its faces quite flat: the slight waves in a picture of it have only a step or two of 255, and in
 * a glossy tile each step showed as a square. The joints and the rounded edges stay. (`dwebp` and `cwebp`, Homebrew: webp.)
 */
export function calm(b) {
  const dir = mkdtempSync(join(tmpdir(), 'room-')), from = join(dir, 'a.webp'), mid = join(dir, 'a.ppm'), to = join(dir, 'b.webp');
  writeFileSync(from, b);
  execFileSync('dwebp', ['-quiet', '-ppm', from, '-o', mid]);
  const px = readFileSync(mid), [head] = /^P6\s+\d+\s+\d+\s+255\s/.exec(px.toString('latin1', 0, 40));
  for (let i = head.length; i < px.length; i += 3) {
    const x = px[i] - 128, y = px[i + 1] - 128, far = Math.hypot(x, y), k = far < 1 ? 0 : Math.max(0, Math.min(1, (far - 9) / 22)), s = k * k * (3 - 2 * k);
    px[i] = Math.round(128 + x * s); px[i + 1] = Math.round(128 + y * s);
    px[i + 2] = Math.round(127.5 + 127.5 * Math.sqrt(Math.max(0, 1 - ((x * s) / 127.5) ** 2 - ((y * s) / 127.5) ** 2)));
  }
  writeFileSync(mid, px);
  execFileSync('cwebp', ['-quiet', '-metadata', 'none', '-m', '6', '-lossless', mid, '-o', to]);
  const out = readFileSync(to);
  rmSync(dir, { recursive: true });
  return out;
}

/**
 * A leaf cut out of a black picture by its shape alone shows a black rim wherever the shape is a hair wider than the leaf, and
 * more of it the further off it is seen. The leaf's own colour goes on over the black, from its nearest point; the outermost
 * dots of the leaf, half black already, are taken anew too.
 */
export function bleed(b, black = 70, rim = 2) {
  const dir = mkdtempSync(join(tmpdir(), 'room-')), from = join(dir, 'a.webp'), mid = join(dir, 'a.ppm'), to = join(dir, 'b.webp');
  writeFileSync(from, b);
  execFileSync('dwebp', ['-quiet', '-ppm', from, '-o', mid]);
  const px = readFileSync(mid), [head, W, H] = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(px.toString('latin1', 0, 40)), w = +W, h = +H, at = head.length;
  let leaf = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) leaf[i] = px[at + i * 3] + px[at + i * 3 + 1] + px[at + i * 3 + 2] > black ? 1 : 0;
  const by = (i) => { const x = i % w, y = (i - x) / w; return [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y ? i - w : -1, y < h - 1 ? i + w : -1]; };
  for (let r = 0; r < rim; r++) leaf = leaf.map((on, i) => (on && by(i).every((j) => j < 0 || leaf[j]) ? 1 : 0));
  // From every edge at once, a dot further each time: each takes the mean of its neighbours that have a colour.
  for (let edge = [...leaf.keys()].filter((i) => !leaf[i] && by(i).some((j) => j >= 0 && leaf[j])); edge.length;) {
    const next = new Set(), put = edge.map((i) => {
      const on = by(i).filter((j) => j >= 0 && leaf[j]);
      return [0, 1, 2].map((k) => Math.round(on.reduce((n, j) => n + px[at + j * 3 + k], 0) / on.length));
    });
    edge.forEach((i, n) => { for (let k = 0; k < 3; k++) px[at + i * 3 + k] = put[n][k]; });
    for (const i of edge) leaf[i] = 1;
    for (const i of edge) for (const j of by(i)) if (j >= 0 && !leaf[j]) next.add(j);
    edge = [...next];
  }
  writeFileSync(mid, px);
  execFileSync('cwebp', ['-quiet', '-metadata', 'none', '-m', '6', '-q', '90', mid, '-o', to]);
  const out = readFileSync(to);
  rmSync(dir, { recursive: true });
  return out;
}

// ---------- the container (read by src/engine/furniture/pack.ts) ----------

const zig = (n) => (n < 0 ? -n * 2 - 1 : n * 2);

/** Whole numbers 0..65535 as two streams of bytes, each number as the step from the one before: gzip likes that. */
function u16(values) {
  const lo = new Uint8Array(values.length), hi = new Uint8Array(values.length);
  let was = 0;
  values.forEach((v, i) => { let d = v - was; was = v; if (d > 32767) d -= 65536; if (d < -32768) d += 65536; const z = zig(d); lo[i] = z & 255; hi[i] = z >> 8; });
  return [lo, hi];
}
/** Whole numbers 0..255 the same way, one byte each. */
function u8(values) {
  const out = new Uint8Array(values.length);
  let was = 0;
  values.forEach((v, i) => { out[i] = (v - was) & 255; was = v; });
  return [out];
}
const column = (a, n, k) => Array.from({ length: a.length / n }, (_, i) => a[i * n + k]);
const range = (a, n, k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < a.length; i += n) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); } return [lo, hi]; };
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

/**
 * A piece as bytes. `parts`: [{ material, position (x y z, m), normal, uv?, color? (0..1, linear), index }].
 * `head`: anything the app wants to know besides (its size, its materials).
 */
export function packPiece(head, parts) {
  const streams = [], list = [];
  for (const p of parts) {
    const n = p.position.length / 3;
    if (n > 65535) throw new Error('A part has more corners than two bytes can count.');
    const box = [0, 1, 2].map((k) => range(p.position, 3, k)), uvr = p.uv ? [0, 1].map((k) => range(p.uv, 2, k)) : null;
    const step = (v, [lo, hi]) => (hi > lo ? Math.round(((v - lo) / (hi - lo)) * 65535) : 0);
    for (const k of [0, 1, 2]) streams.push(...u16(column(p.position, 3, k).map((v) => step(v, box[k]))));
    for (const k of [0, 1, 2]) streams.push(...u8(column(p.normal, 3, k).map((v) => Math.round((Math.max(-1, Math.min(1, v)) * 0.5 + 0.5) * 254))));
    if (p.uv) for (const k of [0, 1]) streams.push(...u16(column(p.uv, 2, k).map((v) => step(v, uvr[k]))));
    if (p.color) for (const k of [0, 1, 2]) streams.push(...u8(column(p.color, 3, k).map((v) => Math.round(toSrgb(Math.max(0, Math.min(1, v))) * 255))));
    streams.push(...u16(Array.from(p.index)));
    list.push({ m: p.material, v: n, i: p.index.length, box, uv: uvr, c: !!p.color });
  }
  const json = Buffer.from(JSON.stringify({ ...head, parts: list }));
  const len = Buffer.alloc(8);
  len.write('LMP1', 0, 'latin1');
  len.writeUInt32LE(json.length, 4);
  return Buffer.concat([len, json, ...streams]);
}

// ---------- reading a .glb ----------

const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NORM = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const WIDE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

async function readGlb(file) {
  const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
  await MeshoptDecoder.ready;
  const b = readFileSync(file), jl = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + jl).toString()), bin = b.subarray(28 + jl);
  const views = j.bufferViews.map((v) => {
    const x = v.extensions?.EXT_meshopt_compression;
    if (!x) return new Uint8Array(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
    const out = new Uint8Array(x.count * x.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, x.count, x.byteStride, new Uint8Array(bin.subarray(x.byteOffset ?? 0, (x.byteOffset ?? 0) + x.byteLength)), x.mode, x.filter);
    return out;
  });
  const read = (i) => {
    const a = j.accessors[i], v = j.bufferViews[a.bufferView], T = TYPES[a.componentType], n = WIDE[a.type], size = T.BYTES_PER_ELEMENT;
    const stride = v.byteStride ?? v.extensions?.EXT_meshopt_compression?.byteStride ?? n * size, bytes = views[a.bufferView];
    const data = new DataView(bytes.buffer, bytes.byteOffset + (a.byteOffset ?? 0)), out = new Float64Array(a.count * n);
    const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
    for (let r = 0; r < a.count; r++) for (let k = 0; k < n; k++) { const x = data[get](r * stride + k * size, true); out[r * n + k] = a.normalized ? Math.max(-1, x / NORM[a.componentType]) : x; }
    return { n, data: out };
  };
  return { j, read, image: (i) => Buffer.from(views[j.images[i].bufferView]) };
}

/** A few corners came without a direction (0, 0, 0), which draws as a black or white speck: they take their faces' own. */
function faceTheWay({ position: p, normal: n, index }) {
  const lost = new Map();
  for (let i = 0; i < n.length / 3; i++) if (Math.hypot(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]) < 0.5) lost.set(i, [0, 0, 0]);
  if (!lost.size) return;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = index.slice(t, t + 3), e = (q, k) => p[q * 3 + k] - p[a * 3 + k];
    const cross = [0, 1, 2].map((k) => e(b, (k + 1) % 3) * e(c, (k + 2) % 3) - e(b, (k + 2) % 3) * e(c, (k + 1) % 3));
    for (const q of [a, b, c]) lost.get(q)?.forEach((_, k, sum) => { sum[k] += cross[k]; });
  }
  for (const [i, sum] of lost) { const l = Math.hypot(...sum), v = l > 1e-12 ? sum.map((x) => x / l) : [0, 1, 0]; for (let k = 0; k < 3; k++) n[i * 3 + k] = v[k]; }
}

// ---------- writing ----------

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); if (i < 0) throw new Error(`--${n} DIR is missing.`); return process.argv[i + 1]; };
const hash = (b) => createHash('sha256').update(b).digest('hex').slice(0, 8);
const imageOf = (j, t) => (t === undefined ? undefined : j.textures[t.index].extensions?.EXT_texture_webp?.source ?? j.textures[t.index].source);

async function main() {
  const web = join(dirname(fileURLToPath(import.meta.url)), '..');
  const materials = arg('materials'), models = arg('models'), phone = arg('models-phone');
  const room = join(web, 'public/assets/room'), furniture = join(web, 'public/assets/furniture');
  for (const d of [room, furniture]) { mkdirSync(d, { recursive: true }); for (const f of readdirSync(d)) if (!f.endsWith('.txt')) rmSync(join(d, f)); }
  /** One file per content: a picture that is the same in both sizes, or on two pieces, is there once. */
  const had = new Map();
  const put = (dir, name, ext, bytes) => {
    const h = hash(bytes), key = dir + h;
    if (!had.has(key)) { had.set(key, `${name}.${h}.${ext}`); writeFileSync(join(dir, had.get(key)), bytes); }
    return had.get(key);
  };

  const all = JSON.parse(readFileSync(join(materials, 'manifest.json'), 'utf8')), found = Array.isArray(all) ? all : all.materials;
  const surfaces = {};
  for (const [id, maps] of Object.entries(SURFACES)) {
    const m = found.find((x) => x.id === id);
    const both = maps.map((k) => [k, pair('room', id, k, ...['indoor', 's/indoor'].map((dir) => readFileSync(join(materials, dir, `${id}_${k}.webp`))))]);
    if (id === 'tile_wall') for (const [k, b] of both) if (k === 'normal') b.forEach((x, i) => { b[i] = calm(x); });
    const files = (i, end) => Object.fromEntries(both.map(([k, b]) => [k, put(room, `${id}-${k}${end}`, 'webp', b[i])]));
    surfaces[id] = { size: m.sizeMetres[0], mean: m.meanColour ?? '#ffffff', ...(m.tintMean ? { tint: m.tintMean } : {}), large: files(0, ''), small: files(1, '-s') };
  }

  const pieces = {};
  for (const [id, how] of Object.entries(MODELS)) {
    const g = await readGlb(join(models, `${id}.glb`)), small = await readGlb(join(phone, `${id}.glb`));
    const parts = new Map(), mats = {};
    for (const node of g.j.nodes) {
      if (node.mesh === undefined) continue;
      if (node.rotation || node.matrix) throw new Error(`${id}: a turned node is not handled.`);
      const S = node.scale ?? [1, 1, 1], T = node.translation ?? [0, 0, 0];
      for (const prim of g.j.meshes[node.mesh].primitives) {
        const mat = g.j.materials[prim.material], pbr = mat.pbrMetallicRoughness ?? {};
        const to = how.parts?.[mat.name] ?? how.parts?.['*'] ?? mat.name;
        const key = typeof to === 'string' ? to.replace(/^.*?_01_|_0[1-4]$/g, '').replace(/^(modern|painted|side|wooden|potted|ceramic|coffee|dining)_.*/, 'main') : to.metal ? 'metal' : 'paint';
        const factor = pbr.baseColorFactor ?? [1, 1, 1, 1];
        const pos = g.read(prim.attributes.POSITION).data, nor = g.read(prim.attributes.NORMAL).data;
        const uv = prim.attributes.TEXCOORD_0 === undefined ? null : g.read(prim.attributes.TEXCOORD_0).data;
        const col = prim.attributes.COLOR_0 === undefined ? null : g.read(prim.attributes.COLOR_0);
        const n = pos.length / 3, tt = pbr.baseColorTexture?.extensions?.KHR_texture_transform ?? mat.normalTexture?.extensions?.KHR_texture_transform;
        const textured = typeof to === 'string';
        if (!mats[key]) {
          const picture = (t, slot) => {
            const i = textured ? imageOf(g.j, t) : undefined;
            if (i === undefined) return {};
            const k = small.j.materials.find((x) => x.name === mat.name), s = slot === 'color' ? k.pbrMetallicRoughness.baseColorTexture : slot === 'normal' ? k.normalTexture : k.pbrMetallicRoughness.metallicRoughnessTexture;
            const name = `${id}-${key === 'main' ? '' : `${key}-`}${slot}`;
            const two = pair('furniture', id, slot, g.image(i), small.image(imageOf(small.j, s)));
            const [big, little] = name === 'plant-leaves-color' ? two.map((x) => bleed(x)) : two;
            return { [slot]: [put(furniture, name, 'webp', big), put(furniture, `${name}-s`, 'webp', little)] };
          };
          mats[key] = {
            rough: textured ? pbr.roughnessFactor ?? 1 : to.rough, metal: textured ? pbr.metallicFactor ?? 1 : to.metal,
            ...picture(pbr.baseColorTexture, 'color'), ...picture(mat.normalTexture, 'normal'), ...picture(pbr.metallicRoughnessTexture, 'orm'),
            ...(mat.occlusionTexture ? { ao: true } : {}), ...(mat.doubleSided ? { two: true } : {}), ...(mat.alphaMode === 'MASK' ? { cut: mat.alphaCutoff ?? 0.5 } : {}),
          };
        }
        let part = parts.get(key);
        if (!part) parts.set(key, (part = { material: key, position: [], normal: [], uv: [], color: [], index: [] }));
        const base = part.position.length / 3;
        for (let i = 0; i < n; i++) {
          for (let k = 0; k < 3; k++) part.position.push(pos[i * 3 + k] * S[k] + T[k]);
          const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1;
          for (let k = 0; k < 3; k++) part.normal.push(nor[i * 3 + k] / l);
          const so = tt?.scale ?? [1, 1], oo = tt?.offset ?? [0, 0];
          if (textured) part.uv.push((uv ? uv[i * 2] : 0) * so[0] + oo[0], (uv ? uv[i * 2 + 1] : 0) * so[1] + oo[1]);
          for (let k = 0; k < 3; k++) part.color.push(factor[k] * (col ? col.data[i * col.n + k] : 1));
        }
        for (const i of g.read(prim.indices).data) part.index.push(base + i);
      }
    }
    for (const p of parts.values()) faceTheWay(p);
    // A part whose corners are all plain white needs no colours.
    const list = [...parts.values()].map((p) => ({ ...p, uv: p.uv.length ? p.uv : undefined, color: p.color.every((c) => c > 0.999) ? undefined : p.color }));
    const box = [0, 1, 2].map((k) => list.reduce((r, p) => { const [lo, hi] = range(p.position, 3, k); return [Math.min(r[0], lo), Math.max(r[1], hi)]; }, [Infinity, -Infinity]));
    const size = box.map(([lo, hi]) => +(hi - lo).toFixed(3));
    const bytes = gzipSync(packPiece({ size: how.fit ?? size }, list), { level: 9 });
    const file = put(furniture, id, 'bin', bytes);
    pieces[id] = { file, size: how.fit ?? size, mats };
    console.log(id.padEnd(20), `${Math.round(bytes.length / 1024)} KB`, `${list.reduce((a, p) => a + p.index.length / 3, 0)} triangles`, list.map((p) => p.material).join(' '));
  }

  const j = (o) => JSON.stringify(o, null, 2).replace(/"([a-zA-Z_][a-zA-Z0-9_]*)":/g, '$1:').replace(/"/g, "'").replace(/\n\s+(?=[^\n]*\])/g, ' ').replace(/\[ /g, '[').replace(/\n\s*\]/g, ']');
  writeFileSync(join(web, 'src/engine/materials/files.ts'), `/**
 * The rooms' texture and furniture files (docs/MATERIALS.md). Written by scripts/pack-room-assets.mjs: do not edit.
 * Each name carries its content's hash: the live site keeps /assets/ for a year.
 */
export const SURFACE_FILES = ${j(surfaces)} as const;

export const PIECE_FILES = ${j(pieces)} as const;
`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
