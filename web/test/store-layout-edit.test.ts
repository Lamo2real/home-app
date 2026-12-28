import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Building, HomeLayout } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import {
  rotateFurniture,
  addFixture, addFurniture, addOpening, addRoomRect, addWall, deleteFixture, deleteFurniture, deleteRoom, deleteWall,
  emptyLayout, linkFixture, moveFixture, moveFurniture, moveWall, moveWallEnd, r6, renameLayout, roomAt, updateRoom, updateWall, validate,
  addShade, changeFixtureKind, fixtureProblems, removeShade, setFixtureArms, setFixtureLength, setFixtureRotation, updateShade,
} from '../src/lib/layout-edit';
import { defaultShade } from '../src/lib/catalog';
import { newClashes } from '../src/lib/fit';
import { NOT_SAVED_TEXT, rebaseLayout } from '../src/state/store';
import { FakeHue, hueHome, light } from './fake-provider';
import { bootStore } from './helpers';

async function booted(p = new FakeHue()) {
  const s = await bootStore(p);
  await vi.advanceTimersByTimeAsync(800); // the starting layout is stored (v1)
  return { s, p };
}

const sofa = (l: HomeLayout) => l.furniture.find((f) => f.id === 'living-sofa')!;

describe('editLayout, undo and redo', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('applies an edit, clears placeholder, records it and saves it debounced', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    expect(s.get().layout.placeholder).toBe(true);
    expect(s.get().layoutHistory).toEqual({ canUndo: false, canRedo: false });
    const saves = p.calls.saveLayout ?? 0;
    expect(s.editLayout((l) => moveFurniture(l, 'living-sofa', [-2, -1]))).toBe(true);
    expect(sofa(s.get().layout).position).toEqual([-2, 0, -1]);
    expect(s.get().layout.placeholder).toBe(false);
    expect(s.get().layoutHistory).toEqual({ canUndo: true, canRedo: false });
    await vi.advanceTimersByTimeAsync(799);
    expect(p.calls.saveLayout ?? 0).toBe(saves);
    await vi.advanceTimersByTimeAsync(1);
    expect(sofa(p.stored!).position).toEqual([-2, 0, -1]);
    expect(p.stored!.placeholder).toBe(false);
  });

  it('a new window gets its id in the same step, so undo takes both away (docs/WINDOW-VIEWS.md)', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const wall = s.get().layout.walls.findIndex((w) => !w.openings?.length);
    expect(s.editLayout((l) => addOpening(l, wall, 'window', 0.8, { width: 0.6 }))).toBe(true);
    const made = s.get().layout.walls[wall]!.openings!.at(-1)!;
    expect(made.id).toMatch(/^win-/);
    s.undoLayout();
    expect(s.get().layout.walls[wall]!.openings ?? []).toHaveLength(0);
  });

  it('a saved layout from before window ids gets them at boot, and they are saved', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const old = structuredClone(demoLayout) as HomeLayout;
    for (const w of old.walls) for (const o of w.openings ?? []) delete o.id;
    p.stored = { ...old, version: 3, placeholder: false };
    const { s } = await booted(p);
    const ids = s.get().layout.walls.flatMap((w) => (w.openings ?? []).filter((o) => o.kind === 'window').map((o) => o.id));
    expect(ids.every((id) => !!id)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(p.stored!.walls.flatMap((w) => (w.openings ?? []).filter((o) => o.kind === 'window').map((o) => o.id))).toEqual(ids);
    expect(s.get().layoutHistory.canUndo).toBe(false);
  });

  it('an edit that changes nothing is not recorded or saved', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const before = s.get().layout;
    const saves = p.calls.saveLayout ?? 0;
    expect(s.editLayout((l) => deleteFurniture(l, 'no-such-thing'))).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.get().layout).toBe(before);
    expect(s.get().layoutHistory.canUndo).toBe(false);
    expect(p.calls.saveLayout ?? 0).toBe(saves);
  });

  it('undo and redo step through edits and save each result', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const start = sofa(s.get().layout).position;
    s.editLayout((l) => moveFurniture(l, 'living-sofa', [-2, -1]));
    s.editLayout((l) => deleteFurniture(l, 'living-rug'));
    expect(s.undoLayout()).toBe(true);
    expect(s.get().layout.furniture.some((f) => f.id === 'living-rug')).toBe(true);
    expect(s.undoLayout()).toBe(true);
    expect(sofa(s.get().layout).position).toEqual(start);
    expect(s.undoLayout()).toBe(false);
    expect(s.get().layoutHistory).toEqual({ canUndo: false, canRedo: true });
    await vi.advanceTimersByTimeAsync(800);
    expect(sofa(p.stored!).position).toEqual(start);
    expect(s.redoLayout()).toBe(true);
    expect(s.redoLayout()).toBe(true);
    expect(s.redoLayout()).toBe(false);
    expect(s.get().layout.furniture.some((f) => f.id === 'living-rug')).toBe(false);
    await vi.advanceTimersByTimeAsync(800);
    expect(p.stored!.furniture.some((f) => f.id === 'living-rug')).toBe(false);
    expect(s.get().layout.version).toBe(p.stored!.version);
  });

  it('a whole drag with one coalesce key is one undo step; the next gesture is another', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const start = sofa(s.get().layout).position;
    for (let i = 1; i <= 10; i++) s.editLayout((l) => moveFurniture(l, 'living-sofa', [-2 + i / 10, -1.6]), { coalesceKey: 'drag-1' });
    s.endLayoutGesture();
    for (let i = 1; i <= 5; i++) s.editLayout((l) => moveFurniture(l, 'living-sofa', [0, -1.6 + i / 10]), { coalesceKey: 'drag-1' });
    expect(sofa(s.get().layout).position).toEqual([0, 0, -1.1]);
    s.undoLayout();
    expect(sofa(s.get().layout).position).toEqual([-1, 0, -1.6]);
    s.undoLayout();
    expect(sofa(s.get().layout).position).toEqual(start);
    expect(s.get().layoutHistory.canUndo).toBe(false);
  });

  it('a table dragged over a lamp on the floor takes it up only where the drag ends, in one undo step', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    s.editLayout((l) => addFixture(addFurniture(l, 'coffee_table', [20, 20], { id: 'c' }), 'table_lamp', [24, 20], { id: 't' }));
    const lamp = () => s.get().layout.fixtures.find((f) => f.id === 't')!;
    const drag = (x: number) => s.editLayout((l) => moveFurniture(l, 'c', [x, 20]), { coalesceKey: 'drag', dragging: true });
    // Passed over on the way: left where it is.
    drag(24);
    drag(28);
    s.endLayoutGesture();
    expect(lamp().position).toEqual([24, 0, 20]);
    drag(24);
    expect(lamp().standsOn).toBeUndefined();
    s.endLayoutGesture();
    expect(lamp()).toMatchObject({ standsOn: 'c', position: [24, 0.38, 20] });
    s.undoLayout();
    expect(lamp().position).toEqual([24, 0, 20]);
    expect(s.get().layout.furniture.find((f) => f.id === 'c')!.position).toEqual([28, 0, 20]);
    // One edit that is no drag (drawn, typed, an arrow key) takes it up at once.
    s.editLayout((l) => addFurniture(l, 'desk', [24, 20], { id: 'd' }));
    expect(lamp()).toMatchObject({ standsOn: 'd', position: [24, 0.75, 20] });
  });

  it('keeps at least 100 undo steps', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    for (let i = 1; i <= 150; i++) s.editLayout((l) => moveFurniture(l, 'living-sofa', [-2, -2 + i / 100]));
    let n = 0;
    while (s.undoLayout()) n++;
    expect(n).toBe(150);
  });

  it('the 3D lamp drag goes through the history and follows the room it lands in', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const f = s.get().layout.fixtures.find((x) => x.id === 'f-living-arc')!;
    const bedroom = s.get().layout.rooms.find((r) => r.id !== f.roomId && r.polygon.length >= 3)!;
    // A clear bit of that room's floor: its middle is under the table, where a floor lamp can't go.
    const [x, z] = [0.6, -1.4] as const;
    s.moveFixture(f.id, [x, f.position[1], z]);
    const moved = s.get().layout.fixtures.find((y) => y.id === f.id)!;
    expect(moved.position).toEqual([r6(x), f.position[1], r6(z)]);
    expect(moved.roomId).toBe(bedroom.id);
    s.undoLayout();
    expect(s.get().layout.fixtures.find((y) => y.id === f.id)).toEqual(f);
  });

  it('a wall light dragged in 3D lands on the nearest wall face, facing into the room', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    s.editLayout((l) => addFixture(l, 'wall', [0, -2], { id: 'sconce' }));
    const height = s.get().layout.fixtures.find((x) => x.id === 'sconce')!.position[1];
    // The demo's top outside wall runs along z = -3.8, 20 cm thick, the house below it. The drop
    // is just outside its centre line, the way a 3D drag across the wall can end.
    s.moveFixture('sconce', [0.4, height, -3.81]);
    const moved = s.get().layout.fixtures.find((x) => x.id === 'sconce')!;
    expect(moved.position).toEqual([0.4, height, -3.7]);
    expect(moved.rotation).toBe(0); // faces +z, into the living room
    expect(moved.roomId).toBe(roomAt(s.get().layout, [0.4, -3.7])!.id);
    expect(validate(s.get().layout).filter((w) => w.ref.type === 'fixture' && w.ref.id === 'sconce')).toEqual([]);
  });

  it('a table lamp dragged in 3D takes the height of what it lands on, not the height it was held at', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const lamp = () => s.get().layout.fixtures.find((x) => x.id === 'f-bedroom-left')!;
    s.moveFixture('f-bedroom-left', [-3.0, 0.5, -1.6]); // onto the coffee table
    expect(lamp()).toMatchObject({ standsOn: 'living-coffee', position: [-3, 0.38, -1.6] });
    s.moveFixture('f-bedroom-left', [-4.0, 0.38, -0.5]); // bare floor
    expect(lamp().standsOn).toBeUndefined();
    expect(lamp().position).toEqual([-4, 0, -0.5]);
    s.undoLayout();
    expect(lamp().standsOn).toBe('living-coffee');
  });

  it('a saved plan with a link to a table that is gone is read without it, the lamp on the floor', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const old = structuredClone(demoLayout) as HomeLayout;
    old.furniture = old.furniture.filter((f) => f.id !== 'office-desk');
    p.stored = { ...old, version: 3, placeholder: false };
    const { s } = await booted(p);
    const lamp = s.get().layout.fixtures.find((x) => x.id === 'f-office-desk')!;
    expect(lamp.standsOn).toBeUndefined();
    expect(lamp.position[1]).toBe(0);
    expect(lamp.hueLightId).toBe('demo-office-desk');
  });

  it('linking a Hue room is undoable and does not mark the plan as the real one', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    s.linkRoom('living', 'hr-1');
    expect(s.get().layout.rooms.find((r) => r.id === 'living')!.hueRoomId).toBe('hr-1');
    expect(s.get().layout.placeholder).toBe(true);
    s.linkRoom('kitchen', 'hr-1');
    expect(s.get().layout.rooms.find((r) => r.id === 'living')!.hueRoomId).toBeUndefined();
    s.undoLayout();
    expect(s.get().layout.rooms.find((r) => r.id === 'living')!.hueRoomId).toBe('hr-1');
  });

  it('start empty and restore the sample are undoable; the sample has no demo links in Hue mode', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const before = s.get().layout;
    s.clearLayout();
    expect(s.get().layout).toMatchObject({ rooms: [], walls: [], fixtures: [], furniture: [], placeholder: false, name: before.name });
    s.restoreSampleLayout();
    const l = s.get().layout;
    expect(l.rooms).toHaveLength(demoLayout.rooms.length);
    expect(l.placeholder).toBe(false);
    expect(l.fixtures.some((f) => f.hueLightId?.startsWith('demo-'))).toBe(false);
    s.undoLayout();
    s.undoLayout();
    expect(s.get().layout.furniture).toEqual(before.furniture);
    await vi.advanceTimersByTimeAsync(800);
    expect(p.stored!.furniture).toEqual(before.furniture);
  });
});

