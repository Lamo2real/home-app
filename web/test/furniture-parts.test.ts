/**
 * What you walk into and what the camera behind you keeps clear of is what you see (docs/WALK.md "Moving", "Seen from
 * behind"): every piece of furniture and every lamp as it is drawn (engine/build.ts), held against the boxes that
 * lib/catalog.ts `furnitureParts` and lib/third-person.ts `cameraWorld` say it has. A new drawing that stands out of
 * them fails here.
 */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Fixture, FixtureKind, Furniture, HomeLayout } from '../../shared/contract';
import { buildFixture, buildFurnitureItem } from '../src/engine/build';
import { FURNITURE_CATALOG, TOPS } from '../src/lib/catalog';
import { cameraWorld, type Block } from '../src/lib/third-person';
import { walkWorld, WALK } from '../src/lib/walk';

beforeAll(() => {
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

const home = (o: Partial<HomeLayout>): HomeLayout => ({ version: 1, name: 't', placeholder: false, rooms: [], walls: [], furniture: [], fixtures: [], ...o });

/** Every corner of what is drawn, in the home. Not the glows, which are light and no thing. */
function drawn(o: THREE.Object3D): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  o.updateMatrixWorld(true);
  o.traverse((m) => {
    if (!(m instanceof THREE.Mesh) || m.userData.decor) return;
    const at = m.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld));
  });
  return out;
}

/** How far outside a block a place is, m: over the plan, and up or down. 0: in it. */
function outside(b: Pick<Block, 'c' | 'hw' | 'hd' | 'cos' | 'sin'> & { y0?: number; y1?: number }, p: THREE.Vector3): number {
  const dx = p.x - b.c[0], dz = p.z - b.c[1];
  return Math.max(0, Math.abs(dx * b.cos - dz * b.sin) - b.hw, Math.abs(dx * b.sin + dz * b.cos) - b.hd, (b.y0 ?? -Infinity) - p.y, p.y - (b.y1 ?? Infinity));
}

const most = (l: number[]) => l.reduce((a, b) => Math.max(a, b), -Infinity);
const least = (l: number[]) => l.reduce((a, b) => Math.min(a, b), Infinity);

const pieces: Furniture[] = FURNITURE_CATALOG.flatMap((c) => [0.7, 1, 1.5].map((k, i): Furniture => ({
  id: `${c.kind} ×${k}`, kind: c.kind, roomId: 'a', position: [1.3, c.elevation ?? 0, -2.1], rotation: [0, 35, 200][i],
  size: [c.size[0] * k, c.size[1], c.size[2] * k],
})));

describe('furniture is in the way where it is drawn', () => {
  it.each(pieces.map((f) => [f.id, f] as const))('%s', (_, f) => {
    const seen = drawn(buildFurnitureItem(f)), camera = cameraWorld(home({ furniture: [f] })).solid, feet = walkWorld(home({ furniture: [f] })).boxes;
    // Nothing drawn stands out of what the camera knows.
    expect(most(seen.map((p) => least(camera.map((b) => outside(b, p)))))).toBeLessThan(0.045);
    // And it knows of nothing that is not there: something is drawn close to every side of each box.
    for (const b of camera) {
      const at = seen.filter((p) => outside(b, p) < 0.02).map((p) => [(p.x - b.c[0]) * b.cos - (p.z - b.c[1]) * b.sin, (p.x - b.c[0]) * b.sin + (p.z - b.c[1]) * b.cos, p.y] as const);
      for (const [k, to] of [[0, b.hw], [0, -b.hw], [1, b.hd], [1, -b.hd], [2, b.y0], [2, b.y1]] as const) {
        expect(least(at.map((p) => Math.abs(p[k] - to)))).toBeLessThan(0.13);
      }
    }
    // You walk into what stands on the floor, all of it.
    const low = f.kind === 'rug' || (f.position[1] ?? 0) > WALK.headroom ? [] : seen.filter((p) => p.y > WALK.stepOver);
    if (!low.length) expect(feet).toHaveLength(0);
    else expect(most(low.map((p) => least(feet.map((b) => outside(b, p)))))).toBeLessThan(0.045);
  });
});

describe('a table lamp stands on a top that is drawn there', () => {
  const flat = FURNITURE_CATALOG.filter((c) => TOPS.has(c.kind)).flatMap((c) => [[c.kind, c, 1], [c.kind, c, 1.3]] as const);
  it.each(flat)('%s at %s', (_, c, k) => {
    const f: Furniture = { id: 'f', kind: c.kind, roomId: 'a', position: [0, c.elevation ?? 0, 0], size: [c.size[0] * k, c.size[1] * k, c.size[2] * k] };
    const top = f.position[1] + f.size![1];
    // Where a lamp stands, nothing else is put: straight down on that spot is the top itself.
    for (const [x, z] of [[0, 0], [-0.3 * f.size![0], 0.2 * f.size![2]]] as const) {
      const o = buildFurnitureItem(f, { lamps: [[x, z]] });
      o.updateMatrixWorld(true);
      // A counter has a cupboard over it: the ray starts under that.
      const hit = new THREE.Raycaster(new THREE.Vector3(x, top + 0.3, z), new THREE.Vector3(0, -1, 0)).intersectObject(o, true).find((h) => !h.object.userData.decor);
      expect(hit?.point.y).toBeCloseTo(top, 2);
    }
  });
});

describe('a lamp is in the camera’s way where it is drawn', () => {
  const kinds: [FixtureKind, number][] = [['floor_lamp', 0], ['table_lamp', 0.5], ['pendant', 1.65], ['chandelier', 2], ['wall', 1.6]];
  it.each(kinds)('%s', (kind, y) => {
    for (const shade of [undefined, null] as const) {
      const f: Fixture = { id: 'f', kind, roomId: 'a', position: [2, y, 1], rotation: 40, ...(shade === null ? { shade } : {}) };
      const blocks = cameraWorld(home({ fixtures: [f] })).solid;
      const cord = kind === 'pendant' || kind === 'chandelier';
      const seen = drawn(buildFixture(f, false).group).filter((p) => {
        const thin = cord && Math.hypot(p.x - 2, p.z - 1) < 0.07 && p.y > y; // the cord up to the ceiling, and what holds it there
        const foot = kind === 'floor_lamp' && p.y < 0.03;
        return !thin && !foot;
      });
      expect(seen.length).toBeGreaterThan(20);
      expect(most(seen.map((p) => least(blocks.map((b) => outside(b, p)))))).toBeLessThan(0.055);
    }
  });
});
