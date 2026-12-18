/** lib/tour-shots.ts: the tour's shots as time (docs/TOUR.md "Motion", "Engine API (CONTRACT v1.18)"). */
import { describe, expect, it } from 'vitest';
import {
  approach, azimuthDir, bestAzimuth, MAX_SWING, easeInOut, eventProgress, KEEP_ANGLE, roomAzimuths, visibleShare, fillGlow, FILL_PEAK, PLAN_WALL, roomAzimuth, shotLevel, shotMs, shotTime, TOUR_MS,
  unfillGlow, wallScale, washAt,
} from '../src/lib/tour-shots';

describe('shotTime', () => {
  it('a room moves for 2.0 s, fills for 0.8 s, then is still', () => {
    expect(shotTime('room', 0)).toEqual({ phase: 'moving', move: 0, fill: 0, unfill: 0 });
    expect(shotTime('room', 1000)).toMatchObject({ phase: 'moving', move: 0.5, fill: 0 });
    expect(shotTime('room', 250).unfill).toBe(0.5);
    expect(shotTime('room', 2400)).toMatchObject({ phase: 'filling', move: 1, fill: 0.5 });
    expect(shotTime('room', 2800)).toMatchObject({ phase: 'still', fill: 1 });
    expect(shotMs('room')).toBe(2800);
  });

  it('the rise and the plan only move; the whole home moves 2.4 s then fills', () => {
    expect(shotTime('rise', 1200)).toMatchObject({ phase: 'moving', move: 0.5 });
    expect(shotTime('rise', TOUR_MS.rise).phase).toBe('still');
    expect(shotTime('plan', TOUR_MS.plan).phase).toBe('still');
    expect(shotTime('whole', 2400).phase).toBe('filling');
    expect(shotMs('rise')).toBe(2400);
    expect(shotMs('whole')).toBe(3200);
  });

  it('instant, or a time that is no number, is already still; a time before the start counts as 0', () => {
    expect(shotTime('room', 10, true)).toEqual({ phase: 'still', move: 1, fill: 1, unfill: 1 });
    expect(shotTime('room', Number.NaN).phase).toBe('still');
    expect(shotTime('room', -50)).toMatchObject({ phase: 'moving', move: 0 });
  });

  it('the event progress is eased while moving and linear while filling', () => {
    expect(eventProgress(shotTime('rise', 600))).toBeCloseTo(easeInOut(0.25));
    expect(eventProgress(shotTime('room', 2200))).toBeCloseTo(0.25);
    expect(eventProgress(shotTime('room', 9999))).toBe(1);
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBe(0.5);
    expect(easeInOut(1)).toBe(1);
  });
});

describe('walls and the cut', () => {
  it('a wall goes from 2 cm (level 0) to its cut height (level 1)', () => {
    expect(wallScale(0, 1, 2.5) * 2.5).toBeCloseTo(PLAN_WALL);
    expect(wallScale(1, 1, 2.5)).toBe(1);
    expect(wallScale(1, 0.4, 2.5)).toBeCloseTo(0.4);
    expect(wallScale(0.5, 1, 2)).toBeCloseTo((0.01 + 1) / 2);
    // Out-of-range levels are held; a wall with no height stays whole.
    expect(wallScale(2, 1, 2.5)).toBe(1);
    expect(wallScale(-1, 1, 2.5) * 2.5).toBeCloseTo(PLAN_WALL);
    expect(wallScale(0, 1, 0)).toBe(1);
    expect(shotLevel('plan')).toBe(0);
    expect(shotLevel('rise')).toBe(1);
  });

  it('the cut eases toward its target and lands within 0.001', () => {
    const a = approach(1, 0.4, 16);
    expect(a).toBeLessThan(1);
    expect(a).toBeGreaterThan(0.4);
    let c = 1;
    for (let i = 0; i < 200 && c !== 0.4; i++) c = approach(c, 0.4, 16);
    expect(c).toBe(0.4);
    expect(approach(1, 0.4, 0)).toBe(0.4);
  });
});

