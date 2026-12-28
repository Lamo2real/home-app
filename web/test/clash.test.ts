/** Nothing inside a wall or inside another thing (docs/LAYOUT-EDITOR.md "Nothing overlaps"). */
import { describe, expect, it } from 'vitest';
import demoLayout from '../src/engine/demo-layout.json';
import type { FixtureKind, Furniture, HomeLayout } from '../../shared/contract';
import { chairsOff, clashes, clashWords, counterFor, thingKey } from '../src/lib/clash';
import { fit, freeSpot, newClashes, tidy } from '../src/lib/fit';
import { addFixture, addFurniture, addOpening, addRoomRect, addWall, deleteFurniture, emptyLayout, moveFurniture, moveWallCarry, resizeFurniture, validate, type Point } from '../src/lib/layout-edit';

/** A 6 × 4 m room, its walls 0.2 thick: the floor runs from 0.1 to 5.9 and from 0.1 to 3.9. */
function room(): HomeLayout {
  let l = emptyLayout('Box');
  l = addWall(l, [0, 0], [6, 0], { thickness: 0.2 });
  l = addWall(l, [6, 0], [6, 4], { thickness: 0.2 });
  l = addWall(l, [6, 4], [0, 4], { thickness: 0.2 });
  l = addWall(l, [0, 4], [0, 0], { thickness: 0.2 });
  return addRoomRect(l, [0, 0], [6, 4], { id: 'r1' });
}
const put = (l: HomeLayout, kind: Furniture['kind'], p: Point, id: string, o: { rotation?: number; size?: [number, number, number] } = {}) => addFurniture(l, kind, p, { id, ...o });
const lamp = (l: HomeLayout, kind: FixtureKind, p: Point, id: string) => addFixture(l, kind, p, { id });
const found = (l: HomeLayout) => clashes(l).map((c) => `${thingKey(c.a)} ${c.b ? thingKey(c.b) : 'wall'}`);
/** A sofa 2 × 1 × 0.8 m, which keeps the arithmetic easy. */
const sofa = (l: HomeLayout, p: Point, id = 's', rotation = 0) => put(l, 'sofa', p, id, { rotation, size: [2, 0.8, 1] });

describe('walls', () => {
  it('a piece flush against a wall is fine, and one sunk into it is not', () => {
    expect(found(sofa(room(), [3, 0.6]))).toEqual([]);
    expect(found(sofa(room(), [3, 0.55]))).toEqual(['furniture:s wall']);
  });

  it('a turned piece is judged as it stands', () => {
    expect(found(sofa(room(), [0.6, 2], 's', 90))).toEqual([]);
    expect(found(sofa(room(), [0.6, 2]))).toEqual(['furniture:s wall']);
    // Turned a quarter: its corner reaches the wall its sides would clear.
    expect(found(sofa(room(), [3, 0.9], 's', 45))).toEqual(['furniture:s wall']);
  });

  it('nothing stands in a doorway or in a window’s wall', () => {
    let l = addOpening(room(), 0, 'door', 3);
    l = sofa(l, [3, 0.3]);
    const [c] = clashes(l);
    expect(clashWords(l, c!, c!.a)).toBe('It stands in a doorway.');
  });

  it('a lamp in a wall is caught, a wall light on its face and a tape strip along it are not', () => {
    expect(found(lamp(room(), 'floor_lamp', [3, 0.1], 'f'))).toEqual(['fixture:f wall']);
    let l = room();
    l = addFixture(l, 'wall', [3, 0.1], { id: 'w', rotation: 0 });
    l = addFixture(l, 'strip', [1, 0.1], { id: 't', rotation: 0, length: 2 });
    expect(found(l)).toEqual([]);
  });
});

