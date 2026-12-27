/** The Rooms page, a room's own screen and the pages under Rooms (CONTRACT.md "v1.29 Groups", docs/LOOK.md "Pages"). */
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/providers/types';
import type { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { RoomsPage } from '../src/ui/Pages';
import { moved } from '../src/ui/rooms/Order';
import { changedParts } from '../src/ui/rooms/RoomEdit';
import { RoomScreen } from '../src/ui/rooms/RoomScreen';
import { undoNote, resetUndoNoteForTests } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, slide, undraw } from './react';

let p: FakeHue;
let s: Store;
let el: HTMLElement;
let closed: number;

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/rooms');
  resetUndoNoteForTests();
  closed = 0;
  p = new FakeHue();
  const home = hueHome([light('l1', { name: 'Ceiling', on: true, brightness: 50 }), light('l2', { name: 'Bedside', roomId: 'r2' }), light('l3', { name: 'Desk', roomId: null, reachable: false })]);
  home.rooms = [
    { id: 'r1', name: 'Living', archetype: 'living_room', lightIds: ['l1'], groupedLightId: 'g1' },
    { id: 'r2', name: 'Bedroom', archetype: 'bedroom', lightIds: ['l2'], groupedLightId: 'g2' },
  ];
  home.hueZones = [{ id: 'hz', name: 'Corner', archetype: 'other', lightIds: ['l1', 'l2'], groupedLightId: 'g3' }];
  p.home = home;
  s = await bootStore(p);
  await s.prefs.load();
});
afterEach(async () => {
  await undraw();
  vi.unstubAllGlobals();
});

const show = async (node: ReturnType<typeof createElement>) => { el = await draw(createElement(StoreContext.Provider, { value: s }, node)); };
const rooms = () => show(createElement(RoomsPage));
const room = (groupId: string) => show(createElement(RoomScreen, { groupId, onClose: () => { closed++; } }));
const names = (sel: string) => [...el.querySelectorAll(sel)].map((e) => e.textContent);
const type = (input: HTMLInputElement, words: string) => slide(input, words as unknown as number);
const settle = () => act(async () => { await new Promise((ok) => setTimeout(ok, 0)); });

