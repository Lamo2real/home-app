import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from 'react';
import type { HomeLayout } from '../../../../shared/contract';
import { normalizeNorth, setNorth } from '../../lib/layout-edit';
import type { Store } from '../../state/store';
import { fmtDeg } from './viewport';

/**
 * Clockwise angle (degrees, 0..360) from screen up to the pointer, around the dial's centre.
 * Screen y runs down, so up is -y.
 */
export function bearingFrom(cx: number, cy: number, x: number, y: number): number | null {
  const dx = x - cx, dy = y - cy;
  if (Math.hypot(dx, dy) < 4) return null; // too close to the centre to mean a direction
  return normalizeNorth((Math.atan2(dx, -dy) * 180) / Math.PI);
}

const WAYS = ['up', 'up right', 'right', 'down right', 'down', 'down left', 'left', 'up left'] as const;
/** Which way north is on the plan, in words: 180 is "down". */
export const northWord = (deg: number): string => WAYS[Math.round(normalizeNorth(deg) / 45) % 8]!;

let dragCounter = 0;
/** A press that moves less than this (px) is a tap: a finger wobbles, and a tap must never turn north. */
const TAP_SLOP = 8;
/** How long the line a tap shows stays. */
const HINT_MS = 5000;
/** Where the N label sits on the needle (dial units: the ring has radius 29). */
const N_Y = -21.5;

/**
 * The Plan's north handle (docs/GETTING-STARTED.md "North"): the needle points to true north on the plan. Drag it
 * round (whole degrees; it settles on the 45° marks when close), or use the arrow keys (1°, Shift 15°). A tap turns
 * nothing: it says what to do. One drag is one undo step. Without a location there is no site to store north in, so
 * it rests.
 */
export function NorthCompass({ store, layout }: { store: Store; layout: HomeLayout }) {
  const site = layout.site;
  const north = site?.northDeg ?? 0;
  const ref = useRef<HTMLDivElement>(null);
  const dial = useRef<SVGSVGElement>(null);
  const drag = useRef<string | null>(null);
  /** Where the press began, while the key is held. */
  const press = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  /** This press has turned the needle: the click that ends it is not a tap. */
  const turned = useRef(false);
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const t = window.setTimeout(() => setHint(false), HINT_MS);
    return () => window.clearTimeout(t);
  }, [hint]);

  const apply = (deg: number, key: string) => {
    store.editLayout((l) => setNorth(l, deg), { coalesceKey: key });
    // Turned or confirmed by the owner: north is set, even when it stays at 0°.
    store.confirmNorth();
  };

  const pointAt = (e: RPointerEvent) => {
    const r = (dial.current ?? ref.current!).getBoundingClientRect();
    const b = bearingFrom(r.left + r.width / 2, r.top + r.height / 2, e.clientX, e.clientY);
    if (b === null || !drag.current) return;
    let deg = Math.round(b);
    const nearest45 = Math.round(deg / 45) * 45;
    if (Math.abs(deg - nearest45) <= 3) deg = nearest45;
    apply(deg, drag.current);
  };

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    turned.current = false;
    if (!site || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    ref.current?.focus({ preventScroll: true });
    press.current = { x: e.clientX, y: e.clientY };
  };
  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const from = press.current;
    if (!from) return;
    if (!drag.current) {
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < TAP_SLOP) return;
      store.endLayoutGesture();
      turned.current = true;
      setHint(false);
      drag.current = `north-${++dragCounter}`;
      setDragging(true);
    }
    pointAt(e);
  };
  const onUp = () => {
    press.current = null;
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    store.endLayoutGesture();
  };

  const keyRun = useRef<{ key: string; at: number } | null>(null);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!site) return;
    const steps: Record<string, number> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 };
    let next: number | null = null;
    if (e.key in steps) next = north + steps[e.key]! * (e.shiftKey ? 15 : 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'PageUp') next = north + 45;
    else if (e.key === 'PageDown') next = north - 45;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation(); // the Plan's arrow keys move the selection
    // A burst of presses is one undo step; a pause starts a new one.
    const now = performance.now();
    if (!keyRun.current || now - keyRun.current.at > 1000) { store.endLayoutGesture(); keyRun.current = { key: `north-key-${++dragCounter}`, at: now }; }
    keyRun.current.at = now;
    apply(next, keyRun.current.key);
  };

  const label = site ? `North, ${fmtDeg(north)}° clockwise from the top of the plan` : 'North. Set the home’s location in Settings first';
  return (
    <>
      <div
        ref={ref} className="plan-compass glass" data-disabled={!site} data-dragging={dragging}
        role="slider" tabIndex={site ? 0 : -1} aria-label="North" aria-valuemin={0} aria-valuemax={359.9}
        aria-valuenow={site ? north : undefined} aria-valuetext={label} aria-disabled={!site || undefined}
        title={site ? 'Drag to point the needle at true north' : 'Set the home’s location in Settings to use north'}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey}
        onClick={() => { if (!turned.current) setHint(true); }}
      >
        <svg ref={dial} viewBox="-32 -32 64 64" aria-hidden="true">
          <circle className="pc-ring" r="29" />
          {Array.from({ length: 24 }, (_, i) => (
            <line key={i} className="pc-tick" data-major={i % 6 === 0} x1="0" y1={-29} x2="0" y2={i % 6 === 0 ? -25.5 : -27.2} transform={`rotate(${i * 15})`} />
          ))}
          <g className="pc-needle" style={{ transform: `rotate(${north}deg)` }}>
            {/* The north half is the longer one; the N sits just past its tip, upright whatever the angle. */}
            <path className="pc-north" d="M0 -16.5 L4.4 0 L-4.4 0 Z" />
            <path className="pc-south" d="M0 12 L4.4 0 L-4.4 0 Z" />
            <circle className="pc-hub" r="2.2" />
            <text className="pc-n" x="0" y={N_Y} textAnchor="middle" dominantBaseline="central" transform={`rotate(${-north} 0 ${N_Y})`}>N</text>
          </g>
        </svg>
        {/* In words; the exact number only while it is turned. */}
        <span className="pc-readout num" aria-hidden="true">{site ? <>North is<br />{dragging ? `${fmtDeg(normalizeNorth(north))}°` : northWord(north)}</> : 'North'}</span>
      </div>
      {hint && <p className="plan-compass-hint glass" role="status">{site ? 'Drag the needle until N points north.' : 'Say where you live first.'}</p>}
    </>
  );
}
