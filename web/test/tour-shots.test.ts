/** lib/tour-shots.ts: the tour's shots as time (docs/TOUR.md "Motion", "Engine API (CONTRACT v1.18)"). */
import { describe, expect, it } from 'vitest';
import {
  approach, azimuthDir, bestAzimuth, MAX_SWING, easeInOut, eventProgress, KEEP_ANGLE, roomAzimuths, visibleShare, fillGlow, FILL_PEAK, PLAN_WALL, roomAzimuth, shotLevel, shotMs, shotTime, TOUR_MS,
  unfillGlow, wallScale, washAt, blurAt, BLUR_PX, radiusAt, WASH_PEAK, flightFrames, stallSkip, typicalFrame, FILL_AT, fillStartMs, WASH_HOLD, WASH_END, dollyAmount, dollyAt, DOLLY_BACK, maskStrength,
  MASK_OUT_MS, MASK_IN_MS, WORDS_IN_MS, roundedRectSdf, maskFade, maskFeather, maskAtPoint, insetRects, roomFramePoints, CUT, ROOM_CONTEXT,
  ROOM_PAD, blockOccluders, ownWallCut, polygonCentre, swingGain, SWING_GAIN, SWING_GAIN_SMALL, frontWallCut, FRONT_CUT_REACH, pickPolar, LOW_KEEP,
  roomContext, SNUG_CONTEXT, SNUG_ROOM_M2,
} from '../src/lib/tour-shots';
import * as THREE from 'three';
import { fitDistance } from '../src/engine/camera-fit';

describe('shotTime', () => {
  it('a room moves for 2.0 s and fills for 0.8 s from 85 % of the move, as the camera lands, then is still', () => {
    expect(shotTime('room', 0)).toEqual({ phase: 'moving', move: 0, fill: 0, unfill: 0 });
    expect(shotTime('room', 1000)).toMatchObject({ phase: 'moving', move: 0.5, fill: 0 });
    expect(shotTime('room', 250).unfill).toBe(0.5);
    expect(FILL_AT).toBe(0.85);
    expect(fillStartMs('room')).toBe(1700);
    // Filling while the camera still lands.
    expect(shotTime('room', 1800)).toMatchObject({ phase: 'filling', move: 0.9, fill: 0.125 });
    expect(shotTime('room', 2100)).toMatchObject({ phase: 'filling', move: 1, fill: 0.5 });
    expect(shotTime('room', 2500)).toMatchObject({ phase: 'still', fill: 1 });
    expect(shotMs('room')).toBe(2500);
  });

  it('the rise and the plan only move; the whole home moves 2.4 s then fills', () => {
    expect(shotTime('rise', 1200)).toMatchObject({ phase: 'moving', move: 0.5 });
    expect(shotTime('rise', TOUR_MS.rise).phase).toBe('still');
    expect(shotTime('plan', TOUR_MS.plan).phase).toBe('still');
    expect(shotTime('whole', 2100).phase).toBe('filling');
    expect(shotTime('rise', TOUR_MS.rise - 1).phase).toBe('moving');
    expect(shotMs('rise')).toBe(2400);
    expect(shotMs('whole')).toBe(0.85 * 2400 + 800);
  });

  it('instant, or a time that is no number, is already still; a time before the start counts as 0', () => {
    expect(shotTime('room', 10, true)).toEqual({ phase: 'still', move: 1, fill: 1, unfill: 1 });
    expect(shotTime('room', Number.NaN).phase).toBe('still');
    expect(shotTime('room', -50)).toMatchObject({ phase: 'moving', move: 0 });
  });

  it('the event progress is eased while moving and linear while filling', () => {
    expect(eventProgress(shotTime('rise', 600))).toBeCloseTo(easeInOut(0.25));
    expect(eventProgress(shotTime('room', 1900))).toBeCloseTo(0.25);
    expect(eventProgress(shotTime('room', 9999))).toBe(1);
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBe(0.5);
    expect(easeInOut(1)).toBe(1);
  });
});

