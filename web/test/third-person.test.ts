/** Walking seen from behind: how you move, and where the camera may be (docs/WALK.md "Seen from behind"). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import {
  aimAt, animOf, armAt, armFor, backwards, cameraAt, cameraWorld, glideAt, glideBetween, glideLook, headLook, inBetween, inSun, lensFor, moveFigure, moveRig, ownEyes, readWalkCamera, rememberWalkCamera,
  sameSide, shoulderFor, spring, standAt, standsStill, strideLength, tip, THIRD, turnBetween, type Block, type CameraWorld, type Facing, type Figure, type Rig, type Vec3,
} from '../src/lib/third-person';
import { isFree, startSpot, walkWorld, WALK, type WalkInput } from '../src/lib/walk';
import type { Point } from '../src/lib/layout-edit';
import { memoryStorage } from './fake-provider';

/** Two 6 × 6 m rooms side by side, 2.5 m high; the wall between them (x = 6) has a 0.9 m door in its middle, and room A's bottom wall a window. */
function twoRooms(extra: Partial<HomeLayout> = {}): HomeLayout {
  return {
    version: 1, name: 't', placeholder: false,
    rooms: [
      { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [6, 0], [6, 6], [0, 6]] },
      { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[6, 0], [12, 0], [12, 6], [6, 6]] },
    ],
    walls: [
      { a: [0, 0], b: [12, 0], thickness: 0.2 },
      { a: [12, 0], b: [12, 6], thickness: 0.2 },
      { a: [12, 6], b: [0, 6], thickness: 0.2, openings: [{ at: 9, width: 1, kind: 'window' }] },
      { a: [0, 6], b: [0, 0], thickness: 0.2 },
      { a: [6, 0], b: [6, 6], thickness: 0.1, openings: [{ at: 3, width: 0.9, kind: 'door' }] },
    ],
    fixtures: [],
    furniture: [],
    ...extra,
  };
}

const ground = walkWorld(twoRooms());
const world = cameraWorld(twoRooms());
const UP = 0, LEFT = Math.PI / 2, RIGHT = -Math.PI / 2, DOWN = Math.PI;
const FORWARD: WalkInput = { forward: 1, right: 0 };
const STILL: WalkInput = { forward: 0, right: 0 };
const DESKTOP = 1512 / 982, PHONE = 402 / 874;

/** Walks for `seconds` at `fps` (a number, or a list of frame times that repeats). */
function walk(from: Figure, input: WalkInput, yaw: number, seconds: number, fps: number | number[] = 60, w = ground): Figure {
  const times = Array.isArray(fps) ? fps : [1 / fps];
  let f = from, t = 0;
  for (let i = 0; t < seconds - 1e-9; i++) {
    const dt = Math.min(times[i % times.length]!, seconds - t);
    f = moveFigure(w, f, input, yaw, dt);
    t += dt;
  }
  return f;
}

/** The camera settled behind you at once. */
const settled = (me: Point, yaw: number, pitch = 0, aspect = DESKTOP, w: CameraWorld = world, g = ground, from: Rig = ownEyes(me)) =>
  moveRig(w, g, from, me, yaw, pitch, { camera: 'third', aspect, dt: 0, instant: true });

/** Inside a block, or nearer to it than `gap`: the true distance, round its corners (a lamp's shade is all round). */
function touches(b: Block, p: Vec3, gap = 0): boolean {
  const dx = p[0] - b.c[0], dz = p[2] - b.c[1], r = b.round ?? 0;
  const x = Math.abs(dx * b.cos - dz * b.sin) - (b.hw - r), z = Math.abs(dx * b.sin + dz * b.cos) - (b.hd - r);
  const flat = Math.hypot(Math.max(x, 0), Math.max(z, 0)) + Math.min(Math.max(x, z), 0) - r;
  return Math.max(flat, b.y0 - p[1], p[1] - b.y1) < gap;
}
/** Nothing solid stands on the line from your eyes (or from `at`, m above the floor) to the camera (looked at every centimetre). */
function clearLine(w: CameraWorld, me: Point, cam: Vec3, at: number = WALK.eye): boolean {
  const eye: Vec3 = [me[0], at, me[1]];
  const n = Math.ceil(Math.hypot(cam[0] - eye[0], cam[1] - eye[1], cam[2] - eye[2]) / 0.01);
  for (let i = 0; i <= n; i++) {
    const p = eye.map((v, k) => v + ((cam[k]! - v) * i) / (n || 1)) as Vec3;
    if (w.solid.some((b) => touches(b, p))) return false;
  }
  return true;
}

describe('spring', () => {
  it('is exact: one long step ends where many short ones do', () => {
    const [x1, v1] = spring(3, -2, 0.5, 6, 0.8);
    let x = 3, v = -2;
    for (let i = 0; i < 80; i++) [x, v] = spring(x, v, 0.5, 6, 0.01);
    expect(x).toBeCloseTo(x1, 9);
    expect(v).toBeCloseTo(v1, 9);
  });

  it('starts softly, never swings past, and lands', () => {
    let x = 0, v = 0, was = 0;
    const steps: number[] = [];
    for (let i = 0; i < 200; i++) {
      [x, v] = spring(x, v, 1, 9, 1 / 60);
      steps.push(x - was);
      was = x;
      expect(x).toBeLessThanOrEqual(1);
    }
    expect(steps[0]!).toBeLessThan(Math.max(...steps) * 0.35);
    expect(x).toBeCloseTo(1, 5);
  });
});

describe('turnBetween', () => {
  it('goes the short way round', () => {
    expect(turnBetween(0.1, 0.4)).toBeCloseTo(0.3);
    expect(turnBetween(3, -3)).toBeCloseTo(2 * Math.PI - 6);
    expect(turnBetween(-3, 3)).toBeCloseTo(6 - 2 * Math.PI);
    expect(turnBetween(0, 7 * Math.PI)).toBeCloseTo(Math.PI);
    expect(turnBetween(10 * Math.PI + 0.2, 0)).toBeCloseTo(-0.2);
  });
});

