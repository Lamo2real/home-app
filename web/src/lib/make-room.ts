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

/** Where a point of the picture stands after a move, and where it stood before one. */
export const shown = (p: { x: number; y: number }, m: Move, w: number, h: number) => ({ x: w / 2 + (p.x - w / 2) * m.k + m.x, y: h / 2 + (p.y - h / 2) * m.k + m.y });
export const unmoved = (p: { x: number; y: number }, m: Move, w: number, h: number) => ({ x: w / 2 + (p.x - m.x - w / 2) / m.k, y: h / 2 + (p.y - m.y - h / 2) / m.k });

/** `m`, and a little further where that is what it takes to keep the point `p` in the free part, `pad` px from its edges. */
export function keepInSight(m: Move, p: { x: number; y: number }, free: Rect, w: number, h: number, pad: number): Move {
  const at = shown(p, m, w, h);
  const inside = (v: number, a: number, b: number) => (b - a < 2 * pad ? (a + b) / 2 : Math.min(b - pad, Math.max(a + pad, v))) - v;
  return { x: m.x + inside(at.x, free.l, free.r), y: m.y + inside(at.y, free.t, free.b), k: m.k };
}

export const between = (a: Move, b: Move, t: number): Move => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, k: a.k + (b.k - a.k) * t });
export const sameMove = (a: Move, b: Move): boolean => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.k - b.k) < 0.002;
