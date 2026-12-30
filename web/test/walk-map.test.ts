/** The small map while you walk (docs/WALK.md "The small map"; src/lib/walk-map.ts). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { readWalkMap, rememberWalkMap, walkMapOf } from '../src/lib/walk-map';
import { memoryStorage } from './fake-provider';

const layout = demo as unknown as HomeLayout;
beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });

describe('the small map', () => {
  it('shows every room and every lamp that can be switched, all of the home inside a square', () => {
    const m = walkMapOf(layout), [x, y, w, h] = m.box;
    expect(m.rooms.map((r) => r.name)).toEqual(layout.rooms.map((r) => r.name));
    expect(m.lamps).toHaveLength(layout.fixtures.filter((f) => f.hueLightId).length);
    expect(w).toBe(h);
    for (const { at } of m.lamps) { expect(at[0]).toBeGreaterThan(x); expect(at[0]).toBeLessThan(x + w); expect(at[1]).toBeGreaterThan(y); expect(at[1]).toBeLessThan(y + h); }
    for (const r of m.rooms) expect(r.path).toMatch(/^M-?[\d.]+ -?[\d.]+(L-?[\d.]+ -?[\d.]+){3,}Z$/);
  });
  it('knows every bulb of a lamp, so one that is on lights it', () => {
    const l = structuredClone(layout), lamp = l.fixtures.find((f) => f.hueLightId)!;
    lamp.bulbs = ['second'];
    expect(walkMapOf(l).lamps.find((x) => x.id === lamp.id)!.lights).toEqual([lamp.hueLightId, 'second']);
  });
  it('its walls are open where a door is', () => {
    const long = (l: HomeLayout) => [...walkMapOf(l).walls.matchAll(/M(\S+) (\S+)L(\S+) (\S+?)(?=M|$)/g)].reduce((n, [, a, b, c, d]) => n + Math.hypot(Number(c) - Number(a), Number(d) - Number(b)), 0);
    const shut: HomeLayout = { ...layout, walls: layout.walls.map((w) => ({ ...w, openings: w.openings?.filter((o) => o.kind !== 'door') })) };
    expect(long(shut) - long(layout)).toBeGreaterThan(0.7 * 4);
  });
  it('a home not drawn yet is an empty map, not an error', () => {
    expect(walkMapOf({ ...layout, rooms: [], walls: [], fixtures: [], furniture: [] })).toMatchObject({ box: [-0.5, -0.5, 1, 1], tight: [-0.5, -0.5, 1, 1], rooms: [], walls: '', lamps: [] });
  });
  it('is there on a computer and waits to be asked for on a phone; then as you left it', () => {
    expect([readWalkMap(false), readWalkMap(true)]).toEqual([true, false]);
    rememberWalkMap(true);
    expect(readWalkMap(true)).toBe(true);
    rememberWalkMap(false);
    expect(readWalkMap(false)).toBe(false);
  });
});
