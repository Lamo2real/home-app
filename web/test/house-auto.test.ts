/**
 * The house made up from a map outline (engine/house/auto.ts, docs/BUILDING.md "Without a HouseSpec"): whatever
 * outline, floors and roof a map gives, what comes out is a house `cleanHouse` takes as a file of its own.
 */
import { describe, expect, it } from 'vitest';
import type { Building } from '../../shared/contract';
import { autoHouse } from '../src/engine/house/auto';
import { cleanHouse } from '../src/lib/house-spec';

type P = [number, number];

/** The same made-up numbers every run, 0 ≤ x < 1 (mulberry32). */
function numbers(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A made-up building: an oblong, an L, a many-sided outline or a block round a yard, turned and set down anywhere. */
function madeUp(seed: number): { building: Building; toward: P } {
  const next = numbers(seed), from = (lo: number, hi: number) => lo + next() * (hi - lo), whole = (lo: number, hi: number) => Math.floor(from(lo, hi + 1));
  // One plot in four is narrow, a window or two wide: there the least fits.
  const shape = whole(0, 3), w = next() < 0.25 ? from(1.5, 5) : from(3, shape === 3 ? 60 : 40), d = from(3, shape === 3 ? 60 : 30);
  let ring: P[] = [[0, 0], [w, 0], [w, d], [0, d]], holes: P[][] | undefined;
  if (shape === 1) ring = [[0, 0], [w, 0], [w, d], [w * from(0.2, 0.8), d], [w * 0.2, d + from(2, 15)], [0, d + from(2, 15)]];
  if (shape === 2) {
    const n = whole(3, 9), r = from(3, 20);
    ring = Array.from({ length: n }, (_, i): P => { const a = ((i + from(-0.3, 0.3)) / n) * Math.PI * 2, far = r * from(0.5, 1.3); return [Math.cos(a) * far, Math.sin(a) * far]; });
  }
  if (shape === 3 && w > 14 && d > 14) { const in_ = from(3, Math.min(w, d) / 2 - 2); holes = [[[in_, in_], [w - in_, in_], [w - in_, d - in_], [in_, d - in_]]]; }
  const turn = from(0, Math.PI * 2), at: P = [from(-50, 50), from(-50, 50)], look = from(0, Math.PI * 2);
  const set = (p: P): P => [at[0] + p[0] * Math.cos(turn) - p[1] * Math.sin(turn), at[1] + p[0] * Math.sin(turn) + p[1] * Math.cos(turn)];
  const levels = whole(1, next() < 0.1 ? 30 : 9);
  return {
    building: {
      footprint: ring.map(set), ...(holes ? { holes: holes.map((h) => h.map(set)) } : {}), levels, levelHeight: from(2.4, 4), floor: whole(0, levels - 1),
      roof: next() < 0.5 ? 'flat' : 'pitched', origin: [0, 0], ...(next() < 0.3 ? { osmId: 'way/1' } : {}),
    },
    toward: [Math.sin(look), Math.cos(look)],
  };
}

const refused = (building: Building, toward?: P) => cleanHouse(autoHouse(building, toward)).error;

describe('a made-up house (docs/BUILDING.md "Without a HouseSpec")', () => {
  it('is a house cleanHouse takes, for a thousand made-up outlines', { timeout: 60_000 }, () => {
    const wrong: string[] = [];
    for (let seed = 1; seed <= 1000; seed++) {
      const { building, toward } = madeUp(seed), error = refused(building, toward);
      if (error) wrong.push(`${seed}: ${error}`);
    }
    expect(wrong).toEqual([]);
  });

  it('is a house cleanHouse takes, for an oblong tower of up to 200 floors', () => {
    // A map may say up to 200 floors (CONTRACT v1.13); one list in a house takes no more than 60 balcony heights or 100 window rows.
    const wrong: string[] = [];
    for (const levels of [60, 61, 62, 63, 99, 100, 101, 102, 103, 150, 200]) for (const [w, d] of [[20, 12], [11, 11], [40, 15]] as const) {
      const building: Building = { footprint: [[0, 0], [w, 0], [w, d], [0, d]], levels, levelHeight: 3, floor: 1, roof: 'flat', origin: [0, 0] };
      const error = refused(building);
      if (error) wrong.push(`${levels} floors, ${w} x ${d}: ${error}`);
    }
    expect(wrong).toEqual([]);
  });

  it('keeps within the windows a house file may hold, for a tower of many floors and many walls', () => {
    const wrong: string[] = [];
    for (const levels of [80, 120, 200]) for (const walls of [20, 40, 90, 200]) {
      const r = Math.max(20, walls), footprint = Array.from({ length: walls }, (_, i): P => [Math.cos((i / walls) * Math.PI * 2) * r, Math.sin((i / walls) * Math.PI * 2) * r]);
      const spec = autoHouse({ footprint, levels, levelHeight: 3, floor: 1, roof: 'flat', origin: [0, 0] }), error = cleanHouse(spec).error;
      if (error) wrong.push(`${levels} floors, ${walls} walls: ${error}`);
      // What is left still looks lived in: at least half as many windows as fit, up every floor, and the front door.
      const grids = spec.bodies[0]!.fronts.flatMap((f) => f.windows ?? []);
      expect(grids.reduce((n, g) => n + g.x.length * g.z.length, 0), `${levels} floors, ${walls} walls`).toBeGreaterThan(1500);
      expect(new Set(grids.flatMap((g) => g.z)).size, `${levels} floors, ${walls} walls`).toBeGreaterThanOrEqual(levels);
      expect(grids.some((g) => g.window === 'door'), `${levels} floors, ${walls} walls`).toBe(true);
    }
    expect(wrong).toEqual([]);
  });

  it('spreads a huge round tower’s blank walls all round it, and leaves the narrow walls of an uneven one blank first', () => {
    const tower = (footprint: P[], levels: number) => {
      const body = autoHouse({ footprint, levels, levelHeight: 3, floor: 1, roof: 'flat', origin: [0, 0] }).bodies[0]!, o = body.outline;
      const long = o.map((p, i) => Math.hypot(o[(i + 1) % o.length]![0] - p[0], o[(i + 1) % o.length]![1] - p[1]));
      return { long, lit: body.fronts.map((f) => !!f.windows), door: body.fronts.map((f) => !!f.windows?.some((g) => g.window === 'door')) };
    };
    // Sides of 2π m, and of 6.5 m: there the centimetre the outline is rounded to puts some on each side of a half.
    for (const side of [2 * Math.PI, 6.5]) for (const levels of [80, 120, 200]) for (const walls of [20, 40, 90, 91, 200]) {
      const r = side / (2 * Math.sin(Math.PI / walls)), { lit } = tower(Array.from({ length: walls }, (_, i): P => [Math.cos((i / walls) * Math.PI * 2) * r, Math.sin((i / walls) * Math.PI * 2) * r]), levels);
      let run = 0, blind = 0;
      for (let i = 0; i < lit.length * 2; i++) { run = lit[i % lit.length] ? 0 : run + 1; blind = Math.max(blind, run); }
      // No side is blind: from one wall with windows to the next is at most twice as far as if they stood evenly.
      expect(blind, `${side} m, ${levels} floors, ${walls} walls`).toBeLessThan((2 * lit.length) / lit.filter(Boolean).length);
    }
    // Uneven walls: never a blank one clearly wider than one with windows (the door's wall keeps its own).
    for (let seed = 1; seed <= 100; seed++) {
      let s = seed;
      const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647, walls = 40 + Math.floor(rnd() * 60);
      const { long, lit, door } = tower(Array.from({ length: walls }, (_, i): P => { const a = ((i + 0.7 * rnd()) / walls) * Math.PI * 2; return [Math.cos(a) * walls * 1.2, Math.sin(a) * walls * 1.2]; }), 120);
      const widestBlank = Math.max(0, ...long.filter((_, i) => !lit[i])), narrowestLit = Math.min(...long.filter((_, i) => lit[i] && !door[i]));
      expect(widestBlank, `seed ${seed}`).toBeLessThan(narrowestLit + 0.6);
    }
  });

  it('keeps the balcony over the door inside a street wall of one or two windows', () => {
    // Narrow fronts of an old block of four floors and more, where a balcony 2.4 m wide does not always fit.
    const wrong: string[] = [];
    let balconies = 0;
    for (let w = 1.7; w <= 8; w += 0.1) for (let d = 9; d <= 30; d += 3) {
      const building: Building = { footprint: [[0, 0], [w, 0], [w, d], [0, d]], levels: 5, levelHeight: 3, floor: 1, roof: 'flat', origin: [0, 0] };
      const spec = autoHouse(building), error = cleanHouse(spec).error;
      if (error) wrong.push(`${w.toFixed(1)} x ${d}: ${error}`);
      balconies += spec.bodies[0]!.fronts.reduce((n, f) => n + (f.balconies?.length ?? 0), 0);
    }
    expect(wrong).toEqual([]);
    // The wider of these fronts still have theirs.
    expect(balconies).toBeGreaterThan(0);
  });
});

describe('a flat roof from the map', () => {
  it('has things standing on it, so it does not look like an open box', () => {
    const spec = autoHouse({ footprint: [[0, 0], [30, 0], [30, 14], [0, 14]], levels: 6, levelHeight: 3, floor: 2, roof: 'flat', origin: [0, 0], osmId: 'way/1' });
    expect(spec.bodies.some((b) => (b.things?.length ?? 0) > 0)).toBe(true);
  });
});