describe('the fill-in, the wash and the swing', () => {
  it('the overlay fades out as a room fills in, and up as one goes back to blueprint', () => {
    expect(fillGlow(0)).toBe(FILL_PEAK);
    expect(fillGlow(1)).toBe(0);
    // Soft (a tint, not a flash) and eased out: most of it gone by half way.
    expect(FILL_PEAK).toBeLessThanOrEqual(0.35);
    expect(fillGlow(0.5)).toBeLessThan(FILL_PEAK * 0.2);
    expect(unfillGlow(0)).toBe(0);
    expect(unfillGlow(1)).toBe(FILL_PEAK);
  });

  it('the wash rises to 0.22 by 35 % and is gone by 85 %', () => {
    expect(washAt(0)).toBe(0);
    expect(washAt(0.3)).toBeCloseTo(0.42);
    // Held over the middle 40 % of the move.
    expect(washAt(0.5)).toBeCloseTo(0.42);
    expect(washAt(0.7)).toBeCloseTo(0.42);
    expect(washAt(0.8)).toBeGreaterThan(0);
    expect(washAt(0.8)).toBeLessThan(0.42);
    expect(washAt(0.9)).toBe(0);
    expect(washAt(1)).toBe(0);
  });

  it('rooms are seen a little from each side in turn', () => {
    expect(roomAzimuth(1, 0)).toBeLessThan(1);
    expect(roomAzimuth(1, 1)).toBeGreaterThan(1);
  });
});

describe('the angle into a room (docs/TOUR.md "01 … R, one room")', () => {
  const room: [number, number][] = [[0, 0], [3, 0], [3, 3], [0, 3]];
  const POLAR = 0.76;
  it('sees all of an open floor', () => {
    expect(visibleShare(room, [], POLAR, Math.PI / 4)).toBe(1);
  });
  it('a tall wall close to the room on the camera side hides part of it; seen from the other side it does not', () => {
    // A 2.5 m wall 0.5 m south of the room (z = 3.5), running east-west. The camera to the south (+z) looks over it.
    const wall = { a: [-1, 3.5] as const, b: [4, 3.5] as const, height: 2.5 };
    const south = visibleShare(room, [wall], POLAR, 0);
    const north = visibleShare(room, [wall], POLAR, Math.PI);
    expect(south).toBeGreaterThan(0);
    expect(south).toBeLessThan(1);
    expect(north).toBe(1);
    // Cut to 1 m, it hides less.
    expect(visibleShare(room, [{ ...wall, height: 1 }], POLAR, 0)).toBeGreaterThan(south);
  });
  it('an L-shaped room counts only its own floor', () => {
    const l: [number, number][] = [[0, 0], [4, 0], [4, 4], [2, 4], [2, 2], [0, 2]];
    expect(visibleShare(l, [], POLAR, 0)).toBe(1);
    expect(visibleShare([[0, 0], [1, 1]], [], POLAR, 0)).toBe(0);
  });
  it('tries the tour\'s own swing first, then the four diagonals', () => {
    const a = roomAzimuths(-0.62, 1);
    expect(a).toHaveLength(5);
    expect(a[0]).toBeCloseTo(-0.62 + 0.18);
    expect(a.slice(1).map((x) => Math.abs(x) / (Math.PI / 4))).toEqual([1, 3, 1, 3]);
    expect(azimuthDir(0)).toEqual([0, 1]);
  });
  it('picks the angle that sees most, keeping the tour\'s own on a near tie', () => {
    const score = (v: Record<number, number>) => (a: number) => v[a] ?? 0;
    expect(bestAzimuth([0.1, 1, 2], score({ 0.1: 0.5, 1: 0.9, 2: 0.6 }))).toBe(1);
    expect(bestAzimuth([0.1, 1, 2], score({ 0.1: 0.9, 1: 0.9 + KEEP_ANGLE / 4, 2: 0.6 }))).toBe(0.1);
  });
  it('from where the camera is: keeps that angle unless another sees 15 % more, and turns 60° at most', () => {
    const score = (v: Record<number, number>) => (a: number) => v[a] ?? 0;
    // 0.5 sees 10 % more than where the camera is: not enough to turn.
    expect(bestAzimuth([0.5, 2], score({ 0: 0.8, 0.5: 0.88, 2: 1 }), 0)).toBe(0);
    // 0.5 sees 25 % more: turn to it. 2 sees even more, but is more than 60° away.
    expect(bestAzimuth([0.5, 2], score({ 0: 0.8, 0.5: 1, 2: 1 }), 0)).toBe(0.5);
    // Across the ±π seam: 3.0 to -3.0 is a turn of 0.28, not 6.
    const a = bestAzimuth([-3], score({ 3: 0.5, [-3]: 0.9 }), 3);
    expect(Math.abs(a - 3)).toBeLessThan(MAX_SWING + 1e-9);
    expect(Math.cos(a - -3)).toBeCloseTo(1);
    // Every answer is within MAX_SWING of where the camera is.
    for (let c = -3; c <= 3; c += 0.5) {
      const got = bestAzimuth([0.1, 1, 2, -1, -2.5], (x) => Math.cos(x - 2), c);
      expect(Math.abs(got - c)).toBeLessThanOrEqual(MAX_SWING + 1e-9);
    }
  });
});