describe('how you move', () => {
  it('speeds up smoothly to walking pace, and with Shift to running', () => {
    let f = standAt([3, 5], UP);
    const speeds: number[] = [];
    for (let i = 0; i < 30; i++) { f = moveFigure(ground, f, FORWARD, UP, 1 / 60); speeds.push(f.speed); }
    expect(speeds[0]).toBeGreaterThan(0);
    expect(speeds[0]).toBeLessThan(WALK.speed * 0.1);
    for (let i = 1; i < speeds.length; i++) expect(speeds[i]! - speeds[i - 1]!).toBeLessThan(THIRD.accel / 60 + 1e-6);
    expect(f.speed).toBeCloseTo(WALK.speed, 3);
    expect(f.anim).toBe('walk');
    const r = walk(f, { ...FORWARD, run: true }, UP, 0.5);
    expect(r.speed).toBeCloseTo(WALK.run, 3);
    expect(r.anim).toBe('run');
  });

  it('comes to a stop within a step, and then nothing moves any more', () => {
    const f = walk(standAt([3, 5], UP), FORWARD, UP, 1);
    let g = f, frames = 0;
    while (!standsStill(g) && frames < 100) { g = moveFigure(ground, g, STILL, UP, 1 / 60); frames++; }
    expect(frames).toBeLessThan(15);
    expect(f.pos[1] - g.pos[1]).toBeGreaterThan(0.02);
    expect(f.pos[1] - g.pos[1]).toBeLessThan(0.15);
    expect(g.anim).toBe('idle');
    expect(moveFigure(ground, g, STILL, UP, 1 / 60)).toEqual(g);
  });

  it('walks the same way at any frame rate, turns and all', () => {
    const path = (fps: number | number[]) => {
      let f = standAt([2, 4], UP);
      f = walk(f, { forward: 1, right: 0 }, UP, 0.7, fps);
      f = walk(f, { forward: -0.6, right: 0.8, run: true }, 0.4, 0.8, fps);
      return walk(f, STILL, 0.4, 0.6, fps);
    };
    const sharp = path(480);
    for (const fps of [20, 30, 60, 144, [1 / 60, 1 / 24, 1 / 90, 0.08]]) {
      const f = path(fps);
      expect(Math.hypot(f.pos[0] - sharp.pos[0], f.pos[1] - sharp.pos[1])).toBeLessThan(0.02);
      expect(Math.abs(turnBetween(f.heading, sharp.heading))).toBeLessThan(0.01);
      const strides = f.phase - sharp.phase;
      expect(Math.abs(strides - Math.round(strides))).toBeLessThan(0.03); // 0.998 and 0.001 are next to each other
    }
  });

  it('turns towards the way it walks: sideways with A and D, round and towards you with S', () => {
    const at = (input: WalkInput, yaw: number) => walk(standAt([3, 3], yaw), input, yaw, 1).heading;
    expect(turnBetween(at({ forward: 0, right: -1 }, UP), LEFT)).toBeCloseTo(0, 2);
    expect(turnBetween(at({ forward: 0, right: 1 }, UP), RIGHT)).toBeCloseTo(0, 2);
    expect(Math.abs(turnBetween(at({ forward: -1, right: 0 }, UP), DOWN))).toBeCloseTo(0, 2);
    // Seen from the camera, not from the body: looking left, forward is to the left.
    expect(turnBetween(at(FORWARD, LEFT), LEFT)).toBeCloseTo(0, 2);
  });

  it('turns round before it walks back: it never slides backwards', () => {
    let f = standAt([3, 3], UP), went = 0;
    for (let i = 0; i < 90; i++) {
      const g = moveFigure(ground, f, { forward: -1, right: 0 }, UP, 1 / 60);
      const moved = [g.pos[0] - f.pos[0], g.pos[1] - f.pos[1]] as const;
      const faced = -Math.sin(g.heading) * moved[0] - Math.cos(g.heading) * moved[1];
      if (Math.hypot(...moved) > 1e-3) { expect(faced).toBeGreaterThan(-0.2 * Math.hypot(...moved)); went++; }
      if (i === 5) expect(g.anim).toBe('turn');
      f = g;
    }
    expect(went).toBeGreaterThan(50);
    expect(f.pos[1]).toBeGreaterThan(3.9);
    expect(f.speed).toBeCloseTo(WALK.speed, 3);
  });

  it('a stick pushed half way walks at half speed', () => {
    expect(walk(standAt([3, 5], UP), { forward: 0.5, right: 0 }, UP, 1).speed).toBeCloseTo(WALK.speed / 2, 3);
  });

  it('a turning key turns the body on the spot, and it stops turning soon after', () => {
    let yaw = 0, f = standAt([3, 3], 0);
    for (let i = 0; i < 40; i++) { yaw += WALK.turn / 60; f = moveFigure(ground, f, { ...STILL, turn: 1 }, yaw, 1 / 60); }
    expect(f.anim).toBe('turn');
    expect(f.pos).toEqual([3, 3]);
    expect(f.phase).toBeGreaterThan(0.2);
    expect(turnBetween(f.heading, yaw)).toBeGreaterThan(0);
    for (let i = 0; i < 80; i++) f = moveFigure(ground, f, STILL, yaw, 1 / 60);
    expect(standsStill(f)).toBe(true);
    expect(f.heading).toBeCloseTo(yaw, 6);
    // Only looking round (the mouse) turns the camera, not the body.
    expect(moveFigure(ground, f, STILL, yaw + 2, 1 / 60).heading).toBeCloseTo(yaw, 6);
  });

  it('a wall stops you where it stops a step, and the legs stop with you', () => {
    const f = walk(standAt([3, 1], UP), FORWARD, UP, 2);
    expect(f.pos[1]).toBeCloseTo(0.1 + WALK.radius, 3);
    expect(f.speed).toBeLessThan(0.02);
    expect(f.anim).toBe('idle');
    const phase = f.phase;
    expect(walk(f, FORWARD, UP, 1).phase).toBeCloseTo(phase, 2);
    // Off again at once: no speed is left over from pushing.
    expect(walk(f, { forward: -1, right: 0 }, UP, 1).pos[1]).toBeGreaterThan(0.9);
  });

  it('slides along a wall, at the speed that gets it on', () => {
    const f = walk(standAt([1, 0.4], UP), { forward: 1, right: 1 }, UP, 1.5);
    expect(f.pos[1]).toBeCloseTo(0.1 + WALK.radius, 2);
    expect(f.pos[0]).toBeGreaterThan(2);
    expect(f.speed).toBeCloseTo(WALK.speed * Math.SQRT1_2, 1);
  });

  it('along a wall the body turns the way it goes, not into the wall; let go, it stays turned that way', () => {
    // Slanting into the top wall, to the right along it and to the left; and round the end of a sofa.
    for (const [right, way] of [[1, RIGHT], [-1, LEFT]] as const) {
      const f = walk(standAt([3, 0.4], UP), { forward: 1, right }, UP, 1);
      expect(turnBetween(f.heading, way)).toBeCloseTo(0, 1);
      expect(walk(f, STILL, UP, 1).heading).toBeCloseTo(f.want, 6);
    }
    expect(moveFigure(ground, standAt([3, 0.1 + WALK.radius], UP), { forward: 1, right: 1 }, UP, 1 / 60, true).heading).toBeCloseTo(RIGHT, 6);
    // Away from the wall again it goes, and faces, where you push.
    expect(turnBetween(walk(standAt([3, 0.4], RIGHT), { forward: -1, right: 1 }, UP, 1).heading, -Math.PI * 0.75)).toBeCloseTo(0, 1);
  });

  it('pressed almost straight at a wall it stands and faces it: it never creeps along in slow motion', () => {
    const deg = Math.PI / 180;
    for (const fps of [20, 60, 120]) for (const yaw of [0, 2 * deg, -5 * deg]) {
      const f = walk(standAt([3, 1], yaw), FORWARD, yaw, 2, fps), g = walk(f, FORWARD, yaw, 2, fps);
      expect(f.pos[1]).toBeCloseTo(0.1 + WALK.radius, 3);
      expect(Math.abs(g.pos[0] - f.pos[0])).toBeLessThan(0.002);
      expect(g.anim).toBe('idle');
      expect(g.phase).toBeCloseTo(f.phase, 2);
      expect(turnBetween(g.heading, yaw)).toBeCloseTo(0, 2);
    }
    // A little more slanting it does get on, at a pace that looks like walking.
    const f = walk(standAt([3, 0.4], UP), FORWARD, -15 * deg, 1), g = walk(f, FORWARD, -15 * deg, 1);
    expect(g.pos[0] - f.pos[0]).toBeGreaterThan(0.3);
    expect(g.anim).toBe('walk');
  });

  it('gets round a door post it is not dead on', () => {
    for (const off of [0.05, 0.12, 0.2]) for (const post of [3 - 0.45 + off, 3 + 0.45 - off]) {
      expect(walk(standAt([5, post], RIGHT), FORWARD, RIGHT, 2.5).pos[0]).toBeGreaterThan(6.8);
    }
  });

  it('walks through a door, never through a wall, whatever the frame time', () => {
    for (const dt of [1 / 60, 0.1, 5]) {
      const frames = Math.ceil(1.5 / Math.min(dt, 0.1));
      let f = standAt([5, 3], RIGHT);
      for (let i = 0; i < frames; i++) f = moveFigure(ground, f, { ...FORWARD, run: true }, RIGHT, dt);
      expect(f.pos[0]).toBeGreaterThan(6.4);
      let g = standAt([5, 1], RIGHT);
      for (let i = 0; i < frames; i++) g = moveFigure(ground, g, { ...FORWARD, run: true }, RIGHT, dt);
      expect(g.pos[0]).toBeCloseTo(6 - 0.05 - WALK.radius, 2);
      expect(isFree(ground, g.pos)).toBe(true);
    }
  });

  it('moves the legs by the ground it covers', () => {
    for (const [run, speed] of [[false, WALK.speed], [true, WALK.run]] as const) {
      const f = walk(standAt([3, 5.5], UP), { ...FORWARD, run }, UP, 0.6);
      const g = walk(f, { ...FORWARD, run }, UP, 0.5);
      const strides = (f.pos[1] - g.pos[1]) / strideLength(speed);
      expect((g.phase - f.phase + 1) % 1).toBeCloseTo(strides % 1, 2);
    }
    expect(strideLength(1.4)).toBeCloseTo(1.4);
    expect(strideLength(2.8)).toBeCloseTo(2.1);
    expect(strideLength(0)).toBeGreaterThan(0.5);
  });

  it('Reduce Motion: full speed and turned at once, and it stops at once', () => {
    let f = moveFigure(ground, standAt([3, 5], DOWN), FORWARD, UP, 1 / 60, true);
    expect(f.speed).toBeCloseTo(WALK.speed, 6);
    expect(f.heading).toBeCloseTo(0, 6);
    f = moveFigure(ground, f, STILL, UP, 1 / 60, true);
    expect(standsStill(f)).toBe(true);
    expect(f.speed).toBe(0);
  });

  it('broken input stands still', () => {
    const f = moveFigure(ground, standAt([3, 3], 0), { forward: NaN, right: Infinity }, 0, 1 / 60);
    expect(f.pos).toEqual([3, 3]);
    expect(moveFigure(ground, f, FORWARD, 0, -1).pos).toEqual([3, 3]);
  });
});

