/**
 * The home makes room (docs/LOOK.md "The home makes room"): how far the picture moves, and how much smaller it gets, so
 * what matters stands in the free part of the screen when a panel opens. Pure.
 */
export type Rect = { l: number; t: number; r: number; b: number };
/** A point p shows at the middle + (p - the middle) * k + (x, y). */
export type Move = { x: number; y: number; k: number };

export const STAY: Move = { x: 0, y: 0, k: 1 };

/** The smallest step that puts `box` inside `free` on a `w` x `h` canvas; never smaller than `least` of its size, and as big as fits up to `most`. */
export function makeRoom(box: Rect, free: Rect, w: number, h: number, least = 0.7, most = 1): Move {
  const bw = box.r - box.l, bh = box.b - box.t, fw = free.r - free.l, fh = free.b - free.t;
  if (!(bw > 0) || !(bh > 0) || !(fw > 40) || !(fh > 40)) return STAY;
  const k = Math.min(most, Math.max(least, Math.min(fw / bw, fh / bh)));
  const step = (a: number, b: number, from: number, to: number, mid: number) => {
    const lo = mid + (a - mid) * k, hi = mid + (b - mid) * k;
    if (hi - lo > to - from) return (from + to) / 2 - (lo + hi) / 2; // still too big: in the middle
    return lo < from ? from - lo : hi > to ? to - hi : 0;
  };
  return { x: step(box.l, box.r, free.l, free.r, w / 2), y: step(box.t, box.b, free.t, free.b, h / 2), k };
}

/** Where a point of the picture stands after a move. */
export const shown = (p: { x: number; y: number }, m: Move, w: number, h: number) => ({ x: w / 2 + (p.x - w / 2) * m.k + m.x, y: h / 2 + (p.y - h / 2) * m.k + m.y });

/** `m`, and a little further where that is what it takes to keep the point `p` in the free part, `pad` px from its edges. */
export function keepInSight(m: Move, p: { x: number; y: number }, free: Rect, w: number, h: number, pad: number): Move {
  const at = shown(p, m, w, h);
  const inside = (v: number, a: number, b: number) => (b - a < 2 * pad ? (a + b) / 2 : Math.min(b - pad, Math.max(a + pad, v))) - v;
  return { x: m.x + inside(at.x, free.l, free.r), y: m.y + inside(at.y, free.t, free.b), k: m.k };
}

/** What is left of the screen beside an open panel, and under it (null: nothing, as over a phone's sheet). */
export type Parts = { beside: Rect; under: Rect | null };
/** How big `box` may be drawn in `free`, against its size now; 0 where there is no place at all. */
const fit = (box: Rect, free: Rect) => (free.r - free.l > 40 && free.b - free.t > 40 ? Math.min((free.r - free.l) / (box.r - box.l), (free.b - free.t) / (box.b - box.t)) : 0);
/** Beside the panel; under it only where `box` gets a good deal bigger there: on a tablet held upright. */
export const roomiest = (box: Rect, { beside, under }: Parts): Rect => (under && fit(box, under) > fit(box, beside) * 1.25 ? under : beside);

/** The room whose plate is open, clear of it. */
export const showRoom = (room: Rect, parts: Parts, w: number, h: number): Move => makeRoom(room, roomiest(room, parts), w, h, 0.5);

/** From the pressed lamp to the edge of the free part at least, px: its mark and its name fit in it. */
export const LAMP_PAD = 44;
/**
 * A lamp's panel is open: the whole home beside it where that fits, or else the lamp's own room, up to 1.7 times as big, so
 * what the panel does can be seen. `lamp` (where it stands now) is in sight always. `sheet`: a phone's, over the whole width.
 */
export function showLamp(at: { home: Rect | null; room: Rect | null; lamp: { x: number; y: number } | null }, parts: Parts, w: number, h: number, sheet: boolean): Move {
  const whole: Rect = sheet ? parts.beside : { ...parts.beside, t: 0, b: h };
  const least = sheet ? 0.8 : 0.7, own = at.room && (sheet || !at.home || fit(at.home, whole) < least) ? at.room : null;
  const free = own ? roomiest(own, parts) : parts.beside;
  const m = own ? makeRoom(own, free, w, h, sheet ? least : 0.5, 1.7) : at.home ? makeRoom(at.home, whole, w, h, least) : STAY;
  return at.lamp ? keepInSight(m, at.lamp, free, w, h, LAMP_PAD) : m;
}

export const between = (a: Move, b: Move, t: number): Move => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, k: a.k + (b.k - a.k) * t });
export const sameMove = (a: Move, b: Move): boolean => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.k - b.k) < 0.002;
