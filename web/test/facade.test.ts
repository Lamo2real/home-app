/** lib/facade.ts: the building's outside as pure rules (docs/BUILDING.md "How it is drawn"). */
import { describe, expect, it } from 'vitest';
import type { P2 } from '../src/lib/building';
import {
  CELL, contactShadow, edgeNormal, facadeOf, facing, flightFloor, insideBy, LIT_MIN, LIT_SHARE, offsetRing, outsideBy, roofShade,
  shadeSize, signedArea2, valueNoise, windowLight, windowTable, windowTone, buildingSeed,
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
    for (let c = 0; c < f.columns; c++) expect(at(c, home)[0]).toBe(255);
    expect(at(0, 0)[3]).toBe(255);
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

  it('lays a soft contact shadow: darkest under the walls, gone at its reach', () => {
    const n = 64, box: [number, number, number, number] = [-10, -15, 30, 25];
    const a = contactShadow(square, [], box, n, 5, 0.5);
    const px = (x: number, z: number) => a[Math.floor(((z - box[1]) / 40) * n) * n + Math.floor(((x - box[0]) / 40) * n)]!;
    expect(px(10, 5)).toBe(Math.round(255 * 0.5));
    expect(px(21, 5)).toBeGreaterThan(px(23, 5));
    expect(px(23, 5)).toBeGreaterThan(0);
    expect(px(-9, -14)).toBe(0);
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
});
