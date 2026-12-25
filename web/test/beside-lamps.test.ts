import { describe, expect, it } from 'vitest';
import type { RoomMap } from '../src/lib/room-sight';
import { besideLamps, signLamps } from '../src/ui/look/places';

/** Small marks beside their lamps on a computer (docs/LOOK.md "Lamps"). */
const lamp = (id: string, x: number, y: number, half = 12, long = false) => ({ id, x, y, half, long });

describe('a small mark stands beside its lamp', () => {
  it('right of the shade, off it', () => {
    const { dx, dy } = besideLamps([lamp('a', 100, 100)], [lamp('a', 100, 100)]).get('a')!;
    expect(dy).toBe(0);
    expect(dx).toBeGreaterThan(12 + 7); // the shade, and half the biggest dot
  });
  it('goes to another side when a lamp is in the way, over a long low light, and under one behind a wall', () => {
    const all = [lamp('a', 100, 100), lamp('b', 124, 100)];
    expect(besideLamps([all[0]!], all).get('a')!.dx).toBeLessThan(0);
    const strip = lamp('s', 50, 50, 5, true);
    expect(besideLamps([strip], [strip]).get('s')!.dy).toBeLessThan(0);
    expect(besideLamps([{ ...lamp('h', 50, 50), hidden: true }], []).get('h')!.dy).toBeGreaterThan(0);
  });
  it('keeps its side while that is free', () => {
    const last = new Map([['a', 1]]), all = [lamp('a', 100, 100)];
    expect(besideLamps(all, all, last).get('a')!.dx).toBeLessThan(0);
    expect(last.get('a')).toBe(1);
  });
});

/** A picture of two rooms, 320 x 160 px, in spots of 8: the top of a wall down the middle, a window at the left edge. */
const room = (): RoomMap => {
  const cols = 40, rows = 20, at = new Int8Array(cols * rows), wall = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { at[j * cols + i] = i < 18 ? 0 : i < 22 ? -2 : 1; if (i < 5) wall[j * cols + i] = 2; }
  return { cell: 8, cols, rows, l: 0, t: 0, ids: ['a', 'b'], at, wall, busy: new Uint8Array(cols * rows), mid: [{ x: 72, y: 80 }, { x: 248, y: 80 }] };
};
const sign = (id: string, x: number, y: number, roomId = 'a', hidden = false) => ({ id, x, y, half: 10, roomId, hidden });

describe('a small mark stands on its lamp’s own room', () => {
  it('beside the shade on a short stem that ends on it', () => {
    const got = signLamps([sign('a', 90, 80)], [sign('a', 90, 80)], room()).get('a')!;
    expect(got.dx).toBeGreaterThan(10 + 11);
    expect(got.stem).toBeCloseTo(Math.hypot(got.dx, got.dy) - 8);
    expect(got.stem).toBeLessThan(30);
  });
  it('off the top of a wall, the room next door and a window', () => {
    expect(signLamps([sign('a', 130, 80)], [], room()).get('a')!.dx).toBeLessThan(0);
    expect(signLamps([sign('b', 190, 80, 'b')], [], room()).get('b')!.dx).toBeGreaterThan(0);
    expect(signLamps([sign('a', 60, 80)], [], room()).get('a')!.dx).toBeGreaterThan(0);
  });
  it('a lamp gone with the ceiling: in its very place, or a little aside when that is a wall’s top; never on a stem', () => {
    expect(signLamps([sign('a', 90, 80, 'a', true)], [], room()).get('a')).toEqual({ dx: 0, dy: 0, stem: 0 });
    const moved = signLamps([sign('a', 150, 80, 'a', true)], [], room()).get('a')!;
    expect(moved.dx).toBeLessThan(-10);
    expect(Math.hypot(moved.dx, moved.dy)).toBeLessThanOrEqual(42.01);
    expect(moved.stem).toBe(0);
  });
  it('a lamp gone with the ceiling hangs on a line over its spot on the floor, never far from its own place', () => {
    const over = (y: number) => signLamps([{ ...sign('a', 90, 40, 'a', true), foot: { x: 92, y, ring: true } }], [], room()).get('a')!;
    const got = over(130);
    expect(got.dy).toBeGreaterThan(20);
    expect(Math.hypot(got.dx, got.dy)).toBeLessThan(40);
    expect(got.stem).toBeCloseTo(Math.hypot(2, 90) - Math.hypot(got.dx, got.dy));
    expect(got.foot).toEqual({ dx: 2, dy: 90, ring: true });
    expect(over(60).foot).toBeUndefined(); // too short a line to be seen: just at its place
  });
  it('off the other lamps and their marks, and it keeps its place while that is nearly as good', () => {
    const all = [sign('a', 80, 80), sign('c', 106, 80)], got = signLamps(all, all, room()), m = (id: string, x: number) => ({ x: x + got.get(id)!.dx, y: 80 + got.get(id)!.dy });
    expect(Math.hypot(m('a', 80).x - m('c', 106).x, m('a', 80).y - m('c', 106).y)).toBeGreaterThanOrEqual(26);
    const last = new Map([['a', 8]]);
    expect(signLamps([sign('a', 90, 80)], [], room(), [], last).get('a')!.dx).toBeLessThan(0);
    expect(last.get('a')).toBe(8);
  });
});
