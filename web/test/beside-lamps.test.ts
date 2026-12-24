import { describe, expect, it } from 'vitest';
import { besideLamps } from '../src/ui/look/places';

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
