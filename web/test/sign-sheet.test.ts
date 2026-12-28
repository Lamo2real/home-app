/** The sheet of letters for the street's signs (docs/STREET.md "Shop fronts and signs"). Every name here is invented. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  distanceField, ICON_WIDE, packSigns, SHEET_POINTS, SIGN_CAPS, SIGN_ICONS, SIGN_PAD, SIGN_ROW, signKey, signWide,
  type SignCell, type SignWords,
} from '../src/lib/sign-text';
import { createSignSheet } from '../src/engine/street/sign-sheet';

const sign = (text: string, more: Partial<SignWords> = {}): SignWords => ({ text, font: 'sans', icon: 'none', ...more });
const wide = (s: SignWords) => signWide(s, 0.8 * s.text.length);
/** Different texts of 1 to 28 letters, the same every time. */
const many = (n: number, long = 28) => Array.from({ length: n }, (_, i) => sign(`${i} ${'Tinderleaf Books and Bramblewick'.slice(0, (i * 7) % long)}`.trim()));

function checkCells(cells: Map<string, SignCell>): void {
  const all = [...cells.values()];
  for (const [i, a] of all.entries()) {
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(a.x + a.w).toBeLessThanOrEqual(SHEET_POINTS);
    expect(a.y + SIGN_ROW * a.cap).toBeLessThanOrEqual(SHEET_POINTS);
    // Half scale lands on whole points.
    expect([a.x % 8, a.y % 8]).toEqual([0, 0]);
    for (const b of all.slice(i + 1)) {
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + SIGN_ROW * a.cap <= b.y || b.y + SIGN_ROW * b.cap <= a.y;
      if (!apart) expect.fail(`two boxes overlap: ${JSON.stringify([a, b])}`);
    }
  }
}

describe('packing the signs', () => {
  it('never overlaps or leaves the sheet, and is the same every time', () => {
    for (const n of [1, 20, 90, 320]) {
      const signs = many(n), pack = packSigns(signs, wide);
      expect(pack.blank).toBe(0);
      expect(pack.cells.size).toBe(n);
      checkCells(pack.cells);
      expect([...packSigns(signs, wide).cells]).toEqual([...pack.cells]);
    }
  });

  it('gives a few signs the largest letters', () => {
    expect([...packSigns(many(12), wide).cells.values()].map((c) => c.cap)).toEqual(Array(12).fill(SIGN_CAPS[0]));
  });

  it('steps down in size when the sheet fills, nearest first, and leaves none out that fits small', () => {
    const signs = many(320), pack = packSigns(signs, wide), caps = signs.map((s) => pack.cells.get(signKey(s))!.cap);
    expect(pack.blank).toBe(0);
    expect(caps[0]).toBe(64);
    expect(new Set(caps)).toEqual(new Set(SIGN_CAPS));
    const mean = (from: number) => caps.slice(from, from + 80).reduce((a, b) => a + b, 0) / 80;
    expect(mean(0)).toBeGreaterThan(mean(80));
    expect(mean(80)).toBeGreaterThanOrEqual(mean(240));
  });

  it('counts what has no room at all and keeps the nearest', () => {
    const signs = many(3000), pack = packSigns(signs, wide);
    expect(pack.blank).toBeGreaterThan(0);
    expect(pack.cells.size + pack.blank).toBe(3000);
    expect(pack.cells.has(signKey(signs[0]!))).toBe(true);
    expect(pack.cells.has(signKey(signs[2999]!))).toBe(false);
    checkCells(pack.cells);
  });

  it('draws the same words, letters and icon once', () => {
    const a = sign('Puddle & Crumb');
    const pack = packSigns([a, { ...a }, { ...a, font: 'serif' }, { ...a, icon: 'cup' }], wide);
    expect(pack.cells.size).toBe(3);
  });

  it('takes a smaller size for a sign too wide for the sheet, and none for one too wide for any', () => {
    const pack = packSigns([sign('a'), sign('b'), sign('c')], (s) => (s.text === 'a' ? 40 : s.text === 'b' ? 200 : 2));
    expect(pack.cells.get(signKey(sign('a')))!.cap).toBe(32);
    expect(pack.cells.has(signKey(sign('b')))).toBe(false);
    expect(pack.cells.get(signKey(sign('c')))!.cap).toBe(64);
    expect(pack.blank).toBe(1);
  });

  it('makes a box for an icon alone', () => {
    expect(signWide(sign('', { icon: 'cross' }), 0)).toBe(2 * SIGN_PAD + ICON_WIDE.cross);
  });
});

