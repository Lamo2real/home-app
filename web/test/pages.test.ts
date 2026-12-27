import { createElement } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError } from '../src/providers/types';
import { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { RoomsPage, ScenesPage } from '../src/ui/Pages';
import { lampTruth } from '../src/ui/Inspector';
import { SettingsPage } from '../src/ui/settings/SettingsPage';
import { FakeHue, hueHome } from './fake-provider';
import { bootStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let el: HTMLElement;

async function render(store: Store, page: () => ReturnType<typeof createElement>) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => { root!.render(createElement(StoreContext.Provider, { value: store }, page())); });
}

const buttons = (label: RegExp) => [...el.querySelectorAll('button')].filter((b) => label.test(b.textContent ?? '') || label.test(b.getAttribute('aria-label') ?? ''));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/');
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  el?.remove();
  vi.unstubAllGlobals();
});

describe('Rooms page (finding 25)', () => {
  it('unlinked: points to Settings instead of loading forever', async () => {
    const p = new FakeHue();
    p.linked = false;
    await render(await bootStore(p), () => createElement(RoomsPage));
    expect(el.textContent).toContain('Connect your Hue Bridge');
    expect(el.textContent).not.toContain('Loading your lights');
    expect(buttons(/All off/)).toHaveLength(0);
    await act(async () => buttons(/Open Settings/)[0]!.click());
    expect(location.pathname).toBe('/settings/lights');
  });

  it('linked with an empty bridge: says what to do', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    await render(await bootStore(p), () => createElement(RoomsPage));
    expect(el.textContent).toContain('No rooms or lamps on your bridge yet');
  });

  it('with lamps: shows the rooms', async () => {
    await render(await bootStore(new FakeHue()), () => createElement(RoomsPage));
    expect(el.textContent).toContain('Living');
    expect(el.textContent).toContain('0 of 2 lights on');
  });
});

describe('Scenes page (findings 26, 15)', () => {
  it('no lamps: explains, and every scene card and Save current is disabled', async () => {
    const p = new FakeHue();
    p.home = hueHome([]);
    await render(await bootStore(p), () => createElement(ScenesPage));
    expect(el.textContent).toContain('No rooms or lamps on your bridge yet');
    const cards = [...el.querySelectorAll<HTMLButtonElement>('button.scene-card:not(.idea-card)')];
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((b) => b.disabled)).toBe(true);
    expect(buttons(/Save how the lights are now/)[0]!.disabled).toBe(true);
  });

  it('the scenes that work with one tap come first, the ideas to add last, each with a raised key', async () => {
    await render(await bootStore(new FakeHue()), () => createElement(ScenesPage));
    const titles = [...el.querySelectorAll('.section-title')].map((e) => e.textContent);
    expect(titles.slice(0, 2)).toEqual(['My buttons', 'Ready-made']); // both are one press (docs/SHORTCUTS.md)
    expect(titles.at(-1)).toBe('Ideas');
    const adds = [...el.querySelectorAll('.idea-card .idea-add')];
    expect(adds.length).toBeGreaterThan(4);
    expect(adds.every((e) => e.classList.contains('btn'))).toBe(true);
    expect(el.querySelectorAll('.photo-off').length).toBe(1);
  });

  it('unlinked: points to Settings and hides the Hue scenes section', async () => {
    const p = new FakeHue();
    p.linked = false;
    await render(await bootStore(p), () => createElement(ScenesPage));
    expect(el.textContent).toContain('Connect your Hue Bridge');
    expect(el.textContent).not.toContain('From the Hue app');
    expect(el.textContent).not.toContain('No Hue scenes');
  });

  it('a failed save keeps the naming form open and shows why', async () => {
    const p = new FakeHue();
    p.onSaveScene = () => Promise.reject(new ProviderError('network', 'No connection.'));
    const s = await bootStore(p);
    await render(s, () => createElement(ScenesPage));
    await act(async () => buttons(/Save how the lights are now/)[0]!.click());
    const input = el.querySelector<HTMLInputElement>('input[aria-label="Scene name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Cosy');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(el.querySelector('form')).not.toBeNull();
    expect(s.get().message).toBe('No connection.');
    p.onSaveScene = null;
    await act(async () => el.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(el.querySelector('form')).toBeNull();
    expect(s.get().customScenes.map((x) => x.name)).toEqual(['Cosy']);
  });
});

