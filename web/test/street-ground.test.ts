/** The ground along the walls of the home's own building (docs/STREET.md "The ground"). */
import { describe, expect, it } from 'vitest';
import { buildGround, streetWay, wallFoot } from '../src/engine/street/ground';
import { StreetLight } from '../src/engine/street/light';
import { groundNet } from '../src/lib/street-ground';
import { KERB_M } from '../src/lib/street-sizes';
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

describe('the height walking goes by', () => {
  it.each(['high', 'low'] as const)('is the ground as it is drawn, at the walls and away from them (%s)', (quality) => {
    const building = buildGround(spec, new StreetLight(quality), quality);
    let step = building.next();
    while (!step.done) step = building.next();
    const g = (step.value.group.getObjectByName('street-ground') as import('three').Mesh).geometry, p = g.getAttribute('position'), level = g.getAttribute('level'), index = g.index!, net = groundNet(spec, quality);
    let worst = 0, looked = 0;
    for (let t = 0; t < index.count; t += 3) {
      const v = [0, 1, 2].map((k) => index.getX(t + k));
      // A place inside the triangle, off its middle, within 30 m.
      const at = (get: (i: number) => number) => 0.5 * get(v[0]!) + 0.3 * get(v[1]!) + 0.2 * get(v[2]!);
      const e = at((i) => p.getX(i)), n = -at((i) => p.getZ(i));
      if (Math.abs(e) > 30 || Math.abs(n) > 30) continue;
      looked++;
      worst = Math.max(worst, Math.abs(at((i) => p.getY(i) - level.getX(i) * KERB_M) - net.height(e, n)));
    }
    expect(looked).toBeGreaterThan(200);
    expect(worst).toBeLessThan(0.001);
    step.value.dispose();
  });
});

/** The same home on a hill: 1 m up for every 10 m north and every 20 m east. */
const hill = Array.from({ length: 81 * 81 }, (_, i) => 500 + (i % 81) * 5 + Math.floor(i / 81) * 10);
const sloping = (houses: object) => readStreet({ v: 1, ground: [{ x: -40, y: -40, cell: 1, cols: 81, rows: 81, cm: hill }], ...houses }).spec;
const box = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

describe('under what is set back in the wall', () => {
  const s = sloping({ home: { outline: box(-10, -5, 10, 5), top: 12 } }), y = (e: number, n: number) => groundAt(s.ground, e, n);

  it('the ground inside the building is the line of the wall before it, not the hill under the house', () => {
    const foot = wallFoot(s);
    // A garage 1.5 m deep in the south wall: as high at its leaf as just outside.
    for (const e of [-6, -2, 0, 3, 6]) expect(foot.height(e, -3.5)).toBeCloseTo(foot.height(e, -5.2), 3);
    expect(Math.abs(foot.height(0, -3.5) - y(0, -3.5))).toBeGreaterThan(0.1);
    // Out on the street it is the hill again.
    expect(foot.height(0, -9)).toBeCloseTo(y(0, -9), 6);
  });

  it('takes no line from a wall between two parts of your own building', () => {
    const two = sloping({ home: { outline: box(-10, -5, 0, 5), top: 12, yard: [{ outline: box(0, -5, 10, 5), top: 12 }] } }), foot = wallFoot(two);
    // In a garage in the south wall next to where the two meet: the south wall's line, not the one that would run up the party wall.
    for (const e of [-0.2, 0.2]) expect(foot.height(e, -3.5)).toBeCloseTo(y(e, -5.6), 1);
  });

  it('nor from a wall against the house next door', () => {
    const next = sloping({ home: { outline: box(-10, -5, 10, 5), top: 12 }, houses: [{ outline: box(10, -5, 18, 5), eaves: 9 }] });
    expect(next.houses).toHaveLength(1);
    expect(wallFoot(next).height(9.8, -3.5)).toBeCloseTo(y(9.8, -5.6), 1);
  });

  it.each(['high', 'low'] as const)('there is ground, with no hole in it (%s)', (quality) => {
    const building = buildGround(s, new StreetLight(quality), quality);
    let step = building.next();
    while (!step.done) step = building.next();
    const g = (step.value.group.getObjectByName('street-ground') as import('three').Mesh).geometry, p = g.getAttribute('position'), index = g.index!;
    const covered = (e: number, n: number) => {
      for (let t = 0; t < index.count; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => { const i = index.getX(t + k); return [p.getX(i), -p.getZ(i)] as const; });
        const side = (u: readonly [number, number], v: readonly [number, number]) => (v[0] - u[0]) * (n - u[1]) - (v[1] - u[1]) * (e - u[0]);
        const d = [side(a!, b!), side(b!, c!), side(c!, a!)];
        if (d.every((v) => v >= -1e-9) || d.every((v) => v <= 1e-9)) return true;
      }
      return false;
    };
    for (let e = -8; e <= 8; e += 0.7) for (const n of [-4.8, -4, -3.2, 3.2, 4.8]) expect(covered(e, n), `${e}, ${n}`).toBe(true);
    step.value.dispose();
  });
});

describe('which way the street at the home runs', () => {
  it('is that of its piece nearest the home, and east without one', () => {
    const s = readStreet({ v: 1, streets: [{ line: [[-40, -52], [40, 28]], width: 8, pavement: [3, 3], paving: 'asphalt' }] }).spec;
    expect(streetWay(s)[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(streetWay(s)[1]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(streetWay(readStreet({ v: 1 }).spec)).toEqual([1, 0]);
  });
});
