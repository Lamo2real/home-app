// One lamp with several bulbs, in its panel (src/ui/Inspector.tsx, src/ui/lamp/Bulbs.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HomeLayout, LightCommand } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { bulbsOf } from '../src/lib/bulbs';
import type { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { Inspector } from '../src/ui/Inspector';
import { LampsNote, useMissingLamps } from '../src/ui/LampsNote';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore, twoRooms } from './helpers';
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
  p.home = hueHome([light('l1', { name: 'Ceiling A', on: false, brightness: 30 }), light('l2', { name: 'Ceiling B', on: true, brightness: 60 }), light('l3', { name: 'Ceiling C' })]);
  // (A third lamp in the room: with these two alone the room's one command would say it, join-lamps.test.ts.)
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

it('a moving light reaches every bulb that has it, whichever bulb is open, and None stops them all', async () => {
  const p = new FakeHue();
  p.home = hueHome([
    light('l1', { name: 'Ceiling A', on: true, effects: ['no_effect', 'candle'] }),
    light('l2', { name: 'Ceiling B', on: true, effects: ['no_effect', 'candle', 'fire'], effectColour: true }),
    light('l3', { name: 'Ceiling C', on: true }),
  ]);
  const layout = structuredClone(demo) as unknown as HomeLayout;
  layout.fixtures = [{ ...layout.fixtures[0]!, hueLightId: 'l3', bulbs: ['l1', 'l2'] }];
  p.stored = layout;
  p.onSend = async (c) => { sent.push(...c); p.applyNow(c); return c.map((x) => ({ target: x.target, ok: true })); };
  store = await bootStore(p);
  el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(Inspector, { lightId: 'l3', onClose: () => {} })));
  const last = () => { const got = sent.splice(0).map((c) => [c.target.id, c.effect]); return got.sort(); };

  await tap('Moving light');
  sent.length = 0;
  await tap('Candle');
  expect(last()).toEqual([['l1', { name: 'candle' }], ['l2', { name: 'candle', speed: 0.5 }]]);
  await tap('Fireplace');
  expect(last()).toEqual([['l2', { name: 'fire', speed: 0.5 }]]);
  await tap('None');
  expect(last()).toEqual([['l1', { name: 'no_effect' }], ['l2', { name: 'no_effect' }]]);
});

it('a colour or a warmth for a moving light goes to the bulbs that run it and can take it, keeping their speed', async () => {
  const all = { dimming: true, ct: true, color: true }, effects = ['no_effect', 'candle'];
  const p = new FakeHue();
  p.home = hueHome([
    light('l1', { name: 'Plain', on: true, effects, effect: { name: 'candle' }, supports: all }),
    light('l2', { name: 'Colour', on: true, effects, effect: { name: 'candle', speed: 0.2 }, effectColour: true, supports: all }),
    light('l3', { name: 'White only', on: true, effects, effect: { name: 'candle', speed: 0.2 }, effectColour: true }),
    light('l4', { name: 'Still', on: true, effects, effectColour: true, supports: all }),
  ]);
  const layout = structuredClone(demo) as unknown as HomeLayout;
  layout.fixtures = [{ ...layout.fixtures[0]!, hueLightId: 'l1', bulbs: ['l2', 'l3', 'l4'] }];
  p.stored = layout;
  p.onSend = async (c) => { sent.push(...c); p.applyNow(c); return c.map((x) => ({ target: x.target, ok: true })); };
  store = await bootStore(p);
  el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(Inspector, { lightId: 'l1', onClose: () => {} })));
  const last = () => sent.splice(0).map((c) => [c.target.id, c.effect] as const).sort((a, b) => a[0].localeCompare(b[0]));

  await tap('Moving light');
  sent.length = 0;
  await press(named(el, 'Red'));
  await wait();
  expect(last()).toEqual([['l2', { name: 'candle', speed: 0.2, xy: { x: 0.68, y: 0.31 } }]]);
  await press(named(el, /2700 K$/));
  await wait();
  expect(last()).toEqual([['l2', { name: 'candle', speed: 0.2, mirek: 370 }], ['l3', { name: 'candle', speed: 0.2, mirek: 370 }]]);
});

it('says that a lamp is drawn in another room than Hue has it in, and moves it there with one press and one Undo', async () => {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { name: 'Desk lamp', on: true })]);
  p.home.rooms[0] = { ...p.home.rooms[0]!, name: 'Living room', archetype: 'living_room' };
  const layout = { ...structuredClone(demo), placeholder: false } as unknown as HomeLayout;
  const bath = layout.fixtures.find((f) => f.roomId === 'bath')!;
  layout.fixtures = [{ ...bath, id: 'mine', hueLightId: 'l1' }];
  p.stored = layout;
  store = await bootStore(p);
  const show = () => draw(createElement(StoreContext.Provider, { value: store }, createElement(Inspector, { lightId: 'l1', onClose: () => {} })));
  const words = 'This lamp is in the Bathroom here, but Hue has it in the Living room.';
  el = await show();
  expect(el.textContent).toContain(words);
  await tap('Move it to the Living room');
  expect(store.get().layout.fixtures[0]!.roomId).toBe('living');
  expect(undoNote()?.text).toBe('Desk lamp is in the Living room now.');
  expect(el.textContent).not.toContain('Hue has it in');
  await act(async () => undoNote()!.undo!());
  expect(store.get().layout.fixtures[0]).toEqual(layout.fixtures[0]);
  expect(el.textContent).toContain(words);

  // "It is right here" ends the question on this device, also after a reload.
  await tap('It is right here');
  expect(el.textContent).not.toContain('Hue has it in');
  await undraw();
  store.setVisible(false);
  store = await bootStore(p);
  el = await show();
  expect(el.textContent).not.toContain('Hue has it in');
});

it('a lamp whose Hue room is not on the plan is not guessed into one: the note offers to show where it is', async () => {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { archetype: 'table_shade' })]);
  p.home.rooms[0] = { ...p.home.rooms[0]!, name: 'Loft', archetype: 'other' };
  p.stored = { ...twoRooms(), version: 1, placeholder: false, fixtures: [] };
  store = await bootStore(p);
  const Note = () => createElement(LampsNote, { lamps: useMissingLamps(), className: '', testId: 'note' });
  el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(Note)));
  expect(store.get().layout.fixtures).toEqual([]);
  await tap('Show where');
  expect(store.get().lampForPlan).toEqual({ lightId: 'l1', kind: 'table_lamp' });
  expect(store.get().layout.fixtures).toEqual([]);
});
