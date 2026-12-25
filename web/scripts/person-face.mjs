/**
 * The last step in making the person you walk with (docs/WALK.md "The figure"): his face, how his hair lies, and the creases of a bent arm and knee.
 *   node web/scripts/person-face.mjs person-10.bin person-11.bin        (and the same for the small one)
 *
 * His hair stood up in spikes: it lies along his head. His face was one even tone with thin features: brows, the line of the lashes, the edge of the lips
 * and the shade under brow and nose are painted where they are on his head, whatever the size of the picture, ears, nose, cheeks and knuckles are redder,
 * and his eyes lie a little deeper under fuller brows. Cloth bunches where a limb bends: creases run from the inside of the elbow and the back of the
 * knee, as a relief the room's light draws, and the corners go out with them. All made by code; the pictures are packed by `dwebp` and `cwebp` (libwebp).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const [input, output] = process.argv.slice(2);
/** The file's own measure: 1 is this many metres, and its middle is so high over the floor. */
const M = 0.9;
const file = gunzipSync(readFileSync(input)), length = file.readUInt32LE(12), gltf = JSON.parse(file.subarray(20, 20 + length)), bin = Buffer.from(file.subarray(28 + length));
const bytes = gltf.bufferViews.map((v) => bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength));
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), smooth = (v, a, b) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); }, bell = (v, mid, wide) => Math.exp(-(((v - mid) / wide) ** 2));
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k), sub = (a, b) => a.map((v, i) => v - b[i]), unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };

// ---- the corners of a mesh, in metres over the floor, and back ----
const READ = { 5120: ['readInt8', 'writeInt8', 127, 1], 5121: ['readUInt8', 'writeUInt8', 255, 1], 5122: ['readInt16LE', 'writeInt16LE', 32767, 2], 5123: ['readUInt16LE', 'writeUInt16LE', 65535, 2], 5125: ['readUInt32LE', 'writeUInt32LE', 1, 4] }, PARTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const mesh = (name) => {
  const p = gltf.meshes.find((m) => m.name === name).primitives[0], place = (index) => { const a = gltf.accessors[index], b = bytes[a.bufferView], [read, write, full, size] = READ[a.componentType], n = PARTS[a.type], step = gltf.bufferViews[a.bufferView].byteStride ?? n * size; return { a, b, read, write, full, size, n, step }; };
  const all = (index, k = 1) => { const { a, b, read, full, size, n, step } = place(index); return Array.from({ length: a.count }, (_, i) => Array.from({ length: n }, (_, c) => b[read]((a.byteOffset ?? 0) + i * step + c * size) / (k ? full : 1))); };
  const put = (index, list) => { const { a, b, write, full, size, step } = place(index); list.forEach((v, i) => v.forEach((x, c) => b[write](Math.round(clamp(x, -1, 1) * full), (a.byteOffset ?? 0) + i * step + c * size))); };
  const { POSITION, NORMAL, TEXCOORD_0 } = p.attributes;
  return {
    P: all(POSITION).map(([x, y, z]) => [x * M, (y + 1) * M, z * M]), N: all(NORMAL), T: all(TEXCOORD_0), I: all(p.indices, 0).flat(), material: gltf.materials[p.material],
    save(P, N) {
      const raw = P.map(([x, y, z]) => [x / M, y / M - 1, z / M]), a = gltf.accessors[POSITION];
      put(POSITION, raw);
      const kept = all(POSITION, 0);
      a.min = [0, 1, 2].map((k) => Math.min(...kept.map((v) => v[k]))); a.max = [0, 1, 2].map((k) => Math.max(...kept.map((v) => v[k])));
      if (N) put(NORMAL, N);
    },
  };
};

