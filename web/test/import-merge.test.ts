import { describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import { emptyLayout } from '../src/lib/layout-edit';
import { applyRoomFill, flagsFor, itemSummary, patchItem, planToLayout, replaceRoomFill, reviewItems, roomCeilingCm, roomFlags } from '../src/lib/import-merge';
import { doneText, retakeDoneText, retakeRoomId } from '../src/ui/import/ImportPage';
import type { PlanResult, RoomResult } from '../src/lib/layoutImport';

const PLAN: PlanResult = {
  kind: 'plan', units: 'cm', image: { widthPx: 2048, heightPx: 1448 }, cmPerPx: 0.6646,
  walls: [
    { id: 'w1', a: [0, 0], b: [1200, 0], outer: true, thicknessCm: 25, openings: [
      { kind: 'door', atCm: 310, widthCm: 90 },
      { kind: 'window', atCm: 700, widthCm: 140, sillCm: 90, headCm: 210 },
    ] },
    { id: 'w2', a: [1200, 0], b: [1200, 800], outer: true },
    { id: 'w3', a: [0, 0], b: [0, 0.4] }, // too short to draw
  ],
  rooms: [
    { id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[0, 0], [600, 0], [600, 450], [0, 450]] },
    { id: 'r2', name: 'Bedroom', archetype: 'bedroom', polygon: [[600, 0], [1200, 0], [1200, 450], [600, 450]] },
  ],
  flags: [], notes: '',
};

const base = (): HomeLayout => ({
  ...emptyLayout('Our flat'), version: 7, placeholder: true, site: { lat: 59.33, lon: 18.07, northDeg: 180 },
  walls: [{ a: [0, 0], b: [1, 0] }],
  fixtures: [{ id: 'old', kind: 'ceiling', roomId: 'x', position: [0, 2.5, 0], hueLightId: 'h1' }],
});

let n = 0;
const seq = () => `room-${++n}`;

describe('plan proposal into the layout', () => {
  it('converts cm to metres, keeps name, version and place, and adds nothing it was not given', () => {
    n = 0;
    const { layout, roomIds, skipped } = planToLayout(base(), PLAN, {}, seq);
    expect(layout.name).toBe('Our flat');
    expect(layout.version).toBe(7);
    expect(layout.placeholder).toBe(false);
    expect(layout.site).toEqual({ lat: 59.33, lon: 18.07, northDeg: 180 });
    expect(layout.walls).toHaveLength(2);
    expect(layout.walls[0]!.a).toEqual([0, 0]);
    expect(layout.walls[0]!.b).toEqual([12, 0]);
    expect(layout.walls[0]!.thickness).toBe(0.25);
    expect(layout.walls[0]!.openings).toEqual([
      // atCm is the opening's start; the layout's `at` is its centre.
      { kind: 'door', at: 3.55, width: 0.9, head: 2.1 },
      { kind: 'window', at: 7.7, width: 1.4, sill: 0.9, head: 2.1 },
    ]);
    expect(skipped).toBe(1);
    expect(layout.rooms.map((r) => [r.id, r.name, r.archetype])).toEqual([['room-1', 'Living room', 'living_room'], ['room-2', 'Bedroom', 'bedroom']]);
    expect(layout.rooms[0]!.polygon).toContainEqual([6, 4.5]);
    expect(roomIds).toEqual({ r1: 'room-1', r2: 'room-2' });
    // Lumen never guesses furniture or lamps: those come from the photo tour.
    expect(layout.furniture).toEqual([]);
    expect(layout.fixtures).toEqual([]);
  });

  it('puts an opening the API pushed to the far end of its wall right at that end, not half a width short', () => {
    const plan: PlanResult = { ...PLAN, rooms: [], walls: [
      { id: 'w1', a: [0, 0], b: [500, 0], openings: [{ kind: 'door', atCm: 410, widthCm: 90 }, { kind: 'window', atCm: 0, widthCm: 100 }] },
    ] };
    const o = planToLayout(base(), plan, {}, seq).layout.walls[0]!.openings!;
    expect(o.map((x) => [x.kind, x.at, x.width])).toEqual([['door', 4.55, 0.9], ['window', 0.5, 1]]);
  });

  it('leaves out what the owner removed and uses the names they typed', () => {
    n = 0;
    const { layout } = planToLayout(base(), PLAN, {
      removedWalls: new Set(['w2']), removedRooms: new Set(['r1']), rooms: { r2: { name: "Emma's room", archetype: 'kids_bedroom' } },
    }, seq);
    expect(layout.walls).toHaveLength(1);
    expect(layout.rooms.map((r) => [r.name, r.archetype])).toEqual([["Emma's room", 'kids_bedroom']]);
  });
});

