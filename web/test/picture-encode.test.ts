/** Pictures in the graphics card's own small formats (docs/MATERIALS.md "Graphics memory"): read back as a card reads them. */
import { describe, expect, it } from 'vitest';
import { ENCODE, halved, pyramid, sortOf, type Level } from '../src/engine/pictures/encode';

const make = (width: number, height: number, at: (x: number, y: number) => number[]): Level => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...at(x, y).map((v) => Math.max(0, Math.min(255, Math.round(v)))), 255].slice(0, 4), (y * width + x) * 4);
  return { data, width, height };
};
/** Wood-like: long grain, a slow change of tone, and a little noise. */
const wood = make(64, 64, (x, y) => { const g = 22 * Math.sin(y * 0.7 + Math.sin(x * 0.05) * 3) + 6 * Math.sin(x * 12.9 + y * 78.2); return [165 + g, 128 + g * 0.8, 94 + g * 0.6]; });
const plaster = make(64, 64, (x, y) => { const g = 3 * Math.sin(x * 0.3) + 2 * Math.cos(y * 0.4); return [226 + g, 221 + g, 212 + g]; });

function readBc1(l: Level): Level {
  const bw = Math.ceil(l.width / 4);
  return make(l.width, l.height, (x, y) => {
    const o = ((y >> 2) * bw + (x >> 2)) * 8, c = [l.data[o]! | (l.data[o + 1]! << 8), l.data[o + 2]! | (l.data[o + 3]! << 8)], k = (l.data[o + 4 + (y & 3)]! >> ((x & 3) * 2)) & 3;
    const e = c.map((v) => [((v >> 11) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31]);
    if (c[0]! <= c[1]!) expect(k).toBe(0); // the other choices would mean black or see-through
    const s = [1, 0, 2 / 3, 1 / 3][k]!;
    return [0, 1, 2].map((q) => e[0]![q]! * s + e[1]![q]! * (1 - s));
  });
}
function readEtc(l: Level): Level {
  const T = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]], bw = Math.ceil(l.width / 4);
  return make(l.width, l.height, (x, y) => {
    const o = ((y >> 2) * bw + (x >> 2)) * 8, d = l.data.subarray(o, o + 8), px = x & 3, py = y & 3, flip = d[3]! & 1, second = flip ? py > 1 : px > 1, bit = px * 4 + py;
    const base = [0, 1, 2].map((q) => {
      if (!(d[3]! & 2)) return (second ? d[q]! & 15 : d[q]! >> 4) * 17;
      const a = d[q]! >> 3, step = ((d[q]! & 7) << 29) >> 29, v = second ? a + step : a;
      expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(31); // past that an ETC2 card reads another kind of block
      return (v << 3) | (v >> 2);
    });
    const hi = (((d[4]! << 8) | d[5]!) >> bit) & 1, lo = (((d[6]! << 8) | d[7]!) >> bit) & 1, m = T[second ? (d[3]! >> 2) & 7 : d[3]! >> 5]![lo]!;
    return base.map((v) => v + (hi ? -m : m));
  });
}
function readBc5(l: Level): Level {
  const bw = Math.ceil(l.width / 4);
  const one = (o: number, i: number) => {
    const a = l.data[o]!, b = l.data[o + 1]!; let bits = 0n;
    for (let k = 5; k >= 0; k--) bits = (bits << 8n) | BigInt(l.data[o + 2 + k]!);
    const k = Number((bits >> BigInt(i * 3)) & 7n);
    return k === 0 ? a : k === 1 ? b : ((8 - k) * a + (k - 1) * b) / 7;
  };
  return make(l.width, l.height, (x, y) => { const o = ((y >> 2) * bw + (x >> 2)) * 16, i = (y & 3) * 4 + (x & 3); return [one(o, i), one(o + 8, i), 0]; });
}
const apart = (a: Level, b: Level, n = 3) => { let s = 0; for (let i = 0; i < a.data.length; i += 4) for (let q = 0; q < n; q++) s += Math.abs(a.data[i + q]! - b.data[i + q]!); return s / ((a.data.length / 4) * n); };

describe('squeezed pictures', () => {
  it('keep their colours: a point is a few steps of 255 off at most, on a computer and on a phone', () => {
    expect(apart(readBc1(ENCODE.bc1(wood)), wood)).toBeLessThan(3);
    expect(apart(readBc1(ENCODE.bc1(plaster)), plaster)).toBeLessThan(1.6);
    expect(apart(readEtc(ENCODE.etc(wood)), wood)).toBeLessThan(5);
    expect(apart(readEtc(ENCODE.etc(plaster)), plaster)).toBeLessThan(2.5);
  });
  it('take an eighth of the memory, and a relief a quarter', () => {
    expect(ENCODE.bc1(wood).data.length * 8).toBe(wood.data.length);
    expect(ENCODE.etc(wood).data.length * 8).toBe(wood.data.length);
    expect(ENCODE.bc5(wood).data.length * 4).toBe(wood.data.length);
    expect(ENCODE.rg(wood).data.length * 2).toBe(wood.data.length);
  });
  it('hold a relief to a step or two', () => { expect(apart(readBc5(ENCODE.bc5(wood)), wood, 2)).toBeLessThan(2.5); });
  it('one plain colour stays one colour', () => {
    const p = make(8, 8, () => [200, 100, 50]);
    for (const q of [readBc1(ENCODE.bc1(p)), readEtc(ENCODE.etc(p))]) { expect(apart(q, p)).toBeLessThan(5); expect(new Set(Array.from({ length: 64 }, (_, i) => q.data[i * 4])).size).toBe(1); }
  });
  it('come with every smaller copy, mixed as light', () => {
    expect(pyramid(make(12, 12, () => [1, 1, 1]), true).map((l) => l.width)).toEqual([12, 6, 3, 1]);
    const board = make(2, 2, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]));
    expect(halved(board, true).data[0]).toBe(188);
    expect(halved(board, false).data[0]).toBe(128);
  });
  it('are only made of what bears it', () => {
    expect(sortOf(wood, true)).toBe('colour');
    expect(sortOf(wood, false)).toBeNull();
    expect(sortOf(make(64, 64, (x) => { const a = Math.sin(x) * 0.3; return [127.5 + 127.5 * Math.sin(a), 127.5, 127.5 + 127.5 * Math.cos(a)]; }), false)).toBe('two');
    expect(sortOf(make(64, 64, (x) => [255, x, 0]), false)).toBe('two');
    const leaf = make(64, 64, () => [90, 110, 50]);
    leaf.data[3] = 0;
    expect(sortOf(leaf, true)).toBeNull();
  });
});
