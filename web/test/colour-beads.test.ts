// The colours with their names (src/ui/parts/ColourBeads.tsx).
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BEADS } from '../src/ui/look/words';
import { ColourBeads } from '../src/ui/parts/ColourBeads';
import { memoryStorage } from './fake-provider';
import { draw, named, press, undraw } from './react';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

it('eight colours with their names, the one shown marked, and back to white', async () => {
  const onPick = vi.fn(), onWhite = vi.fn();
  const el = await draw(createElement(ColourBeads, { value: BEADS[4]!.xy, onPick, onWhite }));
  expect([...el.querySelectorAll('.colour-bead')].map((b) => b.textContent)).toEqual(BEADS.map((b) => b.name));
  expect([...el.querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent)).toEqual(['Light blue']);
  await press(named(el, 'Red'));
  expect(onPick).toHaveBeenCalledWith(BEADS[0]!.xy);
  await press(named(el, 'Back to white'));
  expect(onWhite).toHaveBeenCalledWith(2700);
  expect(named(el, 'Any colour').getAttribute('aria-expanded')).toBe('false');
  await press(named(el, 'Any colour'));
  expect(named(el, 'Any colour').getAttribute('aria-expanded')).toBe('true');
});

it('greys out with the reason in words', async () => {
  const el = await draw(createElement(ColourBeads, { disabled: true, why: 'These lamps only do white.', onPick: vi.fn(), onWhite: vi.fn() }));
  expect([...el.querySelectorAll('button')].every((b) => b.disabled)).toBe(true);
  expect(el.querySelector('.light-why')!.textContent).toBe('These lamps only do white.');
});
