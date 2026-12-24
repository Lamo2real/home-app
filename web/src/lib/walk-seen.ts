/**
 * What the walls hide while you walk (docs/WALK.md "Cheap"): furniture and lamps in rooms that cannot be seen from the
 * camera need not be drawn. Worked out on the plan, from above: every way from the camera to a thing must end at a wall
 * that goes up to the ceiling. Doors and windows let you see through, open or not. In doubt a thing is seen.
 */
import type { HomeLayout, Wall } from '../../../shared/contract';

type P = readonly [number, number];
export type Solid = { wall: number; a: P; b: P };
/** The camera this near a wall's middle may see past its end: nothing is hidden then, m. */
const NEAR = 0.35;

/** The parts of the walls you cannot see through. A wall lower than the highest does not count: you may see over it. */
export function solids(layout: HomeLayout, usual: number): Solid[] {
  const high = (w: Wall) => (w.height && w.height > 0 ? w.height : usual), top = Math.max(0, ...layout.walls.map(high)), out: Solid[] = [];
  layout.walls.forEach((w, wall) => {
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (!(len > 1e-3) || high(w) < top - 0.01) return;
    const at = (t: number): P => [w.a[0] + ((w.b[0] - w.a[0]) * t) / len, w.a[1] + ((w.b[1] - w.a[1]) * t) / len];
    let from = 0;
    for (const o of [...(w.openings ?? [])].sort((p, q) => p.at - p.width / 2 - (q.at - q.width / 2))) {
      const to = o.at - o.width / 2;
      if (to > from) out.push({ wall, a: at(from), b: at(Math.min(to, len)) });
      from = Math.max(from, o.at + o.width / 2);
    }
    if (from < len) out.push({ wall, a: at(from), b: at(len) });
  });
  return out;
}

/** How far along the way `d` from `c` the line a–b is met; Infinity when it is not. */
function meet(c: P, d: P, a: P, b: P): number {
  const ex = b[0] - a[0], ez = b[1] - a[1], det = d[0] * ez - d[1] * ex;
  if (Math.abs(det) < 1e-12) return Infinity;
  const x = a[0] - c[0], z = a[1] - c[1], t = (x * ez - z * ex) / det, s = (x * d[1] - z * d[0]) / det;
  return t > 0 && s >= 0 && s <= 1 ? t : Infinity;
}

/** Whether a thing can be hidden at all from here: not from inside a wall. */
export const clearOfWalls = (c: P, walls: readonly Solid[]): boolean => walls.every(({ a, b }) => {
  const x = b[0] - a[0], z = b[1] - a[1], t = Math.max(0, Math.min(1, ((c[0] - a[0]) * x + (c[1] - a[1]) * z) / (x * x + z * z)));
  return Math.hypot(a[0] + x * t - c[0], a[1] + z * t - c[1]) > NEAR;
});

/** Whether walls hide all of the box x0…x1, z0…z1 from `c`. */
export function hidden(c: P, walls: readonly Solid[], box: { x0: number; x1: number; z0: number; z1: number }): boolean {
  if (c[0] > box.x0 && c[0] < box.x1 && c[1] > box.z0 && c[1] < box.z1) return false;
  const corners: P[] = [[box.x0, box.z0], [box.x1, box.z0], [box.x1, box.z1], [box.x0, box.z1]];
  // Angles round the box's middle: it never spans half a turn from outside.
  const mid = Math.atan2((box.z0 + box.z1) / 2 - c[1], (box.x0 + box.x1) / 2 - c[0]);
  const round = (p: P) => { const a = Math.atan2(p[1] - c[1], p[0] - c[0]) - mid; return a - 2 * Math.PI * Math.round(a / (2 * Math.PI)); };
  const own = corners.map(round), lo = Math.min(...own), hi = Math.max(...own);
  // Between two neighbouring ends nothing changes: one way through the middle of each gap says it for all of it.
  const cuts = [...own];
  for (const { a, b } of walls) for (const p of [a, b]) { const r = round(p); if (r > lo && r < hi) cuts.push(r); }
  cuts.sort((p, q) => p - q);
  for (let i = 0; i + 1 < cuts.length; i++) {
    if (cuts[i + 1]! - cuts[i]! < 1e-7) continue;
    const a = mid + (cuts[i]! + cuts[i + 1]!) / 2, d: P = [Math.cos(a), Math.sin(a)];
    let near = Infinity, wall = Infinity;
    corners.forEach((p, k) => { near = Math.min(near, meet(c, d, p, corners[(k + 1) % 4]!)); });
    for (const w of walls) wall = Math.min(wall, meet(c, d, w.a, w.b));
    if (wall >= near) return false;
  }
  return true;
}