// ---- its pictures ----
const work = mkdtempSync(join(tmpdir(), 'person-')), viewOf = (t) => { const x = gltf.textures[t.index]; return gltf.images[x.extensions?.EXT_texture_webp?.source ?? x.source].bufferView; };
const open = (t) => {
  const view = viewOf(t), { offset, scale } = t.extensions.KHR_texture_transform;
  writeFileSync(join(work, 'a.webp'), bytes[view]);
  execFileSync('dwebp', ['-quiet', '-ppm', join(work, 'a.webp'), '-o', join(work, 'a.ppm')]);
  const b = readFileSync(join(work, 'a.ppm')), head = /^P6\s(\d+) (\d+)\s255\s/.exec(b.subarray(0, 40).toString('latin1')), [W, H] = [+head[1], +head[2]], px = Float32Array.from(b.subarray(head[0].length));
  return {
    W, H, px, at: ([u, v]) => [(u * scale[0] + offset[0]) * W, (v * scale[1] + offset[1]) * H],
    shut(quality) {
      writeFileSync(join(work, 'b.ppm'), Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), Buffer.from(Uint8ClampedArray.from(px))]));
      execFileSync('cwebp', ['-quiet', '-m', '6', '-sharp_yuv', '-q', String(quality), join(work, 'b.ppm'), '-o', join(work, 'b.webp')]);
      bytes[view] = readFileSync(join(work, 'b.webp'));
    },
  };
};
/** Every point of a picture that is somewhere on the mesh: `paint(point of the picture, where it is, the two ways over the cloth that are right and down)`. */
const over = ({ P, T, I }, pic, paint, edge = 2) => {
  const { W, H } = pic, known = new Float32Array(W * H).fill(-1e9);
  const todo = [];
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = I.slice(i, i + 3), [s, t, u] = [a, b, c].map((k) => pic.at(T[k])), e1 = sub(t, s), e2 = sub(u, s), area = e1[0] * e2[1] - e1[1] * e2[0];
    if (Math.abs(area) < 1e-6) continue;
    const p1 = sub(P[b], P[a]), p2 = sub(P[c], P[a]), right = unit(p1.map((v, k) => (v * e2[1] - p2[k] * e1[1]) / area)), down = unit(p1.map((v, k) => (p2[k] * e1[0] - v * e2[0]) / area)), slack = -edge / Math.sqrt(Math.abs(area));
    const lo = [0, 1].map((k) => Math.max(0, Math.floor(Math.min(s[k], t[k], u[k]) - edge))), hi = [Math.min(W - 1, Math.ceil(Math.max(s[0], t[0], u[0]) + edge)), Math.min(H - 1, Math.ceil(Math.max(s[1], t[1], u[1]) + edge))];
    for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
      const q = [x + 0.5 - s[0], y + 0.5 - s[1]], m = (q[0] * e2[1] - q[1] * e2[0]) / area, n = (e1[0] * q[1] - e1[1] * q[0]) / area, inside = Math.min(0, m, n, 1 - m - n), o = y * W + x;
      if (inside < slack || inside <= known[o]) continue;
      known[o] = inside;
      todo[o] = [add(add(P[a], p1, m), p2, n), right, down];
    }
  }
  todo.forEach((v, o) => paint(o, ...v));
};
/** Uneven all over, about -1..1, `wide` m across, the same wherever it is asked. */
const seeds = Float32Array.from({ length: 65536 }, ((s) => () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1)(7));
const uneven = ([x, y, z], wide, k = 0) => {
  const q = [x / wide + 31 * k, y / wide + 17 * k, z / wide + 7 * k], i = q.map(Math.floor), f = q.map((v, n) => smooth(v - i[n], 0, 1));
  let s = 0;
  for (let c = 0; c < 8; c++) { const d = [c & 1, (c >> 1) & 1, c >> 2]; s += seeds[(((i[0] + d[0]) * 73856093) ^ ((i[1] + d[1]) * 19349663) ^ ((i[2] + d[2]) * 83492791)) & 65535] * d.reduce((n, v, j) => n * (v ? f[j] : 1 - f[j]), 1); }
  return s;
};

