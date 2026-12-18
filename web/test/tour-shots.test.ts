/** lib/tour-shots.ts: the tour's shots as time (docs/TOUR.md "Motion", "Engine API (CONTRACT v1.17)"). */
import { describe, expect, it } from 'vitest';
import {
  approach, easeInOut, eventProgress, fillGlow, FILL_PEAK, PLAN_WALL, roomAzimuth, shotLevel, shotMs, shotTime, TOUR_MS,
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
    expect(unfillGlow(0)).toBe(0);
    expect(unfillGlow(1)).toBe(FILL_PEAK);
  });

  it('the wash rises to 0.22 by 35 % and is gone by 85 %', () => {
    expect(washAt(0)).toBe(0);
    expect(washAt(0.35)).toBeCloseTo(0.22);
    expect(washAt(0.6)).toBeGreaterThan(0);
    expect(washAt(0.6)).toBeLessThan(0.22);
    expect(washAt(0.85)).toBe(0);
    expect(washAt(1)).toBe(0);
  });

  it('rooms are seen a little from each side in turn', () => {
    expect(roomAzimuth(1, 0)).toBeLessThan(1);
    expect(roomAzimuth(1, 1)).toBeGreaterThan(1);
  });
});
