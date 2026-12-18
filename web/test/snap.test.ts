import { describe, expect, it } from 'vitest';
import type { HomeLayout, Wall } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { addFixture, emptyLayout, r6, setFixtureLine, type Point } from '../src/lib/layout-edit';
import {
  closestOnSegment, fixtureLineEnds, furniturePoints, isSquareAngle, layoutSnapTargets, rotationBetween, segmentCross,
  snapMove, snapToTargets, stretchLine, wallCorners, wallFaces, type SnapTargets,
} from '../src/lib/snap';

const demo = demoLayout as unknown as HomeLayout;
const wall = (a: Point, b: Point, thickness = 0.2): Wall => ({ a, b, thickness, height: 2.5 });
const none: SnapTargets = { points: [], segments: [], xs: [], ys: [] };
const has = (pts: Point[], p: Point) => pts.some((q) => Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9);

describe('segments', () => {
  it('finds the nearest point on a segment, clamped to its ends', () => {
    expect(closestOnSegment([1, 1], [0, 0], [2, 0])).toEqual([1, 0]);
    expect(closestOnSegment([-1, 1], [0, 0], [2, 0])).toEqual([0, 0]);
    expect(closestOnSegment([5, -3], [0, 0], [2, 0])).toEqual([2, 0]);
    expect(closestOnSegment([3, 3], [1, 1], [1, 1])).toEqual([1, 1]);
  });
  it('crosses two segments only inside both, and never parallel ones', () => {
    expect(segmentCross({ a: [0, 0], b: [2, 0] }, { a: [1, -1], b: [1, 1] })).toEqual([1, 0]);
    expect(segmentCross({ a: [0, 0], b: [2, 0] }, { a: [3, -1], b: [3, 1] })).toBeNull();
    expect(segmentCross({ a: [0, 0], b: [2, 0] }, { a: [0, 1], b: [2, 1] })).toBeNull();
    expect(segmentCross({ a: [0, 0], b: [2, 0] }, { a: [2, 0], b: [2, 3] })).toEqual([2, 0]);
  });
});

describe('wall corners', () => {
  it('gives a wall its two faces, half its thickness either side', () => {
    const [f1, f2] = wallFaces(wall([0, 0], [4, 0]))!;
    expect(f1).toEqual({ a: [0, 0.1], b: [4, 0.1] });
    expect(f2).toEqual({ a: [0, -0.1], b: [4, -0.1] });
    expect(wallFaces(wall([1, 1], [1, 1]))).toBeNull();
  });
  it('an L has one inner corner where the inside faces meet; its free ends give square corners', () => {
    const c = wallCorners([wall([0, 0], [4, 0]), wall([0, 0], [0, 3])]);
    expect(has(c, [0.1, 0.1])).toBe(true);
    expect(has(c, [-0.1, -0.1])).toBe(false); // the outer corner is not a face crossing
    expect(has(c, [4.1, 0.1])).toBe(true);
    expect(has(c, [4.1, -0.1])).toBe(true);
    expect(has(c, [0.1, 3.1])).toBe(true);
  });
  it('a T gives the two corners either side of the stem, on the face it meets', () => {
    const c = wallCorners([wall([-2, 0], [2, 0]), wall([0, 0], [0, 3])]);
    expect(has(c, [0.1, 0.1])).toBe(true);
    expect(has(c, [-0.1, 0.1])).toBe(true);
    expect(has(c, [0.1, -0.1])).toBe(false);
  });
  it('a closed box gives its four inside corners', () => {
    const box = [wall([0, 0], [4, 0]), wall([4, 0], [4, 3]), wall([4, 3], [0, 3]), wall([0, 3], [0, 0])];
    const c = wallCorners(box);
    for (const p of [[0.1, 0.1], [3.9, 0.1], [3.9, 2.9], [0.1, 2.9]] as Point[]) expect(has(c, p)).toBe(true);
  });
  it('leaves out walls being dragged', () => {
    const c = wallCorners([wall([0, 0], [4, 0]), wall([0, 0], [0, 3])], new Set([1]));
    expect(has(c, [0.1, 0.1])).toBe(false);
    expect(has(c, [-0.1, 0.1])).toBe(true); // wall 0 now has a free end there
  });
  it('the demo kitchen has its inner corner where the outer walls meet', () => {
    const c = wallCorners(demo.walls);
    expect(has(c, [5.1, -3.7])).toBe(true);
    expect(has(c, [5.1, -0.66])).toBe(true);
  });
});

