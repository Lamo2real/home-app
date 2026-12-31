// A phone's Home held upright: one bar, and what it opens (src/ui/home/CalmBar.tsx).
import { createElement, createRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { CalmBar, type CalmBarProps } from '../src/ui/home/CalmBar';
import { resetUndoNoteForTests } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

async function bar(over: Partial<CalmBarProps> = {}) {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { on: true })]);
  const s = await bootStore(p);
  await s.prefs.load();
  const sayAt = createRef<HTMLElement>(), moreRef = createRef<HTMLButtonElement>();
  return draw(createElement(StoreContext.Provider, { value: s }, createElement(CalmBar, {
    visible: true, sayAt, moreRef, scene: null, scenes: () => createElement('button', { className: 'scene-chip' }, 'Reading'), view: null, outside: false, ...over,
  })));
}
const names = (el: Element, what: string) => [...el.querySelectorAll(what)].map((n) => n.textContent);

it('shows three keys and nothing else: Auto, the scene that is on, More', async () => {
  const el = await bar({ scene: 'Movie' });
  expect(names(el, '.calm-key')).toEqual(['Auto', 'Movie', 'More']);
  expect(el.querySelectorAll('button')).toHaveLength(3);
  expect(el.querySelector('.calm-auto')!.getAttribute('role')).toBe('switch');
});

it('the middle key opens every scene, All lamps and New button; Close puts them away', async () => {
  const el = await bar();
  await press(el.querySelector('.calm-scene')!);
  const sheet = el.querySelector('.calm-sheet')!;
  expect(sheet.getAttribute('aria-modal')).toBe('true');
  expect(names(sheet, '.scene-chip')).toEqual(['Reading']);
  expect(names(sheet, '.tile-name')).toEqual(['All lamps', 'New button']);
  await press(sheet.querySelector('[aria-label="Close"]')!);
  expect(el.querySelector('.calm-sheet')).toBeNull();
});

it('More has the ways to look, the time of day and Automatic; a row closes it and does its thing once', async () => {
  const onOutside = vi.fn(), onArrange = vi.fn(), onHome = vi.fn(), onTour = vi.fn();
  const el = await bar({ onOutside, onArrange, onHome, onTour });
  await press(el.querySelector('.calm-more')!);
  expect(names(el, '.calm-rows .tod-row-name')).toEqual(['Outside', 'All rooms', 'Move things', 'Tour', 'Automatic lamps', 'My day', 'Get the app']);
  expect(names(el, '.calm-tod')).toEqual(['Now', 'Sunrise', 'Afternoon', 'Sunset', 'Blue hour', 'Night']);
  await press(el.querySelector('.calm-rows .tod-row')!);
  expect(el.querySelector('.calm-sheet')).toBeNull();
  await vi.waitFor(() => expect(onOutside).toHaveBeenCalledTimes(1));
});

it('with no lamps there is no scene key, and More still opens', async () => {
  const el = await bar({ scenes: null });
  expect(names(el, '.calm-key')).toEqual(['Auto', 'More']);
});
