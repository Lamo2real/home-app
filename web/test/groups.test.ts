// Groups, order, hiding and the shape of a group's command (src/lib/groups.ts).
import { describe, expect, it } from 'vitest';
import type { HomeState, LightCommand } from '../../shared/contract';
import { allGroups, compress, groupLamps, inOrder, listedGroups, oneGroup } from '../src/lib/groups';
import { emptyPrefs } from '../src/lib/prefs';
import { hueHome, light } from './fake-provider';

const words = (cs: LightCommand[]) => cs.map(({ target, ...w }) => [target.id, w]);

/** Two rooms (a: l1, l2; b: l3, l4), a Hue zone over l1 and l3, and every lamp in one group. */
function home(): HomeState {
  const h = hueHome([light('l1'), light('l2'), light('l3', { roomId: 'r2' }), light('l4', { roomId: 'r2' })]);
  h.rooms = [
    { id: 'r1', name: 'Living', archetype: 'living_room', lightIds: ['l1', 'l2'], groupedLightId: 'g1' },
    { id: 'r2', name: 'Kitchen', archetype: 'kitchen', lightIds: ['l3', 'l4'], groupedLightId: 'g2' },
  ];
  h.hueZones = [{ id: 'hz', name: 'Corner', archetype: 'other', lightIds: ['l1', 'l3'], groupedLightId: 'gz' }];
  h.allGroupedLightId = 'gall';
  return h;
}
const own = (id: string, more: Partial<LightCommand> = {}): LightCommand => ({ target: { type: 'light', id }, on: true, brightness: 40, ...more });
const group = (id: string, more: Partial<LightCommand> = {}): LightCommand => ({ target: { type: 'grouped_light', id }, on: true, ...more });

describe('groups', () => {
  const prefs = { ...emptyPrefs(), zones: [{ id: 'z_0000000000000001', name: 'Reading', archetype: 'other' as const, lightIds: ['l2', 'l4', 'gone'] }] };

  it('are the whole home, rooms, Hue zones and Lumen zones, without lamps that are gone', () => {
    const all = allGroups(home(), prefs);
    expect(all.map((g) => [g.id, g.kind, g.lightIds])).toEqual([
      ['home', 'home', ['l1', 'l2', 'l3', 'l4']], ['r1', 'room', ['l1', 'l2']], ['r2', 'room', ['l3', 'l4']],
      ['hz', 'zone', ['l1', 'l3']], ['z_0000000000000001', 'lumen', ['l2', 'l4']],
    ]);
    expect(all[4]!.groupedLightId).toBeUndefined();
  });

  it('are listed in the owner’s order, without the hidden ones unless asked for', () => {
    const p = { ...prefs, groupOrder: ['hz', 'r2'], hiddenGroups: ['r1'] };
    expect(listedGroups(home(), p).map((g) => g.id)).toEqual(['hz', 'r2', 'z_0000000000000001']);
    expect(listedGroups(home(), p, { hidden: true }).map((g) => g.id)).toEqual(['hz', 'r2', 'r1', 'z_0000000000000001']);
  });

  it('keep their lamps in the owner’s order', () => {
    const h = home();
    const room = allGroups(h)[1]!;
    expect(groupLamps(h, room, { lightOrder: { r1: ['l2'] } }).map((l) => l.id)).toEqual(['l2', 'l1']);
    expect(inOrder([1, 2, 3], ['3', '9', '1'], String)).toEqual([3, 1, 2]);
  });
});

describe('compress', () => {
  it('says lamps that all hear the same to their group, the largest that fits', () => {
    const cs = [own('l1'), own('l2'), own('l3'), own('l4')];
    expect(words(compress(cs, home()))).toEqual([['gall', { on: true, brightness: 40 }]]);
    expect(words(compress(cs.slice(0, 2), home()))).toEqual([['g1', { on: true, brightness: 40 }]]);
  });

  it('keeps lamps apart when one group command would not mean the same to each', () => {
    expect(compress([own('l1'), own('l2', { brightness: 41 })], home())).toHaveLength(2);
    expect(compress([own('l1', { effect: { name: 'candle' } }), own('l2', { effect: { name: 'candle' } })], home())).toHaveLength(2);
    const h = home();
    h.lights[1]!.mirekRange = [153, 454];
    // Asked for 2000 K: the second lamp stops at its own end, so its word differs.
    expect(compress([own('l1', { mirek: 500 }), own('l2', { mirek: 454 })], h)).toHaveLength(2);
  });

  it('takes a plug along: it hears on, and ignores the brightness', () => {
    const h = home();
    h.lights[1]!.supports = { dimming: false, ct: false, color: false };
    const plug: LightCommand = { target: { type: 'light', id: 'l2' }, on: true };
    expect(words(compress([own('l1'), plug], h))).toEqual([['g1', { on: true, brightness: 40 }]]);
  });
});

describe('one group command a batch', () => {
  it('keeps the largest and says the others lamp by lamp, each inside what it can do', () => {
    const h = home();
    delete h.allGroupedLightId;
    h.lights[2]!.supports = { dimming: false, ct: false, color: false };
    h.rooms[0]!.lightIds = ['l1', 'l2', 'l4'];
    const out = oneGroup([group('g1', { brightness: 20 }), group('gz', { brightness: 30 })], h, true);
    expect(words(out)).toEqual([['g1', { on: true, brightness: 20 }], ['l1', { on: true, brightness: 30 }], ['l3', { on: true }]]);
  });

  it('every lamp alike is the whole home’s one command', () => {
    expect(words(oneGroup([group('g1'), group('g2')], home(), true))).toEqual([['gall', { on: true }]]);
    expect(words(oneGroup([group('g1'), own('l3', { brightness: undefined }), own('l4', { brightness: undefined })], home(), true))).toHaveLength(1);
  });

  it('with the group gate shut, says everything lamp by lamp', () => {
    expect(oneGroup([group('g1')], home(), false).map((c) => c.target.type)).toEqual(['light', 'light']);
  });

  it('leaves a group this home does not know to the server', () => {
    expect(words(oneGroup([group('other')], home(), true))).toEqual([['other', { on: true }]]);
  });
});
