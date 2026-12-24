/** The moulding where a ceiling meets a wall: `cornice` in engine/build.ts (docs/LIVE-SUN.md). */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { LayoutRoom, Wall } from '../../shared/contract';
import { buildCeiling } from '../src/engine/build';

const T = 0.12, corners: [number, number][] = [[0, 0], [4, 0], [4, 3], [0, 3]];
const room = { id: 'r', name: 'Room', archetype: 'living_room', polygon: corners } as unknown as LayoutRoom;
const walls = corners.map((a, i) => ({ id: `w${i}`, a, b: corners[(i + 1) % 4]!, height: 2.6, thickness: T, openings: [] })) as unknown as Wall[];
const cornice = (w: Wall[]) => buildCeiling([room], w).children.find((c) => c.name === 'cornice') as THREE.Mesh | undefined;

describe('the cornice', () => {
  it('runs round the inside of a room only, no lower than the beam that stays of an open wall, as one mesh', () => {
    const m = cornice(walls)!;
    const box = new THREE.Box3().setFromObject(m), inner = T / 2 - 1e-6;
    expect(box.min.x).toBeGreaterThanOrEqual(-inner); expect(box.max.x).toBeLessThanOrEqual(4 + inner);
    expect(box.min.z).toBeGreaterThanOrEqual(-inner); expect(box.max.z).toBeLessThanOrEqual(3 + inner);
    expect(box.max.y - box.min.y).toBeGreaterThan(0.05);
    expect(box.max.y - box.min.y).toBeLessThan(0.07);
  });
  it('is seen from inside the room: every triangle faces the way its light says', () => {
    const g = cornice(walls)!.geometry, p = g.getAttribute('position'), n = g.getAttribute('normal');
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], normal = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2); normal.fromBufferAttribute(n, i);
      expect(b.sub(a).cross(c.sub(a)).normalize().dot(normal)).toBeGreaterThan(0.99);
      expect(normal.y).toBeLessThanOrEqual(0);
    }
  });
  it('leaves a gap where an opening goes up to the ceiling, and is not there without walls', () => {
    const length = (m: THREE.Mesh) => m.geometry.getAttribute('position').count;
    const open = walls.map((w, i) => (i ? w : { ...w, openings: [{ id: 'o', kind: 'opening', at: 2, width: 1, head: 2.6, sill: 0 }] })) as unknown as Wall[];
    expect(length(cornice(open)!)).toBeGreaterThan(length(cornice(walls)!)); // that wall's run is two now
    expect(cornice([])).toBeUndefined();
  });
});
