// The Automatic key on Home (src/ui/AutoKey.tsx, docs/DAYLIGHT.md "What the owner sees").
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Store } from '../src/state/store';
import { takeCardAsk, takePickAsk } from '../src/lib/daylight';
import { AutoKey } from '../src/ui/AutoKey';
import { StoreContext } from '../src/ui/context';
import { FakeHue, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, press, undraw } from './react';

let store: Store;
beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  history.replaceState(null, '', '/');
});
afterEach(async () => { await undraw(); store.setVisible(false); takePickAsk(); takeCardAsk(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

async function pressed(phone: boolean, change: (p: FakeHue) => void) {
  const p = new FakeHue();
  p.daylight.settings.lightIds = ['l1'];
  store = await bootStore(p);
  const sayAt = phone ? { current: document.createElement('div') } : undefined;
  const el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(AutoKey, { visible: true, sayAt })));
  change(p); // after Home looked
  const save = vi.spyOn(p, 'saveDaylight');
  await press(el.querySelector('[role="switch"]')!);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return save;
}

it.each([false, true])('no lamp picked any more, and Home has not heard: nothing is saved, the card asks (phone: %s)', async (phone) => {
  const save = await pressed(phone, (p) => { p.daylight.settings.lightIds = null; });
  expect(save).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/settings/sun');
  expect(takePickAsk()).toBe(true);
});

it('with a lamp picked, one press saves', async () => {
  const save = await pressed(false, () => {});
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.calls[0]![0]).toMatchObject({ auto: true, lightIds: ['l1'] });
  expect(location.pathname).toBe('/');
});
