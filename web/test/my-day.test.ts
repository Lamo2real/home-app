/** Settings → My day (docs/DAYLIGHT.md "My day"): src/ui/settings/MyDay.tsx on a fake API. */
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DaylightSettings } from '../../shared/contract';
import { DEFAULT_CYCLE } from '../src/lib/cycle';
import { ProviderError } from '../src/providers/types';
import { StoreContext } from '../src/ui/context';
import { DaylightSettingsCard } from '../src/ui/settings/Daylight';
import { MyDay } from '../src/ui/settings/MyDay';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore, twoRooms } from './helpers';
import { draw, named, press, slide, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 13, 20, 0));
});
afterEach(async () => { await undraw(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); history.replaceState(null, '', '/'); });

async function screen(settings: Partial<DaylightSettings> = {}, what: typeof MyDay | typeof DaylightSettingsCard = MyDay, place = true) {
  const p = new FakeHue();
  p.home = hueHome([light('one'), light('two'), light('three')]);
  p.stored = { ...twoRooms(), placeholder: false, ...(place ? { site: { lat: 59.33, lon: 18.07, northDeg: 0 } } : {}) };
  p.daylight.settings = { ...p.daylight.settings, auto: true, lightIds: ['one', 'two'], ...settings };
  const s = await bootStore(p);
  const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(what)));
  return { p, el, cycle: () => p.daylight.settings.cycle };
}
const range = (el: Element, name: string) => {
  const label = [...el.querySelectorAll('label')].find((l) => l.textContent === name)!;
  return el.querySelector<HTMLInputElement>(`[id="${label.htmlFor}"]`)!;
};
const letGo = (input: Element) => act(async () => { input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
const toggle = (el: Element, name: string) => [...el.querySelectorAll('[role="switch"]')].find((b) => b.textContent!.includes(name))!;
const knob = (el: Element, name: string) => el.querySelector(`[role="slider"][aria-label="${name}"]`);
const key = (el: Element, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });

describe('My day', () => {
  it('opens at the part it is now, and shows the time and the light', async () => {
    const { el } = await screen();
    const parts = [...el.querySelectorAll('.day-part')];
    expect(parts.map((b) => b.querySelector('.day-part-word')!.textContent)).toEqual(['Morning', 'Day', 'Evening', 'Night']);
    expect(parts.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false']);
    expect(parts[2]!.textContent).toContain('Now');
    expect(el.querySelector('.day-middle')!.textContent).toBe('20:00Evening70 %, warm white');
    expect(knob(el, 'Morning starts')!.getAttribute('aria-valuetext')).toBe('06:30');
    expect(knob(el, 'Lamps go off')).toBeNull();
  });

  it('a slider shows at once and saves a whole cycle once, when it is let go', async () => {
    const { el, p, cycle } = await screen();
    const strong = range(el, 'How strong');
    await slide(strong, 40);
    await slide(strong, 35);
    expect(el.querySelector('.day-middle')!.textContent).toContain('35 %');
    expect(p.calls.saveDaylight).toBeUndefined();
    await letGo(strong);
    expect(p.calls.saveDaylight).toBe(1);
    expect(cycle()).toEqual({ ...DEFAULT_CYCLE, parts: { ...DEFAULT_CYCLE.parts, evening: { brightness: 35, mirek: 370 } } });
  });

  it('one lamp gets its own light, and gives it back', async () => {
    const { el, cycle } = await screen();
    await press(named(el, /^For all lamps/));
    expect([...el.querySelectorAll('.day-lamp')].map((b) => b.textContent)).toHaveLength(3); // all lamps, and the two that are picked
    await press(el.querySelectorAll('.day-lamp')[1]!);
    const warm = range(el, 'How warm');
    await slide(warm, 480);
    await letGo(warm);
    expect(cycle()!.lamps).toEqual({ one: { evening: { brightness: 70, mirek: 480 } } });
    expect(cycle()!.parts).toEqual(DEFAULT_CYCLE.parts);
    expect(el.textContent).toContain('Own light: Evening');
    await press(named(el, 'Same as the others'));
    expect(cycle()!.lamps).toBeUndefined();
  });

  it('the off time is off at first, can be changed, and goes away again', async () => {
    const { el, cycle } = await screen();
    const off = () => toggle(el, 'Turn lamps off by themselves');
    expect(off().getAttribute('aria-checked')).toBe('false');
    await press(off());
    expect(cycle()!.offAt).toBe('23:00');
    expect(el.textContent).toContain('At 23:00 the lamps go off. You turn them on yourself.');
    const k = knob(el, 'Lamps go off')!;
    await key(k, 'ArrowRight');
    await key(k, 'PageUp');
    expect(k.getAttribute('aria-valuetext')).toBe('00:05');
    await press(off());
    expect(cycle()!.offAt).toBeNull();
    expect(knob(el, 'Lamps go off')).toBeNull();
  });

  it('a time moves by keyboard and stops at its limit; leaving the screen saves it', async () => {
    const { el, cycle } = await screen();
    const night = knob(el, 'Night starts')!;
    await key(night, 'ArrowLeft');
    expect(night.getAttribute('aria-valuetext')).toBe('22:25');
    for (let i = 0; i < 20; i++) await key(night, 'PageDown');
    expect(night.getAttribute('aria-valuetext')).toBe('10:30');
    await undraw();
    await vi.waitFor(() => expect(cycle()?.nightAt).toBe('10:30'));
  });

  it('starts over, and the old day can come back', async () => {
    const mine = { ...DEFAULT_CYCLE, nightAt: '21:00' };
    const { el, cycle } = await screen({ cycle: mine });
    await press(named(el, 'Start over with Lumen’s day'));
    expect(cycle()).toBeNull();
    await press(named(el, 'Get my day back'));
    expect(cycle()).toEqual(mine);
  });

  it('a save that fails says so and shows what was there', async () => {
    const { el, p } = await screen();
    vi.spyOn(p, 'saveDaylight').mockRejectedValue(new ProviderError('network', 'No.'));
    await press(toggle(el, 'Dimmer when the sun fills the room'));
    expect(el.querySelector('[role="alert"]')!.textContent).toBe("Couldn't save that. Check your internet and try again.");
    expect(toggle(el, 'Dimmer when the sun fills the room').getAttribute('aria-checked')).toBe('true');
  });

  it('Automatic off: one key turns it on, or goes to pick lamps first', async () => {
    const { el, p } = await screen({ auto: false });
    await press(named(el, 'Turn on Automatic'));
    expect(p.daylight.settings).toMatchObject({ auto: true, lightIds: ['one', 'two'] });
    expect(el.querySelector('.day-say')).toBeNull();
    await undraw();
    const none = await screen({ auto: false, lightIds: null });
    expect(none.el.textContent).toContain('No lamp is picked yet');
    await press(named(none.el, 'Turn on Automatic'));
    expect(location.pathname).toBe('/settings/sun');
    expect(none.p.calls.saveDaylight).toBeUndefined();
  });

  it('no place: says so, and the light can still be chosen', async () => {
    const { el, cycle } = await screen({}, MyDay, false);
    expect(el.querySelector('.day-say')!.textContent).toContain('Set where your home is');
    expect(el.querySelector('.day-sun')).toBeNull();
    const strong = range(el, 'How strong');
    await slide(strong, 20);
    await letGo(strong);
    expect(cycle()!.parts.evening.brightness).toBe(20);
  });
});

describe('the Automatic lamps card', () => {
  it('has the way to My day; with a day of your own there is no second "How bright"', async () => {
    const { el } = await screen({ cycle: { ...DEFAULT_CYCLE, offAt: '23:15' } }, DaylightSettingsCard);
    expect(el.textContent).not.toContain('How bright when it is dark?');
    expect(el.textContent).not.toContain('never turns a lamp off');
    expect(el.textContent).toContain('A lamp you turn off stays off. Turn it on and it gets the light for that time. At 23:15 the lamps go off by themselves.');
    expect(el.textContent).toContain('A lamp you turned off yourself stays off.');
    await press(named(el, /^My day/));
    expect(location.pathname).toBe('/settings/day');
    await undraw();
    expect((await screen({}, DaylightSettingsCard)).el.textContent).toContain('How bright when it is dark?');
  });
});
