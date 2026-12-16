/** The floor pictures of the Plan's picture look (lib/plan-floors.ts, docs/LAYOUT-EDITOR.md "The picture look"). */
import { describe, expect, it } from 'vitest';
import { BOARD_SPREAD, carpetPixels, meanLightness, rugPixels, tilePixels, woodPixels, type Pixels } from '../src/lib/plan-floors';
import { plankLayout, TILE_M } from '../src/lib/plan-look';

const px = (p: Pixels, x: number, y: number) => { const o = (y * p.w + x) * 4; return (p.data[o]! + p.data[o + 1]! + p.data[o + 2]!) / 3; };
const opaque = (p: Pixels) => { for (let i = 3; i < p.data.length; i += 4) if (p.data[i] !== 255) return false; return true; };

describe('woodPixels', () => {
  const W = 480, H = Math.round((480 * TILE_M.wood.h) / TILE_M.wood.w);
  const p = woodPixels(W, H);
  it('fills every pixel, the same every time', () => {
    expect(opaque(p)).toBe(true);
    expect(woodPixels(W, H).data).toEqual(p.data);
  });
  it('keeps boards within about 5 % of each other, with grain inside each board', () => {
    const k = W / TILE_M.wood.w;
    const means = plankLayout().filter((q) => q.x >= 0 && q.x + q.w <= TILE_M.wood.w).map((q) => {
      const x0 = Math.round(q.x * k) + 3, x1 = Math.round((q.x + q.w) * k) - 3, y0 = Math.round((q.y * H) / TILE_M.wood.h) + 3, y1 = Math.round(((q.y + q.h) * H) / TILE_M.wood.h) - 3;
      return meanLightness(p, x0, y0, x1, y1);
    });
    const lo = Math.min(...means), hi = Math.max(...means);
    expect((hi - lo) / hi).toBeLessThan(BOARD_SPREAD * 1.6);
    // Inside one board the grain moves the lightness about: it is not a flat block.
    const row = Array.from({ length: 14 }, (_, y) => px(p, 40, y));
    expect(Math.max(...row) - Math.min(...row)).toBeGreaterThan(6);
  });
  it('meets itself at the edges (no seam where repeats join)', () => {
    let d = 0;
    for (let y = 4; y < H - 4; y += 7) d += Math.abs(px(p, 0, y) - px(p, W - 1, y));
    expect(d / Math.floor((H - 8) / 7)).toBeLessThan(14);
  });
});

describe('tilePixels, carpetPixels, rugPixels', () => {
  it('gives tiles a grout at least 2 px wide and darker than the tiles', () => {
    const t = tilePixels(240, 240, 2.4, 0.3, [233, 229, 222], 3, false);
    expect(opaque(t)).toBe(true);
    expect(px(t, 29, 15)).toBeLessThan(px(t, 15, 15) * 0.85); // the 2 px either side of a joint
    expect(px(t, 30, 15)).toBeLessThan(px(t, 15, 15) * 0.85);
    // Tiles differ a little from each other.
    const tiles = Array.from({ length: 6 }, (_, i) => meanLightness(t, i * 30 + 5, 5, i * 30 + 25, 25));
    expect(Math.max(...tiles) - Math.min(...tiles)).toBeGreaterThan(1);
  });
  it('gives carpet a nap (no flat colour)', () => {
    const c = carpetPixels(120, 120);
    const v = Array.from({ length: 40 }, (_, i) => px(c, i, 7));
    expect(Math.max(...v) - Math.min(...v)).toBeGreaterThan(8);
  });
  it('weaves the rug: blocks on cream with soft edges', () => {
    const r = rugPixels(160);
    expect(opaque(r)).toBe(true);
    expect(px(r, 20, 20)).toBeLessThan(px(r, 60, 20) - 40); // a block, and the cream field beside it
  });
});
