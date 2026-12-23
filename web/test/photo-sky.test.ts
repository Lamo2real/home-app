import { describe, expect, it } from 'vitest';
import { exposure, photoSky, skyStep, whiteBalance, type SkyIn } from '../src/lib/photo-sky';

/** The sky in a photograph (docs/LOOK.md "Photographs"). */
const at = (altitude: number, direct = 1, way = 200): SkyIn => {
  const a = (altitude * Math.PI) / 180, w = (way * Math.PI) / 180;
  return { altitude, dir: [Math.sin(w) * Math.cos(a), Math.sin(a), Math.cos(w) * Math.cos(a)], direct };
};
const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

describe('steps: a photograph is only made again when the light has really changed', () => {
  it('the whole night is one', () => {
    expect(new Set([-7, -12, -30, -50].map((a) => skyStep(at(a, 0)).key))).toEqual(new Set(['night']));
  });
  it('a few minutes and a passing cloud change nothing; an hour does', () => {
    expect(skyStep(at(30)).key).toBe(skyStep(at(31, 0.96, 201)).key);
    expect(skyStep(at(30)).key).not.toBe(skyStep(at(38, 1, 215)).key);
    expect(skyStep(at(30)).key).not.toBe(skyStep(at(30, 0.2)).key);
  });
  it('without sun the way it would come from does not matter', () => {
    expect(skyStep(at(30, 0, 100)).key).toBe(skyStep(at(30, 0, 250)).key);
  });
  it('a day has a few dozen photographs in it at most', () => {
    const keys = new Set(Array.from({ length: 24 * 60 }, (_, m) => skyStep(at(55 * Math.sin(((m / 60 - 6) / 12) * Math.PI), 1, (m / 1440) * 360)).key));
    expect(keys.size).toBeLessThan(120);
  });
});

describe('the light', () => {
  it('day is far brighter than night, and night is never black', () => {
    const day = photoSky(at(40)), night = photoSky(at(-20, 0));
    expect(lum(day.zenith)).toBeGreaterThan(500 * lum(night.zenith));
    expect(night.sun).toBeNull();
    expect(Math.min(...night.amb)).toBeGreaterThan(0);
    expect(day).toMatchObject({ day: 1 });
    expect(night).toMatchObject({ day: 0 });
  });
  it('a low sun is orange, a high one nearly white; clouds take it away', () => {
    const low = photoSky(at(3)).sun!, high = photoSky(at(50)).sun!;
    expect(low[0] / low[2]).toBeGreaterThan(2 * (high[0] / high[2]));
    expect(photoSky(at(50, 0)).sun).toBeNull();
  });
  it('goes from night to day without a step', () => {
    let was = lum(photoSky(at(-10, 0)).zenith);
    for (let a = -9.5; a <= 20; a += 0.5) { const n = lum(photoSky(at(a, 0)).zenith); expect(n).toBeGreaterThanOrEqual(was * 0.999); expect(n).toBeLessThan(was * 2.4); was = n; }
  });
});

describe('how much the picture is lifted', () => {
  it('by day a room always comes out about as bright', () => {
    expect(exposure(2, 1) * 2).toBeCloseTo(0.4);
    expect(exposure(0.1, 1) * 0.1).toBeCloseTo(0.4);
  });
  it('after dark a bright scene stays brighter than a night light, and a room with its lamps off is dark', () => {
    const shown = (avg: number, lit = 1) => exposure(avg, 0, lit) * avg;
    expect(shown(1)).toBeGreaterThan(2 * shown(0.1));
    expect(shown(0.02, 0)).toBeLessThan(shown(0.02, 0.5));
    expect(shown(0.02, 0.5)).toBeLessThan(shown(0.02, 1));
  });
  it('white is lamplight after dark and daylight by day', () => {
    expect(whiteBalance(1)).toEqual([1, 1, expect.closeTo(1.02)]);
    expect(whiteBalance(0)[2]).toBeGreaterThan(2);
  });
});
