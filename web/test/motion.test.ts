import { describe, expect, it } from 'vitest';
import { boxIn, nextIgnite, sameBox } from '../src/lib/motion';

describe('nextIgnite', () => {
  it('does not bloom a lamp that is already on when it first appears', () => {
    expect(nextIgnite(null, true)).toEqual({ on: true, n: 0 });
  });
  it('counts each off → on change once', () => {
    let s = nextIgnite(null, false);
    s = nextIgnite(s, true);
    expect(s.n).toBe(1);
    s = nextIgnite(s, true); // a re-render with the same state
    expect(s.n).toBe(1);
    s = nextIgnite(s, false);
    expect(s.n).toBe(1);
    s = nextIgnite(s, true);
    expect(s.n).toBe(2);
  });
});

describe('boxIn', () => {
  it('measures relative to the container and its scroll', () => {
    expect(boxIn({ left: 100, top: 50 }, { left: 30, top: 0 }, { left: 120.4, top: 55, width: 80.6, height: 48 }))
      .toEqual({ x: 50, y: 5, w: 81, h: 48 });
  });
  it('compares boxes by value', () => {
    expect(sameBox({ x: 1, y: 2, w: 3, h: 4 }, { x: 1, y: 2, w: 3, h: 4 })).toBe(true);
    expect(sameBox({ x: 1, y: 2, w: 3, h: 4 }, null)).toBe(false);
    expect(sameBox(null, null)).toBe(true);
  });
});
