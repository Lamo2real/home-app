import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { addBulb, addFixture, addFurniture, addOpening, addRoomRect, addWall, emptyLayout, LIMITS, linkFixture, type ElementRef } from '../src/lib/layout-edit';
import {
  alignMany, allRefs, boundsOf, cleanRefs, clipSize, copyRefs, deleteMany, distributeMany, pasteClip, refsInBox, similarRefs,
  toggleRef, translateMany, unionBounds,
} from '../src/lib/multi';

const demo = demoLayout as unknown as HomeLayout;

/** Three 1 m boxes in a row at x = 0, 2 and 5, and a lamp. */
function row(): HomeLayout {
  let l = addRoomRect(emptyLayout(), [-1, -1], [8, 4], { id: 'r' });
  l = addFurniture(l, 'cabinet', [0.5, 0.5], { id: 'a', size: [1, 0.8, 1] });
  l = addFurniture(l, 'cabinet', [2.5, 1.0], { id: 'b', size: [1, 0.8, 1] });
  l = addFurniture(l, 'cabinet', [5.5, 0.7], { id: 'c', size: [1, 0.8, 1] });
  return addFixture(l, 'ceiling', [3, 3], { id: 'x' });
}
const fu = (id: string): ElementRef => ({ type: 'furniture', id });
const pos = (l: HomeLayout, id: string) => { const f = l.furniture.find((x) => x.id === id)!; return [f.position[0], f.position[2]]; };

describe('picking many', () => {
  it('toggles a ref in and out', () => {
    expect(toggleRef([], fu('a'))).toEqual([fu('a')]);
    expect(toggleRef([fu('a'), fu('b')], fu('a'))).toEqual([fu('b')]);
  });
  it('select all lists walls, rooms, furniture and lamps, never doors on their own', () => {
    const l = addOpening(addWall(emptyLayout(), [0, 0], [4, 0]), 0, 'door', 1);
    expect(allRefs(l)).toEqual([{ type: 'wall', index: 0 }]);
    expect(allRefs(demo).length).toBe(demo.walls.length + demo.rooms.length + demo.furniture.length + demo.fixtures.length);
  });
  it('a box picks what is wholly inside it; rooms only when asked', () => {
    const l = row();
    expect(refsInBox(l, [-0.1, -0.1, 3.1, 1.6])).toEqual([fu('a'), fu('b')]);
    expect(refsInBox(l, [3.1, 1.6, -0.1, -0.1])).toEqual([fu('a'), fu('b')]); // drawn either way
    expect(refsInBox(l, [0.1, -0.1, 3.1, 1.6])).toEqual([fu('b')]); // a only half inside
    expect(refsInBox(l, [-2, -2, 9, 5])).not.toContainEqual({ type: 'room', id: 'r' });
    expect(refsInBox(l, [-2, -2, 9, 5], { rooms: true })).toContainEqual({ type: 'room', id: 'r' });
  });
  it('select similar picks the same kind', () => {
    const l = addFurniture(row(), 'sofa', [6, 3], { id: 's' });
    expect(similarRefs(l, fu('a')).map((r) => (r as { id: string }).id)).toEqual(['a', 'b', 'c']);
    expect(similarRefs(l, { type: 'fixture', id: 'x' })).toEqual([{ type: 'fixture', id: 'x' }]);
    expect(similarRefs(demo, { type: 'wall', index: 2 })).toHaveLength(demo.walls.length);
  });
  it('cleans out refs that are gone, repeats, and doors whose wall is picked too', () => {
    const l = addOpening(addWall(emptyLayout(), [0, 0], [4, 0]), 0, 'door', 1);
    const door: ElementRef = { type: 'opening', wall: 0, index: 0 };
    expect(cleanRefs(l, [door, { type: 'wall', index: 0 }, fu('nope'), door])).toEqual([{ type: 'wall', index: 0 }]);
    expect(cleanRefs(l, [door])).toEqual([door]);
  });
  it('bounds: a strip its whole length, the union of many', () => {
    const l = addFixture(row(), 'strip', [1, 2], { id: 's', length: 2, rotation: 0 });
    expect(boundsOf(l, { type: 'fixture', id: 's' })).toEqual([1, 2, 3, 2]);
    expect(unionBounds(l, [fu('a'), fu('c')])).toEqual([0, 0, 6, 1.2]);
    expect(unionBounds(l, [])).toBeNull();
  });
});

