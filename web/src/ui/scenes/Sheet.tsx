/**
 * A plate of its own over the Scenes page (docs/MODES.md "More"): its title, Close, and what it asks. Escape, the
 * browser's Back and a press beside it close it; Tab stays inside; the keyboard goes back where it came from.
 */
import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cardStep } from '../../lib/home-history';
import { dialogKey, dialogOpener, FOCUSABLE, nextFocus } from '../settings/ConfirmDialog';

export function Sheet({ title, children, onClose, className = '' }: { title: string; children: ReactNode; onClose: () => void; className?: string }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = dialogOpener();
    box.current?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
  }, []);
  useEffect(() => cardStep(() => {
    const safe = document.querySelector<HTMLButtonElement>('[role="alertdialog"] .confirm-safe');
    if (safe) { safe.click(); return true; }
    close.current();
    return false;
  }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[role="alertdialog"]')) return; // a question over the plate handles its own keys
      const what = dialogKey(e.key);
      if (what === 'cancel') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if (what !== 'trap' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const next = nextFocus(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (next < 0) return;
      e.preventDefault();
      items[next]!.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  return createPortal(
    <div className="confirm-backdrop scene-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={`scene-sheet ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <header className="scene-sheet-head">
          <h2 className="confirm-title" id={titleId}>{title}</h2>
          <button type="button" className="btn ghost icon" aria-label="Close" onClick={onClose}><X size={22} aria-hidden="true" /></button>
        </header>
        <div className="scene-sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
