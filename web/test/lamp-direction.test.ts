import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Fixture, FixtureKind, HomeLayout, Wall } from '../../shared/contract';
import {
  aimVector, buildFixture, chandelierArmEnds, chandelierRadius, directionOf, facingOf, fixtureShapeKey, sourceOffset,
} from '../src/engine/build';
import { LayoutView } from '../src/engine/layout-view';
import { lampKind } from '../src/lib/catalog';
import { addFixture, changeFixtureKind, roomAt, validate, wallMount } from '../src/lib/layout-edit';
import { along, chandelierReach, facing, fixtureBounds } from '../src/ui/plan/lamps';

/*
 * The Plan and the 3D view must agree on which way `rotation` points (docs/LIGHT-TYPES.md): a
 * strip or a track rail runs `along` it, a wall light faces and a spot or a track's heads aim
 * `facing` it. These tests run the Plan's helpers into the engine's.
 */

beforeAll(() => {
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

const close = (a: readonly number[], b: readonly number[], digits = 6) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));

const home = (walls: Wall[], fixtures: Fixture[] = []): HomeLayout => ({
  version: 1, name: 'T', placeholder: false,
  rooms: [{ id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }],
  walls, furniture: [], fixtures,
});

const lamp = (kind: FixtureKind, extra: Partial<Fixture> = {}): Fixture => ({
  id: 'x', kind, roomId: 'a', position: [2, lampKind(kind).height, 1.5], ...extra,
});

const horizontal = (v: readonly number[]) => {
  const len = Math.hypot(v[0]!, v[2]!);
  return [v[0]! / len, v[2]! / len];
};

describe('Plan and 3D agree on rotation', () => {
  const angles = [0, 30, 90, 135, 180, -45, -90, 270];

  it('the Plan `along` and `facing` are the engine `directionOf` and `facingOf`', () => {
    for (const a of angles) {
      close(along(a), directionOf(a));
      close(facing(a), facingOf(a));
    }
  });

  it('a spot and a track aim where the Plan draws their aim mark', () => {
    for (const a of angles) for (const tilt of [0, 30, 60]) {
      close(horizontal(aimVector(a, tilt)), facing(a));
      close(horizontal(sourceOffset(lamp('spot', { rotation: a, tilt }))), facing(a));
      close(horizontal(sourceOffset(lamp('track', { rotation: a, tilt }))), facing(a));
    }
  });

  it('a spot\'s real light points where the Plan aims it', () => {
    for (const a of [0, 90, -135]) {
      const v = buildFixture(lamp('spot', { rotation: a, tilt: 30 }), true);
      v.group.updateMatrixWorld(true);
      const spot = v.light as THREE.SpotLight;
      const from = spot.getWorldPosition(new THREE.Vector3());
      const to = spot.target.getWorldPosition(new THREE.Vector3());
      close(horizontal(to.sub(from).toArray()), facing(a));
    }
  });

  it('a track\'s heads aim across its rail, as the Plan draws them', () => {
    const v = buildFixture(lamp('track', { rotation: 30, tilt: 30, length: 2 }), true);
    v.group.updateMatrixWorld(true);
    const spot = v.light as THREE.SpotLight;
    const d = spot.target.getWorldPosition(new THREE.Vector3()).sub(spot.getWorldPosition(new THREE.Vector3()));
    close(horizontal(d.toArray()), facing(30));
    const rail = along(30);
    expect(Math.abs(horizontal(d.toArray())[0]! * rail[0] + horizontal(d.toArray())[1]! * rail[1])).toBeLessThan(1e-9);
  });

  const walls: [string, Wall, [number, number], [number, number]][] = [
    // wall, a click on one side, the way into the room from it
    ['along x, clicked below', { a: [0, 0], b: [4, 0] }, [2, 1], [0, 1]],
    ['across the room, clicked above', { a: [0, 1.5], b: [4, 1.5] }, [2, 0.5], [0, -1]],
    ['along z, clicked left', { a: [4, 0], b: [4, 3] }, [3, 1.5], [-1, 0]],
    ['diagonal', { a: [0, 0], b: [3, 3] }, [2, 1], [Math.SQRT1_2, -Math.SQRT1_2]],
  ];

  it.each(walls)('a wall light snapped to a wall (%s) faces into the room in 3D', (_, w, click, into) => {
    const m = wallMount(home([w]), click)!;
    close(facing(m.rotation), into, 3);
    const f = lamp('wall', { position: [m.at[0], 1.8, m.at[1]], rotation: m.rotation });
    // The light comes from out in the room, straight out from the wall.
    const off = sourceOffset(f);
    expect(off[0] * into[0] + off[2] * into[1]).toBeCloseTo(0.12, 3);
    expect(Math.abs(off[0] * into[1] - off[2] * into[0])).toBeLessThan(1e-3);
    // The whole model is on the room side of the wall face, and its wash lies flat on that face.
    const v = buildFixture(f, false);
    v.group.updateMatrixWorld(true);
    const pos = new THREE.Vector3();
    v.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.getWorldPosition(pos);
      expect((pos.x - m.at[0]) * into[0] + (pos.z - m.at[1]) * into[1]).toBeGreaterThan(-1e-6);
    });
    const wash = v.glows[0]!;
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(wash.getWorldQuaternion(new THREE.Quaternion()));
    close([normal.x, normal.y, normal.z], [into[0], 0, into[1]], 6);
    // The small floor pool lands in front of the wall, not along it.
    const pool = v.pool.getWorldPosition(new THREE.Vector3());
    expect((pool.x - m.at[0]) * into[0] + (pool.z - m.at[1]) * into[1]).toBeGreaterThan(0.3);
  });

  it('turning a lamp into a wall light in the Inspector puts it on the nearest wall face, facing the room', () => {
    let l = home([{ a: [0, 0], b: [4, 0], thickness: 0.12 }]);
    l = addFixture(l, 'pendant', [2, 0.8], { id: 'p' });
    l = changeFixtureKind(l, 'p', 'wall', wallMount);
    const f = l.fixtures[0]!;
    expect(f.kind).toBe('wall');
    close([f.position[0], f.position[2]], [2, 0.06]);
    expect(f.position[1]).toBe(lampKind('wall').height);
    close(horizontal(sourceOffset(f)), [0, 1]);
  });

  it('a tap just outside an outside wall\'s centre line still mounts the light on the room side', () => {
    const l = home([{ a: [0, 0], b: [4, 0], thickness: 0.2 }]);
    for (const y of [-0.01, 0.01, -0.09]) {
      const m = wallMount(l, [2, y])!;
      close(m.at, [2, 0.1]);
      close(facing(m.rotation), [0, 1], 3);
      expect(roomAt(l, m.at)?.id).toBe('a');
      const placed = addFixture(l, 'wall', m.at, { id: 'w', rotation: m.rotation });
      expect(validate(placed).filter((w) => w.ref.type === 'fixture')).toEqual([]);
    }
  });

  it('with no room on either side, the light goes on the face that was tapped', () => {
    const l = home([{ a: [0, 10], b: [4, 10], thickness: 0.2 }]);
    close(wallMount(l, [2, 9.99])!.at, [2, 9.9]);
    close(wallMount(l, [2, 10.01])!.at, [2, 10.1]);
  });
});

