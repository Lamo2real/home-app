/**
 * The small bar next to what is picked, the menu behind its "More" (and a right-click), and the keys
 * sheet (docs/LAYOUT-EDITOR.md "The bar, the menu and the keys"). The lists come from lib/plan-actions.
 */
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal,
  AlignStartVertical, AlignVerticalSpaceAround, ClipboardCopy, ClipboardPaste, CopyPlus, Ellipsis, Keyboard, ListChecks, RotateCw, Scan,
  BringToFront, Group, Lock, LockOpen, PencilLine, Scissors, SendToBack, SquareDashedMousePointer, Ungroup, Trash2, X, type LucideIcon,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react';
import { SHORTCUTS, type ActionId, type MenuRow, type PlanAction } from '../../lib/plan-actions';

const ICONS: Partial<Record<ActionId, LucideIcon>> = {
  lock: Lock, unlock: LockOpen, group: Group, ungroup: Ungroup, front: BringToFront, back: SendToBack,
  turn: RotateCw, rename: PencilLine, duplicate: CopyPlus, delete: Trash2, more: Ellipsis, copy: ClipboardCopy, cut: Scissors, paste: ClipboardPaste,
  similar: ListChecks, 'pick-more': SquareDashedMousePointer, 'line-up': AlignStartVertical, 'select-all': SquareDashedMousePointer,
  fit: Scan, keys: Keyboard, 'align-left': AlignStartVertical, 'align-centre': AlignCenterVertical, 'align-right': AlignEndVertical,
  'align-top': AlignStartHorizontal, 'align-middle': AlignCenterHorizontal, 'align-bottom': AlignEndHorizontal,
  'spread-x': AlignHorizontalSpaceAround, 'spread-y': AlignVerticalSpaceAround,
};

export function ActionIcon({ id, size = 18 }: { id: ActionId; size?: number }) {
  const I = ICONS[id];
  return I ? <I size={size} strokeWidth={1.8} aria-hidden="true" /> : null;
}

/** The bar: icon and word on each button, every one at least 48 px. Measures itself so it can be placed. */
export function SelectionBar({ actions, at, onAction, onSize, open }: {
  actions: PlanAction[];
  at: { x: number; y: number } | null;
  onAction: (id: ActionId, from: HTMLElement) => void;
  onSize: (s: { w: number; h: number }) => void;
  /** Which of its buttons has its menu open. */
  open?: ActionId | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) onSize({ w: el.offsetWidth, h: el.offsetHeight });
  }, [actions.map((a) => a.id).join(), onSize]);
  return (
    <div ref={ref} className="plan-selbar glass" role="toolbar" aria-label="What to do with it"
      style={at ? { transform: `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)` } : { visibility: 'hidden' }}
      onPointerDown={(e) => e.stopPropagation()}>
      {actions.map((a) => (
        <button key={a.id} className="plan-selbar-btn" data-danger={a.danger || undefined} disabled={a.disabled}
          aria-haspopup={a.id === 'more' || a.id === 'line-up' ? 'menu' : undefined} aria-expanded={a.id === open ? true : undefined}
          onClick={(e) => onAction(a.id, e.currentTarget)}>
          <ActionIcon id={a.id} /><span>{a.label}</span>
        </button>
      ))}
    </div>
  );
}

/** A menu at a point on the canvas (kept inside it). Arrow keys move, Enter picks, Esc or a tap outside closes. */
export function PlanMenu({ rows, at, canvas, onAction, onClose, label }: {
  rows: MenuRow[];
  at: { x: number; y: number };
  canvas: { w: number; h: number };
  onAction: (id: ActionId) => void;
  onClose: () => void;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    setPos({ x: Math.max(8, Math.min(at.x, canvas.w - w - 8)), y: Math.max(8, Math.min(at.y, canvas.h - h - 8)) });
    el.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus({ preventScroll: true });
  }, [at.x, at.y, canvas.w, canvas.h]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      // The bar's own buttons open and close it themselves.
      if (!ref.current?.contains(t) && !t?.closest?.('.plan-selbar')) onClose();
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    document.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', esc, true); };
  }, [onClose]);
  const onKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  return (
    <div ref={ref} className="plan-menu glass" role="menu" aria-label={label} onKeyDown={onKey}
      style={pos ? { transform: `translate(${pos.x}px, ${pos.y}px)` } : { visibility: 'hidden' }}>
      {rows.map((r, i) => {
        if ('sep' in r) return <div key={i} className="plan-menu-sep" role="separator" />;
        if ('heading' in r) return <div key={i} className="plan-menu-heading" role="presentation">{r.heading}</div>;
        return (
          <button key={r.id} role="menuitem" className="plan-menu-item" data-danger={r.danger || undefined} disabled={r.disabled}
            onClick={() => { onAction(r.id); }}>
            <ActionIcon id={r.id} /><span className="plan-menu-label">{r.label}</span>
            {r.keys && <kbd className="plan-menu-keys">{r.keys}</kbd>}
          </button>
        );
      })}
    </div>
  );
}

/** Every key the Plan answers, in a sheet that closes with Esc, its X or a tap outside. */
export function KeysSheet({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>('.plan-keysheet-close')?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  return (
    <div className="plan-keysheet-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className="plan-keysheet glass" role="dialog" aria-modal="true" aria-labelledby="plan-keysheet-title">
        <div className="plan-keysheet-head">
          <h2 id="plan-keysheet-title">Keys</h2>
          <button className="plan-icon-btn plan-keysheet-close" onClick={onClose} aria-label="Close the keys"><X size={18} /></button>
        </div>
        <p className="plan-keysheet-lead">Everything here also has a button. On a phone, tap a thing and use the bar next to it.</p>
        <div className="plan-keysheet-groups">
          {SHORTCUTS.map((g) => (
            <section key={g.title} aria-label={g.title}>
              <h3 className="plan-group-title">{g.title}</h3>
              <dl>
                {g.rows.map((r) => (
                  <div key={r.does} className="plan-keysheet-row">
                    <dt>{r.keys.map((k, i) => <kbd key={i}>{k}</kbd>)}</dt>
                    <dd>{r.does}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
