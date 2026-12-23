/**
 * Reads a furniture model's own small file (docs/MATERIALS.md "The furniture files"): plain numbers in gzip, written by
 * scripts/pack-room-assets.mjs. Not glTF: its packed form needs WebAssembly, which the live site's security header
 * does not allow, and its plain form is five times the size.
 */
import * as THREE from 'three';

export type PackedPart = { material: string; geometry: THREE.BufferGeometry };
export type PackedPiece = { size: [number, number, number]; parts: PackedPart[] };

type Head = { size: [number, number, number]; parts: { m: string; v: number; i: number; box: [number, number][]; uv: [number, number][] | null; c: boolean }[] };

const unzig = (n: number) => (n & 1 ? -((n + 1) >> 1) : n >> 1);

/** The bytes of an unzipped file as geometry. Throws on anything that is not such a file. */
export function readPiece(bytes: Uint8Array): PackedPiece {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || view.getUint32(0) !== 0x4c4d5031) throw new Error('Not a furniture file.'); // "LMP1"
  const n = view.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n))) as Head;
  let at = 8 + n;
  /** Two streams of bytes back to whole numbers 0..65535: each is a step from the one before. */
  const wide = (count: number, put: (i: number, v: number) => void) => {
    let was = 0;
    for (let i = 0; i < count; i++) { was = (was + unzig(bytes[at + i]! | (bytes[at + count + i]! << 8))) & 65535; put(i, was); }
    at += count * 2;
  };
  const narrow = (count: number, put: (i: number, v: number) => void) => {
    let was = 0;
    for (let i = 0; i < count; i++) { was = (was + bytes[at + i]!) & 255; put(i, was); }
    at += count;
  };
  const parts = head.parts.map((p): PackedPart => {
    const g = new THREE.BufferGeometry(), pos = new Float32Array(p.v * 3), nor = new Float32Array(p.v * 3);
    for (let k = 0; k < 3; k++) { const [lo, hi] = p.box[k]!, s = (hi - lo) / 65535; wide(p.v, (i, v) => { pos[i * 3 + k] = lo + v * s; }); }
    for (let k = 0; k < 3; k++) narrow(p.v, (i, v) => { nor[i * 3 + k] = v / 127 - 1; });
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    if (p.uv) {
      const uv = new Float32Array(p.v * 2);
      for (let k = 0; k < 2; k++) { const [lo, hi] = p.uv[k]!, s = (hi - lo) / 65535; wide(p.v, (i, v) => { uv[i * 2 + k] = lo + v * s; }); }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    // Colours were kept as eyes see them, to spend the byte well; the light sums want them straight.
    const c = new Float32Array(p.v * 3).fill(1);
    if (p.c) for (let k = 0; k < 3; k++) narrow(p.v, (i, v) => { const s = v / 255; c[i * 3 + k] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    const index = new Uint16Array(p.i);
    wide(p.i, (i, v) => { index[i] = v; });
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    g.userData.shared = true;
    return { material: p.m, geometry: g };
  });
  if (at !== bytes.length) throw new Error('A furniture file of the wrong length.');
  return { size: head.size, parts };
}

/** Unzips a file with the browser's own unzipper; null where there is none (the code-built piece stays). */
export async function unzip(res: Response): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== 'function') return null;
  const raw = new Uint8Array(await res.arrayBuffer());
  // A server that already says the file is gzip has it unzipped on the way.
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return raw;
  return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
