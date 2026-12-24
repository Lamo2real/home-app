import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { clampPitch, doorsOf, doorsOut, clearance, edgeLook, isFree, keysInput, lockedLook, pushOut, standAfter, startSpot, walkRoomAt, step, walkWorld, WALK, yawTowards } from '../src/lib/walk';
import type { Point } from '../src/lib/layout-edit';

/** Two 4 × 4 m rooms side by side; the wall between them has a 0.9 m door in its middle. */
function twoRooms(extra: Partial<HomeLayout> = {}): HomeLayout {
  return {
    version: 1, name: 't', placeholder: false,
    rooms: [
      { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] },
      { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[4, 0], [8, 0], [8, 4], [4, 4]] },
    ],
    walls: [
      { a: [0, 0], b: [8, 0], thickness: 0.2 },
      { a: [8, 0], b: [8, 4], thickness: 0.2 },
      { a: [8, 4], b: [0, 4], thickness: 0.2, openings: [{ at: 6, width: 1, kind: 'window' }] },
      { a: [0, 4], b: [0, 0], thickness: 0.2 },
      { a: [4, 0], b: [4, 4], thickness: 0.1, openings: [{ at: 2, width: 0.9, kind: 'door' }] },
    ],
    fixtures: [],
    furniture: [],
    ...extra,
  };
}

const walkFor = (world: ReturnType<typeof walkWorld>, from: Point, yaw: number, forward: number, seconds: number, right = 0) => {
  let p = from;
  for (let t = 0; t < seconds; t += 1 / 60) p = step(world, p, yaw, { forward, right }, 1 / 60);
  return p;
};

describe('walk world', () => {
  it('cuts doors out of walls, keeps windows as walls', () => {
    const w = walkWorld(twoRooms());
    // 4 outer walls + the middle wall in two pieces either side of the door.
    expect(w.segs).toHaveLength(6);
    const middle = w.segs.filter((s) => s.a[0] === 4 && s.b[0] === 4);
    expect(middle.map((s) => [s.a[1], s.b[1]])).toEqual([[0, 1.55], [2.45, 4]]);
  });

  it('skips rugs, wall-hung things and broken walls; keeps what stands on the floor', () => {
    const w = walkWorld(twoRooms({
      walls: [{ a: [0, 0], b: [0, 0] }, { a: [NaN, 0], b: [1, 1] }],
      furniture: [
        { id: 'r', kind: 'rug', roomId: 'a', position: [2, 0, 2] },
        { id: 't', kind: 'tv', roomId: 'a', position: [2, 1.25, 0.2] },
        { id: 's', kind: 'sofa', roomId: 'a', position: [2, 0, 3] },
      ],
    }));
    expect(w.segs).toHaveLength(0);
    expect(w.boxes).toHaveLength(1);
    expect(w.boxes[0]!.hw).toBeCloseTo(1.15);
  });

  it('a floor lamp is in the way; a ceiling lamp is not', () => {
    const w = walkWorld(twoRooms({ fixtures: [
      { id: 'f', kind: 'floor_lamp', roomId: 'a', position: [2, 0, 2] },
      { id: 'c', kind: 'ceiling', roomId: 'a', position: [1, 2.5, 1] },
    ] }));
    expect(w.boxes).toHaveLength(1);
    expect(isFree(w, [2, 2])).toBe(false);
    expect(isFree(w, [1, 1])).toBe(true);
  });

  it('finds the room under a point', () => {
    const w = walkWorld(twoRooms());
    expect(walkRoomAt(w, [1, 1])).toBe('a');
    expect(walkRoomAt(w, [6, 1])).toBe('b');
    expect(walkRoomAt(w, [9, 1])).toBeNull();
  });
});

