/** lib/facade.ts: the building's outside as pure rules (docs/BUILDING.md "How it is drawn"). */
import { describe, expect, it } from 'vitest';
import type { P2 } from '../src/lib/building';
import {
  buildingSeed, CONTACT_STEPS, contactStrip, edgeNormal, facadeOf, facing, flightFloor, insideBy, offsetRing, outsideBy, signedArea2,
} from '../src/lib/facade';

const square: P2[] = [[0, 0], [20, 0], [20, 10], [0, 10]];
const court: P2[] = [[5, 3], [15, 3], [15, 7], [5, 7]];
const centre = (r: P2[]): P2 => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];

describe('which way the walls face', () => {
  it('turns any ring so every edge normal points away from the building', () => {
    for (const ring of [square, square.slice().reverse()]) {
      const f = facing(ring, false);
      const c = centre(f);
      for (let i = 0; i < f.length; i++) {
        const a = f[i]!, b = f[(i + 1) % f.length]!, n = edgeNormal(a, b);
        const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        expect(n[0] * (m[0] - c[0]) + n[1] * (m[1] - c[1])).toBeGreaterThan(0);
      }
    }
    // A courtyard's walls face into the courtyard.
    for (const ring of [court, court.slice().reverse()]) {
      const f = facing(ring, true);
      const c = centre(f);
      const n = edgeNormal(f[0]!, f[1]!);
      const m: P2 = [(f[0]![0] + f[1]![0]) / 2, (f[0]![1] + f[1]![1]) / 2];
      expect(n[0] * (c[0] - m[0]) + n[1] * (c[1] - m[1])).toBeGreaterThan(0);
    }
    expect(Math.sign(signedArea2(facing(square, false)))).toBe(-Math.sign(signedArea2(facing(court, true))));
  });

  it('moves a ring into the building by its parapet thickness, square corners mitred', () => {
    const inner = offsetRing(facing(square, false), -0.3);
    const xs = inner.map((p) => p[0]).sort((a, b) => a - b), zs = inner.map((p) => p[1]).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(0.3);
    expect(xs[3]).toBeCloseTo(19.7);
    expect(zs[0]).toBeCloseTo(0.3);
    expect(zs[3]).toBeCloseTo(9.7);
    // A courtyard's inner line lies in the building, round the courtyard.
    const ci = offsetRing(facing(court, true), -0.3).map((p) => p[0]).sort((a, b) => a - b);
    expect(ci[0]).toBeCloseTo(4.7);
    // A needle-sharp corner can't shoot out more than the mitre limit.
    const needle = facing([[0, 0], [40, 0.5], [0, 1]], false);
    for (const [p, q] of offsetRing(needle, -0.3, 3).map((p, i) => [p, needle[i]!] as const)) expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeLessThanOrEqual(0.9 + 1e-9);
  });
});

describe('the window grid', () => {
  it('lays every wall\'s bays end to end, a blank column for a wall too short for a window, the entrance on the longest wall', () => {
    const f = facadeOf([[0, 0], [21, 0], [21, 1], [0, 1]]);
    // 21 m walls get 7 bays; 1 m walls none, but one blank column each.
    expect(f.edges.map((e) => e.bays).sort()).toEqual([0, 0, 7, 7]);
    expect(f.columns).toBe(16);
    expect(f.edges[f.entrance!.edge]!.length).toBe(21);
    const e = f.edges[f.entrance!.edge]!;
    expect(f.entrance!.column).toBe(e.u0 + 3);
  });

  it('gives every outline a number of its own, always the same one', () => {
    expect(buildingSeed(square)).toBe(buildingSeed(square.map(([x, z]): P2 => [x, z])));
    expect(buildingSeed(square)).not.toBe(buildingSeed(court));
  });

  it('puts the entrance on the long street wall the camera first sees', () => {
    const ring: P2[] = [[0, 0], [30, 0], [30, 21], [0, 21]];
    // From the south (+z) the door is on the 30 m wall at z = 21; from the east (+x) on the 21 m wall at x = 30.
    const south = facadeOf(ring, [], [0, 1]);
    const e = south.edges[south.entrance!.edge]!;
    expect(e.a[1]).toBe(21);
    expect(e.b[1]).toBe(21);
    const east = facadeOf(ring, [], [1, 0.1]);
    const e2 = east.edges[east.entrance!.edge]!;
    expect(e2.a[0]).toBe(30);
    expect(e2.b[0]).toBe(30);
  });
});

describe('the ground and the flight', () => {
  it('measures how far outside or inside the building a point is; a courtyard counts as outside', () => {
    expect(outsideBy([10, 1], square, [court])).toBe(0);
    expect(outsideBy([25, 5], square, [court])).toBeCloseTo(5);
    expect(outsideBy([10, 5], square, [court])).toBeCloseTo(2);
    expect(insideBy([10, 1], square, [court])).toBeCloseTo(1);
    expect(insideBy([25, 5], square, [court])).toBe(0);
    expect(insideBy([10, 5], square, [court])).toBe(0);
  });

  it('keeps the camera over the walls that show, falling away at 45° outside them', () => {
    expect(flightFloor([10, 1], square, [], 18, 2)).toBe(20);
    expect(flightFloor([26, 5], square, [], 18, 2)).toBeCloseTo(14);
    expect(flightFloor([80, 5], square, [], 18, 2)).toBeCloseTo(-40);
  });

  it('lays a soft contact shadow round the foot: darkest at the wall, gone at its reach, into a courtyard too', () => {
    const rings = facadeOf(square, [court]).rings;
    const { points, alpha, index } = contactStrip(rings, 5, 0.5);
    expect(points.length).toBe((4 + 4) * CONTACT_STEPS.length);
    expect(index.length).toBe(2 * 4 * (CONTACT_STEPS.length - 1) * 2 * 3);
    // The first band sits on the walls at full strength; the last 5 m out, clear.
    expect(alpha[0]).toBe(0.5);
    expect(Math.min(...alpha)).toBe(0);
    const out = points.filter((_, i) => alpha[i] === 0);
    // Outside the street walls 5 m out, and inside the courtyard 5 m in from its walls (mitred corners).
    expect(out.some(([x, z]) => Math.abs(x + 5) < 1e-6 && Math.abs(z + 5) < 1e-6)).toBe(true);
    for (const p of out.slice(0, 4)) expect(outsideBy(p, square)).toBeGreaterThan(4.9);
    for (const p of out.slice(4)) expect(Math.abs(p[0] - 10)).toBeLessThan(5.01);
    // It falls off softly: half-way out it is well under half as dark as at the wall.
    const mid = CONTACT_STEPS.find(([t]) => t >= 0.35)!;
    expect(mid[1]).toBeLessThan(0.5);
  });
});
