import { describe, expect, it } from 'vitest';
import type { HomeLayout, HomeState, Light } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { pointInPolygon, polygonCentroid, validate, type Point } from '../src/lib/layout-edit';
import { OTHER_ROOM, unlinkedCopy, unplacedLights } from '../src/lib/placement';
import { footprint, isSampleHome, otherHome, roomsFromHue } from '../src/lib/rooms-from-hue';
import { isFree, walkWorld, WALK } from '../src/lib/walk';
import { light } from './fake-provider';

const sample = demo as unknown as HomeLayout;

/** A bridge with `n` rooms of lamps, one room with none, and `loose` lamps in no room. */
function bridge(n: number, per = 2, loose = 0): HomeState {
  const rooms = Array.from({ length: n }, (_, i) => ({ id: `h${i}`, name: `Room ${i + 1}`, archetype: 'bedroom' as const, lightIds: [] as string[] }));
  const lights: Light[] = rooms.flatMap((r) => Array.from({ length: per }, (_, j) => light(`${r.id}-${j}`, { roomId: r.id })));
  for (let i = 0; i < loose; i++) lights.push(light(`loose-${i}`, { roomId: null }));
  return {
    source: 'hue', fetchedAt: '', hueScenes: [], lights,
    rooms: [...rooms, { id: 'empty', name: 'No lamps', archetype: 'other', lightIds: [] }],
  };
}

/** Every room you can walk to from the middle of the first, on a 10 cm grid. */
function reached(layout: HomeLayout): number {
  const world = walkWorld(layout), step = 0.1;
  const start = polygonCentroid(layout.rooms[0]!.polygon);
  const key = (i: number, j: number) => `${i},${j}`;
  const seen = new Set([key(0, 0)]), queue: [number, number][] = [[0, 0]], rooms = new Set<string>();
  const box = footprint(layout)!;
  while (queue.length) {
    const [i, j] = queue.pop()!;
    const p: Point = [start[0] + i * step, start[1] + j * step];
    for (const r of layout.rooms) if (pointInPolygon(p, r.polygon)) rooms.add(r.id);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const a = i + di, b = j + dj, q: Point = [start[0] + a * step, start[1] + b * step];
      if (seen.has(key(a, b)) || q[0] < box[0] || q[0] > box[2] || q[1] < box[1] || q[1] > box[3]) continue;
      // Furniture is none: only walls stand in the way, and a door's width lets you by.
      if (!isFree(world, q, WALK.radius)) continue;
      seen.add(key(a, b));
      queue.push([a, b]);
    }
  }
  return rooms.size;
}

describe('a home from the Hue rooms', () => {
  it('draws one box per Hue room with lamps, named and linked as in Hue', () => {
    const l = roomsFromHue(bridge(3))!;
    expect(l.rooms.map((r) => r.name)).toEqual(['Room 1', 'Room 2', 'Room 3']);
    expect(l.rooms.map((r) => r.hueRoomId)).toEqual(['h0', 'h1', 'h2']);
    expect(l.placeholder).toBe(false);
  });

  for (const tall of [false, true]) {
    for (const n of [1, 2, 3, 4, 7, 12]) {
      it(`is a sound home with ${n} rooms, ${tall ? 'tall' : 'wide'}: no warnings, a window each, every room walked to`, () => {
        const home = bridge(n, 4, n % 3);
        const l = roomsFromHue(home, { tall })!;
        expect(validate(l)).toEqual([]);
        const windows = l.walls.flatMap((w) => (w.openings ?? []).filter((o) => o.kind === 'window'));
        expect(windows).toHaveLength(l.rooms.length);
        expect(new Set(windows.map((o) => o.id).filter(Boolean)).size).toBe(windows.length);
        expect(reached(l)).toBe(l.rooms.length);
        const [x0, z0, x1, z1] = footprint(l)!;
        if (n > 4) expect(z1 - z0 > x1 - x0).toBe(tall);
      });
    }
  }

  it('places every lamp in its own room, no two on one spot', () => {
    const home = bridge(3, 9, 2);
    const l = roomsFromHue(home)!;
    expect(unplacedLights(l, home)).toEqual([]);
    for (const light of home.lights) {
      const f = l.fixtures.find((x) => x.hueLightId === light.id)!;
      const room = l.rooms.find((r) => r.id === f.roomId)!;
      expect(room.hueRoomId).toBe(light.roomId ?? undefined);
      if (!light.roomId) expect(room.name).toBe(OTHER_ROOM);
    }
    for (const a of l.fixtures) {
      for (const b of l.fixtures) if (a !== b) expect(Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2])).toBeGreaterThan(0.04);
    }
  });

  it('draws nothing from a bridge with no lamp', () => {
    expect(roomsFromHue(bridge(0))).toBeNull();
  });
});

describe('the untouched sample home', () => {
  const copy = () => structuredClone(sample);

  it('is the example, linked or not, named or moved on the map or not', () => {
    expect(isSampleHome(sample)).toBe(true);
    expect(isSampleHome(unlinkedCopy(sample))).toBe(true);
    expect(isSampleHome({ ...copy(), placeholder: false, version: 4, name: 'Ours', site: { lat: 1, lon: 2, northDeg: 0 } as HomeLayout['site'] })).toBe(true);
  });

  it('is never a plan the owner made', () => {
    const moved = { ...copy(), placeholder: false };
    moved.fixtures[0]!.position = [1, moved.fixtures[0]!.position[1], 1];
    expect(isSampleHome(moved)).toBe(false);
    const wall = { ...copy(), placeholder: false };
    wall.walls.pop();
    expect(isSampleHome(wall)).toBe(false);
    const room = { ...copy(), placeholder: false };
    room.rooms[0]!.name = 'Stue';
    expect(isSampleHome(room)).toBe(false);
    const added = { ...copy(), placeholder: false };
    added.fixtures.push({ ...added.fixtures[0]!, id: 'fx-1' });
    expect(isSampleHome(added)).toBe(false);
    expect(isSampleHome({ ...roomsFromHue(bridge(2))! })).toBe(false);
  });
});

describe('another home altogether', () => {
  it('is one much bigger, smaller or elsewhere; a wall nudged is not', () => {
    expect(otherHome([0, 0, 10, 8], [0, 0, 10.5, 8])).toBe(false);
    expect(otherHome([0, 0, 10, 8], [0, 0, 8, 20])).toBe(true);
    expect(otherHome([0, 0, 10, 8], [20, 0, 30, 8])).toBe(true);
    expect(footprint({ ...sample, walls: [] })).toBeNull();
  });
});