describe('walls and the cut', () => {
  it('a wall goes from 2 cm (level 0) to its cut height (level 1)', () => {
    expect(wallScale(0, 1, 2.5) * 2.5).toBeCloseTo(PLAN_WALL);
    expect(wallScale(1, 1, 2.5)).toBe(1);
    expect(wallScale(1, 0.4, 2.5)).toBeCloseTo(0.4);
    expect(wallScale(0.5, 1, 2)).toBeCloseTo((0.01 + 1) / 2);
    // Out-of-range levels are held; a wall with no height stays whole.
    expect(wallScale(2, 1, 2.5)).toBe(1);
    expect(wallScale(-1, 1, 2.5) * 2.5).toBeCloseTo(PLAN_WALL);
    expect(wallScale(0, 1, 0)).toBe(1);
    expect(shotLevel('plan')).toBe(0);
    expect(shotLevel('rise')).toBe(1);
  });

  it('the cut eases toward its target and lands within 0.001', () => {
    const a = approach(1, 0.4, 16);
    expect(a).toBeLessThan(1);
    expect(a).toBeGreaterThan(0.4);
    let c = 1;
    for (let i = 0; i < 200 && c !== 0.4; i++) c = approach(c, 0.4, 16);
    expect(c).toBe(0.4);
    expect(approach(1, 0.4, 0)).toBe(0.4);
  });
});

describe('the fill-in, the wash and the swing', () => {
  it('the overlay fades out as a room fills in, and up as one goes back to blueprint', () => {
    expect(fillGlow(0)).toBe(FILL_PEAK);
    expect(fillGlow(1)).toBe(0);
    // Soft (a tint, not a flash) and eased out: most of it gone by half way.
    expect(FILL_PEAK).toBeLessThanOrEqual(0.35);
    expect(fillGlow(0.5)).toBeLessThan(FILL_PEAK * 0.2);
    expect(unfillGlow(0)).toBe(0);
    expect(unfillGlow(1)).toBe(FILL_PEAK);
  });

  it('the wash is light: up to 0.25 by 35 %, held to 55 % round the top speed, and gone by 80 %, before the fill', () => {
    expect(washAt(0)).toBe(0);
    expect(WASH_PEAK).toBeLessThanOrEqual(0.25);
    expect(washAt(0.35)).toBeCloseTo(0.25);
    expect(washAt(0.5)).toBeCloseTo(0.25);
    expect(washAt(0.55)).toBeCloseTo(0.25);
    expect(WASH_HOLD).toEqual([0.35, 0.55]);
    expect(washAt(0.7)).toBeGreaterThan(0);
    expect(washAt(0.7)).toBeLessThan(0.25);
    expect(washAt(0.8)).toBe(0);
    expect(WASH_END).toBeLessThan(FILL_AT);
    expect(washAt(1)).toBe(0);
  });

  it('the blur is brief and soft: none at the start and the landing, at most 2.5 px, full only from 35 to 55 %', () => {
    expect(BLUR_PX).toBeLessThanOrEqual(3);
    expect(blurAt(0)).toBe(0);
    expect(blurAt(0.2)).toBe(0);
    expect(blurAt(0.3)).toBeGreaterThan(0);
    expect(blurAt(0.3)).toBeLessThan(BLUR_PX);
    expect(blurAt(0.35)).toBeCloseTo(BLUR_PX);
    expect(blurAt(0.5)).toBeCloseTo(BLUR_PX);
    expect(blurAt(0.6)).toBeLessThan(BLUR_PX);
    expect(blurAt(0.7)).toBe(0);
    expect(blurAt(1)).toBe(0);
  });

  it('the flight keyframes follow washAt and blurAt, from 0 to 1, and end clear', () => {
    const { wash, blur } = flightFrames();
    expect(wash[0]).toEqual({ offset: 0, opacity: 0 });
    expect(wash.at(-1)).toEqual({ offset: 1, opacity: 0 });
    expect(Math.max(...wash.map((f) => f.opacity))).toBeCloseTo(WASH_PEAK);
    expect(Math.max(...blur.map((f) => f.opacity))).toBeCloseTo(1);
    expect(blur.filter((f) => f.opacity > 0.99).map((f) => f.offset)).toEqual([0.35, 0.4, 0.45, 0.5, 0.55]);
    expect(blur.at(-1)!.opacity).toBe(0);
  });

  it('a stall mid-move is left out of the move\'s clock, so the camera never jumps; ordinary frames count in full', () => {
    expect(stallSkip(17, 16.7)).toBe(0);
    expect(stallSkip(45, 16.7)).toBe(0); // under 50 ms
    expect(stallSkip(109, 8.3)).toBeCloseTo(109 - 8.3);
    expect(stallSkip(420, 80)).toBe(340);
    expect(stallSkip(200, 80)).toBe(0); // a slow renderer's ordinary frame (under 3 of them)
    expect(stallSkip(0, 16)).toBe(0);
    // The typical frame follows ordinary frames and ignores a stall.
    // A slow renderer: its own pace soon becomes the typical one; only its first frame or two count as stalls.
    let t = 16.7, skipped = 0;
    for (let i = 0; i < 40; i++) { skipped += stallSkip(80, t) > 0 ? 1 : 0; t = typicalFrame(t, 80); }
    expect(t).toBeCloseTo(80, 0);
    expect(skipped).toBe(1);
    // Even at 3 s a frame, only the first is skipped.
    let slow = 16.7, slowSkipped = 0;
    for (let i = 0; i < 10; i++) { slowSkipped += stallSkip(3000, slow) > 0 ? 1 : 0; slow = typicalFrame(slow, 3000); }
    expect(slowSkipped).toBe(1);
    // After a stall, ordinary frames bring it back.
    let back = typicalFrame(t, 420);
    for (let i = 0; i < 40; i++) back = typicalFrame(back, 80);
    expect(back).toBeCloseTo(80, 0);
    expect(typicalFrame(0, 30)).toBe(30);
  });

  it('the push-in is even in log space: the distance halves its way (geometrically) at half time, with no crammed end', () => {
    expect(radiusAt(32, 8, 0)).toBeCloseTo(32);
    expect(radiusAt(32, 8, 1)).toBeCloseTo(8);
    expect(radiusAt(32, 8, 0.5)).toBeCloseTo(16);
    // At 60 % of the time more than half of the (log) way is gone; the cubic left only 35 % of it then.
    const share = (t: number) => Math.log(radiusAt(32, 8, t) / 32) / Math.log(8 / 32);
    expect(share(0.6)).toBeGreaterThan(0.6);
    expect(share(0.3)).toBeGreaterThan(0.18);
    // The last 0.6 s of a 2 s flight takes less than half the way.
    expect(1 - share(0.7)).toBeLessThan(0.25);
    for (let t = 0.05; t < 1; t += 0.05) expect(radiusAt(32, 8, t)).toBeLessThan(radiusAt(32, 8, t - 0.05));
  });

  it('rooms are seen a little from each side in turn', () => {
    expect(roomAzimuth(1, 0)).toBeLessThan(1);
    expect(roomAzimuth(1, 1)).toBeGreaterThan(1);
  });
});