// ---- his face: the shape ----
/** The middle of a brow this far from the middle of his face, m over the floor, and half its height. */
const brow = (x) => { const t = clamp((x - 0.013) / 0.045); return { t, y: 1.6822 + 0.0042 * Math.sin(Math.min(1, t * 1.55) * 1.57) - 0.0042 * smooth(t, 0.6, 1), half: (0.0049 - 0.0026 * smooth(t, 0.45, 1)) * (0.7 + 0.3 * smooth(t, 0, 0.15)) }; };
/** Eyes deeper, brows fuller, and the corners of his mouth no longer hang. */
const face = ([x, y, z]) => {
  const a = Math.abs(x), ahead = smooth(z, 0.045, 0.07), b = brow(a);
  if (!ahead || y < 1.56 || y > 1.72) return [x, y, z];
  const eye = bell(a, 0.031, 0.02) * bell(y, 1.6685, 0.0105), ridge = bell(y, b.y, 0.0065) * smooth(a, 0.004, 0.014) * (1 - smooth(a, 0.056, 0.068)), corner = bell(a, 0.0245, 0.008) * bell(y, 1.5905, 0.007);
  return [x, y + 0.0016 * corner * ahead, z + (0.0017 * ridge - 0.003 * eye) * ahead];
};
/** The way a point faces, after `shape` has moved it. */
const leans = (shape, p, n) => {
  const e = 5e-4, q = shape(p), [a, b, c] = [0, 1, 2].map((k) => sub(shape(p.map((v, j) => v + (j === k ? e : 0))), q).map((v) => v / e)), cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return unit(add(add(cross(b, c).map((v) => v * n[0]), cross(c, a), n[1]), cross(a, b), n[2]));
};

// ---- his hair lies along his head ----
{
  const hair = mesh('hair'), mid = [0, 1.69, -0.005], polar = hair.P.map((p) => { const d = sub(p, mid), r = Math.hypot(...d); return [d.map((v) => v / r), r]; });
  let most = 0;
  const P = hair.P.map((p, i) => {
    const [d, r] = polar[i], top = smooth(p[1], 1.715, 1.75);
    if (!top) return p;
    // How far the hair round here stands off, all of it together.
    let sum = 0, all = 0;
    for (const [e, s] of polar) { const near = d[0] * e[0] + d[1] * e[1] + d[2] * e[2]; if (near > 0.985) { const w = (near - 0.985) / 0.015; sum += w * s; all += w; } }
    const off = r - sum / all, to = sum / all + (off > 0.0008 ? 0.0008 + (off - 0.0008) * 0.32 : off < -0.004 ? -0.004 + (off + 0.004) * 0.5 : off);
    most = Math.max(most, r - to);
    return add(mid, d, r + (to - r) * top);
  });
  // (His lashes are among his hairs: they go with his eyes.)
  hair.save(P.map(face), hair.N.map((n, i) => leans(face, P[i], n)));
  console.log('hair: laid down by at most', most.toFixed(4), 'm');
}

