/** What opens for the camera behind you (docs/WALK.md "Walls open for the camera"): walls from corner to corner, furniture and lamps in the way, and when. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import type { Point } from '../src/lib/layout-edit';
import { aimPast, cameraAt, moveRig, ownEyes, THIRD, tip, type Vec3 } from '../src/lib/third-person';
import { isFree, startSpot, WALK, walkRoomAt, walkWorld } from '../src/lib/walk';
import {
  allShut, firstView, gapTo, meets, moveOpen, OPEN, openPlan, openWorld, roomOfWalk, readWalkWalls, rememberWalkWalls, stillHides, wallsInTheWay, type OpenState, type Sight,
} from '../src/lib/walk-walls';
import { memoryStorage } from './fake-provider';

const home = demo as unknown as HomeLayout;
const DESKTOP = 1512 / 982, PHONE = 402 / 874;
const UP = 0, LEFT = Math.PI / 2, RIGHT = -Math.PI / 2, DOWN = Math.PI;

/** Standing somewhere and looking a way: the camera behind you, and all that is open for it once you stand still. */
function stand(l: HomeLayout, me: Point, yaw: number, { pitch = THIRD.pitch as number, aspect = DESKTOP, still = 1 } = {}) {
  const ground = walkWorld(l), plan = openPlan(l);
  const rig = moveRig(openWorld(l), ground, ownEyes(me, yaw), me, yaw, pitch, { camera: 'third', aspect, dt: 0, instant: true });
  const cam = cameraAt(rig, yaw, pitch), state = allShut(plan);
  const sight: Sight = { me, room: walkRoomAt(ground, me), cam, on: cam, yaw: yaw + rig.toe, pitch: pitch - rig.dip, arm: rig.arm, still };
  moveOpen(plan, state, sight, 0, true);
  return { plan, state, sight, rig, cam };
}
const wallsOpen = ({ plan, state }: { plan: ReturnType<typeof openPlan>; state: OpenState }) => plan.stretches.filter((_, i) => state.stretches[i]!.shown === 0).map((s) => s.wall);
const thingsOpen = ({ plan, state }: { plan: ReturnType<typeof openPlan>; state: OpenState }) => plan.things.filter((_, i) => state.things[i]!.shown === 0).map((t) => t.id);

/** The same numbers every time: a Lehmer generator. */
const seeded = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** An L: a wide room on top, a narrow one hanging down on its left, and nothing in the corner between them. */
const ell: HomeLayout = {
  version: 1, name: 'L', placeholder: false, fixtures: [], furniture: [],
  rooms: [
    { id: 'top', name: 'Top', archetype: 'living_room', polygon: [[0, 0], [8, 0], [8, 3], [0, 3]] },
    { id: 'leg', name: 'Leg', archetype: 'bedroom', polygon: [[0, 3], [3, 3], [3, 8], [0, 8]] },
  ],
  walls: [
    { a: [0, 0], b: [8, 0], thickness: 0.2 }, { a: [8, 0], b: [8, 3], thickness: 0.2 }, { a: [8, 3], b: [3, 3], thickness: 0.2 },
    { a: [3, 3], b: [3, 8], thickness: 0.2 }, { a: [3, 8], b: [0, 8], thickness: 0.2 }, { a: [0, 8], b: [0, 0], thickness: 0.2 },
    { a: [0, 3], b: [3, 3], thickness: 0.12, openings: [{ at: 1.5, width: 0.9, kind: 'door' }] },
  ],
};

describe('the choice', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('walls open until someone chooses, and this device remembers', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(readWalkWalls()).toBe('open');
    rememberWalkWalls('solid');
    expect(readWalkWalls()).toBe('solid');
    rememberWalkWalls('open');
    expect(readWalkWalls()).toBe('open');
  });
});

describe('a home in stretches of wall', () => {
  const { stretches, faces, faceOf } = openPlan(home);
  const face = (wall: number, along: number, room: string) => {
    const i = stretches.findIndex((s) => s.wall === wall && along > s.from && along < s.to);
    return faces[faceOf[i]!.find((k) => faces[k]!.rooms.has(room))!]!;
  };

  it('cuts a wall where another meets it, and knows the rooms on both sides', () => {
    // The wall between the living room and the bedroom and office: the bedroom's side wall meets it 4 m along.
    const s = stretches.filter((w) => w.wall === 4);
    expect(s.map((w) => [w.from, w.to].map((v) => +v.toFixed(2)))).toEqual([[-0.06, 4], [4, 5.86]]);
    expect(s.map((w) => w.rooms.map((r) => [...r].sort()))).toEqual([[['bedroom'], ['living']], [['office'], ['living']]]);
  });
  it('is one wall, corner to corner, for whoever stands in front of it', () => {
    // From the living room both stretches are one wall; from the bedroom only its own.
    expect(face(4, 1, 'living').stretches.map((i) => stretches[i]!.from)).toHaveLength(2);
    expect(face(4, 1, 'bedroom').stretches).toHaveLength(1);
    // The office's wall runs on over two walls of the plan that meet end to end.
    expect(new Set(face(4, 5, 'office').stretches.map((i) => stretches[i]!.wall))).toEqual(new Set([4, 5]));
    // And a wall no other wall meets is one wall over three rooms that are open to each other.
    expect([...face(0, 1, 'living').rooms].sort()).toEqual(['dining', 'kitchen', 'living']);
  });
  it('an open door is no wall, the piece over it is; a window and a door that leads out are wall', () => {
    const at = (wall: number, along: number, y: number) => stretches.some((s) => {
      const p: Vec3 = [s.a[0] + s.u[0] * along, y, s.a[1] + s.u[1] * along];
      return s.wall === wall && s.solid.some((b) => gapTo(b, p) === 0);
    });
    expect([at(4, 3, 1), at(4, 3, 2.3)]).toEqual([false, true]); // the bedroom's door
    expect(at(0, 1.6, 1.5)).toBe(true); // a window
    expect(at(1, 5.9, 1)).toBe(true); // the front door
  });
});

