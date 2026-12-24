/** lib/demo-ground.ts: the demo block's made-up street (docs/BUILDING.md "Demo"). */
import { describe, expect, it } from 'vitest';
import { DEMO_GROUND_MARGIN_M, demoGround, demoGroundExtent } from '../src/lib/demo-ground';
import { DEMO_BUILDING, DEMO_SITE } from '../src/providers/demo';

describe('the demo ground (docs/BUILDING.md "Demo")', () => {
  it('lies square round the demo block, a margin past it on every side', () => {
    const e = demoGroundExtent(DEMO_BUILDING, DEMO_SITE.northDeg);
    expect(e.east - e.west).toBeCloseTo(e.north - e.south);
    expect(e.box.x0 - e.west).toBeGreaterThanOrEqual(DEMO_GROUND_MARGIN_M - 1e-6);
    expect(e.north - e.box.y1).toBeGreaterThanOrEqual(DEMO_GROUND_MARGIN_M - 1e-6);
  });

  it('gives nothing without a 2D canvas (it is never a real photo, and never laid on a roof)', () => {
    expect(demoGround(DEMO_BUILDING, DEMO_SITE.northDeg)).toBeNull();
  });
});
