/** Lamps and rooms in the store (docs/LAYOUT-EDITOR.md "Lamps that are not on the plan", "A home from your Hue rooms"). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { unlinkedCopy, unplacedLights } from '../src/lib/placement';
import { ProviderError } from '../src/providers/types';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore, hueStore, twoRooms } from './helpers';

beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); });

/** A bridge with three lamps in the Living room and one in a room the plan does not have. */
const bridge = () => {
  const p = new FakeHue();
  p.home = hueHome([light('l1'), light('l2'), light('l3')]);
  return p;
};
const linked = (l: HomeLayout) => l.fixtures.filter((f) => f.hueLightId).map((f) => f.hueLightId).sort();
/** The owner's own plan with no lamp on it. */
const own = (): HomeLayout => ({ ...twoRooms(), version: 1, placeholder: false, fixtures: [] });

describe('lamps that are not on the plan', () => {
  it('are put in their rooms only on the press, in one undo step', async () => {
    const p = bridge();
    p.stored = own();
    const s = await bootStore(p);
    // The owner's plan: lamps the automatic rule has seen before stay where the owner left them.
    s.editLayout((l) => ({ ...l, fixtures: [] }));
    const ids = unplacedLights(s.get().layout, s.get().home!).map((x) => x.id);
    if (ids.length) {
      expect(s.putLampsInRooms(ids).done).toBe(true);
      expect(linked(s.get().layout)).toEqual(['l1', 'l2', 'l3']);
      s.undoLayout();
    expect(linked(s.get().layout)).toEqual([]);
    }
    expect(ids).toEqual(['l1', 'l2', 'l3']);
  });

  it('can be put away, and stay away after a reload', async () => {
    const p = bridge();
    const s = await bootStore(p);
    s.putAwayLamps(['l1', 'l2']);
    expect(s.get().lampsAway).toEqual(['l1', 'l2']);
    expect((await bootStore(p)).get().lampsAway).toEqual(['l1', 'l2']);
  });

  it('names the Hue rooms the plan does not have', async () => {
    const p = bridge();
    p.home.rooms[0] = { ...p.home.rooms[0]!, name: 'Loft', archetype: 'storage' };
    p.stored = own();
    const s = await bootStore(p);
    s.editLayout((l) => ({ ...l, fixtures: [] }));
    expect(s.putLampsInRooms(['l1'])).toEqual({ done: true, elsewhere: ['Loft'], into: 'A' });
  });
});

describe('a lamp just found, once its room is chosen', () => {
  /** The owner's plan, a bridge with a second room, and a new lamp that Hue has in no room yet. */
  const found = async (plan: HomeLayout) => {
    const p = bridge();
    p.home.rooms.push({ id: 'r2', name: 'B', archetype: 'kitchen', lightIds: [], groupedLightId: 'g2' });
    p.stored = plan;
    const s = await bootStore(p);
    p.home.lights.push(light('new-lamp', { roomId: null }));
    await s.refresh();
    return s;
  };
  const roomOf = (l: HomeLayout) => l.fixtures.filter((f) => f.hueLightId === 'new-lamp').map((f) => f.roomId);

  it('moves to that room on the plan too', async () => {
    const s = await found(own());
    expect(roomOf(s.get().layout)).toEqual(['a']);
    s.followLampRoom('new-lamp', 'r2');
    expect(roomOf(s.get().layout)).toEqual(['b']);
    expect(s.get().layout.fixtures).toHaveLength(1);
  });

  it('leaves a lamp shape the owner drew where it is', async () => {
    const drawn = { id: 'fx-mine', kind: 'ceiling' as const, roomId: 'a', position: [1, 2.4, 1] as [number, number, number] };
    const s = await found({ ...own(), fixtures: [drawn] });
    expect(s.get().layout.fixtures).toMatchObject([{ id: 'fx-mine', hueLightId: 'new-lamp' }]);
    s.followLampRoom('new-lamp', 'r2');
    expect(s.get().layout.fixtures[0]).toEqual(drawn);
    expect(roomOf(s.get().layout)).toEqual(['b']);
  });
});

describe('a home from the Hue rooms', () => {
  it('takes the place of the example home, and one Undo brings it back', async () => {
    const p = bridge();
    p.stored = { ...unlinkedCopy(demo as unknown as HomeLayout), version: 1, placeholder: false };
    const s = await bootStore(p);
    const before = s.get().layout.rooms.map((r) => r.name);
    expect(s.makeRoomsFromHue(false)).toBe(true);
    expect(s.get().layout.rooms.map((r) => r.name)).toEqual(['Living']);
    expect(linked(s.get().layout)).toEqual(['l1', 'l2', 'l3']);
    s.undoLayout();
    expect(s.get().layout.rooms.map((r) => r.name)).toEqual(before);
  });

  it('never goes over a plan the owner made', async () => {
    const { s } = await hueStore(null);
    s.editLayout((l) => ({ ...twoRooms(), version: l.version, placeholder: false }));
    expect(s.makeRoomsFromHue(false)).toBe(false);
    expect(s.get().layout.rooms.map((r) => r.name)).toEqual(['A', 'B']);
  });
});

describe('lamps disconnected, and a bridge that does not answer', () => {
  const gone = () => Promise.reject(new ProviderError('hue_not_linked', 'Connect your Hue Bridge first.', 409));

  it('says so when lamps that were connected are not any more', async () => {
    const p = bridge();
    expect((await bootStore(p)).get().lampsLost).toBe(false);
    p.linked = false;
    const s = await bootStore(p);
    expect(s.get()).toMatchObject({ status: 'unlinked', lampsLost: true });
  });

  it('says nothing of it to someone who never connected, or who disconnected here', async () => {
    const p = bridge();
    p.linked = false;
    expect((await bootStore(p)).get().lampsLost).toBe(false);
    p.linked = true;
    (await bootStore(p)).forgetHadLamps();
    p.linked = false;
    expect((await bootStore(p)).get().lampsLost).toBe(false);
  });

  it('opens without the lamps, so they can be connected again', async () => {
    const p = bridge();
    p.onFetch = () => Promise.reject(new ProviderError('hue_unavailable', 'Your Hue Bridge isn’t answering.', 502));
    const s = await bootStore(p);
    expect(s.get()).toMatchObject({ status: 'error', bridgeSilent: true });
    s.openWithoutLamps();
    expect(s.get()).toMatchObject({ status: 'unlinked', bridgeSilent: true, message: null });
  });

  it('knows a disconnect met while reading the lamps', async () => {
    const p = bridge();
    await bootStore(p);
    p.onFetch = gone;
    expect((await bootStore(p)).get()).toMatchObject({ status: 'unlinked', lampsLost: true });
  });
});

describe('a lamp that turns up while it is being scanned (docs/HUE.md "Scan a lamp")', () => {
  for (const [name, plan] of [['the owner’s plan', own()], ['the starting plan', { ...own(), placeholder: true }]] as const) {
    it(`is left for the owner to place, on ${name}, and one found later is placed as before`, async () => {
      const p = bridge();
      p.stored = plan;
      const s = await bootStore(p);
      const release = s.holdNewLamps();
      p.home = hueHome([...p.home.lights, light('scanned')]);
      await s.refresh();
      expect(linked(s.get().layout)).not.toContain('scanned');
      release();
      await s.refresh();
      expect(linked(s.get().layout)).not.toContain('scanned');
      p.home = hueHome([...p.home.lights, light('later')]);
      await s.refresh();
      expect(linked(s.get().layout)).toContain('later');
      expect(linked(s.get().layout)).not.toContain('scanned');
    });
  }
});