describe('walking', () => {
  const world = walkWorld(twoRooms());

  it('never goes through a wall', () => {
    // From the middle of A, 5 s north (−z) at full speed: stops a radius off the outer wall.
    const p = walkFor(world, [2, 2], 0, 1, 5);
    expect(p[1]).toBeCloseTo(0.1 + WALK.radius, 2);
    expect(p[0]).toBeCloseTo(2, 5);
  });

  it('slides along a wall when walking into it at an angle', () => {
    const p = walkFor(world, [2, 1], yawTowards([2, 1], [3, 0]), 1, 2);
    expect(p[1]).toBeCloseTo(0.1 + WALK.radius, 2);
    expect(p[0]).toBeGreaterThan(2.5);
  });

  it('walks through a door into the next room', () => {
    const p = walkFor(world, [2, 2], yawTowards([2, 2], [6, 2]), 1, 4);
    expect(walkRoomAt(world, p)).toBe('b');
  });

  it('does not walk through a window', () => {
    const p = walkFor(world, [6, 2], Math.PI, 1, 5); // yaw π faces +z, the wall with the window
    expect(p[1]).toBeCloseTo(4 - 0.1 - WALK.radius, 2);
  });

  it('does not go through furniture', () => {
    const w = walkWorld(twoRooms({ furniture: [{ id: 's', kind: 'sofa', roomId: 'a', position: [2, 0, 1], size: [2, 0.8, 0.9] }] }));
    const p = walkFor(w, [2, 3], 0, 1, 4);
    expect(p[1]).toBeCloseTo(1 + 0.45 + WALK.radius, 2);
  });

  it('stops at the chairs a dining table is drawn with, on both sides, not at the table top under them', () => {
    const w = walkWorld(twoRooms({ furniture: [{ id: 'd', kind: 'dining_table', roomId: 'a', position: [2, 0, 2], size: [1.7, 0.75, 0.9] }] }));
    const chairs = 0.45 + 0.45; // half the table, and a chair pushed in half-way
    expect(walkFor(w, [2, 3.7], 0, 1, 2)[1]).toBeCloseTo(2 + chairs + WALK.radius, 2);
    expect(walkFor(w, [2, 0.4], Math.PI, 1, 2)[1]).toBeCloseTo(2 - chairs - WALK.radius, 2);
    // None at its short ends.
    expect(walkFor(w, [3.7, 2], Math.PI / 2, 1, 2)[0]).toBeCloseTo(2 + 0.85 + WALK.radius, 2);
  });

  it('respects a turned piece of furniture', () => {
    // A 2 × 0.4 m bench turned 90°: it now runs along z, so it blocks walking east.
    const w = walkWorld(twoRooms({ furniture: [{ id: 'b', kind: 'bench', roomId: 'a', position: [2.5, 0, 2], rotation: 90, size: [2, 0.45, 0.4] }] }));
    const p = walkFor(w, [1, 2], yawTowards([1, 2], [3, 2]), 1, 3);
    expect(p[0]).toBeCloseTo(2.5 - 0.2 - WALK.radius, 2);
  });

  it('walks 1.4 m a second, twice that with Shift, and strafes', () => {
    expect(walkFor(world, [1, 3], 0, 1, 1)[1]).toBeCloseTo(3 - 1.4, 1);
    let p: Point = [1, 3.5];
    for (let t = 0; t < 1; t += 1 / 60) p = step(world, p, 0, { forward: 1, right: 0, run: true }, 1 / 60);
    expect(p[1]).toBeCloseTo(3.5 - 2.8, 1);
    expect(walkFor(world, [1, 2], 0, 0, 1, 1)[0]).toBeCloseTo(2.4, 1);
  });

  it('does not jump through a wall after a stalled frame, and ignores junk input', () => {
    const p = step(world, [2, 0.5], 0, { forward: 1, right: 0, run: true }, 5);
    expect(p[1]).toBeGreaterThanOrEqual(0.1 + WALK.radius - 1e-6);
    expect(step(world, [2, 2], 0, { forward: NaN, right: Infinity }, 0.1)).toEqual([2, 2]);
    // Diagonal is no faster than straight.
    const d = walkFor(world, [1, 3], 0, 1, 0.5, 1);
    expect(Math.hypot(d[0] - 1, d[1] - 3)).toBeCloseTo(0.7, 1);
  });

  it('keeps looking up and down within 80°', () => {
    expect(clampPitch(3)).toBeCloseTo(WALK.pitchMax);
    expect(clampPitch(-3)).toBeCloseTo(-WALK.pitchMax);
    expect(clampPitch(NaN)).toBe(0);
  });

  it('reads the keys', () => {
    expect(keysInput(new Set(['KeyW', 'KeyD', 'ShiftLeft']))).toEqual({ forward: 1, right: 1, turn: 0, run: true });
    expect(keysInput(new Set(['ArrowDown', 'ArrowLeft']))).toEqual({ forward: -1, right: 0, turn: 1, run: false });
    expect(keysInput(new Set(['KeyW', 'KeyS']))).toMatchObject({ forward: 0 });
  });
});

