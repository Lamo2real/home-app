/**
 * Any colour: a wheel to drag on or move with the arrow keys (ui/parts/ColourBeads.tsx opens it, docs/LOOK.md "The
 * parts"). The wheel is drawn once when it opens; only the ring moves after that.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { XY } from '../../../../shared/contract';
import { rgbToXy, xyToRgb, type RGB } from '../../lib/color';
import { nearestBead } from '../look/words';

const SIZE = 240;

export type ColourWheelProps = {
  value: XY | null;
  disabled?: boolean;
  /** Called on every move of the hand or an arrow key: send it paced, as a slider (newest wins). */
  onPick: (xy: XY) => void;
  /** The hand let go: one drag is one action. */
  onDone?: () => void;
};

/** A place on the wheel: the hue round it (degrees, 0 at three o'clock, clockwise) and how strong, 0 in the middle. */
export type Spot = { h: number; s: number };

export function spotRgb({ h, s }: Spot): RGB {
  const f = (n: number) => { const k = (n + h / 60) % 6; return 1 - s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

export const spotXy = (spot: Spot): XY => rgbToXy(spotRgb(spot));

export function xySpot(xy: XY | null): Spot {
  if (!xy) return { h: 0, s: 0 };
  const [r, g, b] = xyToRgb(xy);
  const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b);
  if (!hi || !d) return { h: 0, s: 0 };
  const h = 60 * (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return { h, s: d / hi };
}

/** A point of the square the wheel stands in (-1..1 both ways) as a place on the wheel. */
export const pointSpot = (x: number, y: number): Spot => ({ h: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360, s: Math.min(1, Math.hypot(x, y)) });

export function ColourWheel({ value, disabled, onPick, onDone }: ColourWheelProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [spot, setSpot] = useState<Spot>(() => xySpot(value));
  const held = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => { box.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !window.CanvasRenderingContext2D) return;
    const g = c.getContext('2d');
    if (!g?.createConicGradient) return;
    const px = Math.round(SIZE * Math.min(3, window.devicePixelRatio || 1)), r = px / 2;
    c.width = c.height = px;
    const round = g.createConicGradient(0, r, r);
    for (let i = 0; i <= 6; i++) round.addColorStop(i / 6, `rgb(${spotRgb({ h: (i * 60) % 360, s: 1 }).map((v) => Math.round(v * 255)).join(' ')})`);
    const middle = g.createRadialGradient(r, r, 0, r, r, r);
    middle.addColorStop(0, 'rgb(255 255 255)');
    middle.addColorStop(1, 'rgb(255 255 255 / 0)');
    for (const fill of [round, middle]) {
      g.beginPath();
      g.arc(r, r, r, 0, 2 * Math.PI);
      g.fillStyle = fill;
      g.fill();
    }
  }, []);

  const pick = (next: Spot) => { setSpot(next); onPick(spotXy(next)); };
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width || !r.height) return;
    pick(pointSpot(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1));
  };
  const key = (e: KeyboardEvent) => {
    const turn = e.key === 'ArrowLeft' ? -8 : e.key === 'ArrowRight' ? 8 : 0;
    const out = e.key === 'ArrowUp' ? 0.1 : e.key === 'ArrowDown' ? -0.1 : 0;
    if (disabled || (!turn && !out)) return;
    e.preventDefault();
    e.stopPropagation();
    pick({ h: (spot.h + turn + 360) % 360, s: Math.min(1, Math.max(0, turn && spot.s < 0.2 ? 0.8 : spot.s + out)) });
  };

  const rad = (spot.h * Math.PI) / 180;
  return (
    <div className="colour-wheel-box">
      <div
        ref={box} className="colour-wheel" role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined}
        aria-label="Colour wheel" aria-valuemin={0} aria-valuemax={359} aria-valuenow={Math.round(spot.h) % 360}
        aria-valuetext={spot.s < 0.15 ? 'White' : nearestBead(spotXy(spot)).name}
        onKeyDown={key}
        onPointerDown={(e) => { if (disabled) return; e.stopPropagation(); held.current = true; e.currentTarget.setPointerCapture?.(e.pointerId); at(e); }}
        onPointerMove={(e) => { if (held.current && !disabled) at(e); }}
        onPointerUp={() => { if (held.current) onDone?.(); held.current = false; }}
        onPointerCancel={() => { held.current = false; }}
      >
        <canvas ref={canvas} aria-hidden="true" />
        <span className="colour-ring" aria-hidden="true" style={{ left: `${50 + 50 * spot.s * Math.cos(rad)}%`, top: `${50 + 50 * spot.s * Math.sin(rad)}%` }} />
      </div>
      <p className="light-why">Press a colour on the wheel.</p>
    </div>
  );
}
