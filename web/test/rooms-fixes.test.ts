/**
 * Rooms and groups: the owner's order everywhere, what a delete takes with it, a change of rooms done in part, Back out
 * of a form, the power-cut setting for many lamps, and empty screens (CONTRACT.md "v1.29", docs/LOOK.md "Pages").
 */
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Light, PowerUp } from '../../shared/contract';
import { powerFor, powerUpInParts } from '../src/lib/power-up';
import { HueApiProvider } from '../src/providers/hue-api';
import { ProviderError } from '../src/providers/types';
import { PARTLY_MADE_TEXT } from '../src/state/rooms';
import type { Store } from '../src/state/store';
import { AutomationsScreen } from '../src/ui/automations/AutomationsScreen';
import { StoreContext } from '../src/ui/context';
import { RoomsPage } from '../src/ui/Pages';
import { RoomScenes } from '../src/ui/parts/room-scenes';
import { NoLamps } from '../src/ui/parts/empty';
import { RoomSheet } from '../src/ui/room/RoomSheet';
import { RoomScreen } from '../src/ui/rooms/RoomScreen';
import { Shell } from '../src/ui/Shell';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

vi.mock('../src/ui/Stage', () => ({ Stage: () => null, hueNotLinked: () => false }));

let p: FakeHue;
let s: Store;
let el: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/rooms');
  p = new FakeHue();
  const home = hueHome([light('l1', { name: 'Ceiling' }), light('l2', { name: 'Desk' }), light('l3', { name: 'Bedside', roomId: 'r2' })]);
  home.rooms = [
    { id: 'r1', name: 'Living', archetype: 'living_room', lightIds: ['l1', 'l2'], groupedLightId: 'g1' },
    { id: 'r2', name: 'Bedroom', archetype: 'bedroom', lightIds: ['l3'], groupedLightId: 'g2' },
  ];
  p.home = home;
  s = await bootStore(p);
  await s.prefs.load();
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

const show = async (node: ReturnType<typeof createElement>) => { el = await draw(createElement(StoreContext.Provider, { value: s }, node)); };
const room = (groupId: string) => show(createElement(RoomScreen, { groupId, onClose: () => {} }));
const names = (sel: string) => [...el.querySelectorAll(sel)].map((e) => e.textContent);
const settle = () => act(async () => { await new Promise((ok) => setTimeout(ok, 20)); });
const back = () => act(async () => {
  await new Promise((ok) => { window.addEventListener('popstate', ok, { once: true }); history.back(); });
});
const prefs = (change: Parameters<Store['prefs']['edit']>[0]) => act(async () => { await s.prefs.edit(change); });

describe('the owner’s order', () => {
  it('the side bar lists the rooms in that order, without the hidden ones', async () => {
    await show(createElement(Shell, {}));
    expect(names('.side-room-name')).toEqual(['Living', 'Bedroom']);
    await prefs((x) => ({ ...x, groupOrder: ['r2', 'r1'] }));
    expect(names('.side-room-name')).toEqual(['Bedroom', 'Living']);
    await prefs((x) => ({ ...x, hiddenGroups: ['r2'] }));
    expect(names('.side-room-name')).toEqual(['Living']);
  });

  it('a room on Home lists its lamps in that order', async () => {
    await prefs((x) => ({ ...x, lightOrder: { r1: ['l2', 'l1'] } }));
    await show(createElement(RoomSheet, { groupId: 'r1', variant: 'home', lampIds: ['l1', 'l2'] }));
    expect(names('.light-rows .light-row-name')).toEqual(['Desk', 'Ceiling']);
  });

  it('a room’s scene keys follow Earlier and Later', async () => {
    const r1 = s.get().home!.rooms[0]!;
    await show(createElement(RoomScenes, { room: r1, planRoom: null, always: true }));
    const was = names('.room-scenes .chip-text');
    await prefs((x) => ({ ...x, sceneOrder: { r1: ['dinner'] } }));
    expect(names('.room-scenes .chip-text')).toEqual(['Dinner', ...was.filter((n) => n !== 'Dinner')].slice(0, was.length));
  });
});

