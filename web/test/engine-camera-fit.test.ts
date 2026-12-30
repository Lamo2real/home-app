import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { aimDown, airInsets, BASE_FOV, boxCorners, centreOn, fitDistance, fitHome, fitInsets, fitUpright, fromStreet, HOLD, holdWhole, homeStance, LOWEST, outsideInsets, roomBox, viewFor, HOME_LEAST } from '../src/engine/camera-fit';

describe('camera fit', () => {
  it('a room box is its middle and its longer side', () => {
    expect(roomBox([[0, 0], [4, 0], [4, 3], [0, 3]])).toEqual({ x: 2, z: 1.5, span: 4 });
  });

  it('outside it looks at the middle while the whole building fits, and lower the nearer and the lower it is, never under the street', () => {
    const half = 10, fit = 120;
    expect(aimDown(LOWEST.wide, fit, fit, half)).toBe(0);
    expect(aimDown(LOWEST.wide, fit * 2, fit, half)).toBe(0);
    const near = aimDown(LOWEST.wide, 60, fit, half);
    expect(near).toBeGreaterThan(aimDown(LOWEST.wide, 110, fit, half));
    expect(near).toBeGreaterThan(aimDown(0.8, 60, fit, half));
    expect(aimDown(LOWEST.wide, 1, fit, half)).toBeLessThan(half);
  });

  it('from the street the whole building stands between the bars, as big as it may, on every screen; from the air you may go nearer', () => {
    expect(fromStreet(0.98)).toBe(0); expect(fromStreet(LOWEST.tall)).toBe(1); expect(fromStreet(LOWEST.wide)).toBe(1);
    const center = new THREE.Vector3(2, 9, 1), pts = boxCorners(new THREE.Box3(new THREE.Vector3(-15, 0, -12), new THREE.Vector3(19, 18, 14)));
    for (const [w, h] of [[1512 - 288, 982], [402, 874], [874, 402], [320, 568], [2272, 1440]] as const) for (const azimuth of [-2.35, 0.4]) {
      const camera = new THREE.PerspectiveCamera(BASE_FOV, w / h), ins = outsideInsets(w, h), polar = w / h < 0.9 ? LOWEST.tall : LOWEST.wide;
      const seen = (dist: number, down: number) => {
        const at = center.clone(); at.y -= down;
        camera.position.setFromSphericalCoords(dist, polar, azimuth).add(at); camera.lookAt(at); camera.updateMatrixWorld();
        const s = pts.map((p) => p.clone().project(camera)), x = s.map((p) => (p.x * 0.5 + 0.5) * w), y = s.map((p) => (-p.y * 0.5 + 0.5) * h);
        return [Math.min(...x) - ins.l, w - ins.r - Math.max(...x), Math.min(...y) - ins.t, h - ins.b - Math.max(...y)] as const;
      };
      const fit = fitUpright(camera, w, h, center, polar, azimuth, pts, ins)!, free = seen(fit.dist, fit.down);
      for (const f of free) expect(f).toBeGreaterThan(-3);
      expect(Math.min(free[0], free[1], free[2] + free[3])).toBeLessThan(8);
      expect(Math.abs(free[2] - free[3])).toBeLessThan(6);
    }
    expect(fitUpright(new THREE.PerspectiveCamera(), 0, 0, center, 1.2, 0, pts, outsideInsets(0, 0))).toBeNull();
  });

  it('from the air it rests where the whole building fits, then goes in as near as you like, with no jump', () => {
    expect(holdWhole(200, 100)).toBe(200);
    expect(holdWhole(90, 100)).toBe(100);
    expect(holdWhole(100 * HOLD, 100)).toBeCloseTo(100, 6);
    expect(holdWhole(10, 100)).toBeLessThan(20);
    let last = 0;
    for (let want = 1; want < 200; want += 0.5) { const at = holdWhole(want, 100); expect(at).toBeGreaterThanOrEqual(last); expect(at - last).toBeLessThan(1.6); last = at; }
  });

  it('from the air a computer keeps room over the roof for the home\'s sign; from the street and on a phone nothing changes', () => {
    const free = outsideInsets(1224, 982), air = airInsets(1224, 982, 0.8);
    expect(air.t - free.t).toBeGreaterThanOrEqual(40); expect(air.b).toBeGreaterThan(90);
    expect(airInsets(1224, 982, LOWEST.wide)).toEqual(free);
    expect(airInsets(402, 874, 0.8)).toEqual(outsideInsets(402, 874));
  });

  it('a box has eight corners', () => {
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 2, 3)));
    expect(pts).toHaveLength(8);
    expect(pts.some((p) => p.equals(new THREE.Vector3(1, 2, 3)))).toBe(true);
  });

  it('a phone keeps the scene bar clear', () => {
    expect(fitInsets(390).b).toBeLessThan(fitInsets(1440).b);
  });

  it('keeps the row of the owner’s buttons free too, outside as well', () => {
    for (const [w, h] of [[560, 667], [1280, 650]]) {
      expect(fitInsets(w!, h, 0, 80).b).toBe(fitInsets(w!, h).b + 80);
      expect(outsideInsets(w!, h, 80).b).toBe(outsideInsets(w!, h).b + 80);
      expect(airInsets(w!, h!, 0.86, 80).b).toBe(airInsets(w!, h!, 0.86).b + 80);
    }
  });

  it('a phone held upright has one row at the top and one low bar, and gives the rest to the home', () => {
    expect(fitInsets(402, 812)).toEqual({ l: 24, r: 24, t: 92, b: 104 });
    // The clock's height counts, and there is no row of buttons to make room for.
    expect(fitInsets(402, 812, 122)).toEqual({ l: 24, r: 24, t: 154, b: 104 });
    expect(fitInsets(402, 812, 0, 80)).toEqual(fitInsets(402, 812));
    // Wider, or on its side: as it was.
    expect(fitInsets(480, 812).b).toBe(136);
    expect(outsideInsets(402, 812).t).toBeGreaterThanOrEqual(60);
    // Outside too the building stands under the clock and the row, 122 px on an iPhone.
    expect(outsideInsets(402, 874, 0, 122).t).toBeGreaterThanOrEqual(122);
    expect(airInsets(402, 874, 0.8, 0, 122).t).toBeGreaterThanOrEqual(122);
  });

  it('in a short narrow window keeps the home usable: the row lies over its foot instead of shrinking it', () => {
    const bare = fitInsets(560, 601), rowed = fitInsets(560, 601, 0, 80);
    expect(601 - rowed.t - rowed.b).toBe(HOME_LEAST);
    expect(rowed.b - bare.b).toBeLessThan(80);
    // Too short even without the row: nothing more is taken.
    expect(fitInsets(560, 540, 0, 80)).toEqual(fitInsets(560, 540));
    // A tall one keeps the whole row free.
    expect(fitInsets(560, 808, 0, 80).b).toBe(fitInsets(560, 808).b + 80);
  });

  it('makes room for keys that take another row, and never less than for the usual ones', () => {
    expect(fitInsets(320, 502, 50)).toEqual(fitInsets(320, 502));
    expect(fitInsets(320, 502, 184).t).toBe(fitInsets(320, 502).t + 124);
    // The keys at both sides of a very small phone held sideways: nothing above the home, and the middle for it.
    expect(fitInsets(568, 268, -1)).toEqual({ l: 112, r: 124, t: 26, b: 70 });
    expect(fitInsets(786, 402, 90).t).toBe(fitInsets(786, 402).t + 34);
    // The home goes along: every corner of it stands under the taller keys.
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(-6, 0, -4), new THREE.Vector3(6, 2.6, 4)));
    const camera = new THREE.PerspectiveCamera(BASE_FOV, 320 / 502), { azimuth, polar } = homeStance({ x: 12, z: 8 }, 320, 502, 184);
    const at = fitHome(camera, 320, 502, new THREE.Vector3(), polar, azimuth, 5, pts, 184);
    camera.position.setFromSphericalCoords(at.dist, polar, azimuth).add(at.center); camera.lookAt(at.center); camera.updateMatrixWorld();
    for (const p of pts) expect((-p.clone().project(camera).y * 0.5 + 0.5) * 502).toBeGreaterThan(fitInsets(320, 502, 184).t - 1);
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

  it('on the smallest phone, installed, with its row under the clock the home fills what is left, not a dot far away', () => {
    const w = 320, h = 502, bar = 122, ins = fitInsets(w, h, bar), mid = new THREE.Vector3(), st = homeStance({ x: 12, z: 8 }, w, h, bar), { polar, azimuth } = st;
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(-6, 0, -4), new THREE.Vector3(6, 2.6, 4))), camera = new THREE.PerspectiveCamera(BASE_FOV, w / h);
    // From the first guess the engine starts with (engine/index.ts homeView).
    const base = viewFor(w / h, mid, Math.hypot(12, 8) * 0.86, polar, azimuth).pos.distanceTo(mid) * st.near;
    const at = fitHome(camera, w, h, mid, polar, azimuth, base, pts, bar);
    camera.position.setFromSphericalCoords(at.dist, polar, azimuth).add(at.center); camera.lookAt(at.center); camera.updateMatrixWorld();
    const ys = pts.map((p) => (-p.clone().project(camera).y * 0.5 + 0.5) * h), top = Math.min(...ys), low = Math.max(...ys);
    expect(top).toBeGreaterThan(ins.t - 1); expect(low).toBeLessThan(h - ins.b + 1);
    const xs = pts.map((p) => (p.clone().project(camera).x * 0.5 + 0.5) * w);
    // As big as one of the two ways lets it be.
    expect(Math.max((low - top) / (h - ins.t - ins.b), (Math.max(...xs) - Math.min(...xs)) / (w - ins.l - ins.r))).toBeGreaterThan(0.9);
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

