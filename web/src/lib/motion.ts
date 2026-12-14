/**
 * Motion helpers (docs/MOTION.md). Pure, so vitest covers them; the React side is ui/motion.tsx.
 */

/** How many times a lamp has come on since it was first shown. A count, so the bloom can be keyed by it. */
export interface Ignite { on: boolean; n: number }

/**
 * The next ignite count. Only a real off → on change counts: a lamp that is already on when it first
 * appears does not bloom, and a re-render with the same state never adds one.
 */
export function nextIgnite(prev: Ignite | null | undefined, on: boolean): Ignite {
  if (!prev) return { on, n: 0 };
  return { on, n: on && !prev.on ? prev.n + 1 : prev.n };
}

/** The box a sliding indicator moves to, relative to its container (its scroll content, for a scroller). */
export interface Box { x: number; y: number; w: number; h: number }

export function boxIn(container: { left: number; top: number }, scroll: { left: number; top: number },
  target: { left: number; top: number; width: number; height: number }): Box {
  return {
    x: Math.round(target.left - container.left + scroll.left),
    y: Math.round(target.top - container.top + scroll.top),
    w: Math.round(target.width),
    h: Math.round(target.height),
  };
}

export function sameBox(a: Box | null, b: Box | null): boolean {
  return a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
}
