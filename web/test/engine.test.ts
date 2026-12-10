import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Fixture } from '../../shared/contract';
import { buildFixture } from '../src/engine/build';
import { pixelRatioFor } from '../src/engine';
import { hueNotLinked } from '../src/ui/Stage';

describe('engine: picking', () => {
  beforeAll(() => {
    // jsdom has no 2D canvas; the light-pool texture only needs a gradient to paint with.
    const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
    HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  });

  const lamp: Fixture = { id: 'f1', kind: 'ceiling', position: [0, 2.45, 0], roomId: 'living', hueLightId: 'l1' } as Fixture;

  it('a floor tap near a lamp does not hit its light pool', () => {
    const v = buildFixture(lamp, false);
    v.group.updateMatrixWorld(true);
    // Straight down onto the floor 1 m from the lamp: inside the 3.2 m pool, far from the lamp body.
    const ray = new THREE.Raycaster(new THREE.Vector3(1, 5, 0), new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObject(v.group, true);
    expect(hits.some((h) => h.object === v.pool)).toBe(false);
    expect(hits).toEqual([]);
  });

  it('the lamp itself is still pickable', () => {
    const v = buildFixture(lamp, false);
    v.group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(v.group, true).length).toBeGreaterThan(0);
  });
});

describe('engine: pixel ratio', () => {
  it('follows the screen, capped by quality', () => {
    expect(pixelRatioFor(1, 'high')).toBe(1);
    expect(pixelRatioFor(2, 'high')).toBe(2);
    expect(pixelRatioFor(3, 'high')).toBe(2);
    expect(pixelRatioFor(3, 'low')).toBe(1.5);
    expect(pixelRatioFor(0, 'high')).toBe(1);
  });
});

describe('stage: not linked', () => {
  it('is true in Hue mode without a bridge or a home, never in the demo', () => {
    const home = { lights: [], rooms: [] } as never;
    expect(hueNotLinked({ mode: 'hue', status: 'unlinked', home: null })).toBe(true);
    expect(hueNotLinked({ mode: 'hue', status: 'unlinked', home })).toBe(true);
    expect(hueNotLinked({ mode: 'hue', status: 'ready', home: null })).toBe(true);
    expect(hueNotLinked({ mode: 'hue', status: 'ready', home })).toBe(false);
    expect(hueNotLinked({ mode: 'demo', status: 'ready', home: null })).toBe(false);
  });
});
