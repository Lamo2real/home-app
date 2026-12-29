/** The ground along the walls of the home's own building (docs/STREET.md "The ground"). */
import { describe, expect, it } from 'vitest';
import { wallFoot } from '../src/engine/street/ground';
import { groundAt, readStreet } from '../src/lib/street-spec';

/** A home of 20 x 10 m on ground that is all bumps. */
const cm = Array.from({ length: 81 * 81 }, (_, i) => (i * 7919) % 40);
const spec = readStreet({ v: 1, ground: [{ x: -40, y: -40, cell: 1, cols: 81, rows: 81, cm }], home: { outline: [[-10, -5], [10, -5], [10, 5], [-10, 5]], top: 12 } }).spec;
const raw = (e: number, n: number) => groundAt(spec.ground, e, n);
const roughness = (f: (x: number) => number) => { let sum = 0; for (let x = -7; x < 7; x += 0.5) sum += Math.abs(f(x + 0.5) - 2 * f(x) + f(x - 0.5)); return sum; };

describe('the ground at the home building', () => {
  const foot = wallFoot(spec);

  it('runs as a calm line along a wall, the same just inside it', () => {
    expect(roughness((x) => foot.height(x, -5))).toBeLessThan(roughness((x) => raw(x, -5)) / 4);
    for (const x of [-6, 0, 6]) expect(foot.height(x, -4.7)).toBeCloseTo(foot.height(x, -5.3), 6);
  });

  it('is the ground’s own again three metres out', () => {
    for (const x of [-6, 0, 6]) expect(foot.height(x, -8.5)).toBe(raw(x, -8.5));
    expect(foot.distance(0, -8)).toBeCloseTo(3, 6);
  });

  it('leaves ground with no home alone', () => {
    const none = wallFoot(readStreet({ v: 1, ground: spec.ground }).spec);
    expect(none.height(1.3, 2.7)).toBe(raw(1.3, 2.7));
    expect(none.distance(1, 1)).toBe(Infinity);
  });
});
