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

/** Any button in the document: the confirm dialog is drawn over the whole app, outside `el`. */
const button = (text: RegExp) => [...document.querySelectorAll('button')].find((b) => text.test(b.textContent ?? '') || text.test(b.getAttribute('aria-label') ?? ''));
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
    expect(parseCoordinate('', 90)).toEqual({ ok: false, error: 'Type the first number here, like 59.3293.' });
    expect(parseCoordinate('95', 90)).toEqual({ ok: false, error: 'The first number must be between -90 and 90.' });
    expect(parseCoordinate('-181', 180)).toEqual({ ok: false, error: 'The second number must be between -180 and 180.' });
    expect(parseCoordinate('59°19′N', 90).ok).toBe(false);
    expect(parseCoordinate('Main Street 1', 180).ok).toBe(false);
  });
  it('shows stored values without float noise', () => {
    expect(fmtCoord(59.3293)).toBe('59.3293');
    expect(fmtCoord(18.1)).toBe('18.1');
    expect(fmtCoord(-0.00001)).toBe('0');
  });
  it('explains every geolocation failure with what to do instead', () => {
    for (const c of [1, 2, 3, 'unsupported', 'insecure'] as const) expect(geolocationError(c)).toMatch(/search for your home’s address above/i);
    expect(geolocationError(1)).toContain('isn’t allowed to see where you are');
  });
});

describe('Settings → Sun and weather → where the home is', () => {
  it('asks for the device’s position only when tapped, and saves it (4 decimals)', async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({ coords: { latitude: 59.329323, longitude: 18.068581, accuracy: 24 } } as GeolocationPosition));
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    expect(el.textContent).toContain('Not set yet');
    expect(getCurrentPosition).not.toHaveBeenCalled();
    await act(async () => button(/I’m at home right now/)!.click());
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(s.get().layout.site).toEqual({ lat: 59.3293, lon: 18.0686, northDeg: 0 });
    expect(input('First number (latitude)').value).toBe('59.3293');
    expect(input('Second number (longitude)').value).toBe('18.0686');
    expect(el.textContent).toContain('Found you, to within about 20 m.');
  });

  it('refused or missing geolocation: clear text, nothing saved', async () => {
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: (_ok: PositionCallback, fail: PositionErrorCallback) => fail({ code: 1 } as GeolocationPositionError) } });
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    await act(async () => button(/I’m at home right now/)!.click());
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('isn’t allowed to see where you are');
    expect(s.get().layout.site).toBeUndefined();

    vi.stubGlobal('navigator', { ...navigator, geolocation: undefined });
    await act(async () => button(/I’m at home right now/)!.click());
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('can’t tell where you are');
  });

  it('typed coordinates are checked, then saved as one undoable edit', async () => {
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    const save = button(/Save location/)!;
    expect(save.disabled).toBe(true);
    await act(async () => { type(input('First number (latitude)'), '91'); type(input('Second number (longitude)'), '11.97456'); });
    await act(async () => save.click());
    expect(el.textContent).toContain('The first number must be between -90 and 90.');
    expect(s.get().layout.site).toBeUndefined();
    await act(async () => type(input('First number (latitude)'), '57.70887'));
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
    expect(el.textContent).toContain('Stockholm area');
    expect(el.textContent).toContain('North is at the bottom of your plan.');
    expect(el.textContent).toMatch(/Lumen keeps only two numbers for your home, never its address/);

    // One tap only asks, in a dialog: nothing is removed yet, and "Keep" (focused) leaves it all as it was.
    const dialog = () => document.querySelector('[role="alertdialog"]');
    await act(async () => button(/Forget where my home is/)!.click());
    expect(s.get().layout.site).toEqual(SITE);
    expect(dialog()!.textContent).toContain('The real sun and the north setting go with it');
    expect(document.activeElement).toBe(button(/^Keep$/));
    await act(async () => button(/^Keep$/)!.click());
    expect(s.get().layout.site).toEqual(SITE);
    expect(dialog()).toBeNull();

    // Escape is Keep too.
    await act(async () => button(/Forget where my home is/)!.click());
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(dialog()).toBeNull();
    expect(s.get().layout.site).toEqual(SITE);

    // Confirmed: removed, with an undo right there.
    await act(async () => button(/Forget where my home is/)!.click());
    await act(async () => button(/^Yes, forget where my home is$/)!.click());
    expect(s.get().layout.site).toBeUndefined();
    expect(el.textContent).toContain('Not set yet');
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Lumen forgot where your home is.');
    await act(async () => button(/^\s*Undo$/)!.click());
    expect(s.get().layout.site).toEqual(SITE);
    expect(el.textContent).toContain('59.3293, 18.0686');
    expect(el.textContent).not.toContain('Lumen forgot where your home is.');
  });

  it('this device’s location is only a small secondary button, never run by itself', async () => {
    const getCurrentPosition = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });
    const { s } = await hueStore(null);
    await render(s, () => createElement(LocationSettings));
    const device = button(/I’m at home right now — use this (phone|tablet|computer)’s location/)!;
    expect(device.className).toBe('btn small ghost');
    await act(async () => { s.setSite(SITE); });
    expect(button(/I’m at home right now/)!.className).toBe('btn small ghost');
    // The main action is the address search.
    expect(button(/^\s*Search$/)!.className).toBe('btn primary');
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it('"I’m at home right now" asks first when a home is saved, and can be undone', async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) => ok({ coords: { latitude: 48.8566, longitude: 2.3522, accuracy: 30 } } as GeolocationPosition));
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });
    const { s } = await hueStore(SITE);
    await render(s, () => createElement(LocationSettings));
    const dialog = () => document.querySelector('[role="alertdialog"]');

    // One tap only asks; keeping it changes nothing and never asks the device.
    await act(async () => button(/I’m at home right now/)!.click());
    expect(dialog()!.textContent).toContain('Move your home to where you are now?');
    expect(document.activeElement).toBe(button(/^Keep it where it is$/));
    await act(async () => button(/^Keep it where it is$/)!.click());
    expect(dialog()).toBeNull();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(s.get().layout.site).toEqual(SITE);

    // Yes: moved, with an Undo that puts the old place back.
    await act(async () => button(/I’m at home right now/)!.click());
    await act(async () => button(/^Yes, my home is here$/)!.click());
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(s.get().layout.site).toMatchObject({ lat: 48.8566, lon: 2.3522, northDeg: SITE.northDeg });
    expect(el.textContent).toContain('Paris area');
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Your home moved to here.');
    await act(async () => button(/^\s*Undo$/)!.click());
    expect(s.get().layout.site).toEqual(SITE);
    expect(el.textContent).toContain('Stockholm area');
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Your home is back where it was.');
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
    expect(location.pathname).toBe('/settings/sun');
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