describe('moving and deleting many', () => {
  it('moves them all by the same amount, in clean metres', () => {
    const l = translateMany(row(), [fu('a'), fu('b'), { type: 'fixture', id: 'x' }], 0.1, 0.2);
    expect(pos(l, 'a')).toEqual([0.6, 0.7]);
    expect(pos(l, 'b')).toEqual([2.6, 1.2]);
    expect(l.fixtures[0]!.position[2]).toBe(3.2);
    expect(pos(l, 'c')).toEqual([5.5, 0.7]);
    expect(translateMany(row(), [fu('a')], 0, 0)).toEqual(row());
  });
  it('moves walls with their doors', () => {
    let l = addWall(addWall(emptyLayout(), [0, 0], [4, 0]), [0, 2], [4, 2]);
    l = addOpening(l, 1, 'door', 2);
    l = translateMany(l, [{ type: 'wall', index: 0 }, { type: 'wall', index: 1 }], 1, 0);
    expect(l.walls.map((w) => w.a)).toEqual([[1, 0], [1, 2]]);
    expect(l.walls[1]!.openings![0]!.at).toBe(2);
  });
  it('deletes many walls and doors without picking the wrong one by index', () => {
    let l = emptyLayout();
    for (let i = 0; i < 4; i++) l = addWall(l, [0, i], [4, i]);
    l = addOpening(addOpening(l, 3, 'door', 1), 3, 'window', 3);
    const out = deleteMany(l, [{ type: 'wall', index: 1 }, { type: 'opening', wall: 3, index: 0 }, { type: 'wall', index: 2 }]);
    expect(out.walls.map((w) => w.a[1])).toEqual([0, 3]);
    expect(out.walls[1]!.openings!.map((o) => o.kind)).toEqual(['window']);
  });
  it('deletes furniture, lamps and rooms together', () => {
    const out = deleteMany(row(), [fu('a'), { type: 'fixture', id: 'x' }, { type: 'room', id: 'r' }]);
    expect(out.furniture.map((f) => f.id)).toEqual(['b', 'c']);
    expect(out.fixtures).toEqual([]);
    expect(out.rooms).toEqual([]);
  });
});

