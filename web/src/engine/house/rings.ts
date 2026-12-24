/** Moving a house's outline in and out, edge by edge (docs/BUILDING.md "How it is built"). Numbers only. */
import type { HousePoint } from '../../lib/house-spec';

/** The ring with every edge moved into the house by its own distance: where the moved lines meet. */
export function insetRing(ring: HousePoint[], by: number[]): HousePoint[] {
  const n = ring.length;
  return ring.map((p, i) => {
    const h = (i + n - 1) % n, a = ring[h]!, b = ring[(i + 1) % n]!, d0 = by[h]!, d1 = by[i]!;
    const l0 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l1 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const u0: HousePoint = [(p[0] - a[0]) / l0, (p[1] - a[1]) / l0], u1: HousePoint = [(b[0] - p[0]) / l1, (b[1] - p[1]) / l1];
    // The inside is on the left of every edge.
    const n0: HousePoint = [-u0[1], u0[0]], n1: HousePoint = [-u1[1], u1[0]], turn = u0[0] * u1[1] - u0[1] * u1[0];
    if (Math.abs(turn) < 0.02) { const d = (d0 + d1) / 2; return [p[0] + n0[0] * d, p[1] + n0[1] * d]; }
    // p + n0 d0 + u0 s lies on the second line too: (n0 d0 + u0 s) . n1 = d1
    const s = (d1 - d0 * (n0[0] * n1[0] + n0[1] * n1[1])) / (u0[0] * n1[0] + u0[1] * n1[1]);
    return [p[0] + n0[0] * d0 + u0[0] * s, p[1] + n0[1] * d0 + u0[1] * s];
  });
}
