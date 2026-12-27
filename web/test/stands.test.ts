/** On the table (docs/LAYOUT-EDITOR.md "On the table"): a table lamp stands on furniture and goes where it goes. */
import { describe, expect, it } from 'vitest';
import type { Fixture, Furniture, HomeLayout } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { applyRoomFill, replaceRoomFill, type ReviewItem } from '../src/lib/import-merge';
import { catalogItem, TOPS } from '../src/lib/catalog';
import {
  addFixture, addFurniture, addRoomRect, changeFixtureKind, deleteFurniture, deleteRoom, duplicateFixture, duplicateFurniture,
  emptyLayout, gatherLamps, History, linkFixture, moveFixture, moveFurniture, nearTop, nudge, resizeFurniture, resizeFurnitureAt,
  rotateFurniture, setFixtureHeight, setFurnitureElevation, setFurnitureKind, settleLamps, spotUnderRay, standWords, topAt,
} from '../src/lib/layout-edit';
import { setLocked } from '../src/lib/arrange';
import { alignMany, copyRefs, distributeMany, pasteClip, translateMany } from '../src/lib/multi';
import { placeLights } from '../src/lib/placement';
import { layoutSnapTargets } from '../src/lib/snap';

const lamp = (l: HomeLayout, id = 't'): Fixture => l.fixtures.find((f) => f.id === id)!;
const piece = (l: HomeLayout, id: string): Furniture => l.furniture.find((f) => f.id === id)!;

/** A 6 x 4 m room with a coffee table (1.1 x 0.6 m, top 38 cm) at 2,2 and a table lamp `t` on it, 30 cm along it. */
function room(): HomeLayout {
  let l = addRoomRect(emptyLayout('Room'), [0, 0], [6, 4], { id: 'r1', name: 'Living', archetype: 'living_room' });
  l = addRoomRect(l, [6, 0], [10, 4], { id: 'r2', name: 'Hall', archetype: 'hallway' });
  l = addFurniture(l, 'coffee_table', [2, 2], { id: 'table' });
  return addFixture(l, 'table_lamp', [2.3, 2], { id: 't' });
}

describe('putting a table lamp on a table', () => {
  it('stands on the flat top under it, at the top’s height; off it, on the floor', () => {
    let l = room();
    expect(lamp(l)).toMatchObject({ standsOn: 'table', position: [2.3, 0.38, 2] });
    l = moveFixture(l, 't', [4, 3]);
    expect(lamp(l)).toEqual({ id: 't', kind: 'table_lamp', roomId: 'r1', position: [4, 0, 3] });
    l = moveFixture(l, 't', [1.6, 2.2]);
    expect(lamp(l)).toMatchObject({ standsOn: 'table', position: [1.6, 0.38, 2.2] });
    // The arrow keys do the same as a drag.
    l = moveFixture(l, 't', [2.54, 2]);
    l = nudge(l, { type: 'fixture', id: 't' }, 'right', 0.1);
    expect(lamp(l).standsOn).toBeUndefined();
    expect(lamp(l).position[1]).toBe(0);
  });

  it('takes the highest top there is, and follows a turned piece’s real outline', () => {
    let l = addFurniture(room(), 'shelf', [2.3, 2], { id: 'shelf' });
    expect(topAt(l, [2.3, 2])!.id).toBe('shelf');
    l = addFixture(l, 'table_lamp', [2.3, 2], { id: 'u' });
    expect(lamp(l, 'u')).toMatchObject({ standsOn: 'shelf', position: [2.3, 1.04, 2] });
    // Turned a quarter, the table is 60 cm along the plan's x and 1.1 m along its y.
    const turned = rotateFurniture(addFurniture(emptyLayout(), 'coffee_table', [0, 0], { id: 'c' }), 'c', 90);
    expect(topAt(turned, [0, 0.5])?.id).toBe('c');
    expect(topAt(turned, [0.5, 0])).toBeNull();
    // A rug, a sofa and a bed are no table tops.
    for (const kind of ['rug', 'sofa', 'bed']) expect(topAt(addFurniture(emptyLayout(), kind, [0, 0]), [0, 0])).toBeNull();
    for (const kind of TOPS) expect(catalogItem(kind), kind).toBeDefined();
  });

  it('leaves floor and ceiling lamps alone', () => {
    const l = addFixture(addFixture(room(), 'floor_lamp', [2, 2], { id: 'f' }), 'ceiling', [2, 2], { id: 'c' });
    expect(lamp(l, 'f')).toEqual({ id: 'f', kind: 'floor_lamp', roomId: 'r1', position: [2, 0, 2] });
    expect(lamp(l, 'c').standsOn).toBeUndefined();
  });

  it('links a lamp changed into a table lamp, and lets go of one changed into another kind', () => {
    let l = addFixture(room(), 'ceiling', [2, 2], { id: 'c' });
    l = changeFixtureKind(l, 'c', 'table_lamp');
    expect(lamp(l, 'c')).toMatchObject({ standsOn: 'table', position: [2, 0.38, 2] });
    for (const kind of ['floor_lamp', 'bulb', 'strip', 'pendant'] as const) {
      expect(lamp(changeFixtureKind(l, 'c', kind), 'c').standsOn, kind).toBeUndefined();
    }
  });

  it('a typed height takes it off the table; the same height does not', () => {
    const l = room();
    expect(setFixtureHeight(l, 't', 0.38)).toBe(l);
    const up = setFixtureHeight(l, 't', 0.9);
    expect(lamp(up).standsOn).toBeUndefined();
    expect(lamp(moveFurniture(up, 'table', [4, 2])).position).toEqual([2.3, 0.9, 2]);
  });

  it('the demo home’s table lamps stand on what is drawn under them', () => {
    const demo = demoLayout as unknown as HomeLayout, lamps = demo.fixtures.filter((f) => f.kind === 'table_lamp');
    expect(lamps.map((f) => f.standsOn)).toEqual(['bedroom-ns-l', 'bedroom-ns-r', 'office-desk']);
    for (const f of lamps) {
      const on = topAt(demo, [f.position[0], f.position[2]])!;
      expect(on.id).toBe(f.standsOn);
      expect(f.position[1]).toBe(on.position[1] + on.size![1]);
    }
    expect(settleLamps(demo)).toBe(demo);
  });
});

