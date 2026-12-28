// Room cards (src/ui/home/RoomCards.tsx): a tap turns a room on or off, the arrow keys dim it.
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { RoomCards } from '../src/ui/home/RoomCards';
import { listedGroups } from '../src/lib/groups';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { FakeHue, hueHome, light, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  resetUndoNoteForTests();
});
afterEach(async () => { await undraw(); vi.unstubAllGlobals(); });

it('turns a room on or off with a tap, dims it with the arrow keys, and opens it', async () => {
  const p = new FakeHue();
  p.home = hueHome([light('l1', { on: true, brightness: 50 })]);
  const s = await bootStore(p);
  const on = vi.spyOn(s, 'setRoomOn'), set = vi.spyOn(s, 'setGroup'), opened = vi.fn();
  const groups = listedGroups(s.get().home!, s.get().prefs).filter((g) => g.id === 'r1');
  const el = await draw(createElement(StoreContext.Provider, { value: s }, createElement(RoomCards, { groups, onOpen: opened })));
  const body = el.querySelector<HTMLButtonElement>('.room-card-body')!;
  expect(body.getAttribute('aria-label')).toBe('Living, 50 % bright');
  await act(async () => { body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
  expect(set).toHaveBeenLastCalledWith('r1', { on: true, brightness: 60 }, { slide: true });
  expect(undoNote()?.text).toBe('Living is 60 % bright.');
  await press(body);
  expect(on).toHaveBeenLastCalledWith('r1', false);
  expect(undoNote()?.text).toBe('Living is off.');
  await press(named(el, 'Open Living'));
  expect(opened).toHaveBeenCalledWith('r1');
});
