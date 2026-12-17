import { Check, ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { dialogKey, dialogOpener, nextFocus } from '../settings/ConfirmDialog';

/**
 * The photo tour's look back (docs/LAYOUT-IMPORT.md "Look back, choose, save"): a row of small squares, one for each
 * shot of this room (its photo, or its number when it has none yet), and one photo full screen with Previous and
 * Next (also a swipe and the arrow keys). Thin: TourStep says what is where.
 */

/** One square of the row: `url` empty for a photo saved earlier that this page has no picture of. */
export type StripShot = { taken: boolean; url: string };

export function ShotStrip({ shots, at, room, onPick, disabled }: { shots: StripShot[]; at: number; room: string; onPick: (i: number) => void; disabled?: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  // The current square stays in view when the row scrolls sideways (up to 150 of them).
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current]');
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [at]);
  return (
    <ol className="imp-strip" aria-label={`Photos of the ${room}`} ref={list} data-testid="shot-strip">
      {shots.map((s, i) => (
        <li key={i}>
          <button className="imp-strip-btn" aria-current={i === at ? 'step' : undefined} data-taken={s.taken || undefined} disabled={disabled}
            aria-label={`Photo ${i + 1}, ${s.taken ? 'taken' : 'not taken yet'}`} onClick={() => onPick(i)}>
            {s.url ? <img src={s.url} alt="" /> : <span aria-hidden="true">{s.taken ? <Check size={16} /> : i + 1}</span>}
          </button>
        </li>
      ))}
    </ol>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** A swipe of at least this many pixels, mostly sideways, goes to the next or previous photo. */
const SWIPE_PX = 50;

/** One photo full screen. `photos`: this room's photos that have a picture here, `at` the one shown. */
export function TourViewer({ photos, at, room, onAt, onClose, extra }: {
  photos: { shot: number; url: string }[]; at: number; room: string; onAt: (i: number) => void; onClose: () => void; extra?: ReactNode;
}) {
  const ph = photos[at];
  const close = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  // Focus goes to Close, and back to what opened the viewer when it closes ("See it full screen").
  useEffect(() => {
    const opener = dialogOpener();
    close.current?.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = dialogKey(e.key);
      if (k === 'cancel') { e.preventDefault(); onClose(); }
      else if (k === 'trap') {
        // Tab stays inside the viewer.
        const els = Array.from(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
        e.preventDefault();
        els[nextFocus(els.length, els.indexOf(document.activeElement as HTMLElement), e.shiftKey)]?.focus();
      } else if (e.key === 'ArrowLeft' && at > 0) onAt(at - 1);
      else if (e.key === 'ArrowRight' && at < photos.length - 1) onAt(at + 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [at, photos.length, onAt, onClose]);
  if (!ph) return null;
  return createPortal(
    <div ref={box} className="confirm-backdrop rp-viewer imp-viewer" role="dialog" aria-modal="true" aria-label={`Photo ${ph.shot + 1} of the ${room}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <figure className="rp-viewer-box">
        <img src={ph.url} alt={`Photo ${ph.shot + 1} of the ${room}, full screen`} draggable={false}
          onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY }; }}
          onPointerUp={(e) => {
            const d = down.current;
            down.current = null;
            if (!d) return;
            const dx = e.clientX - d.x, dy = e.clientY - d.y;
            if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy)) return;
            if (dx < 0 && at < photos.length - 1) onAt(at + 1);
            else if (dx > 0 && at > 0) onAt(at - 1);
          }} />
        <figcaption>Photo {ph.shot + 1} · {at + 1} of {photos.length} taken</figcaption>
        <div className="imp-actions">
          <button className="btn large" onClick={() => onAt(at - 1)} disabled={at === 0}><ChevronLeft size={18} aria-hidden="true" /> Previous</button>
          <button className="btn large" onClick={() => onAt(at + 1)} disabled={at >= photos.length - 1}>Next <ChevronRight size={18} aria-hidden="true" /></button>
          <button className="btn primary large" onClick={onClose} ref={close}><X size={18} aria-hidden="true" /> Close</button>
        </div>
        {extra}
      </figure>
    </div>,
    document.body,
  );
}

/** "Save this room's photos to my phone (N)". */
export function SaveRoomButton({ n, onSave, disabled }: { n: number; onSave: () => void; disabled?: boolean }) {
  if (!n) return null;
  return (
    <button className="btn large imp-save" onClick={onSave} disabled={disabled}>
      <Download size={18} aria-hidden="true" /> Save this room's photos to my phone ({n})
    </button>
  );
}