describe('two things', () => {
  it('side by side touching is fine, into each other is not', () => {
    expect(found(sofa(sofa(room(), [1.1, 2], 'a'), [3.1, 2], 'b'))).toEqual([]);
    const l = sofa(sofa(room(), [1.1, 2], 'a'), [2.9, 2], 'b');
    expect(found(l)).toEqual(['furniture:a furniture:b']);
    const [c] = clashes(l);
    expect([clashWords(l, c!, c!.a), clashWords(l, c!, c!.b!)]).toEqual(['It overlaps another sofa.', 'It overlaps another sofa.']);
  });

  it('a lamp on a table, a rug under anything and a chair tucked under a table are fine', () => {
    let l = put(room(), 'rug', [3, 2], 'rug');
    l = put(l, 'coffee_table', [3, 2], 'c');
    l = lamp(l, 'table_lamp', [3, 2], 'f');
    expect(l.fixtures[0]!.standsOn).toBe('c');
    expect(found(l)).toEqual([]);
    let t = put(room(), 'dining_table', [3, 2], 't', { size: [1.6, 0.75, 0.9] });
    t = put(t, 'chair', [3, 1.45], 'ch');
    expect(found(t)).toEqual([]);
  });

  it('a chair through a table’s leg is not', () => {
    let t = put(room(), 'dining_table', [3, 2], 't', { size: [1.6, 0.75, 0.9] });
    t = put(t, 'chair', [2.27, 1.62], 'ch');
    expect(found(t)).toEqual(['furniture:t furniture:ch']);
  });

  it('two rugs don’t lie in each other', () => {
    expect(found(put(put(room(), 'rug', [2, 2], 'a'), 'rug', [2.5, 2], 'b'))).toEqual(['furniture:a furniture:b']);
  });

  it('a lamp inside a sofa is caught', () => {
    expect(found(lamp(sofa(room(), [3, 2]), 'floor_lamp', [3, 2], 'f'))).toEqual(['furniture:s fixture:f']);
  });
});

