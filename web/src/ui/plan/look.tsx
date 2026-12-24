/**
 * The Plan's picture look, drawn (docs/LAYOUT-EDITOR.md "The picture look", UI-PLAN-002): the
 * blurry photo or warm gradient behind the home, floor textures per room, soft daylight by the
 * windows, a top-down drawing per furniture kind and the front-door mark. Geometry is in
 * lib/plan-look.ts; PlanCanvas only places these layers.
 */
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Furniture, HomeLayout, LayoutRoom } from '../../../../shared/contract';
import { pointOnWall, wallLength, type Point } from '../../lib/layout-edit';
import { furnitureShadow } from '../../lib/plan-light';
import { frontDoors, furnitureSymbol, homePlankAngle, pickBackdrop, TILE_M, type FloorKind, type SymbolShape } from '../../lib/plan-look';
import { SURFACE_FILES } from '../../engine/materials/files';
import { OVER, planTops } from '../../lib/plan-tops';
import { PATTERN_M, useLightMap, useLookPatterns } from './lightmap';
import { allCachedRoomPhotos, subscribeRoomPhotos } from '../../lib/room-photos';
import { cachedWindowViews, subscribeWindowViews } from '../../lib/window-views';
import { useFloorTextures } from './textures';
import type { Rect } from './labels';
import { toScreen, type Size, type View } from './viewport';

const floorOf = (r: LayoutRoom): FloorKind => r.floor ?? 'wood';

/** The 3D home's own wood floors (engine/materials/palette.ts `floorMaterial`): planks where you sleep, herringbone elsewhere. */
const SLEEP = new Set<LayoutRoom['archetype']>(['bedroom', 'kids_bedroom', 'closet', 'balcony']);
const woodOf = (r: LayoutRoom) => {
  const wood = SURFACE_FILES[SLEEP.has(r.archetype) ? 'oak_plank' : 'oak_herringbone'];
  return { url: `${(import.meta.env?.BASE_URL as string | undefined) ?? '/'}assets/room/${wood.small.color}`, size: wood.size };
};

/** The pattern defs and the textured floor of every room, under everything else. */
export function FloorLayer({ rooms, view, uid, low }: { rooms: readonly LayoutRoom[]; view: View; uid: string; low: boolean }) {
  const s = view.scale;
  const tex = useFloorTextures(rooms.map(floorOf), s, low);
  const photos = usePictures([...new Set(rooms.filter((r) => floorOf(r) === 'wood').map((r) => woodOf(r).url))].join('|'));
  // One plank direction through the whole home, as one floor laid through open rooms.
  const plank = useMemo(() => homePlankAngle(rooms) ?? 0, [rooms]);
  const angles = rooms.map((r) => (floorOf(r) === 'wood' ? plank : 0));
  return (
    <g className="pl-floors" pointerEvents="none">
      <defs>
        {rooms.map((r, i) => {
          const f = floorOf(r), t = tex[f];
          if (f === 'wood' && photos) {
            const wood = woodOf(r), W = wood.size * s;
            return (
              <pattern key={r.id} id={`${uid}-fl${i}`} patternUnits="userSpaceOnUse" width={W} height={W} patternTransform={`translate(${view.ox} ${view.oy}) rotate(${angles[i]})`}>
                <image href={wood.url} width={W + 0.5} height={W + 0.5} preserveAspectRatio="none" />
                <rect width={W + 0.5} height={W + 0.5} fill="#ffd0a0" fillOpacity="0.3" />
              </pattern>
            );
          }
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
        const fill = tex[f] || (f === 'wood' && photos) ? `url(#${uid}-fl${i})` : undefined;
        // A hairline of the same floor round the edge closes the faint seam two rooms' edges leave between them.
        return <polygon key={r.id} className="pl-floor" data-floor={f} points={pts} fill={fill} stroke={fill} strokeWidth={fill ? 1.2 : undefined} />;
      })}
    </g>
  );
}