describe('a narrow door in a thick wall', () => {
  // A wall piece used to be round at its ends, by half its thickness: a 70 cm door in a 30 cm wall let nobody through.
  const through = (thickness: number, width: number) => {
    const l = twoRooms();
    l.walls[4] = { a: [4, 0], b: [4, 4], thickness, openings: [{ at: 2, width, kind: 'door' }] };
    const w = walkWorld(l);
    return [-0.9, -0.5, 0, 0.5, 0.9].map((k) => walkRoomAt(w, walkFor(w, [2.5, 2 + (k * width) / 2], -Math.PI / 2, 1, 3)));
  };

  it('is as wide as it is drawn: wherever in front of it you start, walking straight on takes you through', () => {
    for (const thickness of [0.05, 0.12, 0.2, 0.3, 0.45, 0.6]) for (const width of [0.6, 0.7, 0.8, 0.9]) expect(through(thickness, width), `${width} in ${thickness}`).toEqual(['b', 'b', 'b', 'b', 'b']);
  });

  it('but you are as wide as before: nobody fits through 40 cm', () => {
    expect(through(0.3, 0.4)).toEqual(['a', 'a', 'a', 'a', 'a']);
  });

  it('beside a wall, round its end and at a corner you keep the same distance from what is drawn', () => {
    const w = walkWorld(twoRooms({ walls: [{ a: [0, 2], b: [2, 2], thickness: 0.4 }] }));
    // Drawn from x -0.2 to 2.2 and z 1.8 to 2.2.
    expect(isFree(w, [1, 1.8 - 0.221])).toBe(true);
    expect(isFree(w, [1, 1.8 - 0.219])).toBe(false);
    expect(isFree(w, [2.2 + 0.221, 2])).toBe(true);
    expect(isFree(w, [2.2 + 0.219, 2])).toBe(false);
    const d = 0.22 / Math.SQRT2;
    expect(isFree(w, [2.2 + d + 0.002, 2.2 + d + 0.002])).toBe(true);
    expect(isFree(w, [2.2 + d - 0.002, 2.2 + d - 0.002])).toBe(false);
    // Put into the wall (it was moved over you) you come out on the side where you are, not through its other face.
    expect(pushOut(w, [1, 1.95])).toEqual([1, expect.closeTo(1.58, 6)]);
    expect(pushOut(w, [1, 2.05])).toEqual([1, expect.closeTo(2.42, 6)]);
    expect(isFree(w, pushOut(w, [1, 2]))).toBe(true);
  });
});