describe('what the body does', () => {
  it('idle, walk, run, turn, each holding on a little so it never flickers', () => {
    expect(animOf('idle', 0, 0)).toBe('idle');
    expect(animOf('idle', 0.1, 0)).toBe('idle');
    expect(animOf('walk', 0.1, 0)).toBe('walk');
    expect(animOf('walk', 2.1, 0)).toBe('walk');
    expect(animOf('run', 2.1, 0)).toBe('run');
    expect(animOf('walk', 2.8, 5)).toBe('run');
    expect(animOf('idle', 0, 0.4)).toBe('idle');
    expect(animOf('turn', 0, -0.4)).toBe('turn');
    expect(animOf('idle', 0, -1)).toBe('turn');
    expect(animOf('run', 0, 0)).toBe('idle');
  });

  it('the head looks where you look, as far as a neck goes, and straight ahead when that is behind it', () => {
    expect(headLook(1, 1.5, 0).yaw).toBeCloseTo(0.5);
    expect(headLook(0, 1.6, 0).yaw).toBeCloseTo((65 * Math.PI) / 180);
    expect(headLook(0, -1.6, 0).yaw).toBeCloseTo((-65 * Math.PI) / 180);
    expect(headLook(0, Math.PI, 1)).toEqual({ yaw: 0, pitch: 0 });
    expect(headLook(0, 0, 0.5).pitch).toBeCloseTo(0.35);
    expect(headLook(0, 0, -1.4).pitch).toBeCloseTo((-35 * Math.PI) / 180);
  });
});

describe('what is in the camera’s way', () => {
  it('walls with their doors cut out and the wall over a door left in; a window blocks', () => {
    // 4 outer walls (the window's too), the middle wall in two pieces and the one over its door.
    expect(world.solid).toHaveLength(7);
    const over = world.solid.find((b) => b.y0 > 0)!;
    expect([over.y0, over.y1]).toEqual([2.1, 2.5]);
    expect(over.hw * 2).toBeCloseTo(0.9);
    expect(world.top).toBe(2.5);
  });

  it('furniture up to its own height, the cupboard over a counter, and the lamps that could hide you', () => {
    const w = cameraWorld(twoRooms({
      furniture: [
        { id: 's', kind: 'sofa', roomId: 'a', position: [2, 0, 3] },
        { id: 'c', kind: 'counter', roomId: 'a', position: [3, 0, 0.41], rotation: 0 },
        { id: 't', kind: 'tv', roomId: 'a', position: [2, 1.25, 0.2] },
        { id: 'x', kind: 'plant', roomId: 'a', position: [NaN, 0, 1] },
      ],
      fixtures: [
        { id: 'f', kind: 'floor_lamp', roomId: 'a', position: [1, 0, 1] },
        { id: 'p', kind: 'pendant', roomId: 'a', position: [3, 1.7, 3] },
        { id: 'k', kind: 'ceiling', roomId: 'a', position: [2, 2.45, 2] },
      ],
    }));
    const [sofa, counter, cupboard, tv, floorLamp, pole, pendant] = w.solid.slice(7);
    expect(w.solid).toHaveLength(14); // the small lamp up at the ceiling is in nobody's way
    expect([sofa!.y0, sofa!.y1]).toEqual([0, 0.8]);
    expect([counter!.y0, counter!.y1]).toEqual([0, 0.9]);
    expect(cupboard!.y0).toBe(1.5);
    expect(cupboard!.c[1] - cupboard!.hd).toBeCloseTo(counter!.c[1] - counter!.hd); // both against the wall
    expect([tv!.y0, tv!.y1]).toEqual([0.85, 1.65]); // it hangs round its middle
    expect(floorLamp!.y0).toBeCloseTo(1.3);
    expect([pole!.y0, pole!.y1, pole!.round! * 2]).toEqual([0, 1.3, 0.036]); // thin, but a black bar close by the camera
    expect(pendant!.c).toEqual([3, 3]);
  });

  it('broken walls and a home without walls leave a camera that still works', () => {
    const w = cameraWorld(twoRooms({ walls: [{ a: [NaN, 0], b: [1, 1] }, { a: [2, 2], b: [2, 2] }] }));
    expect(w.solid).toHaveLength(0);
    expect(settled([3, 3], 0, -0.6, DESKTOP, w, walkWorld(twoRooms({ walls: [] }))).arm).toBe(THIRD.arm);
    // Walls lower than you: no ceiling either.
    const low = twoRooms({ walls: twoRooms().walls.map((x) => ({ ...x, height: 1.1 })) });
    expect(settled([3, 5], UP, -0.6, DESKTOP, cameraWorld(low), walkWorld(low)).arm).toBe(THIRD.arm);
  });
});