describe('Plan and 3D agree on size', () => {
  it('a chandelier\'s arms on the plan reach as far as in 3D', () => {
    for (const arms of [3, 6, 16]) {
      const f = lamp('chandelier', { arms, shade: null });
      expect(chandelierReach(f)).toBe(chandelierRadius(arms));
      const [x0, , x1] = fixtureBounds(f);
      expect((x1 - x0) / 2).toBeCloseTo(chandelierRadius(arms) + 0.02, 9);
      const [ex, ez] = chandelierArmEnds(arms)[0]!;
      expect(Math.hypot(ex, ez)).toBeCloseTo(chandelierRadius(arms), 9);
    }
  });
});

describe('pendants and chandeliers reach the real ceiling', () => {
  const top = (o: THREE.Object3D) => {
    o.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(o).max.y;
  };

  it('the cord and the canopy run up to the ceiling given', () => {
    for (const kind of ['pendant', 'chandelier'] as const) {
      for (const ceiling of [2.4, 2.7, 3.2]) {
        expect(top(buildFixture(lamp(kind), false, ceiling).group)).toBeCloseTo(ceiling, 6);
      }
      expect(top(buildFixture(lamp(kind, { shade: null }), false, 2.9).group)).toBeCloseTo(2.9, 6);
    }
  });

  it('the 3D view hangs them from the top of the walls, and rebuilds them when the walls change height', () => {
    const f = lamp('pendant');
    const v = new LayoutView(home([{ a: [0, 0], b: [4, 0], height: 2.7 }], [f]), 16);
    const first = v.fixtures.get(f.id)!;
    expect(top(first.group)).toBeCloseTo(2.7, 6);
    v.sync(home([{ a: [0, 0], b: [4, 0], height: 3 }], [f]));
    const second = v.fixtures.get(f.id)!;
    expect(second).not.toBe(first);
    expect(top(second.group)).toBeCloseTo(3, 6);
  });

  it('only the kinds that reach the ceiling are keyed on its height', () => {
    expect(fixtureShapeKey(lamp('pendant'), true, 2.5)).not.toBe(fixtureShapeKey(lamp('pendant'), true, 2.7));
    expect(fixtureShapeKey(lamp('floor_lamp'), true, 2.5)).toBe(fixtureShapeKey(lamp('floor_lamp'), true, 2.7));
  });
});