/**
 * The still light over the floors (lightmap.ts): soft shade by the walls, one broad soft sunlit patch
 * per sunny window, soft light by the other windows. One image, so moving the plan stays quick.
 */
export function LightLayer({ layout, view, low }: { layout: HomeLayout; view: View; low: boolean }) {
  const map = useLightMap(layout, low);
  if (!map) return null;
  const A = toScreen(view, [map.x0, map.y0]);
  const s = view.scale;
  return (
    <image className="pl-light" href={map.url} x={A[0]} y={A[1]} width={(map.x1 - map.x0) * s} height={(map.y1 - map.y0) * s}
      preserveAspectRatio="none" pointerEvents="none" />
  );
}

/** The home's soft shadow on the backdrop (lightmap.ts), under the floors, so the plan lifts like a board. */
export function UnderLayer({ layout, view, low }: { layout: HomeLayout; view: View; low: boolean }) {
  const map = useLightMap(layout, low);
  const u = map?.under;
  if (!u) return null;
  const A = toScreen(view, [u.x0, u.y0]);
  const s = view.scale;
  return (
    <image className="pl-under" href={u.url} x={A[0]} y={A[1]} width={(u.x1 - u.x0) * s} height={(u.y1 - u.y0) * s}
      preserveAspectRatio="none" pointerEvents="none" />
  );
}

/** Screen boxes (unturned bounds) of the standing furniture; rugs only when asked (they lie flat). */
export function furnitureBoxes(items: readonly Furniture[], view: View, sizeOf: (f: Furniture) => [number, number, number], rugs = false): Rect[] {
  return items.filter((f) => rugs || f.kind !== 'rug').map((f) => {
    const [w, , d] = sizeOf(f);
    const a = ((f.rotation ?? 0) * Math.PI) / 180;
    const hw = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * d) / 2, hd = (Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * d) / 2;
    const c = toScreen(view, [f.position[0], f.position[2]]), s = view.scale;
    return { l: c[0] - hw * s, r: c[0] + hw * s, t: c[1] - hd * s, b: c[1] + hd * s };
  });
}

const ROUND = new Set(['plant']);
const isRound = (kind: string, w: number, d: number) =>
  ROUND.has(kind) || (kind === 'dining_table' && Math.abs(w - d) / Math.max(w, d) < 0.12) || (kind === 'coffee_table' && w / d < 2.2);

/**
 * The shadows under the furniture, from the same sun as the light: a tight dark edge where each piece
 * meets the floor, and a soft shadow cast down and to the right, longer for taller pieces.
 */
export function FurnitureShadows({ items, view, uid, sizeOf }: { items: readonly Furniture[]; view: View; uid: string; sizeOf: (f: Furniture) => [number, number, number] }) {
  const s = view.scale;
  const clampPx = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const shapes = items.filter((f) => f.kind !== 'rug').map((f) => {
    const [w, h, d] = sizeOf(f);
    const sh = furnitureShadow({ kind: f.kind, size: [w, h, d], position: f.position });
    const c = toScreen(view, [f.position[0], f.position[2]]);
    const rot = f.rotation ?? 0;
    const W = w * s, D = d * s;
    const round = isRound(f.kind, w, d);
    const body = (grow: number) => round
      // A plant's leaves are open and stand clear of the floor: a smaller shadow than its full width.
      ? <ellipse cx={0} cy={0} rx={(W / 2) * (f.kind === 'plant' ? 0.7 : 1) + grow} ry={(D / 2) * (f.kind === 'plant' ? 0.7 : 1) + grow} />
      : <rect x={-W / 2 - grow} y={-D / 2 - grow} width={W + grow * 2} height={D + grow * 2} rx={Math.min(W, D) * 0.12 + grow} />;
    return { f, c, rot, sh, body, tall: h >= 1.2 };
  });
  const cast = (tall: boolean) => shapes.filter((x) => x.tall === tall).map(({ f, c, rot, sh, body }) => (
    <g key={f.id} transform={`translate(${c[0] + sh.dx * s} ${c[1] + sh.dy * s}) rotate(${-rot})`}>{body(0)}</g>
  ));
  const std = (m: number, hi: number) => clampPx(m * s, 1, hi);
  return (
    <g className="pl-shadows" pointerEvents="none">
      <defs>
        <filter id={`${uid}-cast`} x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation={std(0.035, 7)} /></filter>
        <filter id={`${uid}-casttall`} x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation={std(0.06, 11)} /></filter>
        <filter id={`${uid}-contact`} x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation={std(0.012, 2)} /></filter>
      </defs>
      <g className="pl-shadow-cast" filter={`url(#${uid}-casttall)`}>{cast(true)}</g>
      <g className="pl-shadow-cast" filter={`url(#${uid}-cast)`}>{cast(false)}</g>
      <g className="pl-shadow-contact" filter={`url(#${uid}-contact)`}>
        {shapes.map(({ f, c, rot, body }) => <g key={f.id} transform={`translate(${c[0]} ${c[1]}) rotate(${-rot})`}>{body(clampPx(0.012 * s, 0.6, 2))}</g>)}
      </g>
    </g>
  );
}

