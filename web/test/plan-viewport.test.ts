/** The Plan's view (docs/LAYOUT-EDITOR.md "On the phone"). */
import { describe, expect, it } from 'vitest';
import { fitView } from '../src/ui/plan/viewport';

const home = { x0: 0, y0: 0, x1: 10, y1: 7 }, phone = { w: 402, h: 800 }, bars = { left: 0, right: 0, top: 120, bottom: 200 };

describe('fitView', () => {
  it('leaves the row under the home free by moving it up, never by making it smaller', () => {
    const mid = fitView(home, phone, bars), up = fitView(home, phone, bars, 28, 84);
    expect(up.scale).toBe(mid.scale);
    expect(mid.oy - up.oy).toBeCloseTo(42);
    expect(up.oy).toBeGreaterThanOrEqual(120);
  });
  it('never pushes the home under the bar above it when there is no height to spare', () => {
    const low = { w: 900, h: 600 }, up = fitView(home, low, bars, 28, 84);
    expect(up.oy).toBeCloseTo(120 + 28);
  });
});