// ---- his face: what is painted ----
{
  const skin = mesh('skin'), eyes = mesh('eye'), pic = open(skin.material.pbrMetallicRoughness.baseColorTexture), { px, W, H } = pic, lum = (o) => (px[o * 3] + px[o * 3 + 1] + px[o * 3 + 2]) / 3;
  const joints = gltf.skins[0], ibm = gltf.accessors[joints.inverseBindMatrices], knuckles = joints.joints.flatMap((j, i) => {
    if (!/^(index|middle|ring|pinky)_0[12]_l$/.test(gltf.nodes[j].name)) return [];
    // Where a joint is: its matrix undone (it only turns and moves).
    const m = Array.from({ length: 16 }, (_, k) => bytes[ibm.bufferView].readFloatLE((ibm.byteOffset ?? 0) + i * 64 + k * 4)), far = m[0] ** 2 + m[1] ** 2 + m[2] ** 2, at = [0, 1, 2].map((k) => -(m[k * 4] * m[12] + m[k * 4 + 1] * m[13] + m[k * 4 + 2] * m[14]) / far);
    return [[at[0] * M, (at[1] + 1) * M, at[2] * M]];
  });
  const mean = [0, 0, 0, 0];
  over(skin, pic, (o, [x, y, z]) => { if (z > 0.06 && y > 1.61 && y < 1.66 && Math.abs(x) > 0.03) { for (const k of [0, 1, 2]) mean[k] += px[o * 3 + k]; mean[3]++; } }, 0);
  const own = mean.slice(0, 3).map((v) => v / mean[3]), light = (own[0] + own[1] + own[2]) / 3, to = (o, c, k) => { for (const n of [0, 1, 2]) px[o * 3 + n] += (c[n] - px[o * 3 + n]) * k; }, times = (o, c) => { for (const n of [0, 1, 2]) px[o * 3 + n] *= c[n]; };
  // Lines ruled over his forehead: gone, with what is round them.
  const was = px.slice(), r = Math.round((14 * W) / 1024);
  over(skin, pic, (o, [x, y, z]) => {
    const k = smooth(z, 0.05, 0.08) * smooth(y, 1.698, 1.703) * (1 - smooth(y, 1.74, 1.746)) * 0.85;
    if (!k) return;
    const sum = [0, 0, 0, 0];
    for (let v = -r; v <= r; v += 2) for (let u = -r; u <= r; u += 2) { const q = (o + v * W + u) * 3; if (was[q] > 150) { for (const n of [0, 1, 2]) sum[n] += was[q + n]; sum[3]++; } }
    if (sum[3]) to(o, sum.map((v) => v / sum[3]), k);
  });
  // Where the pieces of his scalp meet on his crown the bare skin between them in the picture shone through: pale specks among the hair.
  over(skin, pic, (o, [, y, z]) => to(o, [40, 34, 30], smooth(y, 1.715, 1.725) * (1 - smooth(z, 0.02, 0.04)) * smooth(lum(o), 45, 80)), 14);
  over(skin, pic, (o, p) => {
    const [x, y, z] = p, a = Math.abs(x);
    if (y > 1.5 && a < 0.12) {
      const ahead = smooth(z, 0.035, 0.06), front = smooth(z, 0.075, 0.09);
      // White and bluish spots, at the corners of his eyes, down his nose and in the hair over his ears.
      const l = lum(o), pale = smooth(l, 105, 135) * (1 - smooth(px[o * 3] - px[o * 3 + 2], 36, 62));
      to(o, own.map((v) => (v * Math.min(l, light * 1.03)) / light), pale);
      if (a > 0.05 && a < 0.0765 && z < -0.012 && [-4, 4].some((d) => [1, W].some((step) => lum(clamp(o + Math.round((d * W) / 1024) * step, 0, W * H - 1)) < 70))) to(o, [42, 35, 30], smooth(y, 1.675, 1.681) * smooth(l, 50, 90)); // (a light seam in the hair over his ears)
      if (l > light * 1.07) times(o, [1, 1, 1].map(() => (light * 1.07) / l));
      const b = brow(a), fine = 0.5 + 0.5 * uneven([a * 1.0 + (y - b.y) * 0.7, y * 0.25, 0], 0.0007), soft = uneven(p, 0.007), wide = uneven(p, 0.022, 1);
      // The old thin brows go, then his own, hair by hair.
      if (ahead && a < 0.064 && y > 1.672 && y < 1.695) to(o, own.map((v) => v * 0.97), ahead * smooth(light - lum(o), 12, 45) * smooth(y, 1.672, 1.675));
      const line = Math.exp(-(Math.abs((y - b.y) / b.half) ** 2.6)) * smooth(a, 0.0105, 0.017) * (1 - smooth(a, 0.052, 0.062)) * ahead;
      // Shade: under his brow, most beside his nose, in the fold of the lid, under his eye, his nose and his lip.
      const round = Math.hypot((a - 0.034) / 0.0195, (y - 1.6665) / 0.0118), up = smooth(y, 1.666, 1.672);
      const shade = ahead * (0.2 * bell(a, 0.017, 0.008) * bell(y, 1.6725, 0.0075) + 0.13 * bell(a, 0.034, 0.02) * bell(y, 1.6775, 0.0045) + 0.24 * bell(round, 1, 0.11) * up + 0.1 * bell(a, 0.03, 0.014) * bell(y, 1.6545, 0.0035))
        + front * (0.2 * bell(a, 0, 0.017) * bell(y, 1.6065, 0.0042) + 0.42 * bell(a, 0.0072, 0.0034) * bell(y, 1.6112, 0.0024) + 0.16 * bell(a, 0.0195, 0.0035) * bell(y, 1.6165, 0.0065) + 0.17 * bell(a, 0, 0.017) * bell(y, 1.5795, 0.0032)) + front * 0.1 * bell(a - 0.55 * (1.622 - y), 0.021, 0.0035) * bell(y, 1.606, 0.012);
      times(o, [1 - 0.82 * shade, 1 - shade, 1 - 1.06 * shade]);
      // Lips: a soft edge, and the line where they meet.
      const middle = 1.5915 + 0.0012 * smooth(a, 0.012, 0.025) - 0.0008 * bell(a, 0, 0.004), side = clamp(1 - (a / 0.0262) ** 2), above = (0.0066 - 0.0012 * bell(a, 0, 0.003)) * side ** 0.8, below = 0.0082 * side ** 0.6, lip = smooth(z, 0.07, 0.085) * (a < 0.0262 ? (y > middle ? 1 - smooth(y - middle, above * 0.72, above * 1.12 + 1e-5) : 1 - smooth(middle - y, below * 0.72, below * 1.12 + 1e-5)) : 0);
      to(o, [own[0] * 0.84, own[1] * 0.74, own[2] * 0.76].map((v) => v * (1 + 0.05 * soft + (y < middle ? 0.05 : -0.05))), 0.52 * lip);
      const meet = smooth(z, 0.07, 0.085) * bell(y, middle, 0.0012) * (1 - smooth(a, 0.021, 0.028)) * 0.55;
      times(o, [1 - 0.85 * meet, 1 - meet, 1 - meet]);
      // Blood: ears, nose, cheeks. And hair that will grow back: jaw, chin and over his lip.
      const ear = smooth(a, 0.0745, 0.082) * smooth(y, 1.6, 1.61) * (1 - smooth(y, 1.7, 1.71)), cheek = ahead * bell(a, 0.046, 0.02) * bell(y, 1.632, 0.016), nose = front * bell(a, 0, 0.016) * bell(y, 1.62, 0.011), red = 0.7 * ear + 0.2 * cheek + 0.25 * nose + 0.25 * wide;
      if (l > 110) times(o, [1 + 0.012 * red, 1 - 0.075 * red, 1 - 0.07 * red]);
      const jaw = smooth(z, 0.02, 0.075) * (1 - smooth(y - 0.32 * Math.max(0, a - 0.03), 1.597, 1.622)) * smooth(y, 1.548, 1.575), over_ = front * bell(y, 1.6015, 0.0045) * bell(a, 0.004, 0.022), beard = clamp(jaw + over_) * (1 - lip) * (0.55 + 0.45 * uneven(p, 0.0011, 2) + 0.12 * soft);
      if (l > 90) times(o, [1 - 0.085 * beard, 1 - 0.06 * beard, 1 - 0.04 * beard]);
      to(o, [58, 43, 34], line * clamp(0.62 + 0.55 * fine) * 0.9);
    } else if (a > 0.24) {
      const near = Math.min(...knuckles.map((k) => Math.hypot(a - k[0], y - k[1], z - k[2]))), red = Math.exp(-((near / 0.017) ** 2)); // (twice as red, on a hand hanging down, was a patch with an edge)
      times(o, [1 - 0.005 * red, 1 - 0.05 * red, 1 - 0.045 * red]);
    }
  });
  pic.shut(W > 600 ? 93 : 88);
  // The two cords of his nape were a pale line beside a dark one.
  const slopes = open(skin.material.normalTexture);
  over(skin, slopes, (o, [x, y, z]) => { const k = 0.6 * (1 - smooth(y, 1.6, 1.625)) * (1 - smooth(z, -0.03, 0)) * (Math.abs(x) < 0.12 ? 1 : 0); [128, 128, 255].forEach((v, n) => { slopes.px[o * 3 + n] += (v - slopes.px[o * 3 + n]) * k; }); });
  slopes.shut(82);
  // A corner under his chin hung down like a flap.
  for (const p of skin.P) if (Math.abs(p[0]) < 0.03 && p[1] > 1.535 && p[1] < 1.546 && p[2] > 0.038) p[1] = 1.5475;
  skin.save(skin.P.map(face), skin.N.map((n, i) => leans(face, skin.P[i], n)));
  eyes.save(eyes.P.map(face));
  // His hair stood off his crown by up to 9 mm: near its edge the room behind him showed between scalp and locks, as pale specks. So where his scalp
  // is painted dark it comes up under the hair: as high as the lowest third of the locks round there.
  const mid = [0, 1.69, -0.005], polar = (p) => { const d = sub(p, mid), r = Math.hypot(...d); return [d.map((v) => v / r), r]; }, locks = mesh('hair').P.filter((p) => p[1] > 1.7).map(polar), scalp = mesh('skin');
  scalp.save(scalp.P.map((p) => {
    const much = smooth(p[1], 1.722, 1.748) * (1 - smooth(p[2], 0.015, 0.035));
    if (!much) return p;
    const [d, r] = polar(p), near = locks.filter(([e]) => d[0] * e[0] + d[1] * e[1] + d[2] * e[2] > 0.985).map(([, s]) => s - r).sort((a, b) => a - b);
    return add(mid, d, r + Math.max(0, near[Math.floor(near.length * 0.33)] ?? 0) * much);
  }));
}