describe('plan selection', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('selects existing elements only and clears when the element goes away', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    s.setPlanSelection({ type: 'furniture', id: 'nope' });
    expect(s.get().planSelection).toBeNull();
    s.setPlanSelection({ type: 'furniture', id: 'living-sofa' });
    expect(s.get().planSelection).toEqual({ type: 'furniture', id: 'living-sofa' });
    s.editLayout((l) => moveFurniture(l, 'living-sofa', [0, 0]));
    expect(s.get().planSelection).toEqual({ type: 'furniture', id: 'living-sofa' });
    s.editLayout((l) => deleteFurniture(l, 'living-sofa'));
    expect(s.get().planSelection).toBeNull();
    s.undoLayout();
    s.setPlanSelection({ type: 'wall', index: s.get().layout.walls.length - 1 });
    s.editLayout((l) => deleteWall(l, l.walls.length - 1));
    expect(s.get().planSelection).toBeNull();
    s.setPlanSelection(null);
    expect(s.get().planSelection).toBeNull();
  });
});

describe('nothing overlaps, mid-drag too', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a turn while a piece is held in a wall judges the drag first, so the piece is never left in the wall', async () => {
    const { s } = await booted();
    const was = sofa(s.get().layout).position;
    s.editLayout((l) => moveFurniture(l, 'living-sofa', [was[0], -5]), { coalesceKey: 'drag-1', dragging: true });
    // Half round, so its outline is the same: only the drag is at stake.
    s.editLayout((l) => rotateFurniture(l, 'living-sofa', (sofa(l).rotation ?? 0) + 180));
    s.endLayoutGesture();
    expect(sofa(s.get().layout).position).toEqual(was);
    expect(newClashes(demoLayout as unknown as HomeLayout, s.get().layout)).toEqual([]);
  });
});