describe('from anywhere in the home', () => {
  it('nine times out of ten and more the camera is 1.8 m away or further and you see yourself: 1,500 places and ways, on a desktop and a phone', () => {
    const ground = walkWorld(home), rnd = seeded(7);
    for (const aspect of [DESKTOP, PHONE]) {
      let good = 0, far = 0, nearest = Infinity;
      for (let n = 0; n < 1500;) {
        const me: Point = [-5.2 + rnd() * 10.4, -3.8 + rnd() * 7.6], yaw = rnd() * 2 * Math.PI;
        if (!isFree(ground, me) || !walkRoomAt(ground, me)) continue;
        n++;
        const s = stand(home, me, yaw, { aspect });
        nearest = Math.min(nearest, s.rig.arm);
        const well = s.rig.arm >= 1.8;
        if (well) far++;
        if (well && !stillHides(s.plan, s.state, me, s.cam).length) good++;
      }
      expect(good / 1500).toBeGreaterThan(0.95);
      expect(far / 1500).toBeGreaterThan(0.95);
      expect(nearest).toBeGreaterThan(1); // your back against an outer wall, or a doorway
    }
  });
  it('never more than a metre out of the home, nor over its ceiling', () => {
    const ground = walkWorld(home), rnd = seeded(11);
    for (let n = 0; n < 600;) {
      const me: Point = [-5.2 + rnd() * 10.4, -3.8 + rnd() * 7.6];
      if (!isFree(ground, me)) continue;
      n++;
      const { cam } = stand(home, me, rnd() * 2 * Math.PI, { pitch: rnd() * 2.4 - 1.2 });
      expect(Math.max(Math.abs(cam[0]) - 5.1, Math.abs(cam[2]) - 3.7)).toBeLessThanOrEqual(OPEN.outside + 1e-6);
      expect(cam[1]).toBeLessThanOrEqual(2.5 - THIRD.margin + 1e-6);
      expect(cam[1]).toBeGreaterThanOrEqual(THIRD.low - 1e-6);
    }
  });
});

