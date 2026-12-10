import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { Furniture, HomeLayout, Opening, Wall } from '../../../../shared/contract';
import { catalogItem, furnitureLabel, lampKind, UNKNOWN_FURNITURE_SIZE } from '../../lib/catalog';
import {
  addFixture, addFurniture, addOpening, addRoomPolygon, addRoomRect, addWall, distance, distanceToWall, DOOR_DEFAULTS,
  elementBounds, END_SNAP_RADIUS, insertVertex, LIMITS, moveFixture, moveFurniture, moveOpening, moveRoom, moveVertex,
  moveWall, moveWallEnd, nearestWallDistances, newId, pointOnWall, polygonArea, polygonCentroid, projectOnWall, r6,
  removeVertex, rotateFurniture, sameRef, snap, snapPoint, snapToWallEnds, wallEndsAt, wallJoints, wallLength,
  WALL_DEFAULTS, WINDOW_DEFAULTS, type ElementRef, type LayoutWarning, type Point, type WallEndRef,
} from '../../lib/layout-edit';
import type { Store } from '../../state/store';
import type { Draft, Tool, ToolOptions } from './types';
import { cm, fmtArea, fmtCm, MINOR_GRID_SCALE, toPlan, toScreen, zoomAt, type Size, type View } from './viewport';

/** Pointer travel (px) before a press becomes a drag rather than a tap. */
const SLOP = 4;
/** Screen distance (px) within which a tap counts as on the first corner (closes a room) or on a wall. */
const PICK_PX = 14;

type Hit =
  | { kind: 'element'; ref: ElementRef }
  | { kind: 'end'; wall: number; end: 'a' | 'b' }
  | { kind: 'vertex'; room: string; index: number }
  | { kind: 'mid'; room: string; edge: number }
  | { kind: 'rotate'; id: string };

/**
 * What a pointer press is doing. Drags keep where they started in screen pixels and convert it
 * with the view of each frame, so a view change mid-drag never shifts the item. Wall drags keep
 * the ends joined when they started (`joints`, `ends`) and the wall's ends after their last
 * frame (`sig`): if the wall changes under them (another device's edit merged in), they stop.
 */
type Gesture =
  | { type: 'pending'; id: number; sx: number; sy: number; plan: Point; hit: Hit | null; shift: boolean; wasSelected: boolean }
  | { type: 'pan'; id: number; sx: number; sy: number; ox: number; oy: number }
  | { type: 'move'; id: number; key: string; ref: ElementRef; sx: number; sy: number; origin: Point; joints?: { a: WallEndRef[]; b: WallEndRef[] }; sig?: string }
  | { type: 'slide'; id: number; key: string; wall: number; index: number; sx: number; sy: number; edge: number; sig: string }
  | { type: 'end'; id: number; key: string; wall: number; end: 'a' | 'b'; ends: WallEndRef[]; sig: string }
  | { type: 'vertex'; id: number; key: string; room: string; index: number }
  | { type: 'rotate'; id: number; key: string; furniture: string }
  | { type: 'rect'; id: number; start: Point }
  | { type: 'pinch'; d0: number; m0: Point; v0: View };

let gestureSeq = 0;

/** A wall's ends, to tell whether it is still the wall a gesture started on. */
const wallSig = (l: HomeLayout, i: number) => {
  const w = l.walls[i];
  return w ? `${w.a[0]},${w.a[1]},${w.b[0]},${w.b[1]}` : '';
};
/** Whole centimetres: what a drag stores with snapping off, so every stored value is one the fields show. */
const roundCm = (v: number) => r6(Math.round(v * 100) / 100);

type Props = {
  store: Store;
  layout: HomeLayout;
  view: View;
  size: Size;
  onView: (fn: (v: View) => View) => void;
  onSize: (s: Size) => void;
  tool: Tool;
  options: ToolOptions;
  snapStep: number;
  selection: ElementRef | null;
  onSelect: (ref: ElementRef | null) => void;
  draft: Draft | null;
  onDraft: (d: Draft | null) => void;
  /** Something was added with a tool; the page selects it. */
  onCreated: (ref: ElementRef) => void;
  /** A press starts (true) or the last pointer lifts (false): the page holds view changes meanwhile. */
  onGesture?: (active: boolean) => void;
  /** Picks a tool (the empty plan's buttons). */
  onTool?: (t: Tool) => void;
  warnings: LayoutWarning[];
  lightNames: Map<string, string>;
  children?: ReactNode;
};

/** Where a wall chain continues from: the end of the wall it last added, as it is now. */
export function draftFrom(d: Extract<Draft, { kind: 'wall' }>, l: HomeLayout): Point {
  const w = d.lastWall !== null ? l.walls[d.lastWall] : undefined;
  return w ? [w.b[0], w.b[1]] : d.from;
}

/** Adds the room a polygon draft outlines. Returns its ref, or null if it can't be drawn. */
export function commitPolygon(store: Store, points: Point[]): ElementRef | null {
  const id = newId('room');
  return store.editLayout((l) => addRoomPolygon(l, points, { id })) ? { type: 'room', id } : null;
}

const furnitureSize = (f: Furniture): [number, number, number] => f.size ?? catalogItem(f.kind)?.size ?? UNKNOWN_FURNITURE_SIZE;

/** Half extents on plan x and y of a rotated footprint (for wall-distance guides). */
function halfExtents(w: number, d: number, deg: number): Point {
  const t = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  return [(c * w + s * d) / 2, (s * w + c * d) / 2];
}

