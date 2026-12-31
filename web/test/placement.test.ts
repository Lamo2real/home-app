import { describe, expect, it } from 'vitest';
import type { HomeLayout, HomeState, Light } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { clashes } from '../src/lib/clash';
import { addFixture, addFurniture, addRoomRect, emptyLayout, roomAt } from '../src/lib/layout-edit';
import { fixtureKindFor, matchRooms, misplaced, moveToRoom, placeLights, unlinkedCopy, unplacedLights } from '../src/lib/placement';

const L = (id: string, roomId: string | null, archetype: string): Light => ({
  id, name: id, archetype, roomId, on: true, brightness: 50, mirek: 366, xy: null, colorMode: 'ct',
  supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 454], reachable: true,
});

const home: HomeState = {
  source: 'hue', fetchedAt: '', hueScenes: [],
  rooms: [
    { id: 'h-living', name: 'Vardagsrum', archetype: 'living_room', lightIds: ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'] },
    { id: 'h-kitchen', name: 'Kitchen', archetype: 'kitchen', lightIds: ['k1'] },
  ],
  lights: [
    L('l1', 'h-living', 'pendant_round'), L('l2', 'h-living', 'floor_shade'), L('l3', 'h-living', 'classic_bulb'),
    L('l4', 'h-living', 'classic_bulb'), L('l5', 'h-living', 'classic_bulb'), L('l6', 'h-living', 'classic_bulb'),
    L('k1', 'h-kitchen', 'ceiling_square'), L('lost', null, 'classic_bulb'),
  ],
};

describe('placement', () => {
  const base = unlinkedCopy(demo as HomeLayout);

  it('maps Hue archetypes to lamp kinds', () => {
    expect(fixtureKindFor('pendant_round')).toBe('pendant');
    expect(fixtureKindFor('hue_lightstrip_tv')).toBe('strip');
    expect(fixtureKindFor('floor_shade')).toBe('floor_lamp');
  });

  it('matches rooms by name, then archetype', () => {
    const m = matchRooms(base, home);
    expect(m.get('h-kitchen')?.id).toBe('kitchen');
    expect(m.get('h-living')?.id).toBe('living');
  });

  it('gives every Hue light a lamp in the model, and is stable', () => {
    const { layout, changed } = placeLights(base, home);
    expect(changed).toBe(true);
    const linked = new Set(layout.fixtures.map((f) => f.hueLightId).filter(Boolean));
    for (const l of home.lights) expect(linked.has(l.id), l.id).toBe(true);
    const again = placeLights(layout, home);
    expect(again.changed).toBe(false);
  });

  it('honours an explicit room link over a name match', () => {
    const linked = structuredClone(base);
    linked.rooms.find((r) => r.id === 'office')!.hueRoomId = 'h-kitchen';
    expect(matchRooms(linked, home).get('h-kitchen')?.id).toBe('office');
  });

  it('never puts two lamps on the same spot, however many there are', () => {
    const many: HomeState = { ...home, lights: Array.from({ length: 40 }, (_, i) => L(`n${i}`, 'h-kitchen', i % 3 ? 'classic_bulb' : 'wall_shade')) };
    const { fixtures } = placeLights(base, many).layout;
    const mine = fixtures.filter((f) => f.hueLightId);
    expect(mine).toHaveLength(40);
    for (const a of mine) {
      for (const b of fixtures) if (a !== b && b.hueLightId) expect(Math.hypot(a.position[0] - b.position[0], a.position[2] - b.position[2])).toBeGreaterThan(0.04);
    }
  });

  it('lists the lamps with no place, room by room, the roomless last', () => {
    expect(unplacedLights(base, home).map((l) => l.id)).toEqual(['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'k1', 'lost']);
    expect(unplacedLights(placeLights(base, home).layout, home)).toEqual([]);
  });
});

describe('lamps placed together', () => {
  it('see each other: none is put inside one placed a moment before', () => {
    let room = emptyLayout('Box');
    room = addRoomRect(room, [0, 0], [3, 3], { id: 'r1' });
    const lights = Array.from({ length: 6 }, (_, i) => ({ ...home.lights[0]!, id: `l${i}-aaaaaaaa`, roomId: null, archetype: 'floor_shade' }));
    const { layout } = placeLights(room, { ...home, rooms: [], lights });
    expect(layout.fixtures).toHaveLength(6);
    expect(clashes(layout)).toEqual([]);
  });
});


describe('a lamp and a room of another kind', () => {
  /** A made-up plan: the toilet was drawn first, then the big room, named and typed as given. */
  const plan = (big: { name: string; archetype: 'living_room' | 'kitchen' | 'other'; hueRoomId?: string }, toilet: { name: string; archetype: 'toilet' | 'other' } = { name: 'Toilet', archetype: 'toilet' }) =>
    addRoomRect(addRoomRect(emptyLayout(), [0, 0], [1.5, 2], { id: 'wc', ...toilet }), [2, 0], [8, 5], { id: 'big', ...big });
  const two: HomeState = {
    source: 'hue', fetchedAt: '', hueScenes: [], rooms: [{ id: 'h', name: 'Living room', archetype: 'living_room', lightIds: ['a', 'b'] }],
    lights: [L('a', 'h', 'sultan_bulb'), L('b', 'h', 'ceiling_round')],
  };
  const at = (l: HomeLayout, id: string) => { const f = l.fixtures.find((x) => x.hueLightId === id); return f ? roomAt(l, [f.position[0], f.position[2]])?.id : null; };

  it('is never put in the first room of the plan when its Hue room is not there', () => {
    const open = plan({ name: 'Open space', archetype: 'other' });
    const { layout, changed } = placeLights(open, two);
    expect(changed).toBe(false);
    expect(unplacedLights(layout, two).map((l) => l.id)).toEqual(['a', 'b']);
  });

  it('finds its room again when the Hue room was made anew: a link to one that is gone counts for nothing', () => {
    const old = plan({ name: 'Living room', archetype: 'living_room', hueRoomId: 'gone' });
    expect(['a', 'b'].map((id) => at(placeLights(old, two).layout, id))).toEqual(['big', 'big']);
  });

  it('two rooms with no type have nothing in common', () => {
    const lounge = { ...two, rooms: [{ ...two.rooms[0]!, name: 'Lounge', archetype: 'other' as const }] };
    const l = plan({ name: 'Open space', archetype: 'kitchen' }, { name: 'Toilet', archetype: 'other' });
    expect(matchRooms(l, lounge).size).toBe(0);
    expect(placeLights(l, lounge).changed).toBe(false);
  });

  it('in no Hue room goes into no toilet either', () => {
    const none = { ...two, rooms: [], lights: [L('a', null, 'sultan_bulb')] };
    expect(at(placeLights(plan({ name: 'Open space', archetype: 'other' }, { name: 'Toilet', archetype: 'other' }), none).layout, 'a')).toBe('big');
    expect(placeLights(addRoomRect(emptyLayout(), [0, 0], [2, 2], { archetype: 'toilet' }), none).changed).toBe(false);
  });

  it('stands clear of a toilet drawn over the middle of its room', () => {
    const l = addRoomRect(addRoomRect(emptyLayout(), [0, 0], [6, 6], { id: 'big', name: 'Living room', archetype: 'living_room' }), [2.2, 2.2], [3.8, 3.8], { id: 'wc', archetype: 'toilet' });
    expect(['a', 'b'].map((id) => at(placeLights(l, two).layout, id))).toEqual(['big', 'big']);
  });

  describe('that is in the toilet already', () => {
    const wrong = (big: Parameters<typeof plan>[0] = { name: 'Living room', archetype: 'living_room' }) =>
      addFixture(addFixture(plan(big), 'bulb', [0.7, 1], { id: 'fa', hueLightId: 'a' }), 'ceiling', [5, 2.5], { id: 'fb', hueLightId: 'b' });

    it('stays there by itself, and is told', () => {
      const l = wrong();
      expect(placeLights(l, two).layout).toEqual(l);
      expect(misplaced(l, two)).toMatchObject([{ fixtureId: 'fa', here: { id: 'wc' }, hue: { name: 'Living room' }, there: { id: 'big' } }]);
    });

    it('is told with no room to move to when the plan has none; a lamp in any other room is the owner’s choice', () => {
      expect(misplaced(wrong({ name: 'Open space', archetype: 'other' }), two)).toMatchObject([{ fixtureId: 'fa', there: null }]);
    });

    it('goes onto the desk as a table lamp, and the next one onto a free spot', () => {
      const l = addFurniture(wrong(), 'desk', [7, 4.4], { id: 'desk', rotation: 180 });
      const moved = moveToRoom(l, 'fa', 'big'), lamp = moved.fixtures.find((f) => f.id === 'fa')!;
      expect(lamp).toMatchObject({ kind: 'table_lamp', standsOn: 'desk', roomId: 'big', hueLightId: 'a' });
      expect(at(moved, 'a')).toBe('big');
      expect(misplaced(moved, two)).toEqual([]);
      expect(clashes(moved)).toEqual([]);
      const other = moveToRoom(addFixture(moved, 'table_lamp', [0.7, 1], { id: 'fc' }), 'fc', 'big');
      expect(other.fixtures.find((f) => f.id === 'fc')).toMatchObject({ roomId: 'big', position: [expect.any(Number), 0, expect.any(Number)] });
      expect(clashes(other)).toEqual([]);
    });

    it('keeps its kind and height where there is no desk, and a hanging lamp never goes on one', () => {
      expect(moveToRoom(wrong(), 'fa', 'big').fixtures[0]).toMatchObject({ kind: 'bulb', roomId: 'big' });
      const l = addFurniture(addFixture(plan({ name: 'Living room', archetype: 'living_room' }), 'pendant', [0.7, 1], { id: 'p', hueLightId: 'a' }), 'desk', [7, 4.4]);
      const p = moveToRoom(l, 'p', 'big').fixtures[0]!;
      expect(p).toMatchObject({ kind: 'pendant', roomId: 'big' });
      expect(p.position[1]).toBe(l.fixtures[0]!.position[1]);
      expect(p.standsOn).toBeUndefined();
    });
  });

  it('the demo home has none', () => {
    expect(misplaced(demo as HomeLayout, home)).toEqual([]);
  });
});
