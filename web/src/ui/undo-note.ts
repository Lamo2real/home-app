/**
 * What the Undo bar says (docs/SHORTCUTS.md). Whoever changes something says it in plain words right after the store
 * call ("Living room is 40 % bright."), and the bar (ui/UndoBar.tsx) shows it. A change of lamps is taken back by the
 * store (`store.undoLamps`); anything else brings its own way back (`undo`), as a deleted button does.
 */
import { useSyncExternalStore } from 'react';

export type UndoNote = {
  text: string;
  /** Takes it back, when the store's own lamp undo does not. */
  undo?: () => void;
  /** When it was said: a lamp change after this (`lampUndo.at`) is a newer one. */
  at: number;
};

let note: UndoNote | null = null;
const listeners = new Set<() => void>();
const set = (next: UndoNote | null) => { note = next; tell(); };

export const noteUndo = (text: string, undo?: () => void) => set({ text, at: Date.now(), ...(undo ? { undo } : {}) });
/** Presses on their way whose words come once they are taken. */
let coming = 0;
const tell = () => { for (const f of listeners) f(); };
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
/** For such a press: until the returned function is called, the bar makes up no words of its own. */
export const awaitNote = (): (() => void) => {
  coming++;
  tell();
  return () => { coming--; tell(); };
};
export const useNoteComing = (): boolean => useSyncExternalStore(subscribe, () => coming > 0);
export const dropUndoNote = () => { if (note) set(null); };
export const undoNote = () => note;
export const useUndoNote = (): UndoNote | null => useSyncExternalStore(subscribe, undoNote);
export const resetUndoNoteForTests = () => { note = null; coming = 0; listeners.clear(); };