/** Keeps the direction from `from` to `p` on a multiple of 45° (Shift while drawing). */
function constrain(from: Point, p: Point, step: number): Point {
  const dx = p[0] - from[0], dy = p[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return p;
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const l = step > 0 ? snap(len, step) : Math.round(len * 100) / 100;
  return [from[0] + Math.cos(a) * l, from[1] + Math.sin(a) * l];
}

const readHit = (target: EventTarget | null): Hit | null => {
  const el = (target as Element | null)?.closest?.('[data-hit]') as SVGElement | null;
  if (!el) return null;
  const d = el.dataset;
  const i = Number(d.i);
  switch (d.hit) {
    case 'wall': return { kind: 'element', ref: { type: 'wall', index: i } };
    case 'opening': return { kind: 'element', ref: { type: 'opening', wall: Number(d.wall), index: i } };
    case 'room': return { kind: 'element', ref: { type: 'room', id: d.id! } };
    case 'furniture': return { kind: 'element', ref: { type: 'furniture', id: d.id! } };
    case 'fixture': return { kind: 'element', ref: { type: 'fixture', id: d.id! } };
    case 'end': return { kind: 'end', wall: i, end: d.end as 'a' | 'b' };
    case 'vertex': return { kind: 'vertex', room: d.id!, index: i };
    case 'mid': return { kind: 'mid', room: d.id!, edge: i };
    case 'rotate': return { kind: 'rotate', id: d.id! };
    default: return null;
  }
};

/** Nearest wall to `p` within a few pixels of its face, and how far along it `p` is. */
function wallUnder(l: HomeLayout, p: Point, scale: number): { wall: number; at: number } | null {
  let best: { wall: number; at: number } | null = null;
  let bestD = Infinity;
  l.walls.forEach((w, i) => {
    const len = wallLength(w);
    if (len < 0.1) return;
    const d = distanceToWall(w, p);
    const tol = (w.thickness ?? WALL_DEFAULTS.thickness) / 2 + PICK_PX / scale;
    if (d <= tol && d < bestD) { bestD = d; best = { wall: i, at: Math.min(len, Math.max(0, projectOnWall(w, p))) }; }
  });
  return best;
}

/** A scale bar length that reads well at about 90 px. */
function scaleBar(scale: number): { m: number; label: string } {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100];
  const m = steps.find((s) => s * scale >= 70) ?? 100;
  return { m, label: m < 1 ? `${Math.round(m * 100)} cm` : `${m} m` };
}

