/** Lamps and rooms in the store (docs/LAYOUT-EDITOR.md "Lamps that are not on the plan", "A home from your Hue rooms"). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { unlinkedCopy, unplacedLights } from '../src/lib/placement';
import { ProviderError } from '../src/providers/types';
import { NOT_PUT_TEXT } from '../src/state/store';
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

  it('stay off the plan when their Hue room is not on it, and that room is named', async () => {
    const p = bridge();
    p.home.rooms[0] = { ...p.home.rooms[0]!, name: 'Loft', archetype: 'storage' };
    p.stored = own();
    const s = await bootStore(p);
    s.editLayout((l) => ({ ...l, fixtures: [] }));
    expect(s.putLampsInRooms(['l1'])).toEqual({ done: false, missing: ['Loft'] });
    expect(linked(s.get().layout)).toEqual([]);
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
    expect(await s.makeRoomsFromHue(false)).toBe(true);
    expect(s.get().layout.rooms.map((r) => r.name)).toEqual(['Living']);
    expect(linked(s.get().layout)).toEqual(['l1', 'l2', 'l3']);
    s.undoLayout();
    expect(s.get().layout.rooms.map((r) => r.name)).toEqual(before);
  });

  it('never goes over a plan the owner made', async () => {
    const { s } = await hueStore(null);
    s.editLayout((l) => ({ ...twoRooms(), version: l.version, placeholder: false }));
    expect(await s.makeRoomsFromHue(false)).toBe(false);
    expect(s.get().layout.rooms.map((r) => r.name)).toEqual(['A', 'B']);
  });
});

describe('the example home on one device, a plan of the owner on another', () => {
  const example = (): HomeLayout => ({ ...unlinkedCopy(demo as unknown as HomeLayout), version: 1, placeholder: false });
  const two = async () => {
    const p = bridge();
    p.stored = example();
    return { p, s: await bootStore(p) };
  };
  /** Another device saves `plan` over what the server has. */
  const elsewhere = (p: FakeHue, plan: HomeLayout) => p.commitLayout({ ...plan, version: p.stored!.version });
  const names = (l: HomeLayout) => l.rooms.map((r) => r.name);
  const saved = async (s: Awaited<ReturnType<typeof two>>['s']) => {
    s.setVisible(false); // hiding sends what waits to be saved
    await vi.waitFor(() => expect(s.layoutSavePending()).toBe(false));
  };

  it('is not written over by a tab that still shows the example', async () => {
    const { p, s } = await two();
    elsewhere(p, twoRooms());
    const before = structuredClone(p.stored);
    expect(await s.makeRoomsFromHue(false)).toBe(false);
    expect(p.stored).toEqual(before);
    expect(names(s.get().layout)).toEqual(['A', 'B']);
    expect(s.get()).toMatchObject({ message: NOT_PUT_TEXT, layoutHistory: { canUndo: false } });
  });

  it('is not mixed with the new home when it is saved while that is on its way', async () => {
    const { p, s } = await two();
    expect(await s.makeRoomsFromHue(false)).toBe(true);
    elsewhere(p, twoRooms());
    const before = structuredClone(p.stored);
    await saved(s);
    expect(p.stored).toEqual(before);
    expect(names(s.get().layout)).toEqual(['A', 'B']);
    expect(s.get()).toMatchObject({ message: NOT_PUT_TEXT, layoutHistory: { canUndo: false } });
  });

  it('gets one home, not two, when both devices press the button', async () => {
    const { p, s } = await two();
    const other = await bootStore(p);
    expect(await s.makeRoomsFromHue(false)).toBe(true);
    expect(await other.makeRoomsFromHue(true)).toBe(true);
    await saved(s);
    const first = structuredClone(p.stored);
    await saved(other);
    expect(p.stored).toEqual(first);
    expect(other.get().layout).toEqual(first);
  });

  it('gets no example back from an Undo after it was changed elsewhere', async () => {
    const { p, s } = await two();
    await s.makeRoomsFromHue(false);
    await saved(s);
    elsewhere(p, { ...p.stored!, walls: p.stored!.walls.slice(1) });
    const before = structuredClone(p.stored);
    s.undoLayout();
    await saved(s);
    expect(p.stored).toEqual(before);
    expect(s.get().layout).toEqual(before);
  });

  it('still takes the new home when the other device only said where the home is', async () => {
    const { p, s } = await two();
    await s.makeRoomsFromHue(false);
    const site = { lat: 1, lon: 2, northDeg: 0 };
    elsewhere(p, { ...p.stored!, site });
    await saved(s);
    expect(p.stored).toMatchObject({ site });
    expect(names(p.stored!)).toEqual(['Living']);
    expect(p.stored!.fixtures).toHaveLength(3);
  });

  it('drops a new home kept on the device when the app starts and finds a plan', async () => {
    const { p, s } = await two();
    p.onSave = () => Promise.reject(new ProviderError('network', 'No connection.'));
    await s.makeRoomsFromHue(false);
    s.setVisible(false);
    await vi.waitFor(() => expect(s.get().notSaved).toBe(true));
    p.onSave = null;
    elsewhere(p, twoRooms());
    const before = structuredClone(p.stored);
    const next = await bootStore(p);
    expect(p.stored).toEqual(before);
    expect(names(next.get().layout)).toEqual(['A', 'B']);
    expect(next.get().message).toBe(NOT_PUT_TEXT);
  });
});

describe('the same lamps put on the plan from two devices', () => {
  it('are there once', async () => {
    const p = bridge();
    p.stored = own();
    const s = await bootStore(p);
    const other = await bootStore(p);
    for (const x of [s, other]) x.putLampsInRooms(['l1', 'l2', 'l3']);
    for (const x of [s, other]) {
      x.setVisible(false);
      await vi.waitFor(() => expect(x.layoutSavePending()).toBe(false));
    }
    expect(p.stored!.fixtures.map((f) => f.hueLightId).sort()).toEqual(['l1', 'l2', 'l3']);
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
