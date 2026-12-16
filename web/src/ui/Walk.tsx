/**
 * Walking inside a room (docs/WALK.md): the dot in the middle that names the lamp you look at,
 * the hint, and the phone's stick; and the card a tapped window opens (docs/WINDOW-VIEWS.md "Where to find it").
 * The engine does the walking; this only shows and forwards.
 */
import { HelpCircle, Mountain, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { House } from '../engine';
import { useWindowViews, viewsLine, windowViewsUrl } from '../lib/window-views';
import { navigate } from './context';

/** A finger or a pen, not a mouse: the stick shows and the words say "drag". */
export function useCoarsePointer(): boolean {
  const query = '(pointer: coarse)';
  const [coarse, setCoarse] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const m = matchMedia(query);
    const on = () => setCoarse(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return coarse;
}

/** How long the hint stays after walking in, ms. */
const HINT_MS = 6000;

export function WalkHud({ house, aim, coarse, stick }: {
  house: House | null;
  /** The lamp under the dot: its name, whether it is (or is being turned) on, and whether Hue can reach it; null when none. */
  aim: { name: string; on: boolean; reachable: boolean; pending: boolean } | null;
  coarse: boolean;
  /** The phone's stick shows (not while a wall's sheet covers its place). */
  stick: boolean;
}) {
  const [hint, setHint] = useState(true);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(false), HINT_MS);
    return () => clearTimeout(t);
  }, [hint]);

  const words = coarse
    ? 'Drag to look around. Use the stick to walk. Tap a lamp to turn it on or off. Tap a wall to measure it.'
    : 'Move the mouse to look. Keep it near an edge to turn round. W A S D to walk. Click a lamp, or press Enter, to turn it on or off. Click a wall to measure it. Esc to leave.';

  return (
    <>
      <div className="walk-dot" data-aim={!!aim} aria-hidden="true" />
      {/* Always there, so a screen reader hears each lamp as it comes under the dot. */}
      <div className="walk-aim-live" role="status" aria-live="polite">
        {aim && (
          <p className="walk-aim glass">
            <span className="walk-aim-name">{aim.name}</span>
            <span className="walk-aim-state">
              {!aim.reachable ? 'Can’t reach this lamp' : aim.pending ? (aim.on ? 'Turning on…' : 'Turning off…') : `${aim.on ? 'On' : 'Off'} · ${coarse ? 'tap' : 'click'} to switch`}
            </span>
          </p>
        )}
      </div>
      {hint ? (
        <p className="walk-hint glass" role="status">{words}</p>
      ) : (
        <button className="chip glass icon walk-help" onClick={() => setHint(true)} aria-label="How to walk around" title="How to walk around">
          <HelpCircle size={18} strokeWidth={1.8} />
        </button>
      )}
      {coarse && stick && <Stick house={house} />}
    </>
  );
}

/** Dead centre of the stick: small wobbles of the thumb don't walk. */
const DEAD = 0.12;
/** Pushed this far (of the ring), you hurry. */
const RUN_AT = 0.92;

/** The phone's walking stick: push the knob the way you want to go. */
function Stick({ house }: { house: House | null }) {
  const base = useRef<HTMLDivElement>(null);
  const [knob, setKnob] = useState<[number, number]>([0, 0]);
  const active = useRef<number | null>(null);

  const send = (x: number, y: number) => {
    const m = Math.hypot(x, y);
    const k = m < DEAD ? 0 : Math.min(1, (m - DEAD) / (1 - DEAD)) / (m || 1);
    house?.walkInput({ forward: -y * k, right: x * k, run: m >= RUN_AT });
  };
  const at = (e: RPointerEvent) => {
    const r = base.current!.getBoundingClientRect();
    const radius = r.width / 2;
    let x = (e.clientX - (r.left + radius)) / radius, y = (e.clientY - (r.top + radius)) / radius;
    const m = Math.hypot(x, y);
    if (m > 1) { x /= m; y /= m; }
    setKnob([x, y]);
    send(x, y);
  };
  const end = () => {
    active.current = null;
    setKnob([0, 0]);
    house?.walkInput({ forward: 0, right: 0 });
  };
  useEffect(() => () => { house?.walkInput({ forward: 0, right: 0 }); }, [house]);

  return (
    <div
      ref={base} className="walk-stick glass" aria-hidden="true" data-held={knob[0] !== 0 || knob[1] !== 0}
      onPointerDown={(e) => {
        active.current = e.pointerId;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        at(e);
      }}
      onPointerMove={(e) => { if (active.current === e.pointerId) at(e); }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
    >
      <span className="walk-knob" style={{ transform: `translate(${(knob[0] * 34).toFixed(1)}px, ${(knob[1] * 34).toFixed(1)}px)` }} />
    </div>
  );
}

/** A window tapped while walking: how many photos of its view there are, and the way to take them. */
export function WalkWindowCard({ id, onClose }: { id: string; onClose: () => void }) {
  const views = useWindowViews(id);
  return (
    <section className="walk-window glass" role="dialog" aria-label="This window">
      <div className="walk-window-head">
        <h2 className="walk-window-title">This window</h2>
        <button className="btn ghost rp-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </div>
      <p className="walk-window-line">{viewsLine(views)}</p>
      <button className="btn primary large" onClick={() => navigate(windowViewsUrl(id))}>
        <Mountain size={18} aria-hidden="true" /> {views.length ? 'See the photos of the view' : 'Take photos of the view'}
      </button>
    </section>
  );
}