describe('Scenes page: deleting a saved mode asks first', () => {
  const anyButton = (label: RegExp) => [...document.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));
  // Delete lives in the mode editor, opened from the card's More key.
  const openDelete = async () => {
    await act(async () => buttons(/^More for Cozy$/)[0]!.click());
    // inside the More plate: the page's "My buttons" has a Change key of its own.
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent!.trim() === 'Change')!.click());
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Delete Cozy')!.click());
  };

  async function withCozy() {
    const p = new FakeHue();
    const s = await bootStore(p);
    expect(await s.saveCustomScene(s.captureScene('Cozy', null))).toBe(true);
    await render(s, () => createElement(ScenesPage));
    return { p, s };
  }

  it('Cancel keeps the scene; Delete removes it', async () => {
    const { p, s } = await withCozy();
    await openDelete();
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Delete the scene “Cozy”?');
    expect(dialog.textContent).toContain('You can\'t get it back.');
    expect(p.calls.deleteScene ?? 0).toBe(0);
    await act(async () => anyButton(/^Cancel$/)!.click());
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(s.get().customScenes.map((x) => x.name)).toEqual(['Cozy']);

    expect(document.querySelector('[role="dialog"]')).not.toBeNull(); // the editor stays open behind
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Delete Cozy')!.click());
    await act(async () => anyButton(/^Delete$/)!.click());
    expect(p.calls.deleteScene).toBe(1);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(s.get().customScenes).toEqual([]);
  });

  it('a failed delete keeps the dialog open and says so', async () => {
    const { p, s } = await withCozy();
    p.onDeleteScene = () => Promise.reject(new ProviderError('network', 'No connection.'));
    await openDelete();
    await act(async () => anyButton(/^Delete$/)!.click());
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain('try again');
    expect(s.get().customScenes.map((x) => x.name)).toEqual(['Cozy']);
    await act(async () => anyButton(/^Cancel$/)!.click());
  });
});

