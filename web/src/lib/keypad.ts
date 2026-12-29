/**
 * What is written on the twelve keys of a code pad (docs/STREET.md "Shop fronts and signs"): the same on the home's own
 * house (engine/house/build.ts) and on the street (engine/street: fronts.ts, and the post in shapes.ts). Lines, not
 * pictures: sharp however near you stand, with nothing to load. They say nothing of any code.
 */
import { strokeLetters, type StrokeLetter } from './stroke-letters';

/** In reading order: the top row first, three to a row. */
export const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'] as const;
/** How thick the lines are, as a share of a mark's height: heavier than a sign's, for they are tiny. */
export const KEY_STROKE = 0.17;

const OWN: Record<string, StrokeLetter> = {
  '*': { wide: 0.5, lines: [[0.25, 0.18, 0.25, 0.82], [0, 0.34, 0.5, 0.66], [0, 0.66, 0.5, 0.34]] },
  '#': { wide: 0.56, lines: [[0.14, 0.05, 0.22, 0.95], [0.34, 0.05, 0.42, 0.95], [0, 0.66, 0.56, 0.66], [0, 0.34, 0.56, 0.34]] },
};

/** A key's lines, each [x0, y0, x1, y1] in shares of the mark's height, round the key's middle. */
export const KEY_LINES: readonly (readonly (readonly [number, number, number, number])[])[] = KEYS.map((k) => {
  const { wide, lines } = OWN[k] ?? strokeLetters(k)[0]!;
  return lines.flatMap((l) => Array.from({ length: l.length / 2 - 1 }, (_, i) => [l[2 * i]! - wide / 2, l[2 * i + 1]! - 0.5, l[2 * i + 2]! - wide / 2, l[2 * i + 3]! - 0.5] as const));
});

const f = (v: number) => v.toFixed(3);
const FROM = KEY_LINES.reduce((at, l) => [...at, at.at(-1)! + l.length], [0]);
/** `stKeyMark(p, key, px)`: how much of the point `p` (mark heights, round the key's middle) the mark of `KEYS[key]` covers; `px` a pixel in the same. */
export const KEY_GLSL = /* glsl */ `
const vec4 stKeySeg[${FROM.at(-1)}] = vec4[${FROM.at(-1)}](${KEY_LINES.flat().map((s) => `vec4(${s.map(f).join(', ')})`).join(', ')});
const int stKeyFrom[13] = int[13](${FROM.join(', ')});
float stKeyMark(vec2 p, int key, float px) {
  float d = 9.0;
  for (int i = stKeyFrom[key]; i < stKeyFrom[key + 1]; i++) { vec2 a = stKeySeg[i].xy, b = stKeySeg[i].zw - a, q = p - a; d = min(d, length(q - b * clamp(dot(q, b) / dot(b, b), 0.0, 1.0))); }
  return 1.0 - smoothstep(${f(KEY_STROKE / 2)} - px, ${f(KEY_STROKE / 2)} + px, d);
}
`;
