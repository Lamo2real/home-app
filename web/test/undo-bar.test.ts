// The Undo bar (src/ui/UndoBar.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { UNDO_MS, UndoBar } from '../src/ui/UndoBar';
import { noteUndo, resetUndoNoteForTests } from '../src/ui/undo-note';
import { FakeHue, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  resetUndoNoteForTests();
});
afterEach(async () => { await undraw(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const bar = (s: Awaited<ReturnType<typeof bootStore>>) => draw(createElement(StoreContext.Provider, { value: s }, createElement(UndoBar)));
const words = (el: Element) => el.querySelector('.undo-words')?.textContent?.replace(/\u00a0/g, ' ') ?? null;

it('says the change, puts it back, and then says so with no key', async () => {
  const s = await bootStore(new FakeHue());
  const back = vi.fn();
  const el = await bar(s);
  expect(words(el)).toBeNull();
  await act(async () => noteUndo('Button deleted.', back));
  expect(words(el)).toBe('Button deleted.');
  await press(named(el, 'Undo'));
  expect(back).toHaveBeenCalled();
  expect(words(el)).toBe('Put back.');
  expect(el.querySelector('button')).toBeNull();
});

it('takes a change of lamps back through the store, and goes after ten seconds', async () => {
  const s = await bootStore(new FakeHue());
  const undo = vi.spyOn(s, 'undoLamps');
  const el = await bar(s);
  await act(async () => { s.setRoomOn('r1', true); noteUndo('Living is on.'); });
  expect(words(el)).toBe('Living is on.');
  await press(named(el, 'Undo'));
  expect(undo).toHaveBeenCalled();
  vi.useFakeTimers();
  await act(async () => { s.setRoomOn('r1', false); noteUndo('Living is off.'); });
  await act(async () => { vi.advanceTimersByTime(UNDO_MS + 100); });
  expect(words(el)).toBeNull();
});

it('speaks of a change nobody put into words', async () => {
  const s = await bootStore(new FakeHue());
  const el = await bar(s);
  await act(async () => { s.setRoomOn('r1', true); });
  expect(words(el)).toBe('Lamps changed.');
});
