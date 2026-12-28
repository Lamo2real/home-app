/**
 * Letters as lines, for the words that stand out of the home's own house (docs/BUILDING.md "Shops"): capitals, digits
 * and a few marks, each in a box one high. Å, Ä and Ö are letters of their own, drawn lower under their ring or dots;
 * any other accent is left off; what is not here is left as a gap. Numbers only: how wide a text is (the file's check, lib/house-spec.ts) and what is drawn
 * (engine/house) come from the same list.
 */

/** A letter: how wide, and its lines, each [x, y, x, y, ...] from the lower left corner. */
export type StrokeLetter = { wide: number; lines: number[][] };
/** Between two letters, and how thick a line is: shares of a capital's height. */
export const LETTER_GAP = 0.24, STROKE = 0.145;

const O = [0.15, 0, 0.43, 0, 0.58, 0.16, 0.58, 0.84, 0.43, 1, 0.15, 1, 0, 0.84, 0, 0.16, 0.15, 0];
const LETTERS: Record<string, StrokeLetter> = {
  A: { wide: 0.62, lines: [[0, 0, 0.31, 1, 0.62, 0], [0.12, 0.33, 0.5, 0.33]] },
  B: { wide: 0.55, lines: [[0, 0, 0, 1, 0.38, 1, 0.5, 0.88, 0.5, 0.64, 0.38, 0.52, 0, 0.52], [0.38, 0.52, 0.55, 0.4, 0.55, 0.13, 0.42, 0, 0, 0]] },
  C: { wide: 0.56, lines: [[0.56, 0.84, 0.42, 1, 0.14, 1, 0, 0.84, 0, 0.16, 0.14, 0, 0.42, 0, 0.56, 0.16]] },
  D: { wide: 0.56, lines: [[0, 0, 0, 1, 0.36, 1, 0.56, 0.8, 0.56, 0.2, 0.36, 0, 0, 0]] },
  E: { wide: 0.48, lines: [[0.48, 1, 0, 1, 0, 0, 0.48, 0], [0, 0.52, 0.42, 0.52]] },
  F: { wide: 0.48, lines: [[0.48, 1, 0, 1, 0, 0], [0, 0.52, 0.42, 0.52]] },
  G: { wide: 0.58, lines: [[0.56, 0.84, 0.42, 1, 0.14, 1, 0, 0.84, 0, 0.16, 0.14, 0, 0.44, 0, 0.58, 0.16, 0.58, 0.46, 0.32, 0.46]] },
  H: { wide: 0.56, lines: [[0, 0, 0, 1], [0.56, 0, 0.56, 1], [0, 0.52, 0.56, 0.52]] },
  I: { wide: 0.14, lines: [[0.07, 0, 0.07, 1]] },
  J: { wide: 0.46, lines: [[0.46, 1, 0.46, 0.16, 0.32, 0, 0.14, 0, 0, 0.16]] },
  K: { wide: 0.56, lines: [[0, 0, 0, 1], [0.54, 1, 0, 0.4], [0.17, 0.59, 0.56, 0]] },
  L: { wide: 0.46, lines: [[0, 1, 0, 0, 0.46, 0]] },
  M: { wide: 0.72, lines: [[0, 0, 0, 1, 0.36, 0.4, 0.72, 1, 0.72, 0]] },
  N: { wide: 0.58, lines: [[0, 0, 0, 1, 0.58, 0, 0.58, 1]] },
  O: { wide: 0.58, lines: [O] },
  P: { wide: 0.54, lines: [[0, 0, 0, 1, 0.4, 1, 0.54, 0.86, 0.54, 0.62, 0.4, 0.48, 0, 0.48]] },
  Q: { wide: 0.6, lines: [O, [0.36, 0.26, 0.6, 0]] },
  R: { wide: 0.55, lines: [[0, 0, 0, 1, 0.4, 1, 0.54, 0.86, 0.54, 0.64, 0.4, 0.5, 0, 0.5], [0.3, 0.5, 0.55, 0]] },
  S: { wide: 0.55, lines: [[0.54, 0.86, 0.42, 1, 0.14, 1, 0, 0.86, 0, 0.66, 0.12, 0.54, 0.43, 0.46, 0.55, 0.34, 0.55, 0.14, 0.42, 0, 0.14, 0, 0, 0.14]] },
  T: { wide: 0.56, lines: [[0, 1, 0.56, 1], [0.28, 1, 0.28, 0]] },
  U: { wide: 0.56, lines: [[0, 1, 0, 0.16, 0.15, 0, 0.41, 0, 0.56, 0.16, 0.56, 1]] },
  V: { wide: 0.6, lines: [[0, 1, 0.3, 0, 0.6, 1]] },
  W: { wide: 0.84, lines: [[0, 1, 0.21, 0, 0.42, 0.85, 0.63, 0, 0.84, 1]] },
  X: { wide: 0.56, lines: [[0, 0, 0.56, 1], [0, 1, 0.56, 0]] },
  Y: { wide: 0.58, lines: [[0, 1, 0.29, 0.48, 0.58, 1], [0.29, 0.48, 0.29, 0]] },
  Z: { wide: 0.52, lines: [[0, 1, 0.52, 1, 0, 0, 0.52, 0]] },
  0: { wide: 0.48, lines: [[0.14, 0, 0.34, 0, 0.48, 0.18, 0.48, 0.82, 0.34, 1, 0.14, 1, 0, 0.82, 0, 0.18, 0.14, 0]] },
  1: { wide: 0.26, lines: [[0, 0.8, 0.22, 1, 0.22, 0]] },
  2: { wide: 0.5, lines: [[0, 0.84, 0.14, 1, 0.36, 1, 0.5, 0.84, 0.5, 0.64, 0, 0, 0.5, 0]] },
  3: { wide: 0.5, lines: [[0, 0.86, 0.14, 1, 0.36, 1, 0.5, 0.86, 0.5, 0.66, 0.36, 0.52, 0.16, 0.52], [0.36, 0.52, 0.5, 0.38, 0.5, 0.14, 0.36, 0, 0.14, 0, 0, 0.14]] },
  4: { wide: 0.54, lines: [[0.4, 0, 0.4, 1, 0, 0.3, 0.54, 0.3]] },
  5: { wide: 0.5, lines: [[0.46, 1, 0.04, 1, 0, 0.54, 0.34, 0.58, 0.5, 0.42, 0.5, 0.16, 0.36, 0, 0.12, 0, 0, 0.12]] },
  6: { wide: 0.5, lines: [[0.46, 0.9, 0.34, 1, 0.16, 1, 0, 0.82, 0, 0.16, 0.14, 0, 0.36, 0, 0.5, 0.16, 0.5, 0.4, 0.36, 0.56, 0.14, 0.56, 0, 0.42]] },
  7: { wide: 0.5, lines: [[0, 1, 0.5, 1, 0.16, 0]] },
  8: { wide: 0.5, lines: [[0.14, 0.52, 0.02, 0.66, 0.02, 0.86, 0.15, 1, 0.35, 1, 0.48, 0.86, 0.48, 0.66, 0.36, 0.52, 0.14, 0.52, 0, 0.38, 0, 0.14, 0.14, 0, 0.36, 0, 0.5, 0.14, 0.5, 0.38, 0.36, 0.52]] },
  9: { wide: 0.5, lines: [[0.04, 0.1, 0.16, 0, 0.34, 0, 0.5, 0.18, 0.5, 0.84, 0.36, 1, 0.14, 1, 0, 0.84, 0, 0.6, 0.14, 0.44, 0.36, 0.44, 0.5, 0.58]] },
  '&': { wide: 0.6, lines: [[0.6, 0, 0.1, 0.72, 0.1, 0.88, 0.22, 1, 0.32, 1, 0.44, 0.88, 0.44, 0.74, 0, 0.34, 0, 0.14, 0.14, 0, 0.32, 0, 0.58, 0.38]] },
  "'": { wide: 0.12, lines: [[0.06, 1, 0.06, 0.76]] },
  '-': { wide: 0.36, lines: [[0.04, 0.45, 0.32, 0.45]] },
  '.': { wide: 0.14, lines: [[0.07, 0, 0.07, 0.08]] },
  ',': { wide: 0.16, lines: [[0.11, 0.14, 0.05, 0]] },
  ':': { wide: 0.14, lines: [[0.07, 0.12, 0.07, 0.2], [0.07, 0.58, 0.07, 0.66]] },
  '!': { wide: 0.14, lines: [[0.07, 1, 0.07, 0.3], [0.07, 0, 0.07, 0.08]] },
  '?': { wide: 0.48, lines: [[0, 0.84, 0.14, 1, 0.34, 1, 0.48, 0.86, 0.48, 0.68, 0.24, 0.44, 0.24, 0.28], [0.24, 0, 0.24, 0.08]] },
  '+': { wide: 0.48, lines: [[0.04, 0.45, 0.44, 0.45], [0.24, 0.25, 0.24, 0.65]] },
  '/': { wide: 0.42, lines: [[0, 0, 0.42, 1]] },
  '(': { wide: 0.24, lines: [[0.2, 1, 0.04, 0.78, 0.04, 0.22, 0.2, 0]] },
  ')': { wide: 0.24, lines: [[0.04, 1, 0.2, 0.78, 0.2, 0.22, 0.04, 0]] },
};
/** The curly and long forms of a mark are drawn as the plain one. */
const SAME: Record<string, string> = { '\u2018': "'", '\u2019': "'", '\u2010': '-', '\u2011': '-', '\u2013': '-', '\u2014': '-' };
const GAP_LETTER: StrokeLetter = { wide: 0.3, lines: [] };

