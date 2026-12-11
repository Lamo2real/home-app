import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import {
  addOpening, addOpeningFitted, addRoomRect, addWall, addWallsAlong, emptyLayout, fitOpeningAt, freeSpans, isRectRoom,
  moveWallCarry, nextRoomName, resizeOpeningEdge, setOpeningEndGap, setOpeningStartGap, setOpeningWidthFit,
  setRoomEdgeLength, setWallLengthKeep, slideOpening, wallLength, type Point,
} from '../src/lib/layout-edit';

/** Two 4 x 3 m rooms side by side: an outer box 8 x 3 and an inner wall at x = 4 meeting top and bottom in a T. */
function house(): HomeLayout {
  let l = emptyLayout('House');
  const c: Point[] = [[0, 0], [8, 0], [8, 3], [0, 3]];
  for (let i = 0; i < 4; i++) l = addWall(l, c[i]!, c[(i + 1) % 4]!);
  l = addWall(l, [4, 0], [4, 3]);
  l = addRoomRect(l, [0, 0], [4, 3], { id: 'left', name: 'Left' });
  l = addRoomRect(l, [4, 0], [8, 3], { id: 'right', name: 'Right' });
  return l;
}

const opening = (l: HomeLayout, w: number, i: number) => l.walls[w]!.openings![i]!;

describe('doors and windows fit instead of overlapping', () => {
  it('a new opening goes to the nearest free stretch', () => {
    let l = addOpening(house(), 0, 'window', 2, { width: 1.2 }); // 1.4..2.6
    l = addOpeningFitted(l, 0, 'door', 2.2, { width: 0.9 });
    const d = opening(l, 0, 1);
    expect(d.at + d.width / 2 <= 1.4 + 1e-9 || d.at - d.width / 2 >= 2.6 - 1e-9).toBe(true);
    expect(freeSpans(l.walls[0]!).length).toBeGreaterThan(0);
    expect(fitOpeningAt(l.walls[0]!, 9, 1)).toBeNull();
  });

  it('a slide stops at the next opening and at the wall end', () => {
    let l = addOpening(house(), 0, 'door', 1, { width: 0.8 }); // 0.6..1.4
    l = addOpening(l, 0, 'window', 3, { width: 1 }); // 2.5..3.5
    l = slideOpening(l, 0, 0, 5);
    expect(opening(l, 0, 0).at + 0.4).toBeCloseTo(2.5);
    l = slideOpening(l, 0, 0, -5);
    expect(opening(l, 0, 0).at - 0.4).toBeCloseTo(0);
  });

  it('dragging one edge keeps the other edge still', () => {
    let l = addOpening(house(), 1, 'door', 1.5, { width: 0.9 }); // 1.05..1.95
    l = resizeOpeningEdge(l, 1, 0, 'end', 1.86);
    expect(opening(l, 1, 0).width).toBeCloseTo(0.81);
    expect(opening(l, 1, 0).at - opening(l, 1, 0).width / 2).toBeCloseTo(1.05);
    l = resizeOpeningEdge(l, 1, 0, 'start', -2);
    expect(opening(l, 1, 0).at - opening(l, 1, 0).width / 2).toBeCloseTo(0);
  });

  it('a typed width that is too wide slides back towards the start, capped at the wall', () => {
    let l = addOpening(house(), 1, 'door', 2.5, { width: 0.9 }); // wall 1 is 3 m: 2.05..2.95
    l = setOpeningWidthFit(l, 1, 0, 1.5);
    expect(opening(l, 1, 0).width).toBeCloseTo(1.5);
    expect(opening(l, 1, 0).at + 0.75).toBeCloseTo(3);
    l = setOpeningWidthFit(l, 1, 0, 5);
    expect(opening(l, 1, 0).width).toBeCloseTo(3);
  });

  it('gap fields measure from either corner', () => {
    let l = addOpening(house(), 1, 'door', 1.5, { width: 0.81 });
    l = setOpeningStartGap(l, 1, 0, 0.2);
    expect(opening(l, 1, 0).at - 0.405).toBeCloseTo(0.2);
    l = setOpeningEndGap(l, 1, 0, 0.3);
    expect(3 - (opening(l, 1, 0).at + 0.405)).toBeCloseTo(0.3);
  });
});

describe('walls keep the house together', () => {
  it('a longer outer wall moves the joined cross wall straight, with the floors', () => {
    const l = setWallLengthKeep(house(), 3, 3.4, 'a'); // wall 3 runs from (0,3) up to (0,0); keep (0,3)
    expect(wallLength(l.walls[3]!)).toBeCloseTo(3.4);
    const top = l.walls[0]!;
    expect(top.a[1]).toBeCloseTo(-0.4);
    expect(top.b[1]).toBeCloseTo(-0.4); // still level
    expect(wallLength(l.walls[1]!)).toBeCloseTo(3.4); // the right wall just got longer
    expect(l.walls[4]!.a[1]).toBeCloseTo(-0.4); // the inner wall still meets the top wall
    expect(l.rooms.find((r) => r.id === 'left')!.polygon.some(([, y]) => Math.abs(y + 0.4) < 1e-6)).toBe(true);
    expect(l.rooms.find((r) => r.id === 'right')!.polygon.some(([, y]) => Math.abs(y + 0.4) < 1e-6)).toBe(true);
  });

  it('keeping the end or the middle moves the other end', () => {
    const l = setWallLengthKeep(house(), 4, 2, 'b');
    expect(l.walls[4]!.b).toEqual([4, 3]);
    expect(l.walls[4]!.a[1]).toBeCloseTo(1);
    const m = setWallLengthKeep(house(), 4, 2, 'mid');
    expect(m.walls[4]!.a[1]).toBeCloseTo(0.5);
    expect(m.walls[4]!.b[1]).toBeCloseTo(2.5);
  });

  it('dragging a wall takes the floors and the T-walls against it', () => {
    const l = moveWallCarry(house(), 3, -0.5, 0);
    expect(l.walls[3]!.a[0]).toBeCloseTo(-0.5);
    expect(l.rooms.find((r) => r.id === 'left')!.polygon.filter(([x]) => Math.abs(x + 0.5) < 1e-6)).toHaveLength(2);
    const t = moveWallCarry(house(), 0, 0, -0.3);
    expect(t.walls[4]!.a[1]).toBeCloseTo(-0.3); // the inner wall followed the top wall
    expect(t.rooms.every((r) => r.polygon.some(([, y]) => Math.abs(y + 0.3) < 1e-6))).toBe(true);
  });
});

describe('rooms', () => {
  it('a side length moves the far side of a rectangle', () => {
    const l = setRoomEdgeLength(house(), 'left', 0, 5);
    const r = l.rooms.find((x) => x.id === 'left')!;
    expect(isRectRoom(r)).toBe(true);
    const xs = r.polygon.map(([x]) => x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(5);
  });

  it('new rooms get walls where there are none, and plain names', () => {
    let l = emptyLayout('x');
    l = addWall(l, [0, 0], [2, 0]);
    l = addWallsAlong(l, [[0, 0], [4, 0], [4, 3], [0, 3]]);
    expect(l.walls).toHaveLength(5); // the half-covered top side got one wall for its gap
    expect(nextRoomName(house())).toBe('Room 1');
  });
});