describe('before a delete', () => {
  it('says how many Hue scenes go with the room, and that a lamp that leaves leaves its scenes', async () => {
    p.home.hueScenes = [{ id: 's1', name: 'Relax', roomId: 'r1' }, { id: 's2', name: 'Read', roomId: 'r1' }, { id: 's3', name: 'Sleep', roomId: 'r2' }];
    await act(async () => { await s.refresh(); });
    await room('r1');
    await press(named(el, 'Change room'));
    expect(el.textContent).toContain('also leaves its scenes from the Hue app');
    await press(named(el, 'Delete room'));
    expect(document.body.textContent).toContain('Its lamps stay. Its 2 scenes from the Hue app are deleted too and can’t be brought back.');
  });

  it('a new room speaks of Hue scenes only once a ticked lamp would leave a room that has some', async () => {
    p.home.hueScenes = [{ id: 's1', name: 'Relax', roomId: 'r1' }];
    await act(async () => { await s.refresh(); });
    await room('new-room');
    expect(el.textContent).not.toContain('from the Hue app');
    await press(named(el, 'Bedside'));  // Bedroom has no Hue scenes
    expect(el.textContent).not.toContain('from the Hue app');
    await press(named(el, 'Desk'));
    expect(el.textContent).toContain('also leaves its scenes from the Hue app');
  });

  it('a group of Lumen’s has no Hue scenes to lose', async () => {
    p.home.hueScenes = [{ id: 's1', name: 'Relax', roomId: 'r1' }];
    await act(async () => { await s.refresh(); });
    await prefs((x) => ({ ...x, zones: [{ id: 'z_1', name: 'Mine', archetype: 'other', lightIds: ['l1'] }] }));
    await room('z_1');
    await press(named(el, 'Change group'));
    await press(named(el, 'Delete group'));
    expect(document.body.textContent).toContain('Its lamps stay.');
    expect(document.body.textContent).not.toContain('from the Hue app');
  });
});

describe('a change of rooms done in part', () => {
  it('a new room without all its lamps: its own screen, and the truth, so there is never a second one', async () => {
    p.createRoom = async () => ({ id: 'r1', partial: true });
    await room('new-room');
    await act(async () => { await s.rooms.createRoom({ name: 'Play', archetype: 'other', lightIds: ['l3'] }); });
    expect(s.get().message).toBe(PARTLY_MADE_TEXT);
  });

  it('after a change that failed the home is read again', async () => {
    p.writeError = new ProviderError('hue_room_partly', 'Only part of this was saved. Check the room and press Save again.', 409);
    const before = p.calls.fetchHome!;
    await act(async () => { expect(await s.rooms.changeRoom('r1', { name: 'Lounge' })).toBe(false); });
    expect(p.calls.fetchHome).toBe(before + 1);
    expect(s.get().message).toBe('Only part of this was saved. Check the room and press Save again.');
  });
});

describe('Back out of a form', () => {
  it('Change room: Back shows the room again, at the same address', async () => {
    history.pushState(null, '', '/rooms/r1');
    await room('r1');
    await press(named(el, 'Change room'));
    expect(el.querySelector('h1')!.textContent).toBe('Change room');
    await back();
    expect(el.querySelector('h1')!.textContent).toBe('Living');
    expect(location.pathname).toBe('/rooms/r1');
  });

  it('Delete room then leaves no step of the form behind', async () => {
    history.pushState(null, '', '/rooms/r1');
    await room('r1');
    await press(named(el, 'Change room'));
    await press(named(el, 'Delete room'));
    await press(named(document.body, 'Yes, delete it'));
    await settle();
    await settle();
    expect(location.pathname).toBe('/rooms');
    await back();
    expect(location.pathname).toBe('/rooms/r1');
    expect((history.state as { lumenCard?: boolean } | null)?.lumenCard).toBeUndefined();
  });

  it('a Clock form: Back shows the Clock again', async () => {
    history.pushState(null, '', '/clock');
    await show(createElement(AutomationsScreen));
    await press(named(el, 'Wake up'));
    expect(el.querySelector('.clock[data-open]')).not.toBeNull();
    await back();
    expect(el.querySelector('.clock[data-open]')).toBeNull();
    expect(location.pathname).toBe('/clock');
  });

  it('the Rooms list is where it was after a room', async () => {
    await show(createElement(RoomsPage));
    const page = () => el.querySelector<HTMLElement>('.rooms-page')!;
    page().scrollTop = 300;
    await act(async () => { page().dispatchEvent(new Event('scroll')); });
    history.pushState(null, '', '/rooms/r1');
    await room('r1');
    history.pushState(null, '', '/rooms');
    await show(createElement(RoomsPage));
    expect(page().scrollTop).toBe(300);
  });
});