// ---- the short hairs painted on his skin end where his hair does: below it, over his forehead, their edge was a thin line standing in the air ----
{
  const fade = gltf.meshes.find((m) => m.name === 'fade').primitives[0], { P, I } = mesh('fade'), a = gltf.accessors[fade.indices], [, write, , size] = READ[a.componentType];
  for (let i = 0; i < I.length; i += 3) {
    if (!I.slice(i, i + 3).some((k) => P[k][1] < 1.755 && P[k][2] > 0.05)) continue;
    for (const k of [1, 2]) bytes[a.bufferView][write](I[i], (a.byteOffset ?? 0) + (i + k) * size); // a triangle without a size
  }
}

// ---- creases where an arm and a leg bend ----
/** Creases run from the side that a joint closes on, `inside`, round to its other side, and spread as they go. [how far along the limb, how much further at its ends, how high, how wide, m; round the limb: where its middle is, how far it goes to each side, radians, how much it climbs]. */
const limb = (joint, before, after, inside, folds) => {
  const along = unit(sub(after, before)), towards = unit(sub(inside, along.map((v) => v * (inside[0] * along[0] + inside[1] * along[1] + inside[2] * along[2])))), beside = [along[1] * towards[2] - along[2] * towards[1], along[2] * towards[0] - along[0] * towards[2], along[0] * towards[1] - along[1] * towards[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], up = unit(sub(joint, before)), down = unit(sub(after, joint));
  return (p, wider = 1) => {
    const far_ = sub(p, joint), s = dot(far_, along);
    if (Math.abs(s) > 0.16) return 0;
    const line = s < 0 ? up : down, q = sub(far_, line.map((v) => v * dot(far_, line))), far = Math.hypot(...q);
    if (far > 0.1) return 0;
    const turn = Math.atan2(dot(q, beside), dot(q, towards));
    let h = 0;
    for (const [at, spread, high, wide, off = 0, half = 1.9, slant = 0] of folds) {
      // (Round the limb and closed behind.)
      const d = turn - off - 2 * Math.PI * Math.round((turn - off) / (2 * Math.PI)), t = d / half;
      if (Math.abs(t) >= 1) continue;
      const taper = Math.cos((t * Math.PI) / 2) ** 0.9, o = (s - at - spread * (1 - Math.cos(d)) - slant * d - 0.0025 * Math.sin(turn * 3 + at * 200)) / (wide * wider * (0.6 + 0.4 * taper));
      h += high * taper * (Math.exp(-o * o * (o < 0 ? 0.8 : 1.6)) - 0.6 * Math.exp(-((o - 1.5) ** 2) * 2) / wider);
    }
    return h;
  };
};
const crease = (name, limbs, onto, most) => {
  const m = mesh(name), pic = open(m.material.occlusionTexture), height = (p, wider) => { const k = onto(p); return k && k * limbs[+(p[0] < 0)](p, wider); }, e = 0.0007;
  over(m, pic, (o, p, right, down) => {
    const h = height(p), lean = [right, down].map((way) => (height(add(p, way, e)) - h) / e);
    if (!h && !lean[0] && !lean[1]) return;
    pic.px[o * 3] = clamp(pic.px[o * 3] * (1 + Math.min(0, h) * 210) + Math.max(0, h) * 3000, 40, 255);
    lean.forEach((v, k) => { pic.px[o * 3 + 1 + k] = clamp(pic.px[o * 3 + 1 + k] + 127 * clamp(v, -most, most), 1, 255); });
  });
  pic.shut(84);
  // (Its corners lie further apart than a crease is wide: they follow the broad shape only.)
  m.save(m.P.map((p, i) => add(p, m.N[i], 0.7 * height(p, 2))));
};
const both = (make) => [1, -1].map(make), X = (side, [x, y, z]) => [side * x, y, z];
crease('sweater', both((s) => limb(X(s, [0.2703, 1.172, -0.1265]), X(s, [0.1903, 1.429, -0.0764]), X(s, [0.314, 0.912, -0.059]), [0, 0, 1], [
  [-0.034, -0.05, 0.004, 0.0095, 0.35 * s, 1.6], [-0.01, -0.02, 0.0055, 0.008, -0.3 * s, 1.35], [0.009, 0.022, 0.0052, 0.008, 0.15 * s, 1.9], [0.033, 0.06, 0.0034, 0.01, -0.5 * s, 1.3], [0.1, -0.05, 0.0028, 0.012, 1.1 * s, 1.4],
  // and on its outer side, pulled from the elbow's point up the arm and down it
  [-0.1, 0, 0.0046, 0.013, 2.5 * s, 1.7, 0.034 * s], [-0.052, 0.01, 0.005, 0.0115, -2.7 * s, 1.5, 0.022 * s], [0.04, 0, 0.0046, 0.011, 2.8 * s, 1.6, -0.026 * s], [0.078, 0.01, 0.0044, 0.0125, -2.6 * s, 1.7, -0.036 * s],
])), (p) => smooth(Math.abs(p[0]), 0.2, 0.225) * (1 - smooth(p[1], 1.32, 1.36)), 0.75);
crease('jeans', both((s) => limb(X(s, [0.0964, 0.5315, -0.0126]), X(s, [0.0888, 0.93, -0.0098]), X(s, [0.1046, 0.1045, -0.0469]), [0, 0, -1], [
  [-0.05, -0.05, 0.0042, 0.0085, 0.3 * s, 1.6], [-0.024, -0.03, 0.0054, 0.0075, -0.3 * s, 1.8], [0, 0.005, 0.0058, 0.007, 0.15, 1.5], [0.023, 0.03, 0.0052, 0.0078, 0.35 * s, 1.8], [0.052, 0.05, 0.004, 0.009, -0.25 * s, 1.6],
])), () => 1, 0.75);

// ---- packed again ----
rmSync(work, { recursive: true });
let from = 0;
const parts = bytes.map((b, i) => { const pad = Buffer.alloc((4 - (b.length % 4)) % 4); Object.assign(gltf.bufferViews[i], { byteOffset: from, byteLength: b.length }); from += b.length + pad.length; return Buffer.concat([b, pad]); });
gltf.buffers = [{ byteLength: from }];
const text = Buffer.from(JSON.stringify(gltf)), json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]), head = Buffer.alloc(12), chunk = (n, kind) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.writeUInt32LE(kind, 4); return b; };
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + from, 8);
const packed = gzipSync(Buffer.concat([head, chunk(json.length, 0x4e4f534a), json, chunk(from, 0x004e4942), ...parts]), { level: 9 });
writeFileSync(output, packed);
console.log(output, packed.length);
