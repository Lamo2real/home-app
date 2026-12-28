/**
 * The one sheet of letters for all signs on the street (docs/STREET.md "Shop fronts and signs"), in the system's own
 * fonts. The layout and the distance field are pure (lib/sign-text.ts); here the letters and icons are drawn.
 *
 * The sheet has one byte a point, a distance field: 0.5 is the edge of a letter, above it is inside. 0 and 1 are
 * `SIGN_SPREAD` capitals outside and inside the edge, or further. A sign's place in it is a box of its own, `SIGN_ROW`
 * capitals high: the letters' foot is `SIGN_PAD` capitals above the box's lower edge and they begin `SIGN_PAD` capitals
 * in from its left. So a quad `wide * size` metres wide and `SIGN_ROW * size` high shows the box at its true size.
 * Letters that would reach out of the box (an accent over a capital, a tail under the line) are pressed in.
 */
import * as THREE from 'three';
import {
  distanceField, ICON_GAP, ICON_WIDE, packSigns, SHEET_POINTS, SIGN_PAD, SIGN_ROW, SIGN_SPREAD, signKey, signWide,
  type SignCell, type SignFont, type SignIcon, type SignWords,
} from '../../lib/sign-text';
import type { Quality } from './light';

export { SIGN_PAD, SIGN_ROW, SIGN_SPREAD };

/**
 * Where a sign stands in the sheet. `x`, `y`: its lower left corner, `w`, `h`: its size, all as parts of the sheet
 * (texture coordinates: v grows toward the top of the letters). `wide`: the box's width in capital heights.
 */
export type SignPlace = { x: number; y: number; w: number; h: number; wide: number };

export type SignSheet = {
  /** The same texture for as long as the sheet lives: the drawing fills it, it is never swapped. */
  readonly texture: THREE.Texture;
  /** Known from the start, before `load`. Null: there was no room for it, and its board stays blank. */
  place: (sign: SignWords) => SignPlace | null;
  /** Draws the letters. Nothing waits for it. */
  load: () => Promise<void>;
  dispose: () => void;
};

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
/** Weight and families of each kind of lettering: what the device has, nothing is fetched. */
const FONTS: Record<SignFont, string> = {
  sans: `500 100px ${SANS}`,
  bold: `800 100px ${SANS}`,
  condensed: '700 100px "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", "Liberation Sans Narrow", sans-serif',
  serif: '600 100px Georgia, "Noto Serif", "Times New Roman", serif',
  slab: '700 100px Rockwell, "Roboto Slab", "American Typewriter", serif',
  script: '700 100px "Snell Roundhand", "Segoe Script", "Dancing Script", cursive',
};
/** The width of a letter in capitals, about, where nothing can be measured. */
const ABOUT: Record<SignFont, number> = { sans: 0.85, bold: 0.95, condensed: 0.7, serif: 0.9, slab: 0.95, script: 0.7 };
/** Narrow letters are this much of the plain bold ones at most, also on a device with no narrow font. */
const NARROW = 0.8;

/** One sign's words measured in the reference size: how wide, how far up and down, and how much to press them. */
type Words = { left: number; wide: number; up: number; down: number; press: number; cap: number };
type Pen = CanvasRenderingContext2D;

/** Null where nothing can be drawn or measured (unit tests, a browser that refuses). */
function pen(canvas: HTMLCanvasElement): Pen | null {
  try {
    const g = canvas.getContext('2d', { willReadFrequently: true });
    return g && typeof g.measureText === 'function' && typeof g.getImageData === 'function' ? g : null;
  } catch {
    return null;
  }
}

function measure(g: Pen, signs: readonly SignWords[]): Map<string, Words> {
  const caps = new Map<SignFont, number>(), found = new Map<string, Words>();
  const capOf = (font: SignFont) => {
    let cap = caps.get(font);
    if (cap === undefined) {
      g.font = FONTS[font];
      caps.set(font, cap = g.measureText('H').actualBoundingBoxAscent || 72);
    }
    return cap;
  };
  const probe = (font: SignFont) => { const cap = capOf(font); g.font = FONTS[font]; return g.measureText('HAMBURGEFONS').width / cap; };
  const narrow = Math.min(1, (NARROW * probe('bold')) / probe('condensed')) || 1;
  for (const s of signs) {
    if (!s.text || found.has(signKey(s))) continue;
    const cap = capOf(s.font), press = s.font === 'condensed' ? narrow : 1;
    g.font = FONTS[s.font];
    const m = g.measureText(s.text), ink = (m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? 0);
    const up = m.actualBoundingBoxAscent || cap, down = m.actualBoundingBoxDescent || 0;
    found.set(signKey(s), {
      left: ink > 0 ? m.actualBoundingBoxLeft : 0, wide: (ink > 0 ? ink : m.width) * press / cap, press, cap,
      // What would leave the box is pressed toward the line the letters stand on; capitals keep their height.
      up: up > 0 ? Math.min(1, ((SIGN_ROW - SIGN_PAD - 0.06) * cap) / up) : 1, down: down > 0 ? Math.min(1, ((SIGN_PAD - 0.04) * cap) / down) : 1,
    });
  }
  return found;
}

