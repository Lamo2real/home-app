/** Why a change to the plan was just refused or moved, for a few seconds (docs/LAYOUT-EDITOR.md "Nothing overlaps"). */
import { useEffect, useRef, useState } from 'react';
import type { AppState } from '../state/store';

export function useWhy(note: AppState['planNote'] | undefined, ms = 5000): AppState['planNote'] {
  const heard = useRef(note?.n ?? 0);
  const [why, setWhy] = useState<AppState['planNote']>(null);
  useEffect(() => {
    if (!note || note.n === heard.current) return;
    heard.current = note.n;
    setWhy(note);
  }, [note]);
  useEffect(() => {
    if (!why) return;
    const t = setTimeout(() => setWhy(null), ms);
    return () => clearTimeout(t);
  }, [why, ms]);
  return why;
}
