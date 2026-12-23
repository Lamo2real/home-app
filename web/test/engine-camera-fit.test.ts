import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { BASE_FOV, boxCorners, centreOn, fitDistance, fitHome, fitInsets, roomBox, viewFor } from '../src/engine/camera-fit';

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

  it('stands the home in the free part when that lets it be bigger, and never under the bars', () => {
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(-6, 0, -4), new THREE.Vector3(6, 2.6, 4))), mid = new THREE.Vector3();
    const place = (w: number, h: number) => {
      const camera = new THREE.PerspectiveCamera(BASE_FOV, w / h), polar = w < h ? 0.78 : 0.86, az = -0.62 + (w < h ? Math.PI / 2 : 0);
      const old = fitDistance(camera, w, h, mid, polar, az, 5, pts), at = fitHome(camera, w, h, mid, polar, az, 5, pts), ins = fitInsets(w, h);
      camera.position.setFromSphericalCoords(at.dist, polar, az).add(at.center);
      camera.lookAt(at.center); camera.updateMatrixWorld();
      for (const p of pts) {
        const v = p.clone().project(camera), x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
        expect(x, `${w}x${h}`).toBeGreaterThan(ins.l - 1); expect(x, `${w}x${h}`).toBeLessThan(w - ins.r + 1);
        expect(y, `${w}x${h}`).toBeGreaterThan(ins.t - 1); expect(y, `${w}x${h}`).toBeLessThan(h - ins.b + 1);
      }
      return { ...at, old };
    };
    // Tall enough: as it was, round its own middle. Short, or a phone held sideways: moved, and bigger for it.
    expect(place(402, 808).center).toBe(mid);
    for (const [w, h] of [[375, 601], [320, 502], [786, 402]] as const) { const at = place(w, h); expect(at.dist, `${w}x${h}`).toBeLessThan(at.old * 0.97); }
  });

  it('moves back until every point is inside the free area, and never closer than the guess', () => {
    const camera = new THREE.PerspectiveCamera(BASE_FOV, 390 / 844);
    const center = new THREE.Vector3();
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(-6, 0, -6), new THREE.Vector3(6, 2.5, 6)));
    const guess = viewFor(camera.aspect, center, 4, 0.86, -0.62).pos.distanceTo(center);
    const d = fitDistance(camera, 390, 844, center, 0.86, -0.62, guess, pts);
    expect(d).toBeGreaterThan(guess);
    expect(fitDistance(camera, 390, 844, center, 0.86, -0.62, d * 2, pts)).toBe(d * 2);
    // A far plane nearer than the fit needs never makes the search run away (a big building on a narrow phone).
    const short = camera.clone();
    short.far = 5;
    expect(fitDistance(short, 390, 844, center, 0.86, -0.62, guess, pts)).toBeCloseTo(d, 3);
    // No size yet: the guess stands.
    expect(fitDistance(camera, 0, 0, center, 0.86, -0.62, guess, pts)).toBe(guess);
  });

  it('slides the target so what is seen sits in the middle of the free area', () => {
    const camera = new THREE.PerspectiveCamera(BASE_FOV, 1512 / 982);
    camera.setViewOffset(1512, 982, 0, 0, 1512, 982);
    const ins = { l: 440, r: 440, t: 120, b: 120 };
    // A room whose tall wall tops (2.5 m) lean off its floor's middle.
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(2, 2.5, 3)));
    const floorMid = new THREE.Vector3(1, 0, 1.5);
    const polar = 0.76, az = -0.8;
    const d = fitDistance(camera, 1512, 982, floorMid, polar, az, 2, pts, ins);
    const c = centreOn(camera, 1512, 982, floorMid, polar, az, d, pts, ins);
    const cam = camera.clone();
    cam.position.setFromSphericalCoords(d, polar, az).add(c);
    cam.lookAt(c);
    cam.updateMatrixWorld();
    const xs: number[] = [], ys: number[] = [];
    for (const p of pts) { const v = p.clone().project(cam); xs.push((v.x * 0.5 + 0.5) * 1512); ys.push((-v.y * 0.5 + 0.5) * 982); }
    expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 756)).toBeLessThan(6);
    expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 491)).toBeLessThan(6);
    expect(c.y).toBe(0);
    // No size: as it was.
    expect(centreOn(camera, 0, 0, floorMid, polar, az, d, pts, ins)).toEqual(floorMid);
  });
});
