/**
 * "Undo" after a change (docs/SHORTCUTS.md "Undo"): the words from `useUndoNote()` (ui/undo-note.ts) and the store's lamp
 * undo (`AppState.lampUndo`, `store.undoLamps()`, `store.forgetUndo()`). Mounted once, by the Shell. It stays until the
 * next change, another tab, or ten seconds; it waits behind a message. It is a small key in a corner, never over the middle;
 * on a phone its words are only read aloud: what changed is in sight.
 */
import { Undo2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useWalkingNow } from '../lib/activity';
import { useApp, useAppStore } from './context';
import { dropUndoNote, useNoteComing, useUndoNote } from './undo-note';

/** How long it stays. */
export const UNDO_MS = 10_000;

export function UndoBar() {
  const store = useAppStore();
  const note = useUndoNote();
  const coming = useNoteComing();
  const lampUndo = useApp((s) => s.lampUndo);
  const message = useApp((s) => !!s.message);
  const walking = useWalkingNow();
  /** After Undo: what it says, with no key, for a moment. */
  const [back, setBack] = useState<number | null>(null);
  // A lamp change nobody put into words is newer than what was said before it: it takes the bar, and Undo with it.
  const unsaid = !!lampUndo && (!note || lampUndo.at > note.at + 50);
  // (Not while the words are still on their way: the press is being sent.)
  const words = unsaid ? (coming ? null : 'Lamps changed.') : note?.text ?? null;
  const own = unsaid ? undefined : note?.undo;
  const canUndo = !!own || !!lampUndo;
  const shown = back ? 'Put back.' : words && canUndo ? words : null;
  const since = back ?? Math.max(note?.at ?? 0, lampUndo?.at ?? 0);

  /** The control last pressed: the bar never comes up on top of it. */
  const used = useRef<Element | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const at = e.target as Element;
      if (!wrap.current?.contains(at)) used.current = at.closest('button, input, a, [role="slider"]') ?? at;
    };
    window.addEventListener('pointerdown', on, true);
    return () => window.removeEventListener('pointerdown', on, true);
  }, []);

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
    if (own) own();
    else store.undoLamps();
    dropUndoNote();
    store.forgetUndo();
    setBack(Date.now());
  };

  // A button's own page has its own Undo.
  const hidden = message || walking || location.pathname.startsWith('/go/') || location.pathname === '/tour';
  useLayoutEffect(() => {
    const el = wrap.current!;
    delete el.dataset.up;
    const bar = el.firstElementChild?.getBoundingClientRect();
    const at = used.current?.isConnected ? used.current.getBoundingClientRect() : null;
    if (bar && at && at.bottom > bar.top && at.top < bar.bottom && at.right > bar.left && at.left < bar.right) el.dataset.up = '';
  }, [since, shown, hidden]);

  return (
    <div className="undo-wrap" role="status" ref={wrap}>
      {shown && !hidden && (
        <div className="undo-bar plate near" data-back={back ? '' : undefined}>
          {/* A number never leaves its sign for the next line. */}
          <span className="undo-words">{shown.replace(/(\d) (%|K)/g, '$1\u00a0$2')}</span>
          {!back && <button type="button" className="btn ghost" onClick={undo}><Undo2 size={18} aria-hidden="true" /> Undo</button>}
        </div>
      )}
    </div>
  );
}
