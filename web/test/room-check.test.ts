import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { isRectRoom, type Point } from '../src/lib/layout-edit';
import type { ReviewItem } from '../src/lib/import-merge';
import type { RoomCheck, RoomFeature } from '../src/lib/layoutImport';
import {
  applyCornerAngle, applyFeature, applyWallLength, checkItems, checkText, edgeLength, interiorAngle, openingRefs, roomOpenings, shiftReviewItems, wallAlongEdge,
} from '../src/lib/room-check';

const home = (): HomeLayout => structuredClone(demo) as unknown as HomeLayout;
const room = (l: HomeLayout, id: string) => l.rooms.find((r) => r.id === id)!;
const check = (over: Partial<RoomCheck>): RoomCheck => ({ confidence: 0.7, missing: [], walls: [], corners: [], features: [], ...over });
const feature = (over: Partial<RoomFeature>): RoomFeature => ({ id: 'x1', wall: 1, kind: 'window', centerCm: 150, widthCm: 100, sillCm: 90, headCm: 210, planOpening: null, confidence: 0.8, ...over });

describe('room check (docs/ROOM-PHOTOS.md)', () => {
  it('finds the wall along a side of a room: parallel, on its line, covering at least half of it', () => {
    const l = home();
    const bed = room(l, 'bedroom').polygon as Point[];
    expect(wallAlongEdge(l, bed[1]!, bed[2]!)).toBe(6); // the wall between the bedroom and the office
    expect(wallAlongEdge(l, bed[0]!, bed[1]!)).toBe(4); // a long wall running on past the room
    const living = room(l, 'living').polygon as Point[];
    // Living room to dining is open: the short wall there covers less than half of the side.
    expect(wallAlongEdge(l, living[1]!, living[2]!)).toBeNull();
  });

  it("lists the plan's doors and windows on each side, centre from the side's first corner, in cm", () => {
    expect(roomOpenings(home(), 'bedroom')).toEqual([
      { wall: 0, kind: 'door', centerCm: 300, widthCm: 90 },
      { wall: 2, kind: 'window', centerCm: 200, widthCm: 180 },
      { wall: 3, kind: 'window', centerCm: 150, widthCm: 120 },
    ]);
    expect(roomOpenings(home(), 'nope')).toEqual([]);
  });

  it('angles inside the room: 90 in a rectangle, 270 at the inner corner of an L', () => {
    const l = home();
    const hall = room(l, 'hall').polygon as Point[];
    expect(hall.map((_, i) => Math.round(interiorAngle(hall, i)))).toEqual([90, 90, 90, 90, 270, 90]);
    // The same the other way round.
    const back = hall.slice().reverse();
    expect(back.map((_, i) => Math.round(interiorAngle(back, i)))).toEqual([90, 270, 90, 90, 90, 90]);
  });

  it('a rectangle: "Use 4.12 m" moves the wall across, the room next door follows, and the room stays a rectangle', () => {
    const l = home();
    const { layout, ok } = applyWallLength(l, 'bedroom', 0, 4.12);
    expect(ok).toBe(true);
    expect(edgeLength(room(layout, 'bedroom'), 0)).toBeCloseTo(4.12, 9);
    expect(edgeLength(room(layout, 'bedroom'), 2)).toBeCloseTo(4.12, 9);
    expect(isRectRoom(room(layout, 'bedroom'))).toBe(true);
    expect(layout.walls[6]!.a).toEqual([-1.08, 0.8]);
    expect(layout.walls[6]!.b).toEqual([-1.08, 3.8]);
    expect(edgeLength(room(layout, 'office'), 0)).toBeCloseTo(2.88, 9);
    expect(isRectRoom(room(layout, 'office'))).toBe(true);
    // Nothing else moved.
    expect(layout.walls[4]).toEqual(l.walls[4]);
    expect(room(layout, 'living')).toEqual(room(l, 'living'));
    // Shorter works the same way.
    const short = applyWallLength(l, 'bedroom', 0, 3.9).layout;
    expect(edgeLength(room(short, 'bedroom'), 0)).toBeCloseTo(3.9, 9);
    expect(short.walls[6]!.a).toEqual([-1.3, 0.8]);
  });

  it('a rectangle with no wall across (an open side): only the room changes', () => {
    const l = home();
    // Side 1 is the top wall; the side across it (to the dining room) has no wall.
    const { layout, ok } = applyWallLength(l, 'living', 0, 6);
    expect(ok).toBe(true);
    expect(edgeLength(room(layout, 'living'), 0)).toBeCloseTo(6, 9);
    expect(isRectRoom(room(layout, 'living'))).toBe(true);
    expect(layout.walls).toEqual(l.walls);
  });

  it('an L shape: the far corner moves along the side, and the wall ending there moves with it', () => {
    const l = home();
    // Hall side 4 runs from corner 4 (3.8, 3.8) to corner 5 (3.8, 0.8), along wall 8.
    const { layout, ok } = applyWallLength(l, 'hall', 3, 2.9);
    expect(ok).toBe(true);
    expect(edgeLength(room(layout, 'hall'), 3)).toBeCloseTo(2.9, 9);
    expect(room(layout, 'hall').polygon[4]).toEqual([3.8, 0.9]);
    expect(layout.walls[8]!.a).toEqual([3.8, 0.9]);
  });

  it('refuses what it cannot do, and says so', () => {
    const l = home();
    expect(applyWallLength(l, 'bedroom', 9, 3)).toEqual({ layout: l, ok: false });
    expect(applyWallLength(l, 'nope', 0, 3).ok).toBe(false);
    expect(applyWallLength(l, 'bedroom', 0, 4).ok).toBe(false); // already 4 m
    expect(applyWallLength(l, 'bedroom', 0, Number.NaN).ok).toBe(false);
    expect(applyCornerAngle(l, 'bedroom', 0, 90).ok).toBe(false);
    expect(applyFeature(l, 'bedroom', feature({ kind: 'niche' })).ok).toBe(false);
    expect(applyFeature(l, 'living', feature({ wall: 1 })).ok).toBe(false); // no wall along that side
  });

  it('"Use 92°": the side after the corner turns about it and keeps its length', () => {
    const l = home();
    const { layout, ok } = applyCornerAngle(l, 'bedroom', 1, 92);
    expect(ok).toBe(true);
    const bed = room(layout, 'bedroom');
    expect(interiorAngle(bed.polygon as Point[], 1)).toBeCloseTo(92, 3);
    expect(edgeLength(bed, 1)).toBeCloseTo(3, 6);
    expect(bed.polygon[0]).toEqual(room(l, 'bedroom').polygon[0]);
    // The wall along that side (6) has its far end moved with the corner.
    expect(layout.walls[6]!.b[0]).toBeCloseTo(bed.polygon[2]![0], 6);
    expect(layout.walls[6]!.b[1]).toBeCloseTo(bed.polygon[2]![1], 6);
  });

  it('"Add it" puts a window where Lumen saw it; "Move it" moves the one the plan has', () => {
    const l = home();
    const added = applyFeature(l, 'bedroom', feature({ wall: 1, centerCm: 150, widthCm: 100 }));
    expect(added.ok).toBe(true);
    expect(added.layout.walls[6]!.openings).toEqual([{ at: 1.5, width: 1, kind: 'window', sill: 0.9, head: 2.1 }]);
    const moved = applyFeature(l, 'bedroom', feature({ wall: 0, kind: 'door', centerCm: 320, widthCm: 90, sillCm: null, headCm: null, planOpening: 0 }));
    expect(moved.ok).toBe(true);
    expect(moved.layout.walls[4]!.openings![0]!.at).toBeCloseTo(3.2, 9);
    expect(moved.layout.walls[4]!.openings![1]).toEqual(l.walls[4]!.openings![1]);
  });

  it('"Move it" after an "Add it" still moves the opening the read meant (refs taken when the read started)', () => {
    const l = home();
    const refs = openingRefs(l, 'bedroom');
    const added = applyFeature(l, 'bedroom', feature({ wall: 1, centerCm: 150, widthCm: 100 }), refs).layout;
    // The new window sits before the wall-3 window in the live list, so index 2 there is now the wall-2 window.
    expect(roomOpenings(added, 'bedroom').map((o) => o.wall)).toEqual([0, 1, 2, 3]);
    const move = feature({ id: 'x2', wall: 3, centerCm: 170, widthCm: 120, planOpening: 2 });
    expect(checkItems(added, 'bedroom', check({ features: [move] }), refs).map((i) => i.type === 'feature' && i.mode)).toEqual(['move']);
    const moved = applyFeature(added, 'bedroom', move, refs);
    expect(moved.ok).toBe(true);
    expect(roomOpenings(moved.layout, 'bedroom')).toEqual([
      { wall: 0, kind: 'door', centerCm: 300, widthCm: 90 },
      { wall: 1, kind: 'window', centerCm: 150, widthCm: 100 },
      { wall: 2, kind: 'window', centerCm: 200, widthCm: 180 },
      { wall: 3, kind: 'window', centerCm: 170, widthCm: 120 },
    ]);
  });

  it('only asks what is still worth asking, in plain words', () => {
    const l = home();
    const c = check({
      walls: [
        { wall: 0, planCm: 400, status: 'different', seenCm: 412, suggestCm: 412, confidence: 0.8, reason: 'door' },
        { wall: 1, planCm: 300, status: 'matches', seenCm: null, suggestCm: null, confidence: 0.9, reason: '' },
        { wall: 2, planCm: 400, status: 'different', seenCm: 700, suggestCm: null, confidence: 0.8, reason: '' },
        { wall: 7, planCm: 1, status: 'different', seenCm: 5, suggestCm: 5, confidence: 0.9, reason: '' },
      ],
      corners: [{ corner: 1, planDeg: 90, status: 'different', seenDeg: 92, suggestDeg: 92, confidence: 0.7 }],
      features: [
        feature({ id: 'x1', wall: 1 }),
        feature({ id: 'x2', wall: 0, kind: 'door', centerCm: 302, widthCm: 90, planOpening: 0 }), // already right
        feature({ id: 'x3', wall: 0, kind: 'door', centerCm: 320, widthCm: 90, planOpening: 0 }),
        feature({ id: 'x4', wall: 3, kind: 'niche' }),
      ],
    });
    const items = checkItems(l, 'bedroom', c);
    expect(items.map((i) => `${i.type}:${i.key}`)).toEqual(['wall:w0', 'wall_unsure:w2', 'corner:c1', 'feature:x1', 'feature:x3', 'feature:x4']);
    expect(items.map((i) => checkText(i, 4))).toEqual([
      'Lumen thinks the wall between corner 1 and corner 2 is 4.12 m. Your plan says 4.00 m.',
      'Lumen sees the wall between corner 3 and corner 4 differently, but is not sure enough. Measure it in the Plan.',
      'Lumen thinks corner 2 is 92°. Your plan says 90°.',
      'Lumen sees a window on the wall between corner 2 and corner 3 that your plan does not have.',
      'Lumen thinks the door on wall 1 is 20 cm further along.',
      "Lumen sees a niche on the wall between corner 4 and corner 1. Lumen can't draw niches yet.",
    ]);
    // Once used, it is not asked again; the wall across a rectangle was fixed with it.
    const after = applyWallLength(l, 'bedroom', 0, 4.12).layout;
    const again = checkItems(after, 'bedroom', check({ walls: [c.walls[0]!, { ...c.walls[0]!, wall: 2 }] }));
    expect(again).toEqual([]);
    const withWindow = applyFeature(l, 'bedroom', c.features[0]!).layout;
    expect(checkItems(withWindow, 'bedroom', check({ features: [c.features[0]!] }))).toEqual([]);
    expect(checkItems(l, 'bedroom', undefined)).toEqual([]);
  });

  it('asks to measure only a wall or corner the API was not sure about', () => {
    const l = home();
    const plan = (i: number) => edgeLength(room(l, 'bedroom'), i) * 100;
    const c = check({
      walls: [
        // Seen 2 cm off and sure: the API makes no suggestion and no flag, so nothing to ask.
        { wall: 0, planCm: plan(0), status: 'different', seenCm: plan(0) + 2, suggestCm: null, confidence: 0.9, reason: '' },
        // Seen 50 cm off but not sure: measure it.
        { wall: 1, planCm: plan(1), status: 'different', seenCm: plan(1) + 50, suggestCm: null, confidence: 0.4, reason: '' },
      ],
      corners: [
        { corner: 0, planDeg: 90, status: 'different', seenDeg: 105, suggestDeg: null, confidence: 0.3 },
        // A rectangle's lone corner is dropped without a flag: no card.
        { corner: 2, planDeg: 90, status: 'different', seenDeg: 93, suggestDeg: null, confidence: 0.9 },
      ],
    });
    const flags = [
      { path: 'walls[1]', code: 'dropped', message: 'Lumen sees this wall differently but is not sure enough. Measure it.' },
      { path: 'corners[0]', code: 'dropped', message: 'Lumen sees this corner differently but is not sure enough. Measure it.' },
    ];
    const items = checkItems(l, 'bedroom', c, undefined, flags);
    expect(items.map((i) => `${i.type}:${i.key}`)).toEqual(['wall_unsure:w1', 'corner_unsure:c0']);
    expect(checkText(items[1]!, 4)).toBe('Lumen sees corner 1 differently, but is not sure enough. Measure it in the Plan.');
    // Without the flag the corner is not asked about.
    expect(checkItems(l, 'bedroom', c).map((i) => i.type)).toEqual(['wall_unsure']);
  });

  it('moves the review furniture standing against a side that moved, and nothing else', () => {
    const l = home();
    const before = room(l, 'bedroom');
    const after = room(applyWallLength(l, 'bedroom', 0, 4.12).layout, 'bedroom');
    const items: ReviewItem[] = [
      // A wardrobe against the moving wall (x = -1.2 m), 60 cm deep.
      { key: 'a', type: 'furniture', accepted: true, flags: [], item: { id: 'f1', kind: 'wardrobe', sizeCm: [100, 200, 60], position: [-150, 0, 200], rotation: 90 } },
      { key: 'b', type: 'furniture', accepted: true, flags: [], item: { id: 'f2', kind: 'bed', sizeCm: [160, 50, 200], position: [-400, 0, 230], rotation: 0 } },
      { key: 'c', type: 'lamp', accepted: true, flags: [], item: { id: 'l1', kind: 'wall', position: [-125, 180, 150] } },
    ];
    const out = shiftReviewItems(items, before, after);
    expect(out[0]!.item.position).toEqual([-138, 0, 200]);
    expect(out[1]).toBe(items[1]);
    expect(out[2]!.item.position).toEqual([-113, 180, 150]);
    expect(shiftReviewItems(items, before, before)).toBe(items);
  });
});
