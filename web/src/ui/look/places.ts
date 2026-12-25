/**
 * Where room names stand on the 3D home (docs/LOOK.md "Names never cover a lamp"). Lamps come first: they keep their
 * place, 48 px apart (lib/hotspots.ts). Then each name takes the nearest free place round its room: never on a lamp,
 * never on another name, never under the keys, the shelf or an open panel, and always nearer to its own room than to
 * any other, so a name never stands in the wrong room. Pure and steady: the same view always looks the same.
 */
import type { Box, Spot } from '../../lib/hotspots';
import type { RoomMap } from '../../lib/room-sight';

export type NameSize = Spot & { w: number; h: number };
export type Placed = { x: number; y: number; w: number; h: number; clear: boolean };

/** How far from a lamp's middle a name must stay, px: its ring and rim. */
export const LAMP_CLEAR = 18;
/** The same for a lamp that is off: a small dot. */
export const OFF_CLEAR = 11;
/** The same for the small mark a lamp has at rest on a computer. */
export const QUIET_CLEAR = 13;
/** From the edge of a shade to the middle of its small mark, px. */
const BESIDE = 14;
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

/** Half a small mark and its rim, px. */
const MARK = 11;
/** How far a mark may stand from its lamp's shade, px, and from a lamp that has no shade in the picture: its button still reaches it. */
const REACH = [18, 22, 27, 33] as const, ROAM = [0, 10, 18, 26, 34, 42] as const;
const AROUND = 16;
/** What a mark had better not lie on, each for the whole of it, in px of distance: another room or the street, the top of a wall, a window or a door, furniture. */
const ON = { other: 220, top: 200, glass: 70, busy: 26 };
/** So many px better another place must be before a mark leaves the one it has. */
const STAY = 14;
export type MarkSpot = { dx: number; dy: number; /** How long its stem to the shade is, px, from its own middle; 0: none. */ stem: number; /** It hangs on a line over this spot of the floor, from the lamp. */ foot?: { dx: number; dy: number; ring: boolean } };
/** A sign over its spot on the floor: how far under its lamp it hangs at most, and how much of its line shows under it at least, px. */
const HANGS = 38, LINE = 22;

/**
 * Each small mark on a free place of its lamp's own room (docs/LOOK.md "Lamps"): off the tops of the walls, the windows, the other
 * lamps and their marks, as near its lamp as it goes. A lamp whose shade you see (`half`) has it beside the shade, on a short
 * stem; one that is gone with the ceiling or stands behind a wall (`hidden`) has it on its room, near its very place.
 * With `foot`, the spot of floor right under a lamp that is gone with the ceiling (`ring`: you see it) or where its line goes behind a wall, it hangs on the line from the lamp down to there.
 * `last`: the place each had, kept while no other is clearly better, so none jumps as the home turns.
 */
export function signLamps(
  own: readonly (Spot & { half: number; roomId?: string; hidden?: boolean; foot?: { x: number; y: number; ring: boolean } | null })[], all: readonly (Spot & { half: number; hidden?: boolean })[], map: RoomMap, blocks: readonly Box[] = [], last?: Map<string, number>,
): Map<string, MarkSpot> {
  const out = new Map<string, MarkSpot>(), taken: { x: number; y: number }[] = [], { cell, cols, rows, l, t } = map;
  /** How bad the ground under a mark is: at its middle and at eight spots of its rim. */
  const ground = (x: number, y: number, room: number) => {
    let bad = 0;
    for (let k = 0; k < 9; k++) {
      const a = (k * Math.PI) / 4, i = Math.floor((x + (k < 8 ? MARK * Math.cos(a) : 0) - l) / cell), j = Math.floor((y + (k < 8 ? MARK * Math.sin(a) : 0) - t) / cell);
      const at = i < 0 || j < 0 || i >= cols || j >= rows ? -1 : map.at[j * cols + i]!;
      if (at === -2) bad += ON.top;
      else if (at < 0 || (room >= 0 && at !== room)) bad += ON.other;
      else bad += (map.wall?.[j * cols + i] === 2 ? ON.glass : 0) + (map.busy?.[j * cols + i] ? ON.busy : 0);
    }
    return bad / 9;
  };
  // The lamps you see come first: theirs is the place right by the shade.
  for (const me of [...own].sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden))) {
    const room = me.roomId ? map.ids.indexOf(me.roomId) : -1, far = me.hidden ? ROAM : REACH, kept = last?.get(me.id);
    const down = me.foot ? { x: me.foot.x - me.x, y: me.foot.y - me.y } : null, long = down ? Math.hypot(down.x, down.y) : 0, hangs = !!down && long > LINE + 8;
    let best = 0, least = Infinity, to = { dx: 0, dy: 0 };
    for (let n = 0; n < (hangs ? 5 : far.length * AROUND); n++) {
      const ring = Math.floor(n / AROUND), turn = n % AROUND, off = far[ring]! + (me.hidden ? 0 : me.half);
      if (!hangs && !off && turn) continue;
      // Right first, then left, then further round. On its line: as low as it goes, then higher.
      const a = (turn * Math.PI * 2) / AROUND, k = (Math.min(HANGS, long - LINE) * (1 - n / 4)) / (long || 1);
      const dx = hangs ? down!.x * k : Math.cos(a) * off, dy = hangs ? down!.y * k : Math.sin(a) * off, x = me.x + dx, y = me.y + dy;
      let bad = (hangs ? 5 * n : off + (me.hidden ? 0 : 3 * Math.abs(Math.sin(a)))) - (n === kept ? STAY : 0);
      if (bad >= least) continue;
      for (const o of all) if (o.id !== me.id && !o.hidden) bad += 6 * Math.max(0, o.half + MARK + 2 - Math.hypot(o.x - x, o.y - y));
      for (const q of taken) bad += 6 * Math.max(0, 30 - Math.hypot(q.x - x, q.y - y));
      for (const b of blocks) if (x > b.l - MARK && x < b.r + MARK && y > b.t - MARK && y < b.b + MARK) bad += ON.other;
      if (bad < least) bad += ground(x, y, room);
      if (bad < least) { least = bad; best = n; to = { dx, dy }; }
    }
    last?.set(me.id, best);
    const d = Math.hypot(to.dx, to.dy);
    out.set(me.id, { ...to, stem: hangs ? long - d : me.hidden ? 0 : Math.max(0, d - me.half + 2), ...(hangs && { foot: { dx: down!.x, dy: down!.y, ring: me.foot!.ring } }) });
    taken.push({ x: me.x + to.dx, y: me.y + to.dy });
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
