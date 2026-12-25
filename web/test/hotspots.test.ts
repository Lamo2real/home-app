import { describe, expect, it } from 'vitest';
import { groupNear, spreadSpots, signOff } from '../src/lib/hotspots';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('lamp buttons never sit on top of each other', () => {
  it('leaves buttons that are far enough apart where they are', () => {
    const out = spreadSpots([{ id: 'a', x: 10, y: 10 }, { id: 'b', x: 100, y: 10 }]);
    expect(out.get('a')).toEqual({ x: 10, y: 10 });
    expect(out.get('b')).toEqual({ x: 100, y: 10 });
  });

  it('pushes close buttons apart to 48 px, each moving as little as the other', () => {
    const out = spreadSpots([{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 120, y: 100 }]);
    expect(dist(out.get('a')!, out.get('b')!)).toBeGreaterThanOrEqual(48);
    expect(100 - out.get('a')!.x).toBeCloseTo(out.get('b')!.x - 120, 5);
  });

  it('parts buttons that are exactly on top of each other, and a cluster of four', () => {
    const spots = [{ id: 'a', x: 200, y: 200 }, { id: 'b', x: 200, y: 200 }, { id: 'c', x: 210, y: 205 }, { id: 'd', x: 195, y: 190 }];
    const out = spreadSpots(spots);
    const p = [...out.values()];
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) expect(dist(p[i]!, p[j]!)).toBeGreaterThanOrEqual(47.9);
  });

  it('keeps buttons inside the box', () => {
    const out = spreadSpots([{ id: 'a', x: 30, y: 30 }, { id: 'b', x: 35, y: 30 }], 48, { l: 24, t: 24, r: 400, b: 400 });
    for (const q of out.values()) { expect(q.x).toBeGreaterThanOrEqual(24); expect(q.y).toBeGreaterThanOrEqual(24); }
    expect(dist(out.get('a')!, out.get('b')!)).toBeGreaterThanOrEqual(47.9);
  });

  it('a pinned button (being dragged) stays put and the other makes room', () => {
    const out = spreadSpots([{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 110, y: 100 }], 48, undefined, 40, new Set(['a']));
    expect(out.get('a')).toEqual({ x: 100, y: 100 });
    expect(dist(out.get('a')!, out.get('b')!)).toBeGreaterThanOrEqual(48);
  });
});

describe('lamps of one room close together have one sign', () => {
  const at = (id: string, x: number, room = 'a', first = false) => ({ id, x, y: 100, room, first });
  it('the lit one stands for the others; far ones, and those of the next room, keep their own', () => {
    expect([...groupNear([at('off', 100), at('lit', 120, 'a', true), at('far', 190), at('next', 110, 'b')], 40)]).toEqual([['lit', ['off']]]);
    expect(groupNear([at('p', 100), at('q', 140)], 40).size).toBe(0);
  });
});

describe('the home\'s sign over the roof', () => {
  const sign = { x: 200, y: 100, w: 112, h: 42 };
  const hides = (p: { dx: number; y: number }, b: { l: number; t: number; r: number; b: number }) => sign.x + p.dx - 56 < b.r && sign.x + p.dx + 56 > b.l && p.y - 21 < b.b && p.y + 21 > b.t;
  it('stays where nothing is in the way', () => { expect(signOff(sign, [], 40)).toEqual({ dx: 0, y: 100 }); });
  it('goes up or aside, off a chimney, and its stem stays under its plate', () => {
    const stack = { l: 225, t: 90, r: 260, b: 130 };
    for (const top of [40, 100]) { const p = signOff(sign, [stack], top); expect(hides(p, stack)).toBe(false); expect(p.y).toBeGreaterThanOrEqual(top); expect(Math.abs(p.dx)).toBeLessThanOrEqual(40); }
  });
});
