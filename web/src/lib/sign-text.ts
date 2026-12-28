/**
 * The words on a sign (docs/STREET.md "Shop fronts and signs"): what a sign says, in which letters and with which
 * plain shape beside them, and the check every text passes before it is drawn. A sign's text is only ever drawn to a
 * canvas: never HTML, a link, a log line, a label or an error text.
 *
 * Below that, the pure part of the sheet of letters (engine/street/sign-sheet.ts): the packing and the distance field.
 */

export const SIGN_FONTS = ['sans', 'bold', 'condensed', 'serif', 'slab', 'script'] as const;
export type SignFont = (typeof SIGN_FONTS)[number];
export const SIGN_ICONS = ['none', 'cross', 'cup', 'barbell', 'scissors', 'leaf', 'book', 'bag', 'arrow'] as const;
export type SignIcon = (typeof SIGN_ICONS)[number];
/** What makes one picture of a sign: two signs alike in all three are drawn from the same place. */
export type SignWords = { text: string; font: SignFont; icon: SignIcon };

/** The most a sign says, in letters as a reader counts them. */
export const SIGN_LETTERS = 28;
/** Tabs and ends of lines: between two words they are a space. */
const BREAKS = /[\t-\r\u0085\u2028\u2029]/g;
/** Control and format characters (those that turn the reading round among them), private use and half letters. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu;
/** One letter as a reader sees it can be written in several parts. */
const letters = (t: string): string[] => (typeof Intl.Segmenter === 'function' ? Array.from(new Intl.Segmenter().segment(t), (s) => s.segment) : Array.from(t));

/** The text as a sign shows it: '' when there is nothing to show. Cleaning a clean text changes nothing. */
export function cleanSign(text: unknown): string {
  if (typeof text !== 'string') return '';
  const plain = text.slice(0, 2000).replace(BREAKS, ' ').replace(UNSEEN, '').normalize('NFC').replace(/\s+/g, ' ').trim();
  // A letter with no end of accents on it is cut too.
  return letters(plain).slice(0, SIGN_LETTERS).map((l) => Array.from(l).slice(0, 8).join('')).join('').trim();
}

// ---------- the sheet of letters: where each sign stands in it, and its distance field

/** A sign's box is this many capitals high, the letters' foot and left end `SIGN_PAD` capitals in. */
export const SIGN_ROW = 1.5;
export const SIGN_PAD = 0.25;
/** The field reaches this many capitals each side of a letter's edge. */
export const SIGN_SPREAD = 0.125;
/** The sheet is this many points a side. A phone draws the same layout at half scale. */
export const SHEET_POINTS = 2048;
/** Points a capital, large first: a sign takes the largest there is room for. */
export const SIGN_CAPS = [64, 32, 16] as const;
/** Each icon is one capital high and this many wide, and stands this far before the words. */
export const ICON_WIDE: Record<SignIcon, number> = { none: 0, cross: 1, cup: 1, barbell: 1.4, scissors: 1, leaf: 1, book: 1.1, bag: 1, arrow: 1 };
export const ICON_GAP = 0.35;

/** Signs alike in text, letters and icon share one picture. */
export const signKey = (s: SignWords): string => `${s.font}\n${s.icon}\n${s.text}`;
/** The width of a sign's box in capitals, from the width of its words in capitals. */
export const signWide = (s: SignWords, words: number): number => 2 * SIGN_PAD + ICON_WIDE[s.icon] + (s.icon !== 'none' && s.text ? ICON_GAP : 0) + (s.text ? words : 0);

/** Where a sign's box stands, in points of the sheet: its lower left corner, its capital and its width. */
export type SignCell = { x: number; y: number; cap: number; w: number };
export type SignPack = { cells: Map<string, SignCell>; blank: number };
type Shelf = { cap: number; y: number; x: number };

/** Cells begin on a whole number of these, so that half scale lands on whole points too. */
const STEP = 8;
const span = (wide: number, cap: number) => Math.ceil((wide * cap) / STEP) * STEP;
/** Rows of the largest letters take at most half the sheet, so that the signs next in line are not left with the smallest. */
const room = (shelves: Shelf[], cap: number) => cap !== SIGN_CAPS[0] || (shelves.filter((s) => s.cap === cap).length + 1) * cap * SIGN_ROW <= SHEET_POINTS / 2;

/** Puts one box into the first row of its size with room, or into a new row. Null: no room, and nothing is changed. */
function shelve(shelves: Shelf[], wide: number, cap: number): Shelf | null {
  const w = span(wide, cap);
  if (w > SHEET_POINTS) return null;
  let shelf = shelves.find((s) => s.cap === cap && s.x + w <= SHEET_POINTS);
  if (!shelf) {
    const last = shelves[shelves.length - 1], y = last ? last.y + last.cap * SIGN_ROW : 0;
    if (y + cap * SIGN_ROW > SHEET_POINTS || !room(shelves, cap)) return null;
    shelves.push(shelf = { cap, y, x: 0 });
  }
  const at = { cap, y: shelf.y, x: shelf.x };
  shelf.x += w;
  return at;
}

