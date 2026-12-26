/** Nothing of your own building shows inside your rooms (src/engine/house/clear-rooms.ts, docs/BUILDING.md "Out of the windows"). */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Building } from '../../shared/contract';
import { BuildingView } from '../src/engine/building';
import { buildHouse } from '../src/engine/house/build';
import { clearRooms } from '../src/engine/house/clear-rooms';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { moveBuilding } from '../src/lib/building';
import { insideBy } from '../src/lib/facade';
import { seatHouse } from '../src/lib/house-spec';
import { DEMO_BUILDING, DEMO_SITE, demoHomeLayout } from '../src/providers/demo';

type P2 = [number, number];
const HIGH = 2.5;
const layout = demoHomeLayout(), rooms = layout.rooms, shapes = rooms.map((r) => r.polygon as P2[]);
/** Where someone can stand in the home: what decides which walls can ever be seen from inside. */
const spots = shapes.flatMap((r) => {
  const out: P2[] = [], xs = r.map((p) => p[0]), zs = r.map((p) => p[1]);
  for (let x = Math.min(...xs) + 0.3; x < Math.max(...xs); x += 0.5) for (let z = Math.min(...zs) + 0.3; z < Math.max(...zs); z += 0.5) if (insideBy([x, z], r) > 0.25) out.push([x, z]);
  return out;
});

/** Square metres of the building's surface drawn inside the rooms, well clear of their walls, by mesh name. */
function inside(building: Building, walking: boolean): Record<string, number> {
  const v = new BuildingView(building, rooms, 1, layout.site!.northDeg, { house: DEMO_HOUSE, wall: HIGH });
  v.stays = true;
  v.lookOut = walking;
  v.setFade(0);
  // The planes of the house's walls, as its shader is told which of them you are behind.
  const seen = (v.house as unknown as { walls: [number, number, number][] }).walls.map(([nx, nz, c]) => spots.some(([x, z]) => nx * x + nz * z >= c));
  const found: Record<string, number> = {};
  v.root.updateMatrixWorld(true);
  v.root.traverseVisible((o) => {
    const m = o as THREE.Mesh<THREE.BufferGeometry>;
    if (!m.isMesh || /ground|shadow|glow|night|veil/.test(m.name)) return;
    const g = m.geometry, pos = g.getAttribute('position'), index = g.getIndex()!, mat = g.getAttribute('hsMat'), info = g.getAttribute('hsInfo');
    for (let i = 0; i < index.count; i += 3) {
      const k = [0, 1, 2].map((j) => index.getX(i + j)), first = k[0]!;
      // Looking out, the shader leaves out what is marked "before" the rooms and every wall you can only be behind.
      if (walking && ((mat && mat.getZ(first) & 2) || (info && info.getW(first) & 2) || (mat && mat.getW(first) && !seen[mat.getW(first) - 1]))) continue;
      const [a, b, c] = k.map((j) => {
        let y = pos.getY(j);
        // The home's front says how high from the top of your walls (front.ts); open, the floors below are pressed onto the floor.
        if (m.name === 'home-front' && y > 900) y = HIGH + y - 1000;
        const q = new THREE.Vector3(pos.getX(j), y, pos.getZ(j));
        if (!walking && m.name.startsWith('below')) q.y = Math.min(q.y, -0.015);
        return q.applyMatrix4(m.matrixWorld);
      }) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
      const n = Math.min(24, Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / 0.2)));
      let hit = 0, total = 0;
      for (let s = 0; s < n; s++) for (let t = 0; t < n - s; t++) {
        const u = (s + 1 / 3) / n, w = (t + 1 / 3) / n;
        const q = a.clone().multiplyScalar(1 - u - w).addScaledVector(b, u).addScaledVector(c, w);
        total++;
        if (q.y > 0.03 && q.y < HIGH - 0.03 && shapes.some((r) => insideBy([q.x, q.z], r) > 0.12)) hit++;
      }
      if (hit) found[m.name] = (found[m.name] ?? 0) + (area * hit) / total;
    }
  });
  v.dispose();
  return Object.fromEntries(Object.entries(found).filter(([, area]) => area > 0.01).map(([name, area]) => [name, +area.toFixed(2)]));
}

describe('a home saved a little out of its building', () => {
  // Metres the home stands off its own place inside the building (plan x, z): the building goes the other way.
  const out: P2[] = [[0, -0.6], [0, 0.35], [-1, 0], [-1.1, 1.1], [1.25, 1.25], [0, 2]];
  it.each([['upstairs', DEMO_BUILDING.floor], ['on the ground floor', 0]] as const)('%s: nothing of the building shows inside a room, from above or while walking', (_, floor) => {
    for (const [dx, dz] of out) {
      const building = moveBuilding({ ...DEMO_BUILDING, floor }, -dx, -dz);
      expect(inside(building, false), `from above, ${dx} ${dz}`).toEqual({});
      expect(inside(building, true), `walking, ${dx} ${dz}`).toEqual({});
    }
  }, 60_000);

  it('is left as built when it sits right in the building', () => {
    const place = seatHouse(DEMO_HOUSE, DEMO_BUILDING, DEMO_SITE.northDeg)!, house = buildHouse(DEMO_HOUSE, place);
    const now = () => Object.values(house.solid).map((s) => [s.index.length, s.pos.length, s.mat.filter((_, i) => i % 4 === 2).join('')]);
    const before = now();
    clearRooms(house, shapes, HIGH);
    expect(now()).toEqual(before);
  });
});
