/**
 * Walking inside a room (docs/WALK.md): the dot in the middle that names the lamp you look at,
 * the hint (and on a computer the note when the mouse is free), the button between your own eyes and the camera behind you,
 * and the phone's stick; and the card a tapped window opens (docs/WINDOW-VIEWS.md "Where to find it").
 * The engine does the walking; this only shows and forwards.
 */
import { Eye, HelpCircle, Mountain, PersonStanding, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { House, WalkMouse } from '../engine';
import { useWindowViews, viewsLine, windowViewsUrl } from '../lib/window-views';
import { navigate } from './context';
import { COARSE_QUERY, useMediaQuery } from './media';

/** A finger or a pen, not a mouse: the stick shows and the words say "drag". */
export const useCoarsePointer = () => useMediaQuery(COARSE_QUERY);

/** How long the hint stays after walking in, ms. */
const HINT_MS = 6000;

export function WalkHud({ house, aim, coarse, stick, sheet }: {
  house: House | null;
  /** The lamp under the dot: its name, whether it is (or is being turned) on, and whether Hue can reach it; null when none. */
  aim: { name: string; on: boolean; reachable: boolean; pending: boolean } | null;
  coarse: boolean;
  /** The phone's stick and the camera button show (not while a wall's sheet covers their place). */
  stick: boolean;
  /** A wall's sheet or a window's card is open: it has the mouse, so no note asks for a click on the view. */
  sheet: boolean;
}) {
  const [hint, setHint] = useState(true);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(false), HINT_MS);
    return () => clearTimeout(t);
  }, [hint]);

  // The mouse on a computer: locked to the view (every move turns it), or free, or a browser that never locks it.
  const [mouse, setMouse] = useState<WalkMouse | null>(() => house?.walkMouse ?? null);
  useEffect(() => {
    if (!house) return;
    setMouse(house.walkMouse);
    const off = house.on('walkmouse', setMouse);
    return () => { off(); };
  }, [house]);
  const locks = !coarse && !!mouse?.supported;

  // Whose eyes: a camera behind you, or your own. Changed here or with the V key; `said` is read out once it changed.
  const [camera, setCamera] = useState(() => house?.walkCamera ?? 'third');
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (!house) return;
    setCamera(house.walkCamera);
    const off = house.on('walkcamera', (e) => {
      setCamera(e.camera);
      setSaid(e.camera === 'third' ? 'You see yourself from behind.' : 'You see through your own eyes.');
    });
    return () => { off(); };
  }, [house]);
  const third = camera === 'third';
  const vKey = third ? 'V to see through your own eyes.' : 'V to see yourself from behind.';

  const words = coarse
    ? 'Drag to look around. Use the stick to walk. Tap a lamp to turn it on or off. Tap a wall to measure it.'
    : locks
      ? `Move the mouse to look around. W A S D to walk. Click a lamp under the dot, or press Enter, to turn it on or off. Click a wall to measure it. ${vKey} Esc frees the mouse; Esc again to leave.`
      : `Move the mouse to look. Keep it near an edge to turn round. W A S D to walk. Click a lamp, or press Enter, to turn it on or off. Click a wall to measure it. ${vKey} Esc to leave.`;
  // Freed mid-walk (Esc, another window): a click on the view locks it again.
  const freed = locks && !mouse!.locked && !mouse!.asking && !sheet;
  // The note takes the hint's place at once (the "?" still shows the hint).
  useEffect(() => { if (freed) setHint(false); }, [freed]);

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
        <>
          {freed && <p className="walk-hint glass walk-free" role="status">Click the view to look around.</p>}
          <button className="chip glass icon walk-help" onClick={() => setHint(true)} aria-label="How to walk around" title="How to walk around">
            <HelpCircle size={18} strokeWidth={1.8} />
          </button>
        </>
      )}
      {stick && (
        // Clicked, it lets go of the keyboard: Enter is the lamp's under the dot again.
        <button className="chip glass labelled walk-view" onClick={(e) => { if (e.detail) e.currentTarget.blur(); house?.setWalkCamera(third ? 'first' : 'third'); }}
          aria-label={third ? 'See through my eyes' : 'See me from behind'} title={`${third ? 'See through my eyes' : 'See me from behind'}${coarse ? '' : ' (V)'}`}>
          {third ? <Eye size={18} strokeWidth={1.8} aria-hidden="true" /> : <PersonStanding size={18} strokeWidth={1.8} aria-hidden="true" />}
          <span className="chip-text">{third ? 'My eyes' : 'From behind'}</span>
        </button>
      )}
      <p className="sr-only" role="status">{said}</p>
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
