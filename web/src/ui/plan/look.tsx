/**
 * The Plan's picture look, drawn (docs/LAYOUT-EDITOR.md "The picture look", UI-PLAN-002): the
 * blurry photo or warm gradient behind the home, floor textures per room, soft daylight by the
 * windows, a top-down drawing per furniture kind and the front-door mark. Geometry is in
 * lib/plan-look.ts; PlanCanvas only places these layers.
 */
import { memo, useMemo, useState, useSyncExternalStore } from 'react';
import type { HomeLayout, LayoutRoom } from '../../../../shared/contract';
import { pointOnWall, wallLength, type Point } from '../../lib/layout-edit';
import { daylightPools, floorAngle, frontDoors, furnitureSymbol, pickBackdrop, TILE_M, type FloorKind, type SymbolShape } from '../../lib/plan-look';
import { allCachedRoomPhotos, subscribeRoomPhotos } from '../../lib/room-photos';
import { cachedWindowViews, subscribeWindowViews } from '../../lib/window-views';
import { useFloorTextures } from './textures';
import { toScreen, type View } from './viewport';

/** Small slow phones get the cheaper look (no shadows or daylight, small textures), as in the 3D view. */
export const lowEnd = () => typeof matchMedia === 'function' && matchMedia('(max-width: 767px)').matches && (navigator.hardwareConcurrency ?? 8) < 6;

const floorOf = (r: LayoutRoom): FloorKind => r.floor ?? 'wood';

/** The pattern defs and the textured floor of every room, under everything else. */
export function FloorLayer({ rooms, view, uid, low }: { rooms: readonly LayoutRoom[]; view: View; uid: string; low: boolean }) {
  const s = view.scale;
  const tex = useFloorTextures(rooms.map(floorOf), s, low);
  const angles = useMemo(() => rooms.map((r) => floorAngle(floorOf(r), r.polygon)), [rooms]);
  return (
    <g className="pl-floors" pointerEvents="none">
      <defs>
        {rooms.map((r, i) => {
          const f = floorOf(r), t = tex[f];
          if (!t) return null;
          const T = TILE_M[f];
          return (
            <pattern key={r.id} id={`${uid}-fl${i}`} patternUnits="userSpaceOnUse" width={T.w * s} height={T.h * s}
              patternTransform={`translate(${view.ox} ${view.oy}) rotate(${angles[i]})`}>
              <image href={t.url} width={T.w * s} height={T.h * s} preserveAspectRatio="none" />
            </pattern>
          );
        })}
      </defs>
      {rooms.map((r, i) => {
        const f = floorOf(r);
        const pts = r.polygon.map((q) => toScreen(view, q).join(',')).join(' ');
        return <polygon key={r.id} className="pl-floor" data-floor={f} points={pts} fill={tex[f] ? `url(#${uid}-fl${i})` : undefined} />;
      })}
    </g>
  );
}

/** Soft, still patches of daylight inside the outside windows, kept inside the rooms. */
export function DaylightLayer({ layout, view, uid }: { layout: HomeLayout; view: View; uid: string }) {
  const pools = useMemo(() => daylightPools(layout), [layout]);
  if (!pools.length) return null;
  const s = view.scale;
  return (
    <g className="pl-daylight" pointerEvents="none" clipPath={`url(#${uid}-rooms)`}>
      <defs>
        <clipPath id={`${uid}-rooms`}>
          {layout.rooms.map((r) => <polygon key={r.id} points={r.polygon.map((q) => toScreen(view, q).join(',')).join(' ')} />)}
        </clipPath>
        <radialGradient id={`${uid}-pool`}>
          <stop offset="0" className="pl-pool-0" />
          <stop offset="0.55" className="pl-pool-1" />
          <stop offset="1" className="pl-pool-2" />
        </radialGradient>
      </defs>
      {pools.map((p, i) => {
        const c = toScreen(view, p.c);
        return <ellipse key={i} cx={c[0]} cy={c[1]} rx={p.along * s} ry={p.across * s} fill={`url(#${uid}-pool)`} transform={`rotate(${p.deg} ${c[0]} ${c[1]})`} />;
      })}
    </g>
  );
}

