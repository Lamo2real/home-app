import { describe, expect, it } from 'vitest';
import { kelvinToMirek } from '../src/lib/color';
import { glowVars, lampGlow, rgbOf, whiteFor } from '../src/ui/look/glow';
import { WALL, wallColour } from '../src/ui/look/light';
import { stylesheet } from './stylesheet';

/** True lamp light (docs/LOOK.md "True lamp light"): the colours measured for the mock-up, kept. */
const DAY = { finish: 'day', warm: 0 } as const, NIGHT = { finish: 'night', warm: 0 } as const;
const white = (k: number) => rgbOf({ mirek: kelvinToMirek(k) });
const blue = rgbOf({ xy: { x: 0.155, y: 0.1 } });
const flat = (g: ReturnType<typeof lampGlow>) => [g.core, g.body, g.halo].join(' ');
const near = (a: string, b: string) => {
  const n = (s: string) => s.match(/[0-9a-f]{2}/g)!.map((h) => parseInt(h, 16));
  n(a).forEach((v, i) => expect(Math.abs(v - n(b)[i]!), `${a} against ${b}`).toBeLessThanOrEqual(3));
};

describe('one lamp, three colours: the middle, the glass, what falls on the wall', () => {
  it.each([
    [2200, 55, '#f6dfb8 #f1a245 #ff9c2c', '#f6e8bf #f1bc5a #ffb948'],
    [2700, 55, '#f6e6c7 #f1b46d #ffb05f', '#f6eedb #f1cf9a #ffd092'],
    [2700, 100, '#fff8e7 #ffc67c #ffb05f', '#fffcf2 #ffe0ac #ffd092'],
    [4000, 55, '#f6efe5 #f1d2b3 #ffd5af', '#f6f5f6 #f1edf1 #fff9ff'],
    [6500, 55, '#f6f6f5 #f1f1ef #fffefb', '#e7eff6 #b6d1f1 #b3d3ff'],
  ])('%i K at %i %%', (k, bright, day, night) => {
    near(flat(lampGlow(white(k), bright, DAY)), day);
    near(flat(lampGlow(white(k), bright, NIGHT)), night);
  });
  it('a blue lamp stays blue', () => {
    near(flat(lampGlow(blue, 55, DAY)), '#bdcaf6 #5373f1 #3f65ff');
    near(flat(lampGlow(blue, 55, NIGHT)), '#b7c1f6 #425ff1 #264eff');
  });
  it('the middle is always the brightest, and more light makes all of it brighter', () => {
    const lum = (h: string) => { const [r, g, b] = h.match(/[0-9a-f]{2}/g)!.map((x) => parseInt(x, 16)); return 0.21 * r! + 0.72 * g! + 0.07 * b!; };
    for (const c of [white(2200), white(5000), blue]) for (const l of [DAY, NIGHT]) {
      const low = lampGlow(c, 5, l), full = lampGlow(c, 100, l);
      expect(lum(full.core)).toBeGreaterThan(lum(full.body));
      expect(lum(full.core)).toBeGreaterThan(lum(low.core));
      expect(lum(full.body)).toBeGreaterThan(lum(low.body));
    }
  });
  it('after dark the eye takes lamplight for white: the same bulb looks less orange', () => {
    const orange = (h: string) => { const [r, , b] = h.match(/[0-9a-f]{2}/g)!.map((x) => parseInt(x, 16)); return r! - b!; };
    expect(orange(lampGlow(white(2700), 55, NIGHT).body)).toBeLessThan(orange(lampGlow(white(2700), 55, DAY).body));
    expect(whiteFor({ finish: 'day', warm: 1 })).toEqual([0.98, 1, 1.05]);
  });
});

it('a plain bulb without a colour is warm white, and the three colours go on the page by name', () => {
  expect(rgbOf({})).toEqual(rgbOf({ mirek: 370 }));
  expect(Object.keys(glowVars(lampGlow(rgbOf({}), 50, DAY)))).toEqual(['--g-core', '--g-body', '--g-halo']);
});

it('the colour of the browser’s own bar is the wall’s colour in light.css', () => {
  const css = stylesheet('light');
  expect(css).toContain(`--wall: color-mix(in srgb, ${WALL.day}, ${WALL.low} var(--low-sun));`);
  expect(css).toMatch(new RegExp(`data-light='night'\\] \\{\\s*--wall: ${WALL.night};`));
  expect(wallColour({ finish: 'day', warm: 0 })).toBe(WALL.day);
  expect(wallColour({ finish: 'night', warm: 0 })).toBe(WALL.night);
});
