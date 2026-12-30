// The tabs (docs/LOOK.md "The frame"): five on a phone, six on a computer, where Draw my home and the Clock live.
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreContext, navigate } from '../src/ui/context';
import { PHONE_QUERY } from '../src/ui/media';
import { roomOf, roomPath, SCREENS, screenFor, tabFor } from '../src/ui/settings/routes';
import { SettingsPage } from '../src/ui/settings/SettingsPage';
import { pageTitle, Shell } from '../src/ui/Shell';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore, twoRooms } from './helpers';
import { draw, named, press, undraw } from './react';

vi.mock('../src/ui/Stage', () => ({ Stage: () => null, hueNotLinked: () => false }));
vi.mock('../src/ui/Plan', () => ({ PlanPage: () => null }));

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  history.replaceState(null, '', '/');
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });

const words = (el: Element, at: string) => [...el.querySelectorAll(at)].map((b) => b.textContent!.trim());

describe('the tabs', () => {
  it('knows the Clock and a room’s own screen', () => {
    expect(pageTitle('/clock')).toBe('Clock, Lumen');
    expect(pageTitle('/rooms/r1')).toBe('Rooms, Lumen');
    expect(pageTitle('/plan')).toBe('Plan, Lumen');
    expect(roomOf(roomPath('r1'))).toBe('r1');
    expect(roomOf('/rooms')).toBeNull();
    expect(tabFor('/rooms/r1', ['/', '/rooms'])).toBe('/rooms');
    // The automations are the Clock tab now, not a row of Settings.
    expect(SCREENS.map((s) => s.id as string)).not.toContain('automations');
    expect(screenFor('/settings/automations')).toBeNull();
  });

  it('the rooms at the side count lamps, not bulbs', async () => {
    const p = new FakeHue();
    p.home = hueHome([light('one', { on: true }), light('two', { on: true })]);
    const l = twoRooms();
    p.stored = { ...l, placeholder: false, fixtures: [{ ...l.fixtures[0]!, bulbs: ['two'] }] };
    const s = await bootStore(p);
    const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(Shell, {})));
    expect(words(el, '.side-room-meta')).toEqual(['1 on']);
  });

  it('a phone has five and lights Settings on the Plan; a computer has the Plan too', async () => {
    const s = await bootStore(new FakeHue());
    const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(Shell, {})));
    expect(words(el, '.tabbar .tab')).toEqual(['Home', 'Rooms', 'Scenes', 'Clock', 'Settings']);
    expect(words(el, '.sidebar .nav-item')).toEqual(['Home', 'Rooms', 'Scenes', 'Clock', 'Plan', 'Settings']);
    await act(async () => navigate('/plan'));
    expect(words(el, '.tab[aria-current="page"]')).toEqual(['Settings']);
    expect(words(el, '.nav-item[aria-current="page"]')).toEqual(['Plan']);
    await act(async () => navigate('/clock'));
    expect(words(el, '.tab[aria-current="page"]')).toEqual(['Clock']);
    expect(el.querySelector('main h1')!.textContent).toBe('Clock');
    await act(async () => navigate('/go/leaving'));
    expect(el.querySelector('.shell')!.hasAttribute('data-go')).toBe(true);
  });

  it('on a phone Settings starts with Draw my home', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === PHONE_QUERY }));
    const s = await bootStore(new FakeHue());
    const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(SettingsPage, { screen: null })));
    expect(words(el, '.set-row-name')[0]).toBe('Draw my home');
    await press(named(el, /^Draw my home/));
    expect(location.pathname).toBe('/plan');
  });
});
