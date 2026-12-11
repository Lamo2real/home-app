import { describe, expect, it } from 'vitest';
import { afterFile, afterPicture, afterRead, afterScale } from '../src/lib/import-flow';
import { lineFromPlan, metres, pageForRead, rescalePlan, scaleFound, scaleSummary } from '../src/lib/import-scale';
import type { PlanResult, PlanScale } from '../src/lib/layoutImport';

/** A proposal read at a first-guess scale of 2 cm a pixel (twice too big): 20 m × 9 m. */
const NONE: PlanScale = { source: 'none', cmPerPx: 2, confidence: 0, agreeing: 0, readings: 1, stated: null, example: { text: '10.00', cm: 1000, a: [100, 40], b: [1100, 40] } };
const PLAN: PlanResult = {
  kind: 'plan', units: 'cm', image: { widthPx: 1200, heightPx: 600 }, cmPerPx: 2, scale: NONE,
  walls: [
    { id: 'w1', a: [200, 100], b: [2200, 100], outer: true, thicknessCm: 50, openings: [{ kind: 'window', atCm: 600, widthCm: 280 }] },
    { id: 'w2', a: [1400, 100], b: [1400, 1000], thicknessCm: 20, openings: [{ kind: 'door', atCm: 1750, widthCm: 180 }] },
    { id: 'w3', a: [300, 300], b: [310, 300] },
  ],
  rooms: [{ id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[200, 100], [1400, 100], [1400, 1000], [200, 1000]] }],
  flags: [{ path: 'walls[0]', code: 'clamped', message: 'A wall thickness was out of range and was changed.' }],
  notes: '',
};
const FOUND: PlanResult = {
  ...PLAN, cmPerPx: 1,
  scale: { source: 'dimensions', cmPerPx: 1, confidence: 0.9, agreeing: 3, readings: 3, stated: null, example: { text: '4.20', cm: 420, a: [10, 20], b: [430, 20] } },
};

describe('rescaling a proposal in the browser', () => {
  it('multiplies every length, keeps the ids, and says the scale is the owner\'s', () => {
    const out = rescalePlan(PLAN, 1); // the owner's line: 1 cm a pixel, half the guess
    expect(out.cmPerPx).toBe(1);
    expect(out.scale).toMatchObject({ source: 'owner', cmPerPx: 1, confidence: 1, readings: 1, example: null });
    expect(out.walls.map((w) => w.id)).toEqual(['w1', 'w2']); // w3 is 5 cm now: too short to be a wall
    expect(out.walls[0]).toEqual({ id: 'w1', a: [100, 50], b: [1100, 50], outer: true, thicknessCm: 25, openings: [{ kind: 'window', atCm: 300, widthCm: 140 }] });
    expect(out.rooms[0]!.polygon).toEqual([[100, 50], [700, 50], [700, 500], [100, 500]]);
    expect(out.image).toEqual(PLAN.image);
    expect(out.flags).toEqual(PLAN.flags);
    expect(PLAN.walls[0]!.a).toEqual([200, 100]); // the input is not changed
  });

  it('keeps thickness, doors and windows inside the API\'s ranges', () => {
    const big = rescalePlan(PLAN, 6); // three times bigger
    expect(big.walls[0]!.thicknessCm).toBe(60); // 150 cm: at most 60
    expect(big.walls[1]!.thicknessCm).toBe(60);
    expect(big.walls[0]!.openings![0]!.widthCm).toBe(600); // 840 cm: at most 600
    const small = rescalePlan(PLAN, 0.4); // five times smaller: 180 cm wall, 36 cm door
    const w2 = small.walls.find((w) => w.id === 'w2')!;
    expect(w2.thicknessCm).toBe(5);
    expect(w2.openings).toEqual([{ kind: 'door', atCm: 144, widthCm: 36 }]); // 350 cm along an 180 cm wall: moved back onto it
    const tiny = rescalePlan(PLAN, 0.05); // 40 times smaller: a 4.5 cm door is not a door
    expect(tiny.walls.map((w) => w.id)).toEqual(['w1', 'w2']);
    expect(tiny.walls[1]!.openings).toEqual([]);
  });

  it('keeps a default thickness as it is: it was not measured from the picture', () => {
    const plan: PlanResult = { ...PLAN, walls: [{ id: 'w1', a: [0, 0], b: [2000, 0], outer: true, thicknessCm: 25, thicknessDefault: true, openings: [] }] };
    for (const k of [0.5, 3]) expect(rescalePlan(plan, PLAN.cmPerPx * k).walls[0]).toMatchObject({ thicknessCm: 25, thicknessDefault: true });
  });

  it('clamps once, at the owner\'s scale, what the API left unclamped on a read with no scale', () => {
    // At the guess: a 22 cm door and a 2 cm thick wall (the API does not clamp them on a "none" read).
    const plan: PlanResult = { ...PLAN, walls: [{ id: 'w1', a: [0, 0], b: [2000, 0], thicknessCm: 2, openings: [{ kind: 'door', atCm: 100, widthCm: 22 }] }] };
    const out = rescalePlan(plan, PLAN.cmPerPx * 4);
    expect(out.walls[0]).toMatchObject({ thicknessCm: 8, openings: [{ kind: 'door', atCm: 400, widthCm: 88 }] });
  });

  it('leaves a plan alone for a scale that cannot be used', () => {
    expect(rescalePlan(PLAN, 0)).toBe(PLAN);
    expect(rescalePlan(PLAN, Number.NaN)).toBe(PLAN);
  });
});