describe('in a doorway', () => {
  const DOOR: Point = [-0.1, 0.75]; // before the office's door, 5 cm from its wall's middle
  const world = openWorld(home), look = (r: { toe: number; dip: number }, yaw: number, pitch: number): Vec3 => {
    const y = yaw + r.toe, p = pitch - r.dip;
    return [-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
  };
  it('is one when you look through it, not beside it, along it, away from it or well past it', () => {
    expect(world.through!(DOOR, DOWN)).toBe(1);
    expect(world.through!([-0.1, 0.2], UP)).toBe(0); // the living room, the door well behind you
    expect(world.through!(DOOR, LEFT)).toBe(0);
    expect(world.through!([-1.4, 0.4], DOWN)).toBe(0); // the wall between two doors
    expect(world.through!([-0.1, -0.8], DOWN)).toBe(0);
    expect(world.through!([-0.1, 1.4], DOWN)).toBe(0);
    expect(world.through!([4.9, 1.9], RIGHT)).toBe(0); // the front door is shut
  });
  it('the wall round the door has gone, corner to corner: he is seen from behind in the room he goes into, and it fills the picture', () => {
    for (const aspect of [DESKTOP, PHONE]) {
      const s = stand(home, DOOR, DOWN, { aspect, pitch: -0.08 }), { rig, cam } = s, d = look(rig, DOWN, -0.08);
      expect(rig.arm).toBeGreaterThan(1.8);
      expect(d[1]).toBeGreaterThan(-0.35); // tipped down a little more than elsewhere: his shoes stand clear of the scenes
      expect(rig.toe * rig.side).toBeGreaterThan(0); // turned in, to where you are
      const you = cam[0] + (d[0] / d[2]) * (DOOR[1] - cam[2]);
      expect(Math.abs(you - DOOR[0])).toBeGreaterThan(0.12); // the dot is not on your head
      expect(wallsOpen(s)).toEqual(expect.arrayContaining([4, 5]));
      expect(stillHides(s.plan, s.state, DOOR, cam)).toEqual([]);
      // Both edges of the picture come through where the wall was, between the office's own side walls (x -1.2 to 1.8).
      const half = Math.atan(Math.tan((rig.lens * Math.PI) / 360) * aspect);
      let blank = 0;
      for (let i = -10; i <= 10; i++) { const a = DOWN + rig.toe + (half * i) / 10, x = cam[0] + (Math.sin(a) / Math.cos(a)) * (0.8 - cam[2]); if (x < -1.2 || x > 1.8) blank++; }
      expect(blank / 21).toBeLessThan(0.2); // from further back, where he is in it from head to foot, a little of the hall is too
    }
  });
  it('one rule for the room you are in: the one you stand in, but from its doorway the one you look into', () => {
    expect(roomOfWalk(home, DOOR, DOWN)).toBe('office');
    expect(roomOfWalk(home, DOOR, UP)).toBe('living'); // turned round again
    expect(roomOfWalk(home, DOOR, LEFT)).toBe('living');
    expect(roomOfWalk(home, [-0.1, 0.9], UP)).toBe('living'); // looking back out of the office
    expect(roomOfWalk(home, [-0.1, 0], DOWN)).toBe('living'); // not there yet
    expect(roomOfWalk(home, [-0.1, 2], DOWN)).toBe('office');
    expect(roomOfWalk(home, [4.9, 1.9], RIGHT)).toBe('hall'); // the front door is shut
  });
  it('walking up to it and through, the camera goes over to that softly and back, and is never right behind his head', () => {
    const ground = walkWorld(home), on = (rig: ReturnType<typeof ownEyes>, z: number, dt: number) => moveRig(world, ground, rig, [-0.1, z], DOWN, -0.1, { camera: 'third', aspect: DESKTOP, dt, vel: [0, 1.4], instant: !dt });
    let r = on(ownEyes([-0.1, -1.2], DOWN), -1.2, 0), near = 9;
    for (let z = -1.2; z < 2.4; z += 1.4 / 60) {
      const n = on(r, z, 1 / 60);
      expect(Math.abs(n.toe - r.toe)).toBeLessThan(0.05);
      expect(Math.abs(n.arm - r.arm)).toBeLessThan(0.12);
      near = Math.min(near, n.arm);
      r = n;
    }
    expect(near).toBeGreaterThan(1.5);
  });
  it('what you aim at can be put in the middle of that picture too', () => {
    const { rig } = stand(home, DOOR, DOWN), p: Vec3 = [-0.4, 1.1, 3.4], a = aimPast(rig, p), then = { ...rig, dip: tip(a.pitch, rig.arm, rig.door) }, c = cameraAt(then, a.yaw, a.pitch), d = look(then, a.yaw, a.pitch); // tipped as much as it is once you look that way
    const far = Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]);
    p.forEach((v, i) => expect(c[i]! + d[i]! * far).toBeCloseTo(v, 2));
  });
});

describe('walking in', () => {
  it('the first picture of a room is taken from inside it where it is large enough, on a phone and on a computer, and never from out of the home', () => {
    const ground = walkWorld(home), plan = openPlan(home);
    for (const aspect of [402 / 808, 1224 / 982]) {
      const view = firstView(home, ground, aspect);
      for (const id of ['living', 'dining', 'kitchen', 'hall', 'bedroom', 'office', 'bath']) {
        const s = startSpot(ground, id, null, undefined, (p, yaw, sure) => view(p, yaw, sure ? stand(home, p, yaw, { aspect }).cam : undefined))!, { cam } = stand(home, s.pos, s.yaw, { aspect });
        const where = `${id} ${aspect.toFixed(2)}`, by = walkRoomAt(ground, [cam[0], cam[2]]);
        expect(walkRoomAt(ground, s.pos), where).toBe(id);
        expect(by, where).not.toBeNull();
        if (['living', 'dining', 'kitchen', 'bedroom'].includes(id)) expect([...plan.rooms.find((r) => r.id === id)!.one!], where).toContain(by);
      }
    }
  });
});

describe('on a phone held upright', () => {
  it('you stand on the right, clear of the stick, and turning round by the bookcase never throws you to the other side', () => {
    const ground = walkWorld(home), world = openWorld(home);
    let flips = 0;
    for (const me of [[-1.9, -0.1], [-1.5, 0.3], [-1.2, -0.2], [-2.2, 0.3], [-0.3, -1.7]] as Point[]) for (const way of [1, -1]) {
      const go = (r: ReturnType<typeof ownEyes>, yaw: number, dt: number) => moveRig(world, ground, r, me, yaw, THIRD.pitch, { camera: 'third', aspect: PHONE, dt, instant: !dt });
      let r = go(ownEyes(me, 0), 0, 0);
      expect(r.side, `${me}`).toBeLessThan(0);
      for (let i = 1; i <= 240; i++) { const n = go(r, (way * i * Math.PI) / 120, 1 / 60); if (n.side * r.side < 0) flips++; r = n; }
    }
    expect(flips).toBe(0);
  });
});