describe('the table changes and the lamp follows', () => {
  it('moves and turns with it, into its room', () => {
    let l = moveFurniture(room(), 'table', [8, 1]);
    expect(lamp(l)).toMatchObject({ standsOn: 'table', roomId: 'r2', position: [8.3, 0.38, 1] });
    l = rotateFurniture(l, 'table', 90);
    expect(lamp(l).position).toEqual([8, 0.38, 0.7]);
    l = rotateFurniture(l, 'table', 180);
    expect(lamp(l).position).toEqual([7.7, 0.38, 1]);
    l = rotateFurniture(l, 'table', 0);
    expect(lamp(l).position).toEqual([8.3, 0.38, 1]);
  });

  it('keeps its spot when the table is resized, pulled in where the top no longer reaches', () => {
    let l = resizeFurniture(room(), 'table', [2, 0.5, 0.8]);
    expect(lamp(l).position).toEqual([2.3, 0.5, 2]);
    l = resizeFurniture(l, 'table', [0.4, 0.5, 0.8]);
    expect(lamp(l)).toMatchObject({ standsOn: 'table', position: [2.2, 0.5, 2] });
  });

  it('a side dragged on the Plan moves the middle but not the lamp', () => {
    // The left side pulled 60 cm out: the right side stays at 2.55.
    let l = resizeFurnitureAt(room(), 'table', [1.7, 0.38, 0.6], [1.7, 2]);
    expect(piece(l, 'table').position).toEqual([1.7, 0, 2]);
    expect(lamp(l).position).toEqual([2.3, 0.38, 2]);
    // The right side pushed in past the lamp.
    l = resizeFurnitureAt(l, 'table', [0.8, 0.38, 0.6], [1.25, 2]);
    expect(lamp(l).position).toEqual([1.65, 0.38, 2]);
    expect(topAt(l, [1.65, 2])!.id).toBe('table');
  });

  it('stays on the edge of a turned piece it was pulled in to', () => {
    let l = rotateFurniture(room(), 'table', 33);
    l = resizeFurniture(l, 'table', [0.2, 0.38, 0.6]);
    const [x, , z] = lamp(l).position;
    expect(topAt(l, [x, z])?.id).toBe('table');
    expect(lamp(l).standsOn).toBe('table');
  });

  it('rises with it and changes height with its kind; a kind with no flat top puts it on the floor', () => {
    let l = setFurnitureElevation(room(), 'table', 0.2);
    expect(lamp(l).position[1]).toBe(0.58);
    l = setFurnitureKind(l, 'table', 'desk');
    expect(lamp(l)).toMatchObject({ standsOn: 'table', position: [2.3, 0.58, 2] });
    l = setFurnitureKind(l, 'table', 'sofa');
    expect(lamp(l)).toEqual({ id: 't', kind: 'table_lamp', roomId: 'r1', position: [2.3, 0, 2] });
  });

  it('a deleted table leaves its lamp on the floor, with its Hue lamp', () => {
    const l = deleteFurniture(linkFixture(room(), 't', 'hue-1'), 'table');
    expect(lamp(l)).toEqual({ id: 't', kind: 'table_lamp', roomId: 'r1', position: [2.3, 0, 2], hueLightId: 'hue-1' });
    expect(lamp(deleteRoom(room(), 'r1')).standsOn).toBe('table');
  });

  it('a locked lamp still rides its table, and undo takes it all back in one step', () => {
    const l = setLocked(room(), [{ type: 'fixture', id: 't' }], true);
    const moved = moveFurniture(l, 'table', [4, 2]);
    expect(lamp(moved).position).toEqual([4.3, 0.38, 2]);
    const history = new History(l);
    history.push(moved);
    expect(history.undo()).toBe(l);
  });
});

