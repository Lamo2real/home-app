import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { clampPx, lineLengthPx, type Px, type ScaleLine } from '../../lib/import-scale';
import { metres } from '../../lib/import-scale';
import type { PlanResult } from '../../lib/layoutImport';

/** `pageMm`: the page's size on paper (a PDF page, or an SVG in real units), sent with the read for a printed 1:100. */
export type Picture = { blob: Blob; width: number; height: number; url: string; pageMm?: [number, number] };

/**
 * Image pixels per screen pixel of an SVG drawn at the picture's own size (to keep handles 48 px).
 * The picture is fitted inside the SVG's box ('meet'), so the side that runs out of room first sets
 * the scale: on a wide screen with a tall picture that is the height, not the width.
 */
function usePxPerScreen(w: number, h: number) {
  const ref = useRef<SVGSVGElement>(null);
  const [k, setK] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setK(Math.max(w / r.width, h / r.height));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [w, h]);
  return { ref, k };
}

function toImage(svg: SVGSVGElement, x: number, y: number): Px {
  const m = svg.getScreenCTM();
  if (!m) return [0, 0];
  const p = new DOMPoint(x, y).matrixTransform(m.inverse());
  return [p.x, p.y];
}

/** The plan picture with the scale line: drag either end onto something you know the length of. */
export function ScaleCanvas({ pic, line, onLine }: { pic: Picture; line: ScaleLine; onLine: (l: ScaleLine) => void }) {
  const { ref, k } = usePxPerScreen(pic.width, pic.height);
  const drag = useRef<{ end: 'a' | 'b'; id: number } | null>(null);
  const move = useCallback((end: 'a' | 'b', p: Px) => onLine({ ...line, [end]: clampPx([Math.round(p[0]), Math.round(p[1])], pic.width, pic.height) }), [line, onLine, pic]);

  const down = (end: 'a' | 'b') => (e: RPointerEvent<SVGElement>) => {
    e.preventDefault();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { end, id: e.pointerId };
  };
  const onMove = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !ref.current) return;
    move(d.end, toImage(ref.current, e.clientX, e.clientY));
  };
  const up = (e: RPointerEvent<SVGSVGElement>) => { if (drag.current?.id === e.pointerId) drag.current = null; };
  const key = (end: 'a' | 'b') => (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 10 : 1) * Math.max(1, Math.round(k));
    const d: Record<string, Px> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    move(end, [line[end][0] + v[0], line[end][1] + v[1]]);
  };

  const r = 24 * k; // a 48 px circle on screen
  const len = Math.round(lineLengthPx(line));
  return (
    <svg
      ref={ref} className="imp-image" viewBox={`0 0 ${pic.width} ${pic.height}`} role="group" aria-label="Your floor plan with the measuring line"
      onPointerMove={onMove} onPointerUp={up} onPointerCancel={up}
    >
      <image href={pic.url} width={pic.width} height={pic.height} />
      <line x1={line.a[0]} y1={line.a[1]} x2={line.b[0]} y2={line.b[1]} className="imp-scale-halo" strokeWidth={7 * k} />
      <line x1={line.a[0]} y1={line.a[1]} x2={line.b[0]} y2={line.b[1]} className="imp-scale-line" strokeWidth={3 * k} />
      {(['a', 'b'] as const).map((end) => (
        <g key={end} className="imp-scale-end" data-end={end}>
          <circle cx={line[end][0]} cy={line[end][1]} r={r} className="imp-scale-hit"
            tabIndex={0} role="slider" aria-label={end === 'a' ? 'Start of the line' : 'End of the line'}
            aria-valuetext={`${Math.round(line[end][0])}, ${Math.round(line[end][1])}; line ${len} pixels`} aria-valuenow={len}
            onPointerDown={down(end)} onKeyDown={key(end)} />
          <circle cx={line[end][0]} cy={line[end][1]} r={8 * k} className="imp-scale-knob" pointerEvents="none" />
        </g>
      ))}
    </svg>
  );
}

/** What the owner chose to leave out, and which piece is selected on the proposal. */
export type ProposalPick = { type: 'room' | 'wall'; id: string } | null;

