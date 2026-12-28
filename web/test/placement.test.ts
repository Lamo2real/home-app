import { describe, expect, it } from 'vitest';
import type { HomeLayout, HomeState, Light } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { clashes } from '../src/lib/clash';
import { addRoomRect, emptyLayout } from '../src/lib/layout-edit';
import { fixtureKindFor, matchRooms, placeLights, unlinkedCopy, unplacedLights } from '../src/lib/placement';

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