describe('copies', () => {
  it('a duplicated table brings copies of its lamps, not linked to Hue', () => {
    const l = duplicateFurniture(linkFixture(room(), 't', 'hue-1'), 'table', 'copy');
    const made = l.fixtures.find((f) => f.id !== 't')!;
    expect(made).toMatchObject({ kind: 'table_lamp', standsOn: 'copy', position: [2.5, 0.38, 2.2] });
    expect(made.hueLightId).toBeUndefined();
    expect(lamp(l)).toMatchObject({ standsOn: 'table', hueLightId: 'hue-1' });
  });

  it('a duplicated lamp stands on what is under the copy', () => {
    expect(lamp(duplicateFixture(room(), 't', 'u'), 'u')).toMatchObject({ standsOn: 'table', position: [2.5, 0.38, 2.2] });
    const edge = moveFixture(room(), 't', [2.5, 2.25]);
    expect(lamp(duplicateFixture(edge, 't', 'u'), 'u').position[1]).toBe(0);
  });

  it('a pasted table and lamp: the lamp is on the copy and moved once', () => {
    const l = room();
    for (const refs of [[{ type: 'furniture', id: 'table' }], [{ type: 'furniture', id: 'table' }, { type: 'fixture', id: 't' }]] as const) {
      const clip = copyRefs(l, [...refs])!;
      const out = pasteClip(l, clip, [3, 1], (p) => `${p}-new`);
      expect(lamp(out.layout, 'fx-new')).toMatchObject({ standsOn: 'fu-new', position: [5.3, 0.38, 3] });
      expect(lamp(out.layout)).toEqual(lamp(l));
      // Only what was asked for is picked.
      expect(out.refs).toHaveLength(refs.length);
    }
  });

  it('a lamp pasted without its table stands on what is under it there', () => {
    const l = room(), clip = copyRefs(l, [{ type: 'fixture', id: 't' }])!;
    expect(lamp(pasteClip(l, clip, [3, 1], () => 'u').layout, 'u')).toEqual({ id: 'u', kind: 'table_lamp', roomId: 'r1', position: [5.3, 0, 3] });
    expect(lamp(pasteClip(l, clip, [0.1, 0], () => 'u').layout, 'u').standsOn).toBe('table');
    // Back in its place after a cut, the table gone meanwhile.
    expect(lamp(pasteClip(deleteFurniture(l, 'table'), clip, [0, 0], () => 'u').layout, 'u').position[1]).toBe(0);
  });

  it('cut takes only what is picked', () => {
    expect(copyRefs(room(), [{ type: 'furniture', id: 'table' }], { riders: false })!.fixtures).toEqual([]);
  });
});

