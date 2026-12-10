import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout, Site } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { liveView } from '../src/state/live';
import { Store } from '../src/state/store';
import { StoreContext, useApp } from '../src/ui/context';
import { fmtCoord, geolocationError, LocationSettings, parseCoordinate } from '../src/ui/LocationSettings';
import { bearingFrom, NorthCompass } from '../src/ui/plan/NorthCompass';
import { LivePrompt, SkyReadout } from '../src/ui/SkyReadout';
import { FakeHue } from './fake-provider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SITE: Site = { lat: 59.3293, lon: 18.0686, northDeg: 180 };
let root: Root | null = null;
let el: HTMLElement;

async function render(store: Store, node: () => ReturnType<typeof createElement>) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(createElement(StoreContext.Provider, { value: store }, node())); });
}

async function hueStore(site: Site | null) {
  const p = new FakeHue();
  p.stored = { ...(structuredClone(demoLayout) as HomeLayout), version: 1, placeholder: false, ...(site ? { site } : {}) };
  const s = new Store(p);
  s.setVisible(false);
  await s.boot();
  return { s, p };
}

/** The compass as the Plan renders it: with the store's current layout. */
function Compass({ store }: { store: Store }) {
  const layout = useApp((x) => x.layout);
  return createElement(NorthCompass, { store, layout });
}

/** Lets the store fetch the weather once (as the app does while visible), then stops its clocks. */
async function withSky(s: Store) {
  s.setVisible(true);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  s.setVisible(false);
}

const button = (text: RegExp) => [...el.querySelectorAll('button')].find((b) => text.test(b.textContent ?? '') || text.test(b.getAttribute('aria-label') ?? ''));
const input = (label: string) => {
  const l = [...el.querySelectorAll('label')].find((x) => x.textContent === label)!;
  return document.getElementById(l.htmlFor) as HTMLInputElement;
};
/** Types into a React-controlled input. */
function type(i: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(i, value);
  i.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => { history.replaceState(null, '', '/settings'); });
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  el?.remove();
  vi.unstubAllGlobals();
});

describe('coordinates typed by hand', () => {
  it('reads decimal degrees, with a point or a comma', () => {
    expect(parseCoordinate('59.3293', 90)).toEqual({ ok: true, value: 59.3293 });
    expect(parseCoordinate(' 57,7089 ', 90)).toEqual({ ok: true, value: 57.7089 });
    expect(parseCoordinate('−33.87', 90)).toEqual({ ok: true, value: -33.87 });
    expect(parseCoordinate('151.2093°', 180)).toEqual({ ok: true, value: 151.2093 });
  });
  it('says why it can’t use the rest', () => {
    expect(parseCoordinate('', 90)).toEqual({ ok: false, error: 'Enter the latitude.' });
    expect(parseCoordinate('95', 90)).toEqual({ ok: false, error: 'Latitude is between -90 and 90.' });
    expect(parseCoordinate('-181', 180)).toEqual({ ok: false, error: 'Longitude is between -180 and 180.' });
    expect(parseCoordinate('59°19′N', 90).ok).toBe(false);
    expect(parseCoordinate('Main Street 1', 180).ok).toBe(false);
  });
  it('shows stored values without float noise', () => {
    expect(fmtCoord(59.3293)).toBe('59.3293');
    expect(fmtCoord(18.1)).toBe('18.1');
    expect(fmtCoord(-0.00001)).toBe('0');
  });
  it('explains every geolocation failure with what to do instead', () => {
    for (const c of [1, 2, 3, 'unsupported', 'insecure'] as const) expect(geolocationError(c)).toMatch(/type the latitude and longitude/i);
    expect(geolocationError(1)).toContain('turned off');
  });
});

describe('Settings → Location', () => {
  it('asks for the device’s position only when tapped, and saves it (4 decimals)', async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({ coords: { latitude: 59.329323, longitude: 18.068581, accuracy: 24 } } as GeolocationPosition));
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    expect(el.textContent).toContain('Not set yet');
    expect(getCurrentPosition).not.toHaveBeenCalled();
    await act(async () => button(/Use this device/)!.click());
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(s.get().layout.site).toEqual({ lat: 59.3293, lon: 18.0686, northDeg: 0 });
    expect(input('Latitude').value).toBe('59.3293');
    expect(input('Longitude').value).toBe('18.0686');
    expect(el.textContent).toContain('Set from this device, to within about 20 m.');
  });

  it('refused or missing geolocation: clear text, nothing saved', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError) } });
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    await act(async () => button(/Use this device/)!.click());
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Location access is turned off');
    expect(s.get().layout.site).toBeUndefined();

    vi.stubGlobal('navigator', { ...navigator, geolocation: undefined });
    await act(async () => button(/Use this device/)!.click());
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('can’t share its location');
  });

  it('typed coordinates are checked, then saved as one undoable edit', async () => {
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    const save = button(/Save location/)!;
    expect(save.disabled).toBe(true);
    await act(async () => { type(input('Latitude'), '91'); type(input('Longitude'), '11.97456'); });
    await act(async () => save.click());
    expect(el.textContent).toContain('Latitude is between -90 and 90.');
    expect(s.get().layout.site).toBeUndefined();
    await act(async () => type(input('Latitude'), '57.70887'));
    await act(async () => button(/Save location/)!.click());
    expect(s.get().layout.site).toEqual({ lat: 57.7089, lon: 11.9746, northDeg: 0 });
    expect(el.textContent).toContain('57.7089, 11.9746');
    await act(async () => { s.undoLayout(); });
    expect(s.get().layout.site).toBeUndefined();
  });

  it('shows the current site and north; removing it asks first, and can be undone', async () => {
    const { s } = await hueStore(SITE);
    await render(s, () => createElement(LocationSettings));
    expect(el.textContent).toContain('59.3293, 18.0686');
    expect(el.textContent).toContain('North 180° from the top of the plan');
    expect(el.textContent).toMatch(/No street address is used or sent/);

    // One tap only asks: nothing is removed yet, and "Keep" leaves it all as it was.
    await act(async () => button(/Remove location/)!.click());
    expect(s.get().layout.site).toEqual(SITE);
    expect(el.textContent).toContain('Live and the north setting go with it');
    await act(async () => button(/^Keep$/)!.click());
    expect(s.get().layout.site).toEqual(SITE);
    expect(el.textContent).not.toContain('Live and the north setting go with it');

    // Confirmed: removed, with an undo right there.
    await act(async () => button(/Remove location/)!.click());
    await act(async () => button(/^\s*Remove$/)!.click());
    expect(s.get().layout.site).toBeUndefined();
    expect(el.textContent).toContain('Not set yet');
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Location removed.');
    await act(async () => button(/^\s*Undo$/)!.click());
    expect(s.get().layout.site).toEqual(SITE);
    expect(el.textContent).toContain('59.3293, 18.0686');
    expect(el.textContent).not.toContain('Location removed.');
  });

  it('with a location saved, this device’s location is a plain "Replace…" button, not the main action', async () => {
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    expect(button(/Use this device’s location/)!.className).toBe('btn primary');
    await act(async () => { s.setSite(SITE); });
    const replace = button(/Replace with this device’s location/)!;
    expect(replace.className).toBe('btn');
    expect(button(/Use this device’s location/)).toBeUndefined();
  });
});