describe('the camera behind you', () => {
  it('in the open: a full arm behind you, past your right shoulder, looking where you look', () => {
    const me: Point = [3, 3];
    const r = settled(me, UP);
    expect(r.arm).toBe(THIRD.arm);
    expect(r.side).toBeCloseTo(shoulderFor(DESKTOP));
    expect(cameraAt(r, UP, 0)).toEqual([3 + r.side, WALK.eye, 3 + THIRD.arm]);
    // Turned to the left it swings round to your right.
    const [x, , z] = cameraAt(settled(me, LEFT), LEFT, 0);
    expect(x).toBeCloseTo(3 + THIRD.arm);
    expect(z).toBeCloseTo(3 - r.side);
    // Looking down it rises, looking up it sinks.
    expect(cameraAt(settled(me, UP, -0.3), UP, -0.3)[1]).toBeGreaterThan(WALK.eye + 0.3);
    expect(cameraAt(settled(me, UP, 0.3), UP, 0.3)[1]).toBeLessThan(WALK.eye - 0.3);
    expect(r.still && r.seen).toBe(true);
  });

  it('nearer to your shoulder on a tall phone', () => {
    expect(shoulderFor(PHONE)).toBeCloseTo(0.254, 2);
    expect(shoulderFor(DESKTOP)).toBe(0.4);
    expect(shoulderFor(NaN)).toBeCloseTo(0.34);
    expect(settled([3, 3], UP, 0, PHONE).side).toBeLessThan(settled([3, 3], UP).side);
  });

  it('comes in when a wall, the ceiling or tall furniture is behind you; looks over a sofa', () => {
    expect(settled([3, 4.5], UP).arm).toBeCloseTo(6 - 0.1 - THIRD.margin - 4.5, 3); // the wall
    const down = settled([3, 3], UP, -1); // looking down: up under the ceiling
    expect(cameraAt(down, UP, -1)[1]).toBeCloseTo(2.5 - THIRD.margin, 3);
    const up = settled([3, 3], UP, 1.2); // looking up: down behind you, not into the floor
    expect(cameraAt(up, UP, 1.2)[1]).toBeCloseTo(THIRD.low, 3);
    const w = cameraWorld(twoRooms({ furniture: [
      { id: 'w', kind: 'wardrobe', roomId: 'a', position: [1.5, 0, 4] },
      { id: 's', kind: 'sofa', roomId: 'a', position: [4.5, 0, 4] },
    ] }));
    expect(settled([1.5, 3], UP, 0, DESKTOP, w).arm).toBeCloseTo(4 - 0.3 - THIRD.margin - 3, 3);
    expect(settled([4.5, 3], UP, 0, DESKTOP, w).arm).toBe(THIRD.arm);
  });

  it('through a door it stays in the room behind you, under the wall over it', () => {
    const inDoor = settled([6, 3], RIGHT, -0.14);
    expect(inDoor.arm).toBeGreaterThan(1.8);
    expect(cameraAt(inDoor, RIGHT, -0.14)[0]).toBeLessThan(4.3);
    expect(Math.abs(inDoor.side)).toBeGreaterThan(0.1);
    // A step past it, it looks after you through the door, closer behind your back than in the open.
    const past = settled([7, 3], RIGHT, -0.14);
    expect(past.arm).toBeGreaterThan(1.8);
    expect(Math.abs(past.side)).toBeLessThan(0.26);
    expect(Math.abs(past.side)).toBeGreaterThan(0.1);
  });

  it('keeps you in sight: it never looks past the end of a wall that hides you', () => {
    // Your back to the wall beside the door, the door on your left: there is room for the camera there, not for you.
    const me: Point = [6.4, 3.6];
    const r = settled(me, RIGHT, -0.14);
    expect(r.arm).toBeLessThan(0.5);
    expect(clearLine(world, me, cameraAt(r, RIGHT, -0.14))).toBe(true);
  });

  it('a thin wall that ends behind you never stands between the camera and you, not even one that fits between its line and yours', () => {
    // As thick as an inner wall, along the way you look, anywhere from your own line to past the dot's.
    for (const x of [3.1, 3.15, 3.2, 3.25, 3.3, 3.4, 2.8]) for (const pitch of [THIRD.pitch, 0, 0.35]) for (const turn of [-0.1, 0, 0.1]) {
      const by = twoRooms({ walls: [...twoRooms().walls, { a: [x, 3.5], b: [x, 5.9], thickness: 0.1 }] }), w = cameraWorld(by), g = walkWorld(by);
      const r = settled([3, 3], UP + turn, pitch, DESKTOP, w, g);
      expect(clearLine(w, [3, 3], cameraAt(r, UP + turn, pitch)), `wall at ${x}, looking ${pitch} up and ${turn} round`).toBe(true);
      expect(r.arm).toBeGreaterThan(0.3);
    }
  });

  it('with your back to a wall you look with your own eyes, and your figure is not in the way', () => {
    const me: Point = [3, 6 - 0.1 - WALK.radius];
    const r = settled(me, UP);
    expect(r.arm).toBeCloseTo(WALK.radius - THIRD.margin, 3); // as far back as the wall lets it: a hand's width
    expect(Math.abs(r.side)).toBeLessThan(0.06);
    expect(r.seen).toBe(false);
    expect(settled([3, 4.5], UP).seen).toBe(true);
  });

  it('changes over to the left shoulder along a wall on your right, and stays there without flickering', () => {
    const me: Point = [6 - 0.05 - WALK.radius, 4];
    const r = settled(me, UP);
    expect(r.side).toBeCloseTo(-0.4);
    expect(r.arm).toBeGreaterThan(1.5);
    // Out in the open it keeps the shoulder it has: both are as good.
    expect(settled([3, 3], UP, 0, DESKTOP, world, ground, r).side).toBeCloseTo(-0.4);
    // Back over the right one when the left is worse.
    expect(settled([0.1 + WALK.radius, 4], UP, 0, DESKTOP, world, ground, r).side).toBeCloseTo(0.4);
    // Walking on along the wall it changes over once, smoothly.
    let g = settled([3, 5], UP), changes = 0, last = 1;
    for (let i = 0; i < 240; i++) {
      const x = Math.min(me[0], 3 + i * 0.0233);
      const n = moveRig(world, ground, g, [x, 5 - i * 0.01], UP, 0, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 });
      expect(Math.abs(n.side - g.side)).toBeLessThan(0.05);
      if (Math.sign(n.side) !== last) { changes++; last = Math.sign(n.side); }
      g = n;
    }
    expect(changes).toBe(1);
  });

  it('is never in a wall, a cupboard, the ceiling or a lamp, and nothing solid stands between: anywhere in the demo home', () => {
    const layout = demo as unknown as HomeLayout;
    const w = cameraWorld(layout), g = walkWorld(layout);
    let spots = 0, full = 0;
    for (let x = -5; x < 5.2; x += 0.35) {
      for (let z = -3.7; z < 3.8; z += 0.35) {
        if (!isFree(g, [x, z])) continue;
        spots++;
        for (let k = 0; k < 12; k++) {
          const yaw = (k / 12) * Math.PI * 2 + 0.1;
          for (const pitch of [-1.3, -0.5, -0.14, 0.4, 1.3]) {
            const aspect = [DESKTOP, PHONE, 21 / 9][k % 3]!;
            const r = settled([x, z], yaw, pitch, aspect, w, g);
            const cam = cameraAt(r, yaw, pitch);
            const where = `at ${x.toFixed(2)}, ${z.toFixed(2)} yaw ${yaw.toFixed(2)} pitch ${pitch}`;
            // Where you already stand nearer to something than the margin (a lamp), hardly nearer than that.
            expect(w.solid.some((b) => touches(b, cam, THIRD.margin - 0.016)), where).toBe(false);
            // The picture's own corners are nearer to things than the camera is: they never cut into one.
            const up = Math.tan((r.lens * Math.PI) / 360), corner = THIRD.near * Math.hypot(1, up, up * aspect);
            expect(w.solid.some((b) => touches(b, cam, corner)), where).toBe(false);
            expect(cam[1], where).toBeLessThan(w.top - THIRD.margin + 1e-6);
            expect(cam[1], where).toBeGreaterThan(THIRD.low - 1e-6);
            expect(clearLine(w, [x, z], cam), where).toBe(true);
            if (pitch === -0.14 && r.arm > 1) full++;
          }
        }
      }
    }
    expect(spots).toBeGreaterThan(150);
    expect(full / (spots * 12)).toBeGreaterThan(0.5); // and mostly there is room to see yourself, even in the corners
  }, 60_000);

  it('comes in fast and goes out slowly', () => {
    // A door post swings in behind you, then out again.
    const near: Point = [3, 5], open: Point = [3, 3];
    const time = (from: Rig, me: Point) => {
      let r = { ...from, eye: me }, t = 0;
      const start = r.arm, end = settled(me, UP).arm;
      while (Math.abs(r.arm - end) > Math.abs(start - end) * 0.1 && t < 5) {
        r = moveRig(world, ground, r, me, UP, 0, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 });
        t += 1 / 60;
      }
      return t;
    };
    // Something in the way at once: there in the same frame.
    expect(time(settled(open, UP), near)).toBeLessThan(0.05);
    const out = time(settled(near, UP), open);
    expect(out).toBeGreaterThan(0.5);
    expect(out).toBeLessThan(1.4);
  });

  it('turning with the keys, it comes in before a tall cupboard is in the way: no jump', () => {
    const furniture = [{ id: 'w', kind: 'wardrobe', roomId: 'a', position: [1.2, 0, 4.2] as Vec3, size: [0.6, 2.1, 0.6] as Vec3 }];
    const w = cameraWorld(twoRooms({ furniture })), g = walkWorld(twoRooms({ furniture }));
    const me: Point = [3, 3];
    const turn = (dt: number) => {
      let r = settled(me, 0.4, 0, DESKTOP, w, g), yaw = 0.4, big = 0, least: number = THIRD.arm;
      while (yaw > -1) {
        yaw -= WALK.turn * dt;
        const n = moveRig(w, g, r, me, yaw, 0, { camera: 'third', aspect: DESKTOP, dt });
        big = Math.max(big, r.arm - n.arm);
        least = Math.min(least, n.arm);
        r = n;
      }
      return { big, least };
    };
    for (const fps of [30, 60, 120]) {
      const { big, least } = turn(1 / fps);
      expect(least).toBeLessThan(1.75); // it did have to come in, half a metre
      expect(big).toBeLessThan(5 / fps); // and took its time: 8 cm a frame at 60 frames a second
    }
  });

  it('turning with the mouse, it comes in for a cupboard over the frames there are, evenly: not all at once when it is there', () => {
    const furniture = [{ id: 'w', kind: 'wardrobe', roomId: 'a', position: [3, 0, 4.4] as Vec3, size: [0.6, 2.1, 0.6] as Vec3 }];
    const w = cameraWorld(twoRooms({ furniture })), g = walkWorld(twoRooms({ furniture }));
    const me: Point = [3, 3], from = 1.3;
    for (const [speed, most] of [[3, 0.2], [6, 0.32]] as const) {
      // A hand gets up to speed in a tenth of a second, then turns on past the cupboard.
      const dt = 1 / 60, steps: number[] = [];
      let r = settled(me, from, 0, DESKTOP, w, g), yaw = from, least: number = THIRD.arm;
      for (let t = 0; yaw > -0.3; t += dt) {
        yaw -= speed * Math.min(1, (t + dt) / 0.1) * dt;
        const n = moveRig(w, g, r, me, yaw, 0, { camera: 'third', aspect: DESKTOP, dt });
        steps.push(r.arm - n.arm);
        least = Math.min(least, n.arm);
        r = n;
      }
      expect(least).toBeLessThan(1.05); // it had to come in, more than a metre
      expect(Math.max(...steps)).toBeLessThan(most);
    }
  });

  it('looks over a thing behind you at all of your back, not just at your head, and a low one is not in its way', () => {
    const behind = (h: number, far: number): CameraWorld => ({ solid: [{ c: [0, far + 0.2], hw: 1, hd: 0.2, cos: 1, sin: 0, y0: 0, y1: h }], top: Infinity });
    const empty = walkWorld(twoRooms({ walls: [] }));
    let over = 0;
    for (let h = 0.5; h < 2; h += 0.1) for (let far = 0.45; far < 2; far += 0.1) {
      const w = behind(h, far), r = settled([0, 0], UP, THIRD.pitch, DESKTOP, w, empty), cam = cameraAt(r, UP, THIRD.pitch);
      const where = `${h.toFixed(1)} m high, ${far.toFixed(2)} m behind you`;
      for (const at of [1.2, 1.4, WALK.eye]) for (const side of [-0.2, 0, 0.2]) expect(clearLine(w, [side, 0], cam, at), where).toBe(true);
      if (r.arm === THIRD.arm) over++;
      if (h < 1.2) expect(r.arm, where).toBe(THIRD.arm);
    }
    expect(over).toBeGreaterThan(100); // it does look over things
  });

  it('passes a corner and a round lamp by their true distance: not held up by the square round them', () => {
    const post: Block = { c: [0, 0], hw: 0.1, hd: 1, cos: 1, sin: 0, y0: 0, y1: 2.5 }, shade: Block = { c: [0, 0], hw: 0.2, hd: 0.2, cos: 1, sin: 0, y0: 1.4, y1: 1.8, round: 0.2 };
    const k = Math.SQRT1_2;
    /** The line back that goes by, `gap` metres from the post's corner or the lamp's shade, starting a metre before it. */
    const byPost = (gap: number) => armAt({ solid: [post], top: Infinity }, [0.1 + k * (gap + 1), 1 + k * (gap - 1)], 0, -Math.PI / 4, 0);
    const byLamp = (gap: number) => armAt({ solid: [shade], top: Infinity }, [k * (0.2 + gap - 1), -k * (0.2 + gap + 1)], 0, Math.PI / 4, 0);
    for (const by of [byPost, byLamp]) {
      expect(by(THIRD.margin + 0.02)).toBe(THIRD.arm);
      expect(by(THIRD.margin - 0.01)).toBeLessThan(1);
    }
    // Right beside a corner already, a line that only grazes it is free; one that goes at it is not.
    const beside = (yaw: number) => armAt({ solid: [post], top: Infinity }, [0.1 + 0.15, 1.05], 0, yaw, 0);
    expect(beside(-0.05)).toBe(THIRD.arm);
    expect(beside(Math.PI + 0.4)).toBeLessThan(0.1);
  });

  /** Walks from point to point through the demo home, the mouse turning at most `speed` radians a second (up to speed in a tenth of one): how the camera went. */
  function stroll(way: Point[], speed: number, aspect: number, run = false) {
    const layout = demo as unknown as HomeLayout, w = cameraWorld(layout), g = walkWorld(layout), dt = 1 / 60;
    const towards = (a: Point, b: Point) => Math.atan2(a[0] - b[0], a[1] - b[1]);
    let f = standAt(way[0]!, towards(way[0]!, way[1]!)), yaw = f.heading, spin = 0, frames = 0;
    let r = settled(f.pos, yaw, THIRD.pitch, aspect, w, g);
    const went = { least: r.arm, in: 0, aside: 0 };
    for (const to of way.slice(1)) while (Math.hypot(to[0] - f.pos[0], to[1] - f.pos[1]) > 0.12) {
      if (++frames > 2400) throw new Error(`stuck on the way to ${to}`);
      const off = turnBetween(yaw, towards(f.pos, to)), want = Math.max(-speed, Math.min(speed, off / dt));
      spin += Math.max(-speed * 10 * dt, Math.min(speed * 10 * dt, want - spin));
      yaw += spin * dt;
      f = moveFigure(g, f, { forward: Math.cos(off - spin * dt), right: -Math.sin(off - spin * dt), run }, yaw, dt);
      const n = moveRig(w, g, r, f.pos, yaw, THIRD.pitch, { camera: 'third', aspect, dt });
      went.in = Math.max(went.in, r.arm - n.arm);
      went.aside = Math.max(went.aside, Math.abs(n.side - r.side));
      went.least = Math.min(went.least, n.arm);
      r = n;
    }
    return went;
  }

  it('turning on the spot by the end of a wall or a door post, slowly or quickly, it moves aside and in over many frames, never in one', () => {
    // The end of a wall right beside you, and one right behind you: a small turn puts it in the camera's way.
    const by = twoRooms({ walls: [...twoRooms().walls, { a: [3, 3], b: [3, 5.8], thickness: 0.1 }] }), w = cameraWorld(by), g = walkWorld(by);
    for (const me of [[2.76, 2.8], [3.02, 2.6], [3.2, 2.7], [5.6, 2.8]] as Point[]) for (const spin of [0.6, 0.8, 1.5, -0.8, -1.5]) {
      expect(isFree(g, me), String(me)).toBe(true);
      let yaw = 0, r = settled(me, 0, THIRD.pitch, DESKTOP, w, g), least = 9, most = 0;
      // All the way round and a little more. What is right beside its way as you start to turn, nobody could see coming.
      for (let i = 0; Math.abs(yaw) < 7.2; i++) {
        yaw += (spin * Math.min(1, i / 9)) / 60;
        const n = moveRig(w, g, r, me, yaw, THIRD.pitch, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 });
        expect(Math.abs(n.side - r.side), `aside at ${me}, looking ${yaw.toFixed(2)}, turning ${spin}`).toBeLessThan(0.07);
        if (i > 30) expect(r.arm - n.arm, `in at ${me}, looking ${yaw.toFixed(2)}, turning ${spin}`).toBeLessThan(0.14);
        least = Math.min(least, n.arm);
        most = Math.max(most, n.arm);
        r = n;
      }
      expect(most - least).toBeGreaterThan(1); // it did have to come in and go out again
    }
  });

  it('straight through a narrow door it is behind your head before the frame is beside you: it hops neither aside nor in', () => {
    // In and out of the bathroom (a door of 0.8 m), a little off its middle.
    for (const x of [2.72, 2.8, 2.88]) for (const aspect of [DESKTOP, PHONE]) for (const run of [false, true]) {
      for (const way of [[[x, 2.2], [x, 0.2]], [[x, -0.2], [x, 1.9]]] as Point[][]) {
        const went = stroll(way, 3, aspect, run);
        expect(went.in).toBeLessThan(0.2);
        expect(went.aside).toBeLessThan(0.06);
      }
    }
  });

  it('out of one door and at once through the next: changing shoulder it does not run into the post of the first', () => {
    const layout = demo as unknown as HomeLayout, w = cameraWorld(layout), g = walkWorld(layout), dt = 1 / 60;
    for (const aspect of [DESKTOP, PHONE]) for (let degrees = 3; degrees <= 15; degrees++) {
      const yaw = (degrees * Math.PI) / 180;
      let f = standAt([2.71, 1.01], yaw), r = settled(f.pos, yaw, THIRD.pitch, aspect, w, g), most = 0;
      for (let i = 0; i < 90; i++) {
        f = moveFigure(g, f, FORWARD, yaw, dt);
        const n = moveRig(w, g, r, f.pos, yaw, THIRD.pitch, { camera: 'third', aspect, dt });
        most = Math.max(most, r.arm - n.arm);
        r = n;
      }
      expect(most, `${degrees} degrees to the left`).toBeLessThan(0.3);
    }
  });

  it('through the doors of a home, slanting and round corners: you stay in the picture, never on past your face, in even steps', () => {
    const ways: Point[][] = [
      [[-0.4, -0.9], [0.2, 0.1], [2.8, 0.1], [2.8, 2.2], [2.8, 0.1], [0.1, 0.1], [-0.1, 0], [-0.1, 1.5], [0.6, 2.2]],
      [[-1.05, -0.6], [0.3, 0.1], [2.2, 0.2], [2.75, 0.6], [2.9, 2]],
      [[2.9, 2], [2.8, 0.2], [2.2, -0.4], [1.4, -1], [2.2, -0.4], [2.7, 0.2]],
    ];
    for (const way of ways) for (const aspect of [DESKTOP, PHONE]) for (const speed of [WALK.turn, 3, 6]) {
      const went = stroll(way, speed, aspect);
      expect(went.least).toBeGreaterThan(0.25);
      expect(went.in).toBeLessThan(0.5);
    }
  });

  it('at no moment goes through a wall, however fast you spin and whatever the frame rate', () => {
    for (const dt of [1 / 120, 1 / 60, 1 / 10, 0.5]) {
      let f = standAt([5.2, 2.6], 0), yaw = 0, r = settled(f.pos, yaw);
      for (let i = 0; i < 240; i++) {
        yaw += 0.35 * Math.sin(i / 9);
        f = moveFigure(ground, f, { forward: 1, right: Math.sin(i / 20), run: i % 80 > 40 }, yaw, dt);
        r = moveRig(world, ground, r, f.pos, yaw, 0.3 * Math.sin(i / 13), { camera: 'third', aspect: DESKTOP, dt });
        const cam = cameraAt(r, yaw, 0.3 * Math.sin(i / 13));
        expect(world.solid.some((b) => touches(b, cam, THIRD.margin - 0.01))).toBe(false);
        expect(clearLine(world, f.pos, cam)).toBe(true);
      }
    }
  });

  it('swings after you a little while you walk, and is still soon after you stop', () => {
    let f = standAt([3, 5], UP), r = settled([3, 3.5], UP);
    r = settled(f.pos, UP);
    for (let i = 0; i < 60; i++) {
      f = moveFigure(ground, f, FORWARD, UP, 1 / 60);
      r = moveRig(world, ground, r, f.pos, UP, 0, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 });
    }
    expect(r.eye[1] - f.pos[1]).toBeGreaterThan(0.1);
    expect(r.eye[1] - f.pos[1]).toBeLessThan(0.3);
    expect(r.still).toBe(false);
    let frames = 0;
    while (!(r.still && standsStill(f)) && frames < 400) {
      f = moveFigure(ground, f, STILL, UP, 1 / 60);
      r = moveRig(world, ground, r, f.pos, UP, 0, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 });
      frames++;
    }
    expect(frames).toBeLessThan(160);
    const after = moveRig(world, ground, r, f.pos, UP, 0, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 });
    expect(after).toEqual(r);
  });

  describe('with Reduce Motion', () => {
    const home = demo as unknown as HomeLayout, w = cameraWorld(home), g = walkWorld(home);
    const on = (r: Rig, me: Point, yaw: number, dt = 1 / 60) => moveRig(w, g, r, me, yaw, THIRD.pitch, { camera: 'third', aspect: DESKTOP, dt, calm: true });
    /** Free places by furniture, a wall's end and doors. */
    const SPOTS: Point[] = [[-3, -0.2], [0.5, -0.9], [1, 0.1], [-3, 1.15], [2.2, 0.1]];

    it('turning and walking it comes in and goes out as softly as ever, on every frame: it does not flicker by the furniture and the doors', () => {
      let turned = 0;
      for (const me of SPOTS) for (const spin of [0.8, -1.5]) {
        expect(isFree(g, me), String(me)).toBe(true);
        // Starting to turn as a key does: over a tenth of a second.
        let yaw = 0, r = settled(me, 0, THIRD.pitch, DESKTOP, w, g);
        for (let i = 0; i < 480; i++) {
          yaw += (spin * Math.min(1, i / 6)) / 60;
          const n = on(r, me, yaw);
          expect(Math.abs(n.side - r.side), `aside at ${me}, ${yaw.toFixed(2)}`).toBeLessThan(0.1);
          expect(Math.abs(n.arm - r.arm), `in or out at ${me}, ${yaw.toFixed(2)}`).toBeLessThan(0.3);
          turned = Math.max(turned, Math.abs(n.arm - r.arm));
          r = n;
        }
      }
      expect(turned).toBeGreaterThan(0.02);
    });

    it('goes with you without swinging after you, and stops when you stop: it never moves on by itself', () => {
      let stayed = 0, cut = 0;
      for (const me of SPOTS) for (let k = 0; k < 12; k++) {
        const yaw = (k / 12) * 2 * Math.PI + 0.1, go: WalkInput = { forward: 1, right: 0 };
        let f = standAt(me, yaw), r = settled(me, yaw, THIRD.pitch, DESKTOP, w, g);
        for (let i = 0; i < 35; i++) { f = moveFigure(g, f, go, yaw, 1 / 60, true); r = on(r, f.pos, yaw); expect(r.eye).toEqual(f.pos); }
        // Let go: at rest within a tenth of a second, and before that no more than its last soft move, or one cut.
        const last = r, cuts: number[] = [];
        for (let i = 0; i < 6; i++) { const n = on(r, f.pos, yaw); if (Math.abs(n.arm - r.arm) > 0.12 || Math.abs(n.side - r.side) > 0.12) cuts.push(i); r = n; }
        expect(r.still).toBe(true);
        expect(on(r, f.pos, yaw)).toEqual({ ...r, rest: expect.any(Number) });
        expect(cuts.length).toBeLessThan(2);
        // Where it rests is good: about as far back as it can be, and as far beside you.
        const best = settled(f.pos, yaw, THIRD.pitch, DESKTOP, w, g, r);
        expect(r.arm).toBeGreaterThan(best.arm * 0.59);
        expect(Math.abs(r.side - best.side)).toBeLessThan(0.16);
        if (cuts.length) cut++; else if (Math.abs(r.arm - best.arm) > 0.02 && r.arm >= last.arm) stayed++;
      }
      expect(stayed).toBeGreaterThan(0);
      expect(cut).toBeGreaterThan(0);
    });

    it('turning the phone, or a change of the plan, is one cut to its place', () => {
      let r = settled([3, 3.5], UP);
      const o = { camera: 'third', dt: 1 / 60, calm: true } as const;
      for (let i = 0; i < 10; i++) r = moveRig(world, ground, r, [3, 3.5], UP, 0, { ...o, aspect: DESKTOP });
      const tall = moveRig(world, ground, r, [3, 3.5], UP, 0, { ...o, aspect: PHONE });
      expect(tall).toMatchObject({ lens: lensFor(PHONE, THIRD.arm), side: shoulderFor(PHONE), still: true });
      const wall = cameraWorld(twoRooms({ walls: [...twoRooms().walls, { a: [0, 4.5], b: [6, 4.5], thickness: 0.1 }] }));
      expect(moveRig(wall, ground, tall, [3, 3.5], UP, 0, { ...o, aspect: PHONE })).toMatchObject({ arm: settled([3, 3.5], UP, 0, PHONE, wall).arm, still: true });
    });
  });

  it('moves the same way at any frame rate', () => {
    const run = (fps: number) => {
      let r = settled([3, 5], UP);
      for (let i = 0; i < fps * 0.5; i++) r = moveRig(world, ground, r, [3, 3], 0.2, 0, { camera: 'third', aspect: DESKTOP, dt: 1 / fps });
      return r;
    };
    const sharp = run(480);
    for (const fps of [20, 30, 60, 120]) {
      const r = run(fps);
      expect(Math.abs(r.arm - sharp.arm)).toBeLessThan(0.08);
      expect(Math.abs(r.side - sharp.side)).toBeLessThan(0.02);
      expect(Math.abs(r.eye[1] - sharp.eye[1])).toBeLessThan(0.001);
    }
  });

  it('goes to your own eyes for first person, exactly, and out of them again', () => {
    const me: Point = [3, 3];
    let r = settled(me, 0.7, -0.2), frames = 0;
    while (!r.still || r.arm) { r = moveRig(world, ground, r, me, 0.7, -0.2, { camera: 'first', aspect: DESKTOP, dt: 1 / 60 }); if (++frames > 200) break; }
    expect(frames).toBeLessThan(60);
    expect(cameraAt(r, 0.7, -0.2)).toEqual([3, WALK.eye, 3]);
    expect(r.seen).toBe(false);
    // Walking with your own eyes, the camera is never late.
    const on = moveRig(world, ground, r, [3.02, 3], 0.7, -0.2, { camera: 'first', aspect: DESKTOP, dt: 1 / 60 });
    expect(cameraAt(on, 0.7, -0.2)).toEqual([3.02, WALK.eye, 3]);
    expect(on.still).toBe(true);
    let out = on;
    for (let i = 0; i < 150; i++) out = moveRig(world, ground, out, me, 0.7, -0.2, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 });
    expect(out.arm).toBe(THIRD.arm);
    expect(out.seen).toBe(true);
  });

  it('changing over while you walk never jumps, either way', () => {
    let f = standAt([3, 5.5], UP), r = settled([3, 5.5], UP), cam = cameraAt(r, UP, 0);
    for (let i = 0; i < 160; i++) {
      f = moveFigure(ground, f, { ...FORWARD, run: true }, UP, 1 / 60);
      r = moveRig(world, ground, r, f.pos, UP, 0, { camera: i > 25 && i < 90 ? 'first' : 'third', aspect: DESKTOP, dt: 1 / 60 });
      const next = cameraAt(r, UP, 0);
      expect(Math.hypot(next[0] - cam[0], next[1] - cam[1], next[2] - cam[2])).toBeLessThan(0.32);
      cam = next;
      if (i === 80) expect(cam).toEqual([f.pos[0], WALK.eye, f.pos[1]]);
    }
  });

  it('comes in front of a lamp that would hide you, never looks into its shade, and looks past one further off', () => {
    const lamp = (x: number, z: number) => cameraWorld(twoRooms({ fixtures: [{ id: 'f', kind: 'floor_lamp', roomId: 'a', position: [x, 0, z] }] }));
    for (const at of [3, 3.6, 4.2]) { // right behind you, half way, and where the camera would be
      const w = lamp(3, at), r = settled([3, 2], UP, 0, DESKTOP, w), cam = cameraAt(r, UP, 0);
      expect(r.arm).toBeGreaterThan(0);
      expect(cam[2]).toBeLessThan(at - w.solid.at(-1)!.hd - 0.1);
    }
    expect(settled([3, 2], UP, 0, DESKTOP, lamp(1.8, 3.6)).arm).toBe(THIRD.arm);
  });
});