describe('many at once', () => {
  const both = [{ type: 'fixture', id: 't' }, { type: 'furniture', id: 'table' }] as const;

  it('a lamp picked with its table is not moved twice', () => {
    const l = translateMany(room(), [...both], 1, 0.5);
    expect(lamp(l)).toMatchObject({ standsOn: 'table', position: [3.3, 0.38, 2.5] });
  });

  it('a lamp moved along with another table lands on it once the table is there', () => {
    let l = addFurniture(room(), 'desk', [4, 3], { id: 'desk' });
    l = moveFixture(l, 't', [1, 3]);
    l = translateMany(l, [{ type: 'fixture', id: 't' }, { type: 'furniture', id: 'desk' }], 1, 0);
    expect(lamp(l)).toMatchObject({ position: [2, 0, 3] });
    l = moveFixture(l, 't', [5, 3]);
    l = translateMany(l, [{ type: 'fixture', id: 't' }, { type: 'furniture', id: 'desk' }], 1, 0);
    expect(lamp(l)).toMatchObject({ standsOn: 'desk', position: [6, 0.75, 3] });
  });

  it('lining up and spacing move the table, and the lamp with it', () => {
    let l = addFurniture(room(), 'sofa', [5, 1], { id: 'sofa' });
    l = alignMany(l, [...both, { type: 'furniture', id: 'sofa' }], 'left');
    const by = piece(l, 'table').position[0] - 2;
    expect(lamp(l).position[0]).toBeCloseTo(2.3 + by, 6);
    let d = addFurniture(addFurniture(room(), 'desk', [3.2, 2], { id: 'a' }), 'desk', [8, 2], { id: 'b' });
    d = distributeMany(d, [...both, { type: 'furniture', id: 'a' }, { type: 'furniture', id: 'b' }], 'x');
    expect(lamp(d).position[0] - piece(d, 'table').position[0]).toBeCloseTo(0.3, 6);
  });

  it('a lamp picked before the table it lands on is lined up or spaced after it', () => {
    let l = addFurniture(addFurniture(room(), 'desk', [4, 3], { id: 'desk' }), 'sofa', [5, 1], { id: 'sofa' });
    l = moveFixture(l, 't', [1, 2.6]);
    const lampFirst = [{ type: 'fixture', id: 't' }, { type: 'furniture', id: 'desk' }, { type: 'furniture', id: 'sofa' }] as const;
    const tablesFirst = [...lampFirst.slice(1), lampFirst[0]];
    for (const mode of ['left', 'centre', 'right', 'top', 'middle', 'bottom'] as const) {
      expect(alignMany(l, [...lampFirst], mode).fixtures, mode).toEqual(alignMany(l, tablesFirst, mode).fixtures);
    }
    for (const axis of ['x', 'y'] as const) {
      expect(distributeMany(l, [...lampFirst], axis).fixtures, axis).toEqual(distributeMany(l, tablesFirst, axis).fixtures);
    }
    // Both to the middle: the desk gets there first, and the lamp stands on it.
    const d = moveFixture(addFurniture(room(), 'desk', [4, 3], { id: 'desk' }), 't', [1, 3]);
    const met = alignMany(d, [{ type: 'fixture', id: 't' }, { type: 'furniture', id: 'desk' }], 'centre');
    expect(lamp(met)).toMatchObject({ standsOn: 'desk', position: [met.furniture.find((f) => f.id === 'desk')!.position[0], 0.75, 3] });
  });

  it('a table and its own lamp alone are not lined up against each other', () => {
    const l = moveFixture(room(), 't', [2.5, 2]);
    expect(alignMany(l, [...both], 'left')).toBe(l);
  });

  it('a dragged table does not snap to its own lamps', () => {
    const has = (skip: { furniture?: string }) => layoutSnapTargets(room(), 'faces', skip).points.some((q) => q.p[0] === 2.3 && q.p[1] === 2);
    expect(has({ furniture: 'other' })).toBe(true);
    expect(has({ furniture: 'table' })).toBe(false);
  });
});

describe('links that cannot be', () => {
  it('are dropped, a table lamp going to the floor', () => {
    const l = room();
    expect(settleLamps(l)).toBe(l);
    const gone = { ...l, furniture: [] };
    expect(lamp(settleLamps(gone))).toEqual({ id: 't', kind: 'table_lamp', roomId: 'r1', position: [2.3, 0, 2] });
    const odd = { ...l, fixtures: [{ ...lamp(l), kind: 'bulb' as const }] };
    expect(lamp(settleLamps(odd))).toEqual({ id: 't', kind: 'bulb', roomId: 'r1', position: [2.3, 0.38, 2] });
  });
});