const ROOM: RoomResult = {
  kind: 'room', units: 'cm', roomId: 'r2',
  furniture: [
    { id: 'f1', kind: 'bed', sizeCm: [180, 55, 210], position: [900, 0, 200], rotation: 90, color: '#d9d4cc', material: 'fabric', confidence: 0.8 },
    { id: 'f2', kind: 'nightstand', sizeCm: [45, 50, 40], position: [780, 0, 60], rotation: 0 },
    { id: 'f3', kind: 'piano', sizeCm: [150, 120, 60], position: [700, 0, 300] },
  ],
  lamps: [
    { id: 'l1', kind: 'pendant', position: [900, 170, 200], confidence: 0.7 },
    { id: 'l2', kind: 'track', position: [700, 245, 50], rotation: 0, tilt: 30, lengthCm: 150, heads: 3 },
  ],
  flags: [
    { path: 'furniture[0].sizeCm', code: 'clamped', message: 'The bed was made to fit the room.' },
    { path: 'lamps[1]', code: 'outside', message: 'Moved inside the room.' },
    { path: 'furniture', code: 'dropped', message: '"harp" is not in Lumen\'s furniture list.' },
    { path: 'room', code: 'dropped', message: 'One photo was too dark.' },
  ],
};

describe('room proposal into the layout', () => {
  it('turns a room result into review items, all accepted, with their own flags', () => {
    const items = reviewItems(ROOM);
    expect(items.map((i) => [i.type, i.accepted])).toEqual([
      ['furniture', true], ['furniture', true], ['furniture', true], ['lamp', true], ['lamp', true],
    ]);
    expect(items[0]!.flags.map((f) => f.code)).toEqual(['clamped']);
    expect(items[4]!.flags.map((f) => f.code)).toEqual(['outside']);
    expect(flagsFor(ROOM.flags, 'furniture', 1)).toEqual([]);
    // A left-out item has no row of its own: its flag is for the whole room.
    expect(roomFlags(ROOM).map((f) => f.message)).toEqual(['"harp" is not in Lumen\'s furniture list.', 'One photo was too dark.']);
    expect(items.flatMap((i) => i.flags).some((f) => f.message.includes('harp'))).toBe(false);
    // A wall or corner of the check has its own card that names it, so its flag is not shown again here.
    const checked = { ...ROOM, flags: [...ROOM.flags,
      { path: 'walls[1]', code: 'dropped', message: 'Lumen sees this wall differently but is not sure enough. Measure it.' },
      { path: 'corners[2]', code: 'dropped', message: 'Lumen sees this corner differently but is not sure enough. Measure it.' },
      { path: 'features[0]', code: 'clamped', message: 'A width was out of range and was changed.' },
    ] };
    expect(roomFlags(checked)).toEqual(roomFlags(ROOM));
    expect(itemSummary(items[0]!)).toBe('180 × 210 cm · fabric');
  });

  it('adds what was accepted in metres, sizes as [w, h, d], skips what it cannot draw', () => {
    const items = reviewItems(ROOM);
    items[1] = { ...items[1]!, accepted: false }; // the owner removed the nightstand
    items[0] = patchItem(items[0]!, { sizeCm: [160, 55, 200] }); // and fixed the bed's size
    let i = 0;
    const { layout, added, skipped } = applyRoomFill({ ...emptyLayout(), rooms: [{ id: 'room-2', name: 'Bedroom', archetype: 'bedroom', polygon: [[6, 0], [12, 0], [12, 4.5], [6, 4.5]] }] }, 'room-2', items, { furniture: () => `fu-${++i}`, fixture: () => `fx-${++i}` });
    expect(added).toBe(3);
    expect(skipped).toBe(1); // the piano is not in the catalogue
    expect(layout.furniture).toEqual([
      { id: 'fu-1', kind: 'bed', roomId: 'room-2', position: [9, 0, 2], rotation: 90, size: [1.6, 0.55, 2] },
    ]);
    expect(layout.fixtures).toEqual([
      { id: 'fx-2', kind: 'pendant', roomId: 'room-2', position: [9, 1.7, 2] },
      { id: 'fx-3', kind: 'track', roomId: 'room-2', position: [7, 2.45, 0.5], rotation: 0, tilt: 30, length: 1.5, heads: 3 },
    ]);
  });

  it('drops lamp fields that do not belong to the kind instead of refusing the lamp', () => {
    const r: RoomResult = { ...ROOM, furniture: [], flags: [], lamps: [{ id: 'l', kind: 'ceiling', position: [100, 250, 100], tilt: 30, lengthCm: 99 }] };
    const { layout, added } = applyRoomFill(emptyLayout(), 'x', reviewItems(r), { fixture: () => 'fx' });
    expect(added).toBe(1);
    expect(layout.fixtures[0]).toEqual({ id: 'fx', kind: 'ceiling', roomId: 'x', position: [1, 2.5, 1] });
  });

  it('adds a mirror, shower, hall cabinet with its stone shelf, and a washing machine, at their heights', () => {
    const r: RoomResult = { ...ROOM, lamps: [], flags: [], furniture: [
      { id: 'a', kind: 'mirror', sizeCm: [60, 80, 3], position: [100, 110, 10] },
      { id: 'b', kind: 'shower', sizeCm: [90, 200, 90], position: [200, 0, 100] },
      { id: 'c', kind: 'cabinet', sizeCm: [100, 90, 40], position: [300, 0, 30] },
      { id: 'd', kind: 'shelf', sizeCm: [100, 2, 42], position: [300, 90, 30] },
      { id: 'e', kind: 'washing_machine', sizeCm: [60, 85, 60], position: [400, 0, 40] },
    ] };
    let i = 0;
    const { layout, added, skipped } = applyRoomFill(emptyLayout(), 'x', reviewItems(r), { furniture: () => `f${++i}` });
    expect([added, skipped]).toEqual([5, 0]);
    expect(layout.furniture.map((f) => [f.kind, f.position[1]])).toEqual([
      ['mirror', 1.1], ['shower', 0], ['cabinet', 0], ['shelf', 0.9], ['washing_machine', 0],
    ]);
  });

  it('changes nothing when nothing is accepted', () => {
    const l = emptyLayout();
    const items = reviewItems(ROOM).map((it) => ({ ...it, accepted: false }));
    expect(applyRoomFill(l, 'x', items).layout).toBe(l);
  });
});

