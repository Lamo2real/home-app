import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout, Site, SkyResponse } from '../../shared/contract';
import { MIN_GAP_MS } from '../src/lib/geocode';
import * as sound from '../src/lib/sound';
import { liveView } from '../src/state/live';
import { liveSelected, Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { LocationSettings } from '../src/ui/LocationSettings';
import { CHOICES, moveIndex, nowSubtitle, simpleWeather, TimeOfDayMenu, weatherGlyph } from '../src/ui/TimeOfDayMenu';
import { hueStore } from './helpers';
import { memoryStorage } from './fake-provider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A made-up place (the repo is public).
const SITE: Site = { lat: 45.1235, lon: 7.6543, northDeg: 135 };
const CLOUDY: SkyResponse = { cloudCover: 90, directRadiation: 10, diffuseRadiation: 120, isDay: true, condition: 'overcast', fetchedAt: '2026-12-10T12:00:00Z', stale: false };

let root: Root | null = null;
let el: HTMLElement;

async function render(store: Store, node: () => ReturnType<typeof createElement>) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(createElement(StoreContext.Provider, { value: store }, node())); });
}

const pill = () => el.querySelector<HTMLButtonElement>('.tod-pill')!;
const rows = () => [...el.querySelectorAll<HTMLElement>('[role="option"]')];
const key = (target: Element, k: string) => act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });

beforeEach(() => {
  history.replaceState(null, '', '/');
  vi.stubGlobal('localStorage', memoryStorage());
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  el?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('helpers', () => {
  it('Now first, then the five moods in the order of a day', () => {
    expect(CHOICES).toEqual(['live', 'sunrise', 'afternoon', 'sunset', 'blue_hour', 'night']);
  });
  it('arrows wrap, Home and End jump', () => {
    expect(moveIndex('ArrowDown', 5, 6)).toBe(0);
    expect(moveIndex('ArrowUp', 0, 6)).toBe(5);
    expect(moveIndex('Home', 3, 6)).toBe(0);
    expect(moveIndex('End', 1, 6)).toBe(5);
    expect(moveIndex('a', 1, 6)).toBeNull();
  });
  it('a weather glyph only when there is weather to show', () => {
    expect(weatherGlyph('clear')).toBeNull();
    expect(weatherGlyph(null)).toBeNull();
    expect(weatherGlyph('overcast')).not.toBeNull();
    expect(weatherGlyph('rain')).not.toBeNull();
  });
  it('the Now line: time, weather, at home; or where to set the home', () => {
    const now = new Date('2026-12-10T16:22:00Z');
    expect(nowSubtitle({ hasSite: true, now, sky: CLOUDY, direct: false })).toMatch(/^\d\d:\d\d · cloudy · at home$|^\d{1,2}:\d\d\s?[AP]M · cloudy · at home$/);
    expect(nowSubtitle({ hasSite: true, now, sky: null, direct: false })).toMatch(/ · at home$/);
    expect(nowSubtitle({ hasSite: false, now, sky: null, direct: false })).toBe('Set where your home is');
  });
  it('the Now line uses words a 7-year-old knows', () => {
    const w = (condition: SkyResponse['condition'], direct = false) => simpleWeather({ ...CLOUDY, condition }, direct);
    expect(w('overcast')).toBe('cloudy');
    expect(w('partly_cloudy')).toBe('a bit cloudy');
    expect(w('clear', true)).toBe('sunny');
    expect(w('thunder')).toBe('stormy');
    expect(simpleWeather(null, false)).toBeNull();
    for (const c of ['clear', 'partly_cloudy', 'overcast', 'fog', 'rain', 'snow', 'thunder'] as const) expect(w(c)).not.toMatch(/overcast|partly|thunderstorm/i);
  });
});

describe('the time-of-day dropdown', () => {
  it('shows the choice; opens a listbox with a check on it; a pick closes it, plays the success sound and returns focus', async () => {
    const play = vi.spyOn(sound, 'playSound');
    const { s } = await hueStore(SITE);
    // The weather as it arrives from the API.
    (s as unknown as { set: (p: object) => void }).set({ sky: CLOUDY, now: Date.parse('2026-12-10T12:00:00Z') });
    await render(s, () => createElement(TimeOfDayMenu, { view: liveView(SITE, CLOUDY, new Date('2026-12-10T12:00:00Z')) }));
    // Live is the default once the home has a location.
    expect(liveSelected(s.get())).toBe(true);
    expect(pill().textContent).toContain('Now');
    expect(pill().getAttribute('aria-haspopup')).toBe('listbox');
    expect(pill().getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.tod-weather')).not.toBeNull();

    await act(async () => pill().click());
    expect(pill().getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[role="listbox"]')!.id).toBe(pill().getAttribute('aria-controls'));
    expect(rows().map((r) => r.querySelector('.tod-row-name')!.textContent)).toEqual(['Now', 'Sunrise', 'Afternoon', 'Sunset', 'Blue hour', 'Night']);
    expect(rows()[0]!.getAttribute('aria-selected')).toBe('true');
    expect(rows()[0]!.textContent).toMatch(/cloudy · at home/);
    expect(document.activeElement).toBe(rows()[0]);

    await act(async () => rows()[3]!.click());
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(s.get().timeOfDay).toBe('sunset');
    expect(liveSelected(s.get())).toBe(false);
    expect(pill().textContent).toContain('Sunset');
    expect(document.activeElement).toBe(pill());
    expect(play).toHaveBeenLastCalledWith('success');
  });

  it('keyboard: arrows open and move, Enter picks, Escape closes and returns focus', async () => {
    const { s } = await hueStore(SITE);
    await render(s, () => createElement(TimeOfDayMenu, { view: null }));
    pill().focus();
    await key(pill(), 'ArrowDown');
    expect(document.activeElement).toBe(rows()[0]);
    const list = el.querySelector('[role="listbox"]')!;
    await key(list, 'ArrowDown');
    await key(list, 'ArrowDown');
    expect(document.activeElement).toBe(rows()[2]);
    await key(list, 'Enter');
    expect(s.get().timeOfDay).toBe('afternoon');
    expect(document.activeElement).toBe(pill());

    await act(async () => pill().click());
    expect(document.activeElement).toBe(rows()[2]);
    await key(el.querySelector('[role="listbox"]')!, 'End');
    expect(document.activeElement).toBe(rows()[5]);
    await key(el.querySelector('[role="listbox"]')!, 'Escape');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(document.activeElement).toBe(pill());
    expect(s.get().timeOfDay).toBe('afternoon');
  });

  it('a tap outside closes it', async () => {
    const { s } = await hueStore(SITE);
    await render(s, () => createElement(TimeOfDayMenu, { view: null }));
    await act(async () => pill().click());
    expect(el.querySelector('[role="listbox"]')).not.toBeNull();
    await act(async () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('without a home location: the moods work, and Now leads to Settings → Sun and weather', async () => {
    const { s } = await hueStore(null);
    await render(s, () => createElement(TimeOfDayMenu, { view: null }));
    expect(liveSelected(s.get())).toBe(false);
    expect(pill().textContent).not.toContain('Now');
    await act(async () => pill().click());
    expect(rows()[0]!.textContent).toContain('Set where your home is');
    await act(async () => rows()[5]!.click());
    expect(s.get().timeOfDay).toBe('night');
    await act(async () => pill().click());
    await act(async () => rows()[0]!.click());
    expect(location.pathname).toBe('/settings/sun');
  });
});

describe('Settings → where is your home: the address search and the pin', () => {
  // Fake clocks: the app's one search throttle (a second between searches) and the layout save run on them.
  // Each test starts a minute after the one before, so no search waits for another test's.
  let start = Date.now();
  beforeEach(() => { vi.useFakeTimers({ now: start += 60_000 }); });
  afterEach(() => { vi.useRealTimers(); });
  const RESULTS = [
    { lat: '45.12345678', lon: '7.65432109', display_name: '12, Example Street, Sampletown, Exampleland' },
    { lat: '46.5', lon: '8.5', display_name: 'Example Street, Othertown, Exampleland' },
  ];

  it('searches only on submit, lists the places, and "This is my home" saves the pin at 4 decimals, north kept', async () => {
    history.replaceState(null, '', '/settings/sun');
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(RESULTS)));
    vi.stubGlobal('fetch', fetchMock);
    const { s, p } = await hueStore({ lat: 40, lon: 5, northDeg: 135 });
    const writes: string[] = [];
    const save = p.saveLayout.bind(p);
    p.saveLayout = async (l: HomeLayout) => { writes.push(JSON.stringify(l)); return save(l); };
    await render(s, () => createElement(LocationSettings));

    const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(el.querySelector(`label[for="${input.id}"]`)!.textContent).toBe('Type your home’s address');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Example Street 12, Sampletown');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Typing alone asks nothing.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Search by OpenStreetMap');

    await act(async () => { input.form!.requestSubmit(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/^https:\/\/nominatim\.openstreetmap\.org\/search\?format=jsonv2&limit=5&q=Example\+Street\+12%2C\+Sampletown&accept-language=/);
    const results = [...el.querySelectorAll<HTMLButtonElement>('.loc-result')];
    expect(results.map((b) => b.querySelector('.loc-result-title')!.textContent)).toEqual(['Example Street 12', 'Example Street']);

    await act(async () => results[0]!.click());
    const home = [...el.querySelectorAll('button')].find((b) => /This is my home/.test(b.textContent ?? ''))!;
    expect(home.disabled).toBe(false);
    await act(async () => home.click());
    expect(s.get().layout.site).toEqual({ lat: 45.1235, lon: 7.6543, northDeg: 135 });
    expect(el.textContent).toContain('Saved. The sun now follows your home.');
    // The address never reaches Lumen's own API or this device's storage.
    await act(async () => { await vi.advanceTimersByTimeAsync(1700); }); // past the layout save
    expect(writes.join('')).not.toContain('Example Street');
    expect(fetchMock.mock.calls.every(([u]) => String(u).startsWith('https://nominatim.openstreetmap.org/'))).toBe(true);
  });

  it('asks the map server nothing until "Show the map" is pressed, or a place that was found is picked', async () => {
    const { s } = await hueStore(SITE);
    await render(s, () => createElement(LocationSettings));
    const show = () => [...el.querySelectorAll('button')].find((b) => /Show the map/.test(b.textContent ?? ''));
    const map = () => el.querySelector('.home-map');
    expect(map()).toBeNull();
    expect(show()).toBeDefined();
    expect(el.textContent).toContain('The map comes from OpenStreetMap. It is asked for the streets around your home.');
    await act(async () => show()!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(map()).not.toBeNull();
    expect(show()).toBeUndefined();
    expect(document.activeElement).toBe(el.querySelector('.loc-map'));
    // Forgotten and put back: it asks again.
    await act(async () => s.setSite(null));
    await act(async () => s.setSite(SITE));
    expect(map()).toBeNull();
    // A place picked is a press too.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(RESULTS))));
    const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Example Street 12');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { input.form!.requestSubmit(); await vi.advanceTimersByTimeAsync(MIN_GAP_MS); });
    expect(map()).toBeNull();
    await act(async () => el.querySelector<HTMLButtonElement>('.loc-result')!.click());
    expect(map()).not.toBeNull();
  });

  it('a search that fails with no map on the screen points at the two numbers, and opens them', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    const { s } = await hueStore(SITE);
    await render(s, () => createElement(LocationSettings));
    const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Nowhere Lane 1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { input.form!.requestSubmit(); await vi.advanceTimersByTimeAsync(MIN_GAP_MS); });
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('type the two numbers below');
    expect(el.querySelector('details')!.open).toBe(true);
  });

  it('a failed search says so, with the error sound', async () => {
    const play = vi.spyOn(sound, 'playSound');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Nowhere Lane 1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // The throttle is the app's own, so a search right after another one waits out Nominatim's second.
    await act(async () => { input.form!.requestSubmit(); await vi.advanceTimersByTimeAsync(MIN_GAP_MS); });
    expect(el.querySelector('[role="alert"]')!.textContent).toMatch(/isn’t answering right now/);
    expect(play).toHaveBeenLastCalledWith('error');
    expect(s.get().layout.site).toBeUndefined();
  });
});

describe('Live uses only the saved home, never where this device is', () => {
  it('choosing Now and running the sun clock never asks for the device’s position', async () => {
    const getCurrentPosition = vi.fn();
    const watchPosition = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition, watchPosition } });
    const { s } = await hueStore(SITE);
    await render(s, () => createElement(TimeOfDayMenu, { view: null }));
    await act(async () => pill().click());
    await act(async () => rows()[0]!.click());
    s.setVisible(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    s.setVisible(false);
    expect(liveSelected(s.get())).toBe(true);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(watchPosition).not.toHaveBeenCalled();
  });
});