describe('history and changes made outside it', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('undo does not drop a lamp placed for a new Hue light in between', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    s.editLayout((l) => deleteFurniture(l, 'living-rug'));
    s.editLayout((l) => deleteFurniture(l, 'living-sofa'));
    // A new light shows up on the bridge: the store places a lamp for it (not an owner edit).
    p.home = hueHome([light('new-light', { archetype: 'pendant_round' })]);
    await s.refresh();
    const placed = s.get().layout.fixtures.find((f) => f.hueLightId === 'new-light');
    expect(placed).toBeTruthy();
    s.undoLayout();
    s.undoLayout();
    const l = s.get().layout;
    expect(l.furniture.some((f) => f.id === 'living-rug')).toBe(true);
    expect(l.furniture.some((f) => f.id === 'living-sofa')).toBe(true);
    expect(l.fixtures.find((f) => f.hueLightId === 'new-light')).toEqual(placed);
    s.redoLayout();
    s.redoLayout();
    expect(s.get().layout.fixtures.find((f) => f.hueLightId === 'new-light')).toEqual(placed);
    expect(s.get().layout.furniture.some((f) => f.id === 'living-sofa')).toBe(false);
  });

  it('undo after a conflict merge keeps the other device\'s edits', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const other = structuredClone(p.stored!);
    other.furniture = other.furniture.filter((f) => f.id !== 'living-rug');
    p.commitLayout(other);
    s.editLayout((l) => moveFurniture(l, 'living-sofa', [-2, -1]));
    await vi.advanceTimersByTimeAsync(800); // conflict: merged and saved
    expect(s.get().message).toBeNull();
    expect(s.get().layout.furniture.some((f) => f.id === 'living-rug')).toBe(false);
    s.undoLayout();
    expect(sofa(s.get().layout).position).not.toEqual([-2, 0, -1]);
    expect(s.get().layout.furniture.some((f) => f.id === 'living-rug')).toBe(false);
  });

  it('a broken building in the other device\'s copy is dropped, never drawn or saved again', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    p.commitLayout({ ...structuredClone(p.stored!), building: { broken: true } as unknown as Building });
    s.editLayout((l) => moveFurniture(l, 'living-sofa', [-2, -1]));
    await vi.advanceTimersByTimeAsync(800); // conflict: merged and saved
    expect(s.get().message).toBeNull();
    expect(s.get().layout).not.toHaveProperty('building');
    expect(p.stored).not.toHaveProperty('building');
  });

  it('when other devices keep saving first, the edit and its undo stay, and it is saved as soon as they stop', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const commit = p.commitLayout.bind(p);
    p.onSave = async (l) => { commit(structuredClone(p.stored!)); return commit(l); }; // somebody is always a moment earlier
    s.editLayout((l) => moveFurniture(l, 'living-sofa', [-2, -1]));
    await vi.advanceTimersByTimeAsync(800);
    expect(s.get().message).toBe(NOT_SAVED_TEXT);
    expect(sofa(s.get().layout).position).toEqual([-2, 0, -1]);
    expect(s.get().layoutHistory.canUndo).toBe(true);
    p.onSave = null;
    await vi.advanceTimersByTimeAsync(5000);
    expect(sofa(p.stored!).position).toEqual([-2, 0, -1]);
    expect(s.get().message).toBeNull();
  });
});

