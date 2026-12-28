/** lib/seat-home.ts (docs/BUILDING.md "Against the outside wall"): a made-up flat in a made-up block. */
import { describe, expect, it } from 'vitest';
import type { Building, LayoutRoom, Wall } from '../../shared/contract';
import { planToEnu, turnBuilding, type P2 } from '../src/lib/building';
import { seatHome } from '../src/lib/seat-home';
import { demoHomeLayout } from '../src/providers/demo';

const square = (x0: number, z0: number, x1: number, z1: number): P2[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const room = (id: string, polygon: P2[]): LayoutRoom => ({ id, name: id, archetype: 'living_room', polygon });
const wall = (a: P2, b: P2, windows: number[] = []): Wall =>
  ({ a, b, thickness: 0.2, openings: windows.map((at, i) => ({ id: `w${i}`, at, width: 1.2, kind: 'window' as const })) });

/** A 6 × 8 m flat of two rooms, its windows to the west (and to the north when `corner`). */
const flat = (corner = false) => ({
  rooms: [room('a', square(0, 0, 6, 4)), room('b', square(0, 4, 6, 8))],
  walls: [wall([0, 0], [0, 8], [2, 6]), wall([0, 0], [6, 0], corner ? [3] : []), wall([6, 0], [6, 8]), wall([0, 8], [6, 8]), wall([0, 4], [6, 4])],
});
const block = (footprint: P2[]): Building => ({ footprint, levels: 5, levelHeight: 3, floor: 2, roof: 'flat', origin: [1, 1] });
/** The least x and z of the building's outline. */
const least = (b: Building): P2 => [Math.min(...b.footprint.map((p) => p[0])), Math.min(...b.footprint.map((p) => p[1]))];

describe('the home against its building', () => {
  it('brings the outside wall flush with the window wall', () => {
    const { rooms, walls } = flat(), from = block(square(-3, -10, 20, 18));
    const { building, turn } = seatHome(from, rooms, walls);
    expect(turn).toBe(0);
    // The wall's middle is at x 0 and it is 0.2 thick: the house ends at its outer face.
    expect(least(building)[0]).toBeCloseTo(-0.1, 2);
    expect(least(building)[1]).toBeCloseTo(-10, 2);
    // The photo's pin goes with the house.
    expect(building.origin[0]).toBeCloseTo(3.9, 2);
  });

  it('sets both sides of a corner flat flush', () => {
    const { rooms, walls } = flat(true);
    const [x, z] = least(seatHome(block(square(-3, -2.5, 20, 18)), rooms, walls).building);
    expect(x).toBeCloseTo(-0.1, 2);
    expect(z).toBeCloseTo(-0.1, 2);
  });

  it('turns a building that stands askew, and says by how much north goes with it', () => {
    const { rooms, walls } = flat(), askew = turnBuilding(block(square(-3, -10, 20, 18)), 8, [3, 4]);
    const { building, turn } = seatHome(askew, rooms, walls);
    expect(turn).toBeCloseTo(-8, 1);
    const west = building.footprint.filter((p) => Math.abs(p[0] + 0.1) < 0.05);
    expect(west).toHaveLength(2);
    // With north turned by the same degrees the house keeps its bearing in the world: only the home turned in it.
    const bearing = (b: Building, north: number) => {
      const [p, q] = [b.footprint[0]!, b.footprint[1]!].map((c) => planToEnu(c, north, b.origin));
      return Math.atan2(q![1] - p![1], q![0] - p![0]);
    };
    expect(bearing(building, turn)).toBeCloseTo(bearing(askew, 0), 3);
  });

  it('brings a home drawn past the wall back inside', () => {
    const { rooms, walls } = flat();
    expect(least(seatHome(block(square(1.5, -10, 24, 18)), rooms, walls).building)[0]).toBeCloseTo(-0.1, 2);
  });

  it('takes the courtyard when the windows look into it', () => {
    const { rooms, walls } = flat();
    const yard = { ...block(square(-30, -20, 20, 25)), holes: [square(-12, -8, -4, 14)] };
    const { building } = seatHome(yard, rooms, walls);
    expect(Math.max(...building.holes![0]!.map((p) => p[0]))).toBeCloseTo(-0.1, 2);
  });

  it('uses the outside walls when no window is drawn', () => {
    const { rooms, walls } = flat();
    const bare = walls.map((w) => ({ ...w, openings: [] }));
    expect(least(seatHome(block(square(-2, -10, 30, 30)), rooms, bare).building)[0]).toBeCloseTo(-0.06, 2);
  });

  it('leaves a home that already stands against its walls, the demo home among them', () => {
    const { rooms, walls } = flat(), snug = block(square(-0.2, -5, 20, 14));
    expect(seatHome(snug, rooms, walls).building).toBe(snug);
    const demo = demoHomeLayout();
    expect(seatHome(demo.building!, demo.rooms, demo.walls)).toEqual({ building: demo.building, turn: 0 });
  });

  it('is not turned by a cut-off corner of the building', () => {
    const { rooms, walls } = flat();
    for (const corner of [[[-3, 0], [-1.6, -1.4]], [[-4, 3], [-1, 0], [2, -3]]] as P2[][]) {
      const from = block([...corner, [20, corner.at(-1)![1]], [20, 18], [corner[0]![0], 18]]);
      const { building, turn } = seatHome(from, rooms, walls);
      expect(turn).toBe(0);
      expect(least(building)[0]).toBeCloseTo(-0.1, 2);
    }
  });

  it('keeps to the straight fronts when the compass is off beside a cut-off corner', () => {
    const { rooms, walls } = flat();
    for (const [corner, off] of [[[[-0.5, 2.5], [2.5, -0.5]], -12], [[[-1, 3.2], [3.2, -1]], -15], [[[-4, 3], [-1, 0], [2, -3]], 20]] as [P2[], number][]) {
      const from = block([...corner, [30, corner.at(-1)![1]], [30, 30], [corner[0]![0], 30]]);
      expect(seatHome(turnBuilding(from, off, [3, 4]), rooms, walls).turn).toBeCloseTo(-off, 1);
    }
  });

  it('is not tipped by one slanted wall inside the home', () => {
    const skew = [room('a', [[0, 0], [8, 0], [8, 8], [2, 8]])];
    const { building, turn } = seatHome(block(square(-10, -0.1, 20, 20)), skew, [wall([0, 0], [8, 0], [4])]);
    expect(turn).toBe(0);
    expect(building.footprint[0]).toEqual([-10, -0.1]);
  });

  it('measures by a house file\'s own walls when those are drawn, yard and all', () => {
    const { rooms, walls } = flat(), from = block(square(-20, -10, 20, 18));
    const file = { footprint: from.footprint, holes: [square(-12, -4, -0.1, 14)] };
    expect(seatHome(from, rooms, walls, file).building).toBe(from);
  });

  it('keeps the first side flush when the other wall of the building is slanted', () => {
    const { rooms, walls } = flat(true);
    const { building, turn } = seatHome(block([[-3, -3], [20, -11.37], [20, 18], [-3, 18]]), rooms, walls);
    expect(turn).toBe(0);
    expect(least(building)[0]).toBeCloseTo(-0.1, 2);
  });

  it('is not turned by the windows in the slanted sides of a bay', () => {
    const bay: P2[] = [[0, 0], [6, 0], [6, 8], [0, 8], [0, 6], [-0.8, 5.2], [-0.8, 3.8], [0, 3]];
    const side = (a: P2, b: P2): Wall => ({ ...wall(a, b), openings: [{ id: `${a}`, at: Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, width: 0.8, kind: 'window' }] });
    const walls = [wall([0, 0], [0, 3], [1.5]), wall([0, 8], [0, 6], [1]), side([0, 3], [-0.8, 3.8]), side([-0.8, 5.2], [0, 6])];
    const { building, turn } = seatHome(block(square(-3, -10, 20, 18)), [room('a', bay)], walls);
    expect(turn).toBe(0);
    expect(least(building)[0]).toBeCloseTo(-0.1, 2);
  });

  it('lets a balcony hang outside the wall', () => {
    const { rooms, walls } = flat();
    const balcony: LayoutRoom = { id: 'x', name: 'x', archetype: 'balcony', polygon: square(-1.5, 0, 0, 8) };
    expect(least(seatHome(block(square(-7, -10, 20, 18)), [...rooms, balcony], walls).building)[0]).toBeCloseTo(-0.1, 2);
  });

  it('does nothing without rooms', () => {
    const from = block(square(-3, -10, 20, 18));
    expect(seatHome(from, [], []).building).toBe(from);
  });
});
