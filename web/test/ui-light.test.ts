import { describe, expect, it } from 'vitest';
import { DARK_BELOW, FIXED_SKY, HOME_HEADING, lampLevel, LIGHT_ABOVE, lightVars, uiLight, type SkyLight } from '../src/ui/look/ui-light';

/** The light on the interface (docs/LOOK.md "One light"). */
const PHONE = HOME_HEADING + Math.PI / 2;
const sun = (altitude: number, azimuth: number, direct = 1): SkyLight => {
  const a = (altitude * Math.PI) / 180, z = (azimuth * Math.PI) / 180;
  return { altitude, dir: [Math.sin(z) * Math.cos(a), Math.sin(a), -Math.cos(z) * Math.cos(a)], direct };
};

describe('the light of the five fixed skies', () => {
  it.each([
    // sky, warm, lx on a computer, lx on a phone, ly, reach, soft
    ['sunrise', 0.77, 0.95, 0.03, 0.5, 1, 0.35],
    ['afternoon', 0, 0.87, -0.38, 1, 0.15, 0.5],
    ['sunset', 0.96, -0.49, -0.81, 0.5, 1, 0.35],
  ] as const)('%s is day, lit from where the home is lit', (sky, warm, lx, phone, ly, reach, soft) => {
    const l = uiLight(FIXED_SKY[sky]);
    expect(l).toMatchObject({ finish: 'day', warm, lx, ly, reach, soft });
    expect(uiLight(FIXED_SKY[sky], 0, PHONE).lx).toBe(phone);
  });
  it.each(['blue_hour', 'night'] as const)('%s is dark, lit softly from above', (sky) => {
    expect(uiLight(FIXED_SKY[sky])).toMatchObject({ finish: 'night', warm: 0, lx: -0.25, ly: 1, reach: 0.15, soft: 1, spill: 1 });
  });
});

describe('the live sky', () => {
  it('a low winter sun throws long shadows; clouds take them away and make them soft', () => {
    const clear = uiLight(sun(7, 180)), grey = uiLight(sun(7, 180, 0));
    expect(clear.reach).toBeGreaterThan(0.9);
    expect(clear.warm).toBeGreaterThan(0);
    expect(grey.reach).toBeLessThan(0.2);
    expect(grey.soft).toBeGreaterThan(0.9);
    expect(grey.warm).toBeLessThan(clear.warm);
  });
  it('every number stays inside its limits, whatever the sky', () => {
    for (let alt = -30; alt <= 60; alt += 3) for (let az = 0; az < 360; az += 45) for (const d of [0, 0.4, 1]) {
      const l = uiLight(sun(alt, az, d), 0.5);
      expect(Math.abs(l.lx)).toBeLessThanOrEqual(1);
      expect(l.ly).toBeGreaterThanOrEqual(0.5);
      for (const v of [l.warm, l.reach, l.soft, l.spill, l.lamps]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    }
  });
  it('at dusk it turns dark once, and light once in the morning', () => {
    let was: 'day' | 'night' | null = null, turns = 0;
    for (let i = 0; i < 400; i++) {
      // The sun sinks from 3 to -7 degrees and shakes a little on its way (weather and rounding).
      const alt = 3 - i / 40 + Math.sin(i * 1.7) * 0.6, next: 'day' | 'night' = uiLight(sun(alt, 300), 0, HOME_HEADING, was).finish;
      if (was && next !== was) turns++;
      was = next;
    }
    expect(turns).toBe(1);
    expect(uiLight(sun(DARK_BELOW + 1, 300), 0, HOME_HEADING, 'night').finish).toBe('night');
    expect(uiLight(sun(LIGHT_ABOVE + 0.1, 60), 0, HOME_HEADING, 'night').finish).toBe('day');
  });
});

it('lamps: only those that are on and answer give light; four at full are enough', () => {
  const on = (brightness: number, more = {}) => ({ on: true, brightness, ...more });
  expect(lampLevel([])).toBe(0);
  expect(lampLevel([on(50), { on: false, brightness: 100 }, on(50, { reachable: false })])).toBeCloseTo(0.125);
  expect(lampLevel(Array.from({ length: 9 }, () => on(100)))).toBe(1);
});

it('what goes on the page is numbers only, never "-0" or an empty word', () => {
  const v = lightVars(uiLight(FIXED_SKY.sunset, 0.3));
  expect(v['--low-sun']).toBe('96%');
  for (const [k, x] of Object.entries(v)) { expect(k).toMatch(/^--/); expect(x).toMatch(/^-?\d+(\.\d+)?%?$/); expect(x).not.toBe('-0'); }
});