describe('homeStance', () => {
  const size = { x: 10.6, z: 7.8 };
  /** How much of the free height and width the home fills. */
  const fills = (w: number, h: number, st: { polar: number; azimuth: number; near: number }) => {
    const camera = new THREE.PerspectiveCamera(BASE_FOV, w / h), mid = new THREE.Vector3(), ins = fitInsets(w, h);
    const pts = boxCorners(new THREE.Box3(new THREE.Vector3(-size.x / 2, 0, -size.z / 2), new THREE.Vector3(size.x / 2, 1.35, size.z / 2)));
    const base = viewFor(w / h, mid, Math.hypot(size.x, size.z) * 0.86, st.polar, st.azimuth).pos.length() * st.near;
    const at = fitHome(camera, w, h, mid, st.polar, st.azimuth, base, pts);
    camera.position.setFromSphericalCoords(at.dist, st.polar, st.azimuth).add(at.center);
    camera.lookAt(at.center);
    camera.updateMatrixWorld();
    const q = pts.map((p) => p.clone().project(camera)), ys = q.map((p) => (0.5 - p.y / 2) * h), xs = q.map((p) => (p.x / 2 + 0.5) * w);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(ins.t - 1);
    expect(Math.max(...ys)).toBeLessThanOrEqual(h - ins.b + 1);
    return { tall: (Math.max(...ys) - Math.min(...ys)) / (h - ins.t - ins.b), wide: (Math.max(...xs) - Math.min(...xs)) / (w - ins.l - ins.r) };
  };
  it('on a tall phone the home fills the free height, much more than it did', () => {
    const now = fills(402, 790, homeStance(size, 402, 790)), old = fills(402, 790, { polar: 0.78, azimuth: -0.62 + Math.PI / 2, near: 1 });
    expect(now.tall).toBeGreaterThan(old.tall * 1.15);
    // As wide as the screen lets it be: that is what stops it now, no longer the bars.
    expect(now.wide).toBeGreaterThan(0.9);
  });
  it('a low narrow window and a computer keep the view they had, and the long side runs up an upright screen', () => {
    expect(homeStance(size, 560, 640)).toEqual({ portrait: true, azimuth: -0.62 + Math.PI / 2, polar: 0.78, near: 1 });
    expect(homeStance(size, 1512, 982)).toEqual({ portrait: false, azimuth: -0.62, polar: 0.86, near: 1 });
    expect(homeStance({ x: 7, z: 11 }, 402, 790).azimuth).toBeCloseTo(-0.3, 5);
  });
});