describe('what a change may do', () => {
  const base = () => sofa(sofa(room(), [1.5, 2], 'a'), [4.5, 2], 'b');

  it('moves what was let go just inside a wall flush against it', () => {
    const l = base();
    const r = fit(l, moveFurniture(l, 'a', [1.5, 0.45]), 0.4);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.layout.furniture[0]!.position[2]).toBeCloseTo(0.6, 2);
    expect(r.words).toBe('Moved the sofa clear of the wall.');
    expect(found(r.layout)).toEqual([]);
  });

  it('refuses what has no clear spot close by, and says what is in the way', () => {
    const l = base();
    const onTop = fit(l, moveFurniture(l, 'a', [4.5, 2]), 0.4);
    expect(onTop).toMatchObject({ ok: false, words: 'The sofa can’t go there: another sofa is in the way.' });
    expect(fit(l, moveFurniture(l, 'a', [1.5, 0]), 0.3)).toMatchObject({ ok: false, words: 'The sofa can’t go inside a wall.' });
    expect(fit(l, moveFurniture(l, 'a', [1.5, 0.5]), 0)).toMatchObject({ ok: false });
  });

  it('never carries a thing through a wall into the next room', () => {
    let l = addWall(room(), [3, 0], [3, 4]);
    l = put(l, 'plant', [2, 2], 'p', { size: [0.4, 1, 0.4] });
    const r = fit(l, moveFurniture(l, 'p', [2.95, 2]), 1);
    expect(r.ok && r.layout.furniture[0]!.position[0]).toBeLessThan(3);
  });

  it('never lets a piece be carried out of the home', () => {
    const l = base();
    expect(fit(l, moveFurniture(l, 'a', [1.5, -2]), 0.4)).toMatchObject({ ok: false, words: 'The sofa can’t go outside your home.' });
    // Something that stood outside all along (a balcony not drawn as a room) can still be moved about.
    const out = sofa(room(), [3, -3], 'a');
    expect(fit(out, moveFurniture(out, 'a', [3, -4]), 0.4).ok).toBe(true);
  });

  it('lets a moved wall push furniture along, and refuses it when there is no room or the piece is locked', () => {
    const l = base(), to = (dz: number, on = l) => moveWallCarry(on, 0, 0, dz);
    const r = fit(l, to(1.7), 0.4);
    expect(r.ok && r.words).toBe('Moved 2 things out of the wall’s way.');
    expect(r.ok && found(r.layout)).toEqual([]);
    expect(fit(l, to(3.2), 0.4)).toMatchObject({ ok: false, words: 'The sofa is in the way. Move it first.' });
    const held = { ...l, furniture: l.furniture.map((f) => ({ ...f, locked: true })) };
    expect(fit(held, to(1.7, held), 0.4)).toMatchObject({ ok: false, words: 'The sofa is in the way. Move it first.' });
    expect(fit(l, to(1.7), 0)).toMatchObject({ ok: false });
    expect(fit(l, to(-0.5), 0.4).ok).toBe(true);
  });

  it('does not let a wall be drawn past a piece into the room next door', () => {
    let l = room();
    l = addWall(l, [3, 0], [3, 4], { thickness: 0.2 });
    l = { ...l, rooms: [] };
    l = addRoomRect(addRoomRect(l, [0, 0], [3, 4], { id: 'a' }), [3, 0], [6, 4], { id: 'b' });
    l = sofa(l, [2, 1.5], 's', 90);
    // Past the sofa with room left on its side: it is pushed there. With none left: refused.
    const past = fit(l, moveWallCarry(l, 4, -1.7, 0), 0.4);
    expect(past.ok && past.layout.furniture[0]!.position[0]).toBeLessThan(0.75);
    expect(fit(l, moveWallCarry(l, 4, -2.2, 0), 0.4)).toMatchObject({ ok: false, words: 'The sofa is in the way. Move it first.' });
    const nudge = fit(l, moveWallCarry(l, 4, -0.6, 0), 0.4);
    expect(nudge.ok && nudge.words).toBe('Moved the sofa out of the wall’s way.');
    expect(nudge.ok && nudge.layout.furniture[0]!.position[0]).toBeLessThan(2.4);
  });

  it('takes a wall light and a TV along with their wall, and leaves a locked lamp’s table where it is', () => {
    let l = lamp(room(), 'wall', [0.1, 1.5], 'w');
    l = { ...l, fixtures: l.fixtures.map((f) => ({ ...f, rotation: 90 })) }; // facing out of the wall it is on
    l = put(l, 'tv', [0.125, 2.8], 'tv', { rotation: 90, size: [1, 0.6, 0.05] });
    for (const dx of [0.5, -0.5]) {
      const r = fit(l, moveWallCarry(l, 3, dx, 0), 0.4);
      expect(r.ok, r.words ?? '').toBe(true);
      expect(r.ok && r.layout.fixtures[0]!.position[0]).toBeCloseTo(l.fixtures[0]!.position[0] + dx, 3);
      expect(r.ok && r.layout.furniture[0]!.position[0]).toBeCloseTo(0.125 + dx, 3);
    }
    let t = put(room(), 'coffee_table', [0.8, 1.5], 'c', { size: [1, 0.4, 0.6] });
    t = lamp(t, 'table_lamp', [0.8, 1.5], 'on');
    t = { ...t, fixtures: t.fixtures.map((f) => ({ ...f, standsOn: 'c', locked: true })) };
    expect(fit(t, moveWallCarry(t, 3, 0.6, 0), 0.4).ok).toBe(false);
  });

  it('slides what a moved wall runs into by just as much, and what that then runs into', () => {
    let l = put(room(), 'cabinet', [3, 0.4], 'a', { size: [0.8, 1, 0.6] });
    l = put(l, 'cabinet', [3, 1.02], 'b', { size: [0.8, 1, 0.6] });
    const r = fit(l, moveWallCarry(l, 0, 0, 0.1), 0.4);
    expect(r.ok && r.words).toBe('Moved 2 things out of the wall’s way.');
    expect(r.ok && r.layout.furniture.map((f) => f.position[2])).toEqual([expect.closeTo(0.5, 2), expect.closeTo(1.12, 2)]);
  });

  it('leaves where it is what only stands near the moved wall, or is mounted on another one', () => {
    let l = lamp(room(), 'wall', [0.5, 0.1], 'corner');
    l = put(l, 'shelf', [0.3, 3.775], 's', { rotation: 180, size: [0.3, 0.04, 0.25] });
    const r = fit(l, moveWallCarry(l, 3, -0.5, 0), 0.4);
    expect(r.ok && r.layout.fixtures[0]!.position).toEqual(l.fixtures[0]!.position);
    expect(r.ok && r.layout.furniture[0]!.position).toEqual(l.furniture[0]!.position);
  });

  it('counts each wall by itself when walls move: already in one does not excuse a second', () => {
    const l = sofa(room(), [1.2, 0.4]);
    const r = fit(l, moveWallCarry(l, 3, 0.55, 0), 0.4);
    expect(r.ok ? found(r.layout).filter((c) => c.endsWith('wall')).length : 1).toBeLessThanOrEqual(1);
    expect(r.ok && r.layout.furniture[0]!.position[0]).not.toBe(1.2);
  });

  it('slides nothing through a wall into the next room', () => {
    let l = room();
    l = addWall(l, [3, 0], [3, 4], { thickness: 0.2 });
    l = addRoomRect(addRoomRect({ ...l, rooms: [] }, [0, 0], [3, 4], { id: 'a' }), [3, 0], [6, 4], { id: 'b' });
    l = put(put(l, 'cabinet', [0.4, 2], 'p', { size: [0.6, 1, 0.6] }), 'cabinet', [2.6, 2], 'q', { size: [0.6, 1, 0.6] });
    const r = fit(l, moveWallCarry(l, 3, 2, 0), 0.4);
    if (r.ok) for (const f of r.layout.furniture) expect(f.position[0]).toBeLessThan(2.9);
    else expect(r.words).toContain('in the way');
  });

  it('hangs a cupboard only where there is room, so nothing is refused for how cupboards are drawn', () => {
    const l = put(room(), 'counter', [2, 0.4], 'k', { size: [2.4, 0.9, 0.6] });
    const lamp = addFixture(l, 'pendant', [2, 0.3], { id: 'p', height: 1.9 });
    const r = fit(l, lamp, 0.4);
    expect(r.ok && r.layout.fixtures[0]!.position).toEqual(lamp.fixtures[0]!.position);
    expect(found(lamp)).toEqual([]);
    for (const [p, q] of counterFor(lamp.furniture[0]!, lamp).cupboards) expect(p >= 0 ? p : -q).toBeGreaterThan(0.03);
  });

  it('always takes a table away, and its lamp finds a clear bit of floor', () => {
    let l = put(room(), 'desk', [3, 0.46], 'd', { size: [1.6, 0.75, 0.7] });
    l = put(l, 'armchair', [3.3, 0.66], 'a', { size: [0.6, 0.45, 0.5] });
    l = addFixture(l, 'table_lamp', [3.55, 0.6], { id: 't' });
    expect(found(l)).toEqual([]);
    const r = fit(l, deleteFurniture(l, 'd'), 0.4);
    expect(r.ok && found(r.layout)).toEqual([]);
    expect(r.ok && r.layout.furniture.map((f) => f.id)).toEqual(['a']);
  });

  it('leaves what Move them out can only make worse', () => {
    let small = emptyLayout();
    for (const [a, b] of [[[0, 0], [2.2, 0]], [[2.2, 0], [2.2, 2]], [[2.2, 2], [0, 2]], [[0, 2], [0, 0]]] as [Point, Point][]) small = addWall(small, a, b, { thickness: 0.2 });
    let l = sofa(addRoomRect(small, [0, 0], [2.2, 2], { id: 'r' }), [1.1, 0.4], 'a');
    l = sofa(l, [1.1, 1.4], 'b');
    l = { ...l, furniture: l.furniture.map((f) => (f.id === 'b' ? { ...f, locked: true } : f)) };
    const done = tidy(l);
    expect(found(done.layout).filter((c) => !c.endsWith('wall'))).toEqual(found(l).filter((c) => !c.endsWith('wall')));
  });

  it('refuses a wall newly drawn through a piece; it moves nothing', () => {
    const l = sofa(room(), [2, 1.5]);
    expect(fit(l, addWall(l, [2.5, 0], [2.5, 3]), 0.4)).toMatchObject({ ok: false, words: 'The sofa is in the way. Move it first.' });
  });

  it('does not let a wall be drawn right past a piece, which would leave it outside', () => {
    const l = sofa(room(), [3, 0.7]);
    const r = fit(l, moveWallCarry(l, 0, 0, 2), 0.4);
    expect(r.ok && r.words).toBe('Moved the sofa out of the wall’s way.');
    expect(r.ok && r.layout.furniture[0]!.position[2]).toBeGreaterThan(2.5);
    expect(fit(l, moveWallCarry(l, 0, 0, 3.5), 0.4)).toMatchObject({ ok: false, words: 'The sofa is in the way. Move it first.' });
  });

  it('refuses a piece made bigger into a wall, and lets one already in a wall be brought out bit by bit', () => {
    const l = sofa(room(), [3, 0.6], 'a');
    expect(fit(l, resizeFurniture(l, 'a', [2, 0.8, 4]), 0.4).ok).toBe(false);
    const sunk = sofa(room(), [3, 0.3], 'a');
    expect(newClashes(sunk, moveFurniture(sunk, 'a', [3, 0.4]))).toEqual([]);
    expect(newClashes(sunk, moveFurniture(sunk, 'a', [3, 0.2]))).toHaveLength(1);
    // Something else edited meanwhile is not held up by it.
    expect(newClashes(sunk, put(sunk, 'plant', [5, 3], 'p'))).toEqual([]);
  });

  it('takes the lamp on a table along with it', () => {
    let l = put(room(), 'coffee_table', [3, 2], 'c', { size: [1, 0.4, 0.6] });
    l = lamp(l, 'table_lamp', [3, 2], 'f');
    const r = fit(l, moveFurniture(l, 'c', [0.55, 2]), 0.4);
    expect(r.ok && r.layout.fixtures[0]!.position[0]).toBeCloseTo(r.ok ? r.layout.furniture[0]!.position[0] : 0, 6);
    expect(r.ok && found(r.layout)).toEqual([]);
  });

  it('slides a wall light along its wall only', () => {
    let l = addFixture(room(), 'wall', [3, 0.1], { id: 'w', rotation: 0 });
    l = put(l, 'wardrobe', [3, 0.4], 'wd', { size: [1, 2.1, 0.6] });
    const off = freeSpot(l, [{ type: 'fixture', id: 'w' }], 1);
    expect(off?.[1]).toBeCloseTo(0, 6);
  });
});

