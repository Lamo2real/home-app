/**
 * The height of the street's ground as it is drawn (docs/STREET.md "The ground"), shared by what draws it
 * (engine/street/ground.ts) and what walks on it (lib/street-walk.ts), so feet neither float nor sink. Pure, metres;
 * [east, north] of the home's pin.
 */
import { groundAt, ownHouses, type P2, type StreetSpec } from './street-spec';

/**
 * Along the walls of the home's own building the ground runs as one clean line, so a door, a gate or a wall stands on it
 * with no teeth and no dips: within `from` metres of a wall the height is that along the wall, read just outside it
 * every metre and smoothed; `to` metres out it is the ground's own again. Inside the building it stays that line: a
 * garage or a gate set back in its wall stands on the same ground as the pavement, not on the slope under the house.
 */
export const FOOT = { from: 0.6, to: 3, out: 0.6, every: 1, smooth: 2 } as const;
/** How deep behind the home building's walls the ground is still drawn, metres: under what is set back in them. */
export const RECESS = 2.5;
/** How fine the ground is cut near those walls, metres. */
const FOOT_CUT = { high: 0.625, low: 1.25 } as const;
/** The near ground: half how wide it is, how many cells its maps have, and how far apart its corners are, metres. */
export const FINE = { high: [190, 760, 2.5], low: [150, 400, 5] } as const;

const inside = (ring: readonly P2[], [x, y]: P2): boolean => ring.reduce((odd, a, i) => { const b = ring[(i + 1) % ring.length]!; return a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !odd : odd; }, false);

export function wallFoot(spec: StreetSpec): { distance: (e: number, n: number) => number; height: (e: number, n: number) => number } {
  const y = (e: number, n: number) => groundAt(spec.ground, e, n);
  const houses = ownHouses(spec);
  const within = (p: P2) => houses.some((h) => inside(h.rings[0]!, p) && !h.rings.slice(1).some((r) => inside(r, p)));
  const walls = houses.flatMap((h) => h.rings.flatMap((ring) => ring.flatMap((a, i) => {
    const b = ring[(i + 1) % ring.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.05) return [];
    const ux = (b[0] - a[0]) / l, un = (b[1] - a[1]) / l, side = within([(a[0] + b[0]) / 2 - un * 0.05, (a[1] + b[1]) / 2 + ux * 0.05]) ? -1 : 1;
    const count = Math.max(1, Math.ceil(l / FOOT.every)), step = l / count, out = (t: number): P2 => [a[0] + ux * t - un * side * FOOT.out, a[1] + un * t + ux * side * FOOT.out];
    // Only where the street or a yard lies before it: a wall between two parts of your own building, or against the house next door, has no line of its own, or the ground at a door next to it would follow the slope under the house.
    const runs: [number, number][] = [];
    for (let k = 0; k < count; k++) {
      const before = out((k + 0.5) * step);
      if (within(before) || spec.houses.some((o) => inside(o.outline, before))) continue;
      const last = runs.at(-1);
      if (last && last[1] === k) last[1] = k + 1; else runs.push([k, k + 1]);
    }
    return runs.map(([from, end]) => {
      const read = Array.from({ length: end - from + 1 }, (_, k) => y(...out((from + k) * step)));
      // As many to one side as to the other, so a slope stays the slope it is up to the wall's ends.
      const heights = read.map((_, k) => { const w = Math.min(FOOT.smooth, k, read.length - 1 - k); let sum = 0; for (let j = k - w; j <= k + w; j++) sum += read[j]!; return sum / (2 * w + 1); });
      return { a: [a[0] + ux * from * step, a[1] + un * from * step] as P2, ux, un, l: (end - from) * step, heights };
    });
  })));
  const nearest = (e: number, n: number) => {
    let d = Infinity, wall = -1, along = 0;
    walls.forEach((w, i) => {
      const t = Math.max(0, Math.min(w.l, (e - w.a[0]) * w.ux + (n - w.a[1]) * w.un)), far = Math.hypot(e - w.a[0] - w.ux * t, n - w.a[1] - w.un * t);
      if (far < d) { d = far; wall = i; along = t / w.l; }
    });
    return { d, wall, along };
  };
  return {
    distance: (e, n) => nearest(e, n).d,
    height(e, n) {
      const { d, wall, along } = nearest(e, n), own = y(e, n);
      // Far enough inside nothing of it is drawn, and the question is not asked.
      const indoors = d < FOOT.to * 2 && within([e, n]);
      if (wall < 0 || (d >= FOOT.to && !indoors)) return own;
      const h = walls[wall]!.heights, at = along * (h.length - 1), k = Math.min(h.length - 2, Math.floor(at)), line = h[k]! + (h[k + 1]! - h[k]!) * (at - k);
      const t = Math.max(0, Math.min(1, (d - FOOT.from) / (FOOT.to - FOOT.from)));
      return indoors ? line : line + (own - line) * t * t * (3 - 2 * t);
    },
  };
}

