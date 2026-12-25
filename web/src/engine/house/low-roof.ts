/**
 * The open house's roof (docs/BUILDING.md "The fly-in"): the house's own one, let down onto the home's floor line. The same
 * slopes in the same sheet metal, the same top and the same chimneys, only lower, so what stands round the open home is the
 * house you flew in to and nothing hides the rooms. Numbers only.
 */
import * as THREE from 'three';
import type { HouseBody, HousePoint } from '../../lib/house-spec';
import { insideBy, outsideBy } from '../../lib/facade';
import { insetRing } from './rings';
import { cross, Solid, sub, type V3 } from './mesh';

/** How high it goes over the floor line at most, metres: low enough to see over into the rooms. */
export const LOW_RISE = 0.95;
/** How high a chimney or a box stands on it at most. */
const LOW_THING = 1;
/** The lift's house and the like stay away: pressed low they would only be crates. */
const WIDE_BOX = 1.5;
/** Nothing stands nearer to the home than this, metres. */
const CLEAR = 1.3;
/** How far the home's own walls reach past its rooms. */
const SKIN = 0.32;

/** Whether a body has a sloping roof that is taken off with the floors above the home; a flat one keeps the plain edge of section.ts. */
export const hasLowRoof = (b: HouseBody, zero: number): boolean => b.top - zero >= 0 && (b.roof.slopes ?? []).reduce((t, s) => t + Math.max(0, s.up), 0) > 0.3;

/** The body with its walls' top on the floor line (`zero`) and its roof pressed low; `free`: how far a point of the outlines' plane is from the home. */
export function lowBody(b: HouseBody, zero: number, free: (p: HousePoint) => number): HouseBody {
  const slopes = b.roof.slopes ?? [], rise = slopes.reduce((t, s) => t + Math.max(0, s.up), 0), k = Math.min(1, LOW_RISE / rise);
  const { dormers: _, parapet: _p, ...roof } = b.roof;
  return {
    ...b, top: zero, floors: [], fronts: [], trims: [], quoins: [], pipes: [],
    // A steep slope stays steep: it takes less room as it gets lower.
    roof: { ...roof, eaves: 0.1, slopes: slopes.map((s) => ({ ...s, in: s.up > s.in ? s.in * Math.sqrt(k) : s.in, up: s.up * k })) },
    things: (b.things ?? []).filter((t) => (t.kind !== 'box' || Math.max(t.size[0], t.size[1]) < WIDE_BOX) && free(t.at) > CLEAR + Math.max(t.size[0], t.size[1]) / 2).map((t) => ({ ...t, size: [t.size[0], t.size[1], Math.min(t.size[2], LOW_THING)] })),
  };
}

type Corner = { p: V3; uv: HousePoint };
const between = (a: Corner, b: Corner, t: number): Corner => ({
  p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t, a.p[2] + (b.p[2] - a.p[2]) * t], uv: [a.uv[0] + (b.uv[0] - a.uv[0]) * t, a.uv[1] + (b.uv[1] - a.uv[1]) * t],
});
/** A flat shape in two along the line a→b on the plan: what lies left of it and what lies right. */
function halves(shape: Corner[], a: HousePoint, b: HousePoint): [Corner[], Corner[]] {
  const side = (c: Corner) => (b[0] - a[0]) * (c.p[2] - a[1]) - (b[1] - a[1]) * (c.p[0] - a[0]), left: Corner[] = [], right: Corner[] = [];
  shape.forEach((c, i) => {
    const d = shape[(i + 1) % shape.length]!, s = side(c), t = side(d);
    if (s >= 0) left.push(c);
    if (s <= 0) right.push(c);
    if ((s > 0 && t < 0) || (s < 0 && t > 0)) { const m = between(c, d, s / (s - t)); left.push(m); right.push(m); }
  });
  return [left, right];
}