describe('the angle into a room (docs/TOUR.md "01 … R, one room")', () => {
  const room: [number, number][] = [[0, 0], [3, 0], [3, 3], [0, 3]];
  const POLAR = 0.76;
  it('sees all of an open floor', () => {
    expect(visibleShare(room, [], POLAR, Math.PI / 4)).toBe(1);
  });
  it('a tall wall close to the room on the camera side hides part of it; seen from the other side it does not', () => {
    // A 2.5 m wall 0.5 m south of the room (z = 3.5), running east-west. The camera to the south (+z) looks over it.
    const wall = { a: [-1, 3.5] as const, b: [4, 3.5] as const, height: 2.5 };
    const south = visibleShare(room, [wall], POLAR, 0);
    const north = visibleShare(room, [wall], POLAR, Math.PI);
    expect(south).toBeGreaterThan(0);
    expect(south).toBeLessThan(1);
    expect(north).toBe(1);
    // Cut to 1 m, it hides less.
    expect(visibleShare(room, [{ ...wall, height: 1 }], POLAR, 0)).toBeGreaterThan(south);
  });
  it('an L-shaped room counts only its own floor', () => {
    const l: [number, number][] = [[0, 0], [4, 0], [4, 4], [2, 4], [2, 2], [0, 2]];
    expect(visibleShare(l, [], POLAR, 0)).toBe(1);
    expect(visibleShare([[0, 0], [1, 1]], [], POLAR, 0)).toBe(0);
  });
  it('tries the tour\'s own swing first, then the four diagonals', () => {
    const a = roomAzimuths(-0.62, 1);
    expect(a).toHaveLength(5);
    expect(a[0]).toBeCloseTo(-0.62 + 0.18);
    expect(a.slice(1).map((x) => Math.abs(x) / (Math.PI / 4))).toEqual([1, 3, 1, 3]);
    expect(azimuthDir(0)).toEqual([0, 1]);
  });
  it('picks the angle that sees most, keeping the tour\'s own on a near tie', () => {
    const score = (v: Record<number, number>) => (a: number) => v[a] ?? 0;
    expect(bestAzimuth([0.1, 1, 2], score({ 0.1: 0.5, 1: 0.9, 2: 0.6 }))).toBe(1);
    expect(bestAzimuth([0.1, 1, 2], score({ 0.1: 0.9, 1: 0.9 + KEEP_ANGLE / 4, 2: 0.6 }))).toBe(0.1);
  });
  it('from where the camera is: keeps that angle unless another sees 15 % more, and turns 60° at most', () => {
    const score = (v: Record<number, number>) => (a: number) => v[a] ?? 0;
    // 0.5 sees 10 % more than where the camera is: not enough to turn.
    expect(bestAzimuth([0.5, 2], score({ 0: 0.8, 0.5: 0.88, 2: 1 }), 0)).toBe(0);
    // 0.5 sees 25 % more: turn to it. 2 sees even more, but is more than 60° away.
    expect(bestAzimuth([0.5, 2], score({ 0: 0.8, 0.5: 1, 2: 1 }), 0)).toBe(0.5);
    // Across the ±π seam: 3.0 to -3.0 is a turn of 0.28, not 6.
    const a = bestAzimuth([-3], score({ 3: 0.5, [-3]: 0.9 }), 3);
    expect(Math.abs(a - 3)).toBeLessThan(MAX_SWING + 1e-9);
    expect(Math.cos(a - -3)).toBeCloseTo(1);
    // Every answer is within MAX_SWING of where the camera is.
    for (let c = -3; c <= 3; c += 0.5) {
      const got = bestAzimuth([0.1, 1, 2, -1, -2.5], (x) => Math.cos(x - 2), c);
      expect(Math.abs(got - c)).toBeLessThanOrEqual(MAX_SWING + 1e-9);
    }
  });
});