describe('the doors that lead out of the home', () => {
  const layout = demo as unknown as HomeLayout, bare = { ...layout, furniture: [], fixtures: [] };
  const doors = (l: HomeLayout) => l.walls.flatMap((w, wall) => doorsOf(w).map((o) => ({ wall, out: doorsOut(l).get(o) ?? null })));

  it('the front door is shut: you stop at it instead of walking out onto nothing; the doors between rooms are open', () => {
    expect(doors(bare)).toEqual([{ wall: 1, out: 'solid' }, { wall: 4, out: null }, { wall: 4, out: null }, { wall: 5, out: null }, { wall: 9, out: null }, { wall: 10, out: null }]);
    const w = walkWorld(bare), p = walkFor(w, [4.3, 2.1], -Math.PI / 2, 1, 3);
    expect(p[0]).toBeCloseTo(5.1 - WALK.radius, 3);
    expect(p[1]).toBeCloseTo(2.1, 6);
    expect(walkRoomAt(w, p)).toBe('hall');
    expect(walkRoomAt(w, walkFor(w, [2.8, 0.2], Math.PI, 1, 1))).toBe('bath');
  });

  it('a balcony on the plan you can walk out on; one that is not has a door of glass, so the sun still shines in, and a closet a solid one', () => {
    const open = { at: 2, width: 1, kind: 'door' as const };
    const west = (archetype: 'living_room' | 'closet', o: Partial<HomeLayout> = {}) => {
      const l = twoRooms(o);
      return { ...l, rooms: [{ ...l.rooms[0]!, archetype }, ...l.rooms.slice(1)], walls: l.walls.map((w) => (w.a[0] === 0 && w.b[0] === 0 ? { ...w, thickness: 0.2, openings: [open] } : w)) } as HomeLayout;
    };
    const outer = (l: HomeLayout) => doors(l).find((d) => l.walls[d.wall]!.a[0] === 0)!.out;
    expect(outer(west('living_room'))).toBe('glass');
    expect(outer(west('closet'))).toBe('solid');
    const balcony = west('living_room');
    balcony.rooms.push({ id: 'out', name: 'Balcony', archetype: 'balcony', polygon: [[-1.5, 1], [-0.1, 1], [-0.1, 3], [-1.5, 3]] });
    expect(outer(balcony)).toBeNull();
    expect(walkRoomAt(walkWorld(balcony), walkFor(walkWorld(balcony), [1, 2], Math.PI / 2, 1, 1.2))).toBe('out');
  });

  it('a hall nobody drew as a room is still a way through: it has walls all round, also where two of them do not quite meet', () => {
    const walls = bare.walls.map((w, i) => (i === 8 ? { ...w, b: [3.8, 3.7] as Point } : w)), l = { ...bare, walls, rooms: bare.rooms.filter((r) => r.id !== 'hall') };
    expect(doors(l)).toEqual(doors(bare).map((d) => (d.wall === 1 ? { ...d, out: 'solid' } : d)));
    expect(walkRoomAt(walkWorld(l), walkFor(walkWorld(l), [2.8, 1.5], 0, 1, 1.4))).toBeNull(); // out of the bath, into it
  });

  it('never locks you out of a room: where a hall nobody drew also has a wall missing, its doors stay open; two ways out of rooms that hang together are shut', () => {
    // Two rooms with a passage between them that has no floor, and no wall at one end: the only way from one to the other.
    const door = (at: number) => ({ at, width: 0.9, kind: 'door' as const }), wall = (a: Point, b: Point, ...openings: ReturnType<typeof door>[]) => ({ a, b, thickness: 0.2, openings });
    const rooms: HomeLayout['rooms'] = [
      { id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] },
      { id: 'b', name: 'B', archetype: 'bedroom', polygon: [[5.5, 0], [9.5, 0], [9.5, 4], [5.5, 4]] },
    ];
    const around = [wall([0, 0], [9.5, 0]), wall([9.5, 0], [9.5, 4]), wall([9.5, 4], [5.5, 4]), wall([4, 4], [0, 4]), wall([0, 4], [0, 0])];
    const l = twoRooms({ rooms, walls: [...around, wall([4, 0], [4, 4], door(2)), wall([5.5, 0], [5.5, 4], door(2))] });
    expect(doors(l).map((d) => d.out)).toEqual([null, null]);
    const w = walkWorld(l);
    expect(walkRoomAt(w, walkFor(w, [3, 2], -Math.PI / 2, 1, 2.5))).toBe('b');
    // The same two rooms side by side with a door between them: their ways out are shut, for neither is needed.
    const joined = twoRooms();
    joined.walls[1] = wall([8, 0], [8, 4], door(2));
    joined.walls[3] = wall([0, 4], [0, 0], door(2));
    expect(doors(joined)).toEqual([{ wall: 1, out: 'glass' }, { wall: 3, out: 'glass' }, { wall: 4, out: null }]);
  });
});