describe('snapToTargets', () => {
  const t: SnapTargets = {
    points: [{ p: [1, 1], kind: 'end' }, { p: [1.05, 1], kind: 'corner' }],
    segments: [{ a: [0, 0], b: [4, 0] }],
    xs: [{ v: 2, at: [2, 5] }], ys: [{ v: 3, at: [7, 3] }],
  };
  it('returns null when nothing is in reach, and for a radius of 0', () => {
    expect(snapToTargets([10, 10], t, 0.1)).toBeNull();
    expect(snapToTargets([1, 1], t, 0)).toBeNull();
    expect(snapToTargets([1, 1], none, 1)).toBeNull();
  });
  it('a corner beats a nearer end', () => {
    const s = snapToTargets([1, 1], t, 0.1)!;
    expect(s.kind).toBe('corner');
    expect(s.p).toEqual([1.05, 1]);
  });
  it('inside one kind the nearest wins', () => {
    const s = snapToTargets([1.9, 0], { ...none, points: [{ p: [2, 0], kind: 'end' }, { p: [1.85, 0], kind: 'end' }] }, 0.2)!;
    expect(s.p).toEqual([1.85, 0]);
  });
  it('an end beats an edge', () => {
    const s = snapToTargets([1, 0.95], { ...t, points: [{ p: [1, 1], kind: 'end' }] }, 0.1)!;
    expect(s.kind).toBe('end');
  });
  it('an edge gives the nearest point on the wall face', () => {
    const s = snapToTargets([3.3, 0.04], t, 0.1)!;
    expect(s.kind).toBe('edge');
    expect(s.p).toEqual([3.3, 0]);
    expect(s.segment).toEqual(t.segments[0]);
  });
  it('an edge slides to a guide that crosses it nearby, and draws that guide', () => {
    const s = snapToTargets([2.05, 0.04], t, 0.1)!;
    expect(s.kind).toBe('edge');
    expect(s.p).toEqual([2, 0]);
    expect(s.guides).toEqual([[[2, 5], [2, 0]]]);
  });
  it('guides snap each axis on its own', () => {
    const x = snapToTargets([2.06, 1.5], t, 0.1)!;
    expect(x.kind).toBe('guide');
    expect(x.p).toEqual([2, 1.5]);
    expect(x.axes).toEqual({ x: true, y: false });
    const both = snapToTargets([2.06, 2.95], t, 0.1)!;
    expect(both.p).toEqual([2, 3]);
    expect(both.axes).toEqual({ x: true, y: true });
    expect(both.guides).toHaveLength(2);
  });
  it('stores clean metres', () => {
    const s = snapToTargets([0.1 + 0.2, 0.01], { ...none, segments: [{ a: [0, 0], b: [1, 0] }] }, 0.1)!;
    expect(s.p).toEqual([0.3, 0]);
  });
  it('the radius scales with the zoom: the same 10 px reach is shorter in metres when zoomed in', () => {
    const at: Point = [1.08, 1];
    const pts: SnapTargets = { ...none, points: [{ p: [1, 1], kind: 'end' }] };
    expect(snapToTargets(at, pts, 10 / 100)).not.toBeNull(); // 100 px per metre: 10 cm
    expect(snapToTargets(at, pts, 10 / 400)).toBeNull(); // 400 px per metre: 2.5 cm
  });
});

describe('snapMove', () => {
  const t: SnapTargets = { points: [{ p: [5, 5], kind: 'corner' }], segments: [{ a: [0, 0], b: [10, 0] }], xs: [{ v: 3, at: [3, 9] }], ys: [] };
  it('moves the thing so its best anchor lands on the target', () => {
    const anchors: Point[] = [[0, 2], [1, 2]];
    const m = snapMove(anchors, [3.98, 3.03], t, 0.1)!;
    expect(m.kind).toBe('corner');
    expect(m.delta).toEqual([4, 3]); // the anchor at [1, 2] lands on [5, 5]
  });
  it('a side against a wall face', () => {
    const m = snapMove([[0, 1], [2, 1]], [0.4, -0.95], t, 0.1)!;
    expect(m.kind).toBe('edge');
    expect(m.delta[1]).toBe(-1);
  });
  it('lines up with a guide on one axis only', () => {
    const m = snapMove([[0, 3], [1, 3]], [2.04, 0], t, 0.1)!;
    expect(m.kind).toBe('guide');
    expect(m.axes).toEqual({ x: true, y: false });
    expect(m.delta).toEqual([2, 0]);
  });
  it('null when nothing is near', () => expect(snapMove([[0, 3]], [0.5, 0], t, 0.1)).toBeNull());
});