describe('helpers', () => {
  it('moved: one place, and nothing past an end', () => {
    expect(moved(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moved(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
    expect(moved(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(moved(['a', 'b'], 'x', 1)).toEqual(['a', 'b']);
  });

  it('changedParts: only what differs', () => {
    const was = { name: 'A', archetype: 'other' as const, lightIds: ['1', '2'] };
    expect(changedParts(was, { ...was, lightIds: ['2', '1'] })).toEqual({});
    expect(changedParts(was, { name: 'B', archetype: 'office', lightIds: ['1'] })).toEqual({ name: 'B', archetype: 'office', lightIds: ['1'] });
  });
});

describe('Rooms page', () => {
  it('lists rooms and groups, a group marked, each with the key that opens it', async () => {
    await rooms();
    expect(names('.room-panel-name')).toEqual(['Living', 'Bedroom', 'Corner', 'Not in a room']);
    expect(names('.rooms-group-mark')).toEqual(['Group']);
    const open = [...el.querySelectorAll<HTMLButtonElement>('.room-open')];
    expect(open.map((b) => b.textContent!.trim())).toEqual(Array(3).fill('Open: colour and warmth'));
    await press(open[1]!);
    expect(location.pathname).toBe('/rooms/r2');
  });

  it('keeps the order and leaves out what is hidden, with a key to get it back', async () => {
    await act(async () => { await s.prefs.edit((x) => ({ ...x, groupOrder: ['hz', 'r2', 'r1'], hiddenGroups: ['r2'] })); });
    await rooms();
    expect(names('.room-panel-name')).toEqual(['Corner', 'Living', 'Not in a room']);
    await press(named(el, 'Hidden (1)'));
    expect(location.pathname).toBe('/rooms/hidden');
  });

  it('the foot keys open their pages', async () => {
    await rooms();
    for (const [key, path] of [['New room', '/rooms/new-room'], ['New group of lamps', '/rooms/new-group'], ['Put in order', '/rooms/order']] as const) {
      await press(named(el, key));
      expect(location.pathname).toBe(path);
    }
  });

  it('keeps Big or Small cards on this device', async () => {
    await rooms();
    await press(named(el, 'Small cards'));
    expect(localStorage.getItem('lumen.home.compact')).toBe('1');
    expect(names('.room-panel-name')).toEqual(['Not in a room']);
    await press(named(el, 'Big cards'));
    expect(localStorage.getItem('lumen.home.compact')).toBeNull();
    expect(names('.room-panel-name')).toHaveLength(4);
  });

  it('search: a lamp opens its panel, a room its screen', async () => {
    await rooms();
    const box = el.querySelector<HTMLInputElement>('input[aria-label="Find a lamp, room or scene"]')!;
    await type(box, 'ceil');
    await press(el.querySelector('.rooms-hit')!);
    expect(s.get().selection).toEqual({ kind: 'light', id: 'l1' });
    expect(box.value).toBe('');
    await type(box, 'bedr');
    await press(el.querySelector('.rooms-hit')!);
    expect(location.pathname).toBe('/rooms/r2');
    await type(box, 'qqq');
    expect(el.textContent).toContain('Nothing found');
  });

  it('says what a switch did, for the Undo bar', async () => {
    await rooms();
    await press(el.querySelector('[role="switch"][aria-label="Living"]')!);
    expect(undoNote()?.text).toBe('Living is off.');
    await press(named(el, /All off/));
    expect(undoNote()?.text).toBe('All lamps are off.');
  });
});

describe("a room's screen", () => {
  it('has its name, its switch, Change room and its parts, Rooms takes you back', async () => {
    await room('r1');
    expect(el.querySelector('h1')!.textContent).toBe('Living');
    expect(named(el, 'Change room')).toBeTruthy();
    expect(names('.room-part h2')).toEqual(['Light', 'Scenes', 'Lamps', 'Switches', 'Clock']);
    await press(el.querySelector('[role="switch"][aria-label="All of Living"]')!);
    expect(s.intended('l1')!.on).toBe(false);
    expect(undoNote()?.text).toBe('Living is off.');
    await press(named(el, 'Rooms'));
    expect(closed).toBe(1);
  });

  it('a group says Change group; the whole home has nothing to change', async () => {
    await room('hz');
    expect(named(el, 'Change group')).toBeTruthy();
    await room('home');
    expect(el.textContent).not.toContain('Change');
  });

  it('a room that is gone says so', async () => {
    await room('nope');
    expect(el.textContent).toContain('This room is not there any more.');
  });

  it('Move these parts: the order is saved and shown', async () => {
    await room('r1');
    await press(named(el, 'Move these parts'));
    await press(named(el, 'Move Lamps up'));
    await press(named(el, 'Done'));
    await settle();
    expect(p.prefs.sectionOrder).toEqual(['lamps', 'scenes', 'switches', 'automations']);
    expect(names('.room-part h2')).toEqual(['Light', 'Lamps', 'Scenes', 'Switches', 'Clock']);
  });

  it('Put lamps in order: saved for this group', async () => {
    await room('hz');
    await press(named(el, 'Put lamps in order'));
    await press(named(el, 'Move Bedside up'));
    await press(named(el, 'Done'));
    await settle();
    expect(p.prefs.lightOrder).toEqual({ hz: ['l2', 'l1'] });
    expect(names('.room-part[data-part="lamps"] .light-row-name')).toEqual(['Bedside', 'Ceiling']);
  });

  it("shows the Hue app's scenes of this room, one press each", async () => {
    p.home.hueScenes = [{ id: 's1', name: 'Relax', roomId: 'r1' }, { id: 's2', name: 'Nap', roomId: 'r2' }];
    await act(async () => { await s.refresh(); });
    await room('r1');
    expect(names('.room-hue-scene .chip')).toEqual(['Relax']);
    await press(el.querySelector('.room-hue-scene .chip')!);
    await settle();
    expect(p.recalls.map((r) => r[0])).toEqual(['s1']);
    expect(undoNote()?.text).toBe('Relax is on.');
  });
});

describe('Change room', () => {
  const box = () => el.querySelector<HTMLInputElement>('input.input')!;
  const tick = (name: string) => press(el.querySelector(`[role="checkbox"][aria-label="${name}"]`)!);

  it('sends only what was changed, and a lamp from another room moves here', async () => {
    await room('r1');
    await press(named(el, 'Change room'));
    expect(box().value).toBe('Living');
    expect(el.textContent).toContain('In Bedroom');
    await type(box(), 'Lounge');
    await tick('Bedside');
    expect(el.textContent).toContain('Moves here from Bedroom');
    await press(named(el, 'Save'));
    await settle();
    expect(p.writes).toEqual([['changeRoom', 'r1', { name: 'Lounge', lightIds: ['l1', 'l2'] }]]);
    expect(el.querySelector('h1')!.textContent).toBe('Living'); // back on the room
  });

  it('the eight kinds, and Blink it, which a lamp that does not answer can not do', async () => {
    await room('r1');
    await press(named(el, 'Change room'));
    expect(names('.kind-key')).toEqual(['Living room', 'Bedroom', 'Kitchen', 'Bathroom', 'Office', 'Hallway', 'Dining', 'Other']);
    expect(named(el, 'Blink it, Desk').disabled).toBe(true);
    await press(named(el, 'Blink it, Ceiling'));
    await settle();
    expect(p.calls.send).toBe(1);
  });

  it('needs a name', async () => {
    await room('r1');
    await press(named(el, 'Change room'));
    await type(box(), '  ');
    expect(named(el, 'Save').disabled).toBe(true);
    expect(el.textContent).toContain('Give it a name first.');
  });

  it('a bridge that refuses is heard in its own words, and the form stays', async () => {
    p.writeError = new ProviderError('hue_room_unavailable', 'Lumen couldn’t change that room. Do it in the Hue app.', 409);
    await room('r1');
    await press(named(el, 'Change room'));
    await type(box(), 'Lounge');
    await press(named(el, 'Save'));
    await settle();
    expect(s.get().message).toBe('Lumen couldn’t change that room. Do it in the Hue app.');
    expect(box().value).toBe('Lounge');
    expect(named(el, 'Save').disabled).toBe(false);
  });

  it('Delete room asks first', async () => {
    await room('r1');
    await press(named(el, 'Change room'));
    await press(named(el, 'Delete room'));
    expect(document.body.textContent).toContain('Delete Living?');
    expect(document.body.textContent).toContain('Its lamps stay.');
    await press(named(document.body, 'Keep it'));
    expect(p.writes).toEqual([]);
    await press(named(el, 'Delete room'));
    await press(named(document.body, 'Yes, delete it'));
    await settle();
    expect(p.writes).toEqual([['deleteRoom', 'r1']]);
    expect(location.pathname).toBe('/rooms');
  });

  it('a group of the Hue app is changed and deleted on the bridge', async () => {
    await room('hz');
    await press(named(el, 'Change group'));
    await tick('Bedside');
    await press(named(el, 'Save'));
    await settle();
    expect(p.writes).toEqual([['changeZone', 'hz', { lightIds: ['l1'] }]]);
    await press(named(el, 'Change group'));
    await press(named(el, 'Delete group'));
    await press(named(document.body, 'Yes, delete it'));
    await settle();
    expect(p.writes.at(-1)).toEqual(['deleteZone', 'hz']);
  });
});

describe('the pages under Rooms', () => {
  it('New room: made on the bridge, then its screen', async () => {
    await room('new-room'); // the fake bridge gives the new room the id 'new-room'
    await type(el.querySelector('input.input')!, 'Play room');
    await press(named(el, 'Kitchen'));
    await press(named(el, 'Save'));
    await settle();
    expect(p.writes).toEqual([['createRoom', { name: 'Play room', archetype: 'kitchen', lightIds: [] }]]);
    expect(location.pathname).toBe('/rooms/new-room');
  });

  it('New group of lamps needs a lamp, is kept by Lumen, can be changed and deleted', async () => {
    await room('new-group');
    await type(el.querySelector('input.input')!, 'Night lamps');
    expect(el.textContent).toContain('Tick at least one lamp.');
    await press(el.querySelector('[role="checkbox"][aria-label="Bedside"]')!);
    await press(named(el, 'Save'));
    await settle();
    expect(p.writes).toEqual([]);
    const [zone] = p.prefs.zones;
    expect(zone).toMatchObject({ name: 'Night lamps', archetype: 'other', lightIds: ['l2'] });
    expect(zone!.id).toMatch(/^z_[0-9a-f]{16}$/);
    expect(location.pathname).toBe(`/rooms/${zone!.id}`);

    await room(zone!.id);
    await press(named(el, 'Change group'));
    await press(named(el, 'Delete group'));
    await press(named(document.body, 'Yes, delete it'));
    await settle();
    expect(p.prefs.zones).toEqual([]);
  });

  it('Put in order: Up, Down, Hide and Show are saved, and the All lamps switch', async () => {
    await room('order');
    expect(names('.order-name')).toEqual(['Living', 'Bedroom', 'Corner']);
    await press(named(el, 'Move Corner up'));
    await press(named(el, 'Hide Bedroom'));
    await settle();
    expect(p.prefs.groupOrder).toEqual(['r1', 'hz', 'r2']);
    expect(p.prefs.hiddenGroups).toEqual(['r2']);
    expect(named(el, 'Show Bedroom')).toBeTruthy();
    await press(el.querySelector('[role="switch"]')!);
    await settle();
    expect(p.prefs.allSwitchHidden).toBe(true);
  });

  it('Hidden: Show brings one back', async () => {
    await act(async () => { await s.prefs.edit((x) => ({ ...x, hiddenGroups: ['r2'] })); });
    await room('hidden');
    expect(names('.order-name')).toEqual(['Bedroom']);
    await press(named(el, 'Show Bedroom'));
    await settle();
    expect(p.prefs.hiddenGroups).toEqual([]);
    expect(el.textContent).toContain('Nothing is hidden.');
  });
});