describe('the front door', () => {
  it('is shut for the camera too: with your back to it, it stays in the hall instead of filming the house from outside', () => {
    const layout = { ...(demo as unknown as HomeLayout), furniture: [], fixtures: [] }, w = cameraWorld(layout), g = walkWorld(layout);
    let near = 0;
    for (let z = 1.7; z < 2.55; z += 0.1) for (const x of [4.2, 4.5, 4.8]) for (const yaw of [1.2, Math.PI / 2, 1.9]) {
      const r = moveRig(w, g, ownEyes([x, z], yaw), [x, z], yaw, THIRD.pitch, { camera: 'third', aspect: DESKTOP, dt: 0, instant: true });
      const [ex] = cameraAt(r, yaw, THIRD.pitch);
      expect(ex, `${x},${z} ${yaw}`).toBeLessThan(5.1 - THIRD.margin + 1e-6);
      near = Math.max(near, ex);
    }
    expect(near).toBeGreaterThan(4.9);
    // The door to the bath is open to it as before.
    expect(cameraAt(moveRig(w, g, ownEyes([2.8, 0.5], 0), [2.8, 0.5], 0, THIRD.pitch, { camera: 'third', aspect: DESKTOP, dt: 0, instant: true }), 0, THIRD.pitch)[2]).toBeGreaterThan(2);
  });
});