/**
 * The near ground's net: squares of the coarse net, and near the home building's walls each cut finer and following
 * `wallFoot`. `high` is a corner of the fine net, `cut(i, j)` whether a coarse square is cut, `height` any place as the
 * flat triangles drawn there have it.
 */
export function groundNet(spec: StreetSpec, quality: keyof typeof FINE) {
  const [half, , grid] = FINE[quality], foot = wallFoot(spec), n = Math.round((half * 2) / grid);
  const cut = Math.max(1, Math.ceil(grid / FOOT_CUT[quality])), step = grid / cut, known = new Map<number, boolean>(), corners = new Map<number, number>();
  const isCut = (i: number, j: number): boolean => {
    const k = j * n + i;
    let v = known.get(k);
    if (v === undefined) known.set(k, (v = foot.distance(-half + (i + 0.5) * grid, -half + (j + 0.5) * grid) < FOOT.to + grid * 0.75));
    return v;
  };
  const whole = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && !isCut(i, j);
  /** The height at a corner of the fine net. On a side shared with a cell that is not cut it lies on that cell's straight side, or a slit would show. */
  const corner = (I: number, J: number): number => {
    const e = -half + I * step, o = -half + J * step, ri = I % cut, rj = J % cut, i = Math.floor(I / cut), j = Math.floor(J / cut);
    if (ri && !rj && (whole(i, j) || whole(i, j - 1))) { const a = foot.height(e - ri * step, o), b = foot.height(e - ri * step + grid, o); return a + ((b - a) * ri) / cut; }
    if (rj && !ri && (whole(i, j) || whole(i - 1, j))) { const a = foot.height(e, o - rj * step), b = foot.height(e, o - rj * step + grid); return a + ((b - a) * rj) / cut; }
    return foot.height(e, o);
  };
  const high = (I: number, J: number): number => {
    const k = J * (n * cut + 1) + I;
    let v = corners.get(k);
    if (v === undefined) corners.set(k, (v = corner(I, J)));
    return v;
  };
  const height = (e: number, o: number): number => {
    const i = Math.floor((e + half) / grid), j = Math.floor((o + half) / grid);
    if (i < 0 || j < 0 || i >= n || j >= n) return groundAt(spec.ground, e, o);
    const wide = isCut(i, j) ? 1 : cut, size = wide * step, I = Math.floor((e + half) / size) * wide, J = Math.floor((o + half) / size) * wide;
    const u = (e + half) / size - I / wide, v = (o + half) / size - J / wide, a = high(I, J), c = high(I + wide, J + wide);
    // The two triangles of a square meet along its diagonal from (0, 0) to (1, 1).
    if (u >= v) { const b = high(I + wide, J); return a + (b - a) * u + (c - b) * v; }
    const f = high(I, J + wide);
    return a + (c - f) * u + (f - a) * v;
  };
  return { foot, half, n, grid, cut, step, isCut, high, height };
}