describe('what opens', () => {
  it('the wall behind you when the camera is through it, whole; and what is between the two', () => {
    // In the bathroom, looking at its door: the camera is out past the bathroom's bottom wall.
    const s = stand(home, [2.8, 2.6], UP);
    expect(s.rig.arm).toBeGreaterThan(1.84); // nearer than it could be: from further out the picture would show past the wall's ends
    expect(wallsOpen(s)).toContain(2);
    expect(thingsOpen(s)).toContain('bath-tub'); // it stands between the camera and you
  });
  it('never the wall you look at, or what stands in front of you', () => {
    const s = stand(home, [2.8, 2.6], DOWN);
    expect(wallsOpen(s)).toContain(5); // the one behind you (and the hall's, further back: the camera is out past both)
    expect(wallsOpen(s)).not.toContain(2); // the one you look at
    expect(thingsOpen(s)).not.toContain('bath-tub');
  });
  it('nothing in the middle of a big room; in a doorway the wall round it, at once', () => {
    expect(wallsOpen(stand(home, [-3, 0.3], LEFT))).toEqual([]);
    // In the office's door with the camera in the living room behind it.
    expect(wallsOpen(stand(home, [-0.1, 0.8], DOWN, { still: 0 }))).toEqual(expect.arrayContaining([4, 5]));
  });
  it('beside a door the wall opens as soon as it hides any of you, not before', () => {
    const at = (x: number, z: number) => wallsOpen(stand(home, [x, z], DOWN, { still: 0 }));
    expect(at(-0.1, 0)).toEqual([]); // still well before the door
    expect(at(-1.2, 0.5)).toEqual([]); // and facing the wall beside it
    expect(at(0.35, 1.2)).toContain(4); // past its post
  });
  it('well inside the room every wall the camera has passed opens, and so it does when you stand still', () => {
    // Through the office's door, 0.45 m from its wall (4, and 5 where it carries on): it does not hide you, but half the
    // picture is wall.
    const me: Point = [-0.4, 1.31];
    expect(wallsOpen(stand(home, me, DOWN, { aspect: PHONE, still: 0 }))).toEqual([]);
    expect(wallsOpen(stand(home, me, DOWN, { aspect: PHONE, still: OPEN.still }))).toEqual(expect.arrayContaining([4, 5]));
    expect(wallsOpen(stand(home, [-0.1, 1.5], DOWN, { still: 0 }))).toEqual([4, 5, 9, 10]); // and 9 and 10: from so far back and so far beside him the camera is past the hall's walls too
  });
  it('the camera takes the shoulder where no wall that stays fills the front of the picture', () => {
    // In the bathroom, over the right shoulder, it would stand level with the wall to the office, beside the hall's wall.
    for (const aspect of [DESKTOP, PHONE]) {
      const { rig, cam } = stand(home, [2.75, 2.1], DOWN + 0.25, { aspect });
      expect(rig.arm).toBeGreaterThan(1.8);
      expect(cam[0] - 1.86).toBeGreaterThan(0.25);
    }
    expect(stand(home, [2.75, 2.1], DOWN + 0.25).rig.side).toBeLessThan(0);
  });
  it('in a small room the lens is narrower, so nothing at its sides is stretched, and it is tipped down no less; a room that runs on into the next is not small', () => {
    const w = openWorld(home), bath = stand(home, [2.75, 2.1], DOWN + 0.25).rig, living = stand(home, [-0.3, -1.7], 1.15).rig;
    expect(w.snug!([2.75, 2.1])).toBe(1);
    expect([[4.1, -2], [-0.3, -1.7], [2.8, 0.1]].map((p) => w.snug!(p as Point))).toEqual([0, 0, 0]);
    expect(bath.lens).toBeLessThan(living.lens - 5);
    expect(bath.arm).toBeGreaterThan(2.5); // drawn back through the open wall
  });
  it('well inside your own room the camera goes further beside you, less so on a phone; not where it would stand by a wall', () => {
    expect(Math.abs(stand(home, [-0.3, -1.7], RIGHT).rig.side)).toBeCloseTo(THIRD.third[1] + THIRD.wider[1] + THIRD.aside[1], 2);
    expect(Math.abs(stand(home, [-0.3, -1.7], RIGHT, { aspect: PHONE }).rig.side)).toBeCloseTo(THIRD.third[0] + THIRD.aside[0], 2);
    expect(Math.abs(stand(home, [-0.1, 1.5], DOWN).rig.side)).toBeLessThan(THIRD.third[1] + 0.01);
  });
  it('in a room that runs on into the next the camera is turned away from you on a wide screen: you stand in the outer third; in a room of its own, or on a phone, it is not; nor where it would look along the side wall, at its doors end on: there it is turned the other way', () => {
    const toe = (at: Point, yaw: number, aspect = 1224 / 982) => { const { rig } = stand(home, at, yaw, { aspect }); return rig.toe * -Math.sign(rig.side); };
    expect(toe([-0.3, -1.7], RIGHT)).toBeCloseTo(THIRD.away[1], 3);
    expect(toe([-0.3, -1.7], 1.15)).toBeCloseTo(-THIRD.along * THIRD.away[1], 3); // two doors and a frame would fill the left fifth
    expect(toe([-0.3, -1.7], 1.15, PHONE)).toBeCloseTo(0, 6);
    expect(toe([-3, 2.4], DOWN)).toBeCloseTo(0, 6); // the bedroom
  });
  it('round the corner of your room, and in the one it runs on into, a wall in the front of the picture opens too', () => {
    // You in the hall's one arm, the camera out in the bathroom: the bathroom's wall hid the hall's other arm. And in the living room, seen from the hall and the office: the dining room's wall.
    expect(wallsOpen(stand(home, [3.6, -0.3], 11 * Math.PI / 6, { aspect: 1224 / 982 }))).toContain(8);
    expect(wallsOpen(stand(home, [0.4, -1.5], 11 * Math.PI / 6, { aspect: 1224 / 982 }))).toContain(10);
  });
  it('from a grid of places over the whole home, looking 12 ways, no wall of another room fills half the picture before you, and hardly ever a third', () => {
    const ground = walkWorld(home), plan = openPlan(home), one = (id: string) => plan.rooms.find((r) => r.id === id)!.one!;
    for (const aspect of [1224 / 982, 402 / 808]) {
      let places = 0, third = 0;
      for (let x = -4.8; x < 5.1; x += 0.4) for (let z = -3.5; z < 3.7; z += 0.4) for (let k = 0; k < 12; k++) {
        const me: Point = [x, z], yaw = (k * Math.PI) / 6, room = roomOfWalk(home, me, yaw);
        if (!isFree(ground, me) || !room) continue;
        const { rig, cam, state } = stand(home, me, yaw, { aspect }), half = Math.atan(Math.tan((rig.lens * Math.PI) / 360) * aspect), o: Vec3 = [cam[0], 1.3, cam[2]];
        let full = 0;
        for (let i = -10; i <= 10; i++) {
          const a = yaw + rig.toe + (half * i) / 10, to = (d: number): Vec3 => [cam[0] - Math.sin(a) * d, 1.3, cam[2] - Math.cos(a) * d];
          // The first wall on this line that is still there.
          let first = -1, near = rig.arm * 0.9;
          plan.stretches.forEach((w, j) => { if (state.stretches[j]!.shown > 0) for (const b of w.solid) if (meets(b, o, to(near))) { let lo = 0, hi = near; for (let q = 0; q < 8; q++) { const m = (lo + hi) / 2; if (meets(b, o, to(m))) hi = m; else lo = m; } near = hi; first = j; } });
          // Your own room's wall, seen from inside it, is the room itself.
          if (first >= 0 && !plan.faceOf[first]!.some((f) => { const w = plan.faces[f]!; return [...w.rooms].some((id) => one(room).has(id)) && (cam[0] - w.a[0]) * w.n[0] + (cam[2] - w.a[1]) * w.n[1] > w.r; })) full++;
        }
        places++;
        expect(full / 21, `${me.map((v) => v.toFixed(1))}, ${k * 30} degrees, ${aspect.toFixed(2)}`).toBeLessThan(0.5);
        if (full / 21 > 0.3) third++;
      }
      expect(places).toBeGreaterThan(2000);
      expect(third / places).toBeLessThan(0.005);
    }
  }, 60_000);
  it('a lamp beside the way to you, nearer to the camera than you, goes; one further off than you stays', () => {
    expect(thingsOpen(stand(home, [-0.1, 0.75], DOWN, { pitch: -0.08 }))).toContain('f-living-reading');
    expect(thingsOpen(stand(home, [-0.3, -1.7], 1.15, { pitch: -0.1 }))).not.toContain('living-plant');
  });
  it('by a door the camera is higher, and never up in the ceiling', () => {
    const door = stand(home, [-0.1, 0.75], DOWN).rig.up, room = stand(home, [-2.2, -2.8], DOWN).rig.up;
    expect(door).toBeGreaterThan(room + 0.1);
    expect(stand(home, [-0.1, 0.75], DOWN, { pitch: -1.2 }).rig.up).toBe(0);
  });
  it('round the corner of an L-shaped room only what hides you: the camera is in that room too', () => {
    // The hall goes round the bathroom. You are in its arm to the left, the camera in the arm down, both in the hall.
    const plan = openPlan(home), me: Point = [4.4, -0.2], cam: Vec3 = [4.5, 1.9, 1.9];
    const s: Sight = { me, room: 'hall', cam, on: cam, yaw: 0, pitch: THIRD.pitch, arm: 2.2, still: 1 };
    expect(wallsInTheWay(plan, s).size).toBe(0);
    const round: Sight = { ...s, me: [2.6, 0.1] }; // now the corner is between
    expect(wallsInTheWay(plan, round).size).toBeGreaterThan(0);
  });
  it('furniture and lamps right by the camera or in front of you; a rug never', () => {
    const s = stand(home, [-1.9, -0.1], RIGHT); // the bookcase stands behind you, where the camera is
    expect(thingsOpen(s)).toContain('living-shelf');
    expect(thingsOpen(s)).not.toContain('living-sofa'); // beside you, not in front
    const lamp = stand(home, [-1.9, 0.05], LEFT); // the reading lamp stands between
    expect(thingsOpen(lamp)).toContain('f-living-reading');
    const beside = thingsOpen(stand(home, [-0.3, -1.7], 1.15, { aspect: 1224 / 982, pitch: -0.1 })); // a tall lamp beside you: its shade would be the largest thing in the picture
    expect(beside).toContain('f-living-reading');
    expect(beside).toEqual(expect.arrayContaining(['dining-table', 'dining-chair-1', 'dining-chair-3'])); // the whole dining place, not all but half a chair at the edge
    expect(beside).not.toContain('living-plant');
    expect(beside).not.toContain('f-living-arc'); // the one at the far wall stays
    const rnd = seeded(5), ground = walkWorld(home);
    for (let n = 0; n < 200;) {
      const me: Point = [-5.2 + rnd() * 10.4, -3.8 + rnd() * 7.6];
      if (!isFree(ground, me)) continue;
      n++;
      expect(thingsOpen(stand(home, me, rnd() * 7))).not.toContain('living-rug');
    }
  });
  it('what hangs on a wall goes with it, and what stands on a thing goes with that', () => {
    const tv = stand(home, [-4.0, 1.6], UP + 0.5); // in the bedroom, the camera outside
    const { plan } = tv, hung = plan.things.find((t) => t.id === 'living-tv')!, lamp = plan.things.find((t) => t.id === 'f-office-desk')!;
    expect(hung.hangs.map((i) => plan.stretches[i]!.wall)).toEqual([3]);
    expect(lamp.on.map((i) => plan.things[i]!.id)).toEqual(['office-desk']);
    // Wherever the desk has gone, its lamp has too: a lamp never floats.
    const rnd = seeded(3), ground = walkWorld(home);
    let gone = 0;
    for (let n = 0; n < 400;) {
      const me: Point = [-1.2 + rnd() * 3, 0.8 + rnd() * 3];
      if (!isFree(ground, me)) continue;
      n++;
      const t = thingsOpen(stand(home, me, rnd() * 7));
      if (t.includes('office-desk')) { gone++; expect(t).toContain('f-office-desk'); }
    }
    expect(gone).toBeGreaterThan(20);
  });
});

