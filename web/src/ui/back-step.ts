/**
 * A form that takes a page's place (a Clock form, Change room) is one step of Back, at the same address: Back closes it
 * and the page stays (lib/home-history.ts, docs/LOOK.md "A room on Home", "Back").
 */
import { useEffect, useRef } from 'react';
import { cardStep, dropCardStep } from '../lib/home-history';

export function useBackStep(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  // Left by a tab with the form open, then come back to: its step is left over, and would be a Back that does nothing.
  useEffect(() => {
    const drop = () => dropCardStep();
    drop();
    window.addEventListener('popstate', drop);
    return () => window.removeEventListener('popstate', drop);
  }, []);
  useEffect(() => {
    if (!open) return;
    return cardStep(() => {
      // A question over the form is the top one: Back answers it "no", and the form stays.
      const safe = document.querySelector<HTMLButtonElement>('[role="alertdialog"] .confirm-safe');
      if (safe) { safe.click(); return true; }
      latest.current();
      return false;
    });
  }, [open]);
}