/** Puts every box from `from` to `to` in at the smallest size, on a copy. False: one does not fit. */
function restFits(shelves: Shelf[], wides: readonly number[], from: number, to: number): boolean {
  const small = SIGN_CAPS[SIGN_CAPS.length - 1]!, copy = shelves.map((s) => ({ ...s }));
  for (let i = from; i < to; i++) if (span(wides[i]!, small) <= SHEET_POINTS && !shelve(copy, wides[i]!, small)) return false;
  return true;
}

/**
 * Where each different sign goes, `signs` nearest first; `wide` gives a box's width in capitals. A sign takes the
 * largest size that still leaves room for those after it at the smallest. `blank` counts the signs there was no room for.
 */
export function packSigns(signs: readonly SignWords[], wide: (s: SignWords) => number): SignPack {
  const once = new Map<string, SignWords>();
  for (const s of signs) if (!once.has(signKey(s))) once.set(signKey(s), s);
  const keys = [...once.keys()], wides = [...once.values()].map(wide), small = SIGN_CAPS[SIGN_CAPS.length - 1]!;
  // How many fit at all, all at the smallest size: room is kept for these.
  let fit = 0;
  for (const all: Shelf[] = []; fit < wides.length && (span(wides[fit]!, small) > SHEET_POINTS || shelve(all, wides[fit]!, small)); fit++);
  const shelves: Shelf[] = [], cells = new Map<string, SignCell>();
  let blank = 0;
  keys.forEach((key, i) => {
    for (const cap of SIGN_CAPS) {
      const copy = shelves.map((s) => ({ ...s })), at = shelve(copy, wides[i]!, cap);
      if (!at || (cap !== small && !restFits(copy, wides, i + 1, fit))) continue;
      shelves.splice(0, shelves.length, ...copy);
      cells.set(key, { x: at.x, y: at.y, cap, w: wides[i]! * cap });
      return;
    }
    blank++;
  });
  return { cells, blank };
}

/**
 * Squared distances along one line of `f`, in place (Felzenszwalb and Huttenlocher), and in `from` which point each
 * is measured to. `v`, `z`, `d`, `was` are spare room.
 */
function line(f: Float64Array, from: Int32Array, at: number, step: number, n: number, v: Int32Array, z: Float64Array, d: Float64Array, was: Int32Array): void {
  for (let i = 0; i < n; i++) { d[i] = f[at + i * step]!; was[i] = from[at + i * step]!; }
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = 0;
    for (;;) {
      const p = v[k]!;
      s = (d[q]! + q * q - d[p]! - p * p) / (2 * (q - p));
      if (s > z[k]!) break;
      k--;
    }
    v[++k] = q; z[k] = s; z[k + 1] = Infinity;
  }
  for (let q = 0, j = 0; q < n; q++) {
    while (z[j + 1]! < q) j++;
    const p = v[j]!;
    f[at + q * step] = (q - p) * (q - p) + d[p]!;
    from[at + q * step] = was[p]!;
  }
}

/** Farther than any box is wide, and small enough for whole numbers to stay exact beside it. */
const NONE = 1e9;

/** For every point, the nearest point that counts, and how far it is. */
function nearest(counts: (i: number) => boolean, width: number, height: number): { far: Float64Array; from: Int32Array } {
  const n = width * height, long = Math.max(width, height), far = new Float64Array(n), from = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    far[i] = counts(i) ? 0 : NONE;
    from[i] = i;
  }
  const v = new Int32Array(long), z = new Float64Array(long + 1), d = new Float64Array(long), was = new Int32Array(long);
  for (let x = 0; x < width; x++) line(far, from, x, width, height, v, z, d, was);
  for (let y = 0; y < height; y++) line(far, from, y * width, 1, width, v, z, d, was);
  return { far, from };
}

/**
 * The distance field of a drawn picture, from how much of each point is covered (0..255). 128 is the edge of a letter,
 * above it is inside; 0 and 255 are `spread` points outside and inside, or further. How much of a point is covered
 * says where in it the edge runs.
 */
export function distanceField(cover: ArrayLike<number>, width: number, height: number, spread: number): Uint8Array {
  const n = width * height, out = nearest((i) => cover[i]! > 0, width, height), inn = nearest((i) => cover[i]! < 255, width, height);
  const field = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = cover[i]!;
    // How far outside the edge the point is; inside, below 0.
    const off = c > 0 && c < 255 ? 0.5 - c / 255
      : c === 0 ? Math.sqrt(out.far[i]!) + 0.5 - cover[out.from[i]!]! / 255
        : 0.5 - cover[inn.from[i]!]! / 255 - Math.sqrt(inn.far[i]!);
    field[i] = Math.round(255 * Math.min(1, Math.max(0, 0.5 - off / (2 * spread))));
  }
  return field;
}
