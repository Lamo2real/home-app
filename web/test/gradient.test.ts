// Stripes on a lamp (src/lib/gradient.ts).
import { describe, expect, it } from 'vitest';
import { fewerPoints, morePoints, startPoints, STRIPE_WORDS, stripeCss } from '../src/lib/gradient';

const a = { x: 0.68, y: 0.31 }, b = { x: 0.21, y: 0.65 }, c = { x: 0.155, y: 0.1 };

describe('stripes', () => {
  it('begins with what runs, else the lamp’s colour and a second one that differs', () => {
    expect(startPoints([a, b, c], null, 5)).toEqual([a, b, c]);
    expect(startPoints([a, b, c], null, 2)).toEqual([a, b]);
    const own = startPoints(undefined, a, 5);
    expect(own).toHaveLength(2);
    expect(own[0]).toEqual(a);
    const blue = startPoints([], c, 5);
    expect(blue[1]).not.toEqual(blue[0]);
  });

  it('two to five colours, never outside what the lamp takes', () => {
    let points = [a, b];
    for (let i = 0; i < 6; i++) points = morePoints(points, 5);
    expect(points).toHaveLength(5);
    expect(new Set(points.map((p) => `${p.x},${p.y}`)).size).toBe(5);
    expect(morePoints([a, b, c], 3)).toEqual([a, b, c]);
    expect(morePoints([a, b], 9)).toHaveLength(3);
    expect(fewerPoints([a, b, c], 1)).toEqual([a, c]);
    expect(fewerPoints([a, b], 0)).toEqual([a, b]);
  });

  it('draws each kind: smooth, mirrored, and in blocks', () => {
    expect(STRIPE_WORDS.map(([, w]) => w)).toEqual(['Linear', 'Mirrored', 'Scattered', 'Segmented']);
    const count = (s: string) => (s.match(/#[0-9a-f]{6}/g) ?? []).length;
    expect(count(stripeCss([a, b, c], 'interpolated_palette'))).toBe(3);
    expect(count(stripeCss([a, b, c], 'interpolated_palette_mirrored'))).toBe(5);
    expect(count(stripeCss([a, b], 'segmented_palette'))).toBe(2);
    expect(count(stripeCss([a, b], 'random_pixelated'))).toBe(16);
    expect(stripeCss([a, b], 'segmented_palette')).toContain('50.00%');
  });
});
