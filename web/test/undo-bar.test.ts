// The Undo bar (src/ui/UndoBar.tsx).
import { act, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StoreContext } from '../src/ui/context';
import { UNDO_MS, UndoBar } from '../src/ui/UndoBar';
import { awaitNote, noteUndo, resetUndoNoteForTests } from '../src/ui/undo-note';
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

it('makes up no words while a press is still on its way to its own', async () => {
  const s = await bootStore(new FakeHue());
  const el = await bar(s);
  let said = () => {};
  await act(async () => { said = awaitNote(); s.setRoomOn('r1', true); });
  expect(words(el)).toBeNull();
  await act(async () => { noteUndo('Living is on.'); said(); });
  expect(words(el)).toBe('Living is on.');
});

it('gives the bar, and Undo, to a lamp change made after a note that has its own way back', async () => {
  vi.useFakeTimers();
  const s = await bootStore(new FakeHue());
  const lamps = vi.spyOn(s, 'undoLamps');
  const back = vi.fn();
  const el = await bar(s);
  await act(async () => noteUndo('Button saved.', back));
  await act(async () => { vi.advanceTimersByTime(2000); s.setRoomOn('r1', true); });
  expect(words(el)).toBe('Lamps changed.');
  await press(named(el, 'Undo'));
  expect(lamps).toHaveBeenCalled();
  expect(back).not.toHaveBeenCalled();
});

it('stands at the top when it would otherwise lie on the control just pressed', async () => {
  const s = await bootStore(new FakeHue());
  const under = document.body.appendChild(document.createElement('button'));
  const box = (top: number) => ({ top, bottom: top + 48, left: 0, right: 300 }) as DOMRect;
  under.getBoundingClientRect = () => box(700);
  const real = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) { return this.classList.contains('undo-bar') ? box(710) : real.call(this); };
  try {
    const el = await bar(s);
    await act(async () => { under.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); noteUndo('Living is on.', () => {}); });
    expect(el.querySelector('.undo-wrap')!.hasAttribute('data-up')).toBe(true);
  } finally {
    Element.prototype.getBoundingClientRect = real;
    under.remove();
  }
});
