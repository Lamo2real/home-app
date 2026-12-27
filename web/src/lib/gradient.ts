/**
 * Stripes on a lamp that can show more than one colour at once (CONTRACT.md "v1.29", docs/LOOK.md "The lamp panel"):
 * the two to five colours, what each kind of stripes looks like, and where to begin. Pure.
 */
import type { GradientMode, XY } from '../../../shared/contract';
import { BEADS } from '../ui/look/words';
import { rgbToHex, xyToRgb } from './color';

export const MIN_POINTS = 2;
export const MAX_POINTS = 5;

/** The four ways stripes can lie, in the order shown. */
export const STRIPE_WORDS: readonly (readonly [GradientMode, string])[] = [
  ['interpolated_palette', 'Linear'],
  ['interpolated_palette_mirrored', 'Mirrored'],
  ['random_pixelated', 'Scattered'],
  ['segmented_palette', 'Segmented'],
];

const bead = (name: string) => BEADS.find((b) => b.name === name)!.xy;
const START = [bead('Pink'), bead('Blue'), bead('Green'), bead('Orange'), bead('Purple')];

export const mostPoints = (maxPoints: number) => Math.min(MAX_POINTS, Math.max(MIN_POINTS, maxPoints));

/** The colours to begin with: what runs now, else the lamp's own colour and a second one. */
export function startPoints(points: readonly XY[] | undefined, own: XY | null | undefined, maxPoints: number): XY[] {
  if (points && points.length >= MIN_POINTS) return points.slice(0, mostPoints(maxPoints));
  const first = points?.[0] ?? own ?? START[0]!;
  const second = Math.hypot(first.x - START[1]!.x, first.y - START[1]!.y) < 0.1 ? START[0]! : START[1]!;
  return [first, second];
}

/** One more colour: one of the named ones that is not there yet. */
export function morePoints(points: readonly XY[], maxPoints: number): XY[] {
  if (points.length >= mostPoints(maxPoints)) return [...points];
  const fresh = START.find((c) => !points.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 0.05)) ?? BEADS[2]!.xy;
  return [...points, fresh];
}

/** One colour less, the chosen one; two always stay. */
export const fewerPoints = (points: readonly XY[], at: number): XY[] =>
  (points.length <= MIN_POINTS ? [...points] : points.filter((_, i) => i !== Math.min(at, points.length - 1)));

/** A picture of the stripes as CSS. */
export function stripeCss(points: readonly XY[], mode: GradientMode): string {
  const hex = points.map((p) => rgbToHex(xyToRgb(p)));
  if (hex.length === 1) return `linear-gradient(90deg, ${hex[0]}, ${hex[0]})`;
  if (mode === 'interpolated_palette') return `linear-gradient(90deg, ${hex.join(', ')})`;
  if (mode === 'interpolated_palette_mirrored') return `linear-gradient(90deg, ${[...hex.slice(1).reverse(), ...hex].join(', ')})`;
  // Blocks with hard edges: in turn for segmented, mixed up (but always the same way) for scattered.
  const blocks = mode === 'segmented_palette' ? hex : Array.from({ length: 16 }, (_, i) => hex[(i * 7 + (i >> 2)) % hex.length]!);
  const w = 100 / blocks.length;
  return `linear-gradient(90deg, ${blocks.map((c, i) => `${c} ${(i * w).toFixed(2)}% ${((i + 1) * w).toFixed(2)}%`).join(', ')})`;
}
