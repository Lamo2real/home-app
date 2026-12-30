import { describe, expect, it } from 'vitest';
import { stylesheet } from './stylesheet';

/**
 * Words stand out 4.5 to 1 and edges 3 to 1 in every light (docs/LOOK.md "Colours"): worked out from light.css itself,
 * at midday, at every step towards sunset, and after dark. e2e/look.spec.ts checks the same on the real pages.
 */
const css = stylesheet('light');
const block = (from: RegExp) => { const i = css.search(from); return css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i)); };
const read = (body: string) => new Map([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
const DAY = read(block(/:root \{\s*--lx:/)), NIGHT = read(block(/:root\[data-light='night'\] \{/));

type RGB = [number, number, number];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
/** A colour by name: `low` is how far the sun has sunk, 0..1; null after dark. */
function colour(name: string, low: number | null): RGB {
  const v = (low === null ? NIGHT.get(name) : undefined) ?? DAY.get(name);
  if (!v) throw new Error(`${name} is not in light.css`);
  const alias = v.match(/^var\((--[a-z0-9-]+)\)$/);
  if (alias) return colour(alias[1]!, low);
  const mix = v.match(/^color-mix\(in srgb, (#[0-9a-f]{6}), (#[0-9a-f]{6}) var\(--low-sun\)\)$/);
  if (mix) { const [a, b] = [hex(mix[1]!), hex(mix[2]!)], w = low ?? 0; return a.map((x, i) => x * (1 - w) + b[i]! * w) as RGB; }
  if (/^#[0-9a-f]{6}$/.test(v)) return hex(v);
  throw new Error(`${name}: ${v} is not a plain colour`);
}
const lum = (c: RGB) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const ratio = (a: RGB, b: RGB) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
/** The worst of midday, ten steps to sunset, and night. */
const worst = (a: string, b: string) => Math.min(...[null, ...Array.from({ length: 11 }, (_, i) => i / 10)].map((low) => ratio(colour(a, low), colour(b, low))));

const SURFACES = ['--wall', '--wall-2', '--shell', '--plate', '--plate-2', '--plate-lit'];

describe('words, 4.5 to 1', () => {
  it.each([
    ['--ink', [...SURFACES, '--slot', '--slot-2']],
    ['--ink-2', [...SURFACES, '--slot']],
    ['--ink-3', SURFACES],
    ['--on-enamel', ['--enamel', '--enamel-2', '--red', '--red-2']],
    ['--link', [...SURFACES, '--slot']],
    ['--bad', [...SURFACES, '--slot']],
  ])('%s on what it lies on', (ink, grounds) => {
    for (const g of grounds) expect(worst(ink, g), `${ink} on ${g}`).toBeGreaterThanOrEqual(4.5);
  });
});

it('the lamps light the wall after dark, and words can still be read on it with every lamp on', () => {
  const pool = NIGHT.get('--pool')!.match(/^rgba\((\d+), (\d+), (\d+), calc\(([\d.]+) \+ ([\d.]+) \* var\(--lamps\)\)\)$/)!.slice(1).map(Number);
  const lit = (lamps: number, wall: string) => { const a = pool[3]! + pool[4]! * lamps; return colour(wall, null).map((v, i) => v * (1 - a) + pool[i]! * a) as RGB; };
  expect(lum(lit(1, '--wall'))).toBeGreaterThan(lum(lit(0, '--wall')) * 1.5);
  for (const w of ['--wall', '--wall-2']) for (const ink of ['--ink', '--ink-2', '--ink-3', '--link', '--bad']) expect(ratio(colour(ink, null), lit(1, w)), `${ink} on ${w}`).toBeGreaterThanOrEqual(4.5);
});

it('a lit small card after dark: its words on the lamps’ fill, whatever colour the lamps are', () => {
  const night = stylesheet('room-sheet').match(/:root\[data-light='night'\] \.room-card::before \{ background: color-mix\(in srgb, var\(--g-body, #f6c98a\) (\d+)%/)![1];
  const fill = Number(night) / 100;
  for (const plate of ['--plate', '--plate-2']) {
    const under = colour(plate, null).map((v) => v * (1 - fill) + 255 * fill) as RGB; // the whitest a lamp gets
    expect(ratio(colour('--ink', null), under), plate).toBeGreaterThanOrEqual(4.5);
  }
});

describe('edges and marks, 3 to 1', () => {
  it.each([
    // The rim of everything cut out: fields, number windows, trays, dimmer slots.
    ['--rim', ['--plate', '--plate-2', '--wall', '--wall-2', '--shell']],
    ['--focus', ['--plate', '--plate-2', '--wall', '--shell']],
    ['--led-ok', ['--plate', '--plate-2', '--shell']],
    ['--led-warn', ['--plate', '--plate-2']],
    ['--led-bad', ['--plate', '--plate-2']],
    ['--lamp', ['--plate', '--plate-2']],
  ])('%s', (mark, grounds) => {
    for (const g of grounds) expect(worst(mark, g), `${mark} on ${g}`).toBeGreaterThanOrEqual(3);
  });
  it('the porcelain cap stands out from its slot, and the slot from the plate by day', () => {
    for (const c of ['--cap-1', '--cap-2']) for (const s of ['--channel', '--channel-2']) expect(worst(c, s), `${c} on ${s}`).toBeGreaterThanOrEqual(3);
    for (let low = 0; low <= 1; low += 0.1) for (const p of ['--plate', '--plate-2', '--shell', '--wall']) expect(ratio(colour('--channel', low), colour(p, low)), p).toBeGreaterThanOrEqual(3);
  });
  it('the blue plate under the chosen tab stands out by day; after dark its lit edge does', () => {
    for (let low = 0; low <= 1; low += 0.1) for (const p of ['--plate', '--shell', '--wall']) expect(ratio(colour('--enamel', low), colour(p, low)), p).toBeGreaterThanOrEqual(3);
    for (const p of ['--plate', '--shell', '--wall']) expect(ratio(colour('--enamel-lit', null), colour(p, null)), p).toBeGreaterThanOrEqual(3);
  });
});

it('nothing see-through and none of the old colours outside the tour', () => {
  for (const f of ['light', 'base', 'parts', 'shell', 'home', 'pages', 'modes', 'motion', 'settings', 'maps', 'account', 'plan', 'import', 'app']) {
    const s = stylesheet(f);
    expect(s, f).not.toMatch(/backdrop-filter:(?!\s*none)/);
    expect(s, f).not.toMatch(/#05080f|#4d9bff|#f2b35c|rgba\(8, 14, 28/i);
  }
});

it('the page is as tall as the phone says it is: taller, and one launch in ten of the installed app cut off the tab bar', () => {
  expect(stylesheet('base')).toContain('html, body, #root { height: 100%; }');
  // Only the page under the installed app is as tall as the screen (iOS gives the whole screen only then). What holds the app
  // is never given a height: it is held at the edges of what is really seen, so the tab bar is never cut off.
  const own = '@media (display-mode: standalone) { html { min-height: 100lvh; } #root { position: fixed; inset: 0; height: auto; overflow: auto; overscroll-behavior: none; } }';
  expect(stylesheet('base')).toContain(own);
  for (const f of ['light', 'base', 'shell', 'app']) expect(stylesheet(f).replace(own, ''), f).not.toMatch(/\b(?:html|body|#root)\b[^{}]*\{[^}]*height:\s*\d+(?:l|s|d)?vh/);
});

it('nothing slides without end on the import pages, and a question is solid', () => {
  const s = stylesheet('import');
  expect(s).toContain('imp-fill');
  expect(s.match(/animation:[^;}]*imp-fill[^;}]*/)![0]).not.toMatch(/infinite|alternate/);
  expect(s).not.toMatch(/imp-slide/);
  // The plate's own colour, with no way through it, lies under its shading.
  expect(stylesheet('settings')).toMatch(/\.confirm \{[^}]*background: var\(--mat-plate\), var\(--plate\)/);
});
