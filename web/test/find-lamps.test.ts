/** Finding new lamps (docs/HUE.md "Finding new lamps"): the code on a lamp, how long to keep looking, and My lights. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lampCode, SEARCH_MAX_MS, SEARCH_POLL_MS, watchSearch } from '../src/lib/find-lamps';
import { DemoProvider, DEMO_NEW_LAMP, DEMO_SEARCH_MS } from '../src/providers/demo';
import { ProviderError } from '../src/providers/types';
import type { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { SettingsPage } from '../src/ui/settings/SettingsPage';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement;

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('localStorage', memoryStorage());
  history.replaceState(null, '', '/settings/lights');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  el?.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(store: Store) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(createElement(StoreContext.Provider, { value: store }, createElement(SettingsPage, { screen: 'lights' }))); });
}
const button = (words: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.trim() === words);
const press = (words: string) => act(async () => button(words)!.click());
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('the code on a lamp', () => {
  it('is six characters, upper-cased, a typed O read as zero', () => {
    expect(lampCode('1a2b3c')).toBe('1A2B3C');
    expect(lampCode(' 1O2 b3c ')).toBe('102B3C');
    for (const bad of ['', '1A2B3', '1A2B3C4', '1A2B3G']) expect(lampCode(bad)).toBeNull();
  });
});

describe('how long to keep looking', () => {
  it('asks every 5 s and does not believe "done" before 10 s', async () => {
    vi.useFakeTimers();
    const look = vi.fn(async () => ({ active: false })), over = vi.fn();
    watchSearch(look, over);
    await vi.advanceTimersByTimeAsync(SEARCH_POLL_MS);
    expect(look).toHaveBeenCalledTimes(1);
    expect(over).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SEARCH_POLL_MS);
    expect(over).toHaveBeenCalledWith(null);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops after 2 minutes though the bridge still says it is looking', async () => {
    vi.useFakeTimers();
    const look = vi.fn(async () => ({ active: true })), over = vi.fn();
    watchSearch(look, over);
    await vi.advanceTimersByTimeAsync(SEARCH_MAX_MS - 1);
    expect(over).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(over).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks again after a passing failure, gives up at once when the bridge cannot search, and can be stopped', async () => {
    vi.useFakeTimers();
    const busy = vi.fn(async (): Promise<{ active: boolean }> => { throw new ProviderError('hue_rate_limited', 'Busy.', 503); });
    const over = vi.fn();
    const stop = watchSearch(busy, over);
    await vi.advanceTimersByTimeAsync(3 * SEARCH_POLL_MS);
    expect(busy).toHaveBeenCalledTimes(3);
    stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(over).not.toHaveBeenCalled();
    const gone = new ProviderError('hue_search_unavailable', 'No.', 409);
    watchSearch(async () => { throw gone; }, over);
    await vi.advanceTimersByTimeAsync(SEARCH_POLL_MS);
    expect(over).toHaveBeenCalledWith(gone);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('My lights: find new lamps', () => {
  it('searches, shows each new lamp with its room question, and puts it where pressed', async () => {
    const p = new FakeHue();
    p.searching = true;
    const s = await bootStore(p);
    await open(s);
    vi.useFakeTimers();
    await press('Find new lamps');
    expect(el.textContent).toContain('Searching…');
    expect(button('Find new lamps')).toBeUndefined();
    p.home = hueHome([light('l1'), light('l2'), light('new', { name: 'Hue lamp 3', roomId: null })]);
    p.home.rooms = [{ id: 'r1', name: 'Living', archetype: 'living_room', lightIds: ['l1', 'l2'], groupedLightId: 'g1' }];
    await pass(SEARCH_POLL_MS);
    expect(el.textContent).toContain('Found a new lamp.');
    expect(el.querySelector('.find-found')!.textContent).toContain('Which room is it in?');
    await act(async () => [...el.querySelectorAll<HTMLButtonElement>('.find-found [role="group"] button')].find((b) => b.textContent === 'Living')!.click());
    expect(p.calls.setLampRoom).toBe(1);
    expect(el.querySelector('.find-found')!.textContent).toContain('It is in Living.');
    p.searching = false;
    await pass(SEARCH_POLL_MS);
    expect(button('Find new lamps')).toBeTruthy();
  });

  it('nothing found: says what to do, and searches again with the code on the lamp', async () => {
    const p = new FakeHue();
    await open(await bootStore(p));
    vi.useFakeTimers();
    await press('Find new lamps');
    await pass(2 * SEARCH_POLL_MS);
    expect(el.textContent).toContain('No new lamp yet');
    expect(el.textContent).toContain('tap Add device, then Lights');
    const input = el.querySelector<HTMLInputElement>('.find-code input')!;
    const type = (v: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, v);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await type('12');
    await press('Search with this code');
    expect(el.textContent).toContain('The code is 6 long');
    expect(p.calls.searchLamps).toBe(1);
    await type('ab12co');
    await press('Search with this code');
    expect(p.codes).toEqual([undefined, 'AB12C0']);
  });

  it('a bridge that cannot search: the Hue app, in plain words', async () => {
    const p = new FakeHue();
    p.onSearch = () => Promise.reject(new ProviderError('hue_search_unavailable', 'No.', 409));
    await open(await bootStore(p));
    await press('Find new lamps');
    expect(el.querySelector('.find-lamps [role="alert"]')!.textContent).toContain('Add the lamp in the Hue app: tap Add device, then Lights.');
    expect(button('Check again')).toBeTruthy();
    expect(button('Find new lamps')).toBeUndefined();
  });

  it('lists the lamps by name on a phone', async () => {
    const p = new FakeHue();
    p.home = hueHome([light('l1', { name: 'Desk' }), light('l2', { name: 'Sofa' })]);
    await open(await bootStore(p));
    const names = [...el.querySelectorAll('.lamps-now-room li .light-row-name')].map((n) => n.textContent);
    expect(names).toEqual(['Desk', 'Sofa']);
  });

  it('the demo finds one pretend lamp', async () => {
    vi.useFakeTimers();
    const demo = new DemoProvider([0, 0]);
    const searched = demo.searchLamps();
    await vi.advanceTimersByTimeAsync(1);
    await searched;
    await vi.advanceTimersByTimeAsync(DEMO_SEARCH_MS);
    const look = demo.lampSearch(), home = demo.fetchHome();
    await vi.advanceTimersByTimeAsync(100);
    expect(await look).toEqual({ active: false });
    expect((await home).lights.filter((l) => l.id === DEMO_NEW_LAMP.id)).toHaveLength(1);
  });
});

describe('back from Philips with an error', () => {
  const failed = async (reason: string) => {
    history.replaceState(null, '', `/settings/lights?hue=error&reason=${reason}`);
    const p = new FakeHue();
    p.linked = false;
    await open(await bootStore(p));
    return el.querySelector('.set-screen [role="alert"]')!.textContent!;
  };

  it.each(['token_exchange_failed', 'client_not_configured'])('%s is a fault in Lumen, never the bridge’s', async (reason) => {
    const words = await failed(reason);
    expect(words).toContain('This is a fault in Lumen');
    expect(words).not.toMatch(/unplug|plugged/i);
  });

  it('invalid_state says to start and finish in the same browser', async () => {
    expect(await failed('invalid_state')).toContain('Start and finish in the same browser');
  });

  it('puts the error and the button first, the question and the help away', async () => {
    await failed('link_button_failed');
    expect(el.textContent).not.toContain('Do you have the Hue Bridge');
    const order = [...el.querySelectorAll('.set-screen .notice, .set-screen .btn.primary, .set-screen details.set-more')];
    expect(order.map((n) => n.tagName)).toEqual(['DIV', 'BUTTON', 'DETAILS']);
  });
});
