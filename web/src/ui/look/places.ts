/**
 * Where room names stand on the 3D home (docs/LOOK.md "Names never cover a lamp"). Lamps come first: they keep their
 * place, 48 px apart (lib/hotspots.ts). Then each name takes the nearest free place round its room: never on a lamp,
 * never on another name, never under the keys, the shelf or an open panel, and always nearer to its own room than to
 * any other, so a name never stands in the wrong room. Pure and steady: the same view always looks the same.
 */
import type { Box, Spot } from '../../lib/hotspots';

export type NameSize = Spot & { w: number; h: number };
export type Placed = { x: number; y: number; w: number; h: number; clear: boolean };

/** How far from a lamp's middle a name must stay, px: the ball and its rim. */
export const LAMP_CLEAR = 18;
/** The same for a lamp that is off: its glass is a little smaller and has no glow. */
export const OFF_CLEAR = 11;
const STEP = 6, FAR = 120, TURNS = 16;

/** `last`: each name's step aside last time: kept while it still is a free place, so no name jumps as the home turns. */
export function placeNames(
  names: readonly NameSize[], lamps: readonly { x: number; y: number }[], blocks: readonly Box[], box: Box, clear = LAMP_CLEAR,
  last: ReadonlyMap<string, { dx: number; dy: number }> | null = null,
): Map<string, Placed> {
  const done: (NameSize & Placed)[] = [];
  const out = new Map<string, Placed>();
  /** 0: a free place. More: how bad it is. */
  const badness = (x: number, y: number, me: NameSize): number => {
    const l = x - me.w / 2, t = y - me.h / 2, r = l + me.w, b = t + me.h;
    let bad = 0;
    if (l < box.l || r > box.r || t < box.t || b > box.b) bad += 50;
    for (const k of blocks) if (l < k.r && r > k.l && t < k.b && b > k.t) bad += 50;
    for (const d of done) if (l < d.x + d.w / 2 + 4 && r > d.x - d.w / 2 - 4 && t < d.y + d.h / 2 + 4 && b > d.y - d.h / 2 - 4) bad += 20;
    for (const p of lamps) {
      const q = Math.hypot(Math.max(l, Math.min(p.x, r)) - p.x, Math.max(t, Math.min(p.y, b)) - p.y);
      if (q < clear) bad += 4 + (clear - q) / clear;
    }
    const own = Math.hypot(x - me.x, y - me.y);
    if (names.some((o) => o !== me && Math.hypot(x - o.x, y - o.y) < own)) bad += 3;
    return bad;
  };
  for (const me of names) {
    let best = { x: me.x, y: me.y, bad: badness(me.x, me.y, me) };
    const kept = last?.get(me.id);
    if (kept) {
      const x = me.x + kept.dx, y = me.y + kept.dy, bad = badness(x, y, me);
      if (bad < 4) best = { x, y, bad: 0 };
    }
    for (let far = STEP; far <= FAR && best.bad > 0; far += STEP) {
      for (let s = 0; s < TURNS && best.bad > 0; s++) {
        const a = (s * Math.PI * 2) / TURNS;
        const x = me.x + far * Math.cos(a), y = me.y + far * Math.sin(a) * 0.8;
        const bad = badness(x, y, me);
        if (bad < best.bad) best = { x, y, bad };
      }
    }
    const p: Placed = { x: best.x, y: best.y, w: me.w, h: me.h, clear: best.bad < 4 };
    done.push({ ...me, ...p });
    out.set(me.id, p);
  }
  return out;
}
