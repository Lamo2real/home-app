import { describe, expect, it } from 'vitest';
import { kelvinToMirek, mirekToKelvin, rgbToXy, xyToRgb, mirekToRgb } from '../src/lib/color';

describe('color', () => {
  it('round-trips kelvin and mirek', () => {
    expect(mirekToKelvin(kelvinToMirek(2700))).toBeCloseTo(2703, -1);
  });
  it('warm light is redder than cool light', () => {
    const warm = mirekToRgb(454);
    const cool = mirekToRgb(153);
    expect(warm[0] - warm[2]).toBeGreaterThan(cool[0] - cool[2]);
  });
  it('xy round trip keeps the hue family', () => {
    const xy = rgbToXy([1, 0, 0]);
    const [r, g, b] = xyToRgb(xy);
    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(b);
  });
});