describe('The scene card (docs/MODES.md "The editor")', () => {
  const dialog = () => document.querySelector('[role="dialog"]');
  const question = () => document.querySelector('[role="alertdialog"]');
  const press = (b: Element | null | undefined) => act(async () => (b as HTMLElement).click());
  const named = (name: string) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === name);
  const escape = () => act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  const beside = () => act(async () => { document.querySelector('.mode-backdrop')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
  const nameIt = (name: string) => act(async () => {
    const input = document.querySelector<HTMLInputElement>('.mode-name')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const open = async () => {
    await render(await bootStore(new FakeHue()), () => createElement(ScenesPage));
    await press(buttons(/New scene/)[0]);
  };

  it('nothing changed: Escape, the X and a press beside it close it at once', async () => {
    await open();
    for (const close of [escape, beside, () => press(named('Close'))]) {
      if (!dialog()) await press(buttons(/New scene/)[0]);
      expect(dialog()).not.toBeNull();
      await close();
      expect(question()).toBeNull();
      expect(dialog()).toBeNull();
    }
  });

  it('something changed: a press beside it does nothing, Escape and the X ask, and going back keeps the work', async () => {
    await open();
    await nameIt('Pizza time');
    await beside();
    expect([!!dialog(), !!question()]).toEqual([true, false]);
    for (const close of [escape, () => press(named('Close'))]) {
      await close();
      expect(question()!.textContent).toContain('Throw this scene away?');
      await press(named('Go back to my scene'));
      expect(question()).toBeNull();
      expect(document.querySelector<HTMLInputElement>('.mode-name')!.value).toBe('Pizza time');
    }
    // Escape on the question is the safe answer: back to the scene.
    await escape();
    await escape();
    expect([!!dialog(), !!question()]).toEqual([true, false]);
    await escape();
    await press(named('Yes, throw it away'));
    expect([dialog(), question()]).toEqual([null, null]);
  });

  it('warmth is a word between a candle and a snowflake; the exact kelvin is behind Details', async () => {
    await open();
    const card = dialog()!;
    expect(card.textContent).toContain('Warm white');
    expect(card.textContent).not.toMatch(/\d K\b|Kelvin/);
    expect(card.querySelector('.warm-row')!.querySelectorAll('.warm-end')).toHaveLength(2);
    expect(card.querySelector('input[aria-label="Every lamp: warmth"]')!.getAttribute('aria-valuetext')).toBe('Warm white');
    const field = () => [...card.querySelectorAll('label')].find((l) => l.textContent!.includes('Exact warmth'));
    expect(field()).toBeUndefined();
    await press(named('Every lamp: details'));
    expect(field()).toBeDefined();
    await press(named('Every lamp: details'));
    expect(field()).toBeUndefined();
  });
});

describe('Switches and lamp panel say plain things (screen readers)', () => {
  it('room and lamp switches are named, not "X off" for something that is on', async () => {
    const s = await bootStore(new FakeHue());
    await render(s, () => createElement(RoomsPage));
    const switches = [...el.querySelectorAll('[role="switch"]')];
    expect(switches.length).toBeGreaterThan(0);
    for (const sw of switches) expect(sw.getAttribute('aria-label')).not.toMatch(/ (on|off)$/);
    expect(switches.map((x) => x.getAttribute('aria-label'))).toContain('Living');
  });

  it('says where the lamp state comes from in plain words', () => {
    expect(lampTruth(true, true)).toBe('Pretend lamp (demo)');
    expect(lampTruth(false, true)).toBe('The lamp says it’s done');
    expect(lampTruth(false, false)).toBe('Lumen can’t reach this lamp. Is it switched on at the wall?');
  });
});

describe('Settings page (findings 9, 27, 30)', () => {
  /** Buttons anywhere in the document: the confirm dialog is drawn over the whole app. */
  const anyButton = (label: RegExp) => [...document.querySelectorAll('button')].find((b) => label.test(b.textContent ?? ''));

  it('back from Philips: tidies the URL without booting a second time', async () => {
    history.replaceState(null, '', '/settings/lights?hue=linked');
    const p = new FakeHue();
    const s = await bootStore(p); // main.tsx's boot on this load
    await render(s, () => createElement(SettingsPage, { screen: 'lights' }));
    expect(location.search).toBe('');
    expect(location.pathname).toBe('/settings/lights');
    expect(p.calls.me).toBe(1);
    expect(p.calls.fetchHome).toBe(1);
  });

  it('a failed disconnect shows the error and lets the owner try again', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { reload, search: '', pathname: '/settings/lights' });
    const p = new FakeHue();
    p.onUnlink = () => Promise.reject(new ProviderError('hue_unavailable', 'Your Hue Bridge isn’t answering.', 502));
    await render(await bootStore(p), () => createElement(SettingsPage, { screen: 'lights' }));
    // Disconnecting asks first: nothing happens until the red button is pressed.
    await act(async () => buttons(/Disconnect my lights/)[0]!.click());
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(p.calls.unlinkHue ?? 0).toBe(0);
    const yes = anyButton(/Yes, disconnect my lights/)! as HTMLButtonElement;
    await act(async () => yes.click());
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain('Your Hue Bridge isn’t answering.');
    expect(document.querySelector('[role="alertdialog"]')!.textContent).toContain('try again');
    expect(yes.disabled).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    p.onUnlink = null;
    await act(async () => yes.click());
    expect(reload).toHaveBeenCalledOnce();
  });
});