const area2 = (r: readonly HousePoint[]) => r.reduce((t, p, i) => { const q = r[(i + 1) % r.length]!; return t + p[0] * q[1] - q[0] * p[1]; }, 0);
/** The rooms, that much wider on every side. */
const wideRooms = (rooms: readonly HousePoint[][], by: number): HousePoint[][] => rooms.filter((r) => r.length > 2).map((r) => insetRing(r, r.map(() => (area2(r) > 0 ? -by : by))));
/**
 * Beside the home's wall the roof is a section, as in a model of a house: each layer ends a little before the one on it. From where to where
 * from the rooms' line it lies open, and how far under the roof's face, metres; `mark`: what it is of (house/material.ts).
 */
const LAYERS = [{ to: 0.68, in: 0.56, under: 0.035, mark: 12 }, { to: 0.56, in: 0.4, under: 0.075, mark: 16 }, { to: 0.4, in: 0.21, under: 0.29, mark: 20 }] as const;
const ENDS = LAYERS[0].to;
/** A room's wall is a front where the house ends this near behind it. */
const FRONT = 0.95;
/** Where a front runs right before the rooms, all from their walls out past it: no strip of the roof's edge stays on the home. */
function before(rooms: readonly HousePoint[][], inFrom: (p: HousePoint) => number): HousePoint[][] {
  const out: HousePoint[][] = [];
  for (const r of rooms) if (r.length > 2) r.forEach((a, i) => {
    const b = r[(i + 1) % r.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(l / 0.1);
    if (l < 1e-6) return;
    const u: HousePoint = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], k = area2(r) > 0 ? 1 : -1, w: HousePoint = [u[1] * k, -u[0] * k];
    const at = (x: number, y: number): HousePoint => [a[0] + u[0] * x + w[0] * y, a[1] + u[1] * x + w[1] * y];
    // Straight out of the room the house has ended by then.
    const front = (x: number) => inFrom(at(x, FRONT)) === 0 && inFrom(at(x, 0)) < FRONT;
    for (let from = -1, q = 0; q <= n; q++) {
      const is = q < n && front(((q + 0.5) * l) / n);
      if (is && from < 0) from = q;
      if (is || from < 0) continue;
      // At a corner of the house on round it; where the house goes on, only as far as the home's own wall.
      const x0 = (from * l) / n - (from ? 0 : inFrom(at(-0.5, 0)) ? SKIN : 0.7), x1 = (q * l) / n + (q < n ? 0 : inFrom(at(l + 0.5, 0)) ? SKIN : 0.7);
      out.push([at(x0, 0), at(x1, 0), at(x1, 1.4), at(x0, 1.4)]);
      from = -1;
    }
  });
  return out;
}
const size = (s: Corner[]) => Math.hypot(...s.slice(1, -1).reduce((t, c, i): V3 => { const n = cross(sub(c.p, s[0]!.p), sub(s[i + 2]!.p, s[0]!.p)); return [t[0] + n[0], t[1] + n[1], t[2] + n[2]]; }, [0, 0, 0] as V3));