function Shape({ sh }: { sh: SymbolShape }) {
  const cls = `pl-sy pl-sy-${sh.c}`;
  switch (sh.t) {
    case 'rect':
      return <rect className={cls} x={sh.x} y={sh.y} width={sh.w} height={sh.h} rx={sh.rx || undefined}
        transform={sh.rot ? `rotate(${sh.rot} ${sh.x + sh.w / 2} ${sh.y + sh.h / 2})` : undefined} />;
    case 'ellipse':
      return <ellipse className={cls} cx={sh.cx} cy={sh.cy} rx={sh.rx} ry={sh.ry} transform={sh.rot ? `rotate(${sh.rot} ${sh.cx} ${sh.cy})` : undefined} />;
    case 'line':
      return <line className={cls} x1={sh.x1} y1={sh.y1} x2={sh.x2} y2={sh.y2} />;
    case 'path':
      return <path className={cls} d={sh.d} />;
  }
}

/** One piece drawn top-down at its real size, in its own box (centre 0,0, before its turn). */
export const FurnitureArt = memo(function FurnitureArt({ kind, w, d, scale }: { kind: string; w: number; d: number; scale: number }) {
  const small = Math.min(w, d) * scale < 10;
  const shapes = useMemo(() => furnitureSymbol(kind, w, d, small ? 0 : Infinity), [kind, w, d, small]);
  return (
    <g className="pl-art" transform={`scale(${scale})`} pointerEvents="none">
      {shapes.map((sh, i) => <Shape key={i} sh={sh} />)}
    </g>
  );
});

/** A small arrow and "Front door" just outside each door in an outside wall. */
export function FrontDoorMarks({ layout, view }: { layout: HomeLayout; view: View }) {
  const doors = useMemo(() => frontDoors(layout), [layout]);
  const s = view.scale;
  return (
    <g className="pl-front" pointerEvents="none">
      {doors.map(({ wall, index, out }) => {
        const w = layout.walls[wall]!, o = w.openings![index]!;
        const len = wallLength(w);
        const u: Point = [(w.b[0] - w.a[0]) / len, (w.b[1] - w.a[1]) / len];
        const n: Point = [-u[1] * out, u[0] * out];
        const p = pointOnWall(w, o.at);
        const k = (w.thickness ?? 0.12) / 2;
        const A = toScreen(view, p);
        const off = k * s + 10;
        const tip: Point = [A[0] + n[0] * off, A[1] + n[1] * off];
        const back = 7, wing = 9;
        // A chevron pointing in, like the way in.
        const b: Point = [tip[0] + n[0] * back, tip[1] + n[1] * back];
        const d = `M${b[0] + u[0] * wing} ${b[1] + u[1] * wing} L${tip[0]} ${tip[1]} L${b[0] - u[0] * wing} ${b[1] - u[1] * wing}`;
        // The words run along the wall, just past the arrow, so they stay close to the home.
        const t: Point = [A[0] + n[0] * (off + 16), A[1] + n[1] * (off + 16)];
        let deg = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
        if (deg > 90) deg -= 180;
        if (deg <= -90) deg += 180;
        return (
          <g key={`${wall}-${index}`}>
            <path className="pl-front-arrow" d={d} />
            <text className="pl-front-label" x={t[0]} y={t[1]} textAnchor="middle" dominantBaseline="central" transform={`rotate(${deg} ${t[0]} ${t[1]})`}>Front door</text>
          </g>
        );
      })}
    </g>
  );
}

const roomPhotosNow = () => allCachedRoomPhotos();
const windowViewsNow = () => cachedWindowViews();

/** Behind the home: a blurry photo of the owner's own room when the app has one, else a warm gradient. Still while the plan moves. */
export function PlanBackdrop({ rooms, low }: { rooms: readonly LayoutRoom[]; low: boolean }) {
  const photos = useSyncExternalStore(subscribeRoomPhotos, roomPhotosNow, roomPhotosNow);
  const views = useSyncExternalStore(subscribeWindowViews, windowViewsNow, windowViewsNow);
  const url = useMemo(() => pickBackdrop(rooms, photos, views ?? []), [rooms, photos, views]);
  const [broken, setBroken] = useState<string | null>(null);
  const show = url && url !== broken ? url : null;
  return (
    <div className="pl-backdrop" aria-hidden="true" data-photo={!!show} data-low={low || undefined}>
      {show && <img className="pl-backdrop-img" src={show} alt="" decoding="async" onError={() => setBroken(show)} />}
      <div className="pl-backdrop-veil" />
    </div>
  );
}
