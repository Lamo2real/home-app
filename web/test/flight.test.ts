/** lib/flight.ts: the fly-in's two stages on one eased clock (docs/BUILDING.md "The fly-in"). */
import { describe, expect, it } from 'vitest';
import { easeInOutCubic, flightFade, flightPose, FLIGHT_MS, HOVER, hoverPose, poseHeight, through, VIA_AT, type Pose } from '../src/lib/flight';

const far: Pose = { target: [0, 9, 0], radius: 500, phi: 0.98, theta: 0.4 };
const home: Pose = { target: [3, 0, 5], radius: 22, phi: 0.86, theta: -0.62 };

describe('the flight (docs/BUILDING.md "The fly-in")', () => {
  it('is an eased move of about 2 s', () => {
    expect(FLIGHT_MS).toBeGreaterThanOrEqual(1800);
    expect(FLIGHT_MS).toBeLessThanOrEqual(2200);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
  });

  it('passes through its knots and never overshoots them', () => {
    expect(through(10, 4, 2, 0)).toBe(10);
    expect(through(10, 4, 2, VIA_AT)).toBe(4);
    expect(through(10, 4, 2, 1)).toBe(2);
    let last = 10;
    for (let e = 0; e <= 1.0001; e += 0.01) {
      const v = through(10, 4, 2, e);
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      last = v;
    }
    // A turning point at the middle knot: flat there, never past it.
    for (let e = 0; e <= 1; e += 0.01) expect(through(0.98, 0.62, 0.86, e)).toBeGreaterThanOrEqual(0.62 - 1e-9);
  });

  it('stands over the home at about 1.3 times the building\'s height, the whole home in view', () => {
    const p = hoverPose([3, 5], 0, -10, 12, 14, 0.4);
    expect(poseHeight(p)).toBeCloseTo(Math.max(-10 + HOVER.height * 22, 12 + HOVER.clear));
    expect(p.target).toEqual([3, 0, 5]);
    expect(p.radius).toBeGreaterThanOrEqual(14 * 1.2);
    // A low building: never closer than 6 m over its top.
    expect(poseHeight(hoverPose([0, 0], 0, -0.3, 3, 8, 0))).toBeGreaterThanOrEqual(9 - 1e-9);
  });

  it('dollies in to over the home, then drops in; the zoom moves at an even pace', () => {
    const via = hoverPose([3, 5], 0, -10, 12, 14, 0.4);
    expect(flightPose(far, via, home, 0).radius).toBeCloseTo(500);
    expect(flightPose(far, via, home, VIA_AT).radius).toBeCloseTo(via.radius);
    expect(flightPose(far, via, home, 1).radius).toBeCloseTo(22);
    // Through stage 1 the camera stays at or over the point over the home: never down at the ground or a wall.
    for (let e = 0; e <= VIA_AT; e += 0.01) expect(poseHeight(flightPose(far, via, home, e))).toBeGreaterThanOrEqual(poseHeight(via) - 0.5);
    // In log space the distance falls steadily: the halfway of stage 1 is about the geometric middle.
    const r = flightPose(far, via, home, VIA_AT / 2).radius;
    expect(r).toBeLessThan(300);
    expect(r).toBeGreaterThan(via.radius * 1.5);
    // The short way round.
    const turned = flightPose({ ...far, theta: 3.0 }, null, { ...home, theta: -3.0 }, 0.5);
    expect(Math.abs(Math.atan2(Math.sin(turned.theta), Math.cos(turned.theta)))).toBeGreaterThan(3);
  });

  it('fades the floors above before the drop in, and brings them back only once over the roof', () => {
    // Going in: the fade (1 → 0) is under 0.46 (the floors above under 0.1) before halfway.
    expect(flightFade(0, true)).toBe(1);
    expect(flightFade(VIA_AT - 0.05, true)).toBeLessThan(0.46);
    expect(flightFade(1, true)).toBe(0);
    // Coming out: nothing of the floors above (fade under 0.4) until halfway.
    expect(flightFade(0, false)).toBe(0);
    expect(flightFade(VIA_AT, false)).toBeLessThan(0.45);
    expect(flightFade(1, false)).toBe(1);
  });
});