describe('the way in and out', () => {
  const layout = demo as unknown as HomeLayout, w = cameraWorld(layout), g = walkWorld(layout);
  /** A place over the home at `az` round it, `polar` from straight above and `far` off, looking at its middle. */
  const over = (az: number, polar: number, far: number): [Vec3, Facing] =>
    [[far * Math.sin(polar) * Math.sin(az), far * Math.cos(polar), far * Math.sin(polar) * Math.cos(az)], [az, polar - Math.PI / 2]];
  const rigAt = (at: Point, yaw: number, pitch: number = THIRD.pitch, camera: 'third' | 'first' = 'third') =>
    moveRig(w, g, ownEyes(at, yaw), at, yaw, pitch, { camera, aspect: DESKTOP, dt: 0, instant: true });
  /** The camera behind you, or in your eyes. */
  const place = (at: Point, yaw: number, pitch: number, camera: 'third' | 'first' = 'third') => cameraAt(rigAt(at, yaw, pitch, camera), yaw, pitch);
  /** Where the engine lets you start, seen from behind. */
  const start = (room: string) => startSpot(g, room, null, (at, yaw) => rigAt(at, yaw).arm)!;
  /** What the camera is in at any of 400 places on the way. */
  const inside = (glide: ReturnType<typeof glideBetween>) => {
    const hit = new Set<Block>();
    for (let i = 0; i <= 400; i++) { const p = glideAt(glide, i / 400); for (const b of w.solid) if (touches(b, p)) hit.add(b); }
    return [...hit];
  };

  it('goes over the walls, the furniture and the lamps, never through: from every side of the home to every room', () => {
    for (const r of layout.rooms) for (const camera of ['third', 'first'] as const) {
      const s = camera === 'third' ? start(r.id) : startSpot(g, r.id)!, low = place(s.pos, s.yaw, THIRD.pitch, camera);
      for (let az = 0; az < 6.28; az += 0.4) for (const [polar, far] of [[0.4, 14], [0.9, 16], [1.2, 12], [0.7, 8]] as const) {
        const [high, look] = over(az, polar, far);
        expect(inside(glideBetween(w, low, [s.yaw, THIRD.pitch], high, look)), `${r.id} ${camera} from ${az.toFixed(1)}`).toEqual([]);
      }
    }
  });

  it('out from under what hangs over the camera first: a doorway, the kitchen’s cupboards', () => {
    for (const [at, yaw, pitch] of [[[1.23, -1.08], 0.33, -0.57], [[2.96, -2.15], 1.43, 0.13], [[1.67, -1.08], 0.21, -0.57]] as [Point, number, number][]) {
      const low = place(at, yaw, pitch), hangs = w.solid.filter((b) => b.y0 > low[1] && touches({ ...b, y0: 0 }, low, 0.07));
      expect(hangs).not.toHaveLength(0);
      for (let az = 0; az < 6.28; az += 0.3) {
        const [high, look] = over(az, 0.9, 15);
        expect(inside(glideBetween(w, low, [yaw, pitch], high, look)), `${at} to ${az.toFixed(1)}`).toEqual([]);
      }
    }
  });

  it('starts and ends exactly where it should, looking as it should, and with nothing in between it is the straight way', () => {
    for (const [yaw, pitch] of [[0, THIRD.pitch], [2, 1.1], [-2.5, -1.1]] as const) for (const az of [0, 1.5, 3]) {
      const low = place([-3, -0.1], yaw, pitch), [high, look] = over(az, 0.9, 15), glide = glideBetween(w, low, [yaw, pitch], high, look);
      for (const [u, at, way] of [[0, low, [yaw, pitch]], [1, high, look]] as const) {
        glideAt(glide, u).forEach((v, i) => expect(v).toBeCloseTo(at[i]!, 9));
        const [y, p] = glideLook(glide, u, 50);
        expect(turnBetween(y, way[0])).toBeCloseTo(0, 9);
        expect(p).toBeCloseTo(way[1], 9);
      }
    }
    const free = glideBetween({ solid: [], top: Infinity }, [0, 1.6, 0], [0, 0], [3, 9, 4], [0, 0]);
    for (const u of [0.2, 0.5, 0.8]) { const p = glideAt(free, u), k = p[0] / 3; expect(p[1]).toBeCloseTo(1.6 + 7.4 * k, 9); expect(p[2]).toBeCloseTo(4 * k, 9); }
  });

  it('coming down behind you it keeps you in the picture and turns evenly: it looks at you, not over you, and never flips over', () => {
    for (const r of layout.rooms) {
      const s = start(r.id), low = place(s.pos, s.yaw, THIRD.pitch);
      for (const from of [-0.6, 0, 0.6]) {
        const [high, look] = over(s.yaw + from, 0.9, 16), glide = glideBetween(w, low, [s.yaw, THIRD.pitch], high, look);
        for (let u = 0.9; u > 0; u -= 0.05) {
          const p = glideAt(glide, u), [yaw, pitch] = glideLook(glide, u, 50);
          // Your head, up and down in the picture: 1 is its edge.
          const f = backwards(yaw, pitch), d = [s.pos[0] - p[0], WALK.eye - p[1], s.pos[1] - p[2]], ahead = -(d[0]! * f[0] + d[1]! * f[1] + d[2]! * f[2]);
          const up = d[0]! * Math.sin(yaw) * Math.sin(pitch) + d[1]! * Math.cos(pitch) + d[2]! * Math.cos(yaw) * Math.sin(pitch);
          expect(ahead).toBeGreaterThan(0);
          expect(Math.abs(up / ahead) / Math.tan((25 * Math.PI) / 180), `${r.id} ${from} at ${u.toFixed(2)}`).toBeLessThan(1);
        }
      }
    }
    // From in front of you it passes right over your head: it looks down and up again, softly.
    for (let az = 0; az < 6.28; az += 0.4) {
      const low = place([-3, -0.1], 0, THIRD.pitch), [high, look] = over(az, 0.7, 14), glide = glideBetween(w, low, [0, THIRD.pitch], high, look);
      for (let u = 0; u < 1; u += 0.01) {
        const [, a] = glideLook(glide, u, 50), [, b] = glideLook(glide, u + 0.01, 50);
        expect(Math.abs(b - a)).toBeLessThan(0.05);
        expect(a).toBeGreaterThan(-1.1);
      }
    }
  });
});

