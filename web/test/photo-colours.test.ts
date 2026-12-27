import { describe, expect, it } from 'vitest';
import { photoColours, photoLights } from '../src/lib/photo-colours';

/** A picture drawn here: blocks of one colour each, as many pixels as said. Never a real photo. */
const picture = (...blocks: [number, number, number, number][]) =>
  blocks.flatMap(([count, r, g, b]) => Array.from({ length: count }, () => [r, g, b, 255]).flat());

describe('the colours of a photo (docs/MODES.md "New from a photo")', () => {
  it('finds up to five, the ones that cover most first', () => {
    const got = photoColours(picture([50, 0, 0, 220], [40, 220, 0, 0], [30, 0, 200, 0], [20, 230, 210, 0], [10, 200, 0, 200], [5, 0, 200, 200]));
    expect(got).toHaveLength(5);
    expect(got[0]!.hex).toBe('#0000ff');
    expect(got[1]!.hex).toBe('#ff0000');
    for (const c of got) { expect(c.xy.x).toBeGreaterThan(0); expect(c.xy.y).toBeGreaterThan(0); }
  });

  it('leaves out near black, and one colour is one colour', () => {
    expect(photoColours(picture([80, 5, 5, 5], [10, 0, 120, 255], [10, 0, 118, 250]))).toHaveLength(1);
    expect(photoColours(picture([80, 5, 5, 5]))).toEqual([]);
  });

  it('hands them round the lamps', () => {
    const colours = photoColours(picture([10, 0, 0, 255], [9, 255, 0, 0]));
    const lights = photoLights(colours, ['a', 'b', 'c']);
    expect(lights.a).toEqual({ on: true, brightness: 60, xy: colours[0]!.xy });
    expect(lights.c).toEqual(lights.a);
    expect(lights.b!.xy).toEqual(colours[1]!.xy);
    expect(photoLights([], ['a'])).toEqual({});
  });
});
