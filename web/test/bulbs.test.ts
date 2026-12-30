/** One lamp with several bulbs (docs/HUE.md "One lamp, several bulbs"): the plan's ops, placing and the lamp's one switch. */
import { describe, expect, it } from 'vitest';
import { bulbsOf } from '../src/lib/bulbs';
import { addBulb, linkFixture, removeBulb } from '../src/lib/layout-edit';
import { placeLights, unlinkedCopy } from '../src/lib/placement';
import { bootStore, twoRooms } from './helpers';
import { FakeHue, hueHome, light } from './fake-provider';

const lamp = (l: ReturnType<typeof twoRooms>, id: string) => l.fixtures.find((f) => f.id === id);
const bulbs = (l: ReturnType<typeof twoRooms>, id: string) => bulbsOf(lamp(l, id) ?? {});

describe('two bulbs in one lamp', () => {
  it('takes a light from another lamp: gone in the same room, only unlinked in another', () => {
    const same = addBulb(twoRooms(), 'l1', 'two');
    expect(bulbs(same, 'l1')).toEqual(['one', 'two']);
    expect(lamp(same, 'l2')).toBeUndefined();
    const other = addBulb(same, 'l1', 'three');
    expect(lamp(other, 'l3')).toBeDefined();
    expect(bulbs(other, 'l3')).toEqual([]);
  });

  it('keeps a light in one lamp only, and the next bulb takes the first place', () => {
    const two = addBulb(twoRooms(), 'l1', 'two');
    const out = removeBulb(two, 'l1', 'one');
    expect(lamp(out, 'l1')).toMatchObject({ hueLightId: 'two' });
    expect(lamp(out, 'l1')?.bulbs).toBeUndefined();
    const moved = linkFixture(two, 'l3', 'two');
    expect(bulbs(moved, 'l1')).toEqual(['one']);
    expect(bulbs(moved, 'l3')).toEqual(['two']);
    expect(unlinkedCopy(two).fixtures.some((f) => bulbsOf(f).length || f.bulbs)).toBe(false);
  });

  it('makes no second lamp for a bulb, and drops one whose light is gone', () => {
    const two = addBulb(twoRooms(), 'l1', 'two');
    const ids = ['one', 'two', 'three'];
    expect(placeLights(two, hueHome(ids.map((id) => light(id)))).changed).toBe(false);
    const gone = placeLights(two, hueHome([light('two'), light('three')])).layout;
    expect(bulbs(gone, 'l1')).toEqual(['two']);
  });

  it('one change and one switch reach both bulbs, each as far as it can', async () => {
    const p = new FakeHue();
    p.home = hueHome([light('one'), light('two', { supports: { dimming: true, ct: false, color: true } }), light('three')]);
    p.stored = addBulb({ ...twoRooms(), placeholder: false }, 'l1', 'two');
    const s = await bootStore(p);
    s.adjustLamp('two', { brightness: 60, kelvin: 2700 });
    expect(s.intended('one')).toMatchObject({ on: true, brightness: 60, mirek: 370 });
    expect(s.intended('two')).toMatchObject({ on: true, brightness: 60 });
    expect(s.intended('two')?.xy).toBeDefined();
    s.toggleLamp('one');
    expect([s.intended('one')?.on, s.intended('two')?.on]).toEqual([false, false]);
    s.toggleLamp('two');
    expect([s.intended('one')?.on, s.intended('two')?.on]).toEqual([true, true]);
    expect(s.removeBulb('l1', 'two')).toBe(true);
    expect(s.addBulb('l1', 'two')).toBe(true);
  });
});