describe('where you start', () => {
  it('stands where you tapped, facing the middle of the room', () => {
    const w = walkWorld(twoRooms());
    const s = startSpot(w, 'a', [1, 3])!;
    expect(s.pos).toEqual([1, 3]);
    // Facing (2,2) from (1,3): +x and up the plan (−z).
    expect(-Math.sin(s.yaw)).toBeGreaterThan(0);
    expect(-Math.cos(s.yaw)).toBeLessThan(0);
  });

  it('starts in the middle, facing along the long side, when nothing was tapped', () => {
    const w = walkWorld({
      ...twoRooms(),
      rooms: [{ id: 'long', name: 'L', archetype: 'hallway', polygon: [[0, 0], [6, 0], [6, 2], [0, 2]] }],
      walls: [{ a: [0, 0], b: [6, 0] }, { a: [6, 0], b: [6, 2] }, { a: [6, 2], b: [0, 2] }, { a: [0, 2], b: [0, 0] }],
    });
    const s = startSpot(w, 'long')!;
    expect(s.pos).toEqual([3, 1]);
    expect(Math.abs(Math.cos(s.yaw))).toBeLessThan(1e-9); // looking along x
  });

  it('in the sample home you can walk from the living room to every other room: nothing stands in a doorway', () => {
    const home = demo as unknown as HomeLayout, w = walkWorld(home), seen = new Set<string>(), rooms = new Set<string>();
    const todo: [number, number][] = [startSpot(w, 'living')!.pos.map((v) => Math.round(v * 20)) as [number, number]];
    while (todo.length) {
      const [x, z] = todo.pop()!, at: Point = [x / 20, z / 20];
      if (seen.has(`${x},${z}`) || Math.hypot(...at) > 8 || !isFree(w, at)) continue;
      seen.add(`${x},${z}`);
      const room = walkRoomAt(w, at);
      if (room) rooms.add(room);
      todo.push([x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]);
    }
    expect([...rooms].sort()).toEqual(home.rooms.map((r) => r.id).sort());
  });

  it('in an L-shaped room, whose middle is in another one, you start in it with room all round, not in one of its doorways', () => {
    const w = walkWorld(demo as unknown as HomeLayout);
    const s = startSpot(w, 'hall')!; // its box has its middle in the bath; the nearest free spot is the bath's doorway
    expect(walkRoomAt(w, s.pos)).toBe('hall');
    expect(isFree(w, s.pos)).toBe(true);
    // Down the hall, with room to walk both ways: nothing beside you but the hall's own walls.
    expect(Math.abs(Math.sin(s.yaw))).toBeCloseTo(1, 6);
    expect(clearance(w, s.pos, s.yaw, 6)).toBeGreaterThan(2);
    expect(clearance(w, s.pos, s.yaw + Math.PI, 6)).toBeGreaterThan(1.5);
  });

  it('seen from behind, the room the camera has behind you counts too', () => {
    // 6 × 2 m, you in the middle: as much room to walk one way as the other.
    const w = walkWorld({
      ...twoRooms(),
      rooms: [{ id: 'long', name: 'L', archetype: 'hallway', polygon: [[0, 0], [6, 0], [6, 2], [0, 2]] }],
      walls: [{ a: [0, 0], b: [6, 0] }, { a: [6, 0], b: [6, 2] }, { a: [6, 2], b: [0, 2] }, { a: [0, 2], b: [0, 0] }],
    });
    // Something the feet pass but the camera does not, on one side of you: you turn your back to the other.
    for (const side of [1, -1]) {
      const s = startSpot(w, 'long', null, (p, yaw) => { expect(p).toEqual([3, 1]); return Math.sin(yaw) * side > 0.9 ? 0.3 : 2; })!;
      expect(-Math.sin(s.yaw) * side).toBeCloseTo(1, 6);
    }
  });

  it('never faces the back of a sofa right in front of you', () => {
    // A sofa just east of the middle, across the room's long (x) side: you face away from it, still along x.
    const w = walkWorld(twoRooms({
      rooms: [{ id: 'long', name: 'L', archetype: 'living_room', polygon: [[0, 0], [8, 0], [8, 4], [0, 4]] }],
      walls: [{ a: [0, 0], b: [8, 0] }, { a: [8, 0], b: [8, 4] }, { a: [8, 4], b: [0, 4] }, { a: [0, 4], b: [0, 0] }],
      furniture: [{ id: 's', kind: 'sofa', roomId: 'long', position: [4.9, 0, 2], rotation: -90, size: [2.3, 0.8, 0.95] }],
    }));
    const s = startSpot(w, 'long')!;
    expect(isFree(w, s.pos)).toBe(true);
    expect(clearance(w, s.pos, s.yaw, 6)).toBeGreaterThan(1.2);
  });

  it('moves off furniture, out of walls and back into the room', () => {
    const w = walkWorld(twoRooms({ furniture: [{ id: 'bed', kind: 'bed', roomId: 'a', position: [2, 0, 2], size: [1.8, 0.55, 2.1] }] }));
    const s = startSpot(w, 'a', [2, 2])!;
    expect(isFree(w, s.pos)).toBe(true);
    expect(walkRoomAt(w, s.pos)).toBe('a');
    const t = startSpot(w, 'a', [0.02, 2])!; // on the outer wall
    expect(isFree(w, t.pos)).toBe(true);
    expect(walkRoomAt(w, t.pos)).toBe('a');
    expect(pushOut(w, [0.02, 2])[0]).toBeCloseTo(0.1 + WALK.radius);
  });

  it('never stands you in a gap too narrow for you, like the one between a wall and a floor lamp', () => {
    const w = walkWorld(twoRooms({ fixtures: [{ id: 'f', kind: 'floor_lamp', roomId: 'a', position: [0.5, 0, 2] }] }));
    // The wall pushes you into the lamp and the lamp back into the wall: where that ends is not a free spot.
    for (let x = 0.05; x < 0.5; x += 0.05) for (const z of [1.9, 2, 2.1]) {
      const p = pushOut(w, [x, z]);
      if (isFree(w, p)) expect(p[0]).toBeGreaterThanOrEqual(0.1 + WALK.radius - 1e-3);
      const s = startSpot(w, 'a', [x, z])!;
      expect(isFree(w, s.pos)).toBe(true);
      expect(s.pos[0]).toBeGreaterThanOrEqual(0.1 + WALK.radius - 1e-3);
    }
  });

  it('a tap outside the room starts in its middle; no room or no space: null', () => {
    const w = walkWorld(twoRooms());
    expect(startSpot(w, 'a', [6, 2])!.pos).toEqual([2, 2]);
    expect(startSpot(w, 'nope')).toBeNull();
    const tiny = walkWorld({ ...twoRooms(), rooms: [{ id: 't', name: 'T', archetype: 'other', polygon: [[0, 0], [0.3, 0], [0.3, 0.3], [0, 0.3]] }] });
    expect(startSpot(tiny, 't')).toBeNull();
  });
});

