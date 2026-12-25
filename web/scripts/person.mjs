/**
 * Makes the file of the person you walk with (docs/WALK.md "The figure") out of the model as it was built:
 *   node web/scripts/person.mjs person.glb person-6.bin
 *
 * The live site's rules allow no WebAssembly, which the usual packing of a model needs. So this unpacks it, leaves out
 * the clips (lib/gait.ts moves him), has him stand as his Idle clip begins, notes how his hand is held when he reaches
 * for something, and packs the plain model with gzip, which every browser unpacks by itself. Hosted files are kept for a
 * year: a new model needs a new name. person-folds.mjs then puts the folds in his jeans.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const PACKED = 'EXT_meshopt_compression';
const [input, output] = process.argv.slice(2);
await MeshoptDecoder.ready;
const file = readFileSync(input), length = file.readUInt32LE(12), gltf = JSON.parse(file.subarray(20, 20 + length)), bin = file.subarray(28 + length);

/** The bytes of a buffer view, unpacked. */
const bytesOf = (v) => {
  const p = v.extensions?.[PACKED];
  if (!p) return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  const out = Buffer.alloc(p.count * p.byteStride);
  MeshoptDecoder.decodeGltfBuffer(out, p.count, p.byteStride, bin.subarray(p.byteOffset ?? 0, (p.byteOffset ?? 0) + p.byteLength), p.mode, p.filter);
  return out;
};
const views = gltf.bufferViews.map((v) => ({ bytes: bytesOf(v), byteStride: v.byteStride, target: v.target }));

// ---- how he stands, and how he holds his hand ----
const SIZE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5126: 4 }, FULL = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }, PARTS = { SCALAR: 1, VEC3: 3, VEC4: 4 };
/** One entry of an accessor. */
const entry = (index, k) => {
  const a = gltf.accessors[index], v = views[a.bufferView], n = PARTS[a.type], size = SIZE[a.componentType], at = (a.byteOffset ?? 0) + k * (v.byteStride ?? n * size);
  return Array.from({ length: n }, (_, c) => {
    const o = at + c * size, b = v.bytes;
    const raw = { 5120: () => b.readInt8(o), 5121: () => b.readUInt8(o), 5122: () => b.readInt16LE(o), 5123: () => b.readUInt16LE(o), 5126: () => b.readFloatLE(o) }[a.componentType]();
    return +(a.normalized ? raw / FULL[a.componentType] : raw).toFixed(6);
  });
};
const channels = (clip) => { const a = gltf.animations.find((x) => x.name === clip); return a.channels.map((c) => ({ node: gltf.nodes[c.target.node], path: c.target.path, ...a.samplers[c.sampler] })); };
for (const c of channels('Idle')) c.node[c.path] = entry(c.output, 0);
/** His right hand where it touches, 0.22 s into the reaching clip: how each finger is turned on the bone before it. */
const hand = {};
for (const c of channels('Reach_Mid')) {
  if (!/^(hand|index|middle|ring|pinky|thumb)/.test(c.node.name)) continue;
  const times = Array.from({ length: gltf.accessors[c.input].count }, (_, k) => entry(c.input, k)[0]);
  hand[c.node.name] = entry(c.output, times.findIndex((t) => t >= 0.22));
}
gltf.scenes[0].extras = { eyeHeight: gltf.scenes[0].extras.eyeHeight, hand };
delete gltf.animations;

// ---- only what is still used, packed again ----
const used = [...new Set([...gltf.meshes.flatMap((m) => m.primitives.flatMap((p) => [p.indices, ...Object.values(p.attributes)])), ...gltf.skins.map((s) => s.inverseBindMatrices)])].sort((a, b) => a - b);
const accessor = new Map(used.map((a, i) => [a, i]));
for (const m of gltf.meshes) for (const p of m.primitives) { p.indices = accessor.get(p.indices); for (const k in p.attributes) p.attributes[k] = accessor.get(p.attributes[k]); }
for (const s of gltf.skins) s.inverseBindMatrices = accessor.get(s.inverseBindMatrices);
gltf.accessors = used.map((a) => gltf.accessors[a]);
const kept = [...new Set([...gltf.accessors, ...gltf.images].map((x) => x.bufferView))].sort((a, b) => a - b), view = new Map(kept.map((v, i) => [v, i]));
for (const x of [...gltf.accessors, ...gltf.images]) x.bufferView = view.get(x.bufferView);
const parts = [];
let at = 0;
const put = (b) => { parts.push(b); at += b.length; const over = (4 - (at % 4)) % 4; if (over) { parts.push(Buffer.alloc(over)); at += over; } };
gltf.bufferViews = kept.map((v) => { const { bytes, byteStride, target } = views[v], out = { buffer: 0, byteOffset: at, byteLength: bytes.length, byteStride, target }; put(bytes); return out; });
gltf.buffers = [{ byteLength: at }];
for (const k of ['extensionsUsed', 'extensionsRequired']) gltf[k] = gltf[k].filter((e) => e !== PACKED);

const chunk = (kind, body, fill) => { const over = (4 - (body.length % 4)) % 4, head = Buffer.alloc(8); head.writeUInt32LE(body.length + over, 0); head.write(kind, 4, 'latin1'); return Buffer.concat([head, body, Buffer.alloc(over, fill)]); };
const body = Buffer.concat([chunk('JSON', Buffer.from(JSON.stringify(gltf)), 32), chunk('BIN\0', Buffer.concat(parts), 0)]), head = Buffer.alloc(12);
head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(body.length + 12, 8);
const plain = Buffer.concat([head, body]), packed = gzipSync(plain, { level: 9 });
writeFileSync(output, packed);
console.log(`${output}: ${packed.length} bytes, ${plain.length} unpacked, hand ${Object.keys(hand).length} bones`);
