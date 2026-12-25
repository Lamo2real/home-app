import type { HomeLayout } from '../../../../shared/contract';
import type { Point } from '../../lib/layout-edit';
import { clamp } from '../../lib/math';

/** Screen = plan (metres) × scale + offset. Plan x runs right, plan y (layout z) runs down. */
export type View = { ox: number; oy: number; scale: number };
export type Size = { w: number; h: number };
/** Screen space the canvas shares with floating UI (toolbar, bottom sheet), kept clear when fitting. */
export type Insets = { top: number; right: number; bottom: number; left: number };

/** Pixels per metre. 8: a 150 m site on a phone; 1200: 1 cm is 12 px. */
const MIN_SCALE = 8;
const MAX_SCALE = 1200;
/** Below this many px per metre the 10 cm grid would be noise, so only metre lines show. */
export const MINOR_GRID_SCALE = 70;
/** Area framed when the plan is empty (matches the 3D view's 10 x 10 m grid hint). */
const EMPTY_HALF = 5;

export const toScreen = (v: View, p: Point): Point => [p[0] * v.scale + v.ox, p[1] * v.scale + v.oy];
export const toPlan = (v: View, x: number, y: number): Point => [(x - v.ox) / v.scale, (y - v.oy) / v.scale];

/** Zooms by `factor` keeping the plan point under (sx, sy) where it is. */
export function zoomAt(v: View, sx: number, sy: number, factor: number): View {
  const scale = clamp(v.scale * factor, MIN_SCALE, MAX_SCALE);
  const k = scale / v.scale;
  return { scale, ox: sx - (sx - v.ox) * k, oy: sy - (sy - v.oy) * k };
}

export type Bounds = { x0: number; y0: number; x1: number; y1: number };

/** Everything drawn on the plan; the 10 x 10 m area around the origin when nothing is. */
export function layoutBounds(l: HomeLayout): Bounds {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  };
  for (const w of l.walls) { add(w.a[0], w.a[1]); add(w.b[0], w.b[1]); }
  for (const r of l.rooms) for (const p of r.polygon) add(p[0], p[1]);
  for (const f of l.furniture) add(f.position[0], f.position[2]);
  for (const f of l.fixtures) add(f.position[0], f.position[2]);
  if (x0 === Infinity) return { x0: -EMPTY_HALF, y0: -EMPTY_HALF, x1: EMPTY_HALF, y1: EMPTY_HALF };
  // A lone point or a single straight wall still gets some room around it.
  if (x1 - x0 < 2) { const c = (x0 + x1) / 2; x0 = c - 1; x1 = c + 1; }
  if (y1 - y0 < 2) { const c = (y0 + y1) / 2; y0 = c - 1; y1 = c + 1; }
  return { x0, y0, x1, y1 };
}

/**
 * The view that shows `b` whole inside the free part of the canvas, in its middle. `under`: something stands along the
 * bottom, this high: where there is height to spare the home moves up from it, never smaller for it.
 */
export function fitView(b: Bounds, size: Size, insets: Insets, pad = 28, under = 0): View {
  const w = Math.max(40, size.w - insets.left - insets.right - pad * 2);
  const h = Math.max(40, size.h - insets.top - insets.bottom - pad * 2);
  const scale = clamp(Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0)), MIN_SCALE, MAX_SCALE);
  const cx = insets.left + pad + w / 2;
  const spare = Math.max(0, h - (b.y1 - b.y0) * scale);
  const cy = insets.top + pad + (h - Math.min(under, spare)) / 2;
  return { scale, ox: cx - ((b.x0 + b.x1) / 2) * scale, oy: cy - ((b.y0 + b.y1) / 2) * scale };
}

// ---------- units shown in the UI ----------

/** Metres to whole centimetres, as shown in every field and label. */
export const cm = (m: number) => {
  const v = Math.round(m * 100);
  return Object.is(v, -0) ? 0 : v;
};
/** A length as people say it, exact to the centimetre: "10.4 m", "3.47 m", "81 cm". */
export const fmtLen = (m: number) => { const v = cm(m); return Math.abs(v) < 100 ? `${v} cm` : `${v / 100} m`; };
/** Degrees with at most one decimal. */
export const fmtDeg = (d: number) => {
  const v = Math.round(d * 10) / 10;
  return String(Object.is(v, -0) ? 0 : v);
};
/** Square metres with two decimals. */
export const fmtArea = (m2: number) => m2.toFixed(1);
