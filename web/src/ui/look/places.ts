/**
 * Where room names stand on the 3D home (docs/LOOK.md "Names never cover a lamp"). Lamps come first: they keep their
 * place, 48 px apart (lib/hotspots.ts). Then each name takes the nearest free place round its room: never on a lamp,
 * never on another name, never under the keys, the shelf or an open panel, and always nearer to its own room than to
 * any other, so a name never stands in the wrong room. Pure and steady: the same view always looks the same.
 */
import type { Box, Spot } from '../../lib/hotspots';

export type NameSize = Spot & { w: number; h: number };
export type Placed = { x: number; y: number; w: number; h: number; clear: boolean };

/** How far from a lamp's middle a name must stay, px: its ring and rim. */
export const LAMP_CLEAR = 18;
/** The same for a lamp that is off: a small dot. */
export const OFF_CLEAR = 11;
/** The same for the small mark a lamp has at rest on a computer. */
export const QUIET_CLEAR = 10;
/** From the edge of a shade to the middle of its small mark, px. */
const BESIDE = 11;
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

/** The four places a small mark can take: right of its shade, left of it, over it, under it. */
const WAYS = [[1, 0], [-1, 0], [0, -1], [0, 1]] as const;

/**
 * Small marks beside their lamps (docs/LOOK.md "Lamps"): right of the shade, else left, over or under it, whichever is
 * free of the other lamps and their marks; a long low light has its mark over it, one hidden by a wall under it. `last`: the side each had, kept while free.
 */
export function besideLamps(
  own: readonly (Spot & { half: number; long: boolean; hidden?: boolean })[], all: readonly (Spot & { half: number })[], last?: Map<string, number>,
): Map<string, { dx: number; dy: number }> {
  const out = new Map<string, { dx: number; dy: number }>(), taken: { x: number; y: number }[] = [];
  for (const me of own) {
    const off = me.half + BESIDE, order = me.hidden ? [3, 0, 1, 2] : me.long ? [2, 3, 0, 1] : [0, 1, 2, 3], kept = last?.get(me.id);
    let best = order[0]!, least = Infinity;
    for (const w of kept === undefined ? order : [kept, ...order.filter((k) => k !== kept)]) {
      const x = me.x + WAYS[w]![0] * off, y = me.y + WAYS[w]![1] * off;
      let bad = 0;
      for (const o of all) if (o.id !== me.id) bad += Math.max(0, o.half + 9 - Math.hypot(o.x - x, o.y - y));
      for (const t of taken) bad += Math.max(0, 22 - Math.hypot(t.x - x, t.y - y));
      if (bad < least - 0.01) { least = bad; best = w; }
      if (!bad) break;
    }
    last?.set(me.id, best);
    const dx = WAYS[best]![0] * off, dy = WAYS[best]![1] * off;
    out.set(me.id, { dx, dy });
    taken.push({ x: me.x + dx, y: me.y + dy });
  }
  return out;
}

export type Side = 'right' | 'left' | 'above' | 'below';
/** Where a lamp's own name stands: its middle, from the lamp's. */
export type LampTag = { dx: number; dy: number; side: Side; clear: boolean };
/** From the middle of a lamp to its name, px: beside its shade, and over or under it. */
export const TAG_OFF = 30;

/**
 * Names beside their lamps (docs/LOOK.md "Lamps"): right, left, over, then under, whichever is free of the other lamps,
 * the names before it, the keys and an open panel. `clear` is false where no side is free: then the least bad one.
 */
export function tagLamps(tags: readonly NameSize[], lamps: readonly Spot[], blocks: readonly Box[], box: Box, off = TAG_OFF, clear = OFF_CLEAR): Map<string, LampTag> {
  const out = new Map<string, LampTag>(), taken: Box[] = [];
  for (const me of tags) {
    let best: LampTag | null = null, least = Infinity, at: Box | null = null;
    for (const side of ['right', 'left', 'above', 'below'] as const) {
      const dx = side === 'right' ? off + me.w / 2 : side === 'left' ? -off - me.w / 2 : 0, dy = side === 'above' ? -off - me.h / 2 : side === 'below' ? off + me.h / 2 : 0;
      const r = { l: me.x + dx - me.w / 2, r: me.x + dx + me.w / 2, t: me.y + dy - me.h / 2, b: me.y + dy + me.h / 2 };
      let bad = r.l < box.l || r.r > box.r || r.t < box.t || r.b > box.b ? 50 : 0;
      for (const k of [...blocks, ...taken]) if (r.l < k.r && r.r > k.l && r.t < k.b && r.b > k.t) bad += 20;
      for (const p of lamps) if (p.id !== me.id && Math.hypot(Math.max(r.l - p.x, p.x - r.r, 0), Math.max(r.t - p.y, p.y - r.b, 0)) < clear) bad += 4;
      if (bad < least) { least = bad; best = { dx, dy, side, clear: bad === 0 }; at = r; }
      if (!bad) break;
    }
    if (best) { out.set(me.id, best); if (best.clear) taken.push({ l: at!.l - 4, r: at!.r + 4, t: at!.t - 4, b: at!.b + 4 }); }
  }
  return out;
}