describe('the distance field', () => {
  /** A square from `a` to `b` both ways, each point covered by as much of it as lies inside. */
  const square = (n: number, a: number, b: number) => {
    const part = (i: number) => Math.max(0, Math.min(i + 1, b) - Math.max(i, a));
    return Uint8Array.from({ length: n * n }, (_, i) => Math.round(255 * part(i % n) * part(Math.floor(i / n))));
  };
  /** How far outside the square a place is; inside it is below 0. */
  const off = (x: number, y: number, a: number, b: number) => {
    const dx = Math.max(a - x, x - b), dy = Math.max(a - y, y - b);
    return dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.max(dx, dy);
  };

  it.each([[10, 30], [10.25, 29.75], [9.6, 30.4]])('of a square from %s to %s is right within half a point', (a, b) => {
    const n = 40, spread = 8, field = distanceField(square(n, a, b), n, n, spread);
    let worst = 0;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const got = (0.5 - field[y * n + x]! / 255) * 2 * spread, real = Math.max(-spread, Math.min(spread, off(x + 0.5, y + 0.5, a, b)));
        worst = Math.max(worst, Math.abs(got - real));
      }
    }
    expect(worst).toBeLessThanOrEqual(0.5);
  });

  it('is all outside for an empty picture and all inside for a full one', () => {
    expect(new Set(distanceField(new Uint8Array(64), 8, 8, 4))).toEqual(new Set([0]));
    expect(new Set(distanceField(new Uint8Array(64).fill(255), 8, 8, 4))).toEqual(new Set([255]));
  });
});

const signs = [sign('Tinderleaf Books', { font: 'serif', icon: 'book' }), sign('Ébène 0123456789', { font: 'condensed' }), ...SIGN_ICONS.map((icon) => sign('', { icon }))];

/** A 2d context that covers the left half of every row's canvas, and notes what is written. */
function fakePen(written: string[]) {
  const nothing = () => {};
  return (canvasOf: () => HTMLCanvasElement) => new Proxy({
    measureText: (t: string) => ({ width: 60 * t.length, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 60 * t.length, actualBoundingBoxAscent: 72, actualBoundingBoxDescent: 20 }),
    fillText: (t: string) => { written.push(t); },
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      expect([w, h]).toEqual([canvasOf().width, canvasOf().height]);
      const data = new Uint8ClampedArray(w * h * 4);
      // Only the upper half of the canvas: the upper half of a box in the sheet.
      for (let y = 0; y < h / 2; y++) for (let x = 0; x < w / 2; x++) data[(y * w + x) * 4 + 3] = 255;
      return { data };
    },
  } as Record<string, unknown>, { get: (o, key: string) => (key in o ? o[key] : nothing), set: () => true });
}
const useCanvas = (make: (canvas: () => HTMLCanvasElement) => unknown) => vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
  function (this: HTMLCanvasElement) { return make(() => this) as never; },
);

afterEach(() => { vi.restoreAllMocks(); });