describe('when', () => {
  const plan = openPlan(home), away = stand(home, [-3, 0.3], LEFT).sight, near = stand(home, [2.8, 2.6], DOWN).sight;
  const wall = plan.stretches.findIndex((s) => s.wall === 5 && s.from > 1);
  /** Frames of 1/60 s for this long. */
  const run = (state: OpenState, s: Sight | null, seconds: number) => { let more = true; for (let i = 0; i < Math.round(seconds * 60); i++) more = moveOpen(plan, state, s, 1 / 60); return more; };

  it('a wall is gone in 0.2 s, stays away half a second after it was last in the way, and is back 0.2 s later', () => {
    const state = allShut(plan), shown = () => state.stretches[wall]!.shown;
    run(state, near, 0.1);
    expect(shown()).toBeGreaterThan(0.3); expect(shown()).toBeLessThan(0.7);
    expect(run(state, near, 0.12)).toBe(false); // open and at rest: nothing more to draw
    expect(shown()).toBe(0);
    expect(run(state, away, 0.4)).toBe(true);
    expect(shown()).toBe(0);
    run(state, away, 0.2);
    expect(shown()).toBeGreaterThan(0);
    expect(run(state, away, 0.3)).toBe(false);
    expect(shown()).toBe(1);
  });
  it('at once with Reduce Motion', () => {
    const state = allShut(plan);
    moveOpen(plan, state, near, 1 / 60, true);
    expect(state.stretches[wall]!.shown).toBe(0);
    for (let t = 0; t < OPEN.hold + 0.02; t += 1 / 60) moveOpen(plan, state, away, 1 / 60, true);
    expect(state.stretches[wall]!.shown).toBe(1);
  });
  it('a wall the camera is about to go through starts to open before it is there', () => {
    // Backing up to the bathroom's top wall: 0.2 s before the camera reaches it.
    const at = (z: number): Sight => { const cam: Vec3 = [3.2, 1.9, z - THIRD.arm]; return { ...near, me: [2.8, z], cam, on: cam, still: 0 }; };
    const opens = [3.6, 3.4, 3.3, 3.2, 3.1, 3.05, 3].find((z) => wallsInTheWay(plan, at(z)).size > 0)!;
    expect(opens - THIRD.arm - 0.86).toBeGreaterThan(0.1); // m before its near side
  });
});