describe('standing in the sun', () => {
  const w = twoRooms({ walls: [
    { a: [0, 0], b: [6, 0], thickness: 0.2, openings: [{ at: 3, width: 1, kind: 'window', sill: 0.9, head: 2.1 }] },
    { a: [6, 0], b: [6, 6], thickness: 0.2 }, { a: [6, 6], b: [0, 6], thickness: 0.2 }, { a: [0, 6], b: [0, 0], thickness: 0.2 },
  ] });
  const from = (x: number, y: number, z: number): Vec3 => { const n = Math.hypot(x, y, z); return [x / n, y / n, z / n]; };

  it('in the patch of light a window lets in, and nowhere else', () => {
    const low = from(0, 0.5, -1); // half as high as it is far: 0.9..2.1 m at the window is 0.4..1.6 m, 1 m in
    expect(inSun(w, [3, 1], low)).toBe(true);
    expect(inSun(w, [3, 4], low)).toBe(true); // your feet
    expect(inSun(w, [3, 4.8], low)).toBe(false); // past the patch
    expect(inSun(w, [1.5, 1], low)).toBe(false); // behind the wall beside the window
    expect(inSun(w, [3.7, 1], low)).toBe(true); // an elbow
    expect(inSun(w, [3.95, 1], low)).toBe(false);
  });

  it('a high sun reaches only close by the window, and the roof keeps the rest out', () => {
    const high = from(0, 3, -1);
    expect(inSun(w, [3, 0.35], high)).toBe(true);
    expect(inSun(w, [3, 1.5], high)).toBe(false);
    expect(inSun(w, [3, 3], from(0, 1, 0))).toBe(false);
  });

  it('below the ground there is no sun; with no walls it is everywhere', () => {
    expect(inSun(w, [3, 1], from(0, -0.2, -1))).toBe(false);
    expect(inSun({ ...w, walls: [] }, [3, 1], from(0, 0.5, -1))).toBe(true);
  });
});

