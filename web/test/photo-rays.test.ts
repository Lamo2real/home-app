import { describe, expect, it } from 'vitest';
import { cast, lampPoint, LAMP_ID, photoWorld, sees } from '../src/lib/photo-rays';
import { twoRooms } from './helpers';

/** The home as plain blocks (docs/LOOK.md "Photographs"). */
describe('what a line of sight meets', () => {
  const w = photoWorld(twoRooms());
  it('a wall, at its near face, facing you', () => {
    const h = cast(w, [2, 1.4, 1.5], [-1, 0, 0]);
    expect(h).toMatchObject({ what: 'wall' });
    expect(h.t).toBeCloseTo(1.9);
    expect(h.n[0]).toBeCloseTo(1);
  });
  it('the floor and the ceiling, each in its own colour', () => {
    expect(cast(w, [1, 1, 1], [0, -1, 0])).toMatchObject({ what: 'floor', t: 1 });
    expect(cast(w, [1, 1, 1], [0, 1, 0])).toMatchObject({ what: 'ceiling', t: 1.5 });
    expect(cast(w, [1, 1, 1], [0, -1, 0]).albedo).not.toEqual(cast(w, [6, 1, 1], [0, -1, 0]).albedo); // wood and tile
  });
  it('goes through an open door, stops at glass, and never leaves by the front door', () => {
    const through = cast(w, [2, 1.4, 1.5], [1, 0, 0]);
    expect(through.t).toBeCloseTo(5.9); // the outer door is shut: its wall is what you meet
    expect(through.what).toBe('wall');
    expect(cast(w, [2, 1.4, 1.5], [0, 0, -1]).what).toBe('window');
    expect(cast(w, [2, 0.4, 1.5], [0, 0, -1]).what).toBe('wall'); // under the sill
  });
  it('furniture stands in the way and says whose it is; lampshades only for a camera', () => {
    expect(cast(w, [2, 0.4, 0.5], [0, 0, 1])).toMatchObject({ what: 'thing', roomId: 'a' });
    const at: [number, number, number] = [2.5, 1.45, 0.5];
    expect(cast(w, at, [-1, 0, 0]).what).toBe('wall');
    const shade = cast(w, at, [-1, 0, 0], 30, true);
    expect(shade.what).toBe('thing');
    expect(shade.id).toBeGreaterThanOrEqual(LAMP_ID);
  });
  it('sees says whether two points are in sight of each other', () => {
    expect(sees(w, [1, 1.4, 1.5], [6, 1.4, 1.5])).toBe(true); // through the door
    expect(sees(w, [1, 1.4, 0.3], [6, 1.4, 0.3])).toBe(false);
  });
});

it('windows are where the light comes in: only the ones to the outside, facing in', () => {
  const [p, ...more] = photoWorld(twoRooms()).portals;
  expect(more).toEqual([]);
  expect(p).toMatchObject({ roomId: 'a', half: 0.8 });
  expect(p!.into[1]).toBeCloseTo(1);
  expect(p!.area).toBeCloseTo(1.6 * 1.4);
});

it('a lamp shines from its shade, not from its hook or its foot', () => {
  expect(lampPoint({ kind: 'pendant', position: [1, 2.5, 1] } as never, 2.5)[1]).toBeCloseTo(1.75);
  expect(lampPoint({ kind: 'floor_lamp', position: [1, 0, 1] } as never, 2.5)[1]).toBeCloseTo(1.45);
  expect(lampPoint({ kind: 'wall', position: [1, 1.8, 1] } as never, 2.5)[1]).toBe(1.8);
});

it('broken numbers in a layout make no block and no crash', () => {
  const l = twoRooms();
  (l.walls[0] as { b: number[] }).b = [0, 0];
  (l.furniture[0] as { position: number[] }).position = [NaN, 0, 1];
  expect(() => photoWorld(l)).not.toThrow();
  expect(photoWorld(l).blocks.every((b) => [b.x, b.z, b.hw, b.hd].every(Number.isFinite))).toBe(true);
});