describe('turning round on the spot', () => {
  /** Twice round, from many places that are not in a doorway (there the wall round it goes on purpose): how much of the time the wall you look at is not all there, and for how long at a stretch. */
  function spin(speed: number) {
    const plan = openPlan(home), camera = openWorld(home), ground = walkWorld(home), dt = 1 / 60;
    const ahead = (me: Point, yaw: number) => {
      for (let d = 0.2; d < 12; d += 0.1) {
        const i = plan.stretches.findIndex((w) => w.solid.some((b) => meets(b, [me[0], 1.2, me[1]], [me[0] - Math.sin(yaw) * d, 1.2, me[1] - Math.cos(yaw) * d])));
        if (i >= 0) return i;
      }
      return -1;
    };
    let frames = 0, away = 0, longest = 0;
    for (let x = -4.9; x < 5; x += 1.4) for (let z = -3.5; z < 3.6; z += 0.7) for (const way of [1, -1]) {
      const me: Point = [x, z], room = walkRoomAt(ground, me), view = { camera: 'third', aspect: DESKTOP } as const;
      if (!isFree(ground, me) || !room || Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12).some((y) => camera.through!(me, y))) continue;
      let yaw = 0, rig = moveRig(camera, ground, ownEyes(me, yaw), me, yaw, THIRD.pitch, { ...view, dt: 0, instant: true }), was = cameraAt(rig, yaw, THIRD.pitch), run = 0;
      const state = allShut(plan);
      for (let t = 0; t < (4 * Math.PI) / speed; t += dt) {
        rig = moveRig(camera, ground, rig, me, (yaw += way * speed * dt), THIRD.pitch, { ...view, dt });
        const cam = cameraAt(rig, yaw, THIRD.pitch), on = cam.map((v, i) => v + Math.max(-1, Math.min(1, ((v - was[i]!) / dt) * OPEN.soon))) as Vec3;
        was = cam;
        moveOpen(plan, state, { me, room, cam, on, yaw, pitch: THIRD.pitch, arm: rig.arm, still: 1 + t }, dt);
        const w = ahead(me, yaw), gone = w >= 0 && state.stretches[w]!.shown < 1;
        frames++;
        if (gone) away++;
        longest = Math.max(longest, (run = gone ? run + dt : 0));
      }
    }
    return { share: away / frames, longest };
  }
  it('the wall you look at is there: it opened behind you, and shuts as soon as the camera is well clear of it', () => {
    const keys = spin(WALK.turn), quick = spin(5);
    console.info(`turning round, the wall ahead is not all there: ${(100 * keys.share).toFixed(1)} % of the time with the keys (${keys.longest.toFixed(2)} s at most), ${(100 * quick.share).toFixed(1)} % with a quick mouse (${quick.longest.toFixed(2)} s)`);
    expect(keys.share).toBeLessThan(0.05); expect(keys.longest).toBeLessThan(0.6);
    expect(quick.share).toBeLessThan(0.15); expect(quick.longest).toBeLessThan(0.6);
  });
  it('a wall opens on your side, never first on the far side: the rooms beyond it stay shut', () => {
    // In the bathroom, the camera inside and about to go out through its right wall: only that wall's bathroom side opens.
    const plan = openPlan(home), me: Point = [2.8, 2.3], cam: Vec3 = [3.6, 1.9, 2.3], out: Vec3 = [4.2, 1.9, 2.3];
    const opens = [...wallsInTheWay(plan, { me, room: 'bath', cam, on: out, yaw: Math.PI / 2, pitch: THIRD.pitch, arm: 0.8, still: 0 })];
    expect(opens.length).toBeGreaterThan(0);
    for (const i of opens) expect([...plan.faces[i]!.rooms]).toEqual(['bath']);
  });
});