describe('copy and paste', () => {
  it('copies deep and pastes with new ids, moved, and picks what it added', () => {
    const l = row();
    const clip = copyRefs(l, [fu('a'), { type: 'fixture', id: 'x' }])!;
    expect(clipSize(clip)).toBe(2);
    let n = 0;
    const { layout, refs } = pasteClip(l, clip, [0.2, 0.2], (p) => `${p}-${++n}`);
    expect(layout.furniture.map((f) => f.id)).toEqual(['a', 'b', 'c', 'fu-1']);
    expect(pos(layout, 'fu-1')).toEqual([0.7, 0.7]);
    expect(layout.fixtures.map((f) => f.id)).toEqual(['x', 'fx-2']);
    expect(refs).toEqual([fu('fu-1'), { type: 'fixture', id: 'fx-2' }]);
    // The clip is a copy: moving the original after copying changes nothing in it.
    expect(clip.furniture[0]!.position[0]).toBe(0.5);
  });
  it('a pasted lamp starts unlinked; a pasted room is "(copy)" and keeps no Hue room', () => {
    let l = addBulb(linkFixture(row(), 'x', 'hue-1'), 'x', 'hue-2');
    l = { ...l, rooms: [{ ...l.rooms[0]!, hueRoomId: 'h' }] };
    const { layout } = pasteClip(l, copyRefs(l, [{ type: 'fixture', id: 'x' }, { type: 'room', id: 'r' }])!, [9, 0]);
    expect(layout.fixtures[1]!.hueLightId).toBeUndefined();
    expect(layout.fixtures[1]!.bulbs).toBeUndefined();
    expect(layout.fixtures[0]!.bulbs).toEqual(['hue-2']);
    expect(layout.rooms[1]!.name).toBe(`${l.rooms[0]!.name} (copy)`);
    expect(layout.rooms[1]!.hueRoomId).toBeUndefined();
    expect(layout.rooms[1]!.polygon[0]).toEqual([8, -1]);
  });
  it('pasted walls get new window ids; the plan limits are kept', () => {
    let l = addOpening(addWall(emptyLayout(), [0, 0], [4, 0]), 0, 'window', 2);
    const id0 = l.walls[0]!.openings![0]!.id;
    const { layout, refs } = pasteClip(l, copyRefs(l, [{ type: 'wall', index: 0 }])!, [0, 1]);
    expect(refs).toEqual([{ type: 'wall', index: 1 }]);
    expect(layout.walls[1]!.openings![0]!.id).toBeTruthy();
    expect(layout.walls[1]!.openings![0]!.id).not.toBe(id0);
    l = { ...l, walls: Array.from({ length: LIMITS.walls }, () => l.walls[0]!) };
    expect(pasteClip(l, copyRefs(l, [{ type: 'wall', index: 0 }])!, [0, 1]).layout).toBe(l);
  });
  it('nothing to copy gives no clip', () => expect(copyRefs(row(), [fu('nope')])).toBeNull());
});

describe('line up and space evenly', () => {
  it('lines up left, centre, right, top, middle and bottom edges', () => {
    const refs = [fu('a'), fu('b'), fu('c')];
    expect(['a', 'b', 'c'].map((id) => pos(alignMany(row(), refs, 'left'), id)[0])).toEqual([0.5, 0.5, 0.5]);
    expect(['a', 'b', 'c'].map((id) => pos(alignMany(row(), refs, 'right'), id)[0])).toEqual([5.5, 5.5, 5.5]);
    expect(['a', 'b', 'c'].map((id) => pos(alignMany(row(), refs, 'centre'), id)[0])).toEqual([3, 3, 3]);
    expect(['a', 'b', 'c'].map((id) => pos(alignMany(row(), refs, 'top'), id)[1])).toEqual([0.5, 0.5, 0.5]);
    expect(['a', 'b', 'c'].map((id) => pos(alignMany(row(), refs, 'bottom'), id)[1])).toEqual([1, 1, 1]);
    expect(['a', 'b', 'c'].map((id) => pos(alignMany(row(), refs, 'middle'), id)[1])).toEqual([0.75, 0.75, 0.75]);
  });
  it('needs two or more', () => expect(alignMany(row(), [fu('a')], 'left')).toEqual(row()));
  it('spaces them evenly between the first and the last', () => {
    const l = distributeMany(row(), [fu('c'), fu('a'), fu('b')], 'x');
    // a 0..1 and c 5..6 stay; b goes to the middle of the gap: 2..3 → 2.5..3.5, gaps of 1.5 m.
    expect(pos(l, 'a')[0]).toBe(0.5);
    expect(pos(l, 'b')[0]).toBe(3);
    expect(pos(l, 'c')[0]).toBe(5.5);
  });
  it('spaces on y too, and needs three or more', () => {
    let l = row();
    l = addFurniture(l, 'cabinet', [7, 3], { id: 'd', size: [1, 0.8, 1] });
    const out = distributeMany(l, [fu('a'), fu('c'), fu('d')], 'y');
    // a 0..1 (y), c 0.2..1.2, d 2.5..3.5: c goes to keep two equal gaps.
    const ys = ['a', 'c', 'd'].map((id) => pos(out, id)[1]);
    expect(ys[0]).toBe(0.5);
    expect(ys[2]).toBe(3);
    expect(ys[1]).toBe(1.75);
    expect(distributeMany(row(), [fu('a'), fu('b')], 'x')).toEqual(row());
  });
});
