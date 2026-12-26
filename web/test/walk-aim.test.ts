/** Which lamp you mean while you walk (docs/WALK.md "Lamps"; src/lib/walk-aim.ts). */
import { describe, expect, it } from 'vitest';
import { canTouch } from '../src/lib/gait';
import { BESIDE, lampBeside, lampsByDot, wordsBeside, type Box, type Lamp } from '../src/lib/walk-aim';

const DEG = Math.PI / 180;
const table: Lamp = { id: 'table', at: [0.2, 0.9, -0.7] }, floor: Lamp = { id: 'floor', at: [-0.5, 1.5, -0.5] }, over: Lamp = { id: 'over', at: [0, 2.4, -0.2] }, far: Lamp = { id: 'far', at: [0, 1.2, -4] };

describe('a lamp beside you', () => {
  it('within reach of your hand and in front of you: no ceiling lamp over your head, none across the room, none behind you', () => {
    expect(lampBeside([over, far, table], [0, 0], 0)).toBe('table');
    expect(lampBeside([over, far], [0, 0], 0)).toBeNull();
    expect(lampBeside([table], [0, 0], Math.PI)).toBeNull();
    expect(lampBeside([], [0, 0], 0)).toBeNull();
    expect([canTouch([0, 0], table.at), canTouch([0, 0], over.at), canTouch([0, 0], far.at)]).toEqual([true, false, false]);
  });
  it('of two the one you look at more', () => {
    expect(lampBeside([table, floor], [0, 0], 0)).toBe('table');
    expect(lampBeside([table, floor], [0, 0], 45 * DEG)).toBe('floor'); // to your left
  });
  it('the one you mean stays the one a little longer: it does not flicker between two, or at the edge', () => {
    const off = Math.atan2(0.2, 0.7);
    expect(lampBeside([table], [0, 0], -off + BESIDE.angle + 0.05)).toBeNull();
    expect(lampBeside([table], [0, 0], -off + BESIDE.angle + 0.05, 'table')).toBe('table');
    expect(lampBeside([table], [0.2, 0.29], 0)).toBeNull();
    expect(lampBeside([table], [0.2, 0.29], 0, 'table')).toBe('table');
    expect(lampBeside([table], [0.2, 0.5], 0, 'table')).toBeNull();
  });
});

describe('a lamp near the dot, for a thumb', () => {
  it('up to five degrees off, the nearest to the dot first, seen from the camera', () => {
    const at = (deg: number, m: number): [number, number, number] => [Math.sin(deg * DEG) * m, 1.6, -Math.cos(deg * DEG) * m];
    const lamps = [{ id: 'a', at: at(4, 3) }, { id: 'b', at: at(-2, 5) }, { id: 'c', at: at(7, 3) }, { id: 'd', at: at(0, 12) }];
    expect(lampsByDot(lamps, [0, 1.6, 0], 0, 0).map((l) => l.id)).toEqual(['b', 'a']);
    expect(lampsByDot([{ id: 'up', at: [0, 1.6 + Math.tan(20 * DEG) * 3, -3] }], [0, 1.6, 0], 0, 20 * DEG).map((l) => l.id)).toEqual(['up']);
    expect(lampsByDot([{ id: 'left', at: [-3, 1.6, 0] }], [0, 1.6, 0], 90 * DEG, 0).map((l) => l.id)).toEqual(['left']);
  });
});

describe('where a lamp’s words go', () => {
  const area: Box = { x0: 12, y0: 12, x1: 390, y1: 796 }, size = [136, 50] as const;
  const on = (a: Box, p: { x: number; y: number }) => p.x < a.x1 && p.x + size[0] > a.x0 && p.y < a.y1 && p.y + size[1] > a.y0;
  it('beside it, on the side you are not on, and on neither of you', () => {
    const lamp: Box = { x0: 168, y0: 360, x1: 210, y1: 500 }, you: Box = { x0: 180, y0: 390, x1: 305, y1: 700 };
    const p = wordsBeside(size, lamp, you, area, []);
    expect([p.side, on(lamp, p), on(you, p)]).toEqual(['left', false, false]);
    expect(wordsBeside(size, { ...lamp, x0: 190, x1: 230 }, { ...you, x0: 60, x1: 180 }, area, []).side).toBe('right');
  });
  it('over or under one that fills the width, and clear of the buttons', () => {
    const wide: Box = { x0: 20, y0: 300, x1: 380, y1: 400 }, p = wordsBeside(size, wide, null, area, [{ x0: 12, y0: 200, x1: 390, y1: 290 }]);
    expect([p.side, on(wide, p)]).toEqual(['under', false]);
  });
  it('slides along over the lamp when every side has a key on it: a very small phone', () => {
    const lamp: Box = { x0: 180, y0: 360, x1: 220, y1: 500 }, keys: Box[] = [{ x0: 0, y0: 220, x1: 190, y1: 700 }, { x0: 190, y0: 360, x1: 402, y1: 700 }];
    const p = wordsBeside(size, lamp, null, area, keys);
    expect(p.side).toBe('over');
    expect([...keys, lamp].map((k) => on(k, p))).toEqual([false, false, false]);
  });
  it('stays on its side while that is about as good', () => {
    const lamp: Box = { x0: 180, y0: 360, x1: 220, y1: 500 };
    expect(wordsBeside(size, lamp, null, area, []).side).toBe('left');
    expect(wordsBeside(size, lamp, null, area, [], 'right').side).toBe('right');
  });
});