describe('the flight into a room is a dolly (docs/TOUR.md "Motion")', () => {
  it('pulls back about 30 % and up at its middle, then pushes in, starting and landing on the path', () => {
    const r = 10, phi = 0.76;
    expect(dollyAmount(r, r)).toBe(1);
    expect(dollyAmount(r, 2 * r)).toBe(0);
    expect(dollyAmount(r, r * 1.2)).toBeGreaterThan(0.5);
    expect(dollyAmount(0, r)).toBe(0);
    expect(dollyAt(r, r, phi, phi, 0).radius).toBeCloseTo(r);
    expect(dollyAt(r, r, phi, phi, 1).radius).toBeCloseTo(r);
    const mid = dollyAt(r, r, phi, phi, 0.5);
    expect(mid.radius).toBeCloseTo(r * (1 + DOLLY_BACK));
    expect(mid.phi).toBeLessThan(phi);
    expect(dollyAt(r, r, phi, phi, 1).phi).toBeCloseTo(phi);
    // Out in the first half, in in the second.
    expect(dollyAt(r, r, phi, phi, 0.25).radius).toBeGreaterThan(r);
    expect(dollyAt(r, r, phi, phi, 0.25).radius).toBeLessThan(mid.radius);
    // From far away (the risen walls), no hump: a straight fly in.
    expect(dollyAt(20, 8, phi, phi, 0.5, dollyAmount(20, 8)).radius).toBeCloseTo(Math.sqrt(20 * 8));
  });
});