describe('after a power cut, for all lamps', () => {
  const own: PowerUp = { preset: 'custom', on: 'on', brightness: 60, xy: { x: 0.6, y: 0.3 } };
  const lamp = (over: Partial<Light>) => light('x', over);

  it('a lamp with no colour is sent a warm white, and only what it can do', () => {
    expect(powerFor(own, lamp({ supports: { dimming: true, ct: true, color: true } }))).toEqual(own);
    expect(powerFor(own, lamp({ mirekRange: [153, 370] }))).toEqual({ preset: 'custom', on: 'on', brightness: 60, mirek: 370 });
    expect(powerFor(own, lamp({ supports: { dimming: false, ct: false, color: false } }))).toEqual({ preset: 'custom', on: 'on' });
    expect(powerFor({ preset: 'safety' }, lamp({}))).toEqual({ preset: 'safety' });
  });

  it('asks white and colour lamps apart', async () => {
    p.home.lights[0] = light('l1', { supports: { dimming: true, ct: true, color: true } });
    await act(async () => { await s.refresh(); });
    await act(async () => { expect(await s.devices.setPowerUp(['l1', 'l2'], own)).toBe(true); });
    expect(p.writes).toEqual([['setPowerUp', ['l1'], own], ['setPowerUp', ['l2'], { preset: 'custom', on: 'on', brightness: 60, mirek: 400 }]]);
  });

  it('a part none of whose lamps took it is only those lamps; all of them refusing is the refusal', async () => {
    const no = new ProviderError('hue_power_unavailable', 'no', 409);
    const send = async (ids: string[]) => { if (ids[0] === 'b') throw no; return ids.map((id) => ({ target: { type: 'light' as const, id }, ok: true })); };
    expect((await powerUpInParts([[['a'], own], [['b'], own]], send)).map((r) => r.ok)).toEqual([true, false]);
    await expect(powerUpInParts([[['b'], own]], send)).rejects.toBe(no);
  });

  it('sends at most 50 lamps a request', async () => {
    const sent: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const { lightIds } = JSON.parse(String(init.body)) as { lightIds: string[] };
      sent.push(lightIds.length);
      return new Response(JSON.stringify({ results: lightIds.map((id) => ({ target: { type: 'light', id }, ok: true })) }), { status: 200 });
    }));
    const api = new HueApiProvider('https://api.invalid', async () => 't');
    const results = await api.setPowerUp(Array.from({ length: 120 }, (_, i) => `l${i}`), { preset: 'safety' });
    expect(sent).toEqual([50, 50, 20]);
    expect(results).toHaveLength(120);
  });
});

describe('nothing to show', () => {
  it('a home with no lamps leads to Find new lamps, an empty room to the room', async () => {
    await show(createElement(NoLamps, { roomId: 'r1' }));
    await press(named(el, 'Add lamps to it'));
    expect(location.pathname).toBe('/rooms/r1');
    p.home = hueHome([]);
    await act(async () => { await s.refresh(); });
    await press(named(el, 'Find new lamps'));
    expect(location.pathname).toBe('/settings/lights');
  });
});
