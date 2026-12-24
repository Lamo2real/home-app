/**
 * The fly-in's cut (docs/LIVE-SUN.md "The fly-in"): the building stays solid and is taken off from the top down, as a
 * knife goes through a model, until the home's own rooms stand open. Nothing turns see-through. Pure numbers.
 */
import { smoothstep } from './ease';

/** The fly-in's and the fly-out's time: long enough to follow, short enough to use every day. */
export const FLY_MS = 2400;

const STEPS = 240;
const speed = (t: number) => smoothstep(-0.09, 0.24, t) * (1 - smoothstep(0.4, 1, t));
const way = (() => {
  const out = [0];
  let sum = 0;
  for (let i = 0; i < STEPS; i++) { sum += (speed(i / STEPS) + speed((i + 1) / STEPS)) / 2; out.push(sum); }
  return out.map((v) => v / sum);
})();

/** The camera's clock: it moves at once, holds an even speed, and runs out over the second half. No creeping at the end. */
export function flyEase(t: number): number {
  if (!(t > 0)) return 0;
  if (t >= 1) return 1;
  const x = t * STEPS, i = Math.floor(x);
  return way[i]! + (way[i + 1]! - way[i]!) * (x - i);
}

/** The cut is done with this share of the time: the rooms stand open before the camera arrives. */
const CUT_DONE = 0.64;

/** How much of the building still stands, 1 .. 0, `t` of the way in (or, `inward` false, of the way out: 0 .. 1). */
export function cutEase(t: number, inward: boolean): number {
  const x = Math.min(1, Math.max(0, inward ? t / CUT_DONE : (1 - t) / CUT_DONE));
  return 1 - (0.35 * x + 0.65 * smoothstep(0, 1, x));
}

/** Flush with the home's floor: where the cut ends, metres. */
export const CUT_FLOOR = -0.015;

/** The height of the cut with `s` (0..1) of the building standing: from just over its top down to the home's floor. */
export function cutHeight(s: number, top: number): number {
  return CUT_FLOOR + (top + 0.06 - CUT_FLOOR) * Math.min(1, Math.max(0, s));
}
