/**
 * The few cars that are on their way (docs/STREET.md "Trees, cars and small things"). The street is a still picture:
 * like the people on its crossings, a car that drives is caught where it is. By night only these have their lights on.
 */
import type { P2, StreetCar, StreetSpec } from '../../lib/street-spec';
import { chance } from './solid';
import { hasKerb, toLine } from './maps';

const known = new WeakMap<StreetSpec, StreetCar[]>(), COLOURS = ['#e6e7e8', '#23364f', '#6e1f1c', '#8d9297', '#17191c', '#2f4a3d'] as const, KINDS = ['hatch', 'estate', 'suv', 'estate'] as const;
/** Metres of road between two of them, how far from the home they are looked for, and never more than so many. */
const EVERY = 52, REACH = 140, MOST = 10;

/** Cars in their lane, on the right, clear of crossings, corners, parked cars and everybody. The same ones every time. */
export function driving(spec: StreetSpec): StreetCar[] {
  const had = known.get(spec);
  if (had) return had;
  const out: StreetCar[] = [], far = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  spec.streets.forEach((s, si) => {
    const lane = Math.min(1.6, s.width / 2 - 3.1); // beside a parked car, with room between the mirrors
    if (!hasKerb(s) || lane < 0.75) return;
    const ends = s.line.slice(1).map((b, i) => far(s.line[i]!, b)), whole = ends.reduce((a, b) => a + b, 0);
    /** So many metres along the road: the place, and the way it runs there. */
    const along = (v: number): [P2, number, number] => { let i = 0; while (i < ends.length - 1 && v > ends[i]!) v -= ends[i++]!; const a = s.line[i]!, b = s.line[i + 1]!, l = ends[i] || 1, ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l; return [[a[0] + ux * v, a[1] + uy * v], ux, uy]; };
    for (let t = 8 + EVERY * chance(si, 71), k = 0; t < whole - 8; t += EVERY, k++) {
      // A little further along when the first place is taken.
      for (let q = 0; q < 8; q++) {
        const way = chance(si, k, 72) < 0.5 ? 1 : -1, v = t + q * 4, [m, ux, uy] = along(v), p: P2 = [m[0] + uy * way * lane, m[1] - ux * way * lane];
        if (v > whole - 8 || Math.hypot(p[0], p[1]) > REACH) continue;
        if (spec.crossings.some((c) => far(c.at, p) < 7.5) || spec.cars.some((c) => far(c.at, p) < 1.95) || spec.things.some((o) => far(o.at, p) < 3) || out.some((c) => far(c.at, p) < 24)) continue;
        if (spec.streets.some((o) => o !== s && toLine(o.line, p[0], p[1]).d < o.width / 2 + 5)) continue;
        out.push({ at: p, angle: (Math.atan2(ux * way, uy * way) * 180) / Math.PI, kind: 'hatch', color: COLOURS[0] });
        break;
      }
    }
  });
  // The nearest ones, in turn another kind and colour.
  const near = out.sort((a, b) => Math.hypot(...a.at) - Math.hypot(...b.at)).slice(0, MOST).map((c, i) => ({ ...c, kind: KINDS[i % KINDS.length]!, color: COLOURS[i % COLOURS.length]! }));
  known.set(spec, near);
  return near;
}

/** The light their lamps throw on the road before them, added to the street lamps' own (maps.ts `lampMap`). */
export function beams(cars: readonly StreetCar[], a: { x0: number; y0: number; cell: number; cells: number }, flat: Float32Array, free: (cell: number) => boolean): void {
  for (const c of cars) {
    const w = (c.angle * Math.PI) / 180, fx = Math.sin(w), fy = Math.cos(w), r = Math.ceil(19 / a.cell), ci = Math.round((c.at[0] - a.x0) / a.cell - 0.5), cj = Math.round((c.at[1] - a.y0) / a.cell - 0.5);
    for (let j = Math.max(1, cj - r); j <= Math.min(a.cells - 2, cj + r); j++) for (let i = Math.max(1, ci - r); i <= Math.min(a.cells - 2, ci + r); i++) {
      const e = a.x0 + (i + 0.5) * a.cell - c.at[0], n = a.y0 + (j + 0.5) * a.cell - c.at[1], on = e * fx + n * fy - 2.2, side = Math.abs(e * fy - n * fx), k = j * a.cells + i;
      if (on < 0 || on > 16 || !free(k)) continue;
      const wide = 1.1 + on * 0.17, soft = Math.exp(-(side * side) / (wide * wide)), along = Math.min(1, on / 2.2) * (1 - on / 16) ** 1.4;
      flat[k]! += 0.95 * soft * along;
    }
  }
}
