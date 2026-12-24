/** What walls hide while you walk (docs/WALK.md "Cheap"). */
import { describe, expect, it } from 'vitest';
import type { HomeLayout, Wall } from '../../shared/contract';
import { clearOfWalls, hidden, solids } from '../src/lib/walk-seen';

/** Two rooms side by side, 4 m each, with a door in the wall between them at z 1. */
const wall = (a: [number, number], b: [number, number], openings: Wall['openings'] = [], height?: number): Wall => ({ a, b, openings, ...(height ? { height } : {}) });
const home = (between: Wall) => ({ walls: [wall([0, 0], [8, 0]), wall([8, 0], [8, 4]), wall([8, 4], [0, 4]), wall([0, 4], [0, 0]), between] }) as unknown as HomeLayout;
const door = { id: 'd', type: 'door', at: 1, width: 0.8, height: 2, sill: 0 } as unknown as NonNullable<Wall['openings']>[number];
const box = (x: number, z: number, r = 0.4) => ({ x0: x - r, x1: x + r, z0: z - r, z1: z + r });

describe('what walls hide', () => {
  const walls = solids(home(wall([4, 0], [4, 4], [door])), 2.5);
  it('hides what stands behind a wall, and shows what is in the same room', () => {
    expect(hidden([2, 3], walls, box(6, 3))).toBe(true);
    expect(hidden([2, 3], walls, box(3, 1))).toBe(false);
  });
  it('shows what can be seen through a door, even a sliver of it', () => {
    expect(hidden([2, 1], walls, box(6, 1))).toBe(false);
    // From (2, 1) the door's edge at z 1.4 lets you see up to z 1.8 at x 6: half a hand of this box.
    expect(hidden([2, 1], walls, box(6, 2.15))).toBe(false);
    expect(hidden([2, 1], walls, box(7, 3.4))).toBe(true);
  });
  it('sees over a wall that does not reach the ceiling, and past one that is open', () => {
    expect(hidden([2, 3], solids(home(wall([4, 0], [4, 4], [], 1.2)), 2.5), box(6, 3))).toBe(false);
    expect(hidden([2, 3], walls.filter((w) => w.wall !== 4), box(6, 3))).toBe(false);
  });
  it('counts two walls that meet in a corner as one, and never hides what you stand in', () => {
    const corner = solids({ walls: [wall([4, 0], [4, 2]), wall([4, 2], [8, 2])] } as unknown as HomeLayout, 2.5);
    expect(hidden([2, 3], corner, box(5, 1.3, 0.3))).toBe(true);
    expect(hidden([2, 3], walls, box(2, 3))).toBe(false);
  });
  it('hides nothing from inside a wall', () => {
    expect(clearOfWalls([3.8, 3], walls)).toBe(false);
    expect(clearOfWalls([2, 3], walls)).toBe(true);
  });
  it('finds both sides of the half turn behind you', () => { expect(hidden([6, 3], walls, box(2, 3))).toBe(true); });
});