/** The proposal over the plan picture: rooms, walls, doors and windows. Tap a room or a wall to change it. */
export function ProposalCanvas(p: {
  pic: Picture; plan: PlanResult; removedRooms: Set<string>; removedWalls: Set<string>; names: Record<string, string>;
  pick: ProposalPick; onPick: (p: ProposalPick) => void;
}) {
  const { pic, plan } = p;
  const { ref, k } = usePxPerScreen(pic.width, pic.height);
  const px = (cm: number) => cm / plan.cmPerPx;
  const pt = (c: readonly number[]) => `${px(c[0]!)},${px(c[1]!)}`;
  return (
    <svg ref={ref} className="imp-image" viewBox={`0 0 ${pic.width} ${pic.height}`} role="group" aria-label="What Lumen found on your plan">
      <image href={pic.url} width={pic.width} height={pic.height} opacity={0.55} />
      {plan.rooms.map((r) => {
        const off = p.removedRooms.has(r.id);
        const sel = p.pick?.type === 'room' && p.pick.id === r.id;
        return (
          <polygon key={r.id} points={r.polygon.map(pt).join(' ')} className="imp-prop-room" data-off={off || undefined} data-selected={sel || undefined}
            strokeWidth={2 * k} onClick={() => p.onPick(sel ? null : { type: 'room', id: r.id })} data-room={r.id} data-press="" />
        );
      })}
      {plan.walls.map((w) => {
        const off = p.removedWalls.has(w.id);
        const sel = p.pick?.type === 'wall' && p.pick.id === w.id;
        const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1;
        const ux = (w.b[0] - w.a[0]) / len, uy = (w.b[1] - w.a[1]) / len;
        return (
          <g key={w.id} data-off={off || undefined} data-selected={sel || undefined} className="imp-prop-wall">
            <line x1={px(w.a[0])} y1={px(w.a[1])} x2={px(w.b[0])} y2={px(w.b[1])} className="imp-prop-wall-line"
              strokeWidth={Math.max(5 * k, px(w.thicknessCm ?? 12))} />
            {(w.openings ?? []).map((o, i) => {
              const c0 = o.atCm, c1 = o.atCm + o.widthCm; // atCm is where the opening starts, from end a
              return (
                <line key={i} className="imp-prop-opening" data-kind={o.kind} strokeWidth={Math.max(5 * k, px(w.thicknessCm ?? 12))}
                  x1={px(w.a[0] + ux * c0)} y1={px(w.a[1] + uy * c0)} x2={px(w.a[0] + ux * c1)} y2={px(w.a[1] + uy * c1)} />
              );
            })}
            {/* A wide invisible stroke: a wall is easy to tap. */}
            <line x1={px(w.a[0])} y1={px(w.a[1])} x2={px(w.b[0])} y2={px(w.b[1])} className="imp-prop-hit" strokeWidth={48 * k}
              onClick={() => p.onPick(sel ? null : { type: 'wall', id: w.id })} data-wall={w.id} data-press="" />
          </g>
        );
      })}
      {plan.rooms.map((r) => {
        if (p.removedRooms.has(r.id)) return null;
        const xs = r.polygon.map((c) => c[0]), ys = r.polygon.map((c) => c[1]);
        const cx = px(xs.reduce((a, b) => a + b, 0) / xs.length), cy = px(ys.reduce((a, b) => a + b, 0) / ys.length);
        return <text key={r.id} x={cx} y={cy} className="imp-prop-label" fontSize={15 * k} pointerEvents="none">{p.names[r.id] ?? r.name}</text>;
      })}
      {/* The printed measurement the scale was read from, so the owner can see which one it was. */}
      {plan.scale?.source === 'dimensions' && plan.scale.example && (() => {
        const { a, b, cm } = plan.scale.example;
        return (
          <g className="imp-prop-measure" data-testid="scale-measure" pointerEvents="none">
            <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="imp-scale-halo" strokeWidth={7 * k} />
            <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} className="imp-scale-line" strokeWidth={3 * k} />
            {[a, b].map((e, i) => <circle key={i} cx={e[0]} cy={e[1]} r={5 * k} className="imp-scale-knob" />)}
            <text x={(a[0] + b[0]) / 2} y={(a[1] + b[1]) / 2 - 10 * k} className="imp-prop-label" fontSize={14 * k}>{metres(cm)}</text>
          </g>
        );
      })()}
    </svg>
  );
}