describe('when the plan changes under your feet', () => {
  /** The same home with every point beyond x moved to it: what a shorter length of a wall does. */
  const shorter = (x: number, l = twoRooms()): HomeLayout => {
    const f = (p: Point): Point => [Math.min(p[0], x), p[1]];
    return { ...l, rooms: l.rooms.map((r) => ({ ...r, polygon: r.polygon.map(f) })), walls: l.walls.map((w) => ({ ...w, a: f(w.a), b: f(w.b) })) };
  };
  const was = walkWorld(twoRooms());

  it('you stay where you stand, and step out of a new thing by no more than it takes', () => {
    expect(standAfter(was, was, [7.4, 3], 'b')).toEqual([7.4, 3]);
    expect(standAfter(was, walkWorld(shorter(7.8)), [6, 1], 'b')).toEqual([6, 1]);
    const now = walkWorld(twoRooms({ furniture: [{ id: 'n', kind: 'bookshelf', roomId: 'b', position: [6, 0, 2.2], size: [1, 2, 0.4] }] })), p = standAfter(was, now, [6, 2.05], 'b');
    expect(isFree(now, p)).toBe(true);
    expect(Math.hypot(p[0] - 6, p[1] - 2.05)).toBeLessThan(0.3);
  });

  it('a wall that came past you takes you along: you are never left outside, but in your own room, as near as can be', () => {
    for (const [x, at] of [[6.4, [7.6, 3]], [6.4, [7.6, 0.4]], [7.2, [7.3, 2]], [5, [7.6, 2]]] as [number, Point][]) {
      const now = walkWorld(shorter(x)), p = standAfter(was, now, at, 'b');
      expect(walkRoomAt(now, p), `${at} in a room up to ${x}`).toBe('b');
      expect(isFree(now, p)).toBe(true);
      expect(x - p[0]).toBeLessThan(0.1 + WALK.radius + 0.12); // right behind the wall that moved
      expect(Math.abs(p[1] - at[1])).toBeLessThan(0.11);
    }
  });

  it('your room gone, or too full to stand in, you are in the nearest other one; nowhere to stand at all leaves you be', () => {
    const l = twoRooms(), without = walkWorld({ ...l, rooms: [l.rooms[0]!] });
    const p = standAfter(was, without, [7, 2], 'b');
    expect(walkRoomAt(without, p)).toBe('a');
    expect(isFree(without, p)).toBe(true);
    const full = walkWorld(twoRooms({ furniture: [{ id: 'n', kind: 'wardrobe', roomId: 'b', position: [6, 0, 2], size: [3.9, 2, 3.9] }] }));
    expect(walkRoomAt(full, standAfter(was, full, [6, 2], 'b'))).toBe('a');
    const none = walkWorld({ ...l, rooms: [], walls: [] });
    expect(standAfter(was, none, [6, 2], 'b')).toEqual([6, 2]);
  });

  it('in a door, also between rooms drawn along the faces of the wall, you stay in it', () => {
    const l = twoRooms(), apart = walkWorld({ ...l, rooms: [{ ...l.rooms[0]!, polygon: [[0, 0], [3.9, 0], [3.9, 4], [0, 4]] }, { ...l.rooms[1]!, polygon: [[4.1, 0], [8, 0], [8, 4], [4.1, 4]] }] });
    for (const w of [was, apart]) for (const x of [3.92, 4, 4.07]) expect(standAfter(w, w, [x, 2], 'a')).toEqual([x, 2]);
  });
});

