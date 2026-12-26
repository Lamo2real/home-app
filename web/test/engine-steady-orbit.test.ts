import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { describe, expect, it } from 'vitest';
import { SteadyOrbit } from '../src/engine/steady-orbit';

/**
 * How many of many cameras held at a zoom limit, as the outside view holds it (engine/index.ts aimOutside), never stop
 * saying they changed.
 */
function restless(Controls: typeof OrbitControls, limit: 'minDistance' | 'maxDistance'): number {
  let n = 0;
  const target = new THREE.Vector3(-0.2, -3.9176053661178414, -9), at = new THREE.Vector3();
  for (const far of [14, 42, 63.863067626953125, 110]) {
    for (let i = 0; i < 90; i++) {
      const camera = new THREE.PerspectiveCamera();
      const controls = new Controls(camera, document.createElement('canvas'));
      controls.enableDamping = true;
      controls.zoomToCursor = true;
      controls.target.copy(target);
      at.setFromSphericalCoords(1, 1.2, (i / 90) * Math.PI * 2 - Math.PI);
      camera.position.copy(target).addScaledVector(at, far);
      controls[limit] = far;
      controls.update();
      if (controls.update() || controls.update()) n++;
      controls.dispose();
    }
  }
  return n;
}

describe('the camera comes to rest at the ends of its zoom', () => {
  it('three.js alone does not always: the distance read back falls outside the limit by a last decimal', () => {
    expect(restless(OrbitControls, 'minDistance')).toBeGreaterThan(0);
    expect(restless(OrbitControls, 'maxDistance')).toBeGreaterThan(0);
  });

  it('the app’s controls always do', () => {
    expect(restless(SteadyOrbit, 'minDistance')).toBe(0);
    expect(restless(SteadyOrbit, 'maxDistance')).toBe(0);
  });

  it('still holds the camera within its limits', () => {
    const camera = new THREE.PerspectiveCamera(), controls = new SteadyOrbit(camera, document.createElement('canvas'));
    controls.minDistance = 4;
    controls.maxDistance = 40;
    for (const [from, to] of [[2, 4], [100, 40], [3.999, 4], [40.001, 40], [20, 20]] as const) {
      camera.position.set(0, from, 0.001);
      controls.update();
      expect(camera.position.distanceTo(controls.target)).toBeCloseTo(to, 6);
    }
    controls.dispose();
  });
});
