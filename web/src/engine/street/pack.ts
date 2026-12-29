/**
 * The street's own small mesh files (docs/STREET.md "Files"): gzip, no wasm, so the site's security header stays as it
 * is. Every number is kept as the step from the one before it, low and high bytes apart, which packs far better.
 */
export type PackMesh = {
  name: string; triangles: number;
  position: Float32Array; normal: Int8Array; index: Uint16Array | Uint32Array;
  /** sRGB 0..255, four a corner. */
  color?: Uint8Array;
  /** Roughness, metalness, kind (`LOOK`), nothing. */
  look?: Uint8Array;
  uv?: Float32Array;
};
/** What a corner belongs to: plain, tinted paint, glass, tail light, head light, lamp that glows, bark, leaves, wheel, a person's clothes, hair, skin and bag, and a key with its digit (14 is shapes.ts TINT). */
export const LOOK = { plain: 0, paint: 1, glass: 2, tail: 3, head: 4, glow: 5, bark: 6, leaf: 7, wheel: 8, cloth: 9, trousers: 10, hair: 11, skin: 12, bag: 13, key: 15 } as const;

type Head = { v: number; meshes: { name: string; n: number; i: number; lo: number[]; hi: number[]; P: number; N: number; I: number; C?: number; L?: number; T?: number; uv?: [number, number] }[] };

const unzig = (z: number) => (z >>> 1) ^ -(z & 1);

function shorts(b: Uint8Array, at: number, n: number, stride: number, put: (i: number, c: number, v: number) => void) {
  for (let c = 0; c < stride; c++, at += n * 2) for (let i = 0, last = 0; i < n; i++) { last = (last + unzig(b[at + i]! | (b[at + n + i]! << 8))) & 0xffff; put(i, c, last); }
}
function bytes(b: Uint8Array, at: number, n: number, stride: number): Uint8Array {
  const out = new Uint8Array(n * stride);
  for (let c = 0; c < stride; c++, at += n) for (let i = 0, last = 0; i < n; i++) { last = (last + b[at + i]!) & 255; out[i * stride + c] = last; }
  return out;
}

export function readPack(b: Uint8Array): Map<string, PackMesh> {
  const len = new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + len))) as Head;
  if (head.v !== 1) throw new Error('street pack: unknown version');
  const body = b.subarray(4 + len), out = new Map<string, PackMesh>();
  for (const m of head.meshes) {
    const position = new Float32Array(m.n * 3), index = m.n > 65535 ? new Uint32Array(m.i) : new Uint16Array(m.i);
    shorts(body, m.P, m.n, 3, (i, c, v) => { position[i * 3 + c] = m.lo[c]! + (v / 65535) * (m.hi[c]! - m.lo[c]!); });
    for (let i = 0, last = 0; i < m.i; i++) { last += unzig(body[m.I + i]! | (body[m.I + m.i + i]! << 8) | (body[m.I + 2 * m.i + i]! << 16)); index[i] = last; }
    const mesh: PackMesh = { name: m.name, triangles: m.i / 3, position, normal: new Int8Array(bytes(body, m.N, m.n, 3).buffer), index };
    if (m.C !== undefined) mesh.color = bytes(body, m.C, m.n, 4);
    if (m.L !== undefined) mesh.look = bytes(body, m.L, m.n, 4);
    if (m.T !== undefined && m.uv) { const uv = new Float32Array(m.n * 2), [a, z] = m.uv; shorts(body, m.T, m.n, 2, (i, c, v) => { uv[i * 2 + c] = a + (v / 65535) * (z - a); }); mesh.uv = uv; }
    out.set(m.name, mesh);
  }
  return out;
}

/** Unpacks gzip in the browser itself. A server that already unpacked it on the way is fine too. */
export async function gunzip(buf: ArrayBuffer): Promise<Uint8Array> {
  const b = new Uint8Array(buf);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;
  const stream = new Response(buf).body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
