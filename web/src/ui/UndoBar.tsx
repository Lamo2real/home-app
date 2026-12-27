/**
 * "Undo" after a change (docs/SHORTCUTS.md "Undo"): the words from `useUndoNote()` (ui/undo-note.ts) and the store's lamp
 * undo (`AppState.lampUndo`, `store.undoLamps()`, `store.forgetUndo()`). Mounted once, by the Shell. It stays until the
 * next change, another tab, or ten seconds; it waits behind a message.
 */
import { Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useWalkingNow } from '../lib/activity';
import { useApp, useAppStore } from './context';
import { dropUndoNote, useUndoNote } from './undo-note';

/** How long it stays. */
export const UNDO_MS = 10_000;

export function UndoBar() {
  const store = useAppStore();
  const note = useUndoNote();
  const lampUndo = useApp((s) => s.lampUndo);
  const message = useApp((s) => !!s.message);
  const walking = useWalkingNow();
  /** After Undo: what it says, with no key, for a moment. */
  const [back, setBack] = useState<number | null>(null);
  // A lamp change nobody put into words is newer than what was said before it.
  const unsaid = !!lampUndo && (!note || (!note.undo && lampUndo.at > note.at + 50));
  const words = unsaid ? 'Lamps changed.' : note?.text ?? null;
  const canUndo = !!note?.undo || !!lampUndo;
  const shown = back ? 'Put back.' : words && canUndo ? words : null;
  const since = back ?? Math.max(note?.at ?? 0, lampUndo?.at ?? 0);

  const forget = () => { setBack(null); dropUndoNote(); store.forgetUndo(); };
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(forget, back ? 2500 : UNDO_MS);
    return () => clearTimeout(t);
  }, [since, shown]);
  // A newer change takes over from "Put back.".
  useEffect(() => { if (back && (note || lampUndo)) setBack(null); }, [note, lampUndo]);
  // Another tab: gone.
  useEffect(() => {
    const tabNow = () => location.pathname.split('/')[1];
    let tab = tabNow();
    const moved = () => { const next = tabNow(); if (next !== tab) { tab = next; forget(); } };
    window.addEventListener('popstate', moved);
    return () => window.removeEventListener('popstate', moved);
  }, []);

  const undo = () => {
    if (note?.undo) note.undo();
    else store.undoLamps();
    dropUndoNote();
    store.forgetUndo();
    setBack(Date.now());
  };

  // A button's own page has its own Undo.
  const hidden = message || walking || location.pathname.startsWith('/go/') || location.pathname === '/tour';
  return (
    <div className="undo-wrap" role="status">
      {shown && !hidden && (
        <div className="undo-bar plate near">
          {/* A number never leaves its sign for the next line. */}
          <span className="undo-words">{shown.replace(/(\d) (%|K)/g, '$1\u00a0$2')}</span>
          {!back && <button type="button" className="btn primary" onClick={undo}><Undo2 size={20} aria-hidden="true" /> Undo</button>}
        </div>
      )}
    </div>
  );
}