describe('what the proposal says about the scale', () => {
  it('says which wall the scale was read from', () => {
    expect(scaleFound(FOUND)).toBe(true);
    expect(scaleSummary(FOUND)).toBe('Scale read from your plan: 4.20 m wall');
    expect(metres(1000)).toBe('10.00 m');
  });

  it('says a printed 1:100, and nothing for an older result or no scale', () => {
    expect(scaleSummary({ ...FOUND, scale: { ...FOUND.scale!, source: 'stated', stated: '1:100', example: null } })).toBe('Scale read from your plan: 1:100');
    expect(scaleSummary(rescalePlan(PLAN, 1))).toBe('Scale from your line');
    const { scale: _, ...old } = FOUND;
    expect(scaleFound(old)).toBe(true); // before the scale was read from plans, the owner always set it
    expect(scaleSummary(old)).toBeNull();
    expect(scaleFound(PLAN)).toBe(false);
    expect(scaleSummary(PLAN)).toBeNull();
  });

  it('starts the scale line on the measurement Lumen read, with its length filled in', () => {
    expect(lineFromPlan(PLAN, 1200, 600)).toEqual({ line: { a: [100, 40], b: [1100, 40] }, cmText: '1000' });
    expect(lineFromPlan(FOUND, 1200, 600)).toEqual({ line: { a: [10, 20], b: [430, 20] }, cmText: '420' });
    // None read, or one too short to drag: the usual line across the top, and an empty field.
    expect(lineFromPlan(null, 1000, 500)).toEqual({ line: { a: [100, 60], b: [900, 60] }, cmText: '' });
    const short = { ...PLAN, scale: { ...NONE, example: { text: '0.20', cm: 20, a: [0, 0], b: [5, 0] } as PlanScale['example'] } };
    expect(lineFromPlan(short, 1000, 500).cmText).toBe('');
  });
});

describe('the order of the screens', () => {
  it('asks for the page only for a PDF with more than one', () => {
    expect(afterFile(1)).toBe('picture');
    expect(afterFile(3)).toBe('pages');
  });

  it('reads the plan straight after it is added, or asks for the scale to trace it without the AI', () => {
    expect(afterPicture(true)).toBe('reading');
    expect(afterPicture(false)).toBe('scale');
  });

  it('goes straight to the proposal when the plan gave its scale, else to the scale line', () => {
    expect(afterRead(FOUND)).toBe('proposal');
    expect(afterRead(PLAN)).toBe('scale');
    expect(afterRead(null)).toBe('scale');
  });

  it('rescales a proposal it already has; reads again only when there is none', () => {
    expect(afterScale(true)).toBe('rescale');
    expect(afterScale(false)).toBe('read');
  });
});

describe('the page size sent with a plan read', () => {
  it('is sent rounded to 0.1 mm when the API can use it', () => {
    expect(pageForRead([420.04, 296.96])).toEqual({ widthMm: 420, heightMm: 297 });
    expect(pageForRead([5000, 11])).toEqual({ widthMm: 5000, heightMm: 11 });
  });

  it('is left out when there is none, or a side is outside 10–5000 mm, so the read still runs', () => {
    expect(pageForRead(undefined)).toBeUndefined();
    expect(pageForRead([14000, 9800])).toBeUndefined(); // an SVG exported 1:1 in real units
    expect(pageForRead([5080, 300])).toBeUndefined(); // the biggest PDF page
    expect(pageForRead([300, 10])).toBeUndefined();
    expect(pageForRead([Number.NaN, 300])).toBeUndefined();
  });
});
