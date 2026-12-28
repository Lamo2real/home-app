/** The Rooms page's search (lib/search.ts, docs/LOOK.md "Pages"). */
import { describe, expect, it } from 'vitest';
import { emptyPrefs } from '../src/lib/prefs';
import { plain, search, type SearchData } from '../src/lib/search';
import { readyScenes } from '../src/lib/scenes';
import { hueHome, light } from './fake-provider';

const data = (): SearchData => {
  const home = hueHome([light('l1', { name: 'Reading lamp' }), light('l2', { name: 'Ceiling' }), light('l3', { name: 'Lampé', roomId: null })]);
  home.rooms = [{ id: 'r1', name: 'Living room', archetype: 'living_room', lightIds: ['l1', 'l2'], groupedLightId: 'g1' }];
  home.hueZones = [{ id: 'hz', name: 'Sofa corner', archetype: 'living_room', lightIds: ['l1'], groupedLightId: 'g2' }];
  home.hueScenes = [{ id: 's1', name: 'Northern lights', roomId: 'r1' }];
  const prefs = { ...emptyPrefs(), zones: [{ id: 'z_1', name: 'Reading spots', archetype: 'other' as const, lightIds: ['l1'] }], hiddenGroups: ['hz'] };
  return { home, prefs, scenes: readyScenes({}) };
};

describe('search', () => {
  it('nothing typed finds nothing', () => {
    expect(search('   ', data())).toEqual([]);
    expect(search('zzz', data())).toEqual([]);
  });

  it('capitals and accents do not matter', () => {
    expect(plain('  Lampé  Två ')).toBe('lampe tva');
    expect(search('LAMPE', data()).map((h) => h.id)).toEqual(['l3']);
  });

  it('a group comes before a lamp of the same start, and each says what it is', () => {
    const hits = search('read', data());
    expect(hits.map((h) => [h.kind, h.name, h.sub])).toEqual([
      ['group', 'Reading spots', 'Group of lamps'],
      ['lamp', 'Reading lamp', 'Lamp in Living room'],
      ['scene', 'Reading', 'Scene'],
    ]);
    expect(hits[0]!.open).toEqual({ path: '/rooms/z_1' });
    expect(hits[1]!.open).toEqual({ lamp: 'l1' });
    expect(hits[2]!.open).toEqual({ path: '/scenes#scene=reading' });
  });

  it('the room of a lamp counts too', () => {
    expect(search('living ceiling', data()).map((h) => h.id)).toEqual(['l2']);
  });

  it('a hidden group is found, and marked', () => {
    expect(search('sofa', data())[0]).toMatchObject({ id: 'hz', sub: 'Group of lamps, hidden' });
  });

  it("a Hue scene opens its room's screen", () => {
    expect(search('north', data())).toEqual([{ kind: 'scene', id: 's1', name: 'Northern lights', sub: 'Scene in Living room', open: { path: '/rooms/r1' } }]);
  });

  it('stops at the most asked for', () => {
    expect(search('i', data(), 2)).toHaveLength(2);
  });
});