describe('lamps that arrive by themselves', () => {
  it('a read photo’s table lamp stands on its table, or keeps the height read where there is none', () => {
    const items = [
      { key: 'l:1', type: 'lamp', accepted: true, item: { id: 'a', kind: 'table_lamp', position: [200, 60, 200] }, flags: [] },
      { key: 'l:2', type: 'lamp', accepted: true, item: { id: 'b', kind: 'table_lamp', position: [500, 90, 300] }, flags: [] },
      { key: 'f:1', type: 'furniture', accepted: true, item: { id: 'c', kind: 'desk', position: [200, 0, 200], sizeCm: [150, 75, 70] }, flags: [] },
    ] as unknown as ReviewItem[];
    const l = addRoomRect(emptyLayout(), [0, 0], [6, 4], { id: 'r1' });
    let n = 0;
    const out = applyRoomFill(l, 'r1', items, { fixture: () => `x${n++}`, furniture: () => 'desk' });
    expect(out).toMatchObject({ added: 3, skipped: 0 });
    expect(lamp(out.layout, 'x0')).toMatchObject({ standsOn: 'desk', position: [2, 0.75, 2] });
    expect(lamp(out.layout, 'x1')).toEqual({ id: 'x1', kind: 'table_lamp', roomId: 'r1', position: [5, 0.9, 3] });
  });

  it('a Hue table lamp placed by itself is on a table or on the floor, never in the air', () => {
    const bare = addRoomRect(emptyLayout(), [0, 0], [4, 4], { id: 'r1', name: 'Living', archetype: 'living_room' });
    const home = {
      rooms: [{ id: 'h1', name: 'Living', archetype: 'living_room' }], lights: [{ id: 'hue-1', roomId: 'h1', archetype: 'table_shade' }],
    } as unknown as Parameters<typeof placeLights>[1];
    expect(placeLights(bare, home).layout.fixtures[0]).toMatchObject({ kind: 'table_lamp', position: [2, 0, 2] });
    const table = addFurniture(bare, 'coffee_table', [2, 2], { id: 'table' });
    expect(placeLights(table, home).layout.fixtures[0]).toMatchObject({ standsOn: 'table', position: [2, 0.38, 2] });
  });
});

describe('what the Plan says', () => {
  it('uses the piece’s own name, and says when a lamp comes down', () => {
    const l = room(), floor = moveFixture(l, 't', [4, 3]);
    expect(standWords(floor, l)).toBe('On the coffee table. Move the coffee table and the lamp comes too.');
    expect(standWords(l, floor)).toBe('Now on the floor.');
    expect(standWords(l, deleteFurniture(l, 'table'))).toBe('The coffee table is gone. The lamp is on the floor now.');
    const two = addFixture(l, 'table_lamp', [1.7, 2], { id: 'u' });
    expect(standWords(two, deleteFurniture(two, 'table'))).toBe('The coffee table is gone. The lamps are on the floor now.');
  });

  it('says so when a lamp put down by itself found no table', () => {
    const l = addFurniture(addRoomRect(emptyLayout(), [0, 0], [6, 4], { id: 'r1' }), 'coffee_table', [2, 2], { id: 'table' });
    expect(standWords(l, addFixture(l, 'table_lamp', [3, 2], { id: 't' }))).toBe('On the floor.');
    expect(standWords(l, addFixture(l, 'floor_lamp', [3, 2], { id: 'f' }))).toBeNull();
  });

  it('says nothing when nobody was put anywhere or taken off', () => {
    const l = room();
    expect(standWords(l, moveFurniture(l, 'table', [4, 2]))).toBeNull();
    expect(standWords(l, duplicateFurniture(l, 'table'))).toBeNull();
    expect(standWords(l, setFixtureHeight(l, 't', 0.9))).toBeNull();
    expect(standWords(l, changeFixtureKind(l, 't', 'ceiling'))).toBeNull();
    expect(standWords(deleteFurniture(l, 'table'), l)).toBeNull(); // undone: the table came back with its lamp
  });
});