export function PlanCanvas(p: Props) {
  const { store, layout, view, size, tool, options, snapStep, selection, draft, warnings } = p;
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  /** The current press; setting it tells the page when a press starts and ends. */
  const gesture = useMemo(() => ({
    get current() { return gestureRef.current; },
    set current(g: Gesture | null) {
      const was = gestureRef.current !== null;
      gestureRef.current = g;
      if (was !== (g !== null)) latest.current.onGesture?.(g !== null);
    },
  }), []);
  const pointers = useRef(new Map<number, Point>());
  const [cursor, setCursor] = useState<Point | null>(null);
  const [rect, setRect] = useState<[Point, Point] | null>(null);
  const [moving, setMoving] = useState<ElementRef | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');

  // Latest props for the listeners that are bound once.
  const latest = useRef(p);
  latest.current = p;

  // ----- size -----
  useEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      latest.current.onSize({ w: Math.round(r.width), h: Math.round(r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ----- wheel and trackpad: pinch (ctrl/meta wheel, Safari gestures) zooms, two-finger scroll pans -----
  useEffect(() => {
    const svg = svgRef.current!;
    const local = (x: number, y: number): Point => {
      const r = svg.getBoundingClientRect();
      return [x - r.left, y - r.top];
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const [x, y] = local(e.clientX, e.clientY);
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * unit, dy = e.deltaY * unit;
      // A mouse wheel notch: whole steps on y only. Trackpads scroll in small or fractional steps.
      const mouseWheel = e.deltaMode !== 0 || (dx === 0 && Number.isInteger(dy) && Math.abs(dy) >= 50);
      if (e.ctrlKey || e.metaKey) latest.current.onView((v) => zoomAt(v, x, y, Math.exp(-dy * 0.01)));
      else if (mouseWheel) latest.current.onView((v) => zoomAt(v, x, y, Math.exp(-dy * 0.0015)));
      else latest.current.onView((v) => ({ ...v, ox: v.ox - dx, oy: v.oy - dy }));
    };
    // Safari on a Mac reports trackpad pinches as gesture events, not ctrl+wheel.
    let gestureBase: { v: View; at: Point } | null = null;
    type GestureEv = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      const g = e as GestureEv;
      gestureBase = { v: latest.current.view, at: local(g.clientX, g.clientY) };
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      if (!gestureBase) return;
      const { v, at } = gestureBase;
      latest.current.onView(() => zoomAt(v, at[0], at[1], (e as GestureEv).scale));
    };
    const onGestureEnd = (e: Event) => { e.preventDefault(); gestureBase = null; };
    svg.addEventListener('wheel', onWheel, { passive: false });
    svg.addEventListener('gesturestart', onGestureStart);
    svg.addEventListener('gesturechange', onGestureChange);
    svg.addEventListener('gestureend', onGestureEnd);
    return () => {
      svg.removeEventListener('wheel', onWheel);
      svg.removeEventListener('gesturestart', onGestureStart);
      svg.removeEventListener('gesturechange', onGestureChange);
      svg.removeEventListener('gestureend', onGestureEnd);
    };
  }, []);

  // Tool hints fade after a moment.
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(null), 2600);
    return () => clearTimeout(t);
  }, [hint]);

  // Leaving a drawing tool forgets the hover preview.
  useEffect(() => { setCursor(null); setRect(null); }, [tool]);

  const edit = (op: (l: HomeLayout) => HomeLayout, key?: string) => store.editLayout(op, key ? { coalesceKey: key } : {});

  /**
   * Snapped plan point: wall ends within 15 cm first (when asked, whatever the grid step), else
   * the grid; with the grid off, whole centimetres.
   */
  const snapAt = (q: Point, opts: { ends?: boolean; ignore?: WallEndRef[] } = {}): Point => {
    if (opts.ends) {
      const s = snapToWallEnds(store.get().layout, q, END_SNAP_RADIUS, opts.ignore ?? []);
      if (s !== q) return s;
    }
    return snapStep > 0 ? snapPoint(q, snapStep) : [roundCm(q[0]), roundCm(q[1])];
  };
  const snapLen = (v: number) => (snapStep > 0 ? snap(v, snapStep) : roundCm(v));

  /** Stops a drag whose wall changed under it; what it did so far stays, as one undo step. */
  const abortDrag = () => {
    gesture.current = null;
    store.endLayoutGesture();
    setMoving(null);
    setHint('The plan changed while you were dragging. Drag again.');
  };

  const localOf = (e: { clientX: number; clientY: number }): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  // ----- taps with a tool -----

  function tap(g: Extract<Gesture, { type: 'pending' }>) {
    const l = store.get().layout;
    const at = g.plan;
    switch (tool) {
      case 'select': {
        if (!g.hit) { p.onSelect(null); return; }
        if (g.hit.kind === 'mid') {
          const { room, edge } = g.hit;
          edit((x) => insertVertex(x, room, edge));
          return;
        }
        if (g.hit.kind === 'element') p.onSelect(g.hit.ref);
        return;
      }
      case 'wall': {
        if (draft?.kind !== 'wall') {
          const q = snapAt(at, { ends: true });
          p.onDraft({ kind: 'wall', start: q, from: q, lastWall: null });
          return;
        }
        const from = draftFrom(draft, l);
        const q = g.shift ? constrain(from, at, snapStep) : snapAt(at, { ends: true });
        if (distance(from, q) < 0.01) return;
        let index = -1;
        const ok = edit((x) => { const n = addWall(x, from, q); index = n.walls.length - 1; return n; });
        if (!ok) {
          setHint(distance(from, q) > LIMITS.size ? 'A wall can be at most 50 m long.' : l.walls.length >= LIMITS.walls ? 'The plan has the most walls it can hold.' : 'That wall is too short to draw.');
          return;
        }
        p.onCreated({ type: 'wall', index });
        // Back at the first point: the outline is closed, the chain ends.
        if (distance(q, draft.start) < 0.001) p.onDraft(null);
        else p.onDraft({ kind: 'wall', start: draft.start, from: q, lastWall: index });
        return;
      }
      case 'room': {
        const q = snapAt(at, { ends: true });
        if (draft?.kind !== 'polygon') { p.onDraft({ kind: 'polygon', points: [q] }); return; }
        const pts = draft.points;
        const first = pts[0]!;
        if (pts.length >= 3 && distance(first, q) * view.scale <= PICK_PX) {
          const ref = commitPolygon(store, pts);
          p.onDraft(null);
          if (ref) p.onCreated(ref); else setHint("That outline can't be drawn. Try again with corners further apart.");
          return;
        }
        const last = pts[pts.length - 1]!;
        if (distance(last, q) < 0.01) return;
        p.onDraft({ kind: 'polygon', points: [...pts, q] });
        return;
      }
      case 'door': case 'window': {
        const hitWall = wallUnder(l, at, view.scale);
        if (!hitWall) { setHint(`Tap on a wall to put a ${tool} in it.`); return; }
        // Snap the near edge (what the fields show and take), not the centre.
        const width = tool === 'door' ? DOOR_DEFAULTS.width : WINDOW_DEFAULTS.width;
        const pos = r6(snapLen(hitWall.at - width / 2) + width / 2);
        let index = -1;
        const ok = edit((x) => {
          const n = addOpening(x, hitWall.wall, tool, pos);
          index = (n.walls[hitWall.wall]?.openings?.length ?? 0) - 1;
          return n;
        });
        if (ok) p.onCreated({ type: 'opening', wall: hitWall.wall, index });
        else setHint('That wall has no room for another opening.');
        return;
      }
      case 'furniture': {
        const id = newId('fu');
        if (edit((x) => addFurniture(x, options.furnitureKind, snapAt(at), { id }))) p.onCreated({ type: 'furniture', id });
        else setHint('That piece could not be placed here.');
        return;
      }
      case 'lamp': {
        const id = newId('fx');
        const ok = edit((x) => addFixture(x, options.lampKind, snapAt(at), { id, hueLightId: options.lampLight ?? undefined }));
        if (ok) p.onCreated({ type: 'fixture', id });
        else setHint('That lamp could not be placed here.');
        return;
      }
    }
  }

  // ----- a press that moved: what it drags -----

  function promote(g: Extract<Gesture, { type: 'pending' }>): Gesture {
    const l = store.get().layout;
    const key = `plan-drag-${++gestureSeq}`;
    const pan: Gesture = { type: 'pan', id: g.id, sx: g.sx, sy: g.sy, ox: view.ox, oy: view.oy };
    if (tool === 'room' && draft?.kind !== 'polygon') return { type: 'rect', id: g.id, start: snapAt(g.plan, { ends: true }) };
    if (tool !== 'select' || !g.hit) return pan;
    const h = g.hit;
    switch (h.kind) {
      case 'end': {
        const w = l.walls[h.wall];
        if (!w) return pan;
        // The ends joined now go along for the whole drag, and only those.
        return { type: 'end', id: g.id, key, wall: h.wall, end: h.end, ends: wallEndsAt(l, w[h.end]), sig: wallSig(l, h.wall) };
      }
      case 'vertex': return { type: 'vertex', id: g.id, key, room: h.room, index: h.index };
      case 'mid': {
        if (!edit((x) => insertVertex(x, h.room, h.edge, snapAt(g.plan)), key)) return pan;
        return { type: 'vertex', id: g.id, key, room: h.room, index: h.edge + 1 };
      }
      case 'rotate': return { type: 'rotate', id: g.id, key, furniture: h.id };
      case 'element': {
        const ref = h.ref;
        // A room fills the floor: dragging it unselected would be a pan gone wrong.
        if (ref.type === 'room' && !g.wasSelected) return pan;
        if (ref.type === 'opening') {
          const w = l.walls[ref.wall];
          const o = w?.openings?.[ref.index];
          if (!w || !o) return pan;
          return { type: 'slide', id: g.id, key, wall: ref.wall, index: ref.index, sx: g.sx, sy: g.sy, edge: o.at - o.width / 2, sig: wallSig(l, ref.wall) };
        }
        const origin = originOf(l, ref);
        if (!origin) return pan;
        if (ref.type === 'furniture' || ref.type === 'fixture') setMoving(ref);
        if (ref.type === 'wall') return { type: 'move', id: g.id, key, ref, sx: g.sx, sy: g.sy, origin, joints: wallJoints(l, ref.index), sig: wallSig(l, ref.index) };
        return { type: 'move', id: g.id, key, ref, sx: g.sx, sy: g.sy, origin };
      }
    }
  }

  function originOf(l: HomeLayout, ref: ElementRef): Point | null {
    switch (ref.type) {
      case 'wall': { const w = l.walls[ref.index]; return w ? [w.a[0], w.a[1]] : null; }
      case 'room': { const r = l.rooms.find((x) => x.id === ref.id); return r?.polygon[0] ? [r.polygon[0][0], r.polygon[0][1]] : null; }
      case 'furniture': { const f = l.furniture.find((x) => x.id === ref.id); return f ? [f.position[0], f.position[2]] : null; }
      case 'fixture': { const f = l.fixtures.find((x) => x.id === ref.id); return f ? [f.position[0], f.position[2]] : null; }
      default: return null;
    }
  }

  function drag(g: Gesture, sx: number, sy: number, shift: boolean) {
    const cur = toPlan(view, sx, sy);
    switch (g.type) {
      case 'pan':
        p.onView((v) => ({ ...v, ox: g.ox + (sx - g.sx), oy: g.oy + (sy - g.sy) }));
        return;
      case 'rect':
        setRect([g.start, snapAt(cur, { ends: true })]);
        return;
      case 'move': {
        const start = toPlan(view, g.sx, g.sy);
        const target = snapAt([g.origin[0] + cur[0] - start[0], g.origin[1] + cur[1] - start[1]]);
        const ref = g.ref;
        if (ref.type === 'furniture') edit((l) => moveFurniture(l, ref.id, target), g.key);
        else if (ref.type === 'fixture') edit((l) => moveFixture(l, ref.id, target), g.key);
        else if (ref.type === 'wall') {
          if (wallSig(store.get().layout, ref.index) !== g.sig) { abortDrag(); return; }
          edit((l) => { const w = l.walls[ref.index]; return w ? moveWall(l, ref.index, target[0] - w.a[0], target[1] - w.a[1], g.joints) : l; }, g.key);
          g.sig = wallSig(store.get().layout, ref.index);
        } else if (ref.type === 'room') {
          edit((l) => {
            const c = l.rooms.find((r) => r.id === ref.id)?.polygon[0];
            return c ? moveRoom(l, ref.id, target[0] - c[0], target[1] - c[1]) : l;
          }, g.key);
        }
        return;
      }
      case 'slide': {
        if (wallSig(store.get().layout, g.wall) !== g.sig) { abortDrag(); return; }
        edit((l) => {
          const w = l.walls[g.wall];
          const o = w?.openings?.[g.index];
          if (!w || !o) return l;
          // Snap the near edge, the number the fields show and take.
          const edge = snapLen(g.edge + projectOnWall(w, cur) - projectOnWall(w, toPlan(view, g.sx, g.sy)));
          return moveOpening(l, g.wall, g.index, r6(edge + o.width / 2));
        }, g.key);
        return;
      }
      case 'end': {
        const l = store.get().layout;
        const w = l.walls[g.wall];
        if (!w) return;
        if (wallSig(l, g.wall) !== g.sig) { abortDrag(); return; }
        const other = g.end === 'a' ? w.b : w.a;
        const q = shift ? constrain(other, cur, snapStep) : snapAt(cur, { ends: true, ignore: g.ends });
        edit((x) => moveWallEnd(x, g.wall, g.end, q, g.ends), g.key);
        g.sig = wallSig(store.get().layout, g.wall);
        return;
      }
      case 'vertex':
        edit((l) => moveVertex(l, g.room, g.index, snapAt(cur, { ends: true })), g.key);
        return;
      case 'rotate': {
        const f = store.get().layout.furniture.find((x) => x.id === g.furniture);
        if (!f) return;
        const vx = cur[0] - f.position[0], vz = cur[1] - f.position[2];
        if (Math.hypot(vx, vz) < 1e-6) return;
        const raw = (Math.atan2(-vx, -vz) * 180) / Math.PI;
        const step = shift ? 15 : 1;
        edit((l) => rotateFurniture(l, g.furniture, Math.round(raw / step) * step), g.key);
        return;
      }
      default:
    }
  }

  // ----- pointer plumbing -----

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    const svg = svgRef.current!;
    svg.focus({ preventScroll: true });
    try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const [x, y] = localOf(e);
    pointers.current.set(e.pointerId, [x, y]);
    if (pointers.current.size === 2) { startPinch(); return; }
    if (pointers.current.size > 2) return;
    if (e.button === 1) { gesture.current = { type: 'pan', id: e.pointerId, sx: x, sy: y, ox: view.ox, oy: view.oy }; return; }
    const hit = readHit(e.target);
    const wasSelected = hit?.kind === 'element' && sameRef(hit.ref, selection);
    // Pressing an element selects it at once, so a drag that follows moves what is shown selected.
    if (tool === 'select' && hit?.kind === 'element' && !wasSelected && hit.ref.type !== 'room') p.onSelect(hit.ref);
    gesture.current = { type: 'pending', id: e.pointerId, sx: x, sy: y, plan: toPlan(view, x, y), hit, shift: e.shiftKey, wasSelected };
  };

  function startPinch() {
    const g = gesture.current;
    if (g && g.type !== 'pending' && g.type !== 'pan' && g.type !== 'pinch' && g.type !== 'rect') store.endLayoutGesture();
    setMoving(null);
    setRect(null);
    const [a, b] = [...pointers.current.values()] as [Point, Point];
    gesture.current = { type: 'pinch', d0: Math.max(1, distance(a, b)), m0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], v0: view };
  }

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const [x, y] = localOf(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, [x, y]);
    const g = gesture.current;
    if (!g) {
      if (tool !== 'select') {
        const q = toPlan(view, x, y);
        const from = draft?.kind === 'wall' ? draftFrom(draft, layout) : null;
        setCursor(e.shiftKey && from ? constrain(from, q, snapStep) : snapAt(q, { ends: tool === 'wall' || tool === 'room' }));
      }
      return;
    }
    if (g.type === 'pinch') {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      const m: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const z = zoomAt(g.v0, g.m0[0], g.m0[1], distance(a, b) / g.d0);
      p.onView(() => ({ scale: z.scale, ox: z.ox + m[0] - g.m0[0], oy: z.oy + m[1] - g.m0[1] }));
      return;
    }
    if (g.id !== e.pointerId) return;
    if (g.type === 'pending') {
      if (Math.hypot(x - g.sx, y - g.sy) < SLOP) return;
      const next = promote(g);
      gesture.current = next;
      drag(next, x, y, e.shiftKey);
      return;
    }
    drag(g, x, y, e.shiftKey);
  };

  const finish = (e: RPointerEvent<SVGSVGElement>, cancelled: boolean) => {
    pointers.current.delete(e.pointerId);
    try { svgRef.current?.releasePointerCapture(e.pointerId); } catch { /* released already */ }
    const g = gesture.current;
    if (!g) return;
    if (g.type === 'pinch') {
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    if (g.id !== e.pointerId) return;
    gesture.current = null;
    setMoving(null);
    if (g.type === 'pending') { if (!cancelled) tap(g); return; }
    if (g.type === 'rect') {
      setRect(null);
      if (cancelled) return;
      const end = snapAt(toPlan(view, ...localOf(e)), { ends: true });
      if (Math.abs(end[0] - g.start[0]) < 0.1 || Math.abs(end[1] - g.start[1]) < 0.1) { setHint('Drag a bigger rectangle, or tap the corners one by one.'); return; }
      const id = newId('room');
      if (edit((l) => addRoomRect(l, g.start, end, { id }))) p.onCreated({ type: 'room', id });
      return;
    }
    if (g.type !== 'pan') store.endLayoutGesture();
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool === 'wall' && draft) { p.onDraft(null); return; }
    if (tool === 'room' && draft?.kind === 'polygon') {
      if (draft.points.length >= 3) {
        const ref = commitPolygon(store, draft.points);
        if (ref) p.onCreated(ref);
      }
      p.onDraft(null);
      return;
    }
    // Double-click a room corner to remove it.
    const hit = readHit(e.target);
    if (tool === 'select' && hit?.kind === 'vertex') edit((l) => removeVertex(l, hit.room, hit.index));
  };

  // ----- drawing -----

  const s = view.scale;
  const S = (q: Point) => toScreen(view, q);
  const centre = useMemo<Point>(() => {
    const pts = layout.walls.flatMap((w) => [w.a, w.b]);
    return pts.length ? polygonCentroid(pts) : [0, 0];
  }, [layout.walls]);
  const warned = useMemo(() => new Set(warnings.map((w) => JSON.stringify(w.ref))), [warnings]);
  const isWarned = (ref: ElementRef) => warned.has(JSON.stringify(ref));
  const sel = selection;
  const bar = scaleBar(s);

  const roomNodes = layout.rooms.map((r) => {
    const pts = r.polygon.map(S);
    const selected = sel?.type === 'room' && sel.id === r.id;
    return (
      <g key={r.id}>
        <polygon
          className="pl-room" data-floor={r.floor ?? 'wood'} data-selected={selected} data-warn={isWarned({ type: 'room', id: r.id })}
          points={pts.map((q) => q.join(',')).join(' ')} data-hit="room" data-id={r.id}
        >
          <title>{r.name}</title>
        </polygon>
      </g>
    );
  });

  // Screen box of the selected piece, door or lamp: room names over it fade, so it reads clearly.
  const selBox = useMemo(() => {
    if (!sel || (sel.type !== 'furniture' && sel.type !== 'fixture' && sel.type !== 'opening')) return null;
    const b = elementBounds(layout, sel);
    if (!b) return null;
    const A = toScreen(view, [b[0], b[1]]), B = toScreen(view, [b[2], b[3]]);
    const pad = sel.type === 'furniture' ? 34 : 18; // the rotate handle and size tag sit just outside
    return [A[0] - pad, A[1] - pad, B[0] + pad, B[1] + pad] as const;
  }, [sel, layout, view]);

  // Room names sit above the furniture, with a halo, so they stay readable.
  const roomLabels = layout.rooms.map((r) => {
    const pts = r.polygon.map(S);
    const c = S(polygonCentroid(r.polygon));
    const xs = pts.map((q) => q[0]);
    const wide = Math.max(...xs) - Math.min(...xs);
    if (wide <= 64) return null;
    // A lamp at the room's centre (the usual ceiling light) would sit on the name: drop the name below it.
    const busy = layout.fixtures.some((f) => {
      const q = S([f.position[0], f.position[2]]);
      return Math.abs(q[0] - c[0]) < 44 && Math.abs(q[1] - c[1]) < 22;
    });
    if (busy) c[1] += 30;
    const half = Math.max(r.name.length * 3.6, 34) + 4;
    const under = !!selBox && c[0] + half > selBox[0] && c[0] - half < selBox[2] && c[1] + 22 > selBox[1] && c[1] - 18 < selBox[3];
    return (
      <text key={r.id} className="pl-room-label" data-under={under} x={c[0]} y={c[1]} textAnchor="middle">
        <tspan x={c[0]} dy="-0.2em">{r.name}</tspan>
        <tspan x={c[0]} dy="1.3em" className="pl-room-area">{fmtArea(polygonArea(r.polygon))} m²</tspan>
      </text>
    );
  });

  const wallNodes = layout.walls.map((w, i) => {
    const a = S(w.a), b = S(w.b);
    const t = Math.max(2, (w.thickness ?? WALL_DEFAULTS.thickness) * s);
    return (
      <g key={`w${i}`}>
        <line className="pl-wall" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={t} />
        <line className="pl-hit" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={Math.max(16, t)} data-hit="wall" data-i={i}>
          <title>{`Wall, ${fmtCm(wallLength(w))} cm`}</title>
        </line>
      </g>
    );
  });

  const openingNodes = layout.walls.flatMap((w, wi) => (w.openings ?? []).map((o, oi) => (
    <OpeningShape key={`o${wi}-${oi}`} wall={w} o={o} view={view} wi={wi} oi={oi}
      selected={sel?.type === 'opening' && sel.wall === wi && sel.index === oi} warn={isWarned({ type: 'opening', wall: wi, index: oi })} />
  )));

  const furnitureNode = (f: Furniture, lifted = false) => {
    const [w, , d] = furnitureSize(f);
    const c = S([f.position[0], f.position[2]]);
    const rot = f.rotation ?? 0;
    const W = Math.max(3, w * s), D = Math.max(3, d * s);
    const selected = sel?.type === 'furniture' && sel.id === f.id;
    const label = furnitureLabel(f.kind);
    // Names only where they fit inside the piece without crowding the room names.
    const along = Math.abs(Math.cos((rot * Math.PI) / 180)) > 0.7 ? W : D;
    const half = (label.length * 6.2) / 2 + 8;
    const underLamp = layout.fixtures.some((x) => {
      const q = S([x.position[0], x.position[2]]);
      return Math.abs(q[0] - c[0]) < half && Math.abs(q[1] - c[1]) < 14;
    });
    const fits = s >= 100 && !underLamp && along > label.length * 6.2 + 12 && Math.min(W, D) > 18;
    // The selected piece is drawn again on top of names and lamps (`lifted`, not a hit target).
    const hit = lifted ? {} : { 'data-hit': 'furniture', 'data-id': f.id };
    return (
      <g key={lifted ? `lift-${f.id}` : f.id} pointerEvents={lifted ? 'none' : undefined}>
        <g transform={`translate(${c[0]} ${c[1]}) rotate(${-rot})`}>
          <rect
            className="pl-furn" data-kind={f.kind} data-selected={selected} data-warn={isWarned({ type: 'furniture', id: f.id })}
            data-lifted={lifted || undefined}
            x={-W / 2} y={-D / 2} width={W} height={D} rx={Math.min(4, W / 6, D / 6)}
            {...hit}
          >
            {!lifted && <title>{`${label}, ${cm(w)} × ${cm(d)} cm`}</title>}
          </rect>
          {/* The back edge (local -z), so a piece's facing reads at a glance. */}
          <line className="pl-furn-back" x1={-W / 2 + 2} y1={-D / 2 + 1.5} x2={W / 2 - 2} y2={-D / 2 + 1.5} />
        </g>
        {fits && <text className="pl-furn-label" x={c[0]} y={c[1]} textAnchor="middle" dominantBaseline="central">{label}</text>}
      </g>
    );
  };
  const furnitureNodes = layout.furniture.map((f) => furnitureNode(f));

  const fixtureNodes = layout.fixtures.map((f) => {
    const c = S([f.position[0], f.position[2]]);
    const selected = sel?.type === 'fixture' && sel.id === f.id;
    const name = f.hueLightId ? p.lightNames.get(f.hueLightId) : undefined;
    return (
      <g key={f.id}>
        <circle className="pl-lamp-glow" cx={c[0]} cy={c[1]} r={14} data-linked={!!f.hueLightId} />
        <circle className="pl-lamp" cx={c[0]} cy={c[1]} r={6} data-linked={!!f.hueLightId} data-selected={selected} data-warn={isWarned({ type: 'fixture', id: f.id })} />
        <circle className="pl-hit-area" cx={c[0]} cy={c[1]} r={15} data-hit="fixture" data-id={f.id}>
          <title>{name ?? `${lampKind(f.kind).label} (not linked)`}</title>
        </circle>
        {selected && name && <text className="pl-lamp-label" x={c[0]} y={c[1] + 24} textAnchor="middle">{name}</text>}
      </g>
    );
  });

  // Wall lengths, on the outside of the home where possible.
  const dimNodes = layout.walls.map((w, i) => {
    const len = wallLength(w);
    const selected = sel?.type === 'wall' && sel.index === i;
    if (len * s < 44 && !selected) return null;
    const mid: Point = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
    let n: Point = [-(w.b[1] - w.a[1]) / len, (w.b[0] - w.a[0]) / len];
    if ((mid[0] + n[0] - centre[0]) ** 2 + (mid[1] + n[1] - centre[1]) ** 2 < (mid[0] - n[0] - centre[0]) ** 2 + (mid[1] - n[1] - centre[1]) ** 2) n = [-n[0], -n[1]];
    const off = ((w.thickness ?? WALL_DEFAULTS.thickness) / 2) * s + 11;
    const m = S(mid);
    const at: Point = [m[0] + n[0] * off, m[1] + n[1] * off];
    let ang = (Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    return (
      <text key={`d${i}`} className="pl-dim" data-selected={selected} data-wall-label={i} x={at[0]} y={at[1]}
        textAnchor="middle" dominantBaseline="central" transform={`rotate(${ang} ${at[0]} ${at[1]})`}>
        {fmtCm(len)}
      </text>
    );
  });

  // ----- selection overlay and handles -----
  const overlay: ReactNode[] = [];
  if (sel?.type === 'wall' && layout.walls[sel.index]) {
    const w = layout.walls[sel.index]!;
    const a = S(w.a), b = S(w.b);
    overlay.push(<line key="sel" className="pl-sel-line" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />);
    for (const end of ['a', 'b'] as const) {
      const q = end === 'a' ? a : b;
      overlay.push(
        <g key={end}>
          <circle className="pl-handle" cx={q[0]} cy={q[1]} r={7} />
          <circle className="pl-hit-area" cx={q[0]} cy={q[1]} r={20} data-hit="end" data-i={sel.index} data-end={end}>
            <title>{end === 'a' ? 'Wall start' : 'Wall end'}</title>
          </circle>
        </g>,
      );
    }
  }
  if (sel?.type === 'room') {
    const r = layout.rooms.find((x) => x.id === sel.id);
    if (r) {
      const pts = r.polygon.map(S);
      overlay.push(<polygon key="sel" className="pl-sel-poly" points={pts.map((q) => q.join(',')).join(' ')} />);
      pts.forEach((q, i) => {
        const nq = pts[(i + 1) % pts.length]!;
        if (Math.hypot(nq[0] - q[0], nq[1] - q[1]) > 44) {
          const m: Point = [(q[0] + nq[0]) / 2, (q[1] + nq[1]) / 2];
          overlay.push(
            <g key={`m${i}`} className="pl-mid">
              <circle className="pl-mid-dot" cx={m[0]} cy={m[1]} r={7} />
              <path className="pl-mid-plus" d={`M${m[0] - 3.5} ${m[1]}h7M${m[0]} ${m[1] - 3.5}v7`} />
              <circle className="pl-hit-area" cx={m[0]} cy={m[1]} r={16} data-hit="mid" data-id={r.id} data-i={i}><title>Add a corner here</title></circle>
            </g>,
          );
        }
      });
      // Each edge's length, outside the room, where there is room for it.
      const mid = polygonCentroid(pts);
      pts.forEach((q, i) => {
        const nq = pts[(i + 1) % pts.length]!;
        const len = Math.hypot(nq[0] - q[0], nq[1] - q[1]);
        if (len < 44) return;
        const m: Point = [(q[0] + nq[0]) / 2, (q[1] + nq[1]) / 2];
        let n: Point = [-(nq[1] - q[1]) / len, (nq[0] - q[0]) / len];
        if ((m[0] + n[0] - mid[0]) ** 2 + (m[1] + n[1] - mid[1]) ** 2 < (m[0] - n[0] - mid[0]) ** 2 + (m[1] - n[1] - mid[1]) ** 2) n = [-n[0], -n[1]];
        overlay.push(<SizeTag key={`e${i}`} at={[m[0] + n[0] * 24, m[1] + n[1] * 24]} text={fmtCm(distance(r.polygon[i]!, r.polygon[(i + 1) % r.polygon.length]!))} edge />);
      });
      pts.forEach((q, i) => overlay.push(
        <g key={`v${i}`}>
          <rect className="pl-handle" x={q[0] - 6} y={q[1] - 6} width={12} height={12} rx={3} />
          <circle className="pl-hit-area" cx={q[0]} cy={q[1]} r={18} data-hit="vertex" data-id={r.id} data-i={i}><title>{`Corner ${i + 1}`}</title></circle>
        </g>,
      ));
    }
  }
  if (sel?.type === 'furniture') {
    const f = layout.furniture.find((x) => x.id === sel.id);
    if (f) {
      const [w, , d] = furnitureSize(f);
      const c = S([f.position[0], f.position[2]]);
      const W = Math.max(3, w * s), D = Math.max(3, d * s);
      const reach = D / 2 + 28;
      overlay.push(furnitureNode(f, true));
      overlay.push(
        <g key="sel" transform={`translate(${c[0]} ${c[1]}) rotate(${-(f.rotation ?? 0)})`}>
          <rect className="pl-sel-rect" x={-W / 2 - 3} y={-D / 2 - 3} width={W + 6} height={D + 6} rx={5} />
          <line className="pl-rot-stem" x1={0} y1={-D / 2 - 3} x2={0} y2={-reach + 8} />
          <circle className="pl-handle pl-rot" cx={0} cy={-reach} r={8} />
          <path className="pl-rot-icon" d={`M-3.2 ${-reach - 1.5}a3.6 3.6 0 1 0 3.6-2.2`} />
          <circle className="pl-hit-area" cx={0} cy={-reach} r={20} data-hit="rotate" data-id={f.id}><title>Rotate</title></circle>
        </g>,
      );
      const h = halfExtents(w, d, f.rotation ?? 0);
      const below: Point = [c[0], c[1] + h[1] * s + 16];
      overlay.push(<SizeTag key="size" at={below} text={`${cm(w)} × ${cm(d)}`} />);
    }
  }
  if (sel?.type === 'fixture') {
    const f = layout.fixtures.find((x) => x.id === sel.id);
    if (f) {
      const c = S([f.position[0], f.position[2]]);
      overlay.push(<circle key="sel" className="pl-sel-ring" cx={c[0]} cy={c[1]} r={11} />);
    }
  }
  if (sel?.type === 'opening') {
    const w = layout.walls[sel.wall];
    const o = w?.openings?.[sel.index];
    if (w && o) {
      const m = S(pointOnWall(w, o.at));
      const len = wallLength(w);
      const nrm: Point = [-(w.b[1] - w.a[1]) / len, (w.b[0] - w.a[0]) / len];
      const off = ((w.thickness ?? WALL_DEFAULTS.thickness) / 2) * s + 22;
      overlay.push(<SizeTag key="size" at={[m[0] + nrm[0] * off, m[1] + nrm[1] * off]} text={`${cm(o.width)} wide`} />);
    }
  }

  // ----- distance to the walls while moving furniture or a lamp -----
  const guides: ReactNode[] = [];
  if (moving && (moving.type === 'furniture' || moving.type === 'fixture')) {
    const item = moving.type === 'furniture' ? layout.furniture.find((x) => x.id === moving.id) : layout.fixtures.find((x) => x.id === moving.id);
    if (item) {
      const at: Point = [item.position[0], item.position[2]];
      let half: Point = [0, 0];
      if (moving.type === 'furniture') {
        const [w, , d] = furnitureSize(item as Furniture);
        half = halfExtents(w, d, (item as Furniture).rotation ?? 0);
      }
      const dist = nearestWallDistances(layout, at, half);
      const dirs = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;
      for (const k of Object.keys(dirs) as (keyof typeof dirs)[]) {
        const dd = dist[k];
        if (dd === null || dd > 20) continue;
        const [dx, dy] = dirs[k];
        const from: Point = [at[0] + dx * half[0], at[1] + dy * half[1]];
        const to: Point = [from[0] + dx * dd, from[1] + dy * dd];
        const A = S(from), B = S(to);
        guides.push(
          <g key={k} className="pl-guide" data-dir={k}>
            <line x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />
            <SizeTag at={[(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]} text={fmtCm(dd)} quiet />
          </g>,
        );
      }
    }
  }

  // ----- previews while drawing -----
  const preview: ReactNode[] = [];
  if (tool === 'wall' && draft?.kind === 'wall') {
    const from = draftFrom(draft, layout);
    const F = S(from);
    preview.push(<circle key="start" className="pl-draft-dot" cx={F[0]} cy={F[1]} r={5} />);
    if (cursor) {
      const C = S(cursor);
      preview.push(<line key="l" className="pl-draft-line" x1={F[0]} y1={F[1]} x2={C[0]} y2={C[1]} strokeWidth={Math.max(2, WALL_DEFAULTS.thickness * s)} />);
      const len = distance(from, cursor);
      if (len > 0) preview.push(<SizeTag key="len" at={[(F[0] + C[0]) / 2, (F[1] + C[1]) / 2 - 18]} text={fmtCm(len)} />);
    }
  }
  if (tool === 'room' && draft?.kind === 'polygon') {
    const pts = draft.points.map(S);
    const all = cursor ? [...pts, S(cursor)] : pts;
    preview.push(<polyline key="poly" className="pl-draft-poly" points={all.map((q) => q.join(',')).join(' ')} />);
    pts.forEach((q, i) => preview.push(<circle key={`p${i}`} className={i === 0 && pts.length >= 3 ? 'pl-draft-close' : 'pl-draft-dot'} cx={q[0]} cy={q[1]} r={i === 0 && pts.length >= 3 ? 9 : 4.5} />));
    if (cursor && draft.points.length) {
      const last = draft.points[draft.points.length - 1]!;
      const L = S(last), C = S(cursor);
      preview.push(<SizeTag key="len" at={[(L[0] + C[0]) / 2, (L[1] + C[1]) / 2 - 18]} text={fmtCm(distance(last, cursor))} />);
    }
  }
  if (rect) {
    const [a, b] = rect;
    const A = S([Math.min(a[0], b[0]), Math.min(a[1], b[1])]);
    const B = S([Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
    preview.push(<rect key="rect" className="pl-draft-rect" x={A[0]} y={A[1]} width={B[0] - A[0]} height={B[1] - A[1]} />);
    preview.push(<SizeTag key="w" at={[(A[0] + B[0]) / 2, A[1] - 14]} text={fmtCm(Math.abs(b[0] - a[0]))} />);
    preview.push(<SizeTag key="h" at={[B[0] + 26, (A[1] + B[1]) / 2]} text={fmtCm(Math.abs(b[1] - a[1]))} />);
  }
  if (cursor && !rect && (tool === 'door' || tool === 'window')) {
    const hw = wallUnder(layout, cursor, s);
    const w = hw ? layout.walls[hw.wall] : undefined;
    if (hw && w) {
      const width = tool === 'door' ? 0.9 : 1.2;
      const len = wallLength(w);
      const at = Math.min(Math.max(hw.at, width / 2), len - width / 2);
      const A = S(pointOnWall(w, at - width / 2)), B = S(pointOnWall(w, at + width / 2));
      preview.push(<line key="ghost" className="pl-ghost-opening" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={Math.max(4, (w.thickness ?? 0.12) * s + 2)} />);
    }
  }
  if (cursor && tool === 'furniture') {
    const [w, , d] = catalogItem(options.furnitureKind)?.size ?? UNKNOWN_FURNITURE_SIZE;
    const C = S(cursor);
    preview.push(<rect key="ghost" className="pl-ghost" x={C[0] - (w * s) / 2} y={C[1] - (d * s) / 2} width={w * s} height={d * s} rx={3} />);
  }
  if (cursor && tool === 'lamp') {
    const C = S(cursor);
    preview.push(<circle key="ghost" className="pl-ghost" cx={C[0]} cy={C[1]} r={7} />);
  }
  if (cursor && (tool === 'wall' || tool === 'room')) {
    const C = S(cursor);
    preview.push(<circle key="cur" className="pl-cursor" cx={C[0]} cy={C[1]} r={3.5} />);
  }

  // ----- grid -----
  const empty = tool === 'select' && !draft && !layout.walls.length && !layout.rooms.length && !layout.furniture.length && !layout.fixtures.length;
  const minor = s >= MINOR_GRID_SCALE;
  const M = s; // 1 m in px
  const origin = S([0, 0]);

  return (
    <div className="plan-canvas" ref={wrapRef}>
      <svg
        ref={svgRef} width={size.w} height={size.h} className="plan-svg" data-tool={tool} tabIndex={0}
        role="application" aria-roledescription="floor plan" aria-label="Floor plan, drawn to scale. Sizes in centimetres."
        onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)} onPointerCancel={(e) => finish(e, true)}
        onPointerLeave={() => { if (!gesture.current) setCursor(null); }}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <pattern id={`${uid}-minor`} width={M / 10} height={M / 10} patternUnits="userSpaceOnUse" x={view.ox} y={view.oy}>
            <path d={`M ${M / 10} 0 L 0 0 0 ${M / 10}`} className="pl-grid-minor" />
          </pattern>
          <pattern id={`${uid}-major`} width={M} height={M} patternUnits="userSpaceOnUse" x={view.ox} y={view.oy}>
            <path d={`M ${M} 0 L 0 0 0 ${M}`} className="pl-grid-major" />
          </pattern>
        </defs>
        <rect className="pl-bg" width={size.w} height={size.h} />
        {minor && <rect width={size.w} height={size.h} fill={`url(#${uid}-minor)`} pointerEvents="none" />}
        <rect width={size.w} height={size.h} fill={`url(#${uid}-major)`} pointerEvents="none" />
        <path className="pl-origin" d={`M${origin[0] - 8} ${origin[1]}h16M${origin[0]} ${origin[1] - 8}v16`} />
        <g>{roomNodes}</g>
        <g>{wallNodes}</g>
        <g>{openingNodes}</g>
        <g>{furnitureNodes}</g>
        <g pointerEvents="none">{roomLabels}</g>
        <g>{fixtureNodes}</g>
        <g pointerEvents="none">{dimNodes}</g>
        <g pointerEvents="none">{guides}</g>
        <g pointerEvents="none">{preview}</g>
        <g>{overlay}</g>
      </svg>
      <div className="plan-scale" aria-hidden="true">
        <span className="plan-scale-bar" style={{ width: bar.m * s }} />
        <span>{bar.label}</span>
        <span className="plan-scale-unit">Sizes in cm</span>
      </div>
      {hint && <div className="plan-hint glass" role="status">{hint}</div>}
      {empty && (
        <div className="plan-empty">
          <div className="plan-empty-card glass" role="region" aria-labelledby={`${uid}-empty`}>
            <h2 id={`${uid}-empty`}>Draw your home</h2>
            <p>Start with the outer walls, then add rooms, doors and windows. Every size can be typed exactly.</p>
            <div className="plan-empty-actions">
              <button className="btn primary" onClick={() => p.onTool?.('wall')}>Draw walls</button>
              <button className="btn" onClick={() => p.onTool?.('room')}>Draw a room</button>
            </div>
          </div>
        </div>
      )}
      {p.children}
    </div>
  );
}

function SizeTag({ at, text, quiet, edge }: { at: Point; text: string; quiet?: boolean; edge?: boolean }) {
  const w = text.length * 6.8 + 12;
  return (
    <g className={quiet ? 'pl-tag quiet' : 'pl-tag'} data-edge={edge || undefined} pointerEvents="none">
      <rect x={at[0] - w / 2} y={at[1] - 9.5} width={w} height={19} rx={9.5} />
      <text x={at[0]} y={at[1]} textAnchor="middle" dominantBaseline="central">{text}</text>
    </g>
  );
}

function OpeningShape({ wall: w, o, view, wi, oi, selected, warn }: { wall: Wall; o: Opening; view: View; wi: number; oi: number; selected: boolean; warn: boolean }) {
  const len = wallLength(w);
  if (len === 0) return null;
  const s = view.scale;
  const t = Math.max(2, (w.thickness ?? WALL_DEFAULTS.thickness) * s);
  const A = toScreen(view, pointOnWall(w, o.at - o.width / 2));
  const B = toScreen(view, pointOnWall(w, o.at + o.width / 2));
  const u: Point = [(B[0] - A[0]) / Math.max(1e-9, Math.hypot(B[0] - A[0], B[1] - A[1])), (B[1] - A[1]) / Math.max(1e-9, Math.hypot(B[0] - A[0], B[1] - A[1]))];
  const n: Point = [-u[1], u[0]];
  const W = o.width * s;
  let shape: ReactNode;
  if (o.kind === 'window') {
    const k = t * 0.32;
    shape = (
      <>
        <line className="pl-win" x1={A[0] + n[0] * k} y1={A[1] + n[1] * k} x2={B[0] + n[0] * k} y2={B[1] + n[1] * k} />
        <line className="pl-win" x1={A[0] - n[0] * k} y1={A[1] - n[1] * k} x2={B[0] - n[0] * k} y2={B[1] - n[1] * k} />
        <line className="pl-win pl-win-glass" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />
      </>
    );
  } else {
    // Hinged at the start side, swinging to the wall's left.
    const L: Point = [A[0] + n[0] * W, A[1] + n[1] * W];
    const cross = (B[0] - A[0]) * (L[1] - A[1]) - (B[1] - A[1]) * (L[0] - A[0]);
    shape = (
      <>
        <line className="pl-door-leaf" x1={A[0]} y1={A[1]} x2={L[0]} y2={L[1]} />
        <path className="pl-door-swing" d={`M ${B[0]} ${B[1]} A ${W} ${W} 0 0 ${cross > 0 ? 1 : 0} ${L[0]} ${L[1]}`} />
      </>
    );
  }
  return (
    <g data-selected={selected} data-warn={warn} className="pl-opening">
      <line className="pl-gap" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={t + 1.5} />
      {shape}
      {selected && <line className="pl-sel-line" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />}
      <line className="pl-hit" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={Math.max(18, t + 8)} data-hit="opening" data-wall={wi} data-i={oi}>
        <title>{`${o.kind === 'door' ? 'Door' : 'Window'}, ${cm(o.width)} cm`}</title>
      </line>
    </g>
  );
}