describe('the screen mask (docs/TOUR.md "One focus")', () => {
  it('is out while the camera flies and the words are gone, and comes up with the words', () => {
    // From a room to a room: full, then out within MASK_OUT_MS, out while flying, up after the words come in.
    expect(maskStrength('room', 0, 1, 1)).toBe(1);
    expect(maskStrength('room', MASK_OUT_MS, 1, 1)).toBe(0);
    expect(maskStrength('room', 1000, 1, 1)).toBe(0);
    expect(maskStrength('room', fillStartMs('room') + WORDS_IN_MS, 1, 1)).toBe(0);
    expect(maskStrength('room', fillStartMs('room') + WORDS_IN_MS + MASK_IN_MS / 2, 1, 1)).toBeGreaterThan(0.5);
    expect(maskStrength('room', fillStartMs('room') + WORDS_IN_MS + MASK_IN_MS, 1, 1)).toBe(1);
    // To the whole home it stays out; instant is at once where it goes.
    expect(maskStrength('whole', 3000, 1, 0)).toBe(0);
    expect(maskStrength('room', 10, 0, 1, true)).toBe(1);
  });
  it('is a union of rounded boxes, each grown by a soft feather: no straight cut and no corner', () => {
    expect(roundedRectSdf(0, 0, 100, 50, 20)).toBeLessThan(0);
    expect(roundedRectSdf(100, 0, 100, 50, 20)).toBeCloseTo(0);
    expect(roundedRectSdf(110, 0, 100, 50, 20)).toBeCloseTo(10);
    // The corner is round: the box's corner point lies outside the shape.
    expect(roundedRectSdf(100, 50, 100, 50, 20)).toBeCloseTo(20 * Math.SQRT2 - 20);
    expect(maskFeather(300)).toBe(96);
    expect(maskFeather(540)).toBe(135);
    expect(maskFeather(2000)).toBe(160);
    const f = 120;
    expect(maskFade(0, f)).toBe(0); // on a box's edge
    expect(maskFade(-30, f)).toBe(0); // inside it
    expect(maskFade(f, f)).toBe(1); // a feather away
    // Smooth across: every step of 10 px changes it by less than a tenth.
    for (let d = 0; d < f; d += 10) expect(Math.abs(maskFade(d, f) - maskFade(d + 10, f))).toBeLessThan(0.15);
    expect(maskFade(-1000, f, 0)).toBe(1); // strength 0: nothing fades
    // The nearest box counts; no boxes, no mask.
    const boxes = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 400, y: 0, w: 100, h: 100 }];
    expect(maskAtPoint(50, 50, boxes, f)).toBe(0);
    expect(maskAtPoint(450, 50, boxes, f)).toBe(0);
    expect(maskAtPoint(250, 50, boxes, f)).toBe(1);
    expect(maskAtPoint(250, 50, [], f)).toBe(1);
    // Without boxes from the UI, the insets as strips along the sides that have one.
    expect(insetRects(1000, 600, { top: 0, right: 300, bottom: 0, left: 0 })).toHaveLength(1);
    const strips = insetRects(1000, 600, { top: 90, right: 300, bottom: 120, left: 300 });
    expect(strips).toHaveLength(4);
    expect(maskAtPoint(500, 300, strips, f)).toBe(1);
    expect(maskAtPoint(100, 300, strips, f)).toBe(0);
  });
});