describe('conflict merge keeps additions and deletions', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('things deleted here stay deleted and things added here are kept, with the other device\'s edits', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    const { s } = await booted(p);
    const wallCount = s.get().layout.walls.length;
    // Another device moves a lamp, adds a plant and renames the kitchen.
    const other = structuredClone(p.stored!);
    other.fixtures.find((f) => f.id === 'f-living-arc')!.position = [-4, 0, -3];
    other.furniture.push({ id: 'their-plant', kind: 'plant', roomId: 'living', position: [-4, 0, 0], size: [0.4, 1, 0.4] });
    other.rooms.find((r) => r.id === 'kitchen')!.name = 'Cook';
    p.commitLayout(other);
    // Here: delete a lamp, a sofa, a room and a wall; add a chair, a lamp, a room and a wall.
    s.editLayout((l) => deleteFixture(l, 'f-living-ceiling'));
    s.editLayout((l) => deleteFurniture(l, 'living-sofa'));
    s.editLayout((l) => deleteRoom(l, 'bath'));
    s.editLayout((l) => deleteWall(l, 0));
    s.editLayout((l) => addFurniture(l, 'chair', [-3, -1], { id: 'my-chair' }));
    s.editLayout((l) => addFixture(l, 'spot', [-3, -1], { id: 'my-spot' }));
    s.editLayout((l) => addRoomRect(l, [20, 20], [22, 22], { id: 'my-room' }));
    s.editLayout((l) => addWall(l, [20, 20], [22, 20]));
    await vi.advanceTimersByTimeAsync(800);
    expect(s.get().message).toBeNull();
    const stored = p.stored!;
    expect(stored.fixtures.some((f) => f.id === 'f-living-ceiling')).toBe(false);
    expect(stored.furniture.some((f) => f.id === 'living-sofa')).toBe(false);
    expect(stored.rooms.some((r) => r.id === 'bath')).toBe(false);
    expect(stored.walls).toHaveLength(wallCount);
    expect(stored.walls.some((w) => w.a[0] === -5.2 && w.a[1] === -3.8 && w.b[0] === 5.2)).toBe(false);
    expect(stored.walls.at(-1)).toMatchObject({ a: [20, 20], b: [22, 20] });
    expect(stored.furniture.some((f) => f.id === 'my-chair')).toBe(true);
    expect(stored.fixtures.some((f) => f.id === 'my-spot')).toBe(true);
    expect(stored.rooms.some((r) => r.id === 'my-room')).toBe(true);
    expect(stored.furniture.some((f) => f.id === 'their-plant')).toBe(true);
    expect(stored.fixtures.find((f) => f.id === 'f-living-arc')!.position).toEqual([-4, 0, -3]);
    expect(stored.rooms.find((r) => r.id === 'kitchen')!.name).toBe('Cook');
    expect(stored.placeholder).toBe(false);
    expect(s.get().layout).toEqual(stored);
  });
});

