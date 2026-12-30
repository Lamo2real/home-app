/**
 * A plate over the page for a new button or a change to one (docs/SHORTCUTS.md): Esc, the browser's Back or a press
 * beside it closes it; Tab stays inside; the keyboard goes back where it came from.
 */
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cardStep } from '../../lib/home-history';
import { dialogKey, dialogOpener, FOCUSABLE, nextFocus } from '../settings/ConfirmDialog';

/** What is open now, the uppermost last: only that one hears the keys. */
const open: object[] = [];

/**
 * The keyboard and Back of a sheet: it gets the keyboard and gives it back, Tab stays inside, Esc and the browser's Back
 * close it. For this plate, and for the sheets of a phone's Home (ui/home/CalmBar.tsx).
 */
export function useSheetKeys(box: RefObject<HTMLElement | null>, close: RefObject<() => void>): void {
  useEffect(() => {
    const opener = dialogOpener();
    box.current?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
  }, []);
  useEffect(() => cardStep(() => { close.current(); return false; }), []);
  useEffect(() => {
    // On the document: the keys are still heard when what had the keyboard has gone.
    const me = {};
    open.push(me);
    const onKey = (e: KeyboardEvent) => {
      if (open.at(-1) !== me) return;
      const what = dialogKey(e.key);
      if (what === 'cancel') { if (!e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); close.current(); } return; }
      if (what !== 'trap' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const next = nextFocus(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (next >= 0) { e.preventDefault(); items[next]!.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    // A key that goes away as it is pressed (the room picked) drops the keyboard on the page: the plate takes it back.
    const gone = new MutationObserver(() => { if (document.activeElement === document.body) box.current?.focus({ preventScroll: true }); });
    if (box.current) gone.observe(box.current, { childList: true, subtree: true });
    return () => { open.splice(open.indexOf(me), 1); document.removeEventListener('keydown', onKey, true); gone.disconnect(); };
  }, []);
}

export function SheetOver({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useSheetKeys(box, close);
  return createPortal(
    <div className="sheet-over" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="sheet-box plate near" role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        onKeyDown={(e) => e.stopPropagation() /* Nothing behind it hears the keys. */}>
        <button type="button" className="btn icon sheet-close" onClick={onClose} aria-label="Close" title="Close"><X size={20} aria-hidden="true" /></button>
        {children}
      </div>
    </div>,
    document.body,
  );
}