describe('Live readout', () => {
  it('chip says what the sky does; the card has the detail', async () => {
    const { s } = await hueStore(SITE);
    await withSky(s);
    expect(s.get().sky).not.toBeNull();
    const v = liveView(SITE, s.get().sky, new Date('2026-06-21T11:00:00Z'));
    await render(s, () => createElement(SkyReadout, { view: v }));
    const chip = el.querySelector<HTMLButtonElement>('.sky-chip')!;
    expect(chip.textContent).toBe(v.summary);
    expect(chip.dataset.sun).toBe('direct');
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    await act(async () => chip.click());
    const card = el.querySelector('[role="dialog"]')!;
    for (const t of ['Sunrise', 'Sunset', 'Cloud cover', 'Direct sun', 'Diffuse light', 'Weather updated']) expect(card.textContent).toContain(t);
    expect(card.textContent).toContain('600 W/m²');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('weather unavailable: says so and offers to try again', async () => {
    const { s, p } = await hueStore(SITE);
    await withSky(s);
    p.onSky = () => Promise.reject(new Error('down'));
    s.setVisible(true);
    s.refreshSky();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(s.get().skyStatus).toBe('unavailable');
    const v = liveView(SITE, s.get().sky, new Date('2026-06-21T11:00:00Z'));
    await render(s, () => createElement(SkyReadout, { view: v }));
    await act(async () => el.querySelector<HTMLButtonElement>('.sky-chip')!.click());
    expect(el.textContent).toContain('Couldn’t refresh the weather');
    p.onSky = null;
    await act(async () => { button(/Try again/)!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(s.get().skyStatus).toBe('ok');
    s.setVisible(false);
  });

  it('no location: one line linking to Settings', async () => {
    const { s } = await hueStore(null);
    history.replaceState(null, '', '/');
    await render(s, () => createElement(LivePrompt));
    expect(el.textContent).toContain('Live needs to know where the home is.');
    await act(async () => button(/Set the location in Settings/)!.click());
    expect(location.pathname).toBe('/settings');
  });
});

describe('Plan: north compass', () => {
  it('bearing from the dial centre, clockwise from up', () => {
    expect(bearingFrom(0, 0, 0, -10)).toBe(0);
    expect(bearingFrom(0, 0, 10, 0)).toBe(90);
    expect(bearingFrom(0, 0, 0, 10)).toBe(180);
    expect(bearingFrom(0, 0, -10, 0)).toBe(270);
    expect(bearingFrom(0, 0, 1, 1)).toBeNull(); // too close to mean anything
  });

  it('arrow keys turn north (Shift 15°), a burst is one undo step', async () => {
    const { s } = await hueStore({ ...SITE, northDeg: 0 });
    await render(s, () => createElement(Compass, { store: s }));
    const dial = el.querySelector<HTMLElement>('[role="slider"]')!;
    expect(dial.getAttribute('aria-valuenow')).toBe('0');
    const press = (key: string, shiftKey = false) => act(async () => { dial.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true })); });
    await press('ArrowLeft');
    expect(s.get().layout.site!.northDeg).toBe(359);
    await press('ArrowRight', true);
    expect(s.get().layout.site!.northDeg).toBe(14);
    await act(async () => { s.undoLayout(); });
    expect(s.get().layout.site!.northDeg).toBe(0);
  });

  it('without a site it rests and says why', async () => {
    const { s } = await hueStore(null);
    await render(s, () => createElement(Compass, { store: s }));
    const dial = el.querySelector<HTMLElement>('[role="slider"]')!;
    expect(dial.getAttribute('aria-disabled')).toBe('true');
    expect(dial.getAttribute('aria-valuetext')).toContain('Settings');
    await act(async () => { dial.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    expect(s.get().layout.site).toBeUndefined();
  });
});
