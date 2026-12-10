import { describe, expect, it } from 'vitest';
import { dimBox, findLabelSpot, labelBox, overlaps, placeLabel } from '../src/ui/plan/labels';
import type { Point } from '../src/lib/layout-edit';

const room: Point[] = [[0, 0], [300, 0], [300, 200], [0, 200]];

describe('room names on the Plan keep clear of lamps and wall lengths', () => {
  it('stays at the centre when nothing is there', () => {
    expect(placeLabel([150, 100], 40, room, { dims: [], labels: [], circles: [] })).toEqual({ at: [150, 100], lines: 2 });
  });

  it('moves off a ceiling lamp at the centre, staying inside the room', () => {
    const lamp = { x: 150, y: 100, r: 14 };
    const { at } = placeLabel([150, 100], 40, room, { dims: [], labels: [], circles: [lamp] });
    expect(at).not.toEqual([150, 100]);
    const box = labelBox(at, 40);
    expect(Math.max(0, Math.hypot(lamp.x - Math.max(box.l, Math.min(lamp.x, box.r)), lamp.y - Math.max(box.t, Math.min(lamp.y, box.b))))).toBeGreaterThanOrEqual(lamp.r);
    expect(box.l).toBeGreaterThanOrEqual(0); expect(box.r).toBeLessThanOrEqual(300);
    expect(box.t).toBeGreaterThanOrEqual(0); expect(box.b).toBeLessThanOrEqual(200);
  });

  it('moves off a wall length', () => {
    const dim = dimBox([150, 95], '320', 0);
    const { at } = placeLabel([150, 100], 40, room, { dims: [dim], labels: [], circles: [] });
    expect(overlaps(labelBox(at, 40), dim)).toBe(false);
  });

  it('a turned wall length covers a tall box', () => {
    const b = dimBox([10, 10], '460', 90);
    expect(b.b - b.t).toBeGreaterThan(b.r - b.l);
  });

  it('a small room with a lamp keeps just the name, clear of the lamp', () => {
    const small: Point[] = [[0, 0], [100, 0], [100, 90], [0, 90]];
    const lamp = { x: 50, y: 45, r: 15 };
    const spot = placeLabel([50, 45], 38, small, { dims: [], labels: [], circles: [lamp] });
    expect(spot.lines).toBe(1);
    const box = labelBox(spot.at, 38, 1);
    expect(box.b <= lamp.y - lamp.r || box.t >= lamp.y + lamp.r).toBe(true);
  });

  it('keeps the centre, name only, when nothing fits', () => {
    const tiny: Point[] = [[0, 0], [90, 0], [90, 40], [0, 40]];
    expect(findLabelSpot([45, 20], 40, tiny, { rects: [], circles: [{ x: 45, y: 20, r: 30 }] })).toBeNull();
    expect(placeLabel([45, 20], 40, tiny, { dims: [], labels: [], circles: [{ x: 45, y: 20, r: 30 }] })).toEqual({ at: [45, 20], lines: 1 });
  });
});
