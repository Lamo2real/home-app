/** A plate over the page for a new button or a change to one: Esc or a press beside it closes it (docs/SHORTCUTS.md). */
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { dialogOpener, FOCUSABLE, nextFocus } from '../settings/ConfirmDialog';

export function SheetOver({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = dialogOpener();
    box.current?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
  }, []);
  return createPortal(
    <div className="sheet-over" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="sheet-box plate near" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation(); // Nothing behind it hears the keys.
          if (e.key === 'Escape' && !e.defaultPrevented) onClose();
          if (e.key !== 'Tab' || !box.current) return;
          const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
          const next = nextFocus(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
          if (next >= 0) { e.preventDefault(); items[next]!.focus(); }
        }}>
        <button type="button" className="btn icon sheet-close" onClick={onClose} aria-label="Close" title="Close"><X size={20} aria-hidden="true" /></button>
        {children}
      </div>
    </div>,
    document.body,
  );
}