/**
 * Gradients and textures the furniture drawings share (CSS points at them by id): a cushion's soft
 * light, a top lit from the back, a sunk bowl, wood grain, stone speckle, a rug's weave, a lamp's glow.
 */
export function LookDefs() {
  const p = useLookPatterns();
  const pat = (id: string, url: string, [w, h]: readonly [number, number]) => (
    <pattern id={id} patternUnits="userSpaceOnUse" width={w} height={h}>
      <image href={url} width={w} height={h} preserveAspectRatio="none" />
    </pattern>
  );
  return (
    <>
      <radialGradient id="pl-g-puff" cx="0.42" cy="0.4" r="0.7">
        <stop offset="0" stopColor="#fff" stopOpacity="0.36" />
        <stop offset="0.6" stopColor="#fff" stopOpacity="0.04" />
        <stop offset="1" stopColor="#3a2414" stopOpacity="0.2" />
      </radialGradient>
      {/* A cushion's soft roll: even in the middle, darker towards every edge where it rounds over. */}
      <radialGradient id="pl-g-seat" cx="0.5" cy="0.5" r="0.72">
        <stop offset="0.45" stopColor="#3a2414" stopOpacity="0" />
        <stop offset="0.85" stopColor="#3a2414" stopOpacity="0.1" />
        <stop offset="1" stopColor="#3a2414" stopOpacity="0.22" />
      </radialGradient>
      <linearGradient id="pl-g-shade" x1="0.15" y1="0" x2="0.85" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity="0.2" />
        <stop offset="0.5" stopColor="#fff" stopOpacity="0" />
        <stop offset="1" stopColor="#2b1a0c" stopOpacity="0.14" />
      </linearGradient>
      <linearGradient id="pl-g-basin" x1="0" y1="0" x2="0.3" y2="1">
        <stop offset="0" stopColor="#2b2620" stopOpacity="0.32" />
        <stop offset="0.35" stopColor="#2b2620" stopOpacity="0.08" />
        <stop offset="1" stopColor="#fff" stopOpacity="0.25" />
      </linearGradient>
      <radialGradient id="pl-g-lampglow">
        <stop offset="0" stopColor="#ffd9a0" stopOpacity="0.42" />
        <stop offset="0.45" stopColor="#ffd9a0" stopOpacity="0.16" />
        <stop offset="1" stopColor="#ffd9a0" stopOpacity="0" />
      </radialGradient>
      {p && pat('pl-p-grain', p.grain, PATTERN_M.grain)}
      {p && pat('pl-p-speck', p.speck, PATTERN_M.speck)}
      {p && pat('pl-p-weave', p.weave, PATTERN_M.weave)}
      {p && pat('pl-p-rug', p.rug, PATTERN_M.rug)}
    </>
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

/** Pictures that are here (true) or did not come (false): a piece never flashes from its drawing to nothing. */
const pictures = new Map<string, boolean>();
const waiting = new Map<string, Promise<boolean>>();
function fetchPicture(url: string): Promise<boolean> {
  let job = waiting.get(url);
  if (!job) {
    job = new Promise<boolean>((done) => {
      const img = new Image();
      img.onload = () => done(true);
      img.onerror = () => done(false);
      img.src = url;
    }).then((ok) => { pictures.set(url, ok); return ok; });
    waiting.set(url, job);
  }
  return job;
}

/** Whether all of these pictures (addresses joined by |) are here; asks for the ones that are not. */
function usePictures(key: string): boolean {
  const here = () => !!key && key.split('|').every((u) => pictures.get(u));
  const [, again] = useState(0);
  useEffect(() => {
    if (!key || here()) return;
    let live = true;
    void Promise.all(key.split('|').map(fetchPicture)).then(() => { if (live) again((n) => n + 1); });
    return () => { live = false; };
  }, [key]);
  return here();
}

/**
 * One piece from above at its real size, in its own box (centre 0,0, before its turn): the picture of the 3D home's own
 * model (lib/plan-tops.ts); until it is here, or where none fits, a drawing.
 */
export const FurnitureArt = memo(function FurnitureArt({ kind, w, d, scale, atDesk, sink, hob }: { kind: string; w: number; d: number; scale: number; atDesk?: boolean; sink?: number | null; hob?: number | null }) {
  const tops = useMemo(() => planTops(kind, w, d, { atDesk, sink, hob }), [kind, w, d, atDesk, sink, hob]);
  const ready = usePictures(tops?.map((t) => t.url).join('|') ?? '');
  const small = Math.min(w, d) * scale < 10;
  const shapes = useMemo(() => furnitureSymbol(kind, w, d, small ? 0 : Infinity), [kind, w, d, small]);
  if (tops && ready) {
    return (
      <g className="pl-art" data-picture transform={`scale(${scale})`} pointerEvents="none">
        {tops.map((t) => {
          const W = t.w * (1 + t.over * 2), D = t.d * (1 + OVER * 2);
          return <image key={t.url} href={t.url} x={t.x - W / 2} y={-D / 2} width={W} height={D} preserveAspectRatio="none" />;
        })}
      </g>
    );
  }
  return (
    <g className="pl-art" transform={`scale(${scale})`} pointerEvents="none">
      {shapes.map((sh, i) => <Shape key={i} sh={sh} />)}
    </g>
  );
});

/** "Front door", with a small arrow where there is room, just outside each door in an outside wall. */
export function FrontDoorMarks({ layout, view, size }: { layout: HomeLayout; view: View; size?: Size }) {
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
        let deg = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
        if (deg > 90) deg -= 180;
        if (deg <= -90) deg += 180;
        // The words run along the wall, just past the arrow, so they stay close to the home. Where the screen ends before
        // that they stand in the arrow's place: an arrow alone says nothing.
        const spot = (far: number): Point => [A[0] + n[0] * far, A[1] + n[1] * far];
        const reach: Point = [Math.abs(u[0]) * 35 + Math.abs(n[0]) * 7, Math.abs(u[1]) * 35 + Math.abs(n[1]) * 7];
        const fits = (q: Point) => !size || [0, 1].every((i) => q[i]! > reach[i]! && q[i]! < (i ? size.h : size.w) - reach[i]!);
        const past = spot(off + 16), instead = spot(k * s + 9), t = fits(past) ? past : fits(instead) ? instead : null;
        return (
          <g key={`${wall}-${index}`}>
            {t !== instead && <path className="pl-front-arrow" d={d} />}
            {t && <text className="pl-front-label" x={t[0]} y={t[1]} textAnchor="middle" dominantBaseline="central" transform={`rotate(${deg} ${t[0]} ${t[1]})`}>Front door</text>}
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
