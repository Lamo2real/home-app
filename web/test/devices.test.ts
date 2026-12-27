/** Switches, sensors and devices (docs/DEVICES.md): the words, the screen, the sheet and adding one. On a fake bridge. */
import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Device } from '../../shared/contract';
import { SEARCH_POLL_MS } from '../src/lib/find-lamps';
import { demoAccessories } from '../src/providers/demo-home';
import { ProviderError } from '../src/providers/types';
import { StoreContext } from '../src/ui/context';
import { DevicesScreen, UPDATE_LOOK_MS } from '../src/ui/devices/DevicesScreen';
import { RoomSwitches } from '../src/ui/devices/RoomSwitches';
import { batteryWords, buttonWords, filtered, senses, silent, troubles } from '../src/ui/devices/words';
import { FakeHue, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('localStorage', memoryStorage());
});
afterEach(async () => {
  await undraw();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const all = () => demoAccessories();
const one = (id: string) => all().find((d) => d.id === id)!;

describe('the words', () => {
  it('says how full a battery is, and nothing when it is not said', () => {
    expect(['normal', 'low', 'critical'].map((state) => batteryWords({ level: 1, state: state as 'low' })))
      .toEqual(['Battery is fine', 'Battery is low', 'Battery is very low']);
    expect(batteryWords(undefined)).toBeNull();
    expect(batteryWords({ level: 50, state: null })).toBeNull();
  });

  it('knows who is not answering; a switch that only speaks does answer', () => {
    expect(silent({ connectivity: 'connectivity_issue' })).toBe(true);
    expect(silent({ connectivity: 'disconnected' })).toBe(true);
    expect(silent({ connectivity: 'unidirectional_incoming' })).toBe(false);
    expect(silent({})).toBe(false);
    expect(troubles(one('demo-motion-bath')).map((t) => t.text)).toEqual(['Battery is very low', 'Not answering']);
  });

  it('gives how easily a sensor notices as 0, half and the most, the nearest one chosen', () => {
    expect(senses({ enabled: true, sensitivity: 3, maxSensitivity: 4 }).map((w) => [w.word, w.value, w.now]))
      .toEqual([['A little', 0, false], ['Normal', 2, true], ['A lot', 4, false]]);
    expect(senses({ enabled: true, sensitivity: 1, maxSensitivity: 1 }).map((w) => [w.word, w.value, w.now]))
      .toEqual([['A little', 0, false], ['A lot', 1, true]]);
    expect(senses({ enabled: true, sensitivity: null, maxSensitivity: 4 })).toEqual([]);
    expect(senses(undefined)).toEqual([]);
  });

  it('counts a switch’s buttons', () => {
    expect(buttonWords(4)).toBe('4 buttons. Choose what they do in the Hue app.');
    expect(buttonWords(1)).toBe('1 button. Choose what it does in the Hue app.');
    expect(buttonWords(undefined)).toBe('Choose what its buttons do in the Hue app.');
  });

  it('shows switches first, and the bridge only under All', () => {
    expect(filtered(all(), 'all').map((d) => d.category)).toEqual(['switch', 'switch', 'switch', 'sensor', 'sensor', 'bridge']);
    expect(filtered(all(), 'sensor').map((d) => d.name)).toEqual(['Bathroom sensor', 'Hall sensor']);
    expect(filtered(all(), 'light')).toEqual([]);
  });
});

async function open(node: ReactNode = createElement(DevicesScreen), devices: Device[] = all()) {
  const p = new FakeHue();
  p.devices = devices;
  p.home.rooms.push({ id: 'hall', name: 'Hall', archetype: 'hallway', lightIds: [], groupedLightId: 'g9' });
  const store = await bootStore(p);
  const el = await draw(createElement(StoreContext.Provider, { value: store }, node));
  return { p, store, el };
}
const sheet = () => document.querySelector<HTMLElement>('.device-sheet')!;
const asking = () => document.querySelector<HTMLElement>('[role="alertdialog"]');
const openRow = (el: Element, name: string) => press(named(el, new RegExp(`^${name}`)));
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function type(input: HTMLInputElement, words: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, words);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the screen', () => {
  it('lists each with its kind, room and trouble, and shows one kind at a time', async () => {
    const { el } = await open();
    const rows = () => [...el.querySelectorAll('.device-row')].map((r) => r.textContent);
    expect(rows()).toHaveLength(6);
    expect(rows().join()).toContain('Hall dimmerSwitch · HallBattery is fine');
    expect(rows().join()).toContain('Bathroom sensorSensorBattery is very lowNot answering');
    await press(named(el, 'Sensors'));
    expect(rows()).toHaveLength(2);
    await press(named(el, 'Lamps'));
    expect(el.textContent).toContain('No lamps yet.');
  });

  it('switches a sensor off in its row, and only a sensor has a switch there', async () => {
    const { p, el } = await open();
    expect(el.querySelectorAll('.device-row [role="switch"]')).toHaveLength(2);
    await press(named(el, 'Hall sensor on'));
    expect(p.writes).toEqual([['setMotion', 'demo-motion-hall', { enabled: false }]]);
  });

  it('says so when the list cannot be read, and tries again', async () => {
    const p = new FakeHue();
    p.devices = all();
    const list = p.listDevices.bind(p);
    p.listDevices = async () => { throw new ProviderError('network', 'no', 0); };
    const store = await bootStore(p);
    const el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(DevicesScreen)));
    expect(el.textContent).toContain('Lumen couldn’t read your switches.');
    p.listDevices = list;
    await press(named(el, 'Try again'));
    expect(el.querySelectorAll('.device-row')).toHaveLength(6);
  });
});