describe('retake one room: replace its furniture', () => {
  const twoRooms = (): HomeLayout => ({
    ...emptyLayout('x'),
    rooms: [
      { id: 'r2', name: 'Bedroom', archetype: 'bedroom', polygon: [[6, 0], [12, 0], [12, 4.5], [6, 4.5]] },
      { id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[0, 0], [6, 0], [6, 4.5], [0, 4.5]] },
    ],
    furniture: [
      { id: 'old-bed', kind: 'bed', roomId: 'r2', position: [8, 0, 1] },
      { id: 'old-desk', kind: 'desk', roomId: 'r2', position: [11, 0, 4] },
      { id: 'sofa', kind: 'sofa', roomId: 'r1', position: [3, 0, 2] },
    ],
    fixtures: [
      { id: 'linked', kind: 'ceiling', roomId: 'r2', position: [9, 2.5, 2], hueLightId: 'h1' }, // where the proposed pendant is
      { id: 'loose', kind: 'floor_lamp', roomId: 'r2', position: [11, 0, 0.5] },
      { id: 'other', kind: 'pendant', roomId: 'r1', position: [3, 2, 2] },
    ],
  });

  it('takes out only that room\'s furniture and unlinked lamps, keeps linked lamps and other rooms, adds the new items', () => {
    let i = 0;
    const r = replaceRoomFill(twoRooms(), 'r2', reviewItems(ROOM), { furniture: () => `fu-${++i}`, fixture: () => `fx-${++i}` });
    expect(r.removed).toBe(3); // two pieces and the lamp with no light
    expect(r.kept).toBe(1);
    expect(r.already).toBe(1); // the pendant is where the linked lamp is: not added twice
    expect(r.added).toBe(3); // bed, nightstand, track
    expect(r.skipped).toBe(1); // the piano is not in the catalogue
    expect(r.layout.furniture.map((f) => [f.id, f.kind, f.roomId])).toEqual([
      ['sofa', 'sofa', 'r1'], ['fu-1', 'bed', 'r2'], ['fu-2', 'nightstand', 'r2'],
    ]);
    expect(r.layout.fixtures.map((f) => [f.id, f.roomId])).toEqual([['linked', 'r2'], ['other', 'r1'], ['fx-3', 'r2']]);
    expect(r.layout.fixtures.find((f) => f.id === 'linked')).toEqual(twoRooms().fixtures[0]);
    expect(r.layout.rooms).toEqual(twoRooms().rooms);
  });

  it('leaves out what the owner removed, and empties the room when nothing is accepted', () => {
    const none = reviewItems(ROOM).map((it) => ({ ...it, accepted: false }));
    const r = replaceRoomFill(twoRooms(), 'r2', none);
    expect(r.added).toBe(0);
    expect(r.already).toBe(0);
    expect(r.layout.furniture.map((f) => f.id)).toEqual(['sofa']);
    expect(r.layout.fixtures.map((f) => f.id)).toEqual(['linked', 'other']);
  });

  it('changes nothing in a room that has nothing and gets nothing', () => {
    const l = twoRooms();
    expect(replaceRoomFill(l, 'nowhere', []).layout).toBe(l);
  });

  it('reads the room from the address and says what happened in plain words', () => {
    expect(retakeRoomId('?room=bedroom')).toBe('bedroom');
    expect(retakeRoomId('?room=a%20b')).toBe('a b');
    expect(retakeRoomId('')).toBeNull();
    expect(retakeRoomId('?room=')).toBeNull();
    expect(retakeDoneText({}, true)).toMatch(/^The new furniture is in\. Lamps linked to your lights stayed\./);
    expect(retakeDoneText({ r: { status: 'failed', error: 'x', photoIds: [], canRetry: false } }, false)).toBe('Lumen could not read your photos. The room is as it was.');
    expect(retakeDoneText({}, false)).toBe('The room is as it was. You can try again any time.');
  });
});