describe('rebaseLayout', () => {
  const base = () => {
    let l = { ...emptyLayout('Home'), version: 3, placeholder: true };
    l = addWall(l, [0, 0], [4, 0]);
    l = addWall(l, [4, 0], [4, 3]);
    l = addRoomRect(l, [0, 0], [4, 3], { id: 'r1', name: 'Living' });
    l = addRoomRect(l, [4, 0], [8, 3], { id: 'r2', name: 'Bed', hueRoomId: 'hue-bed' });
    l = addFurniture(l, 'sofa', [1, 1], { id: 'sofa' });
    l = addFixture(l, 'ceiling', [2, 1], { id: 'f1', hueLightId: 'L1' });
    l = addFixture(l, 'ceiling', [6, 1], { id: 'f2' });
    return { ...l, placeholder: true, version: 3 };
  };

  it('a lamp put on a table on one side follows the table moved on the other', () => {
    const bare = addFurniture(base(), 'desk', [2, 2], { id: 'desk' });
    const moved = moveFurniture(bare, 'desk', [6, 2]);
    const added = addFixture(bare, 'table_lamp', [2.2, 2], { id: 'lamp' });
    const onIt = { standsOn: 'desk', position: [6.2, 0.75, 2] };
    const lamp = (l: ReturnType<typeof base>) => l.fixtures.find((f) => f.id === 'lamp')!;
    // Put there on the other device, the table moved here; and the reverse.
    expect(lamp(rebaseLayout(bare, moved, added))).toMatchObject(onIt);
    expect(lamp(rebaseLayout(bare, added, moved))).toMatchObject(onIt);
    // A lamp there already, moved onto the table on one side.
    const floor = addFixture(bare, 'table_lamp', [1, 1], { id: 'lamp' });
    const put = moveFixture(floor, 'lamp', [2.2, 2]);
    const gone = moveFurniture(floor, 'desk', [6, 2]);
    expect(lamp(rebaseLayout(floor, gone, put))).toMatchObject(onIt);
    expect(lamp(rebaseLayout(floor, put, gone))).toMatchObject(onIt);
  });

  it('a table deleted there while its lamp was moved on it here leaves no link to nothing', () => {
    let b = addFurniture(base(), 'desk', [2, 2], { id: 'desk' });
    b = addFixture(b, 'table_lamp', [2, 2], { id: 'lamp' });
    const local = moveFixture(b, 'lamp', [2.2, 2]);
    const out = rebaseLayout(b, local, deleteFurniture(b, 'desk'));
    const lamp = out.fixtures.find((f) => f.id === 'lamp')!;
    expect(lamp.standsOn).toBeUndefined();
    expect(lamp.position).toEqual([2.2, 0, 2]);
  });

  it('merges field by field: a move here and a rename there both survive', () => {
    const b = base();
    const local = moveFurniture(b, 'sofa', [2, 2]);
    const fresh = { ...updateRoom(b, 'r1', { name: 'Lounge' }), version: 4 };
    const fresher = { ...fresh, furniture: fresh.furniture.map((f) => ({ ...f, rotation: 90 })) };
    const out = rebaseLayout(b, local, fresher);
    expect(out.version).toBe(4);
    expect(out.furniture[0]).toMatchObject({ position: [2, 0, 2], rotation: 90 });
    expect(out.rooms[0]!.name).toBe('Lounge');
    expect(out.placeholder).toBe(false);
  });

  it('applies wall deletions and additions; a wall moved here replaces the old one in its place', () => {
    const b = base();
    const local = moveWall(addWall(deleteWall(b, 1), [9, 9], [10, 9]), 0, 0, -1, false);
    const fresh = addWall(b, [5, 5], [6, 5]);
    const out = rebaseLayout(b, local, fresh);
    expect(out.walls.map((w) => [w.a, w.b])).toEqual([[[0, -1], [4, -1]], [[5, 5], [6, 5]], [[9, 9], [10, 9]]]);
  });

  it('an item deleted on the other device stays deleted even if it was changed here', () => {
    const b = base();
    const local = moveFurniture(b, 'sofa', [3, 2]);
    const fresh = deleteFurniture(b, 'sofa');
    expect(rebaseLayout(b, local, fresh).furniture).toEqual([]);
  });

  it('a Hue light the other device gave to another lamp is not taken over; unlinks here apply', () => {
    const b = base();
    const local = linkFixture(linkFixture(b, 'f2', 'L2'), 'f1', null);
    const fresh = linkFixture(b, 'f1', 'L2'); // there: f1 shows L2
    const out = rebaseLayout(b, local, fresh);
    // f1 was unlinked here, which frees L2 for f2.
    expect(out.fixtures.find((f) => f.id === 'f1')!.hueLightId).toBeUndefined();
    expect(out.fixtures.find((f) => f.id === 'f2')!.hueLightId).toBe('L2');
    const local2 = linkFixture(b, 'f2', 'L3');
    const fresh2 = { ...b, fixtures: b.fixtures.map((f) => (f.id === 'f1' ? { ...f, hueLightId: 'L3' } : f)) };
    const out2 = rebaseLayout(b, local2, fresh2);
    expect(out2.fixtures.find((f) => f.id === 'f1')!.hueLightId).toBe('L3');
    expect(out2.fixtures.find((f) => f.id === 'f2')!.hueLightId).toBeUndefined();
  });

  it('a lamp added here for a light the other device already placed is kept, without the link', () => {
    const b = base();
    const local = addFixture(b, 'bulb', [1.37, 2.04], { id: 'mine', hueLightId: 'L9', height: 1.2 });
    const fresh = addFixture(b, 'bulb', [1, 2], { id: 'theirs', hueLightId: 'L9' });
    const out = rebaseLayout(b, local, fresh);
    expect(out.fixtures.filter((f) => f.hueLightId === 'L9').map((f) => f.id)).toEqual(['theirs']);
    const mine = out.fixtures.find((f) => f.id === 'mine')!;
    expect(mine.position).toEqual([1.37, 1.2, 2.04]);
    expect(mine.hueLightId).toBeUndefined();
    // A free light keeps its link.
    const out2 = rebaseLayout(b, local, renameLayout(b, 'Flat'));
    expect(out2.fixtures.find((f) => f.id === 'mine')!.hueLightId).toBe('L9');
  });

  it('a wall moved here and given a door there is one wall: moved, with the door, in its place', () => {
    const b = base();
    const local = moveWall(b, 0, 0, -0.5, false);
    const fresh = addOpening(b, 0, 'door', 2);
    const out = rebaseLayout(b, local, fresh);
    expect(out.walls).toHaveLength(2);
    expect(out.walls[0]).toMatchObject({ a: [0, -0.5], b: [4, -0.5] });
    expect(out.walls[0]!.openings).toHaveLength(1);
    expect(out.walls[1]).toEqual(b.walls[1]);
    // Changed fields on both sides: each side's change to its own field survives.
    const local2 = updateWall(b, 1, { thickness: 0.2 });
    const fresh2 = updateWall(b, 1, { height: 2.8 });
    expect(rebaseLayout(b, local2, fresh2).walls[1]).toMatchObject({ thickness: 0.2, height: 2.8 });
  });

  it('a wall end dragged here keeps its index, and a wall the other device moved stays theirs', () => {
    const b = base();
    const local = moveWallEnd(b, 1, 'b', [4, 3.5], false);
    const fresh = moveWall(b, 0, 0, 1, false); // there: wall 0 moved
    const out = rebaseLayout(b, local, fresh);
    expect(out.walls.map((w) => [w.a, w.b])).toEqual([[[0, 1], [4, 1]], [[4, 0], [4, 3.5]]]);
  });

  it('a Hue room linked here is taken from the room that had it there', () => {
    const b = base();
    const local = updateRoom(b, 'r1', { hueRoomId: 'hue-x' });
    const fresh = updateRoom(b, 'r2', { hueRoomId: 'hue-x' });
    const out = rebaseLayout(b, local, fresh);
    expect(out.rooms.find((r) => r.id === 'r1')!.hueRoomId).toBe('hue-x');
    expect(out.rooms.find((r) => r.id === 'r2')!.hueRoomId).toBeUndefined();
  });

  it('a room deleted here takes its reassigned furniture with the merge', () => {
    const b = base();
    const local = deleteRoom(b, 'r2');
    const fresh = renameLayout(b, 'Flat');
    const out = rebaseLayout(b, local, fresh);
    expect(out.rooms.map((r) => r.id)).toEqual(['r1']);
    expect(out.fixtures.find((f) => f.id === 'f2')!.roomId).toBe('r1');
    expect(out.name).toBe('Flat');
  });

  it('a wall added here that the server already has (its answer was lost) is there once', () => {
    const b = base();
    const mine = addWall(b, [20, 20], [22, 20]);
    const merged = rebaseLayout(b, mine, renameLayout(mine, 'Theirs'));
    expect(merged.walls).toEqual(mine.walls);
    expect(merged.name).toBe('Theirs');
  });

  it('with no base, nothing is deleted: everything here counts as added or changed', () => {
    const b = base();
    const local = addFurniture(moveFurniture(b, 'sofa', [3, 2]), 'plant', [1, 1], { id: 'p' });
    const fresh = deleteFixture(b, 'f2');
    const out = rebaseLayout(null, local, fresh);
    expect(out.fixtures.map((f) => f.id)).toEqual(['f1', 'f2']);
    expect(out.furniture.map((f) => [f.id, f.position])).toEqual([['sofa', [3, 0, 2]], ['p', [1, 0, 1]]]);
    expect(out.walls).toHaveLength(2);
  });

  it('merges the light-type fields field by field, shades whole, and keeps every lamp savable', () => {
    let b = base();
    b = addFixture(b, 'strip', [1, 2], { id: 'st', length: 2 });
    b = addFixture(b, 'floor_lamp', [3, 2], { id: 'fl' });
    b = addFixture(b, 'chandelier', [2, 2], { id: 'ch' });
    // Here: the strip turns, the floor lamp gets a red cone shade, the chandelier loses its shade.
    let local = setFixtureRotation(b, 'st', 90);
    local = addShade(local, 'fl', { style: 'cone', color: '#aa0000' });
    local = removeShade(local, 'ch');
    // There: the strip gets longer, the chandelier more arms.
    let fresh = setFixtureLength(b, 'st', 3.47);
    fresh = setFixtureArms(fresh, 'ch', 12);
    const out = rebaseLayout(b, local, fresh);
    const get = (id: string) => out.fixtures.find((f) => f.id === id)!;
    expect(get('st')).toMatchObject({ rotation: 90, length: 3.47 });
    expect(get('fl').shade).toEqual({ ...defaultShade('floor_lamp'), style: 'cone', color: '#aa0000' });
    expect(get('ch')).toMatchObject({ arms: 12, shade: null });

    // A shade changed on both devices: this device's shade wins as a whole.
    const both = rebaseLayout(b, updateShade(b, 'fl', { diameter: 0.6 }), updateShade(b, 'fl', { color: '#00ff00' }));
    expect(both.fixtures.find((f) => f.id === 'fl')!.shade).toEqual({ ...defaultShade('floor_lamp'), diameter: 0.6 });
  });

  it('a kind changed here and a field set there never leaves a field the kind does not use', () => {
    let b = base();
    b = addFixture(b, 'strip', [1, 2], { id: 'st' });
    b = addFixture(b, 'pendant', [3, 2], { id: 'pe' });
    const local = changeFixtureKind(changeFixtureKind(b, 'st', 'ceiling'), 'pe', 'recessed');
    const fresh = updateShade(setFixtureLength(b, 'st', 5), 'pe', { style: 'globe' });
    const out = rebaseLayout(b, local, fresh);
    expect(out.fixtures.find((f) => f.id === 'st')).toEqual({ id: 'st', kind: 'ceiling', roomId: 'r1', position: [1.5, 2.45, 2] });
    expect(out.fixtures.find((f) => f.id === 'pe')).toEqual({ id: 'pe', kind: 'recessed', roomId: 'r1', position: [3, 2.5, 2] });
    for (const f of out.fixtures) expect(fixtureProblems(f)).toEqual([]);
    // The other way round: a kind changed there, a field set here.
    const out2 = rebaseLayout(b, fresh, local);
    for (const f of out2.fixtures) expect(fixtureProblems(f)).toEqual([]);
  });
});

describe('light types and Hue', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('a Hue light gets its starting kind from its archetype', async () => {
    const p = new FakeHue();
    p.home = hueHome([
      light('pe', { archetype: 'pendant_round' }), light('wa', { archetype: 'wall_lantern' }),
      light('re', { archetype: 'recessed_ceiling' }), light('ls', { archetype: 'hue_lightstrip' }),
      light('bu', { archetype: 'classic_bulb' }),
    ]);
    const { s } = await booted(p);
    expect(s.lampKindForLight('wa')).toBe('wall');
    expect(s.lampKindForLight('re')).toBe('recessed');
    expect(s.lampKindForLight('nope')).toBeNull();
    // The starting layout's auto-placement uses the same mapping for lights it adds new lamps for.
    const kinds = new Map(s.get().layout.fixtures.filter((f) => f.hueLightId).map((f) => [f.hueLightId!, f.kind]));
    expect(kinds.size).toBe(5);
    for (const [id, kind] of kinds) expect(fixtureProblems({ id, kind, roomId: 'r', position: [0, 0, 0] })).toEqual([]);
  });
});
