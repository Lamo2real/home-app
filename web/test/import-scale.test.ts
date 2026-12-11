import { describe, expect, it } from 'vitest';
import {
  clampPx, cmPerPx, defaultLine, imageSizeM, lineLengthPx, MIN_LINE_PX, parseCm, planToPx, pxToPlan, scaleBody, scaleProblem, setProposedWallLength,
} from '../src/lib/import-scale';

describe('scale maths', () => {
  it('measures a line in image pixels', () => {
    expect(lineLengthPx({ a: [0, 0], b: [300, 400] })).toBe(500);
  });

  it('turns a known length into cm per pixel', () => {
    // A 540 cm wall drawn 812.5 px long.
    expect(cmPerPx({ a: [100, 50], b: [912.5, 50] }, 540)).toBeCloseTo(0.664615, 6);
    expect(cmPerPx({ a: [0, 0], b: [300, 400] }, 1000)).toBe(2);
  });

  it('refuses a line too short or a length out of range, in plain words', () => {
    const line = { a: [0, 0] as [number, number], b: [MIN_LINE_PX - 1, 0] as [number, number] };
    expect(scaleProblem(line, 300)).toBe('Make the line longer.');
    expect(cmPerPx(line, 300)).toBeNull();
    const ok = { a: [0, 0] as [number, number], b: [500, 0] as [number, number] };
    expect(scaleProblem(ok, null)).toBe('Type how long the line is, in cm.');
    expect(scaleProblem(ok, 5)).toMatch(/10 to 5000 cm/);
    expect(scaleProblem(ok, 5001)).toMatch(/10 to 5000 cm/);
    expect(scaleProblem(ok, 540)).toBeNull();
  });

  it('reads the cm field, with a comma or a point', () => {
    expect(parseCm('540')).toBe(540);
    expect(parseCm(' 347,5 ')).toBe(347.5);
    expect(parseCm('3.2')).toBe(3.2);
    expect(parseCm('')).toBeNull();
    expect(parseCm('-4')).toBeNull();
    // Units are understood, so "5.4 m" is not refused.
    expect(parseCm('12 cm')).toBe(12);
    expect(parseCm('5.4 m')).toBe(540);
    expect(parseCm('5,4m')).toBe(540);
    expect(parseCm('5400 mm')).toBe(540);
    expect(parseCm('12 ft')).toBeNull();
  });

  it('sends the API the pixel length rounded to 1/100 px', () => {
    expect(scaleBody({ a: [0, 0], b: [100, 100] }, 200)).toEqual({ pxLength: 141.42, cm: 200 });
  });

  it('maps image pixels to plan metres and back', () => {
    const k = 0.5; // cm per px
    expect(pxToPlan([1000, 400], k)).toEqual([5, 2]);
    expect(planToPx([5, 2], k)).toEqual([1000, 400]);
    expect(imageSizeM(2048, 1448, k)).toEqual([10.24, 7.24]);
  });

  it('starts the line across the top of the plan, inside the image', () => {
    const l = defaultLine(2000, 1000);
    expect(l).toEqual({ a: [200, 120], b: [1800, 120] });
    expect(lineLengthPx(l)).toBeGreaterThan(MIN_LINE_PX);
    expect(clampPx([-5, 1200], 2000, 1000)).toEqual([0, 1000]);
  });
});

describe('changing a wall of a read plan', () => {
  it('makes it the typed length and keeps the walls and the room joined at its end', () => {
    const plan = {
      kind: 'plan', units: 'cm', image: { widthPx: 1000, heightPx: 1000 }, cmPerPx: 2, flags: [],
      walls: [
        { id: 'w1', a: [0, 0], b: [100, 0] },
        { id: 'w2', a: [100, 0], b: [100, 100] },
      ],
      rooms: [{ id: 'r1', name: 'Room', archetype: 'other', polygon: [[0, 0], [100, 0], [100, 100], [0, 100]] }],
    } as unknown as Parameters<typeof setProposedWallLength>[0];
    const out = setProposedWallLength(plan, 'w1', 300);
    expect(out.walls[0]!.b).toEqual([150, 0]);
    expect(out.walls[1]!.a).toEqual([150, 0]);
    expect(out.walls[1]!.b).toEqual([100, 100]);
    expect(out.rooms[0]!.polygon[1]).toEqual([150, 0]);
    expect(setProposedWallLength(plan, 'nope', 300)).toBe(plan);
  });
});
