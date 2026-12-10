import { AlertTriangle } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** What a key does inside the dialog: Escape cancels, Tab moves round inside it, the rest is the browser's. */
export function dialogKey(key: string): 'cancel' | 'trap' | null {
  if (key === 'Escape' || key === 'Esc') return 'cancel';
  if (key === 'Tab') return 'trap';
  return null;
}

/**
 * The next element to focus when Tab (or Shift+Tab) is pressed with `current` focused among `count`
 * focusable elements: it wraps at both ends, and focus from outside (-1) lands on the first or last.
 */
export function nextFocus(count: number, current: number, back: boolean): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return back ? count - 1 : 0;
  return back ? (current - 1 + count) % count : (current + 1) % count;
}

/**
 * The control last pressed with a pointer. Safari (Mac and iPhone) does not focus a button when it is
 * clicked or tapped, so document.activeElement is <body> when a dialog opens from one; this is how focus
 * still finds its way back to the button that opened it.
 */
let lastPressed: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    const t = e.target instanceof Element ? e.target.closest<HTMLElement>('button, [href], summary, input, select, [tabindex]') : null;
    lastPressed = t;
  }, true);
}

/** Where focus goes back to when a dialog closes: what was focused, else what was just pressed. */
export function dialogOpener(explicit?: HTMLElement | null): HTMLElement | null {
  if (explicit) return explicit;
  const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null);
  if (active && active !== document.body && active !== document.documentElement) return active;
  return lastPressed && document.contains(lastPressed) ? lastPressed : null;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type ConfirmProps = {
  /** A question: "Disconnect your lights?" */
  title: string;
  /** What will happen, in plain words. */
  children: ReactNode;
  /** The risky button, saying exactly what it does: "Yes, disconnect my lights". */
  confirmLabel: string;
  /** The safe button: "Cancel" or "Keep". It is the big one, and has focus when the dialog opens. */
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** The control that opened the dialog; focus goes back to it on close. Found by itself when left out. */
  returnFocusTo?: HTMLElement | null;
  /** Shown inside the dialog when the action failed, with what to do next. */
  error?: ReactNode;
};

/**
 * Asks before anything that removes or disconnects (§2 rule 4). Rendered over the whole app:
 * the safe choice is big and focused, the risky one is red and names the action. Escape, the
 * backdrop and the safe button all cancel; Tab stays inside; focus goes back where it came from.
 */
export function ConfirmDialog({ title, children, confirmLabel, cancelLabel = 'Cancel', onConfirm, onCancel, busy, error, returnFocusTo }: ConfirmProps) {
  const titleId = useId();
  const bodyId = useId();
  const box = useRef<HTMLDivElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const cancel = useRef(onCancel);
  cancel.current = onCancel;

  useEffect(() => {
    const opener = dialogOpener(returnFocusTo);
    safe.current?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the opener is read once, when the dialog opens
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const what = dialogKey(e.key);
      if (what === 'cancel') { e.preventDefault(); e.stopPropagation(); cancel.current(); return; }
      if (what !== 'trap' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = nextFocus(items.length, at, e.shiftKey);
      if (next < 0) return;
      e.preventDefault();
      items[next]!.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  return createPortal(
    <div className="confirm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }} data-testid="confirm-backdrop">
      <div ref={box} className="confirm glass" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}>
        <h2 className="confirm-title" id={titleId}>{title}</h2>
        <div className="confirm-body" id={bodyId}>{children}</div>
        {error ? <div className="notice warn" role="alert"><AlertTriangle size={16} /><div>{error}</div></div> : null}
        <div className="confirm-actions">
          <button className="btn danger-solid" onClick={onConfirm} disabled={busy}>{busy ? 'One moment…' : confirmLabel}</button>
          <button ref={safe} className="btn primary large confirm-safe" onClick={onCancel}>{cancelLabel}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