describe('the sheet', () => {
  it.each([
    ['no context', () => null],
    ['a context that cannot measure', () => ({ fillRect() {} })],
    ['a context that throws', () => { throw new Error('refused'); }],
    ['a context whose measuring throws', () => ({ measureText: () => { throw new Error('refused'); }, getImageData() {} })],
  ])('is blank with %s, and says where each sign stands all the same', async (_name, make) => {
    useCanvas(make);
    const sheet = createSignSheet(signs, 'high'), texture = sheet.texture as unknown as { image: { width: number; data: Uint8Array } };
    expect(texture.image.width).toBe(1);
    for (const s of signs.filter((s) => s.text || s.icon !== 'none')) {
      const p = sheet.place(s)!;
      expect(p.w).toBeGreaterThan(0);
      expect(p.x + p.w).toBeLessThanOrEqual(1);
      expect(p.y + p.h).toBeLessThanOrEqual(1);
      expect(p.w / p.h).toBeCloseTo(p.wide / SIGN_ROW);
    }
    expect(sheet.place(sign('not on the street'))).toBeNull();
    await expect(sheet.load()).resolves.toBeUndefined();
    sheet.dispose();
  });

  it('is drawn by load into the same texture, right way up, at full and at half size', async () => {
    const written: string[] = [], pens = fakePen(written);
    useCanvas(pens);
    const places: unknown[] = [];
    for (const [quality, side] of [['high', SHEET_POINTS], ['low', SHEET_POINTS / 2]] as const) {
      written.length = 0;
      const sheet = createSignSheet(signs, quality), texture = sheet.texture as unknown as { version: number; image: { width: number; data: Uint8Array } };
      const { data, width } = texture.image, before = texture.version;
      expect(width).toBe(side);
      // Known before the letters are drawn.
      const p = sheet.place(signs[0]!)!;
      places.push(p);
      expect(data.some((v) => v > 0)).toBe(false);
      const loading = sheet.load();
      expect(sheet.load()).toBe(loading);
      await loading;
      expect(sheet.texture).toBe(texture);
      expect(texture.version).toBeGreaterThan(before);
      const at = (u: number, v: number) => data[Math.floor(v * side) * side + Math.floor(u * side)]!;
      // What the canvas held at its top is at the top of the box: the larger v.
      expect(at(p.x + p.w / 8, p.y + p.h * 0.8)).toBeGreaterThan(128);
      expect(at(p.x + p.w / 8, p.y + p.h * 0.2)).toBeLessThan(128);
      // Each text is written twice, above the line and below it; an icon alone writes nothing.
      expect(written.sort()).toEqual(['Tinderleaf Books', 'Tinderleaf Books', 'Ébène 0123456789', 'Ébène 0123456789']);
      sheet.dispose();
    }
    expect(places[0]).toEqual(places[1]);
  });

  it('keeps words that lie wholly under the line, such as an underscore, the right way up', async () => {
    const scales: number[] = [], nothing = () => {};
    // Ink below the line only: the ascent is less than none.
    useCanvas(() => new Proxy({
      measureText: (t: string) => ({ width: 60 * t.length, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 60 * t.length, actualBoundingBoxAscent: t === 'H' ? 72 : -5, actualBoundingBoxDescent: 14 }),
      scale: (x: number, y: number) => { scales.push(x, y); },
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    } as Record<string, unknown>, { get: (o, key: string) => (key in o ? o[key] : nothing), set: () => true }));
    const sheet = createSignSheet([sign('___')], 'high');
    await sheet.load();
    expect(scales.length).toBeGreaterThan(0);
    for (const s of scales) expect(s).toBeGreaterThan(0);
    sheet.dispose();
  });

  it('draws nothing after dispose', async () => {
    const written: string[] = [];
    useCanvas(fakePen(written));
    const sheet = createSignSheet(signs, 'low'), gone = vi.fn(), version = sheet.texture.version;
    sheet.texture.addEventListener('dispose', gone);
    const loading = sheet.load();
    sheet.dispose();
    await loading;
    expect(gone).toHaveBeenCalled();
    expect(written).toEqual([]);
    expect(sheet.texture.version).toBe(version);
  });

  it('makes no canvas for a street with no signs', () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    createSignSheet([], 'high').dispose();
    expect(spy).not.toHaveBeenCalled();
  });
});
