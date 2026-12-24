/** A game controller while you walk (docs/WALK.md "A game controller"; src/lib/walk-pad.ts). */
import { describe, expect, it } from 'vitest';
import { PAD, PAD_AT_REST, padIn, readPad, stickOf, type PadLike } from '../src/lib/walk-pad';

const pad = (axes: number[] = [0, 0, 0, 0], down: number[] = [], over: Partial<PadLike> = {}): PadLike =>
  ({ mapping: 'standard', connected: true, axes, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })), ...over });

describe('a stick', () => {
  it('does nothing near its middle, however it points, and all of it at its end', () => {
    expect(stickOf(0.1, 0.1)).toEqual([0, 0]);
    expect(stickOf(0, 0)).toEqual([0, 0]);
    expect(stickOf(0, -1)).toEqual([0, -1]);
    const [x, y] = stickOf(1, 1); // a square one's corner is no faster
    expect(Math.hypot(x, y)).toBeCloseTo(1, 9);
    expect(stickOf(PAD.dead + 0.001, 0)[0]).toBeLessThan(0.01); // and it starts from nothing, with no jump
  });
  it('for looking, a little push is slow and a full one half a turn a second', () => {
    const look = (v: number) => readPad(pad([0, 0, v, 0]), PAD_AT_REST).input.look![0];
    expect(look(1)).toBeCloseTo(-Math.PI, 9); // to the right
    expect(Math.abs(look(0.5))).toBeLessThan(Math.PI * 0.25);
    expect(readPad(pad([0, 0, 0, -1]), PAD_AT_REST).input.look![1]).toBeGreaterThan(1); // pushed away, you look up
  });
});

describe('a pad', () => {
  it('walks the way the left stick points', () => {
    expect(readPad(pad([0, -1, 0, 0]), PAD_AT_REST).input).toMatchObject({ forward: 1, right: 0, run: false });
    expect(readPad(pad([1, 0, 0, 0]), PAD_AT_REST).input).toMatchObject({ forward: 0, right: 1 });
  });
  it('each press counts once, however long it is held', () => {
    const first = readPad(pad(undefined, [0, 3]), PAD_AT_REST), held = readPad(pad(undefined, [0, 3]), first.was), again = readPad(pad(undefined, [0]), readPad(pad(), held.was).was);
    expect([first.presses, held.presses, again.presses]).toEqual([['use', 'eyes'], [], ['use']]);
    expect(readPad(pad(undefined, [2, 4, 5, 8, 9, 11]), PAD_AT_REST).presses).toEqual(['measure', 'before', 'after', 'map', 'leave', 'level']);
    expect(readPad(pad(undefined, [1, 12, 16]), PAD_AT_REST).presses).toEqual([]);
  });
  it('pressing the left stick runs until you let it go; a trigger runs while it is held', () => {
    const go = [0, -1, 0, 0], on = readPad(pad(go, [10]), PAD_AT_REST), on2 = readPad(pad(go), on.was), stop = readPad(pad(), on2.was), go2 = readPad(pad(go), stop.was);
    expect([on, on2, stop, go2].map((r) => r.input.run)).toEqual([true, true, false, false]);
    expect(readPad(pad(go, [7]), PAD_AT_REST).input.run).toBe(true);
    expect(readPad(pad(undefined, [10]), PAD_AT_REST).input.run).toBe(false);
  });
  it('untouched it is idle, a drifting stick too', () => {
    expect(readPad(pad([0.08, -0.05, 0.1, 0]), PAD_AT_REST).idle).toBe(true);
    for (const p of [pad([0, 0.4, 0, 0]), pad([0, 0, 0, 0.4]), pad(undefined, [12])]) expect(readPad(p, PAD_AT_REST).idle).toBe(false);
    expect(readPad(pad([Number.NaN]), PAD_AT_REST)).toMatchObject({ idle: true, input: { forward: 0, right: 0, look: [0, 0] } });
  });
  it('one whose buttons are who knows where is left alone', () => {
    const odd = pad(undefined, [], { mapping: '' }), gone = pad(undefined, [], { connected: false }), good = pad();
    expect(padIn([null, odd, gone, good])).toBe(good);
    expect(padIn([null, odd])).toBeNull();
  });
});