describe('layoutSnapTargets', () => {
  it('faces mode: inner corners and wall faces, no corner buried inside a wall, nothing of the thing dragged', () => {
    const t = layoutSnapTargets(demo, 'faces', { fixture: 'f-kitchen-strip' });
    const pts = t.points.map((q) => q.p);
    expect(has(pts, [5.1, -3.7])).toBe(true);
    expect(has(pts, [5.2, -3.8])).toBe(false); // the room corner sits in the middle of the walls
    expect(t.segments.length).toBe(demo.walls.length * 2);
    const strip = demo.fixtures.find((f) => f.id === 'f-kitchen-strip')!;
    expect(has(pts, fixtureLineEnds(strip)[0])).toBe(false);
    const tv = demo.fixtures.find((f) => f.id === 'f-living-tv')!;
    expect(has(pts, fixtureLineEnds(tv)[0])).toBe(true);
  });
  it('lines mode: wall ends, wall centre lines and room corners', () => {
    const t = layoutSnapTargets(demo, 'lines', { walls: [0] });
    const pts = t.points.map((q) => q.p);
    expect(has(pts, [5.2, -3.8])).toBe(true);
    expect(t.segments.length).toBe(demo.walls.length - 1);
  });
  it('furniture gives its corners and edge midpoints, turned with it', () => {
    const f = { id: 'x', kind: 'bed', roomId: 'r', position: [0, 0, 0], size: [2, 0.5, 1], rotation: 90 } as const;
    const fp = furniturePoints({ ...f, position: [...f.position], size: [...f.size] });
    // Turned 90°: its 2 m width now runs along the plan's y.
    const ys = fp.corners.map((p) => r6(p[1]));
    expect(Math.max(...ys)).toBe(1);
    expect(Math.min(...ys)).toBe(-1);
    expect(fp.mids).toHaveLength(4);
  });
  it('alignFrom adds guides only', () => {
    const t = layoutSnapTargets(emptyLayout(), 'faces', {}, [[1, 2]]);
    expect(t.points).toEqual([]);
    expect(t.xs).toEqual([{ v: 1, at: [1, 2] }]);
    expect(t.ys).toEqual([{ v: 2, at: [1, 2] }]);
  });
});

describe('stretching a line lamp by one end', () => {
  const range = [0.1, 20] as const;
  it('the end lands exactly where it snapped; the other end stays', () => {
    const s = stretchLine([4.1, -3.45], [5.1, -3.7], 'b', range, null);
    expect(s.a).toEqual([4.1, -3.45]);
    expect(s.b).toEqual([5.1, -3.7]);
    expect(s.length).toBe(r6(Math.hypot(1, 0.25)));
    expect(s.rotation).toBe(r6((Math.atan2(0.25, 1) * 180) / Math.PI));
  });
  it('dragging the start keeps the end, and the rotation still runs start to end', () => {
    const s = stretchLine([2, 0], [0, 0], 'a', range, null);
    expect(s).toEqual({ a: [0, 0], b: [2, 0], length: 2, rotation: 0 });
    const up = stretchLine([0, 0], [0, -1.5], 'b', range, null);
    expect(up.rotation).toBe(90);
  });
  it('on the grid: the length rounds to the step and the angle to 0.1°', () => {
    const s = stretchLine([0, 0], [1.523, 0.011], 'b', range, 0.05);
    expect(s.length).toBe(1.5);
    expect(s.rotation).toBe(-0.4);
    expect(s.b[0]).toBeCloseTo(1.5, 4);
  });
  it('grid off still keeps whole centimetres', () => {
    expect(stretchLine([0, 0], [1.2345, 0], 'b', range, 0).length).toBe(1.23);
  });
  it('keeps the length in range, never zero', () => {
    expect(stretchLine([0, 0], [0.02, 0], 'b', range, null).length).toBe(0.1);
    expect(stretchLine([0, 0], [0, 0], 'b', range, null)).toEqual({ a: [0, 0], b: [0.1, 0], length: 0.1, rotation: 0 });
    expect(stretchLine([0, 0], [30, 0], 'b', range, null).length).toBe(20);
  });
  it('180° is kept as 180, never -180', () => {
    expect(stretchLine([0, 0], [-1, 0], 'b', range, 0.05).rotation).toBe(180);
    expect(rotationBetween([0, 0], [-1, 0])).toBe(180);
  });
  it('knows which angles get no label', () => {
    for (const d of [0, 90, 180, -90, 270, 89.999]) expect(isSquareAngle(d)).toBe(true);
    for (const d of [14, -0.4, 45, 179.5]) expect(isSquareAngle(d)).toBe(false);
  });
});

describe('setFixtureLine', () => {
  const base = addFixture(addFixture(emptyLayout(), 'strip', [1, 1], { id: 's' }), 'track', [0, 0], { id: 't' });
  it('a strip keeps its start as the position', () => {
    const l = setFixtureLine(base, 's', [2, 3], 90, 1.5);
    const f = l.fixtures.find((x) => x.id === 's')!;
    expect([f.position[0], f.position[2]]).toEqual([2, 3]);
    expect(f.rotation).toBe(90);
    expect(f.length).toBe(1.5);
    expect(fixtureLineEnds(f)[1][1]).toBeCloseTo(1.5, 9);
  });
  it('a track keeps its middle as the position', () => {
    const l = setFixtureLine(base, 't', [0, 0], 0, 2);
    const f = l.fixtures.find((x) => x.id === 't')!;
    expect([f.position[0], f.position[2]]).toEqual([1, 0]);
    expect(fixtureLineEnds(f)[0]).toEqual([0, 0]);
  });
  it('refuses a length out of range, other kinds and bad numbers', () => {
    expect(setFixtureLine(base, 's', [0, 0], 0, 50)).toBe(base);
    expect(setFixtureLine(base, 's', [Number.NaN, 0], 0, 1)).toBe(base);
    const bulb = addFixture(base, 'bulb', [0, 0], { id: 'b' });
    expect(setFixtureLine(bulb, 'b', [0, 0], 0, 1)).toBe(bulb);
  });
});