/** `from` without what lies over the rooms, closed towards them with an upright side as high as the roof is there (`height`, engine y; null off the roof). */
export function cutRound(from: Solid, rooms: readonly HousePoint[][], inFrom: (p: HousePoint) => number, height: (p: HousePoint) => number | null, mat: number): Solid {
  const out = new Solid(), wide = wideRooms(rooms, ENDS), fronts = before(rooms, inFrom);
  // Every room in triangles that all go round the same way: a triangle is taken out of a shape side by side.
  const cutters = [...wide, ...fronts].flatMap((r) => THREE.ShapeUtils.triangulateShape(r.map(([x, z]) => new THREE.Vector2(x, z)), []).map((t) => {
    const [a, b, c] = t.map((i) => r[i!]!) as [HousePoint, HousePoint, HousePoint];
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0 ? [a, b, c] : [a, c, b];
  }));
  for (let t = 0; t < from.index.length; t += 3) {
    const is = [0, 1, 2].map((k) => from.index[t + k]!), i = is[0]!;
    let shapes: Corner[][] = [is.map((k) => ({ p: from.pos.slice(k * 3, k * 3 + 3) as V3, uv: from.uv.slice(k * 2, k * 2 + 2) as HousePoint }))];
    for (const cut of cutters) {
      const near = [0, 2].every((axis, j) => { const own = is.map((k) => from.pos[k * 3 + axis]!), its = cut.map((p) => p[j]!); return Math.max(...own) > Math.min(...its) && Math.min(...own) < Math.max(...its); });
      if (!near) continue;
      shapes = shapes.flatMap((shape) => {
        const rest: Corner[][] = [];
        let inside = shape;
        for (let k = 0; k < 3 && inside.length > 2; k++) { const [l, r] = halves(inside, cut[k]!, cut[(k + 1) % 3]!); if (r.length > 2) rest.push(r); inside = l; }
        return rest;
      });
    }
    const n = from.nor.slice(i * 3, i * 3 + 3) as V3;
    // A cut along a side leaves slivers without area.
    for (const s of shapes) if (size(s) > 1e-3) out.face(s.map((c) => c.p), s.map((c) => c.uv), from.mat[i * 4]!, from.mat[i * 4 + 1]! / 255, n);
  }
  // The side towards the rooms, a step at a time: it follows the roof's slopes. The tin ends first, then the boards under it, the wool between the rafters, the floor's concrete.
  const rings = [ENDS, ...LAYERS.map((l) => l.in)].map((by) => wideRooms(rooms, by));
  wide.forEach((r, which) => r.forEach((a, i) => {
    const j = (i + 1) % r.length, b = r[j]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(l / 0.2));
    if (l < 1e-6) return;
    const u: HousePoint = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    let away: HousePoint = [u[1], -u[0]];
    if (outsideBy([(a[0] + b[0]) / 2 + away[0] * 0.03, (a[1] + b[1]) / 2 + away[1] * 0.03], r) === 0) away = [-away[0], -away[1]];
    const top = (k: number): number | null => {
      const p: HousePoint = [a[0] + (u[0] * l * k) / n + away[0] * 0.02, a[1] + (u[1] * l * k) / n + away[1] * 0.02];
      return [...wide, ...fronts].some((q) => insideBy(p, q) > 0.01) ? null : height(p);
    };
    /** Along this side, `s` of its steps on, as far out as layer `q` ends. */
    const at = (q: number, s: number, y: number): V3 => { const c = rings[q]![which]!, p = c[i]!, e = c[j]!; return [p[0] + ((e[0] - p[0]) * s) / n, y, p[1] + ((e[1] - p[1]) * s) / n]; };
    const put = (p: V3[], nor: V3, mark: number, shade: number) => {
      const from = out.mat.length;
      out.face(p, p.map((c): HousePoint => [c[0] * u[0] + c[2] * u[1], nor[1] ? c[0] * away[0] + c[2] * away[1] : c[1]]), mat, shade, nor);
      for (let c = from + 2; c < out.mat.length; c += 4) out.mat[c] = mark;
    };
    const home: V3 = [-away[0], 0, -away[1]];
    const tops = Array.from({ length: n + 1 }, (_, k) => top(k));
    for (let k = 0, e = 1; k < n; k = e, e = k + 1) {
      const h0 = tops[k]!, h = tops[e]!;
      if (h0 === null || h === null) continue;
      // As far on as the roof goes in one straight line.
      while (e < n && tops[e + 1] !== null && Math.abs(tops[e + 1]! - h0 - (h - h0) * (e + 1 - k)) < 0.004) e++;
      const h1 = tops[e]!;
      const deep = (h: number, under: number) => Math.max(h - under, -0.015 - under * 0.02);
      put([at(0, k, deep(h0, LAYERS[0].under)), at(0, e, deep(h1, LAYERS[0].under)), at(0, e, h1 + 0.03), at(0, k, h0 + 0.03)], home, 0, 0.85);
      LAYERS.forEach((q, i) => {
        const y0 = deep(h0, q.under), y1 = deep(h1, q.under), next = LAYERS[i + 1];
        put([at(i, k, y0), at(i, e, y1), at(i + 1, e, y1), at(i + 1, k, y0)], [0, 1, 0], q.mark, 0.9);
        put([at(i + 1, k, next ? deep(h0, next.under) : -0.1), at(i + 1, e, next ? deep(h1, next.under) : -0.1), at(i + 1, e, y1), at(i + 1, k, y0)], home, q.mark, 0.8);
      });
    }
  }));
  return out;
}
