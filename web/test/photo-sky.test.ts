import { describe, expect, it } from 'vitest';
import { DAY_LOOK, brightness, coolness, dimness, exposure, lampShare, lifted, photoSky, seenLamp, skyStep, whiteBalance, type SkyIn } from '../src/lib/photo-sky';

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
  it('the edge of the sky is orange at sunset, less so behind clouds, and not at noon or at night', () => {
    const edge = (s: SkyIn) => { const { horizon: h, low } = photoSky(s); return { warm: h[0] / h[2], low }; };
    const noon = edge(at(40)), set = edge(at(0)), grey = edge(at(0, 0)), dark = edge(at(-20, 0));
    expect(set.warm).toBeGreaterThan(1.8 * noon.warm);
    expect(set.low).toBeGreaterThan(0.9);
    expect(grey.low).toBeLessThan(0.5);
    expect([noon.low, dark.low]).toEqual([0, 0]);
    expect(edge(at(6)).low).toBeLessThan(set.low);
  });
  it('goes from night to day without a step', () => {
    let was = lum(photoSky(at(-10, 0)).zenith);
    for (let a = -9.5; a <= 20; a += 0.5) { const n = lum(photoSky(at(a, 0)).zenith); expect(n).toBeGreaterThanOrEqual(was * 0.999); expect(n).toBeLessThan(was * 2.4); was = n; }
  });
});

describe('how much the picture is lifted', () => {
  it('by day a room always comes out about as bright', () => {
    expect(exposure(2, 1) * 2).toBeCloseTo(DAY_LOOK);
    expect(exposure(0.1, 1) * 0.1).toBeCloseTo(DAY_LOOK);
  });
  it('after dark a bright scene stays brighter than a night light, and a room with its lamps off is dark', () => {
    const shown = (avg: number, lit = 1) => exposure(avg, 0, lit) * avg;
    expect(shown(1)).toBeGreaterThan(2 * shown(0.1));
    expect(shown(0.02, 0)).toBeLessThan(shown(0.02, 0.5));
    expect(shown(0.02, 0.5)).toBeLessThan(shown(0.02, 1));
    // The faintest lamp of the room is still seen to be on, and stays well under an evening.
    expect(shown(0.005)).toBeCloseTo(0.07);
    expect(shown(0.005)).toBeGreaterThan(3 * shown(0.005, 0));
    expect(shown(0.005)).toBeLessThan(0.5 * shown(0.3));
  });
  it('a scene with its lamps low has a darker, warmer picture; a bright one and the day are as before', () => {
    expect(dimness(0)).toBe(0);
    expect(dimness(0.8)).toBe(0);
    expect(dimness(0.04)).toBe(1);
    expect(dimness(0.2)).toBeGreaterThan(dimness(0.3));
    expect(exposure(0.3, 0, 1, 1)).toBeLessThan(0.5 * exposure(0.3, 0, 1, 0));
    const low = whiteBalance(0, 1), full = whiteBalance(0);
    expect(low[0] / low[2]).toBeGreaterThan(full[0] / full[2]);
    expect(whiteBalance(1, 1)).toEqual(whiteBalance(1));
  });
  it('as small as a stamp only a night light is dark, a dinner is lifted, and light to work by is told from light to read by', () => {
    expect(dimness(0.05, true)).toBe(1);
    expect(dimness(0.15, true)).toBe(0);
    expect(dimness(0.15)).toBeGreaterThan(0.5);
    expect(lifted(0.05)).toBe(0);
    expect(lifted(0.15)).toBe(1);
    expect(lifted(0.55)).toBe(0);
    expect(coolness([1, 0.62, 0.38])).toBeGreaterThan(0.7); // 4000 K
    expect(coolness([1, 0.5, 0.23])).toBe(0); // 3300 K
    expect(coolness([0.3, 0.1, 1])).toBe(0); // a coloured lamp
  });
  it('light to read or work by is brighter in its picture than an evening’s', () => {
    expect(brightness(0.5)).toBe(0);
    expect(brightness(1)).toBe(1);
    expect(exposure(0.3, 0, 1, 0, brightness(0.8))).toBeGreaterThan(1.3 * exposure(0.3, 0));
    expect(exposure(0.3, 1, 1, 0, 1)).toBe(exposure(0.3, 1)); // by day nothing changes
  });
  it('lamps are nearly lost in daylight, and all there is after dark', () => {
    expect(lampShare(0)).toBe(1);
    expect(lampShare(1)).toBeGreaterThan(0);
    expect(lampShare(1)).toBeLessThan(0.2);
  });
  it('white is lamplight after dark and daylight by day', () => {
    for (const v of whiteBalance(1)) expect(Math.abs(v - 1)).toBeLessThan(0.05);
    // Half way only: a warm lamp still looks warm next to a white one.
    const [r, , b] = whiteBalance(0);
    expect(b / r).toBeGreaterThan(1.8);
    expect(b / r).toBeLessThan(2.4);
    // The eye gets used to a very warm lamp, not all the way; a coloured one keeps its colour, and by day nothing changes.
    const amber = [1, 0.26, 0.02] as const, seen = seenLamp(amber, 0);
    expect(seen[0]).toBe(1);
    expect(seen[1]).toBeGreaterThan(0.38);
    expect(seen[2]).toBeGreaterThan(0.12);
    expect(seen[2]).toBeLessThan(seen[1]);
    expect(seenLamp(amber, 1)).toEqual(amber);
    for (const own of [[0.1, 0.05, 1], [1, 0.05, 0.02], [1, 0.8, 0.6]] as const) expect(seenLamp(own, 0)).toEqual(own);
  });
});