/** How much of its height a letter keeps under a ring or dots. */
const UNDER_DOTS = 0.72, UNDER_RING = 0.62;
/** The letter made lower, with a ring or two dots over it: as wide as before. */
function marked(of: StrokeLetter, mark: '\u030a' | '\u0308'): StrokeLetter {
  const low = mark === '\u0308' ? UNDER_DOTS : UNDER_RING, c = of.wide / 2;
  const over = mark === '\u0308'
    ? [-1, 1].map((k) => [c + k * 0.13, 0.92, c + k * 0.13, 1])
    : [Array.from({ length: 9 }, (_, i) => [c + 0.11 * Math.cos((i * Math.PI) / 4), 0.89 + 0.11 * Math.sin((i * Math.PI) / 4)]).flat()];
  return { wide: of.wide, lines: [...of.lines.map((line) => line.map((v, i) => (i % 2 ? v * low : v))), ...over] };
}
const MARKED: Record<string, StrokeLetter> = { 'A\u030a': marked(LETTERS.A!, '\u030a'), 'A\u0308': marked(LETTERS.A!, '\u0308'), 'O\u0308': marked(LETTERS.O!, '\u0308') };

/** A text's letters as they are drawn: capitals, Å, Ä and Ö with their marks, other accents left off; a gap for what is not in the list. */
export const strokeLetters = (text: string): StrokeLetter[] =>
  (text.toUpperCase().normalize('NFD').match(/\P{M}\p{M}*/gu) ?? []).map((g) => MARKED[g.slice(0, 2)] ?? LETTERS[SAME[g[0]!] ?? g[0]!] ?? GAP_LETTER);

/** How wide a text is, in capital heights. */
export const lettersWide = (letters: readonly StrokeLetter[]): number => Math.max(0, letters.reduce((n, l) => n + l.wide + LETTER_GAP, -LETTER_GAP));
