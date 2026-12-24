import { describe, expect, it } from 'vitest';
import { between, keepInSight, makeRoom, sameMove, shown, STAY, unmoved, type Move, type Rect } from '../src/lib/make-room';

/** The home makes room for a panel (docs/LOOK.md "The home makes room"). */
const W = 1224, H = 982;
const after = (b: Rect, m: Move): Rect => ({ l: W / 2 + (b.l - W / 2) * m.k + m.x, r: W / 2 + (b.r - W / 2) * m.k + m.x, t: H / 2 + (b.t - H / 2) * m.k + m.y, b: H / 2 + (b.b - H / 2) * m.k + m.y });

describe('makeRoom', () => {
  it('does nothing when the home is free already', () => {
    expect(makeRoom({ l: 100, r: 700, t: 200, b: 700 }, { l: 16, r: 850, t: 0, b: H }, W, H)).toEqual(STAY);
  });
  it('takes the smallest step that clears the panel, and no smaller size than needed', () => {
    const box = { l: 200, r: 1000, t: 200, b: 800 }, free = { l: 16, r: 852, t: 0, b: H };
    const m = makeRoom(box, free, W, H), a = after(box, m);
    expect(m.k).toBe(1);
    expect(a.r).toBeCloseTo(free.r);
    expect(a.l).toBeGreaterThanOrEqual(free.l);
    expect(m.y).toBe(0);
  });
  it('makes a wide home smaller, but not tiny: then it stands in the middle of what is free', () => {
    const box = { l: 0, r: 1224, t: 200, b: 800 }, free = { l: 16, r: 852, t: 0, b: H };
    const a = after(box, makeRoom(box, free, W, H));
    expect(a.l).toBeGreaterThanOrEqual(free.l - 12);
    const m = makeRoom(box, { l: 16, r: 400, t: 0, b: H }, W, H, 0.7);
    expect(m.k).toBe(0.7);
    expect((after(box, m).l + after(box, m).r) / 2).toBeCloseTo(208);
  });
  it('stays put without a shape or without room', () => {
    expect(makeRoom({ l: 5, r: 5, t: 0, b: 9 }, { l: 0, r: 500, t: 0, b: 500 }, W, H)).toEqual(STAY);
    expect(makeRoom({ l: 0, r: 500, t: 0, b: 500 }, { l: 0, r: 20, t: 0, b: 500 }, W, H)).toEqual(STAY);
  });
  it('keeps the pressed lamp in sight when the home does not fit, and changes nothing when it already is', () => {
    const w = 402, h = 780, free = { l: 8, r: 394, t: 70, b: 340 }, home = { l: 20, r: 380, t: 120, b: 700 };
    const m = makeRoom(home, free, w, h, 0.8), low = { x: 200, y: 680 }, mid = { x: 200, y: 410 };
    expect(shown(low, m, w, h).y).toBeGreaterThan(free.b); // the home is too tall: its lowest lamp would be behind the sheet
    const kept = keepInSight(m, low, free, w, h, 44);
    expect(shown(low, kept, w, h).y).toBeCloseTo(free.b - 44);
    expect(kept.k).toBe(m.k);
    expect(keepInSight(m, mid, free, w, h, 44)).toEqual(m);
    // And back: where a point stood before the move.
    const back = unmoved(shown(low, kept, w, h), kept, w, h);
    expect(back.x).toBeCloseTo(low.x); expect(back.y).toBeCloseTo(low.y);
  });
  it('goes there in a straight line', () => {
    const to = { x: -120, y: 40, k: 0.8 };
    expect(between(STAY, to, 0)).toEqual(STAY);
    expect(sameMove(between(STAY, to, 1), to)).toBe(true);
    expect(between(STAY, to, 0.5)).toEqual({ x: -60, y: 20, k: 0.9 });
    expect(sameMove(STAY, to)).toBe(false);
  });
});
