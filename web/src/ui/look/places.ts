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
/** The same for the small sign a lamp has at rest on a computer, on or off. */
export const QUIET_CLEAR = 14;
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

/** A room's light key: how far its cap stands out from the end of the name's plate and how far it lies over it, and how big the key is to a finger, px. */
export const KEY_OUT = 22, KEY_TUCK = 4, KEY_TAP = 48;
export type KeySide = 'left' | 'right';
/** What a finger can press of the key at one end of a name; `r` is the name and its cap together. */
const keyBox = (r: Box, side: KeySide): Box => {
  const l = side === 'right' ? r.r - KEY_OUT - KEY_TUCK : r.l + KEY_OUT + KEY_TUCK - KEY_TAP, t = (r.t + r.b - KEY_TAP) / 2;
  return { l, r: l + KEY_TAP, t, b: t + KEY_TAP };
};
const meet = (a: Box, b: Box) => a.l < b.r - 0.5 && a.r > b.l + 0.5 && a.t < b.b - 0.5 && a.b > b.t + 0.5;
/** A lamp's button, px. */
const lampBox = (p: { x: number; y: number }): Box => ({ l: p.x - 24, r: p.x + 24, t: p.y - 24, b: p.y + 24 });
const SIDES = ['right', 'left'] as const;

/** Whether a name standing at `r` has an end free for its key: clear of the lamps' buttons, the keys and panels and the names `taken`. */
export function keyFits(r: Box, buttons: readonly { x: number; y: number }[], blocks: readonly Box[], taken: readonly Box[], box: Box): boolean {
  return SIDES.some((s) => {
    const k = keyBox(r, s);
    return k.l >= box.l - 8 && k.r <= box.r + 8 && ![...blocks, ...taken].some((b) => meet(k, b)) && !buttons.some((p) => meet(k, lampBox(p)));
  });
}

/** `keyFits` for a name about to stand at `r`, and that it takes the last free end from none of the names that stand already (`taken`, each with 4 px round it). */
export function keysFit(r: Box, buttons: readonly { x: number; y: number }[], blocks: readonly Box[], taken: readonly Box[], box: Box): boolean {
  return keyFits(r, buttons, blocks, taken, box) && taken.every((b) => {
    const own = { l: b.l + 4, r: b.r - 4, t: b.t + 4, b: b.b - 4 }, rest = taken.filter((o) => o !== b);
    return keyFits(own, buttons, blocks, [...rest, r], box) || !keyFits(own, buttons, blocks, rest, box);
  });
}

/**
 * At which end of its name each room's light key stands (docs/LOOK.md "A room's light key"): the right one, else the left,
 * so that no key's 48 px lie on another key, another name, a lamp's button or a panel, and as many rooms as can be have
 * one. A room left out has no free end from here. `x`: the middle of its 48 px.
 */
export function keySides(names: readonly (NameSize & { key: boolean })[], buttons: readonly { x: number; y: number }[], blocks: readonly Box[], box: Box): Map<string, { side: KeySide; x: number }> {
  const rects = names.map((n) => ({ n, r: { l: n.x - n.w / 2, r: n.x + n.w / 2, t: n.y - n.h / 2, b: n.y + n.h / 2 } }));
  const ways = rects.filter(({ n }) => n.key).map(({ n, r }) => ({
    id: n.id,
    free: SIDES.map((side) => ({ side, k: keyBox(r, side) })).filter(({ k }) => k.l >= box.l - 8 && k.r <= box.r + 8
      && !blocks.some((b) => meet(k, b)) && !buttons.some((p) => meet(k, lampBox(p))) && !rects.some((o) => o.n !== n && meet(k, o.r))),
  })).filter((w) => w.free.length);
  type Pick = { id: string; side: KeySide; k: Box };
  let best: Pick[] = [], looks = 0;
  const go = (i: number, picked: Pick[]) => {
    if (picked.length > best.length) best = [...picked];
    if (i === ways.length || best.length === ways.length || picked.length + ways.length - i <= best.length || ++looks > 3000) return;
    for (const f of ways[i]!.free) if (!picked.some((p) => meet(p.k, f.k))) go(i + 1, [...picked, { id: ways[i]!.id, ...f }]);
    go(i + 1, picked);
  };
  go(0, []);
  return new Map(best.map((p) => [p.id, { side: p.side, x: (p.k.l + p.k.r) / 2 }]));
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
const MARK = 12;
/** How far a mark may stand from its lamp's shade, px, and from a lamp that has no shade in the picture: its button still reaches it. */
const REACH = [18, 22, 27, 33] as const, ROAM = [0, 10, 18, 26, 34, 42] as const;
const AROUND = 16;
/** What a mark had better not lie on, each for the whole of it, in px of distance: another room or the street, the top of a wall, a window or a door, furniture. */
const ON = { other: 220, top: 200, glass: 70, busy: 26 };
/** So many px better another place must be before a mark leaves the one it has. */
const STAY = 14;
export type MarkSpot = { dx: number; dy: number; /** How long its stem to the shade is, px, from its own middle; 0: none. */ stem: number };

/**
 * Each small mark on a free place of its lamp's own room (docs/LOOK.md "Lamps"): off the tops of the walls, the windows, the other
 * lamps and their marks, as near its lamp as it goes. A lamp whose shade you see (`half`) has it beside the shade, on a short
 * stem; one that is gone with the ceiling or stands behind a wall (`hidden`) has it on its room, near its very place.
 * `last`: the place each had, kept while no other is clearly better, so none jumps as the home turns.
 */
export function signLamps(
  own: readonly (Spot & { half: number; roomId?: string; hidden?: boolean })[], all: readonly (Spot & { half: number; hidden?: boolean })[], map: RoomMap, blocks: readonly Box[] = [], last?: Map<string, number>,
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
    let best = 0, least = Infinity, to = { dx: 0, dy: 0 };
    for (let n = 0; n < far.length * AROUND; n++) {
      const ring = Math.floor(n / AROUND), turn = n % AROUND, off = far[ring]! + (me.hidden ? 0 : me.half);
      if (!off && turn) continue;
      // Right first, then left, then further round.
      const a = (turn * Math.PI * 2) / AROUND, dx = Math.cos(a) * off, dy = Math.sin(a) * off, x = me.x + dx, y = me.y + dy;
      let bad = (off + (me.hidden ? 0 : 3 * Math.abs(Math.sin(a)))) - (n === kept ? STAY : 0);
      if (bad >= least) continue;
      for (const o of all) if (o.id !== me.id && !o.hidden) bad += 6 * Math.max(0, o.half + MARK + 2 - Math.hypot(o.x - x, o.y - y));
      for (const q of taken) bad += 6 * Math.max(0, 30 - Math.hypot(q.x - x, q.y - y));
      for (const b of blocks) if (x > b.l - MARK && x < b.r + MARK && y > b.t - MARK && y < b.b + MARK) bad += ON.other;
      if (bad < least) bad += ground(x, y, room);
      if (bad < least) { least = bad; best = n; to = { dx, dy }; }
    }
    last?.set(me.id, best);
    const d = Math.hypot(to.dx, to.dy);
    out.set(me.id, { ...to, stem: me.hidden ? 0 : Math.max(0, d - me.half + 2) });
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
export function tagLamps(tags: readonly NameSize[], lamps: readonly Spot[], blocks: readonly Box[], box: Box, off = TAG_OFF, clear = QUIET_CLEAR): Map<string, LampTag> {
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