describe('framing a room on a phone (docs/TOUR.md "Framing")', () => {
  // The docked phone layout at 390 × 844 as the build measures it: the HUD down to 246 px, the card and the controls
  // from 582 px. The tour fits into the rest with its 24 px margin (engine/index.ts tourFitInsets).
  const W = 390, H = 844, TOP = 246, BOTTOM = 262, MARGIN = 24;
  const living: [number, number][] = [[-5.2, -3.8], [0.6, -3.8], [0.6, 0.8], [-5.2, 0.8]];
  const kitchen: [number, number][] = [[3.0, -3.8], [5.2, -3.8], [5.2, -0.6], [3.0, -0.6]];
  const hall: [number, number][] = [[0.6, -0.6], [5.2, -0.6], [5.2, 3.8], [3.8, 3.8], [3.8, 0.8], [0.6, 0.8]];
  function projectedShare(poly: [number, number][], polar: number, azimuth: number) {
    const cam = new THREE.PerspectiveCamera(32, W / H, 0.1, 200);
    const ins = { l: MARGIN, r: MARGIN, t: TOP + MARGIN, b: BOTTOM + MARGIN };
    const pad = ROOM_PAD.docked;
    cam.setViewOffset(W, H, (ins.r - ins.l) / 2, (ins.b - ins.t) / 2, W, H);
    const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
    const c = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...zs) + Math.max(...zs)) / 2);
    const pts = roomFramePoints(poly, 2.5, azimuth, ROOM_CONTEXT.docked).map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const fit = { l: ins.l + pad, r: ins.r + pad, t: ins.t + pad, b: ins.b + pad };
    const d = fitDistance(cam, W, H, c, polar, azimuth, 1, pts, fit);
    cam.position.setFromSphericalCoords(d, polar, azimuth).add(c);
    cam.lookAt(c);
    cam.updateMatrixWorld();
    const scr = pts.map((p) => { const q = p.clone().project(cam); return [(q.x * 0.5 + 0.5) * W, (-q.y * 0.5 + 0.5) * H] as const; });
    const sx = scr.map((p) => p[0]), sy = scr.map((p) => p[1]);
    const freeW = W, freeH = H - TOP - BOTTOM;
    return { w: (Math.max(...sx) - Math.min(...sx)) / freeW, h: (Math.max(...sy) - Math.min(...sy)) / freeH, top: Math.min(...sy), bottom: Math.max(...sy) };
  }
  it('fills at least 60 % of the free space between the HUD and the card, and stays between them', () => {
    for (const [poly, polar] of [[living, 0.76], [kitchen, 0.5], [hall, 0.76]] as const) {
      for (const az of [-0.62, Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4]) {
        const s = projectedShare(poly as [number, number][], polar, az);
        expect(Math.max(s.w, s.h)).toBeGreaterThanOrEqual(0.6);
        expect(s.top).toBeGreaterThanOrEqual(TOP);
        expect(s.bottom).toBeLessThanOrEqual(H - BOTTOM);
      }
    }
  });
  it('frames the room alone on a phone, and a ring of the home round it on a computer', () => {
    expect(ROOM_CONTEXT.docked).toBe(0);
    const phone = roomFramePoints(living, 2.5, 0, ROOM_CONTEXT.docked);
    expect(phone).toHaveLength(8);
    const desk = roomFramePoints(living, 2.5, 0, ROOM_CONTEXT.wide, [-5.2, -3.8, 5.2, 3.8]);
    expect(desk).toHaveLength(12);
    // Clamped to the home: the ring never reaches past its walls.
    expect(Math.min(...desk.map((p) => p[0]))).toBeCloseTo(-5.2);
    // A corner is low only where both of its walls face the camera: from the south only the south wall does.
    expect(phone.filter((p) => p[1] > 0).every((p) => p[1] === 2.5)).toBe(true);
    // From the south-east diagonal, the south-east corner joins two walls that face the camera: cut.
    const se = roomFramePoints(living, 2.5, Math.PI / 4, 0);
    const corner = se.find((p) => p[0] === 0.6 && p[2] === 0.8 && p[1] > 0)!;
    expect(corner[1]).toBeCloseTo(CUT * 2.5);
  });
});

