import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { furnitureShadow, homeLight, lightKey, roomBounds, SUN } from '../src/lib/plan-light';

/** One room 4 x 3 m, a window in the top wall (faces the sun) and one in the bottom wall (does not). */
const room = (): HomeLayout => ({
  version: 1, placeholder: false,
  rooms: [{ id: 'a', name: 'A', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] }],
  walls: [
    { a: [0, 0], b: [4, 0], thickness: 0.2, openings: [{ id: 'n', at: 2, width: 1.2, kind: 'window' }] },
    { a: [4, 3], b: [0, 3], thickness: 0.2, openings: [{ id: 's', at: 2, width: 1, kind: 'window' }] },
  ],
  furniture: [], fixtures: [],
} as unknown as HomeLayout);

describe('homeLight', () => {
  it('has one sun, from the top left', () => {
    expect(Math.hypot(SUN[0], SUN[1])).toBeCloseTo(1);
    expect(SUN[0]).toBeGreaterThan(0);
    expect(SUN[1]).toBeGreaterThan(0);
  });
  it('throws a sunlit patch from a window facing the sun, with bar shadows, into its room', () => {
    const { patches, glows } = homeLight(room());
    expect(patches).toHaveLength(1);
    const p = patches[0]!;
    expect(p.room).toBe(0);
    expect(p.from[1]).toBeCloseTo(0.1); // the wall's inside face
    expect(p.to[0]).toBeGreaterThan(p.from[0]);
    expect(p.to[1]).toBeGreaterThan(p.from[1]);
    expect(p.bars.length).toBeGreaterThanOrEqual(2); // a bar between panes, and the cross bar
    expect(glows).toHaveLength(1);
    expect(glows[0]!.c[1]).toBeLessThan(3);
    expect(glows[0]!.c[1]).toBeGreaterThan(2);
  });
  it('lights the demo home through its top and left windows', () => {
    const { patches, glows } = homeLight(demoLayout as unknown as HomeLayout);
    expect(patches.length).toBe(6);
    expect(glows.length).toBeGreaterThan(0);
  });
  it('keys the light on walls and rooms only', () => {
    const a = room(), b = room();
    b.furniture = [{ id: 'x', kind: 'sofa', roomId: 'a', position: [1, 0, 1] }] as HomeLayout['furniture'];
    expect(lightKey(a)).toBe(lightKey(b));
    b.walls[0]!.openings![0]!.width = 1.4;
    expect(lightKey(a)).not.toBe(lightKey(b));
  });
  it('bounds the rooms with a margin', () => {
    expect(roomBounds(room().rooms, 0.5)).toEqual({ x0: -0.5, y0: -0.5, x1: 4.5, y1: 3.5 });
    expect(roomBounds([])).toBeNull();
  });
});

describe('furnitureShadow', () => {
  it('falls with the light, longer for taller pieces, and not at all for a rug', () => {
    const low = furnitureShadow({ kind: 'coffee_table', size: [1, 0.4, 0.6], position: [0, 0, 0] });
    const tall = furnitureShadow({ kind: 'wardrobe', size: [1.4, 2.1, 0.6], position: [0, 0, 0] });
    expect(Math.sign(low.dx)).toBe(1);
    expect(Math.sign(low.dy)).toBe(1);
    expect(Math.hypot(tall.dx, tall.dy)).toBeGreaterThan(Math.hypot(low.dx, low.dy));
    expect(tall.blur).toBeGreaterThan(low.blur);
    expect(furnitureShadow({ kind: 'rug', size: [2, 0.01, 1.4], position: [0, 0, 0] })).toMatchObject({ dx: 0, dy: 0 });
  });
});
