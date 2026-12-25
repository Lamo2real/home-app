/** The moulding where a ceiling meets a wall: `cornice` in engine/build.ts (docs/LIVE-SUN.md). */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Fixture, LayoutRoom, Wall } from '../../shared/contract';
import { buildCeiling, trimOf } from '../src/engine/build';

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
  it('a grand room has a frame of plaster a step in from its walls and a rose round the lamp that hangs there; every face looks down', () => {
    const lamp = { id: 'l', kind: 'pendant', roomId: 'r', position: [2, 2.6, 1.5] } as unknown as Fixture;
    const work = (r: LayoutRoom, lamps: Fixture[] = []) => buildCeiling([r], walls, lamps).children.find((c) => c.name === 'plasterwork') as THREE.Mesh | undefined;
    const m = work(room, [lamp])!, box = new THREE.Box3().setFromObject(m), n = m.geometry.getAttribute('normal');
    expect(box.min.x).toBeGreaterThan(0.3); expect(box.max.x).toBeLessThan(3.7); expect(box.max.y - box.min.y).toBeLessThan(0.04);
    for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeLessThan(0.01);
    expect(work(room)!.geometry.getAttribute('position').count).toBeLessThan(n.count);
    expect(work({ ...room, archetype: 'bathroom' } as LayoutRoom, [lamp])).toBeUndefined();
  });
  it('behind an open wall only your own room has its mouldings; then every room again', () => {
    const next = { ...room, id: 'n', polygon: corners.map(([x, z]) => [x + 4, z]) } as unknown as LayoutRoom;
    const far = walls.map((w) => ({ ...w, a: [w.a[0] + 4, w.a[1]], b: [w.b[0] + 4, w.b[1]] })) as unknown as Wall[];
    const home = buildCeiling([room, next], [...walls, ...far]), m = home.children.find((c) => c.name === 'cornice') as THREE.Mesh, p = m.geometry.getAttribute('position');
    const xs = () => { const { start, count } = m.geometry.drawRange, out: number[] = []; for (let i = start; i < Math.min(p.count, start + count); i++) out.push(p.getX(i)); return out; };
    trimOf(home, 'r'); expect(xs().length).toBeGreaterThan(0); expect(Math.max(...xs())).toBeLessThanOrEqual(4);
    trimOf(home, 'n'); expect(Math.min(...xs())).toBeGreaterThanOrEqual(4);
    trimOf(home, null); expect(xs()).toHaveLength(p.count);
  });
});
