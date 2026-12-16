import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BASE_FOV, boxCorners, fitDistance, fitInsets, roomBox, viewFor } from '../src/engine/camera-fit';

describe('camera fit', () => {
  it('a room box is its middle and its longer side', () => {
    expect(roomBox([[0, 0], [4, 0], [4, 3], [0, 3]])).toEqual({ x: 2, z: 1.5, span: 4 });
  });

  it('a box has eight corners', () => {
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 2, 3)));
    expect(pts).toHaveLength(8);
    expect(pts.some((p) => p.equals(new THREE.Vector3(1, 2, 3)))).toBe(true);
  });

  it('a phone keeps the scene bar clear', () => {
    expect(fitInsets(390).b).toBeLessThan(fitInsets(1440).b);
  });

  it('moves back until every point is inside the free area, and never closer than the guess', () => {
    const camera = new THREE.PerspectiveCamera(BASE_FOV, 390 / 844);
    const center = new THREE.Vector3();
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(-6, 0, -6), new THREE.Vector3(6, 2.5, 6)));
    const guess = viewFor(camera.aspect, center, 4, 0.86, -0.62).pos.distanceTo(center);
    const d = fitDistance(camera, 390, 844, center, 0.86, -0.62, guess, pts);
    expect(d).toBeGreaterThan(guess);
    expect(fitDistance(camera, 390, 844, center, 0.86, -0.62, d * 2, pts)).toBe(d * 2);
    // No size yet: the guess stands.
    expect(fitDistance(camera, 0, 0, center, 0.86, -0.62, guess, pts)).toBe(guess);
  });
});