/** How much of the picture shows what is past the ends of the walls you look in through: the end of a side wall, the floor next door. */
function sees(l: HomeLayout, me: Point, yaw: number, aspect = DESKTOP) {
  const { rig, cam } = stand(l, me, yaw, { aspect });
  return openWorld(l).crowd!(cam, me, yaw, THIRD.pitch, rig.arm, aspect);
}
describe('in a small room', () => {
  const STAGE = 1224 / 982;
  it('the picture holds the room, and little of the plaster beside its open wall (engine/walk-open.ts WING); he is clear of the dot', () => {
    for (const aspect of [STAGE, PHONE]) for (const turn of [0, 0.25, -0.25]) for (const at of [[2.75, 2.1], [2.8, 2.3]] as Point[]) {
      const where = `${at} ${turn} ${aspect.toFixed(2)}`, { rig } = stand(home, at, DOWN + turn, { aspect });
      expect(sees(home, at, DOWN + turn, aspect), where).toBeLessThan(aspect === PHONE ? 0.24 : 0.18);
      expect(rig.arm, where).toBeGreaterThan(1.84);
      expect(Math.abs(rig.side), where).toBeGreaterThan(0.3);
    }
  });
  /** How far down the picture a place in the home is, 0 at the top, 1 at the bottom; for the way you look. */
  const down = (me: Point, yaw: number, pitch: number, at: Vec3, aspect = STAGE) => {
    const { rig, cam } = stand(home, me, yaw, { aspect, pitch }), y = yaw + rig.toe, p = pitch - rig.dip, [x, up, z] = at.map((v, i) => v - cam[i]!) as Vec3;
    const flat = -x * Math.sin(y) - z * Math.cos(y), deep = flat * Math.cos(p) + up * Math.sin(p);
    return 0.5 - (up * Math.cos(p) - flat * Math.sin(p)) / deep / Math.tan((rig.lens * Math.PI) / 360) / 2;
  };
  it('he is about two fifths of the picture on a wide screen, not half of it, where the room has the space; in a small room and a doorway it comes nearer, and he is still in it whole', () => {
    for (const [me, yaw, pitch, most] of [[[-0.3, -1.7], 1.15, -0.1, 0.48], [[2.75, 2.1], DOWN + 0.25, -0.14, 0.7], [[-0.1, 0.75], DOWN, -0.08, 0.62]] as [Point, number, number, number][]) {
      const tall = down(me, yaw, pitch, [me[0], 0, me[1]]) - down(me, yaw, pitch, [me[0], 1.75, me[1]]);
      expect(tall, `${me}`).toBeGreaterThan(0.33); expect(tall, `${me}`).toBeLessThan(most);
      expect(down(me, yaw, pitch, [me[0], 0, me[1]]), `${me}`).toBeLessThan(0.92); // his shoes, over the scenes
    }
  });
  it('on a phone he is at most two fifths of its height, in a doorway too, where the head of the wall that has gone stays behind the buttons on top', () => {
    const PAGE = 402 / 808; // what the tabs leave of the phone
    for (const [me, yaw, pitch] of [[[-0.3, -1.7], 1.15, -0.1], [[-0.1, 0.75], DOWN, -0.08]] as [Point, number, number][]) {
      const tall = down(me, yaw, pitch, [me[0], 0, me[1]], PAGE) - down(me, yaw, pitch, [me[0], 1.75, me[1]], PAGE);
      expect(tall, `${me}`).toBeGreaterThan(0.3); expect(tall, `${me}`).toBeLessThan(0.4);
    }
    expect(down([-0.1, 0.75], DOWN, -0.08, [-0.1, 2.43, 0.8], PAGE)).toBeLessThan(0.074);
  });
  it('one that runs on into the next has no such end: the camera stays back in it', () => {
    expect(stand(home, [-0.3, -1.7], 1.15, { aspect: STAGE }).rig.arm).toBeGreaterThan(THIRD.back[1] - 0.2); // further out beside him it comes in a hand's width, off the hall's wall
  });
});