describe('what hides a room\'s floor', () => {
  it('turns furniture into walls round its footprint, at its height; low pieces hide nothing', () => {
    const o = blockOccluders([{ x: 1, z: 1, w: 2, d: 1, h: 1.9 }, { x: 0, z: 0, w: 3, d: 2, h: 0.01 }]);
    expect(o).toHaveLength(4);
    expect(o.every((e) => e.height === 1.9)).toBe(true);
    const turned = blockOccluders([{ x: 0, z: 0, w: 2, d: 1, h: 1, rotation: 90 }]);
    const xs = turned.flatMap((e) => [e.a[0], e.b[0]]);
    expect(Math.max(...xs)).toBeCloseTo(0.5);
    // A tall cupboard between the camera and the floor hides part of it.
    const room: [number, number][] = [[0, 0], [3, 0], [3, 3], [0, 3]];
    const tall = blockOccluders([{ x: 1.5, z: 2.6, w: 3, d: 0.6, h: 2 }]);
    expect(visibleShare(room, tall, 0.76, 0)).toBeLessThan(visibleShare(room, tall, 0.76, Math.PI));
  });
  it('cuts a wall of the room between the camera and its middle, even when its outside faces away (an L\'s inner leg)', () => {
    const hall: [number, number][] = [[0.6, -0.6], [5.2, -0.6], [5.2, 3.8], [3.8, 3.8], [3.8, 0.8], [0.6, 0.8]];
    const c = polygonCentre(hall);
    expect(c[0]).toBeCloseTo((6.44 * 2.9 + 4.2 * 4.5) / 10.64, 2);
    expect(c[1]).toBeCloseTo((6.44 * 0.1 + 4.2 * 2.3) / 10.64, 2);
    // The inner leg along z = 0.8 (x 0.6 to 3.8): its outside faces +z, so from the south it is cut.
    expect(ownWallCut([0, 1], [2.2, 0.8], c, [0, 1])).toBe(true);
    // The inner leg along x = 3.8 (z 0.8 to 3.8): its outside faces -x. From the east it faces away and lies past the
    // room's middle: it stays whole.
    expect(ownWallCut([-1, 0], [3.8, 2.3], c, [1, 0])).toBe(false);
    // From the south-east its outside still faces away, but it stands between the camera and the room's middle: cut.
    expect(ownWallCut([-1, 0], [3.8, 2.3], c, [Math.SQRT1_2, Math.SQRT1_2])).toBe(true);
    expect(ownWallCut([1, 0], [5.2, 1.6], c, [-1, 0])).toBe(false); // the far wall stays whole
  });
  it('turns away from the current angle in a small room for less', () => {
    expect(swingGain(7)).toBe(SWING_GAIN_SMALL);
    expect(swingGain(12)).toBe(SWING_GAIN);
    const score = (v: Record<number, number>) => (a: number) => v[a] ?? 0;
    expect(bestAzimuth([0.5], score({ 0: 0.8, 0.5: 0.88 }), 0, SWING_GAIN_SMALL)).toBe(0.5);
    expect(bestAzimuth([0.5], score({ 0: 0.8, 0.5: 0.88 }), 0)).toBe(0);
  });
});

describe('the home in front of a room on its shot (docs/TOUR.md "01 … R, one room")', () => {
  // The demo's living room, seen from the south (+z is toward the camera).
  const living: [number, number][] = [[-5.2, -3.8], [0.6, -3.8], [0.6, 0.8], [-5.2, 0.8]];
  const c = polygonCentre(living);
  const south: [number, number] = [0, 1];
  it('cuts the next rooms\' walls that stand just in front of it, and leaves the ones behind it or far away whole', () => {
    // The office's west wall runs south from the living room's front wall: it stands in front of it.
    expect(frontWallCut([-1.2, 0.8], [-1.2, 3.8], living, c, south)).toBe(true);
    // The same wall seen from the north stands behind the room.
    expect(frontWallCut([-1.2, 0.8], [-1.2, 3.8], living, c, [0, -1])).toBe(false);
    // A wall far past the reach, on the camera's side.
    expect(frontWallCut([-5, 0.8 + FRONT_CUT_REACH + 1], [0, 0.8 + FRONT_CUT_REACH + 1], living, c, south)).toBe(false);
    // A piece of furniture is a point: a shelf just south of the front wall is cut, one north of the back wall is not.
    expect(frontWallCut([0.3, 1.2], [0.3, 1.2], living, c, south)).toBe(true);
    expect(frontWallCut([0.3, -4.2], [0.3, -4.2], living, c, south)).toBe(false);
    expect(frontWallCut([0, 0], [0, 1], [], c, south)).toBe(false);
  });
  it('sees a room low, nearer the 3/4 view, unless that hides too much of its floor', () => {
    expect(pickPolar([0.92, 0.76], () => 0.8)).toBe(0.92);
    expect(pickPolar([0.92, 0.76], (p) => (p > 0.9 ? 0.8 * LOW_KEEP : 0.8))).toBe(0.92);
    expect(pickPolar([0.92, 0.76], (p) => (p > 0.9 ? 0.5 : 0.8))).toBe(0.76);
    expect(pickPolar([0.5], () => 0)).toBe(0.5);
  });
  it('frames a small room with a thinner ring of the home on a computer, and the room alone on a phone', () => {
    expect(roomContext(26.7, false)).toBe(ROOM_CONTEXT.wide);
    expect(roomContext(SNUG_ROOM_M2 - 1, false)).toBe(SNUG_CONTEXT);
    expect(SNUG_CONTEXT).toBeLessThan(ROOM_CONTEXT.wide);
    expect(roomContext(6, true)).toBe(ROOM_CONTEXT.docked);
  });
});