type Point = readonly [number, number];
/** A closed shape; all below in a box one capital high, from the lower left, y upward. */
function shape(g: Pen, ...points: Point[]): void {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
}
const box = (g: Pen, x: number, y: number, w: number, h: number) => shape(g, [x, y], [x + w, y], [x + w, y + h], [x, y + h]);
function ring(g: Pen, x: number, y: number, r: number, from = 0, to = 2 * Math.PI): void {
  g.beginPath();
  g.arc(x, y, r, from, to);
  g.stroke();
}
function path(g: Pen, a: Point, b: Point): void {
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.lineTo(b[0], b[1]);
  g.stroke();
}

/** Plain shapes, drawn by code: there are no logos and no pictures. */
const ICONS: Record<Exclude<SignIcon, 'none'>, (g: Pen) => void> = {
  cross: (g) => shape(g, [0.34, 0], [0.66, 0], [0.66, 0.34], [1, 0.34], [1, 0.66], [0.66, 0.66], [0.66, 1], [0.34, 1], [0.34, 0.66], [0, 0.66], [0, 0.34], [0.34, 0.34]),
  cup: (g) => {
    shape(g, [0.08, 0.62], [0.72, 0.62], [0.68, 0.3], [0.55, 0.14], [0.25, 0.14], [0.12, 0.3]);
    box(g, 0, 0, 0.82, 0.08);
    g.lineWidth = 0.09;
    ring(g, 0.73, 0.42, 0.15, -Math.PI / 2, Math.PI / 2);
    for (const x of [0.28, 0.52]) path(g, [x, 0.72], [x + 0.08, 1]);
  },
  barbell: (g) => {
    box(g, 0, 0.43, 1.4, 0.14);
    for (const x of [0.16, 1.06]) box(g, x, 0.1, 0.18, 0.8);
    for (const x of [0.37, 0.91]) box(g, x, 0.23, 0.12, 0.54);
  },
  scissors: (g) => {
    g.lineWidth = 0.11;
    ring(g, 0.22, 0.2, 0.15);
    ring(g, 0.78, 0.2, 0.15);
    path(g, [0.32, 0.32], [0.8, 0.97]);
    path(g, [0.68, 0.32], [0.2, 0.97]);
  },
  leaf: (g) => {
    g.beginPath();
    g.moveTo(0.18, 0.16);
    g.quadraticCurveTo(0, 0.86, 0.96, 0.98);
    g.quadraticCurveTo(1, 0.1, 0.18, 0.16);
    g.fill();
    g.lineWidth = 0.1;
    path(g, [0.02, 0], [0.24, 0.22]);
    // The midrib is left open in the leaf.
    g.globalCompositeOperation = 'destination-out';
    g.lineWidth = 0.07;
    path(g, [0.24, 0.22], [0.72, 0.72]);
    g.globalCompositeOperation = 'source-over';
  },
  book: (g) => {
    shape(g, [0, 0.14], [0.5, 0.02], [0.5, 0.8], [0, 0.96]);
    shape(g, [0.6, 0.02], [1.1, 0.14], [1.1, 0.96], [0.6, 0.8]);
  },
  bag: (g) => {
    shape(g, [0.08, 0], [0.92, 0], [0.84, 0.7], [0.16, 0.7]);
    g.lineWidth = 0.1;
    ring(g, 0.5, 0.7, 0.24, 0, Math.PI);
  },
  arrow: (g) => shape(g, [0, 0.36], [0.54, 0.36], [0.54, 0.1], [1, 0.5], [0.54, 0.9], [0.54, 0.64], [0, 0.64]),
};

