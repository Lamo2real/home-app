/**
 * The browser's Back closes a form that took a screen's place (a Clock form, Change room), at the same address, as it
 * closes a scene's sheet (lib/home-history.ts, docs/LOOK.md "A room on Home", "Back").
 */
import { useEffect, useRef } from 'react';
import { cardStep, dropCardStep } from '../lib/home-history';

/** While `open`, Back asks `back` instead of leaving the page; `back` says true when the form stays. A question on top
 * of it is closed first, the safe way. */
export function useCardStep(open: boolean, back: () => boolean) {
  const now = useRef(back);
  now.current = back;
  useEffect(() => {
    if (!open) return;
    return cardStep(() => {
      const safe = document.querySelector<HTMLButtonElement>('[role="alertdialog"] .confirm-safe');
      if (!safe) return now.current();
      safe.click();
      return true;
    });
  }, [open]);
}

/** A form left by another door leaves its step behind: taken out, so no Back does nothing. */
export function useDropCardStep() {
  useEffect(() => {
    const drop = () => dropCardStep();
    drop();
    window.addEventListener('popstate', drop);
    return () => window.removeEventListener('popstate', drop);
  }, []);
}
