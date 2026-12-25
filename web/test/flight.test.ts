/** lib/flight.ts: the fly-in's one eased move (docs/BUILDING.md "The fly-in"). */
import { describe, expect, it } from 'vitest';
import { easeInOutCubic, fadeParts, flightEase, flightFade, flightLens, flightPose, LENS, FLIGHT_MS, HOVER, hoverPose, poseHeight, through, VIA_AT, type Pose } from '../src/lib/flight';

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

  it('moves from the first frame and slows gently into the end', () => {
    expect(flightEase(0)).toBe(0);
    expect(flightEase(1)).toBe(1);
    // A tenth of the time in, a tenth of the way (a cubic ease-in-out would still be at 0.4 %).
    expect(flightEase(0.1)).toBeGreaterThan(0.08);
    expect(flightEase(0.05)).toBeGreaterThan(0.03);
    let last = 0;
    for (let t = 0.01; t <= 1.0001; t += 0.01) { const v = flightEase(t); expect(v).toBeGreaterThanOrEqual(last); last = v; }
    // Slow at the end: the last tenth of the time covers under 3 % of the way.
    expect(1 - flightEase(0.9)).toBeLessThan(0.03);
  });

  it('turns and tilts evenly over the whole flight, never down to straight down; the zoom moves at an even pace', () => {
    const via = hoverPose([3, 5], 0, -10, 12, 14, 0.4);
    expect(flightPose(far, via, home, 0).radius).toBeCloseTo(500);
    expect(flightPose(far, via, home, 1).radius).toBeCloseTo(22);
    let lastPhi = far.phi, lastTheta = far.theta, lastR = 500;
    for (let e = 0; e <= 1.0001; e += 0.01) {
      const p = flightPose(far, via, home, e);
      // One way only for every value: no dip to top-down and back, no late swing round.
      expect(p.phi).toBeLessThanOrEqual(lastPhi + 1e-9);
      expect(p.phi).toBeGreaterThanOrEqual(home.phi - 1e-9);
      expect(p.theta).toBeLessThanOrEqual(lastTheta + 1e-9);
      expect(p.radius).toBeLessThanOrEqual(lastR + 1e-9);
      lastPhi = p.phi; lastTheta = p.theta; lastR = p.radius;
    }
    // The turn is spread evenly: halfway through the time, halfway round.
    expect(flightPose(far, via, home, 0.5).theta).toBeCloseTo((far.theta + home.theta) / 2);
    // Until halfway the camera stays at or over the point over the home: never down at the ground or a wall.
    for (let e = 0; e <= VIA_AT; e += 0.01) expect(poseHeight(flightPose(far, via, home, e))).toBeGreaterThanOrEqual(poseHeight(via) - 0.5);
    // In log space the distance falls steadily.
    const r = flightPose(far, via, home, VIA_AT / 2).radius;
    expect(r).toBeLessThan(300);
    // The short way round.
    const turned = flightPose({ ...far, theta: 3.0 }, null, { ...home, theta: -3.0 }, 0.5);
    expect(Math.abs(Math.atan2(Math.sin(turned.theta), Math.cos(turned.theta)))).toBeGreaterThan(3);
  });

  it('flies straight for the home: it is what you look at well before halfway, and the way out is the same way back', () => {
    const off = (p: Pose) => Math.hypot(...p.target.map((v, i) => v - home.target[i]!)), start = off(far);
    let last = start, r = far.radius;
    for (let e = 0; e <= 1.0001; e += 0.01) {
      const p = flightPose(far, null, home, e);
      expect(off(p)).toBeLessThanOrEqual(last + 1e-9);
      expect(p.radius).toBeLessThanOrEqual(r + 1e-9);
      expect(p.phi).toBeGreaterThanOrEqual(home.phi - 1e-9);
      last = off(p); r = p.radius;
      const back = flightPose(home, null, far, 1 - e);
      expect(back.radius).toBeCloseTo(p.radius, 6);
      expect(back.target[0]).toBeCloseTo(p.target[0], 6);
    }
    expect(off(flightPose(far, null, home, 0.5))).toBeLessThan(start * 0.15);
    // The camera keeps the building view's slant for longer than half of the way: walls stand upright.
    expect(far.phi - flightPose(far, null, home, 0.5).phi).toBeLessThan((far.phi - home.phi) * 0.45);
  });

  it('halfway it is near the home on every screen, on an upright one over it sooner, never back out, and the way out is the same way back', () => {
    let last = flightPose(far, null, home, 0, true);
    expect(last.radius).toBeCloseTo(far.radius, 6);
    for (let e = 0; e <= 1.0001; e += 0.01) {
      const p = flightPose(far, null, home, e, true), back = flightPose(home, null, far, 1 - e, true);
      expect(p.radius).toBeLessThanOrEqual(last.radius + 1e-9);
      expect(p.phi).toBeLessThanOrEqual(last.phi + 1e-9);
      expect(p.theta).toBeLessThanOrEqual(last.theta + 1e-9);
      for (const k of ['radius', 'phi', 'theta'] as const) expect(back[k]).toBeCloseTo(p[k], 6);
      last = p;
    }
    expect(last.radius).toBeCloseTo(home.radius, 6);
    const [tall, wide] = [true, false].map((t) => flightPose(far, null, home, 0.5, t)) as [Pose, Pose];
    // Halfway on every screen is near the home by now, an upright one a little nearer still: the home is what you see, not roofs and road.
    expect(wide.radius).toBeLessThan(home.radius * 1.3);
    expect(tall.radius).toBeLessThan(wide.radius);
    expect(tall.phi).toBeLessThan(wide.phi);
  });

  it('fades the floors above and the roof before the camera drops in, and brings them back only once over the roof', () => {
    const via = hoverPose([3, 5], 0, -10, 12, 14, 0.4);
    // Going in: the floors above have gone before the camera is lower than the point over the home.
    for (let e = 0; e <= 1; e += 0.01) {
      if (poseHeight(flightPose(far, via, home, e)) < poseHeight(via) + 1) expect(fadeParts(flightFade(e, true)).above, `at ${e}`).toBeLessThan(0.01);
    }
    expect(flightFade(0, true)).toBe(1);
    expect(flightFade(1, true)).toBe(0);
    // It starts at once: the floors above are going within the first tenth.
    expect(fadeParts(flightFade(0.1, true)).above).toBeLessThan(0.9);
    // Coming out: nothing of the floors above until the camera is back over the roof.
    expect(flightFade(0, false)).toBe(0);
    expect(fadeParts(flightFade(VIA_AT, false)).above).toBe(0);
    expect(flightFade(1, false)).toBe(1);
  });

  it('fades the photo to the navy, and the navy last: the ground never shows through a flat grey', () => {
    for (let s = 0; s <= 1.0001; s += 0.02) {
      const p = fadeParts(s);
      // While any photo shows, the navy under it is whole.
      if (p.photo > 0) expect(p.plate).toBe(1);
      expect(p.above).toBeLessThanOrEqual(p.photo + 1e-9);
    }
  });
});

describe('the lens on the way', () => {
  it('is the home\'s own at both ends and longer over the open home, the same way in and out', () => {
    for (const e of [0, 1]) expect(flightLens(e, true)).toBeCloseTo(1, 9);
    expect(flightLens(0.55, true)).toBeCloseTo(LENS, 9);
    for (const e of [0.1, 0.3, 0.8, 0.95]) {
      expect(flightLens(e, true)).toBeCloseTo(flightLens(1 - e, false), 9);
      expect(flightLens(e, true)).toBeGreaterThan(1);
    }
  });
});