/** One sign into a row's canvas, `k` canvas points to a point of the sheet. */
function draw(g: Pen, sign: SignWords, cell: SignCell, words: Words | undefined, k: number): void {
  const cap = cell.cap * k, foot = (SIGN_ROW - SIGN_PAD) * cap;
  g.save();
  g.beginPath();
  g.rect(cell.x * k, 0, Math.ceil(cell.w * k), SIGN_ROW * cap);
  g.clip();
  g.translate(cell.x * k + SIGN_PAD * cap, foot);
  g.fillStyle = g.strokeStyle = '#fff';
  g.lineCap = 'round';
  if (sign.icon !== 'none') {
    g.save();
    g.scale(cap, -cap);
    ICONS[sign.icon](g);
    g.restore();
    g.translate((ICON_WIDE[sign.icon] + ICON_GAP) * cap, 0);
  }
  if (words) {
    const to = cap / words.cap, wide = Math.ceil(words.wide * cap) + 1;
    // Above the line and below it apart, so that a long tail is pressed and the capitals are not.
    for (const [top, high, press] of [[-foot, foot, words.up], [0, SIGN_PAD * cap, words.down]] as const) {
      g.save();
      g.beginPath();
      g.rect(-cap, top, wide + 2 * cap, high);
      g.clip();
      g.scale(to * words.press, to * press);
      g.font = FONTS[sign.font];
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
      g.direction = 'ltr';
      g.fillText(sign.text, words.left, 0);
      g.restore();
    }
  }
  g.restore();
}

/** A sheet for these signs, nearest first. */
export function createSignSheet(signs: readonly SignWords[], quality: Quality): SignSheet {
  const k = quality === 'high' ? 1 : 0.5, side = SHEET_POINTS * k;
  const canvas = typeof document === 'undefined' || !signs.length ? null : document.createElement('canvas');
  let words = new Map<string, Words>(), g = canvas && pen(canvas);
  try {
    if (g) words = measure(g, signs);
  } catch {
    g = null;
  }
  const wide = (s: SignWords) => signWide(s, words.get(signKey(s))?.wide ?? Array.from(s.text).length * ABOUT[s.font]);
  const { cells } = packSigns(signs, wide);

  // Blank until drawn: all of it is outside every letter.
  const size = g ? side : 1, data = new Uint8Array(size * size);
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  let gone = false, drawn: Promise<void> | null = null;
  const fill = async (): Promise<void> => {
    if (!g || !canvas) return;
    const rows = new Map<number, [SignWords, SignCell][]>(), left = new Map(cells);
    for (const s of signs) {
      const cell = left.get(signKey(s));
      if (!cell) continue;
      left.delete(signKey(s));
      const row = rows.get(cell.y);
      if (row) row.push([s, cell]); else rows.set(cell.y, [[s, cell]]);
    }
    for (const [y, row] of rows) {
      // Rest between two rows, so that nothing waits for the letters.
      await new Promise((r) => setTimeout(r));
      if (gone) return;
      const cap = row[0]![1].cap * k, high = SIGN_ROW * cap;
      // Setting the size empties the canvas too.
      canvas.width = side;
      canvas.height = high;
      for (const [s, cell] of row) draw(g, s, cell, words.get(signKey(s)), k);
      const pixels = g.getImageData(0, 0, side, high).data;
      for (const [, cell] of row) {
        const x = cell.x * k, w = Math.min(side - x, Math.ceil(cell.w * k)), cover = new Uint8Array(w * high);
        for (let j = 0; j < high; j++) for (let i = 0; i < w; i++) cover[j * w + i] = pixels[(j * side + x + i) * 4 + 3]!;
        const field = distanceField(cover, w, high, SIGN_SPREAD * cap);
        // A canvas counts its rows downward, the sheet upward.
        for (let j = 0; j < high; j++) data.set(field.subarray(j * w, (j + 1) * w), (y * k + high - 1 - j) * side + x);
      }
    }
    canvas.width = canvas.height = 0;
    texture.needsUpdate = true;
  };

  return {
    texture,
    place: (s) => {
      const c = cells.get(signKey(s));
      return c ? { x: c.x / SHEET_POINTS, y: c.y / SHEET_POINTS, w: c.w / SHEET_POINTS, h: (SIGN_ROW * c.cap) / SHEET_POINTS, wide: c.w / c.cap } : null;
    },
    // If the browser refuses halfway, the boards stay plain.
    load: () => drawn ??= fill().catch(() => {}),
    dispose: () => {
      gone = true;
      texture.dispose();
    },
  };
}
