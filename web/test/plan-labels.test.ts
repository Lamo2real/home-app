import { describe, expect, it } from 'vitest';
import { dimBox, findLabelSpot, labelBox, overlaps, doorTagOutside, placeDoorTag, placeLabel } from '../src/ui/plan/labels';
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

  it('sits on empty floor, off furniture and rugs, when the room has some', () => {
    const sofa = { l: 100, r: 200, t: 70, b: 130 }, rug = { l: 60, r: 240, t: 40, b: 150 };
    const spot = placeLabel([150, 100], 40, room, { dims: [], labels: [], circles: [], furniture: [sofa], rugs: [rug] });
    const box = labelBox(spot.at, 40, spot.lines);
    expect(overlaps(box, sofa) || overlaps(box, rug)).toBe(false);
  });

  it('gives up the rug before the sofa when only the rug can be left clear of nothing', () => {
    const narrow: Point[] = [[0, 0], [300, 0], [300, 80], [0, 80]];
    const sofa = { l: 0, r: 120, t: 0, b: 80 }, rug = { l: 120, r: 300, t: 0, b: 80 };
    const spot = placeLabel([60, 40], 40, narrow, { dims: [], labels: [], circles: [], furniture: [sofa], rugs: [rug] });
    expect(overlaps(labelBox(spot.at, 40, spot.lines), sofa)).toBe(false);
  });

  it('never offers the area line with one line at most (phones)', () => {
    expect(placeLabel([150, 100], 40, room, { dims: [], labels: [], circles: [] }, 1)).toEqual({ at: [150, 100], lines: 1 });
  });

  it('in a full room, covers as little furniture as it can', () => {
    const full: Point[] = [[0, 0], [200, 0], [200, 60], [0, 60]];
    const big = { l: 0, r: 140, t: 0, b: 60 }, small = { l: 140, r: 200, t: 0, b: 20 };
    const spot = placeLabel([70, 30], 40, full, { dims: [], labels: [], circles: [], furniture: [big, small] });
    expect(spot.lines).toBe(1);
    expect(spot.at[0]).toBeGreaterThan(110);
  });
  it('covers part of a big piece rather than hide a small one', () => {
    // The only two places left: over a toilet, or over a corner of the bath.
    const bath: Point[] = [[0, 0], [100, 0], [100, 80], [0, 80]];
    const toilet = { l: 30, r: 70, t: 6, b: 36 }, tub = { l: 0, r: 100, t: 44, b: 80 };
    const spot = placeLabel([50, 25], 40, bath, { dims: [], labels: [], circles: [], furniture: [toilet, tub] }, 1);
    expect(spot.at[1]).toBeGreaterThan(40);
  });
});

describe('the front door\'s tag stands level on the floor just inside the door', () => {
  const sizes = [{ half: 32, high: 18, lines: 1 }, { half: 18, high: 27, lines: 2 }] as const;
  const wide: Point[] = [[0, 0], [120, 0], [120, 200], [0, 200]], narrow: Point[] = [[80, 0], [120, 0], [120, 200], [80, 200]];
  const box = (t: { at: Point; half: number; high: number }) => ({ l: t.at[0] - t.half, r: t.at[0] + t.half, t: t.at[1] - t.high / 2, b: t.at[1] + t.high / 2 });

  it('on one line beside the door, wholly in the room', () => {
    const t = placeDoorTag([120, 100], [-1, 0], wide, { rects: [], circles: [] }, sizes)!;
    expect(t.lines).toBe(1);
    expect(box(t).r).toBeLessThanOrEqual(120);
    expect(Math.abs(t.at[1] - 100)).toBeLessThan(3);
  });
  it('on two lines in a narrow hallway', () => {
    const t = placeDoorTag([120, 100], [-1, 0], narrow, { rects: [], circles: [] }, sizes)!;
    expect(t.lines).toBe(2);
    expect(box(t).l).toBeGreaterThanOrEqual(80);
  });
  it('clear of a lamp and of the open door, and near it all the same', () => {
    const leaf = { l: 40, r: 120, t: 82, b: 88 }, lamp = { x: 90, y: 105, r: 12 };
    const t = placeDoorTag([120, 100], [-1, 0], wide, { rects: [leaf], circles: [lamp] }, sizes)!, b = box(t);
    expect(overlaps(b, leaf)).toBe(false);
    expect(Math.hypot(lamp.x - Math.max(b.l, Math.min(lamp.x, b.r)), lamp.y - Math.max(b.t, Math.min(lamp.y, b.b)))).toBeGreaterThanOrEqual(lamp.r);
    expect(Math.abs(t.at[1] - 100)).toBeLessThan(60);
  });
  it('says nothing where not even two short lines fit', () => {
    expect(placeDoorTag([10, 5], [-1, 0], [[0, 0], [10, 0], [10, 10], [0, 10]], { rects: [], circles: [] }, sizes)).toBeNull();
  });
});

describe('the front door\'s tag stands outside by its arrow, where there is room', () => {
  const sizes = [{ half: 32, high: 18, lines: 1 }, { half: 18, high: 28, lines: 2 }] as const, screen = { l: 0, t: 0, r: 400, b: 400 };
  it('past the arrow\'s tail on one line', () => {
    const t = doorTagOutside([200, 100], [1, 0], 6, screen, [], sizes)!;
    expect(t.lines).toBe(1);
    expect(t.at[0] - t.half).toBeGreaterThan(200 + 6 + 15);
    expect(t.at[1]).toBe(100);
  });
  it('on two lines beside the arrow near the edge of a phone, clear of the arrow and of a wall length', () => {
    const dim = { l: 370, r: 390, t: 60, b: 90 };
    const t = doorTagOutside([353, 100], [1, 0], 5, screen, [dim], sizes)!, b = { l: t.at[0] - t.half, r: t.at[0] + t.half, t: t.at[1] - t.high / 2, b: t.at[1] + t.high / 2 };
    expect(t.lines).toBe(2);
    expect(b.r).toBeLessThanOrEqual(400);
    expect(b.l).toBeGreaterThan(358);
    expect(Math.abs(t.at[1] - 100) - t.high / 2).toBeGreaterThan(9);
    expect(overlaps(b, dim)).toBe(false);
  });
  it('none where there is no room out there', () => {
    expect(doorTagOutside([390, 100], [1, 0], 5, screen, [], sizes)).toBeNull();
  });
});