describe('a plan that already overlaps', () => {
  it('marks both things, and “Move them out” leaves nothing overlapping', () => {
    let l = sofa(room(), [3, 0.45], 'a');
    l = put(l, 'plant', [3.4, 0.9], 'p', { size: [0.4, 1, 0.4] });
    expect(validate(l).map((w) => w.message).sort()).toEqual(['It is inside a wall.', 'It overlaps the sofa.']);
    const t = tidy(l);
    expect(t.left).toEqual([]);
    expect(found(t.layout)).toEqual([]);
    expect(t.moved).toBeGreaterThan(0);
  });

  it('says what it could not place', () => {
    const t = tidy(put(room(), 'sofa', [3, 2], 'big', { size: [8, 0.8, 1] }));
    expect(t).toMatchObject({ moved: 0, left: [{ type: 'furniture', id: 'big' }] });
  });

  it('the example home has nothing inside a wall or anything else', () => {
    expect(clashes(demoLayout as unknown as HomeLayout)).toEqual([]);
  });
});

describe('what three reviewers got past the first version', () => {
  const top = (l: HomeLayout, id: string) => l.furniture.find((f) => f.id === id)!;

  it('a rug and a recessed light are a centimetre tall and still count', () => {
    expect(found(put(room(), 'rug', [0.1, 2], 'r'))).toEqual(['furniture:r wall']);
    expect(found(lamp(room(), 'recessed', [0, 2], 'x'))).toEqual(['fixture:x wall']);
    expect(found(lamp(lamp(room(), 'recessed', [3, 2], 'a'), 'recessed', [3, 2], 'b'))).toEqual(['fixture:a fixture:b']);
  });

  it('a shelf or a TV that meets something stays on its wall', () => {
    // A tall bookshelf stands where the shelf is put: the shelf slides along the wall, its back still on it.
    const l = put(room(), 'bookshelf', [2, 0.28], 'b', { size: [0.4, 2, 0.36] });
    const r = fit(l, put(l, 'shelf', [2.55, 0.22], 's', { size: [0.8, 0.04, 0.24] }), 0.4);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(top(r.layout, 's').position[2]).toBeCloseTo(0.222, 2);
    expect(found(r.layout)).toEqual([]);
  });

  it('a TV put over a sideboard goes above it', () => {
    const l = put(room(), 'cabinet', [3, 0.33], 'c', { size: [1.2, 1, 0.46] });
    const r = fit(l, put(l, 'tv', [3, 0.13], 'tv', { size: [1.4, 0.8, 0.06] }), 0.4);
    expect(r.ok && r.words).toBe('Put the TV above the cabinet.');
    expect(r.ok && found(r.layout)).toEqual([]);
  });

  it('a table goes flush to a wall, without the chairs that have no room', () => {
    const l = put(room(), 'dining_table', [3, 0.55], 't', { size: [1.6, 0.75, 0.9] });
    expect(found(l)).toEqual([]);
    expect(chairsOff(l, top(l, 't'))).toEqual([0, 2, 4]);
    // Nothing appears inside anything when the plan's own chair goes.
    const seated = put(l, 'chair', [3, 1.2], 'ch');
    expect(found({ ...seated, furniture: seated.furniture.filter((f) => f.id !== 'ch') })).toEqual([]);
  });

  it('a lamp on a narrow shelf stays on it, or is not put there', () => {
    const l = put(room(), 'shelf', [3, 0.18], 's', { size: [0.8, 0.04, 0.16] });
    const r = fit(l, lamp(l, 'table_lamp', [3, 0.18], 'f'), 0.4);
    if (r.ok) expect(r.layout.fixtures[0]!.standsOn).toBe('s');
    else expect(r.words).toContain('can’t go');
  });

  it('a copy is never put outside the home', () => {
    const l = sofa(room(), [3, 3.3], 'a');
    const r = fit(l, sofa(l, [3, 4.9], 'b'), 0.4, { copy: true });
    expect(r).toMatchObject({ ok: false, words: 'The sofa can’t go outside your home.' });
    expect(fit(l, sofa(l, [3, 4.9], 'b'), 0.4).ok).toBe(true);
  });

  it('an old overlap can be slid along, but not into a second wall', () => {
    const sunk = sofa(room(), [3, 0.55], 'a');
    expect(newClashes(sunk, moveFurniture(sunk, 'a', [2.8, 0.55]))).toEqual([]);
    expect(newClashes(sunk, moveFurniture(sunk, 'a', [1.05, 0.55]))).toHaveLength(1);
  });

  it('a lamp’s colour is not a move', () => {
    const l = lamp(room(), 'floor_lamp', [0.15, 2], 'f');
    const painted = { ...l, fixtures: l.fixtures.map((f) => ({ ...f, shade: { ...f.shade, color: '#ff0000' } })) } as HomeLayout;
    expect(newClashes(l, painted)).toEqual([]);
  });

  it('“Move them out” leaves what is locked where it is, and moves the other', () => {
    let l = sofa(sofa(room(), [3, 2], 'a'), [3, 2.6], 'b');
    l = { ...l, furniture: l.furniture.map((f) => (f.id === 'a' ? { ...f, locked: true } : f)) };
    const t = tidy(l);
    expect(top(t.layout, 'a').position).toEqual([3, 0, 2]);
    expect(found(t.layout)).toEqual([]);
  });

  it('hangs things the right way round on every wall, and on one a degree off', () => {
    for (const [at, turn] of [[[3, 0.11], 0], [[3, 3.89], 180], [[0.11, 2], 90], [[5.89, 2], -90], [[3, 0.11], 1]] as const) {
      const l = room(), r = fit(l, put(l, 'tv', [...at], 'tv', { size: [1.4, 0.8, 0.06], rotation: turn }), 0.4);
      expect(r.ok, `${at} ${turn}`).toBe(true);
      expect(r.ok && found(r.layout)).toEqual([]);
    }
  });

  it('a TV tapped into the wall over a sideboard still goes above it, and a copied shelf stays on the wall', () => {
    const l = put(room(), 'cabinet', [3, 0.33], 'c', { size: [1.2, 1, 0.46] });
    const r = fit(l, put(l, 'tv', [3, 0.1], 'tv', { size: [1.4, 0.8, 0.06] }), 0.4);
    expect(r.ok && r.words).toBe('Put the TV above the cabinet.');
    const shelf = put(room(), 'shelf', [3, 0.22], 's', { size: [0.8, 0.04, 0.24] });
    const copy = fit(shelf, put(shelf, 'shelf', [3.2, 0.42], 's2', { size: [0.8, 0.04, 0.24] }), 3, { copy: true });
    expect(copy.ok && copy.layout.furniture[1]!.position[2]).toBeCloseTo(0.222, 2);
  });

  it('a rug already in a wall is not dragged further through it', () => {
    const l = put(room(), 'rug', [1, 2], 'r', { size: [2, 0.01, 1.4] });
    expect(newClashes(l, moveFurniture(l, 'r', [0.2, 2]))).toHaveLength(1);
  });

  it('“Move them out” brings what stands on a wall’s middle line into the home', () => {
    const t = tidy(put(room(), 'plant', [3, 4], 'p', { size: [0.4, 1, 0.4] }));
    expect(t.layout.furniture[0]!.position[2]).toBeLessThan(3.9);
  });
});

