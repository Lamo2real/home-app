// One lamp with several bulbs, in its panel (src/ui/Inspector.tsx, src/ui/lamp/Bulbs.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HomeLayout, LightCommand } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { bulbsOf } from '../src/lib/bulbs';
import type { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { Inspector } from '../src/ui/Inspector';
import { resetUndoNoteForTests } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

let store: Store, el: HTMLElement;
const sent: LightCommand[] = [];
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 300)); });
const tap = async (name: string) => { await press(named(el, name)); await wait(); };

beforeEach(() => {
  sent.length = 0;
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
});
afterEach(async () => { await undraw(); store.setVisible(false); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('adds a second bulb, and then both change together', async () => {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { name: 'Ceiling A', on: false, brightness: 30 }), light('l2', { name: 'Ceiling B', on: true, brightness: 60 })]);
  const layout = structuredClone(demo) as unknown as HomeLayout;
  const first = layout.fixtures[0]!;
  layout.fixtures = [{ ...first, hueLightId: 'l1' }];
  p.stored = layout;
  p.onSend = async (c) => { sent.push(...c); p.applyNow(c); return c.map((x) => ({ target: x.target, ok: true })); };
  store = await bootStore(p);
  el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(Inspector, { lightId: 'l1', onClose: () => {} })));
  expect(el.textContent).not.toContain('bulbs in this lamp. They change together.');

  await tap('Bulbs in this lamp');
  await tap('Ceiling B');
  expect(bulbsOf(store.get().layout.fixtures[0]!)).toEqual(['l1', 'l2']);
  await tap('Back');
  expect(el.textContent).toContain('2 bulbs in this lamp. They change together.');
  expect(el.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true');

  await tap('Bright 70 %');
  expect(sent.slice(-2).map((c) => [c.target.id, c.brightness]).sort()).toEqual([['l1', 70], ['l2', 70]]);
});