describe('the lens', () => {
  it('narrower from behind you, most of all on a wide screen, and as wide as your own eyes in a tight corner', () => {
    expect(lensFor(DESKTOP, THIRD.arm)).toBe(56);
    expect(lensFor(2.4, THIRD.openUp)).toBe(56);
    expect(lensFor(PHONE, THIRD.arm)).toBeCloseTo(THIRD.lens[1] + THIRD.narrow.lens, 0); // wider upright: you are not most of the picture
    expect(lensFor(1, THIRD.arm)).toBeCloseTo(57.8, 1);
    expect(lensFor(DESKTOP, 0)).toBe(WALK.fov);
    expect(lensFor(NaN, THIRD.arm)).toBeCloseTo(57.8, 1);
    // More room behind you, a narrower lens; never a jump.
    for (let arm = 0; arm < 2.2; arm += 0.05) {
      const d = lensFor(DESKTOP, arm) - lensFor(DESKTOP, arm + 0.05);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThan(1.3);
    }
  });

  it('settles with the camera, and is your own eyes’ in first person', () => {
    expect(settled([3, 3], UP).lens).toBe(56);
    let r = settled([3, 3], UP);
    for (let i = 0; i < 90; i++) {
      const n = moveRig(world, ground, r, [3, 3], UP, 0, { camera: 'first', aspect: DESKTOP, dt: 1 / 60 });
      expect(Math.abs(n.lens - r.lens)).toBeLessThan(1.45); // as softly as before: 26 degrees to go in the same time, not 18
      r = n;
    }
    expect(r.lens).toBe(WALK.fov);
    expect(r.still).toBe(true);
  });
});

describe('tipped down behind you', () => {
  it('from head to foot in the picture, clear of the scenes at the bottom, with less ceiling than room; on a phone and on a computer', () => {
    for (const [aspect, bottom] of [[1224 / 982, 0.92], [402 / 808, 0.92]] as const) for (const pitch of [-0.14, -0.1, -0.08]) {
      const arm = armFor(aspect), over = THIRD.up + WALK.eye + Math.sin(-pitch) * arm, flat = Math.cos(pitch) * arm, look = pitch - tip(pitch, arm, 0, 0, aspect); // as this screen is tipped
      /** How far down the picture something is that stands `far` from the camera and this high, 0 at the top. */
      const at = (high: number, far: number) => 0.5 - Math.tan(Math.atan2(high - over, far) - look) / Math.tan((lensFor(aspect, arm) * Math.PI) / 360) / 2;
      expect(at(0, flat)).toBeLessThan(bottom);
      expect(at(1.78, flat)).toBeGreaterThan(0.12);
      expect(at(2.5, flat + 3)).toBeLessThan(0.25); // where the ceiling meets a wall three metres on
    }
  });
  it('not in your own eyes, nor looking far up or down, and never so that looking up goes down', () => {
    expect(tip(THIRD.pitch, 0)).toBe(0);
    expect(tip(1.3, 3)).toBe(0);
    expect(tip(-1.3, 3)).toBe(0);
    for (let p = -1.39; p < 1.39; p += 0.02) expect(p + 0.02 - tip(p + 0.02, 3)).toBeGreaterThan(p - tip(p, 3));
  });
});

describe('coming to rest', () => {
  it('wherever you stand and look, it draws nothing more within two and a half seconds', () => {
    const layout = demo as unknown as HomeLayout, w = cameraWorld(layout), g = walkWorld(layout);
    // The living room, the bath, the dining place, the bedroom, the office, the hall, and three doors.
    for (const [x, z] of [[-3, -0.1], [2.8, 2.2], [2.7, -0.9], [-2.5, 1.4], [0.3, 1.6], [4, 0.2], [2.8, 0.7], [-0.1, 0.8], [0.6, 0.1]] as Point[]) {
      expect(isFree(g, [x, z]), `${x}, ${z}`).toBe(true);
      for (let k = 0; k < 16; k++) {
        const yaw = (k / 16) * 2 * Math.PI;
        // From looking the other way: the camera has to come round, and in or out.
        let r = settled([x, z], yaw + 2.4, 0.1, k % 2 ? DESKTOP : PHONE, w, g), n = 0;
        do r = moveRig(w, g, r, [x, z], yaw, -0.2, { camera: 'third', aspect: k % 2 ? DESKTOP : PHONE, dt: 1 / 60 });
        while (!r.still && ++n < 600);
        expect(n, `at ${x}, ${z} looking ${yaw.toFixed(2)}`).toBeLessThan(150);
        // And it stays there.
        const again = moveRig(w, g, r, [x, z], yaw, -0.2, { camera: 'third', aspect: k % 2 ? DESKTOP : PHONE, dt: 1 / 60 });
        expect(cameraAt(again, yaw, -0.2)).toEqual(cameraAt(r, yaw, -0.2));
      }
    }
  });
});

describe('aiming past yourself', () => {
  it('looks so that a thing is under the dot from behind you as with your own eyes', () => {
    const me: Point = [3, 3];
    for (const p of [[2, 1.4, 1], [5.2, 2.3, 2], [3, 0.5, 5]] as Vec3[]) {
      for (const side of [0, 0.4, -0.25]) {
        const { yaw, pitch } = aimAt(me, side, p), [dx, dy, dz] = backwards(yaw, pitch);
        const o: Vec3 = [me[0] + Math.cos(yaw) * side, WALK.eye, me[1] - Math.sin(yaw) * side];
        const t = -((p[0] - o[0]) * dx + (p[1] - o[1]) * dy + (p[2] - o[2]) * dz);
        expect(t).toBeGreaterThan(0);
        expect(Math.hypot(o[0] - dx * t - p[0], o[1] - dy * t - p[1], o[2] - dz * t - p[2])).toBeLessThan(1e-9);
      }
    }
    // Something right beside you: still an answer.
    expect(Number.isFinite(aimAt(me, 0.4, [3.1, 1.6, 3]).yaw)).toBe(true);
  });

  it('knows which side of a wall you are on, whichever way it was drawn', () => {
    const w = { a: [0, 2] as Point, b: [6, 2] as Point };
    expect(sameSide(w, [1, 1], [5, 0])).toBe(true);
    expect(sameSide(w, [1, 1], [1, 3])).toBe(false);
    expect(sameSide({ a: w.b, b: w.a }, [1, 1], [1, 3])).toBe(false);
  });

  const me: Point = [3, 3];
  const r = settled(me, UP);

  it('skips what stands between the camera and you, not what is ahead or beside you', () => {
    const at = (x: number, z: number, y = 1.5): Vec3 => [x, y, z];
    expect(inBetween(r, UP, 0, at(3.4, 4.5))).toBe(true); // on the dot's line, behind your back
    expect(inBetween(r, UP, 0, at(3, 4))).toBe(true); // right behind you
    expect(inBetween(r, UP, 0, at(3, 4, 0.4))).toBe(true); // at any height
    expect(inBetween(r, UP, 0, at(3.4, 2.9))).toBe(false); // ahead
    expect(inBetween(r, UP, 0, at(3.4, 3.2))).toBe(false); // beside you
    expect(inBetween(r, UP, 0, at(1.8, 4))).toBe(false); // a lamp you see on the left
    expect(inBetween(r, UP, 0, at(4.6, 4))).toBe(false); // and on the right
  });

  it('nothing is between with your own eyes', () => {
    const own = moveRig(world, ground, ownEyes(me), me, UP, 0, { camera: 'first', aspect: DESKTOP, dt: 0, instant: true });
    expect(inBetween(own, UP, 0, [3, 1.6, 2.9])).toBe(false);
  });

  it('the dot looks level past your shoulder: straight back from it is the camera', () => {
    const cam = cameraAt(r, 0.5, -0.3), d = backwards(0.5, -0.3);
    expect(Math.hypot(...d)).toBeCloseTo(1);
    const past = cam.map((v, i) => v - d[i]! * r.arm);
    expect(past[1]).toBeCloseTo(WALK.eye);
    expect(Math.hypot(past[0]! - 3, past[2]! - 3)).toBeCloseTo(r.side);
  });
});

describe('the choice on this device', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('from behind until you choose, and then as you chose', () => {
    expect(readWalkCamera()).toBe('third');
    rememberWalkCamera('first');
    expect(readWalkCamera()).toBe('first');
    rememberWalkCamera('third');
    expect(readWalkCamera()).toBe('third');
    localStorage.setItem('lumen.walkCamera', 'sideways');
    expect(readWalkCamera()).toBe('third');
  });
});

describe('the camera comes to rest beside a side wall', () => {
  it('though what it sees there changes by a hair each time the look is aimed anew', () => {
    let n = 0;
    const w: CameraWorld = { ...world, crowd: () => 0, runsOn: () => true, alongWall: () => 0.5 + 0.01 * Math.sin(n++) };
    let r = settled([3, 3], UP, 0, DESKTOP, w), rests = 0;
    for (let i = 0; i < 300; i++) { r = moveRig(w, ground, r, [3, 3], UP, 0, { camera: 'third', aspect: DESKTOP, dt: 1 / 60 }); rests = r.still ? rests + 1 : 0; }
    expect(rests).toBeGreaterThan(100);
  });
});