describe('room read: the ceiling height sent', () => {
  const room = { id: 'r', name: 'Hall', archetype: 'hallway' as const, polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] as [number, number][] };
  const withWalls = (walls: HomeLayout['walls']): HomeLayout => ({ ...emptyLayout('x'), rooms: [room], walls });

  it('uses the highest wall along the room, in whole cm', () => {
    const l = withWalls([
      { a: [0, 0], b: [4, 0], height: 2.8 },
      { a: [4, 0], b: [4, 3], height: 2.6 },
      { a: [10, 0], b: [14, 0], height: 4.0 }, // another room's wall
    ]);
    expect(roomCeilingCm(l, 'r')).toBe(280);
  });

  it('falls back to the default wall height and stays within 200 to 500 cm', () => {
    expect(roomCeilingCm(withWalls([]), 'r')).toBe(250);
    expect(roomCeilingCm(withWalls([{ a: [0, 0], b: [4, 0], height: 9 }]), 'r')).toBe(500);
    expect(roomCeilingCm(withWalls([{ a: [0, 0], b: [4, 0], height: 1.2 }]), 'r')).toBe(200);
    expect(roomCeilingCm(withWalls([{ a: [0, 0], b: [4, 0] }]), 'r')).toBe(250);
  });
});

describe('the last screen of the import', () => {
  it('says so when no photo could be read', () => {
    const failed = { status: 'failed' as const, error: 'x', photoIds: ['p'], canRetry: true };
    expect(doneText({ a: failed, b: failed }, false)).toBe('Lumen could not read your photos. You can add furniture in the Plan.');
    expect(doneText({ a: failed, b: { status: 'done', result: { kind: 'room', units: 'cm', roomId: 'b', furniture: [], lamps: [], flags: [], notes: '' } } }, false))
      .toBe('Everything can still be moved and changed in the Plan.');
    expect(doneText({}, true)).toBe('You can add furniture and lamps in the Plan any time.');
  });
});
