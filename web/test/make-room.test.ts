import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { uiHooks } from '../src/engine/photo/ui-hooks';
import { between, keepInSight, makeRoom, sameMove, shown, STAY, unmoved, type Move, type Rect } from '../src/lib/make-room';

/** The home makes room for a panel (docs/LOOK.md "The home makes room"). */
const W = 1224, H = 982;
const after = (b: Rect, m: Move): Rect => ({ l: W / 2 + (b.l - W / 2) * m.k + m.x, r: W / 2 + (b.r - W / 2) * m.k + m.x, t: H / 2 + (b.t - H / 2) * m.k + m.y, b: H / 2 + (b.b - H / 2) * m.k + m.y });

describe('makeRoom', () => {
  it('does nothing when the home is free already', () => {
    expect(makeRoom({ l: 100, r: 700, t: 200, b: 700 }, { l: 16, r: 850, t: 0, b: H }, W, H)).toEqual(STAY);
  });
  it('takes the smallest step that clears the panel, and no smaller size than needed', () => {
    const box = { l: 200, r: 1000, t: 200, b: 800 }, free = { l: 16, r: 852, t: 0, b: H };
    const m = makeRoom(box, free, W, H), a = after(box, m);
    expect(m.k).toBe(1);
    expect(a.r).toBeCloseTo(free.r);
    expect(a.l).toBeGreaterThanOrEqual(free.l);
    expect(m.y).toBe(0);
  });
  it('makes a wide home smaller, but not tiny: then it stands in the middle of what is free', () => {
    const box = { l: 0, r: 1224, t: 200, b: 800 }, free = { l: 16, r: 852, t: 0, b: H };
    const a = after(box, makeRoom(box, free, W, H));
    expect(a.l).toBeGreaterThanOrEqual(free.l - 12);
    const m = makeRoom(box, { l: 16, r: 400, t: 0, b: H }, W, H, 0.7);
    expect(m.k).toBe(0.7);
    expect((after(box, m).l + after(box, m).r) / 2).toBeCloseTo(208);
  });
  it('a room fills the part that is free, up to as much bigger as it may be', () => {
    const w = 402, h = 780, free = { l: 8, r: 394, t: 70, b: 380 }, room = { l: 120, r: 340, t: 200, b: 420 };
    const m = makeRoom(room, free, w, h, 0.8, 1.7), at = shown({ x: room.l, y: room.t }, m, w, h), to = shown({ x: room.r, y: room.b }, m, w, h);
    expect(m.k).toBeCloseTo(310 / 220);
    expect(at.x).toBeGreaterThanOrEqual(free.l - 0.01); expect(at.y).toBeGreaterThanOrEqual(free.t - 0.01);
    expect(to.x).toBeLessThanOrEqual(free.r + 0.01); expect(to.y).toBeLessThanOrEqual(free.b + 0.01);
    expect(makeRoom({ l: 190, r: 210, t: 200, b: 220 }, free, w, h, 0.8, 1.7).k).toBe(1.7);
    expect(makeRoom(room, free, w, h, 0.8).k).toBe(1);
  });
  it('stays put without a shape or without room', () => {
    expect(makeRoom({ l: 5, r: 5, t: 0, b: 9 }, { l: 0, r: 500, t: 0, b: 500 }, W, H)).toEqual(STAY);
    expect(makeRoom({ l: 0, r: 500, t: 0, b: 500 }, { l: 0, r: 20, t: 0, b: 500 }, W, H)).toEqual(STAY);
  });
  it('keeps the pressed lamp in sight when the home does not fit, and changes nothing when it already is', () => {
    const w = 402, h = 780, free = { l: 8, r: 394, t: 70, b: 340 }, home = { l: 20, r: 380, t: 120, b: 700 };
    const m = makeRoom(home, free, w, h, 0.8), low = { x: 200, y: 680 }, mid = { x: 200, y: 410 };
    expect(shown(low, m, w, h).y).toBeGreaterThan(free.b); // the home is too tall: its lowest lamp would be behind the sheet
    const kept = keepInSight(m, low, free, w, h, 44);
    expect(shown(low, kept, w, h).y).toBeCloseTo(free.b - 44);
    expect(kept.k).toBe(m.k);
    expect(keepInSight(m, mid, free, w, h, 44)).toEqual(m);
    // And back: where a point stood before the move.
    const back = unmoved(shown(low, kept, w, h), kept, w, h);
    expect(back.x).toBeCloseTo(low.x); expect(back.y).toBeCloseTo(low.y);
  });
  it('goes there in a straight line', () => {
    const to = { x: -120, y: 40, k: 0.8 };
    expect(between(STAY, to, 0)).toEqual(STAY);
    expect(sameMove(between(STAY, to, 1), to)).toBe(true);
    expect(between(STAY, to, 0.5)).toEqual({ x: -60, y: 20, k: 0.9 });
    expect(sameMove(STAY, to)).toBe(false);
  });
});

describe('the picture the engine shifts', () => {
  const spot = { pos: new THREE.Vector3(0, 9, 12), target: new THREE.Vector3(0, 0, 0) };
  const hooks = (camera: THREE.PerspectiveCamera, goal: () => (typeof spot & { fov?: number }) | null, taken: () => 'walk' | null = () => null) => uiHooks({
    camera, goal, taken, size: () => ({ w: W, h: H }), heading: () => 0, bounds: () => new THREE.Box3(), room: () => [[-2, -2], [2, -2], [2, 2], [-2, 2]], redraw: vi.fn(),
  });

  it('a room is measured where the camera will stand with the lens it will have, on its way out of a walk', () => {
    const there = new THREE.PerspectiveCamera(32, W / H, 0.1, 200), walking = new THREE.PerspectiveCamera(55, W / H, 0.1, 200);
    there.position.copy(spot.pos); there.lookAt(spot.target);
    walking.position.set(0, 1.6, 4);
    const arrived = hooks(there, () => null).roomBox('a')!, leaving = hooks(walking, () => ({ ...spot, fov: 32 })).roomBox('a')!;
    for (const k of ['l', 'r', 't', 'b'] as const) expect(leaving[k]).toBeCloseTo(arrived[k], 3);
    expect(walking.fov).toBe(55); // only a copy of the camera is asked
  });

  it('a walk takes the step aside away at once', () => {
    let on: 'walk' | null = null;
    const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 200), ui = hooks(camera, () => null, () => on);
    ui.move({ x: -186, y: 0, k: 0.95 });
    expect(camera.view?.enabled).toBe(true);
    on = 'walk';
    ui.move(null);
    expect(camera.view?.enabled).toBe(false);
    expect(ui.moved).toBeNull();
  });
});
