// A room's light, Keep this and a new button (src/ui/room/RoomSheet.tsx, KeepSheet.tsx, NewButton.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { NewButton } from '../src/ui/room/NewButton';
import { RoomSheet } from '../src/ui/room/RoomSheet';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { resetAskedForTests } from '../src/lib/buttons';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
  resetAskedForTests();
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

async function booted(lamps = [light('l1', { on: true, brightness: 80 }), light('l2', { on: true, brightness: 80 })]) {
  const p = new FakeHue();
  p.home = hueHome(lamps);
  const s = await bootStore(p);
  await s.prefs.load();
  return s;
}
type Booted = Awaited<ReturnType<typeof booted>>;
const of = (s: Booted, node: ReturnType<typeof createElement>) => draw(createElement(StoreContext.Provider, { value: s }, node));

it('sets the whole group with one press and says what it did', async () => {
  const s = await booted();
  const spy = vi.spyOn(s, 'setGroup');
  const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
  await press(named(el, /^Low/));
  expect(spy).toHaveBeenLastCalledWith('r1', { brightness: 40 }, { slide: false });
  expect(undoNote()?.text).toBe('Living is 40 % bright.');
  await press(named(el, /^Warm/));
  expect(spy).toHaveBeenLastCalledWith('r1', { kelvin: 2700 }, { slide: false });
  expect(undoNote()?.text).toBe('Living is 2700 K.');
});

it('greys out what these lamps can’t do, with the reason', async () => {
  const s = await booted([light('l1', { on: true, brightness: 50 })]);
  const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
  expect(named(el, 'Colour').disabled).toBe(true);
  expect(el.textContent).toContain('These lamps only do white.');
});

it('keeps the light as a button in two presses', async () => {
  const s = await booted();
  const el = await of(s, createElement(RoomSheet, { groupId: 'r1', variant: 'page' }));
  await press(named(el, /^Keep this/));
  expect(el.querySelector('input')!.value).toBe('Living 80 % 2730 K');
  await press(named(el, 'Save'));
  const made = s.get().prefs.shortcuts.at(-1)!;
  expect(made).toMatchObject({ pinned: true, action: { type: 'set', groupId: 'r1', on: true, brightness: 80 } });
  expect(undoNote()?.text).toBe('Button saved.');
  await act(async () => undoNote()!.undo!());
  expect(s.get().prefs.shortcuts.some((x) => x.id === made.id)).toBe(false);
});

it('starts a new button by asking which room', async () => {
  const s = await booted();
  const closed = vi.fn();
  await of(s, createElement(NewButton, { onClose: closed }));
  const sheet = document.querySelector('[role="dialog"]')!;
  expect(sheet.getAttribute('aria-label')).toBe('New button');
  expect(sheet.textContent).toContain('Which room?');
  await press(named(sheet, 'Living'));
  expect(sheet.textContent).toContain('Set the light, then press Keep this.');
  await press(named(sheet, /^Keep this/));
  await press(named(sheet, 'Save'));
  expect(closed).toHaveBeenCalled();
});
