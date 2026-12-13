import type { Furniture, LayoutRoom, Wall } from '../../../../shared/contract';
import type { Point } from '../../lib/layout-edit';
import type { Shot } from '../../lib/shot-planner';

/** Bounds of a room's outline, padded, as an SVG viewBox in metres. */
function viewBoxFor(poly: Point[], pad = 0.8): string {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  const w = Math.max(...xs) - Math.min(...xs) + 2 * pad, h = Math.max(...ys) - Math.min(...ys) + 2 * pad;
  return `${x0} ${y0} ${w} ${h}`;
}

/** What the small plan draws: room outlines and wall lines (a whole HomeLayout, or the phone's copy of the tour's plan). */
export type MiniLayout = {
  rooms: readonly Pick<LayoutRoom, 'id' | 'polygon'>[];
  walls: readonly Pick<Wall, 'a' | 'b' | 'thickness'>[];
};

const pts = (poly: Point[]) => poly.map((p) => p.join(',')).join(' ');

/**
 * A small plan of one room (the rest of the home faint around it), with where to stand and which way
 * to point for a photo, or the furniture and lamps proposed for it. Plan metres, plan y down.
 */
export function MiniPlan(p: {
  layout: MiniLayout;
  room: Pick<LayoutRoom, 'id' | 'polygon'>;
  shot?: Shot;
  furniture?: { key: string; f: Pick<Furniture, 'position' | 'rotation' | 'size'>; on: boolean; selected?: boolean }[];
  lamps?: { key: string; at: Point; on: boolean; selected?: boolean }[];
  /** One side (wall i runs from corner i to corner i + 1) or one corner of the room to mark (docs/ROOM-PHOTOS.md). */
  mark?: { wall?: number | null; corner?: number | null };
  label: string;
}) {
  const poly = p.room.polygon as Point[];
  const s = p.shot;
  // An added photo has no place to stand; one of Lumen's asks ("take this photo") has one.
  const placed = s && (s.kind !== 'extra' || s.stand[0] !== s.look[0] || s.stand[1] !== s.look[1]);
  const arrow = s && s.kind !== 'ceiling' ? arrowPath(s.stand, s.look) : null;
  const n = poly.length;
  const mw = p.mark?.wall, mc = p.mark?.corner;
  const markWall = mw !== null && mw !== undefined && mw >= 0 && mw < n ? [poly[mw]!, poly[(mw + 1) % n]!] as const : null;
  const markCorner = mc !== null && mc !== undefined && mc >= 0 && mc < n ? poly[mc]! : null;
  return (
    <svg className="imp-mini" viewBox={viewBoxFor(poly)} role="img" aria-label={p.label} preserveAspectRatio="xMidYMid meet">
      {p.layout.rooms.filter((r) => r.id !== p.room.id).map((r) => (
        <polygon key={r.id} points={pts(r.polygon as Point[])} className="imp-mini-other" />
      ))}
      <polygon points={pts(poly)} className="imp-mini-room" />
      {p.layout.walls.map((w, i) => (
        <line key={i} x1={w.a[0]} y1={w.a[1]} x2={w.b[0]} y2={w.b[1]} className="imp-mini-wall" strokeWidth={Math.max(0.08, w.thickness ?? 0.12)} />
      ))}
      {p.furniture?.map(({ key, f, on, selected }) => {
        const [w, , d] = f.size ?? [0.6, 0.6, 0.6];
        return (
          <rect key={key} x={-w / 2} y={-d / 2} width={w} height={d} rx={0.04}
            transform={`translate(${f.position[0]} ${f.position[2]}) rotate(${-(f.rotation ?? 0)})`}
            className="imp-mini-item" data-on={on} data-selected={selected || undefined} />
        );
      })}
      {p.lamps?.map(({ key, at, on, selected }) => (
        <circle key={key} cx={at[0]} cy={at[1]} r={0.14} className="imp-mini-lamp" data-on={on} data-selected={selected || undefined} />
      ))}
      {markWall && <line x1={markWall[0][0]} y1={markWall[0][1]} x2={markWall[1][0]} y2={markWall[1][1]} className="imp-mini-mark" />}
      {markCorner && <circle cx={markCorner[0]} cy={markCorner[1]} r={0.3} className="imp-mini-mark-corner" />}
      {s && placed && (
        <g className="imp-mini-shot">
          {arrow && <path d={arrow} className="imp-mini-arrow" />}
          <circle cx={s.stand[0]} cy={s.stand[1]} r={0.26} className="imp-mini-halo" />
          <circle cx={s.stand[0]} cy={s.stand[1]} r={0.14} className="imp-mini-dot" />
          {s.kind === 'ceiling' && <circle cx={s.stand[0]} cy={s.stand[1]} r={0.42} className="imp-mini-up" />}
        </g>
      )}
    </svg>
  );
}

/** A line from just past the dot towards the target, with a head, 1.6 m long at most. */
function arrowPath(a: Point, b: Point): string {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 0.3) return '';
  const ux = dx / len, uy = dy / len;
  const l = Math.min(1.6, len * 0.7);
  const s: Point = [a[0] + ux * 0.3, a[1] + uy * 0.3];
  const e: Point = [a[0] + ux * l, a[1] + uy * l];
  const h = 0.28, wv = 0.18;
  const l1: Point = [e[0] - ux * h - uy * wv, e[1] - uy * h + ux * wv];
  const l2: Point = [e[0] - ux * h + uy * wv, e[1] - uy * h - ux * wv];
  return `M${s[0]} ${s[1]}L${e[0]} ${e[1]}M${l1[0]} ${l1[1]}L${e[0]} ${e[1]}L${l2[0]} ${l2[1]}`;
}
