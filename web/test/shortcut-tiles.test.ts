// The owner's buttons as tiles (src/ui/home/ShortcutTiles.tsx, AllSwitch.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { ShortcutTiles } from '../src/ui/home/ShortcutTiles';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { saveShortcut } from '../src/lib/prefs';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

async function booted() {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { on: true, brightness: 80 })]);
  const s = await bootStore(p);
  await s.prefs.load();
  await s.prefs.edit(saveShortcut({ id: 'a', name: 'Cosy', pinned: true, action: { type: 'set', groupId: 'r1', on: true, brightness: 40 } }));
  return s;
}
const tiles = (s: Awaited<ReturnType<typeof booted>>, where: 'home' | 'scenes') =>
  draw(createElement(StoreContext.Provider, { value: s }, createElement(ShortcutTiles, { where })));
const key = async (k: string) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });

it('on Home has All lamps, the pinned buttons and New button, and the number keys press them', async () => {
  const s = await booted();
  const run = vi.spyOn(s, 'runShortcut');
  const el = await tiles(s, 'home');
  expect([...el.querySelectorAll('.tile-name')].map((n) => n.textContent)).toEqual(['All lamps', 'Cosy', 'New button']);
  await key('1');
  expect(run).toHaveBeenCalledWith('a');
  await key('2');
  expect(run).toHaveBeenCalledTimes(1);
  const all = el.querySelector('[role="switch"]')!;
  expect(all.getAttribute('aria-checked')).toBe('true');
  await press(all);
  expect(undoNote()?.text).toBe('All lamps are off.');
});

it('leaves the number keys to a field that has the keyboard', async () => {
  const s = await booted();
  const run = vi.spyOn(s, 'runShortcut');
  await tiles(s, 'home');
  const input = document.body.appendChild(document.createElement('input'));
  input.focus();
  await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })); });
  input.remove();
  expect(run).not.toHaveBeenCalled();
});

it('on Scenes changes, orders and deletes them; a delete can be taken back', async () => {
  const s = await booted();
  const el = await tiles(s, 'scenes');
  await press(named(el, 'Change'));
  const own = [...el.querySelectorAll('.tile-edit')].map((t) => t.getAttribute('aria-label'));
  expect(own).toEqual(['Cosy', 'I’m leaving', 'I’m home']);
  const first = el.querySelector('.tile-edit')!;
  await press(named(first, 'Later'));
  expect(s.get().prefs.shortcuts.map((x) => x.name)).toEqual(['I’m leaving', 'Cosy', 'I’m home']);
  const cosy = el.querySelector('.tile-edit[aria-label="Cosy"]')!;
  await press(named(cosy, 'Delete'));
  expect(s.get().prefs.shortcuts.some((x) => x.id === 'a')).toBe(false);
  expect(undoNote()?.text).toBe('Button deleted.');
  await act(async () => undoNote()!.undo!());
  expect(s.get().prefs.shortcuts.some((x) => x.id === 'a')).toBe(true);
  // The two that are always there can't be deleted.
  expect(named(el.querySelector('.tile-edit[aria-label="I’m home"]')!, 'Delete').disabled).toBe(true);
});