describe('a table that comes to a lamp on the floor', () => {
  const floor = () => moveFixture(room(), 't', [4, 3]);

  it('takes it up when it is drawn or moved over it, and only then', () => {
    const l = floor(), drawn = addFurniture(l, 'desk', [4, 3], { id: 'desk' });
    expect(lamp(gatherLamps(l, drawn))).toMatchObject({ standsOn: 'desk', position: [4, 0.75, 3] });
    const moved = moveFurniture(l, 'table', [4, 3]);
    expect(lamp(gatherLamps(l, moved))).toMatchObject({ standsOn: 'table', position: [4, 0.38, 3] });
    const sofa = addFurniture(l, 'sofa', [4, 3], { id: 'sofa' });
    expect(gatherLamps(l, sofa)).toBe(sofa);
    // Put under a table by a typed height, it stays there while that table is turned.
    const under = setFixtureHeight(room(), 't', 0), turned = rotateFurniture(under, 'table', 5);
    expect(gatherLamps(under, turned)).toBe(turned);
    expect(gatherLamps(l, l)).toBe(l);
  });

  it('a lamp pulled in by a smaller top goes back when the same drag grows it again', () => {
    const l = room(), riders = l.fixtures.filter((f) => f.standsOn === 'table');
    const small = resizeFurnitureAt(l, 'table', [0.4, 0.38, 0.6], [2, 2], riders);
    expect(lamp(small).position[0]).toBe(2.2);
    expect(lamp(resizeFurnitureAt(small, 'table', [1.1, 0.38, 0.6], [2, 2], riders)).position).toEqual([2.3, 0.38, 2]);
    expect(resizeFurnitureAt(small, 'table', [0.4, 0.38, 0.6], [2, 2], riders)).toBe(small);
  });
});

describe('plans from before, or from elsewhere', () => {
  it('a table lamp saved with no link at a top’s height stands on that piece, where it is', () => {
    const l = room(), bare = (y: number) => ({ ...l, fixtures: [{ id: 't', kind: 'table_lamp' as const, roomId: 'r1', position: [2.3, y, 2] as [number, number, number] }] });
    expect(lamp(settleLamps(bare(0.4)))).toMatchObject({ standsOn: 'table', position: [2.3, 0.38, 2] });
    for (const y of [0, 0.6]) { const other = bare(y); expect(settleLamps(other)).toBe(other); }
  });

  it('a link the table has moved away from is not kept in the air', () => {
    const l = room(), stale = { ...l, furniture: [{ ...piece(l, 'table'), position: [4, 0, 2] as [number, number, number] }] };
    expect(lamp(settleLamps(stale))).toEqual({ id: 't', kind: 'table_lamp', roomId: 'r1', position: [2.3, 0, 2] });
    const low = { ...l, furniture: [{ ...piece(l, 'table'), position: [2, 0.2, 2] as [number, number, number] }] };
    expect(lamp(settleLamps(low))).toMatchObject({ standsOn: 'table', position: [2.3, 0.58, 2] });
  });

  it('a room read again puts the kept Hue lamp on the new table where the old one stood', () => {
    const l = linkFixture(room(), 't', 'hue-1');
    const items = [{ key: 'f:1', type: 'furniture', accepted: true, item: { id: 'c', kind: 'nightstand', position: [230, 0, 200], sizeCm: [45, 50, 40] }, flags: [] }] as unknown as ReviewItem[];
    const out = replaceRoomFill(l, 'r1', items, { furniture: () => 'new' });
    expect(lamp(out.layout)).toMatchObject({ standsOn: 'new', position: [2.3, 0.5, 2], hueLightId: 'hue-1' });
  });
});

describe('finding the table', () => {
  it('a finger just beside a top means the top; farther off means the floor', () => {
    const l = room();
    expect(nearTop(l, [2.3, 2], 0.2)).toEqual([2.3, 2]);
    const to = nearTop(l, [2.65, 2], 0.2);
    expect(topAt(l, to)?.id).toBe('table');
    expect(to[0]).toBeCloseTo(2.5, 6);
    expect(nearTop(l, [3, 2], 0.2)).toEqual([3, 2]);
  });

  it('a held lamp goes on the top the pointer’s ray meets, not the floor behind it', () => {
    // A ray coming down at 45 degrees towards -z: at height y it is at z = 1.2 + y.
    const ray = (y: number): [number, number] => [2, 1.5 + y];
    expect(spotUnderRay(room(), ray)).toEqual({ p: [2, 1.88], y: 0.38 });
    expect(spotUnderRay(room(), (y) => [5, 1 + y])).toEqual({ p: [5, 1], y: 0 });
    expect(spotUnderRay(room(), () => null)).toBeNull();
  });
});