describe('homes of other shapes', () => {
  it('by an inner corner of the home the camera has its metre outside too, and is never stopped in the middle of it', () => {
    // In the top room, back to its bottom wall, just right of the leg: outside is the corner between the two.
    for (const x of [3.9, 4.2, 4.6, 5.5, 7]) expect(stand(ell, [x, 2.6], UP).rig.arm).toBeGreaterThan(1.2);
    for (const z of [4.1, 4.6, 5.5, 7]) expect(stand(ell, [2.6, z], LEFT).rig.arm).toBeGreaterThan(1.2);
    // And from one leg into the other nothing stops it: it comes in only as far as it takes to see past no wall's end.
    expect(stand(ell, [1.5, 3.6], DOWN).rig.arm).toBeGreaterThan(1.84);
    expect(sees(ell, [1.5, 3.6], DOWN)).toBeLessThan(0.11); // through the wider lens
  });
  it('a thick inner wall opens as a thin one does', () => {
    const thick: HomeLayout = { ...home, walls: home.walls.map((w) => (w.thickness ? w : { ...w, thickness: 0.3 })) };
    expect(stand(thick, [2.8, 2.6], DOWN).rig.arm).toBeGreaterThan(2);
  });
  it('a hall nobody drew as a room is still inside: the camera may go through it', () => {
    const { rooms } = home, undrawn: HomeLayout = { ...home, rooms: rooms.filter((r) => r.id !== 'hall') };
    expect(stand(undrawn, [2.8, 2.2], DOWN).rig.arm).toBeGreaterThan(2);
  });
  it('a home with no walls, or with numbers missing, opens nothing and breaks nothing', () => {
    const none: HomeLayout = { ...home, walls: [] };
    expect(openPlan(none).stretches).toHaveLength(0);
    const odd = { ...home, walls: [...home.walls, { a: [NaN, 0], b: [1, 1] }, { a: [1, 1], b: [1, 1] }], furniture: [...home.furniture, { id: 'x', kind: 'sofa', roomId: 'living', position: [NaN, 0, 0] }] } as unknown as HomeLayout;
    expect(openPlan(odd).stretches).toHaveLength(openPlan(home).stretches.length);
  });
});

describe('meets', () => {
  it('a straight way and a turned block', () => {
    const b = { c: [2, 0] as Point, hw: 1, hd: 0.1, cos: Math.cos(Math.PI / 4), sin: Math.sin(Math.PI / 4), y0: 0, y1: 1 };
    expect(meets(b, [0, 0.5, 0], [4, 0.5, 0])).toBe(true);
    expect(meets(b, [0, 1.5, 0], [4, 1.5, 0])).toBe(false);
    expect(meets(b, [0, 0.5, 0], [1.7, 0.5, 0])).toBe(false);
    expect(meets(b, [0, 1.02, 0], [4, 1.02, 0], 0.05)).toBe(true);
  });
});
