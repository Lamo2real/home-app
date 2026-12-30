/** The daylight switch in Settings (docs/DAYLIGHT.md "What the owner sees"): what a failed save says. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/providers/types';
import { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { DaylightSettingsCard } from '../src/ui/settings/Daylight';
import { FakeHue, hueHome, light } from './fake-provider';
import { addBulb } from '../src/lib/layout-edit';
import { twoRooms } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  el?.remove();
  vi.restoreAllMocks();
});

async function failedSave(error: unknown) {
  const p = new FakeHue();
  p.daylight.settings.lightIds = ['l1']; // a lamp is picked, so the press saves
  vi.spyOn(p, 'saveDaylight').mockRejectedValue(error);
  const s = new Store(p);
  s.setVisible(false);
  await s.boot();
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(createElement(StoreContext.Provider, { value: s }, createElement(DaylightSettingsCard))); });
  await act(async () => { el.querySelector<HTMLButtonElement>('button[role="switch"]')!.click(); });
  return el.querySelector('[role="alert"]')?.textContent;
}

describe('Daylight settings card', () => {
  it('blames the internet only when the connection was lost', async () => {
    expect(await failedSave(new ProviderError('network', 'No connection.'))).toBe("Couldn't save that. Check your internet and try again.");
  });

  it('asks again about tonight once a new place is saved', async () => {
    const p = new FakeHue();
    const ask = vi.spyOn(p, 'getDaylight');
    const s = new Store(p);
    s.setVisible(false);
    await s.boot();
    el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => { root!.render(createElement(StoreContext.Provider, { value: s }, createElement(DaylightSettingsCard))); });
    const before = ask.mock.calls.length;
    await act(async () => { s.setSite({ lat: 59.33, lon: 18.07, northDeg: 0 }); });
    await act(async () => {
      s.setVisible(false); // hiding sends what waits to be saved
      await vi.waitFor(() => expect(s.layoutSavePending()).toBe(false));
    });
    // Once for the place, and once more when the API has it.
    expect(ask.mock.calls.length).toBeGreaterThanOrEqual(before + 2);
    expect(p.stored!.site).toBeDefined();
  });

  it('does not blame the internet when the save was refused', async () => {
    expect(await failedSave(new ProviderError('invalid_request', 'Bad settings.', 400))).toBe("Couldn't save that. Try again.");
  });
});

describe('Which lamps?', () => {
  const plug = { dimming: false, ct: false, color: false };
  async function card(set: (p: FakeHue) => void) {
    const p = new FakeHue();
    p.home = hueHome([light('one'), light('two'), light('three'), light('plug', { supports: plug })]);
    p.stored = { ...twoRooms(), placeholder: false };
    p.daylight.settings = { ...p.daylight.settings, auto: true, lightIds: ['one', 'two', 'three'] };
    set(p);
    const s = new Store(p);
    s.setVisible(false);
    await s.boot();
    el = document.createElement('div');
    document.body.append(el);
    root = createRoot(el);
    await act(async () => { root!.render(createElement(StoreContext.Provider, { value: s }, createElement(DaylightSettingsCard))); });
    const names = new Map(p.home.lights.map((l) => [l.id, l.name]));
    const row = (id: string) => [...el.querySelectorAll<HTMLButtonElement>('.daylight-room')]
      .find((b) => (b.getAttribute('aria-label') ?? b.textContent) === (names.get(id) ?? id))!;
    return { p, row };
  }
  const idle = () => act(async () => { await new Promise((r) => setTimeout(r, 60)); });
  const slow = (p: FakeHue) => {
    const get = p.getDaylight.bind(p), put = p.saveDaylight.bind(p);
    const wait = () => new Promise((r) => setTimeout(r, 5));
    vi.spyOn(p, 'getDaylight').mockImplementation(async () => { const now = await get(); await wait(); return now; });
    vi.spyOn(p, 'saveDaylight').mockImplementation(async (s) => { await wait(); return put(s); });
  };

  it('two lamps cleared one right after the other both stay cleared', async () => {
    const { p, row } = await card(() => {});
    slow(p);
    await act(async () => { row('one').click(); });
    await act(async () => { row('two').click(); });
    await idle();
    expect(p.daylight.settings.lightIds).toEqual(['three']);
    expect([row('one'), row('two'), row('three')].map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
  });

  it('a first save that fails is told, and the second still counts', async () => {
    const { p, row } = await card(() => {});
    slow(p);
    vi.mocked(p.saveDaylight).mockRejectedValueOnce(new ProviderError('invalid_request', 'Bad settings.', 400));
    await act(async () => { row('one').click(); });
    await act(async () => { row('two').click(); });
    await idle();
    expect(p.daylight.settings.lightIds).toEqual(['one', 'three']);
    expect([row('one'), row('two')].map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(el.querySelector('[role="alert"]')?.textContent).toBe("Couldn't save that. Try again.");
  });

  it('a lamp with one bulb picked says on, and clearing it clears every bulb', async () => {
    const { p, row } = await card((q) => {
      q.stored = addBulb(q.stored!, 'l1', 'two');
      q.daylight.settings.lightIds = ['one', 'three'];
    });
    expect(row('one').getAttribute('aria-checked')).toBe('true');
    await act(async () => { row('one').click(); });
    await idle();
    expect(p.daylight.settings.lightIds).toEqual(['three']);
    await act(async () => { row('one').click(); });
    await idle();
    expect(p.daylight.settings.lightIds).toEqual(['one', 'two', 'three']);
  });

  it('Every room off leaves no plug picked that is not listed', async () => {
    const { p, row } = await card((q) => { q.daylight.settings.lightIds = ['one', 'two', 'three', 'plug']; });
    expect(row('plug')).toBeUndefined();
    await act(async () => { row('Every room').click(); });
    await idle();
    expect(p.daylight.settings.lightIds).toEqual([]);
    expect(el.textContent).toContain('No lamp is picked');
  });
});
