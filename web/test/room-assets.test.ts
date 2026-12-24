/**
 * The rooms' files as they ship (docs/MATERIALS.md "Two sizes", "The furniture files"): each one is there, named by its
 * own content, says nothing about who made or took it, and the phone's set stays small. A furniture file reads back.
 */
import { describe, expect, it } from 'vitest';
import { readPiece } from '../src/engine/furniture/pack';
import { PIECE_FILES, SURFACE_FILES } from '../src/engine/materials/files';
import { asset, assetText, assetsIn, sha256, unzipped } from './files';

type Mat = { color?: readonly string[]; normal?: readonly string[]; orm?: readonly string[] };
const surfaces = Object.values(SURFACE_FILES) as unknown as { large: Record<string, string>; small: Record<string, string> }[];
const pieces = Object.entries(PIECE_FILES) as unknown as [string, { file: string; size: readonly number[]; mats: Record<string, Mat> }][];
const pics = (m: Mat, n: number) => [m.color, m.normal, m.orm].flatMap((f) => (f ? [`furniture/${f[n]}`] : []));
const set = (n: 0 | 1) => new Set([...surfaces.flatMap((s) => Object.values(n ? s.small : s.large)).map((f) => `room/${f}`), ...pieces.flatMap(([, p]) => Object.values(p.mats).flatMap((m) => pics(m, n)))]);

/** A WebP file's size in dots and the names of its parts. */
function webp(b: Uint8Array) {
  const text = (at: number) => String.fromCharCode(...b.subarray(at, at + 4)), v = new DataView(b.buffer), three = (at: number) => v.getUint16(at, true) | (b[at + 2]! << 16);
  expect(text(0) + text(8)).toBe('RIFFWEBP');
  const parts: string[] = [];
  let w = 0, h = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = text(at), n = v.getUint32(at + 4, true), d = at + 8;
    parts.push(id);
    if (id === 'VP8X') { w = three(d + 4) + 1; h = three(d + 7) + 1; }
    else if (id === 'VP8 ' && !w) { w = v.getUint16(d + 6, true) & 0x3fff; h = v.getUint16(d + 8, true) & 0x3fff; }
    else if (id === 'VP8L' && !w) { const x = v.getUint32(d + 1, true); w = (x & 0x3fff) + 1; h = ((x >> 14) & 0x3fff) + 1; }
    at = d + n + (n & 1);
  }
  return { w, h, parts };
}

describe('the rooms’ files', () => {
  it('are all there, all used, and named by their content', () => {
    const used = new Set([...set(0), ...set(1), ...pieces.map(([, p]) => `furniture/${p.file}`)]);
    const there = ['room', 'furniture'].flatMap((d) => assetsIn(d).filter((f) => !f.endsWith('.txt')).map((f) => `${d}/${f}`));
    expect(there.sort()).toEqual([...used].sort());
    for (const f of there) expect(f.split('.').at(-2), f).toBe(sha256(asset(f)).slice(0, 8));
  });

  it('hold a picture and nothing else: no camera notes, no names, no places', () => {
    for (const f of new Set([...set(0), ...set(1)])) expect(webp(asset(f)).parts.filter((p) => !['VP8 ', 'VP8L', 'VP8X', 'ALPH'].includes(p)), f).toEqual([]);
  });

  it('take a phone under 120 MB of picture memory, even if a home had every surface and every piece', () => {
    let bytes = 0;
    for (const f of set(1)) { const { w, h } = webp(asset(f)); expect(Math.max(w, h), f).toBeLessThanOrEqual(1024); bytes += (w * h * 4 * 4) / 3; }
    expect(bytes / 1048576).toBeLessThan(120);
  });

  it('furniture reads back: whole shapes at their own size, each part with a material that is known', () => {
    for (const [id, p] of pieces) {
      const got = readPiece(unzipped(`furniture/${p.file}`));
      expect(got.size, id).toEqual([...p.size]);
      expect(got.parts.map((x) => x.material).sort(), id).toEqual(Object.keys(p.mats).sort());
      for (const { geometry: g, material } of got.parts) {
        const pos = g.getAttribute('position'), nor = g.getAttribute('normal'), index = g.getIndex()!;
        expect(index.count % 3).toBe(0);
        expect(Math.max(...Array.from(index.array)), id).toBeLessThan(pos.count);
        for (let i = 0; i < nor.count; i += 97) expect(Math.hypot(nor.getX(i), nor.getY(i), nor.getZ(i))).toBeCloseTo(1, 1);
        expect(!!g.getAttribute('uv'), `${id} ${material}`).toBe(pics(p.mats[material]!, 0).length > 0);
        expect(g.userData.shared).toBe(true);
      }
      // Its foot is on the floor; the basin hangs.
      const y0 = Math.min(...got.parts.map((x) => x.geometry.boundingBox!.min.y));
      expect(Math.abs(y0), id).toBeLessThan(id === 'sink' ? 0.25 : 0.02);
    }
  });

  it('says no to a file that is not one', () => {
    expect(() => readPiece(new Uint8Array(4))).toThrow();
    expect(() => readPiece(new TextEncoder().encode('<!doctype html><html></html>'))).toThrow();
    const [, first] = pieces[0]!, whole = unzipped(`furniture/${first.file}`);
    expect(() => readPiece(whole.subarray(0, whole.length - 10))).toThrow();
  });

  it('are named with their makers', () => {
    const room = assetText('room/CREDITS.txt'), furniture = assetText('furniture/CREDITS.txt');
    for (const id of Object.keys(SURFACE_FILES)) expect(room).toContain(id);
    for (const [id] of pieces) expect(furniture).toContain(id);
  });
});
