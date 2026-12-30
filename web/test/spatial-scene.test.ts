import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import { spreadLights, spreadWhy, windowSpots } from '../src/lib/spatial-scene';

const fixture = (id: string, x: number, z: number, roomId = 'r') => ({ id: `f-${id}`, kind: 'ceiling' as const, roomId, position: [x, 2.4, z] as [number, number, number], hueLightId: id });
/** A room 6 m by 4 m with a window in the middle of its top wall, and a window of another room far off. */
const layout = (windows = true): HomeLayout => ({
  version: 1, name: 't', placeholder: false, furniture: [],
  rooms: [{ id: 'r', name: 'Room', archetype: 'living_room', polygon: [[0, 0], [6, 0], [6, 4], [0, 4]] }],
  walls: [
    { a: [0, 0], b: [6, 0], openings: windows ? [{ id: 'w1', at: 3, width: 1, kind: 'window' }, { at: 5, width: 1, kind: 'door' }] : [] },
    { a: [20, 0], b: [20, 4], openings: windows ? [{ id: 'w2', at: 2, width: 1, kind: 'window' }] : [] },
  ],
  fixtures: [fixture('left', 1, 2), fixture('mid', 3, 1), fixture('right', 5, 3.5)],
});
const A = { x: 0.6, y: 0.4 }, B = { x: 0.2, y: 0.2 };

describe('spread by place (docs/MODES.md "Spread by place")', () => {
  it('finds the windows from the middle of each', () => {
    expect(windowSpots(layout())).toEqual([[3, 0], [20, 2]]);
  });

  it('left to right: the first colour at the left, the last at the right, a mix between', () => {
    const got = spreadLights(['right', 'left', 'mid', 'off-plan'], layout(), [A, B], 'across');
    expect(got.left).toEqual({ on: true, brightness: 70, xy: A });
    expect(got.right!.xy).toEqual(B);
    expect(got.mid!.xy).toEqual({ x: 0.4, y: 0.3 });
    expect(got['off-plan']!.xy).toEqual({ x: 0.4, y: 0.3 });
  });

  it('gives every bulb of one lamp the colour of its place', () => {
    const l = layout();
    l.fixtures[0]!.bulbs = ['left-2'];
    const got = spreadLights(['left', 'left-2', 'right'], l, [A, B], 'across');
    expect(got['left-2']).toEqual(got.left);
    expect(got.left!.xy).toEqual(A);
  });

  it('window to wall: the lamp nearest its room’s window gets the first colour', () => {
    const got = spreadLights(['left', 'mid', 'right'], layout(), [A, B], 'window');
    expect(got.mid!.xy).toEqual(A);
    expect(got.right!.xy).toEqual(B);
    expect(got.left!.xy!.x).toBeLessThan(A.x);
  });

  it('says why a way can not be used', () => {
    expect(spreadWhy(['left', 'mid'], layout(), 'across')).toBeNull();
    expect(spreadWhy(['left', 'nobody'], layout(), 'across')).toBe('Put at least two of these lamps on the plan first.');
    expect(spreadWhy(['left', 'mid'], layout(false), 'window')).toBe('There is no window on your plan.');
    expect(spreadWhy(['left', 'mid'], layout(false), 'across')).toBeNull();
  });
});
