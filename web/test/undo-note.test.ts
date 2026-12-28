// What the Undo bar is told (src/ui/undo-note.ts).
import { afterEach, expect, it, vi } from 'vitest';
import { dropUndoNote, noteUndo, resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';

afterEach(() => { resetUndoNoteForTests(); vi.useRealTimers(); });

it('keeps the last thing said, when, and its own way back', () => {
  vi.useFakeTimers({ now: 1000 });
  expect(undoNote()).toBeNull();
  noteUndo('All lamps are off.');
  expect(undoNote()).toEqual({ text: 'All lamps are off.', at: 1000 });
  const back = vi.fn();
  vi.setSystemTime(2000);
  noteUndo('Button deleted.', back);
  expect(undoNote()).toEqual({ text: 'Button deleted.', at: 2000, undo: back });
  dropUndoNote();
  expect(undoNote()).toBeNull();
});
