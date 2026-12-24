/**
 * Where one floor ends and another begins (docs/MATERIALS.md "Thresholds"): a flat oak strip over the joint, all along the
 * line two rooms share, so tiles never stop in a bare edge against parquet. In a doorway you step over it; under a wall that
 * opens for the camera (walk-open.ts) it goes on, and elsewhere the wall stands on it.
 */
import * as THREE from 'three';
import type { LayoutRoom } from '../../../shared/contract';
import { drawsPlain } from './light/no-card';
import { floorMaterial, M } from './materials/palette';
import { dressing, Kit } from './materials/shapes';

type P = readonly [number, number];
export type Joint = { a: P; b: P };

/** How wide the strip is, how far it stands up over the floor and how much of it is sunk in, m. */
const STRIP = { wide: 0.07, high: 0.009, sunk: 0.012 } as const;
/** Two rooms' sides this close are one line, m; a shorter stretch has no strip. */
const SAME = 0.03, LEAST = 0.05;

/** The stretches along which two rooms with different floors meet, each once. */
export function floorJoints(rooms: readonly Pick<LayoutRoom, 'polygon' | 'floor' | 'archetype'>[]): Joint[] {
  const out: Joint[] = [], sides = (r: Pick<LayoutRoom, 'polygon'>) => r.polygon.map((p, i): [P, P] => [p, r.polygon[(i + 1) % r.polygon.length]!]);
  for (const [i, r] of rooms.entries()) for (const q of rooms.slice(i + 1)) {
    if (floorMaterial(r) === floorMaterial(q)) continue;
    for (const [a, b] of sides(r)) {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      if (!(len > LEAST)) continue;
      for (const [c, d] of sides(q)) {
        const on = (p: P) => [(p[0] - a[0]) * ux + (p[1] - a[1]) * uz, (p[1] - a[1]) * ux - (p[0] - a[0]) * uz] as const, [s, off] = on(c), [t, away] = on(d);
        if (Math.abs(off) > SAME || Math.abs(away) > SAME) continue;
        const from = Math.max(0, Math.min(s, t)), to = Math.min(len, Math.max(s, t));
        if (to - from > LEAST) out.push({ a: [a[0] + ux * from, a[1] + uz * from], b: [a[0] + ux * to, a[1] + uz * to] });
      }
    }
  }
  return out;
}

/** How wide the slope down to the floor is, m. */
const EDGE = 0.012;

/**
 * How far past its end at `p` a strip goes, by how far to its right (looking out over that end) a spot of it is, m: two that meet at a corner
 * are cut slantwise, as a joiner does; one that runs into another's side stops at it; one that goes on in line ends right there.
 */
export function endOf(joints: readonly Joint[], me: Joint, p: P): (x: number) => number {
  const w = STRIP.wide / 2, far = p === me.a ? me.b : me.a, unit = (q: P): P => { const x = q[0] - p[0], z = q[1] - p[1], l = Math.hypot(x, z) || 1; return [x / l, z / l]; };
  const back = unit(far), out: P = [-back[0], -back[1]], ways: P[] = [];
  // Every way another strip leaves from here; one that only passes by leaves two ways.
  for (const o of joints) {
    if (o === me) continue;
    const l = Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]), u: P = [(o.b[0] - o.a[0]) / l, (o.b[1] - o.a[1]) / l], s = (p[0] - o.a[0]) * u[0] + (p[1] - o.a[1]) * u[1];
    if (Math.abs((p[1] - o.a[1]) * u[0] - (p[0] - o.a[0]) * u[1]) > SAME || s < -SAME || s > l + SAME) continue;
    if (s < l - SAME) ways.push(u);
    if (s > SAME) ways.push([-u[0], -u[1]]);
  }
  const along = (q: P) => q[0] * out[0] + q[1] * out[1];
  if (!ways.length) return () => w; // under a wall
  if (ways.some((q) => along(q) > 0.99)) return () => 0;
  const aside = ways.filter((q) => along(q) > -0.99);
  if (!aside.length) return () => 0;
  if (aside.length > 1) return () => EDGE - w;
  const m: P = [back[0] + aside[0]![0], back[1] + aside[0]![1]], right = -m[0] * out[1] + m[1] * out[0];
  return (x) => THREE.MathUtils.clamp((x * along(m)) / right, -3 * w, 3 * w);
}

/** All of the home's strips, one draw; null when every room has the same floor, and without a graphics card, where nothing is added. */
export function buildThresholds(rooms: readonly LayoutRoom[]): THREE.Object3D | null {
  const joints = floorJoints(rooms), k = new Kit(5), { wide, high, sunk } = STRIP;
  if (!joints.length || drawsPlain()) return null;
  for (const j of joints) {
    const { a, b } = j, len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len, w = wide / 2, h = high;
    // Its section: flat on top, falling away to both floors, so a foot (and the light) goes over it.
    const across: [number, number][] = [[-w, -sunk], [w, -sunk], [w, 0.002], [w - EDGE, h], [-w + EDGE, h], [-w, 0.002]];
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(across.map(([x, y]) => new THREE.Vector2(x, y))), { depth: len, bevelEnabled: false });
    const p = g.getAttribute('position') as THREE.BufferAttribute, from = endOf(joints, j, a), to = endOf(joints, j, b);
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) < len / 2 ? -from(p.getX(i)) : len + to(-p.getX(i)));
    g.rotateY(Math.atan2(ux, uz)).translate(a[0], 0, a[1]);
    k.add(M.woodLight, g);
  }
  const o = k.noShadow(M.woodLight).build(new THREE.Group());
  o.name = 'thresholds';
  return dressing(o);
}