describe('the mouse near an edge keeps turning', () => {
  const W = 1000, H = 600; // bands: 120 px at the sides, 72 px at the top and bottom
  it('does nothing away from the edges and outside the view', () => {
    expect(edgeLook(500, 300, W, H)).toEqual({ yaw: 0, pitch: 0 });
    expect(edgeLook(121, 73, W, H)).toEqual({ yaw: 0, pitch: 0 });
    expect(edgeLook(-1, 300, W, H)).toEqual({ yaw: 0, pitch: 0 });
    expect(edgeLook(500, 601, W, H)).toEqual({ yaw: 0, pitch: 0 });
    expect(edgeLook(NaN, 300, W, H)).toEqual({ yaw: 0, pitch: 0 });
  });
  it('grows evenly to the full speed at the edge: left turns left, top looks up', () => {
    expect(edgeLook(60, 300, W, H).yaw).toBeCloseTo(WALK.edgeTurn / 2);
    expect(edgeLook(0, 300, W, H).yaw).toBeCloseTo(WALK.edgeTurn);
    expect(edgeLook(1000, 300, W, H).yaw).toBeCloseTo(-WALK.edgeTurn);
    expect(edgeLook(500, 0, W, H).pitch).toBeCloseTo(WALK.edgePitch);
    expect(edgeLook(500, 564, W, H).pitch).toBeCloseTo(-WALK.edgePitch / 2);
    expect(edgeLook(30, 590, W, H).yaw).toBeGreaterThan(edgeLook(90, 590, W, H).yaw);
  });
  it('keeps a band of at least 48 px on a small view, never more than a third of it', () => {
    expect(edgeLook(24, 100, 300, 200).yaw).toBeCloseTo(WALK.edgeTurn / 2);
    expect(edgeLook(50, 50, 120, 100).yaw).toBeCloseTo(0);
  });
});

describe('with the pointer locked, every mouse move turns the view', () => {
  it('turns by a drag’s rate per pixel: right turns right, up looks up', () => {
    const t = lockedLook(100, -50)!;
    expect(t.yaw).toBeCloseTo(-100 * WALK.lookPerPx, 9);
    expect(t.pitch).toBeCloseTo(50 * WALK.lookPerPx, 9);
    expect(lockedLook(-3, 4)).toEqual({ yaw: 3 * WALK.lookPerPx, pitch: -4 * WALK.lookPerPx });
    expect(lockedLook(0, 0)).toEqual({ yaw: -0, pitch: -0 });
  });
  it('never runs out: many small moves add up to whole turns', () => {
    let yaw = 0;
    for (let i = 0; i < 1000; i++) yaw += lockedLook(10, 0)!.yaw;
    expect(yaw).toBeCloseTo(-10 * 1000 * WALK.lookPerPx, 6);
    expect(Math.abs(yaw)).toBeGreaterThan(4 * Math.PI);
  });
  it('drops one huge jump (as some browsers send right after locking) and moves that are not numbers', () => {
    expect(lockedLook(WALK.lockSpike, 0)).not.toBeNull();
    expect(lockedLook(WALK.lockSpike + 1, 0)).toBeNull();
    expect(lockedLook(0, -(WALK.lockSpike + 1))).toBeNull();
    expect(lockedLook(NaN, 0)).toBeNull();
    expect(lockedLook(0, Infinity)).toBeNull();
  });
  it('the look stops 80° up or down, however far the mouse goes', () => {
    let pitch = 0;
    for (let i = 0; i < 200; i++) pitch = clampPitch(pitch + lockedLook(0, -40)!.pitch);
    expect(pitch).toBeCloseTo(WALK.pitchMax);
  });
});