describe('the sheet of one', () => {
  it('renames it, and tells a switch’s buttons', async () => {
    const { p, el } = await open();
    await openRow(el, 'Hall dimmer');
    expect(sheet().textContent).toContain('4 buttons. Choose what they do in the Hue app.');
    expect(sheet().textContent).toContain('Battery is fine');
    expect(named(sheet(), 'Save').disabled).toBe(true);
    await type(sheet().querySelector('input')!, '  Door switch ');
    await press(named(sheet(), 'Save'));
    expect(p.writes).toEqual([['changeDevice', 'demo-dimmer', { name: 'Door switch' }]]);
  });

  it('sets how easily a sensor notices, and never says what it sees', async () => {
    const { p, el } = await open();
    await openRow(el, 'Hall sensor');
    expect(sheet().textContent).toContain('How easily it notices?');
    expect(named(sheet(), 'Normal').getAttribute('aria-pressed')).toBe('true');
    await press(named(sheet(), 'A lot'));
    expect(p.writes).toEqual([['setMotion', 'demo-motion-hall', { sensitivity: 4 }]]);
    expect(sheet().textContent!.toLowerCase()).not.toMatch(/movement|detected|someone/);
  });

  it('asks before it removes, and closes once it is gone', async () => {
    const { p, el } = await open();
    await openRow(el, 'Hall dimmer');
    await press(named(sheet(), 'Remove'));
    expect(p.writes).toEqual([]);
    expect(asking()!.textContent).toContain('Remove Hall dimmer?');
    await press(named(asking()!, 'Keep it'));
    expect(asking()).toBeNull();
    await press(named(sheet(), 'Remove'));
    await press(named(asking()!, 'Yes, remove it'));
    expect(p.writes).toEqual([['deleteDevice', 'demo-dimmer']]);
    expect(document.querySelector('.device-sheet')).toBeNull();
    expect(el.textContent).not.toContain('Hall dimmer');
  });

  it('asks before it updates, and looks again while the update goes on', async () => {
    const { p, el } = await open();
    await openRow(el, 'Demo bridge');
    // The bridge is not renamed or removed.
    expect(sheet().querySelector('input')).toBeNull();
    expect(() => named(sheet(), 'Remove')).toThrow();
    await press(named(sheet(), 'Update'));
    expect(p.writes).toEqual([]);
    vi.useFakeTimers();
    p.devices = p.devices.map((d) => (d.id === 'demo-bridge-device' ? { ...d, update: 'installing' } : d));
    await press(named(asking()!, 'Yes, update it'));
    expect(p.writes).toEqual([['installUpdate', 'demo-bridge-device']]);
    expect(sheet().textContent).toContain('Updating now. Keep it switched on.');
    p.devices = p.devices.map((d) => (d.id === 'demo-bridge-device' ? { ...d, update: 'no_update' } : d));
    await pass(UPDATE_LOOK_MS);
    expect(sheet().textContent).toContain('Up to date.');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says in the sheet what the bridge would not do, and Escape closes the question before the sheet', async () => {
    const { p, store, el } = await open();
    await openRow(el, 'Hall sensor');
    p.writeError = new ProviderError('hue_motion_unavailable', 'Lumen couldn’t change that sensor. Do it in the Hue app.', 409);
    await press(named(sheet(), 'A little'));
    expect(sheet().querySelector('[role="alert"]')!.textContent).toBe('Lumen couldn’t change that sensor. Do it in the Hue app.');
    expect(store.get().message).toBeNull();
    const escape = () => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await press(named(sheet(), 'Remove'));
    await escape();
    expect(asking()).toBeNull();
    expect(document.querySelector('.device-sheet')).not.toBeNull();
    await escape();
    expect(document.querySelector('.device-sheet')).toBeNull();
  });
});

describe('a room’s switches and sensors', () => {
  it('lists only that room’s, and says when there are none', async () => {
    const { el } = await open(createElement(RoomSwitches, { groupId: 'hall' }));
    expect([...el.querySelectorAll('.device-name')].map((n) => n.textContent)).toEqual(['Hall dimmer', 'Hall sensor']);
    await undraw();
    const empty = await open(createElement(RoomSwitches, { groupId: 'z_00000000000000d1' }));
    expect(empty.el.textContent).toContain('No switches or sensors here.');
  });
});

describe('add a switch or sensor', () => {
  it('searches for an accessory, and offers to name the one that turns up', async () => {
    const { p, el } = await open();
    p.searching = true;
    vi.useFakeTimers();
    await press(named(el, 'Add a switch or sensor'));
    expect(p.writes).toEqual([['searchAccessories']]);
    expect(p.calls.searchLamps).toBeUndefined();
    expect(el.textContent).toContain('Searching…');
    p.devices = [...p.devices, { ...one('demo-dimmer'), id: 'new', name: 'New dimmer switch', roomId: null }];
    await pass(SEARCH_POLL_MS);
    expect(el.querySelector('.find-found')!.textContent).toContain('New dimmer switch');
    p.searching = false;
    await pass(SEARCH_POLL_MS);
    expect(vi.getTimerCount()).toBe(0);
    await press(named(el, 'Name it'));
    expect(sheet().textContent).toContain('New dimmer switch');
  });

  it('says what to do when nothing turns up, or the bridge cannot search', async () => {
    const { p, el } = await open();
    vi.useFakeTimers();
    await press(named(el, 'Add a switch or sensor'));
    await pass(2 * SEARCH_POLL_MS);
    expect(el.textContent).toContain('Nothing new yet.');
    p.writeError = new ProviderError('hue_search_unavailable', 'no', 409);
    await press(named(el, 'Add a switch or sensor'));
    expect(el.textContent).toContain('Lumen can’t search with your bridge. Add it in the Hue app');
    expect(named(el, 'Check again')).toBeTruthy();
  });
});
