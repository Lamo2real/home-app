/** lib/facade.ts: the building's outside as pure rules (docs/BUILDING.md "How it is drawn"). */
import { describe, expect, it } from 'vitest';
import type { P2 } from '../src/lib/building';
import {
  CELL, CONTACT_STEPS, contactStrip, edgeNormal, facadeOf, homeColumns, SHADOW_SUN, sunShadowOffset, facing, flightFloor, insideBy, LIT_MIN, LIT_SHARE, offsetRing, outsideBy, roofShade,
  footprintMask, shadeSize, signedArea2, valueNoise, windowLight, windowTable, windowTone, buildingSeed,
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

  it('lights about a third of the windows at night, each at 40..100 %, the same every night', () => {
    const seed = buildingSeed(square);
    let lit = 0, n = 0;
    for (let c = 0; c < 400; c++) for (let floor = 0; floor < 20; floor++) {
      const v = windowLight(c, floor, seed);
      n++;
      if (v > 0) { lit++; expect(v).toBeGreaterThanOrEqual(LIT_MIN); expect(v).toBeLessThanOrEqual(1); }
      expect(windowLight(c, floor, seed)).toBe(v);
      const t = windowTone(c, floor, seed);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThan(1);
    }
    expect(lit / n).toBeGreaterThan(LIT_SHARE - 0.03);
    expect(lit / n).toBeLessThan(LIT_SHARE + 0.03);
    // Another building lights other windows.
    const other = buildingSeed([[1, 0], [20, 0], [20, 10], [0, 10]]);
    let same = 0;
    for (let c = 0; c < 200; c++) if ((windowLight(c, 3, seed) > 0) === (windowLight(c, 3, other) > 0)) same++;
    expect(same).toBeLessThan(180);
  });

  it('the table: a shop window on the ground floor, the door in the entrance bay, blank walls, the home floor always lit', () => {
    const f = facadeOf([[0, 0], [21, 0], [21, 1], [0, 1]]);
    const levels = 4, home = 2;
    const t = windowTable(f, levels, 7, home);
    expect(t.length).toBe(f.columns * levels * 4);
    const at = (c: number, floor: number) => Array.from(t.subarray((floor * f.columns + c) * 4, (floor * f.columns + c) * 4 + 4));
    expect(at(f.entrance!.column, 0)[2]).toBe(CELL.entrance);
    expect(at(f.entrance!.column, 1)[2]).toBe(CELL.window);
    const window = f.edges.find((e) => e.bays && e !== f.edges[f.entrance!.edge])!;
    expect(at(window.u0, 0)[2]).toBe(CELL.shop);
    const blank = f.edges.find((e) => !e.bays)!;
    for (let floor = 0; floor < levels; floor++) expect(at(blank.u0, floor)[2]).toBe(CELL.blank);
    for (let c = 0; c < f.columns; c++) { expect(at(c, home)[0]).toBe(255); expect(at(c, home)[3]).toBe(255); }
    expect(at(0, 0)[3]).toBe(0);
  });

  it('only the bays at the home (and one bay round it) are the home\'s: accent and always lit; the neighbours vary', () => {
    // A 60 m long building; the home is 9 m of it at the west end, along the south wall.
    const f = facadeOf([[0, 0], [60, 0], [60, 12], [0, 12]]);
    const mine = homeColumns(f, [[[0.3, 0.3], [9, 0.3], [9, 6], [0.3, 6]]]);
    expect(mine.size).toBeGreaterThan(2);
    expect(mine.size).toBeLessThan(12);
    const t = windowTable(f, 5, 11, 2, mine);
    const at = (c: number, floor: number) => Array.from(t.subarray((floor * f.columns + c) * 4, (floor * f.columns + c) * 4 + 4));
    let lit = 0, others = 0;
    for (let c = 0; c < f.columns; c++) {
      if (mine.has(c)) { expect(at(c, 2)[0]).toBe(255); expect(at(c, 2)[3]).toBe(255); continue; }
      others++;
      expect(at(c, 2)[3]).toBe(0);
      if (at(c, 2)[0]! > 0) lit++;
    }
    // The rest of the home's floor is lit like any other floor: about 30 %, not a lit stripe round the building.
    expect(lit / others).toBeLessThan(0.6);
    // The bays the home is at are on its own walls: the south wall's west end and the west wall's south end.
    for (const c of mine) {
      const e = f.edges.find((e) => c >= e.u0 && c < e.u0 + e.bays)!;
      const i = c - e.u0;
      const p = [e.a[0] + (e.b[0] - e.a[0]) * ((i + 0.5) / e.bays), e.a[1] + (e.b[1] - e.a[1]) * ((i + 0.5) / e.bays)];
      expect(p[0]).toBeLessThan(14);
      expect(p[1]).toBeLessThan(11);
    }
    expect(homeColumns(f, []).size).toBe(0);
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

  it('casts the sun\'s shadow to the north, as the photo\'s own shadows fall at midday', () => {
    // North up the plan (-z): the shadow of a 10 m wall falls 10 / tan 50° toward -z.
    const [x, z] = sunShadowOffset(10, 0);
    expect(x).toBeCloseTo(0);
    expect(z).toBeCloseTo(-10 / Math.tan((SHADOW_SUN.elevation * Math.PI) / 180));
    // North turned 90° clockwise: plan up is west, so the shadow (north) runs toward +x.
    const [x2, z2] = sunShadowOffset(10, 90);
    expect(x2).toBeCloseTo(8.39, 1);
    expect(z2).toBeCloseTo(0);
  });

  it('shades the flat roof darker along the parapet, never darker than 0.55, and 1 off the roof', () => {
    const n = 80, box: [number, number, number, number] = [-5, -10, 25, 20];
    const s = roofShade(square, [], box, n, 3);
    const px = (x: number, z: number) => s[Math.floor(((z - box[1]) / 30) * n) * n + Math.floor(((x - box[0]) / 30) * n)]!;
    expect(px(10, 0.15)).toBeLessThan(px(10, 5) - 0.2);
    expect(Math.min(...s)).toBeGreaterThan(0.55);
    expect(px(-4, -9)).toBe(1);
    expect(valueNoise(1.5, 2.5, 3)).toBe(valueNoise(1.5, 2.5, 3));
    expect(shadeSize(4)).toBe(256);
    expect(shadeSize(500)).toBeLessThan(100);
  });

  it('marks where the building stands (out of its courtyards), to cut the home\'s glow to its walls', () => {
    const outline: P2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const court: P2[] = [[4, 4], [6, 4], [6, 6], [4, 6]];
    const m = footprintMask(outline, [court], [-5, -5, 15, 15], 20);
    const at = (x: number, z: number) => m[Math.floor(z + 5) * 20 + Math.floor(x + 5)];
    expect(at(1, 1)).toBe(255);
    expect(at(5, 5)).toBe(0);
    expect(at(-3, 2)).toBe(0);
    expect(at(12, 12)).toBe(0);
  });
});
