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

/** All of the home's strips, one draw; null when every room has the same floor, and without a graphics card, where nothing is added. */
export function buildThresholds(rooms: readonly LayoutRoom[]): THREE.Object3D | null {
  const joints = floorJoints(rooms), k = new Kit(5), { wide, high, sunk } = STRIP;
  if (!joints.length || drawsPlain()) return null;
  for (const { a, b } of joints) {
    // Half its width on past each end, so two that meet at a corner close it.
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) + wide, w = wide / 2, h = high;
    // Its section: flat on top, falling away to both floors, so a foot (and the light) goes over it.
    const across: [number, number][] = [[-w, -sunk], [w, -sunk], [w, 0.002], [w - 0.012, h], [-w + 0.012, h], [-w, 0.002]];
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(across.map(([x, y]) => new THREE.Vector2(x, y))), { depth: len, bevelEnabled: false });
    g.translate(0, 0, -len / 2).rotateY(Math.atan2(b[0] - a[0], b[1] - a[1])).translate((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2);
    k.add(M.woodLight, g);
  }
  const o = k.noShadow(M.woodLight).build(new THREE.Group());
  o.name = 'thresholds';
  return dressing(o);
}
