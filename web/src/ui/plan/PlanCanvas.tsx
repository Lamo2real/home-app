import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import { bulbsOf } from '../../lib/bulbs';
import { bodies, clashes, clashWords, outline, thingKey } from '../../lib/clash';
import { fit, REACH, strays } from '../../lib/fit';
import { useWhy } from '../useWhy';
import type { Fixture, Furniture, HomeLayout, Opening, Wall } from '../../../../shared/contract';
import { catalogItem, furnitureLabel, furnitureSize, lampKind, lengthRange, resolveFixture, UNKNOWN_FURNITURE_SIZE } from '../../lib/catalog';
import {
  addFixture, addFurniture, addOpeningFitted, addRoomPolygon, addRoomRect, addWall, addWallsAlong, distance, distanceToWall,
  elementBounds, END_SNAP_RADIUS, fitOpeningAt, insertVertex, LIMITS, moveFixture, moveFurniture, moveRoom, moveVertex,
  moveWallCarry, moveWallEnd, nearestWallDistances, nearTop, newId, nextRoomName, pointOnWall, polygonArea, polygonCentroid, projectOnWall, r6,
  removeVertex, resizeFurnitureAt, resizeOpeningEdge, rotateFurniture, sameRef, setFixtureLine, setFixtureRotation, setRoomEdgeLength, setWallLengthKeep,
  slideOpening, snap, snapPoint, snapToWallEnds, topAt, updateRoom, wallAngle, wallEndsAt, wallJoints, wallLength,
  pointInPolygon, wallMount, WALL_DEFAULTS, type ElementRef, type LayoutWarning, type Point, type WallEndRef,
} from '../../lib/layout-edit';
import { furniturePoints, isSquareAngle, layoutSnapTargets, rotationBetween, snapMove, snapToTargets, SNAP_PX, SNAP_PX_TOUCH, stretchLine, type SnapResult, type SnapTargets } from '../../lib/snap';
import { boundsOf, refKey, refsInBox, translateMany, unionBounds } from '../../lib/multi';
import { ALL_SHOWN, changeable, groupOf, isLocked, layerOf, lockedRefs, pickable, withGroups, type LayerId, type LayerView } from '../../lib/arrange';
import { arrangeRows, barActions, menuRows, placeBar, type ActionId } from '../../lib/plan-actions';
import { PlanMenu, SelectionBar } from './SelectionBar';
import { playSound } from '../../lib/sound';
import type { Store } from '../../state/store';
import { navigate } from '../context';
import { CmField, TextField } from './fields';
import { isTouchNow } from './input';
import { aroundOf, type Around } from '../../engine/furniture/context';
import { doorSwings, type DoorSwing } from '../../engine/furniture/wall-plan';
import { FloorLayer, FrontDoorMarks, FurnitureArt, furnitureBoxes, FurnitureShadows, LightLayer, LookDefs, PlanBackdrop, UnderLayer } from './look';
import { lowEnd } from '../media';
import { frontDoors, gridShown, hasDrawing, innerWall } from '../../lib/plan-look';
import { dimBox, doorTagOutside, labelBox, overlaps, placeDoorTag, placeLabel, type DoorTag, type Rect } from './labels';
import { along, chandelierReach, facing, fixtureBounds, isLineKind, lineEnds, rotationAlong, WALL_PLATE } from './lamps';
import { LampSign } from '../parts/LampSign';
import type { Draft, Tool, ToolOptions } from './types';
import { cm, fmtArea, fmtLen, MINOR_GRID_SCALE, toPlan, toScreen, zoomAt, type Size, type View } from './viewport';

/** Radius (px) of the target round an end handle: 48 px across, the smallest a finger should get. */
const END_HIT = 24;
/** A piece narrower than two size-handle circles on screen (px) wears them outside, so its middle still moves it. */
const NARROW = 72;
/** A tap this near a table top with a finger (screen px) is a tap on the table, for a table lamp. */
const TABLE_REACH = 12;
/** Unit normal (screen) of the line a-b, turned a quarter to the left. */
const unitNormal = (a: Point, b: Point): Point => {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l];
};
/** An angle as the fields show it: one decimal, dropped when whole. */
const fmtDeg = (deg: number) => `${Math.round(deg * 10) / 10}°`;

/** Pointer travel (px) before a press becomes a drag rather than a tap. */
const SLOP = 4;
/** Screen distance (px) within which a tap counts as on the first corner (closes a room) or on a wall. */
const PICK_PX = 14;

type Hit =
  | { kind: 'element'; ref: ElementRef }
  | { kind: 'end'; wall: number; end: 'a' | 'b' }
  | { kind: 'fend'; id: string; end: 'a' | 'b' }
  | { kind: 'vertex'; room: string; index: number }
  | { kind: 'mid'; room: string; edge: number }
  | { kind: 'rotate'; id: string }
  | { kind: 'oend'; wall: number; index: number; side: 'start' | 'end' }
  | { kind: 'fside'; id: string; sx: -1 | 0 | 1; sy: -1 | 0 | 1 }
  | { kind: 'edge'; room: string; edge: number }
  | { kind: 'wlen'; wall: number };

/**
 * What a pointer press is doing. Drags keep where they started in screen pixels and convert it
 * with the view of each frame, so a view change mid-drag never shifts the item. Wall drags keep
 * the ends joined when they started (`joints`, `ends`) and the wall's ends after their last
 * frame (`sig`): if the wall changes under them (another device's edit merged in), they stop.
 */
type Gesture =
  | { type: 'pending'; id: number; sx: number; sy: number; plan: Point; hit: Hit | null; shift: boolean; meta: boolean; alt: boolean; wasSelected: boolean; stack: ElementRef[]; touch: boolean }
  | { type: 'pan'; id: number; sx: number; sy: number; ox: number; oy: number }
  | { type: 'move'; id: number; key: string; ref: ElementRef; sx: number; sy: number; origin: Point; joints?: { a: WallEndRef[]; b: WallEndRef[] }; sig?: string; snap?: Smart & { anchors: Point[] } }
  | { type: 'slide'; id: number; key: string; wall: number; index: number; sx: number; sy: number; edge: number; sig: string }
  | { type: 'end'; id: number; key: string; wall: number; end: 'a' | 'b'; ends: WallEndRef[]; sig: string; snap: Smart; grab: Point }
  | { type: 'fend'; id: number; key: string; fixture: string; end: 'a' | 'b'; fixed: Point; grab: Point; snap: Smart }
  | { type: 'vertex'; id: number; key: string; room: string; index: number; snap: Smart; grab?: Point }
  | { type: 'rotate'; id: number; key: string; furniture: string }
  | { type: 'oresize'; id: number; key: string; wall: number; index: number; side: 'start' | 'end'; sig: string }
  | { type: 'fresize'; id: number; key: string; furniture: string; c: Point; rot: number; size: [number, number, number]; hx: -1 | 0 | 1; hy: -1 | 0 | 1; grab: Point; riders: Fixture[] }
  | { type: 'rect'; id: number; start: Point }
  | { type: 'line'; id: number; start: Point; snap: Smart; exact: boolean }
  | { type: 'box'; id: number; start: Point; add: boolean }
  | { type: 'moveMany'; id: number; key: string; refs: ElementRef[]; sx: number; sy: number; applied: Point }
  | { type: 'pinch'; d0: number; m0: Point; v0: View };

let gestureSeq = 0;

/** What a drag snaps to (built once when it starts) and its reach in screen pixels. */
type Smart = { targets: SnapTargets; px: number };
/** What the plan shows while a drag is snapped: a marker on the target and thin guide lines. */
type SnapShow = { kind: SnapResult['kind']; target: Point; segment?: { a: Point; b: Point }; guides: [Point, Point][] };
/** Modifier keys of a drag frame: Shift keeps 45° steps, Alt (Option) drags freely without snapping. */
type Mods = { shift: boolean; alt: boolean };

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
  /** "Use my Hue rooms" on an empty plan; absent where there are no Hue rooms to draw it from. */
  onHueRooms?: () => void;
  /** Everything under the last tap (top first, rooms left out): the page offers the others as "Also here". */
  onAlsoHere?: (refs: ElementRef[]) => void;
  /** A finger lifted after a tap on the plan: the page ignores the click the browser sends after it. */
  onTouchTap?: () => void;
  /** Snap to walls, corners and other things while dragging (the tool bar's Stick); off: the grid only. */
  stick?: boolean;
  /** Two or more things picked at once (docs/LAYOUT-EDITOR.md "Many at once"), and how to change that. */
  group?: ElementRef[];
  onGroup?: (refs: ElementRef[]) => void;
  /** "Many" is on: taps add and take away, and a drag on the floor draws a box, also with a finger. */
  many?: boolean;
  /** Which end of a selected wall stays put when its length is typed (drawn as a pin). */
  wallKeep?: 'a' | 'b' | 'mid';
  /** Runs an action from the bar next to the selection or the menu (docs/LAYOUT-EDITOR.md "The bar, the menu and the keys"). */
  onAction?: (id: ActionId) => void;
  /** Which buttons float next to what is picked, when that changes: none when the bar does not show. */
  onBarShown?: (ids: ActionId[]) => void;
  /** Something has been copied, so Paste can be offered. */
  canPaste?: boolean;
  /** Which kinds of thing are hidden or locked on this device (docs/LAYOUT-EDITOR.md "Layers, lock and groups"). */
  layers?: LayerView;
  warnings: LayoutWarning[];
  lightNames: Map<string, string>;
  /** The Hue lights that are on now: only their lamps glow. */
  lightsOn: ReadonlySet<string>;
  /** What the app last said about a change it refused or moved. */
  note?: { words: string; ref: ElementRef | null; n: number } | null;
  children?: ReactNode;
  /** The owner's plan picture, drawn faintly under everything for tracing (docs/LAYOUT-IMPORT.md). */
  /** `offset`: the picture's top-left corner on the plan, metres. */
  underlay?: { src: string; widthPx: number; heightPx: number; cmPerPx: number; opacity: number; offset?: [number, number] } | null;
};

/** Where a wall chain continues from: the end of the wall it last added, as it is now. */
function draftFrom(d: Extract<Draft, { kind: 'wall' }>, l: HomeLayout): Point {
  const w = d.lastWall !== null ? l.walls[d.lastWall] : undefined;
  return w ? [w.b[0], w.b[1]] : d.from;
}

/** Adds the room a polygon draft outlines. Returns its ref, or null if it can't be drawn. */
export function commitPolygon(store: Store, points: Point[], walls = true): ElementRef | null {
  const id = newId('room');
  const ok = store.editLayout((l) => {
    const n = addRoomPolygon(l, points, { id, name: nextRoomName(l) });
    return n !== l && walls ? addWallsAlong(n, n.rooms[n.rooms.length - 1]!.polygon) : n;
  });
  return ok ? { type: 'room', id } : null;
}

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

/** A plan point in the frame of a piece standing at `c`, turned `rot` degrees (drawn with rotate(-rot) on screen). */
function inPiece(q: Point, c: Point, rot: number): Point {
  const t = (rot * Math.PI) / 180, dx = q[0] - c[0], dy = q[1] - c[1];
  return [dx * Math.cos(t) - dy * Math.sin(t), dx * Math.sin(t) + dy * Math.cos(t)];
}

/** The thing a hit belongs to: a handle's owner, or the thing itself. */
function ownerOf(h: Hit): ElementRef {
  switch (h.kind) {
    case 'element': return h.ref;
    case 'end': case 'wlen': return { type: 'wall', index: h.wall };
    case 'oend': return { type: 'opening', wall: h.wall, index: h.index };
    case 'fend': return { type: 'fixture', id: h.id };
    case 'vertex': case 'edge': return { type: 'room', id: h.room };
    case 'mid': return { type: 'room', id: h.room };
    case 'rotate': case 'fside': return { type: 'furniture', id: h.id };
  }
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
    case 'fend': return { kind: 'fend', id: d.id!, end: d.end as 'a' | 'b' };
    case 'vertex': return { kind: 'vertex', room: d.id!, index: i };
    case 'mid': return { kind: 'mid', room: d.id!, edge: i };
    case 'rotate': return { kind: 'rotate', id: d.id! };
    case 'oend': return { kind: 'oend', wall: Number(d.wall), index: i, side: d.side as 'start' | 'end' };
    case 'fside': return { kind: 'fside', id: d.id!, sx: Number(d.sx) as -1 | 0 | 1, sy: Number(d.sy) as -1 | 0 | 1 };
    case 'edge': return { kind: 'edge', room: d.id!, edge: i };
    case 'wlen': return { kind: 'wlen', wall: i };
    default: return null;
  }
};

/** Nearest wall to `p` within a few pixels of its face, and how far along it `p` is. */
function wallUnder(l: HomeLayout, p: Point, scale: number, reachPx = PICK_PX): { wall: number; at: number } | null {
  let best: { wall: number; at: number } | null = null;
  let bestD = Infinity;
  l.walls.forEach((w, i) => {
    const len = wallLength(w);
    if (len < 0.1) return;
    const d = distanceToWall(w, p);
    const tol = (w.thickness ?? WALL_DEFAULTS.thickness) / 2 + reachPx / scale;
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
  const busyRef = useRef<((busy: boolean) => void) | null>(null);
  /** A drag or a drawing is under way: the bar next to the selection hides meanwhile. */
  const [busy, setBusy] = useState(false);
  busyRef.current = setBusy;
  /** The current press; setting it tells the page when a press starts and ends. */
  const gesture = useMemo(() => ({
    get current() { return gestureRef.current; },
    set current(g: Gesture | null) {
      const was = gestureRef.current !== null;
      gestureRef.current = g;
      if (was !== (g !== null)) latest.current.onGesture?.(g !== null);
      // The bar next to the selection steps aside while something is dragged or drawn.
      busyRef.current?.(g !== null && g.type !== 'pending');
    },
  }), []);
  const pointers = useRef(new Map<number, Point>());
  const [cursor, setCursor] = useState<Point | null>(null);
  // The wall under the mouse (selecting): a wall inside the home shows its length only then, or when selected.
  const [hoverWall, setHoverWall] = useState<number | null>(null);
  const [rect, setRect] = useState<[Point, Point] | null>(null);
  /** A box being drawn to pick what is inside it: its two corners on the plan. */
  const [pickBox, setPickBox] = useState<[Point, Point] | null>(null);
  const group = p.group ?? [];
  const inGroup = (r: ElementRef) => group.some((x) => sameRef(x, r));
  /** A strip or track being dragged out: start and end on the plan. */
  const [line, setLine] = useState<[Point, Point] | null>(null);
  const [moving, setMoving] = useState<ElementRef | null>(null);
  /** The snap the current drag is on (marker and guides), if any. */
  const [snapShow, setSnapShow] = useState<SnapShow | null>(null);
  /** The end handle being dragged (a line lamp's or a wall's): drawn active, with its angle shown. */
  const [activeEnd, setActiveEnd] = useState<{ kind: 'fend'; id: string; end: 'a' | 'b' } | { kind: 'end'; wall: number; end: 'a' | 'b' } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  /** A size typed straight on the plan: a room side or a wall length, with where it was tapped. */
  const [editing, setEditing] = useState<
    | { kind: 'edge'; room: string; edge: number; at: Point }
    | { kind: 'wall'; wall: number; at: Point }
    | { kind: 'name'; room: string; at: Point }
    | null
  >(null);
  /** The focus ring shows only after a key press, never after a click or a tap. */
  const [kbd, setKbd] = useState(false);
  /** The focus that comes next is not a key's: a press gives it, or the window comes back to the front. Tab's shows the ring at once. */
  const quietFocus = useRef(false);
  const lastTap = useRef<Point | null>(null);
  /** An invalid placement: say why, with the error sound. */
  const refuse = (text: string) => { setHint(text); playSound('error'); };
  const layers = p.layers ?? ALL_SHOWN;
  const lockedNote = () => refuse(`It is locked. Tap Unlock to change it.`);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const low = useMemo(lowEnd, []);

  // Latest props for the listeners that are bound once.
  const latest = useRef(p);
  latest.current = p;

  // ----- size -----
  // Measured before the first picture, so the plan is never empty while a slow phone gets to its next frame.
  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const measure = () => {
      const r = el.getBoundingClientRect();
      latest.current.onSize({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ----- what floats over the plan -----
  // The tool bar, the compass, the scale, a tip or a note, a hint and the phone's sheet cover the plan: room
  // names and the home's outer lengths keep out from under them (docs/LAYOUT-EDITOR.md "The picture look").
  // Measured when one of them comes, goes, changes size or is moved, whatever did it, so the boxes are never
  // old ones; never just because the plan moves.
  const [cover, setCover] = useState<Rect[]>([]);
  useLayoutEffect(() => {
    const el = wrapRef.current!, plan = el.closest<HTMLElement>('.plan') ?? el;
    const floating = () => [...el.querySelectorAll<HTMLElement>(':scope > :is(.plan-toolbar, .plan-drawing, .plan-hint, .plan-scale, .plan-compass)')];
    const sheet = () => plan.querySelector<HTMLElement>(':scope > .plan-panel');
    const measure = () => {
      const w = el.getBoundingClientRect();
      const boxes: Rect[] = [];
      const add = (r: DOMRect) => { if (r.width > 0 && r.height > 0) boxes.push({ l: r.left - w.left - 4, t: r.top - w.top - 4, r: r.right - w.left + 4, b: r.bottom - w.top + 4 }); };
      floating().forEach((n) => add(n.getBoundingClientRect()));
      const panel = sheet()?.getBoundingClientRect();
      // The phone's sheet along the bottom (not the inspector column beside the plan).
      if (panel && panel.left <= w.left + 1 && panel.top > w.top + 40) add(panel);
      setCover((old) => (JSON.stringify(old) === JSON.stringify(boxes) ? old : boxes));
    };
    const sizes = new ResizeObserver(measure);
    // Each is taken up once, when it comes, and let go when it goes. Watching one anew each time raises an error in
    // Safari ("ResizeObserver loop"): the plan's style changes while sizes are still being told.
    let watched: HTMLElement[] = [];
    const watch = () => {
      const now = [el, sheet(), ...floating()].filter((n): n is HTMLElement => !!n);
      for (const n of watched) if (!now.includes(n)) sizes.unobserve(n);
      for (const n of now) if (!watched.includes(n)) sizes.observe(n);
      watched = now;
      measure();
    };
    // Something came or went; or the plan's own style moved things (the sheet's and the bar's heights, set
    // by Plan.tsx when it hears of them), or the sheet opened or shut.
    const changes = new MutationObserver(watch);
    changes.observe(el, { childList: true });
    changes.observe(plan, { childList: true, attributes: true });
    // The sheet has slid into place.
    plan.addEventListener('animationend', measure);
    watch();
    return () => {
      sizes.disconnect();
      changes.disconnect();
      plan.removeEventListener('animationend', measure);
    };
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

  // Why a change to the plan was refused, or where the app moved it (docs/LAYOUT-EDITOR.md "Nothing overlaps").
  const why = useWhy(p.note);

  // Leaving a drawing tool forgets the hover preview, and any hint about the old tool.
  useEffect(() => { setCursor(null); setRect(null); setLine(null); setHint(null); }, [tool]);
  // A new selection closes the size box typed on the plan.
  const selKey = selection ? JSON.stringify(selection) : '';
  useEffect(() => { setEditing(null); }, [selKey]);

  // A finger lifting off the plan: the browser would follow it with a mouse click on whatever is
  // under the finger by then (the sheet that just opened). Cancelling the touchend stops that click.
  useEffect(() => {
    const svg = svgRef.current!;
    const onTouchEnd = (e: TouchEvent) => { if (e.cancelable) e.preventDefault(); };
    svg.addEventListener('touchend', onTouchEnd, { passive: false });
    return () => svg.removeEventListener('touchend', onTouchEnd);
  }, []);

  // A key is a drag's: what a piece takes up (a lamp on the floor) is worked out when the drag ends.
  const edit = (op: (l: HomeLayout) => HomeLayout, key?: string) => store.editLayout(op, key ? { coalesceKey: key, dragging: true } : {});

  /** The lamp the last tap with the Lamp tool put down: picked, but not by a press on it. */
  const justPlaced = useRef<string | null>(null);
  useEffect(() => {
    if (!(selection?.type === 'fixture' && selection.id === justPlaced.current)) justPlaced.current = null;
  }, [selKey]);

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
  const gridV = snapLen;
  const stick = p.stick ?? true;

  /** Targets for a drag (docs/LAYOUT-EDITOR.md "Smart snapping"); points at `drop` (where it started) are left out. */
  const smartFor = (touch: boolean, mode: 'faces' | 'lines', skip: Parameters<typeof layoutSnapTargets>[2] = {}, alignFrom: Point[] = [], drop: Point[] = []): Smart => {
    const t = layoutSnapTargets(store.get().layout, mode, skip, alignFrom);
    if (drop.length) t.points = t.points.filter((q) => drop.every((d) => distance(q.p, d) > 1e-3));
    return { targets: t, px: touch ? SNAP_PX_TOUCH : SNAP_PX };
  };
  const show = (s: SnapResult | null) => setSnapShow(s ? { kind: s.kind, target: s.target, segment: s.segment, guides: s.guides } : null);
  /**
   * One point snapped the smart way: a target in reach (corner, end, wall face, guide), else the grid.
   * A guide snaps one axis; the other goes on the grid. Alt: whole centimetres, no snapping at all.
   */
  const smartPoint = (q: Point, sm: Smart, alt: boolean): [Point, SnapResult | null] => {
    if (alt) return [[roundCm(q[0]), roundCm(q[1])], null];
    const s = stick ? snapToTargets(q, sm.targets, sm.px / view.scale) : null;
    if (!s) return [[gridV(q[0]), gridV(q[1])], null];
    return [[s.axes.x ? s.p[0] : gridV(q[0]), s.axes.y ? s.p[1] : gridV(q[1])], s];
  };

  /** Stops a drag whose wall changed under it; what it did so far stays, as one undo step. */
  const abortDrag = () => {
    gesture.current = null;
    store.endLayoutGesture();
    setMoving(null);
    setSnapShow(null);
    setActiveEnd(null);
    refuse('The plan changed while you were dragging. Drag again.');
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
        // Shift or Cmd click, or any tap with Many on: add it to what is picked, or take it away.
        if ((g.shift || g.meta || p.many) && p.onGroup) {
          // A handle of the one picked thing can sit over its neighbour: the tap goes to what is under it.
          const ref = g.hit?.kind === 'element' ? g.hit.ref : g.hit ? g.stack[0] : undefined;
          if (!ref) { if (!p.many) { p.onSelect(null); p.onAlsoHere?.([]); } return; }
          const base = group.length ? group : selection ? [selection] : [];
          // A thing in a group comes and goes with the rest of its group.
          const all = groupOf(l, ref);
          const had = base.some((b) => sameRef(b, ref));
          p.onGroup(had ? base.filter((b) => !all.some((r) => sameRef(r, b))) : [...base, ...all.filter((r) => !base.some((b) => sameRef(b, r)))]);
          return;
        }
        if (!g.hit) { p.onSelect(null); p.onAlsoHere?.([]); return; }
        if (g.hit.kind !== 'element' && isLocked(l, ownerOf(g.hit))) { lockedNote(); return; }
        if (g.hit.kind === 'mid') { setHint('Drag the + to add a corner there.'); return; }
        if (g.hit.kind === 'edge') { setEditing({ kind: 'edge', room: g.hit.room, edge: g.hit.edge, at: [g.sx, g.sy] }); return; }
        if (g.hit.kind === 'wlen') { setEditing({ kind: 'wall', wall: g.hit.wall, at: [g.sx, g.sy] }); return; }
        if (g.hit.kind !== 'element') return;
        // Everything under the finger, top first. A second tap on the same spot picks the next one down
        // (a table under its lamp); the rest are offered as "Also here".
        const stack = g.stack;
        // Same spot on the plan (the view may have moved to show the first pick above the sheet).
        const again = !!lastTap.current && distance(lastTap.current, g.plan) * view.scale < 12;
        lastTap.current = g.plan;
        let pick = g.hit.ref;
        if (g.wasSelected && again && stack.length > 1) {
          const i = stack.findIndex((r) => sameRef(r, g.hit!.kind === 'element' ? g.hit!.ref : null));
          pick = stack[(i + 1) % stack.length]!;
        }
        justPlaced.current = null; // picked by a press: a drag now moves what was pressed
        p.onSelect(pick);
        p.onAlsoHere?.(stack);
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
          refuse(distance(from, q) > LIMITS.size ? 'A wall can be at most 50 m long.' : l.walls.length >= LIMITS.walls ? 'The plan has the most walls it can hold.' : 'That wall is too short to draw.');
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
          const ref = commitPolygon(store, pts, options.roomWalls);
          p.onDraft(null);
          if (ref) p.onCreated(ref); else refuse("That outline can't be drawn. Try again with corners further apart.");
          return;
        }
        const last = pts[pts.length - 1]!;
        if (distance(last, q) < 0.01) return;
        p.onDraft({ kind: 'polygon', points: [...pts, q] });
        return;
      }
      case 'door': case 'window': {
        // A tap near a wall counts: the door or window goes on the nearest wall within reach.
        const hitWall = wallUnder(l, at, view.scale, 48);
        if (!hitWall) { refuse(`${isTouchNow() ? 'Tap' : 'Click'} on a wall, or close to one, to put a ${tool} in it.`); return; }
        // Snap the near edge (what the fields show and take), not the centre. It never lands on another opening.
        const width = tool === 'door' ? options.doorWidth : options.windowWidth;
        const pos = r6(snapLen(hitWall.at - width / 2) + width / 2);
        let index = -1;
        const ok = edit((x) => {
          const n = addOpeningFitted(x, hitWall.wall, tool, pos, { width });
          index = (n.walls[hitWall.wall]?.openings?.length ?? 0) - 1;
          return n;
        });
        if (ok) p.onCreated({ type: 'opening', wall: hitWall.wall, index });
        else refuse('That wall has no room for another opening.');
        return;
      }
      case 'furniture': {
        const id = newId('fu');
        if (edit((x) => addFurniture(x, options.furnitureKind, snapAt(at), { id }))) p.onCreated({ type: 'furniture', id });
        else refuse('That piece could not be placed here.');
        return;
      }
      case 'lamp': {
        const id = newId('fx');
        const kind = options.lampKind;
        const hueLightId = options.lampLight ?? undefined;
        // A wall light goes on the nearest wall face, facing into the room.
        const mount = kind === 'wall' ? wallMount(l, at, snapLen) : null;
        const ok = mount
          ? edit((x) => addFixture(x, kind, mount.at, { id, hueLightId, rotation: mount.rotation }))
          : edit((x) => addFixture(x, kind, kind === 'table_lamp' ? tableSpot(x, at, g.touch) : snapAt(at), { id, hueLightId }));
        if (ok) { justPlaced.current = id; p.onCreated({ type: 'fixture', id }); }
        else refuse('That lamp could not be placed here.');
        return;
      }
    }
  }

  /** Where a table lamp tapped at `at` goes: the grid's spot, but never off the table that was tapped (or just missed). */
  function tableSpot(l: HomeLayout, at: Point, touch: boolean): Point {
    const grid = snapAt(at);
    if (topAt(l, grid)) return grid;
    const near = nearTop(l, at, touch ? TABLE_REACH / view.scale : 0);
    if (!topAt(l, near)) return grid;
    const cm: Point = [roundCm(near[0]), roundCm(near[1])];
    return topAt(l, cm) ? cm : near;
  }

  /** The table under a lamp that stands on one, when a drag may move it. */
  function tableUnder(l: HomeLayout, lampId: string): ElementRef | null {
    const id = l.fixtures.find((x) => x.id === lampId)?.standsOn;
    if (!id || !l.furniture.some((f) => f.id === id) || groupOf(l, { type: 'fixture', id: lampId }).length > 1) return null;
    const ref: ElementRef = { type: 'furniture', id };
    return isLocked(l, ref) || layers.hidden.includes(layerOf(ref)) ? null : ref;
  }

  // ----- a press that moved: what it drags -----

  function promote(g: Extract<Gesture, { type: 'pending' }>): Gesture {
    const l = store.get().layout;
    const key = `plan-drag-${++gestureSeq}`;
    const pan: Gesture = { type: 'pan', id: g.id, sx: g.sx, sy: g.sy, ox: view.ox, oy: view.oy };
    if (tool === 'room' && draft?.kind !== 'polygon') return { type: 'rect', id: g.id, start: snapAt(g.plan, { ends: true }) };
    if (tool === 'lamp' && isLineKind(options.lampKind)) {
      const sm = smartFor(g.touch, 'faces');
      const [start, s] = smartPoint(g.plan, sm, g.alt);
      return { type: 'line', id: g.id, start, snap: smartFor(g.touch, 'faces', {}, [start]), exact: !!s };
    }
    // A drag on the floor (empty, or a room not picked) draws a box that picks what is inside it:
    // with the mouse always, with a finger when Many is on (a finger otherwise moves the plan).
    const onFloor = !g.hit || (g.hit.kind === 'element' && g.hit.ref.type === 'room' && !g.wasSelected && !inGroup(g.hit.ref));
    if (tool === 'select' && onFloor && (!g.touch || p.many) && p.onGroup) return { type: 'box', id: g.id, start: g.plan, add: g.shift || g.meta };
    // A table lamp covers much of its table: a drag on it moves the table, unless the lamp was picked by a press.
    let hit = g.hit;
    if (tool === 'select' && hit?.kind === 'element' && hit.ref.type === 'fixture' && !(group.length > 1 && inGroup(hit.ref))) {
      const under = tableUnder(l, hit.ref.id);
      if (under && (!g.wasSelected || justPlaced.current === hit.ref.id)) {
        hit = { kind: 'element', ref: under };
        if (!inGroup(under)) p.onSelect(under);
      }
    }
    // Pressing one of many picked things moves them all.
    if (tool === 'select' && hit?.kind === 'element' && group.length > 1 && inGroup(hit.ref)) {
      const refs = changeable(l, group, layers);
      if (!refs.length) { lockedNote(); return pan; }
      return { type: 'moveMany', id: g.id, key, refs, sx: g.sx, sy: g.sy, applied: [0, 0] };
    }
    if (tool !== 'select' || !hit) return pan;
    // A locked thing stays where it is: the drag moves the plan instead.
    if (isLocked(l, ownerOf(hit))) { if (g.wasSelected) lockedNote(); return pan; }
    // One of a group moves the whole group.
    if (hit.kind === 'element') {
      const mates = groupOf(l, hit.ref);
      if (mates.length > 1) {
        const refs = changeable(l, mates, layers);
        if (!refs.length) return pan;
        p.onGroup?.(mates);
        return { type: 'moveMany', id: g.id, key, refs, sx: g.sx, sy: g.sy, applied: [0, 0] };
      }
    }
    const h = hit;
    switch (h.kind) {
      case 'end': {
        const w = l.walls[h.wall];
        if (!w) return pan;
        // The ends joined now go along for the whole drag, and only those.
        const ends = wallEndsAt(l, w[h.end]);
        // Walls that move with it give no targets; their other ends give guides, so a wall can be dragged straight.
        const others = ends.map((e) => { const x = l.walls[e.wall]!; return e.end === 'a' ? x.b : x.a; });
        setActiveEnd({ kind: 'end', wall: h.wall, end: h.end });
        return { type: 'end', id: g.id, key, wall: h.wall, end: h.end, ends, sig: wallSig(l, h.wall), snap: smartFor(g.touch, 'lines', { walls: ends.map((e) => e.wall) }, others, [w[h.end]]), grab: [w[h.end][0] - g.plan[0], w[h.end][1] - g.plan[1]] };
      }
      case 'fend': {
        const f = l.fixtures.find((x) => x.id === h.id);
        if (!f || !isLineKind(f.kind)) return pan;
        const [a, b] = lineEnds(f);
        const fixed = h.end === 'a' ? b : a;
        const moving = h.end === 'a' ? a : b;
        setActiveEnd({ kind: 'fend', id: f.id, end: h.end });
        // Where on the handle it was grabbed: the end keeps that offset from the pointer, so it never jumps.
        const grab: Point = [moving[0] - g.plan[0], moving[1] - g.plan[1]];
        return { type: 'fend', id: g.id, key, fixture: f.id, end: h.end, fixed, grab, snap: smartFor(g.touch, 'faces', { fixture: f.id }, [fixed]) };
      }
      case 'vertex': {
        const r = l.rooms.find((x) => x.id === h.room);
        const at = r?.polygon[h.index];
        return { type: 'vertex', id: g.id, key, room: h.room, index: h.index, snap: smartFor(g.touch, 'lines', { room: { id: h.room, index: h.index } }, [], at ? [[at[0], at[1]]] : []), grab: at ? [at[0] - g.plan[0], at[1] - g.plan[1]] : undefined };
      }
      case 'mid': {
        if (!edit((x) => insertVertex(x, h.room, h.edge, snapAt(g.plan)), key)) return pan;
        return { type: 'vertex', id: g.id, key, room: h.room, index: h.edge + 1, snap: smartFor(g.touch, 'lines', { room: { id: h.room, index: h.edge + 1 } }) };
      }
      case 'rotate': return { type: 'rotate', id: g.id, key, furniture: h.id };
      case 'oend': {
        if (!l.walls[h.wall]?.openings?.[h.index]) return pan;
        return { type: 'oresize', id: g.id, key, wall: h.wall, index: h.index, side: h.side, sig: wallSig(l, h.wall) };
      }
      case 'fside': {
        const f = l.furniture.find((x) => x.id === h.id);
        if (!f) return pan;
        const c: Point = [f.position[0], f.position[2]], rot = f.rotation ?? 0, box = furnitureSize(f);
        // Where on the handle it was grabbed: the side keeps that offset from the pointer, so it never jumps.
        const [lx, ly] = inPiece(g.plan, c, rot);
        const grab: Point = [h.sx ? lx - (h.sx * box[0]) / 2 : 0, h.sy ? ly - (h.sy * box[2]) / 2 : 0];
        return { type: 'fresize', id: g.id, key, furniture: f.id, c, rot, size: box, hx: h.sx, hy: h.sy, grab, riders: l.fixtures.filter((x) => x.standsOn === f.id) };
      }
      case 'edge': return pan;
      case 'wlen': {
        const w = l.walls[h.wall];
        if (!w) return pan;
        return { type: 'move', id: g.id, key, ref: { type: 'wall', index: h.wall }, sx: g.sx, sy: g.sy, origin: [w.a[0], w.a[1]], joints: wallJoints(l, h.wall), sig: wallSig(l, h.wall) };
      }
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
        // Furniture snaps by its corners, edge midpoints and centre; a lamp by its centre, a strip by its ends and middle.
        if (ref.type === 'furniture') {
          const f = l.furniture.find((x) => x.id === ref.id)!;
          const fp = furniturePoints(f);
          return { type: 'move', id: g.id, key, ref, sx: g.sx, sy: g.sy, origin, snap: { ...smartFor(g.touch, 'faces', { furniture: f.id }), anchors: [...fp.corners, ...fp.mids, fp.centre] } };
        }
        if (ref.type === 'fixture') {
          const f = l.fixtures.find((x) => x.id === ref.id)!;
          if (f.kind === 'wall') return { type: 'move', id: g.id, key, ref, sx: g.sx, sy: g.sy, origin };
          const anchors: Point[] = isLineKind(f.kind) ? (() => { const [a, b] = lineEnds(f); return [a, b, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point]; })() : [origin];
          return { type: 'move', id: g.id, key, ref, sx: g.sx, sy: g.sy, origin, snap: { ...smartFor(g.touch, 'faces', { fixture: f.id }), anchors } };
        }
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

  function drag(g: Gesture, sx: number, sy: number, mods: Mods) {
    const { shift, alt } = mods;
    let cur = toPlan(view, sx, sy);
    switch (g.type) {
      case 'pan':
        p.onView((v) => ({ ...v, ox: g.ox + (sx - g.sx), oy: g.oy + (sy - g.sy) }));
        return;
      case 'rect':
        setRect([g.start, snapAt(cur, { ends: true })]);
        return;
      case 'box':
        setPickBox([g.start, cur]);
        return;
      case 'moveMany': {
        const start = toPlan(view, g.sx, g.sy);
        const raw: Point = [cur[0] - start[0], cur[1] - start[1]];
        const d: Point = alt ? [roundCm(raw[0]), roundCm(raw[1])] : [gridV(raw[0]), gridV(raw[1])];
        const step: Point = [r6(d[0] - g.applied[0]), r6(d[1] - g.applied[1])];
        if (step[0] === 0 && step[1] === 0) return;
        edit((l) => translateMany(l, g.refs, step[0], step[1]), g.key);
        g.applied = d;
        return;
      }
      case 'line': {
        if (shift) { setLine([g.start, constrain(g.start, cur, snapStep)]); show(null); return; }
        const [q, s] = smartPoint(cur, g.snap, alt);
        setLine([g.start, q]);
        show(s);
        return;
      }
      case 'move': {
        const start = toPlan(view, g.sx, g.sy);
        const raw: Point = [g.origin[0] + cur[0] - start[0], g.origin[1] + cur[1] - start[1]];
        let target = alt ? [roundCm(raw[0]), roundCm(raw[1])] as Point : snapAt(raw);
        if (g.snap && !alt && stick) {
          const m = snapMove(g.snap.anchors, [raw[0] - g.origin[0], raw[1] - g.origin[1]], g.snap.targets, g.snap.px / view.scale);
          if (m) target = [m.axes.x ? r6(g.origin[0] + m.delta[0]) : gridV(raw[0]), m.axes.y ? r6(g.origin[1] + m.delta[1]) : gridV(raw[1])];
          show(m);
        }
        const ref = g.ref;
        if (ref.type === 'furniture') edit((l) => moveFurniture(l, ref.id, target), g.key);
        else if (ref.type === 'fixture') {
          edit((l) => {
            const f = l.fixtures.find((x) => x.id === ref.id);
            // A wall light stays on a wall face, turning to face into the room as it goes.
            const mount = f?.kind === 'wall' ? wallMount(l, [g.origin[0] + cur[0] - start[0], g.origin[1] + cur[1] - start[1]], snapLen) : null;
            if (!mount) return moveFixture(l, ref.id, target);
            return setFixtureRotation(moveFixture(l, ref.id, mount.at), ref.id, mount.rotation);
          }, g.key);
        }
        else if (ref.type === 'wall') {
          if (wallSig(store.get().layout, ref.index) !== g.sig) { abortDrag(); return; }
          edit((l) => { const w = l.walls[ref.index]; return w ? moveWallCarry(l, ref.index, target[0] - w.a[0], target[1] - w.a[1], g.joints) : l; }, g.key);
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
          return slideOpening(l, g.wall, g.index, r6(edge + o.width / 2));
        }, g.key);
        return;
      }
      case 'oresize': {
        if (wallSig(store.get().layout, g.wall) !== g.sig) { abortDrag(); return; }
        edit((l) => {
          const w = l.walls[g.wall];
          return w ? resizeOpeningEdge(l, g.wall, g.index, g.side, snapLen(projectOnWall(w, cur))) : l;
        }, g.key);
        return;
      }
      case 'fresize': {
        // The side held moves; the opposite side stays where it was.
        const t = (g.rot * Math.PI) / 180;
        const [px0, py0] = inPiece(cur, g.c, g.rot);
        const lx = px0 - g.grab[0], ly = py0 - g.grab[1];
        const [w0, h0, d0] = g.size;
        let x0 = -w0 / 2, x1 = w0 / 2, y0 = -d0 / 2, y1 = d0 / 2;
        const min = 0.05;
        if (g.hx === 1) x1 = Math.max(x0 + min, x0 + snapLen(lx - x0));
        if (g.hx === -1) x0 = Math.min(x1 - min, x1 - snapLen(x1 - lx));
        if (g.hy === 1) y1 = Math.max(y0 + min, y0 + snapLen(ly - y0));
        if (g.hy === -1) y0 = Math.min(y1 - min, y1 - snapLen(y1 - ly));
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        // Back to the plan: rotate by -rot.
        const px = g.c[0] + cx * Math.cos(t) + cy * Math.sin(t);
        const py = g.c[1] - cx * Math.sin(t) + cy * Math.cos(t);
        edit((l) => resizeFurnitureAt(l, g.furniture, [r6(x1 - x0), h0, r6(y1 - y0)], [r6(px), r6(py)], g.riders), g.key);
        return;
      }
      case 'end': {
        const l = store.get().layout;
        const w = l.walls[g.wall];
        if (!w) return;
        if (wallSig(l, g.wall) !== g.sig) { abortDrag(); return; }
        cur = [cur[0] + g.grab[0], cur[1] + g.grab[1]];
        const other = g.end === 'a' ? w.b : w.a;
        let q: Point;
        if (shift) { q = constrain(other, cur, snapStep); show(null); }
        else if (alt) { q = [roundCm(cur[0]), roundCm(cur[1])]; show(null); }
        else {
          // Other wall ends within 15 cm first, whatever the zoom, so walls join; then the smart targets.
          const e = snapToWallEnds(l, cur, END_SNAP_RADIUS, g.ends);
          if (e !== cur) { q = e; setSnapShow({ kind: 'end', target: e, guides: [] }); }
          else { const [p2, s] = smartPoint(cur, g.snap, false); q = p2; show(s); }
        }
        edit((x) => moveWallEnd(x, g.wall, g.end, q, g.ends), g.key);
        g.sig = wallSig(store.get().layout, g.wall);
        return;
      }
      case 'vertex': {
        if (g.grab) cur = [cur[0] + g.grab[0], cur[1] + g.grab[1]];
        let q: Point;
        if (alt) { q = [roundCm(cur[0]), roundCm(cur[1])]; show(null); }
        else {
          const e = snapToWallEnds(store.get().layout, cur, END_SNAP_RADIUS);
          if (e !== cur) { q = e; setSnapShow({ kind: 'end', target: e, guides: [] }); }
          else { const [p2, s] = smartPoint(cur, g.snap, false); q = p2; show(s); }
        }
        edit((l) => moveVertex(l, g.room, g.index, q), g.key);
        return;
      }
      case 'fend': {
        // One end follows the pointer; the other stays where it was. Length and rotation follow.
        const f = store.get().layout.fixtures.find((x) => x.id === g.fixture);
        const range = f ? lengthRange(f.kind) : null;
        if (!f || !range) return;
        cur = [cur[0] + g.grab[0], cur[1] + g.grab[1]];
        let res;
        if (shift) {
          res = stretchLine(g.fixed, constrain(g.fixed, cur, snapStep), g.end, range, snapStep);
          show(null);
        } else {
          const s = alt || !stick ? null : snapToTargets(cur, g.snap.targets, g.snap.px / view.scale);
          if (s && s.axes.x && s.axes.y) res = stretchLine(g.fixed, s.p, g.end, range, null);
          else if (s) res = stretchLine(g.fixed, [s.axes.x ? s.p[0] : gridV(cur[0]), s.axes.y ? s.p[1] : gridV(cur[1])], g.end, range, null);
          else res = stretchLine(g.fixed, cur, g.end, range, alt ? 0 : snapStep);
          // A length kept in range moves the end off the target: then it is not snapped there.
          const moved = g.end === 'a' ? res.a : res.b;
          show(s && distance(moved, s.p) < 1e-6 ? s : null);
        }
        edit((l) => setFixtureLine(l, g.fixture, res.a, res.rotation, res.length), g.key);
        return;
      }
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
    // Keys work after a click; a finger never moves focus (no ring, no keyboard), and the ring shows for keys only.
    quietFocus.current = true;
    if (e.pointerType !== 'touch') svg.focus({ preventScroll: true });
    quietFocus.current = false;
    setKbd(false);
    try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const [x, y] = localOf(e);
    pointers.current.set(e.pointerId, [x, y]);
    if (pointers.current.size === 2) { startPinch(); return; }
    if (pointers.current.size > 2) return;
    if (e.button === 1) { gesture.current = { type: 'pan', id: e.pointerId, sx: x, sy: y, ox: view.ox, oy: view.oy }; return; }
    const hit = readHit(e.target);
    const wasSelected = hit?.kind === 'element' && sameRef(hit.ref, selection);
    // Pressing an element selects it at once, so a drag that follows moves what is shown selected.
    // Not while adding to many (Shift, Cmd, Many), and not on one of many: a drag then moves them all.
    const adding = e.shiftKey || e.metaKey || e.ctrlKey || !!p.many;
    if (tool === 'select' && hit?.kind === 'element' && !wasSelected && hit.ref.type !== 'room' && !adding && !(group.length > 1 && inGroup(hit.ref))) p.onSelect(hit.ref);
    gesture.current = { type: 'pending', id: e.pointerId, sx: x, sy: y, plan: toPlan(view, x, y), hit, shift: e.shiftKey, meta: e.metaKey || e.ctrlKey, alt: e.altKey, wasSelected, stack: hitsAt(e.clientX, e.clientY), touch: e.pointerType === 'touch' };
  };

  /** Every item under a point, top first; rooms are left out (they are picked by tapping open floor). */
  function hitsAt(clientX: number, clientY: number): ElementRef[] {
    const out: ElementRef[] = [];
    const els = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(clientX, clientY) : [];
    for (const el of els) {
      const h = readHit(el);
      if (h?.kind !== 'element' || h.ref.type === 'room') continue;
      if (!out.some((r) => sameRef(r, h.ref))) out.push(h.ref);
    }
    return out;
  }

  function startPinch() {
    const g = gesture.current;
    if (g && g.type !== 'pending' && g.type !== 'pan' && g.type !== 'pinch' && g.type !== 'rect' && g.type !== 'line' && g.type !== 'box') store.endLayoutGesture();
    setPickBox(null);
    setMoving(null);
    setRect(null);
    setLine(null);
    setSnapShow(null);
    setActiveEnd(null);
    const [a, b] = [...pointers.current.values()] as [Point, Point];
    gesture.current = { type: 'pinch', d0: Math.max(1, distance(a, b)), m0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], v0: view };
  }

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    const [x, y] = localOf(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, [x, y]);
    const g = gesture.current;
    if (!g) {
      if (tool === 'select' && e.pointerType === 'mouse') {
        const h = readHit(e.target);
        const wi = h?.kind === 'element' && h.ref.type === 'wall' ? h.ref.index : null;
        setHoverWall((v) => (v === wi ? v : wi));
      }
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
      drag(next, x, y, { shift: e.shiftKey, alt: e.altKey });
      return;
    }
    drag(g, x, y, { shift: e.shiftKey, alt: e.altKey });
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
    setSnapShow(null);
    setActiveEnd(null);
    if (g.type === 'pending') {
      if (g.touch) p.onTouchTap?.();
      if (!cancelled) tap(g);
      return;
    }
    if (g.type === 'box') {
      setPickBox(null);
      if (cancelled) return;
      const end = toPlan(view, ...localOf(e));
      const lay = store.get().layout;
      const found = withGroups(lay, refsInBox(lay, [g.start[0], g.start[1], end[0], end[1]], { rooms: true }).filter((r) => pickable(layers, r)));
      const base = g.add ? (group.length ? group : selection ? [selection] : []) : [];
      const list = [...base, ...found.filter((r) => !base.some((b) => sameRef(b, r)))];
      p.onGroup?.(list);
      if (list.length) playSound('success');
      return;
    }
    if (g.type === 'rect') {
      setRect(null);
      if (cancelled) return;
      const end = snapAt(toPlan(view, ...localOf(e)), { ends: true });
      if (Math.abs(end[0] - g.start[0]) < 0.1 || Math.abs(end[1] - g.start[1]) < 0.1) { refuse(`Drag a bigger rectangle, or ${isTouchNow() ? 'tap' : 'click'} the corners one by one.`); return; }
      const id = newId('room');
      const ok = edit((l) => {
        const n = addRoomRect(l, g.start, end, { id, name: nextRoomName(l) });
        return n !== l && options.roomWalls ? addWallsAlong(n, n.rooms[n.rooms.length - 1]!.polygon) : n;
      });
      if (ok) p.onCreated({ type: 'room', id });
      return;
    }
    if (g.type === 'line') {
      setLine(null);
      if (cancelled) return;
      const cur = toPlan(view, ...localOf(e));
      if (e.shiftKey) { placeLine(g.start, constrain(g.start, cur, snapStep), false); return; }
      const [q, s] = smartPoint(cur, g.snap, e.altKey);
      placeLine(g.start, q, g.exact && !!s);
      return;
    }
    if (g.type !== 'pan') store.endLayoutGesture();
  };

  /** Places the strip or track dragged from `a` to `b`: its rotation and length come from the drag. */
  function placeLine(a: Point, b: Point, exact: boolean) {
    const kind = options.lampKind;
    if (!isLineKind(kind)) return;
    const range = lengthRange(kind)!;
    // Both ends snapped to something: the exact length between them; else the grid's.
    const length = exact ? r6(distance(a, b)) : snapLen(distance(a, b));
    const name = lampKind(kind).label;
    if (length < range[0] - 1e-9 || length > range[1] + 1e-9) {
      refuse(`${name} length must be ${cm(range[0])} to ${cm(range[1])} cm. Drag again, or ${isTouchNow() ? 'tap' : 'click'} for ${cm(lampKind(kind).defaults.length ?? range[0])} cm.`);
      return;
    }
    const rotation = exact ? rotationBetween(a, b) : rotationAlong(a, b);
    const d = along(rotation);
    // A strip's position is its start; a track's the centre of its rail.
    const at: Point = kind === 'strip' ? a : [r6(a[0] + (d[0] * length) / 2), r6(a[1] + (d[1] * length) / 2)];
    const id = newId('fx');
    if (edit((x) => addFixture(x, kind, at, { id, hueLightId: options.lampLight ?? undefined, rotation, length }))) p.onCreated({ type: 'fixture', id });
    else refuse('That lamp could not be placed here.');
  }

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool === 'wall' && draft) { p.onDraft(null); return; }
    if (tool === 'room' && draft?.kind === 'polygon') {
      if (draft.points.length >= 3) {
        const ref = commitPolygon(store, draft.points, options.roomWalls);
        if (ref) p.onCreated(ref);
      }
      p.onDraft(null);
      return;
    }
    // Double-click a room corner to remove it.
    const hit = readHit(e.target);
    if (tool === 'select' && hit?.kind === 'vertex') edit((l) => removeVertex(l, hit.room, hit.index));
    // Double-click a room's floor to type its name right there.
    if (tool === 'select' && hit?.kind === 'element' && hit.ref.type === 'room') setEditing({ kind: 'name', room: hit.ref.id, at: localOf(e) });
  };

  // ----- drawing -----

  const s = view.scale;
  const S = (q: Point) => toScreen(view, q);
  TagBounds.w = size.w;
  TagBounds.h = size.h;
  const centre = useMemo<Point>(() => {
    const pts = layout.walls.flatMap((w) => [w.a, w.b]);
    return pts.length ? polygonCentroid(pts) : [0, 0];
  }, [layout.walls]);
  const warned = useMemo(() => new Set(warnings.map((w) => JSON.stringify(w.ref))), [warnings]);
  const isWarned = (ref: ElementRef) => warned.has(JSON.stringify(ref));
  // What is inside a wall or another thing is painted red over its real shape, with the reason beside it.
  const met = useMemo(() => clashes(layout), [layout]);
  const outside = useMemo(() => strays(layout), [layout]);
  const solids = useMemo(() => new Map(met.length || outside.length ? bodies(layout).map((b) => [thingKey(b.ref), b]) : []), [met, outside, layout]);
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

  // ----- the bar next to what is picked, and the menu behind More or a right-click -----
  const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 767px)').matches;
  const [barSize, setBarSize] = useState({ w: 0, h: 0 });
  const onBarSize = useCallback((n: { w: number; h: number }) => setBarSize((o) => (o.w === n.w && o.h === n.h ? o : n)), []);
  const [menu, setMenu] = useState<{ kind: 'more' | 'lineup' | 'context'; at: { x: number; y: number } } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const manyPicked = group.length > 1;
  const pickedBox = useMemo(() => {
    let b: [number, number, number, number] | null = null;
    if (manyPicked) b = unionBounds(layout, group);
    else if (sel?.type === 'fixture') { const f = layout.fixtures.find((x) => x.id === sel.id); b = f ? fixtureBounds(f) : null; }
    else if (sel) b = elementBounds(layout, sel);
    if (!b) return null;
    const A = toScreen(view, [b[0], b[1]]), B = toScreen(view, [b[2], b[3]]);
    // Clear of the rotate handle, and of the length tags beside a room or wall: those are buttons, 48 px tall.
    // A shallow piece wears its knob farther out.
    const narrow = sel?.type === 'furniture' && Math.abs(B[1] - A[1]) < NARROW;
    const pad = manyPicked ? 16 : sel?.type === 'room' || sel?.type === 'wall' ? 44 : sel?.type === 'furniture' ? (narrow ? 68 : 34) : 16;
    return { l: Math.min(A[0], B[0]) - pad, t: Math.min(A[1], B[1]) - pad, r: Math.max(A[0], B[0]) + pad, b: Math.max(A[1], B[1]) + pad };
  }, [manyPicked, group, sel, layout, view]);
  // Not while picking many on a phone: the bar would lie on the next thing to tap, and the sheet has the same buttons.
  const barList = p.onAction && tool === 'select' && !draft && !editing && !busy && !pickBox && !(phone && p.many)
    ? barActions(layout, manyPicked ? null : sel, manyPicked ? group : []) : [];
  const placed = barList.length && pickedBox && barSize.w ? placeBar(pickedBox, size, barSize, cover) : null;
  // Hidden, not squeezed, when nothing near the selection is free (a phone with its sheet open has its own buttons).
  const barAt = placed?.clear ? placed : null;
  // Told to the page, so a tip names only buttons that show. Not mid-drag: the bar is only out of the way then.
  const barShown = barAt ? barList.map((a) => a.id).join() : '';
  const { onBarShown } = p;
  useEffect(() => { if (!busy) onBarShown?.(barShown ? barShown.split(',') as ActionId[] : []); }, [barShown, busy, onBarShown]);
  const onBarAction = (id: ActionId, from: HTMLElement) => {
    if (id === 'more' || id === 'line-up') {
      const w = wrapRef.current!.getBoundingClientRect(), r = from.getBoundingClientRect();
      setMenu((m) => (m && m.kind === (id === 'more' ? 'more' : 'lineup') ? null : { kind: id === 'more' ? 'more' : 'lineup', at: { x: r.left - w.left, y: r.bottom - w.top + 6 } }));
      return;
    }
    setMenu(null);
    runAction(id);
  };
  /** Naming a room happens on the plan itself; everything else goes to the page. */
  const runAction = (id: ActionId) => {
    if (id === 'rename' && sel?.type === 'room') {
      const b = pickedBox;
      setEditing({ kind: 'name', room: sel.id, at: b ? [(b.l + b.r) / 2, (b.t + b.b) / 2] : [size.w / 2, size.h / 2] });
      return;
    }
    p.onAction?.(id);
  };
  const menuList = menu
    ? menu.kind === 'lineup' ? arrangeRows(group.length) : menuRows(layout, manyPicked ? null : sel, manyPicked ? group : [], !!p.canPaste)
    : [];
  const onContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    if (!p.onAction || tool !== 'select' || draft) return;
    const hit = readHit(e.target);
    if (hit?.kind === 'element') { if (!inGroup(hit.ref) && !sameRef(hit.ref, selection)) p.onSelect(hit.ref); }
    else if (!hit) p.onSelect(null);
    const [x, y] = localOf(e);
    setMenu({ kind: 'context', at: { x, y } });
  };

  // Screen box of the selected piece, door or lamp: room names over it fade, so it reads clearly.
  const selBox = useMemo(() => {
    if (!sel || (sel.type !== 'furniture' && sel.type !== 'fixture' && sel.type !== 'opening')) return null;
    const fx = sel.type === 'fixture' ? layout.fixtures.find((x) => x.id === sel.id) : undefined;
    const b = fx ? fixtureBounds(fx) : elementBounds(layout, sel);
    if (!b) return null;
    const A = toScreen(view, [b[0], b[1]]), B = toScreen(view, [b[2], b[3]]);
    const pad = sel.type === 'furniture' ? 34 : 18; // the rotate handle and size tag sit just outside
    return [A[0] - pad, A[1] - pad, B[0] + pad, B[1] + pad] as const;
  }, [sel, layout, view]);

  // Phones show a room's area only in the panel (app.css hides it there too). The lengths of the walls
  // inside the home show only for the selected wall or the one under the mouse, as a thin dimension
  // line, so the picture is not covered in numbers; the outer lengths of the home always show.
  // Wall lengths, on the outside of the home where possible. Worked out first: room names keep clear of them.
  // Screen boxes of the standing furniture: names and lengths keep off them where they can.
  const furnBoxes = furnitureBoxes(layout.furniture, view, furnitureSize);
  const dims = layout.walls.map((w, i) => {
    const len = wallLength(w);
    const selected = sel?.type === 'wall' && sel.index === i;
    const hover = hoverWall === i && !selected;
    if (len * s < 44 && !selected) return null;
    const mid: Point = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
    let n: Point = [-(w.b[1] - w.a[1]) / len, (w.b[0] - w.a[0]) / len];
    if ((mid[0] + n[0] - centre[0]) ** 2 + (mid[1] + n[1] - centre[1]) ** 2 < (mid[0] - n[0] - centre[0]) ** 2 + (mid[1] - n[1] - centre[1]) ** 2) n = [-n[0], -n[1]];
    const off = ((w.thickness ?? WALL_DEFAULTS.thickness) / 2) * s + 11;
    const m = S(mid);
    let ang = (Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang <= -90) ang += 180;
    const text = fmtLen(len);
    // The other side of the wall when this one would sit on a piece of furniture and that one would not.
    const side = (k: number) => { const at: Point = [m[0] + n[0] * off * k, m[1] + n[1] * off * k]; return { at, box: dimBox(at, text, ang) }; };
    const onFurn = (b: Rect) => furnBoxes.some((f) => overlaps(f, b));
    let best = side(1), k = 1;
    if (onFurn(best.box)) { const other = side(-1); if (!onFurn(other.box)) { best = other; k = -1; } }
    // Under the tool bar, the compass or the scale it would be cut off: the other side of the wall, if that is clear.
    const under = (b: Rect) => cover.some((c) => overlaps(c, b));
    if (under(best.box)) { const other = side(-k); if (!under(other.box)) { best = other; k = -k; } }
    const inner = innerWall(layout, w);
    const o = off * k, A = S(w.a), B = S(w.b);
    const line: [Point, Point, Point] = [[A[0] + n[0] * o, A[1] + n[1] * o], [B[0] + n[0] * o, B[1] + n[1] * o], n];
    // Covered on both sides: it stays hidden (still in the page, for screen readers) until the wall is
    // clear, and nothing else keeps out of its way meanwhile.
    const covered = !selected && under(best.box);
    return { i, at: best.at, ang, text, selected, hover, inner, box: best.box, line, covered };
  });

  // Room names sit above the furniture, with a halo, so they stay readable. Each goes to the nearest free
  // spot in its room: never under a lamp, a wall length or another room's name.
  const signs = signsBeside(layout, view, furnBoxes);
  const lampCircles = layout.fixtures.map((f) => {
    const q = S([f.position[0], f.position[2]]);
    const sg = signs.get(f.id);
    if (sg) return pressCircle(f, s, q, sg);
    // The symbol and its glow; on phones the symbol and a small margin, as the rooms there are small.
    return { x: q[0], y: q[1], r: phone ? Math.max(10, symbolRadius(f, s) + 4) : Math.max(14, symbolRadius(f, s) + 6) + 1 };
  });
  const placedLabels: Rect[] = [];
  const dimBoxes = dims.flatMap((d) => (d && !d.inner && !d.covered ? [d.box] : []));
  const labelAt = new Map<string, { at: Point; half: number; lines: 1 | 2 }>();
  const rugBoxes = furnitureBoxes(layout.furniture.filter((f) => f.kind === 'rug'), view, furnitureSize, true);
  const labelLines: 1 | 2 = phone ? 1 : 2;
  // The straight walls themselves: a name plate stands on the floor, not half on a wall.
  const wallBoxes: Rect[] = layout.walls.filter((w) => Math.min(Math.abs(w.a[0] - w.b[0]), Math.abs(w.a[1] - w.b[1])) < 0.01).map((w) => {
    const a = S(w.a), b = S(w.b), t = wallPx(w, s) / 2;
    return { l: Math.min(a[0], b[0]) - t, r: Math.max(a[0], b[0]) + t, t: Math.min(a[1], b[1]) - t, b: Math.max(a[1], b[1]) + t };
  }).map((q) => ({ l: q.l - PLATE_AIR, r: q.r + PLATE_AIR, t: q.t - PLATE_AIR, b: q.b + PLATE_AIR }));
  // The doors of the 3D home, turning the same way: a name keeps off the floor the leaf passes over.
  const swings = useMemo(() => doorSwings(layout), [layout]);
  const leafBoxes: Rect[] = [...swings].flatMap(([key, d]) => {
    const [wi, oi] = key.split('-').map(Number) as [number, number], w = layout.walls[wi]!, o = w.openings![oi]!, len = wallLength(w), deep = d.two ? o.width / 2 : o.width;
    const n: Point = [(-(w.b[1] - w.a[1]) / len) * d.s * deep, ((w.b[0] - w.a[0]) / len) * d.s * deep];
    return (d.two ? [-1, 1] : [d.hinge === 'x0' ? -1 : 1]).map((e) => {
      const h = pointOnWall(w, o.at + (e * o.width) / 2), to = pointOnWall(w, o.at + (d.two ? 0 : (-e * o.width) / 2)), a = S(h), b = S([to[0] + n[0], to[1] + n[1]]);
      return { l: Math.min(a[0], b[0]) - 3, r: Math.max(a[0], b[0]) + 3, t: Math.min(a[1], b[1]) - 3, b: Math.max(a[1], b[1]) + 3 };
    });
  });
  // A name does not touch the furniture beside it either.
  const roomy = furnBoxes.map((b) => ({ l: b.l - PLATE_AIR, r: b.r + PLATE_AIR, t: b.t - PLATE_AIR, b: b.b + PLATE_AIR }));
  const standing = [...roomy, ...wallBoxes, ...leafBoxes];
  // The way in is named first: outside by its arrow, or, with no room there, on the floor just inside it.
  const doorTags = new Map<string, DoorTag>();
  if (!layers.hidden.includes('openings')) for (const { wall, index, out } of frontDoors(layout)) {
    const w = layout.walls[wall]!, len = wallLength(w), at = pointOnWall(w, w.openings![index]!.at);
    const into: Point = [((w.b[1] - w.a[1]) / len) * out, (-(w.b[0] - w.a[0]) / len) * out];
    const room = layout.rooms.find((r) => pointInPolygon([at[0] + into[0] * 0.4, at[1] + into[1] * 0.4], r.polygon));
    if (!room) continue;
    const sizes = phone ? [{ half: 32, high: 17, lines: 1 }, { half: 18, high: 28, lines: 2 }] as const : [{ half: 40, high: 22, lines: 1 }, { half: 24, high: 34, lines: 2 }] as const;
    const tag = doorTagOutside(S(at), [-into[0], -into[1]], wallPx(w, s) / 2, { l: 10, t: 2, r: size.w - 10, b: size.h - 2 }, [...cover, ...dimBoxes], sizes)
      ?? placeDoorTag(S(at), into, room.polygon.map(S), { rects: [...cover, ...standing], circles: lampCircles }, sizes);
    if (!tag) continue;
    doorTags.set(`${wall}-${index}`, tag);
    placedLabels.push({ l: tag.at[0] - tag.half, r: tag.at[0] + tag.half, t: tag.at[1] - tag.high / 2, b: tag.at[1] + tag.high / 2 });
  }
  for (const r of layout.rooms) {
    const pts = r.polygon.map(S);
    const xs = pts.map((q) => q[0]);
    // The name's half width: on phones the name alone in its smaller type, else the wider of name and area.
    const half = phone ? Math.max(r.name.length * 2.85, 14) + 4 : Math.max(r.name.length * 3.6, 27) + 7;
    // A room too narrow for a name has none; a short name needs less.
    if (!pts.length || Math.max(...xs) - Math.min(...xs) <= Math.min(64, half * 2 + 3)) continue;
    const put = (furniture: Rect[], circles = lampCircles) => placeLabel(S(polygonCentroid(r.polygon)), half, pts, { dims: dimBoxes, labels: [...cover, ...placedLabels], circles, furniture, rugs: rugBoxes }, labelLines);
    // Well clear of the furniture where the room has the space for it; then a hair, then none: the area stays.
    const wide = [...furnBoxes.map((b) => ({ l: b.l - ROOMY, r: b.r + ROOMY, t: b.t - ROOMY, b: b.b + ROOMY })), ...wallBoxes, ...leafBoxes], airy = put(wide), free = airy.lines === labelLines && !wide.some((b) => overlaps(b, labelBox(airy.at, half, airy.lines)));
    let spot = free ? airy : put(standing);
    if (!free && spot.lines < labelLines) { const close = put([...furnBoxes, ...wallBoxes, ...leafBoxes], lampCircles.map((c) => ({ ...c, r: c.r - 3 }))); if (close.lines === labelLines) spot = close; }
    placedLabels.push(labelBox(spot.at, half, spot.lines));
    labelAt.set(r.id, { ...spot, half });
  }
  // A wall length shows unless a room name or a selection says otherwise (the same rules as drawn below).
  const dimShown = (d: NonNullable<(typeof dims)[number]>) =>
    (d.selected || d.hover || !placedLabels.some((b) => overlaps(b, d.box))) && (d.selected || sel?.type !== 'room') && (d.selected || d.hover || !d.inner) && !(sel?.type === 'opening' && sel.wall === d.i);
  const shownDimBoxes = dims.flatMap((d) => (d && dimShown(d) && !d.covered ? [d.box] : []));

  // A selected door or window: its width, and the gap to each corner, on the side of its wall where they
  // cover no room name or wall length. The width always shows (what it covers fades or steps aside);
  // a gap that would cover something is left out (the panel lists it too).
  const openingTags: { key: string; at: Point; text: string; quiet?: boolean; box: Rect }[] = [];
  if (sel?.type === 'opening') {
    const w = layout.walls[sel.wall];
    const o = w?.openings?.[sel.index];
    if (w && o) {
      const m = S(pointOnWall(w, o.at));
      const len = wallLength(w);
      const nrm: Point = [-(w.b[1] - w.a[1]) / len, (w.b[0] - w.a[0]) / len];
      const t = wallPx(w, s);
      // Outside the home first, away from the furniture.
      const wm: Point = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
      const outward = (wm[0] + nrm[0] - centre[0]) ** 2 + (wm[1] + nrm[1] - centre[1]) ** 2 >= (wm[0] - nrm[0] - centre[0]) ** 2 + (wm[1] - nrm[1] - centre[1]) ** 2 ? 1 : -1;
      const gapA = o.at - o.width / 2, gapB = len - o.at - o.width / 2;
      const blocks = [...cover, ...placedLabels, ...shownDimBoxes];
      const crowds = (b: Rect) => blocks.filter((x) => overlaps(b, x)).length;
      const sideTags = (dir: number) => {
        const off = (t / 2 + 20) * dir;
        const at = (q: Point): Point => [q[0] + nrm[0] * off, q[1] + nrm[1] * off];
        const wide = tagPlace(at(m), `${fmtLen(o.width)} wide`);
        const gaps = [
          gapA * s > 34 ? tagPlace(at(S(pointOnWall(w, gapA / 2))), fmtLen(gapA)) : null,
          gapB * s > 34 ? tagPlace(at(S(pointOnWall(w, len - gapB / 2))), fmtLen(gapB)) : null,
        ];
        return { wide, gaps };
      };
      const near = sideTags(outward), far = sideTags(-outward);
      const pick = crowds(far.wide.box) < crowds(near.wide.box) ? far : near;
      openingTags.push({ key: 'size', ...pick.wide });
      pick.gaps.forEach((g, i) => {
        if (g && !crowds(g.box) && !overlaps(g.box, pick.wide.box)) openingTags.push({ key: i ? 'gapB' : 'gapA', quiet: true, ...g });
      });
    }
  }
  const wideBox = openingTags[0]?.box;

  const roomLabels = layout.rooms.map((r) => {
    const placed = labelAt.get(r.id);
    if (!placed) return null;
    const c = placed.at, half = placed.half;
    const under = (!!selBox && c[0] + half > selBox[0] && c[0] - half < selBox[2] && c[1] + 22 > selBox[1] && c[1] - 18 < selBox[3])
      || (!!wideBox && overlaps(wideBox, labelBox(c, half, placed.lines)));
    return (
      <g key={r.id} className="pl-room-tag" data-under={under}>
      <rect className="pl-room-plate" x={c[0] - half} y={c[1] - 14} width={half * 2} height={placed.lines === 2 ? 34 : 17} rx={phone ? 4 : 6} />
      <text className="pl-room-label" data-room-label={r.id} x={c[0]} y={c[1]} textAnchor="middle">
        <tspan x={c[0]} dy={placed.lines === 2 ? '-0.05em' : '-0.14em'}>{r.name}</tspan>
        {placed.lines === 2 && <tspan x={c[0]} dy="1.3em" className="pl-room-area">{fmtArea(polygonArea(r.polygon))} m²</tspan>}
      </text>
      </g>
    );
  });

  // A wall length that still runs into a room name gives way (the selected wall's always shows).
  // The selected room shows its own side lengths, and a selected door its own size: wall lengths
  // that would say the same thing again step aside.
  const dimNodes = dims.map((d) => {
    if (!d || !dimShown(d)) return null;
    if (!d.selected && wideBox && overlaps(wideBox, d.box)) return null;
    const text = (
      <text key={`d${d.i}`} className="pl-dim" data-selected={d.selected} data-covered={d.covered || undefined} data-wall-label={d.i} x={d.at[0]} y={d.at[1]}
        textAnchor="middle" dominantBaseline="central" transform={`rotate(${d.ang} ${d.at[0]} ${d.at[1]})`}>
        {d.text}
      </text>
    );
    if (!d.inner || !(d.selected || d.hover)) return text;
    // A wall inside the home: a thin dimension line along it with a short tick at each end, the number on it.
    const [a, b, n] = d.line, t = 4;
    return (
      <g key={`d${d.i}`}>
        <path className="pl-dim-line" d={`M${a[0]} ${a[1]}L${b[0]} ${b[1]}M${a[0] - n[0] * t} ${a[1] - n[1] * t}l${n[0] * t * 2} ${n[1] * t * 2}M${b[0] - n[0] * t} ${b[1] - n[1] * t}l${n[0] * t * 2} ${n[1] * t * 2}`} />
        {text}
      </g>
    );
  });
  // Tapping a wall's length selects the wall; on the selected wall it opens a box to type the length.
  // Under the doors, furniture and lamps, so a door or a piece standing on a label still gets the tap.
  const dimHits = dims.map((d) => {
    if (!d || !dimShown(d) || d.covered) return null;
    if (!d.selected && wideBox && overlaps(wideBox, d.box)) return null;
    const hitW = Math.max(48, d.text.length * 7 + 16);
    return (
      <rect key={`dh${d.i}`} className="pl-hit-area" x={d.at[0] - hitW / 2} y={d.at[1] - 16} width={hitW} height={32}
        transform={`rotate(${d.ang} ${d.at[0]} ${d.at[1]})`} data-hit={d.selected ? 'wlen' : 'wall'} data-i={d.i}>
        <title>{d.selected ? 'Type this wall’s length' : `Wall, ${d.text}`}</title>
      </rect>
    );
  });

  // A wall cut through, as built: a thin dark edge, its coat of plaster, the masonry inside. Each layer is drawn for all the
  // walls before the next, so where walls meet they are one.
  const wallLayers = (['pl-wall', 'pl-wall-coat', 'pl-wall-core'] as const).map((cls, k) => (
    <g key={cls} pointerEvents="none">
      {layout.walls.map((w, i) => {
        const a = S(w.a), b = S(w.b), t = wallPx(w, s), coat = Math.min(2.4, t * 0.17);
        return <line key={i} className={cls} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={k === 0 ? t : k === 1 ? t - 1.2 : t - 1.2 - coat * 2} />;
      })}
    </g>
  ));
  const wallNodes = layout.walls.map((w, i) => {
    const a = S(w.a), b = S(w.b);
    const t = wallPx(w, s);
    return (
      <g key={`w${i}`}>
        <line className="pl-hit" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={Math.max(16, t)} data-hit="wall" data-i={i}>
          <title>{`Wall, ${fmtLen(wallLength(w))}`}</title>
        </line>
      </g>
    );
  });

  const openingNodes = layout.walls.flatMap((w, wi) => (w.openings ?? []).map((o, oi) => (
    <OpeningShape key={`o${wi}-${oi}`} wall={w} o={o} view={view} wi={wi} oi={oi} swing={swings.get(`${wi}-${oi}`)}
      selected={sel?.type === 'opening' && sel.wall === wi && sel.index === oi} warn={isWarned({ type: 'opening', wall: wi, index: oi })} />
  )));

  // What stands round a piece decides its look, as in the 3D home: a chair at a desk, the counter with the sink.
  const arounds = useMemo(() => new Map(layout.furniture.filter((f) => f.kind === 'chair' || f.kind === 'counter').map((f) => [f.id, aroundOf(f, layout)])), [layout]);
  const furnitureNode = (f: Furniture, lifted = false) => {
    const [w, , d] = furnitureSize(f);
    const around: Around = arounds.get(f.id) ?? {};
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
    const lw = (label.length * 6.2) / 2 + 3;
    const nameBox: Rect = { l: c[0] - lw, r: c[0] + lw, t: c[1] - 8, b: c[1] + 8 };
    const crowded = placedLabels.some((b) => overlaps(b, nameBox)) || shownDimBoxes.some((b) => overlaps(b, nameBox));
    // A drawn piece says its name only when selected; a kind without a drawing always does, where it fits.
    const fits = (selected || !hasDrawing(f.kind)) && !underLamp && !crowded && along > label.length * 6.2 + 12 && Math.min(W, D) > 16;
    // The selected piece is drawn again on top of names and lamps (`lifted`, not a hit target).
    const hit = lifted ? {} : { 'data-hit': 'furniture', 'data-id': f.id };
    return (
      <g key={lifted ? `lift-${f.id}` : f.id} pointerEvents={lifted ? 'none' : undefined}>
        <g transform={`translate(${c[0]} ${c[1]}) rotate(${-rot})`}>
          <FurnitureArt kind={f.kind} w={w} d={d} scale={s} atDesk={around.atDesk} sink={around.counter?.sink} hob={around.counter?.hob} />
          <rect
            className="pl-furn" data-kind={f.kind} data-selected={selected} data-warn={isWarned({ type: 'furniture', id: f.id })}
            data-lifted={lifted || undefined}
            x={-W / 2} y={-D / 2} width={W} height={D} rx={Math.min(4, W / 6, D / 6)}
            {...hit}
          >
            {!lifted && <title>{`${label}, ${cm(w)} × ${cm(d)} cm`}</title>}
          </rect>
        </g>
        {fits && <text className="pl-furn-label" x={c[0]} y={c[1]} textAnchor="middle" dominantBaseline="central">{label}</text>}
      </g>
    );
  };
  // Rugs lie flat under everything else, on a lighter shadow of their own.
  const rugNodes = layout.furniture.filter((f) => f.kind === 'rug').map((f) => furnitureNode(f));
  const furnitureNodes = layout.furniture.filter((f) => f.kind !== 'rug').map((f) => furnitureNode(f));

  const fixtureNodes = layout.fixtures.map((f) => {
    const selected = sel?.type === 'fixture' && sel.id === f.id;
    const name = f.hueLightId ? p.lightNames.get(f.hueLightId) : undefined;
    const c = S([f.position[0], f.position[2]]);
    const line = isLineKind(f.kind) ? lineEnds(f).map(S) as [Point, Point] : null;
    const title = name ?? `${lampKind(f.kind).label} (not linked)`;
    const signAt = signs.get(f.id), press = signAt ? pressCircle(f, s, c, signAt) : { x: c[0], y: c[1], r: Math.max(15, symbolRadius(f, s) + 4) };
    return (
      <g key={f.id} className="pl-fixture" data-kind={f.kind} data-id={f.id}>
        <FixtureSymbol f={f} view={view} linked={!!f.hueLightId} lit={bulbsOf(f).some((id) => p.lightsOn.has(id))} selected={selected} warn={isWarned({ type: 'fixture', id: f.id })} signAt={signAt} />
        {line ? (
          <line className="pl-hit" x1={line[0][0]} y1={line[0][1]} x2={line[1][0]} y2={line[1][1]} strokeWidth={22} strokeLinecap="round" data-hit="fixture" data-id={f.id}>
            <title>{title}</title>
          </line>
        ) : (
          <circle className="pl-hit-area" cx={press.x} cy={press.y} r={press.r} data-hit="fixture" data-id={f.id}>
            <title>{title}</title>
          </circle>
        )}
        {selected && name && <text className="pl-lamp-label" x={c[0]} y={c[1] + Math.max(24, symbolRadius(f, s) + 16)} textAnchor="middle">{name}</text>}
      </g>
    );
  });

  // ----- selection overlay and handles -----
  const shown = (id: LayerId) => !layers.hidden.includes(id);
  const off = (id: LayerId) => (layers.locked.includes(id) ? 'none' : undefined);
  // A small padlock on each locked thing that is shown.
  const lockMarks = lockedRefs(layout).filter((r) => shown(layerOf(r))).map((r) => {
    const b = boundsOf(layout, r);
    if (!b) return null;
    const q = S([b[2], b[1]]);
    return (
      <g key={refKey(r)} className="pl-lock" transform={`translate(${q[0] + 2} ${q[1] - 2})`} data-ref={refKey(r)}>
        <rect x={-7} y={-9} width={14} height={11} rx={2.5} /><path d="M-4 -9 v-3 a4 4 0 0 1 8 0 v3" />
      </g>
    );
  });
  // A locked thing shows that it is picked, but none of its handles.
  const selLocked = !!selection && !group.length && isLocked(layout, selection);
  const overlay: ReactNode[] = [];
  if (sel?.type === 'wall' && layout.walls[sel.index]) {
    const w = layout.walls[sel.index]!;
    const a = S(w.a), b = S(w.b);
    const t = wallPx(w, s);
    overlay.push(<line key="glow" className="pl-sel-wall" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeWidth={t + 8} />);
    overlay.push(<line key="sel" className="pl-sel-line" x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />);
    overlay.push(<StartMark key="start" w={w} view={view} />);
    const keep = p.wallKeep ?? 'a';
    const pin = keep === 'a' ? a : keep === 'b' ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point;
    overlay.push(<g key="pin" className="pl-pin" data-keep={keep} pointerEvents="none"><circle cx={pin[0]} cy={pin[1] - 16} r={5} /><line x1={pin[0]} y1={pin[1] - 11} x2={pin[0]} y2={pin[1] - 3} /><title>Stays put when the length changes</title></g>);
    for (const end of ['a', 'b'] as const) {
      const q = end === 'a' ? a : b;
      const active = activeEnd?.kind === 'end' && activeEnd.wall === sel.index && activeEnd.end === end;
      overlay.push(
        <g key={end} className="pl-end-handle" data-active={active}>
          <circle className="pl-handle-halo" cx={q[0]} cy={q[1]} r={13} />
          <circle className="pl-handle" cx={q[0]} cy={q[1]} r={7} />
          <circle className="pl-hit-area" cx={q[0]} cy={q[1]} r={END_HIT} data-hit="end" data-i={sel.index} data-end={end}>
            <title>{end === 'a' ? 'Wall start. Drag to move this end.' : 'Wall end. Drag to move this end.'}</title>
          </circle>
        </g>,
      );
    }
    if (activeEnd?.kind === 'end' && activeEnd.wall === sel.index) {
      // While an end is dragged: the length on the wall, and its angle when it is not straight.
      const n = unitNormal(a, b);
      overlay.push(<SizeTag key="dlen" at={[(a[0] + b[0]) / 2 + n[0] * 24, (a[1] + b[1]) / 2 + n[1] * 24]} text={fmtLen(wallLength(w))} />);
      const deg = wallAngle(w);
      if (!isSquareAngle(deg)) {
        const fixed = activeEnd.end === 'a' ? b : a;
        overlay.push(<SizeTag key="dang" at={[fixed[0] - n[0] * 24, fixed[1] - n[1] * 24]} text={fmtDeg(deg)} />);
      }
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
              <circle className="pl-hit-area" cx={m[0]} cy={m[1]} r={18} data-hit="mid" data-id={r.id} data-i={i}><title>Drag to add a corner here</title></circle>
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
        overlay.push(<SizeTag key={`e${i}`} at={[m[0] + n[0] * 26, m[1] + n[1] * 26]} text={fmtLen(distance(r.polygon[i]!, r.polygon[(i + 1) % r.polygon.length]!))} edge
          hit={{ hit: 'edge', id: r.id, i }} label={`Type the length of side ${i + 1} to ${((i + 1) % pts.length) + 1}`} />);
      });
      pts.forEach((q, i) => {
        // The corner's number, outside the room, as the inspector lists it.
        const out = unitAway(q, mid);
        overlay.push(
          <g key={`v${i}`}>
            <rect className="pl-handle" x={q[0] - 6} y={q[1] - 6} width={12} height={12} rx={3} />
            <text className="pl-corner-n" x={q[0] + out[0] * 16} y={q[1] + out[1] * 16} textAnchor="middle" dominantBaseline="central" pointerEvents="none">{i + 1}</text>
            <circle className="pl-hit-area" cx={q[0]} cy={q[1]} r={22} data-hit="vertex" data-id={r.id} data-i={i}>
              <title>{`Corner ${i + 1}. Drag to move it${isTouchNow() ? '' : ', double-click to remove it'}.`}</title>
            </circle>
          </g>,
        );
      });
    }
  }
  if (sel?.type === 'furniture') {
    const f = layout.furniture.find((x) => x.id === sel.id);
    if (f) {
      const [w, , d] = furnitureSize(f);
      const c = S([f.position[0], f.position[2]]);
      const W = Math.max(3, w * s), D = Math.max(3, d * s);
      // A shallow piece's top handle is outside it: the knob stands clear beyond.
      const reach = D / 2 + (D < NARROW ? 62 : 28);
      overlay.push(furnitureNode(f, true));
      // What stands on it is drawn again too, so you see it come along (not a hit target).
      for (const x of layout.fixtures.filter((q) => q.standsOn === f.id)) {
        overlay.push(
          <g key={`lift-${x.id}`} className="pl-lifted-lamp" pointerEvents="none">
            <FixtureSymbol f={x} view={view} linked={!!x.hueLightId} lit={bulbsOf(x).some((id) => p.lightsOn.has(id))} selected={false} warn={false} signAt={signs.get(x.id)} />
          </g>,
        );
      }
      overlay.push(
        <g key="sel" transform={`translate(${c[0]} ${c[1]}) rotate(${-(f.rotation ?? 0)})`}>
          <rect className="pl-sel-rect" x={-W / 2 - 3} y={-D / 2 - 3} width={W + 6} height={D + 6} rx={5} />
          <line className="pl-rot-stem" x1={0} y1={-D / 2 - 3} x2={0} y2={-reach + 8} />
          <circle className="pl-handle pl-rot" cx={0} cy={-reach} r={8} />
          <path className="pl-rot-icon" d={`M-3.2 ${-reach - 1.5}a3.6 3.6 0 1 0 3.6-2.2`} />
          <circle className="pl-hit-area" cx={0} cy={-reach} r={22} data-hit="rotate" data-id={f.id}><title>Turn it</title></circle>
          {/* Squares on the sides and corners stretch it; the opposite side stays put. Small pieces get side squares only. */}
          {([[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]] as const).filter(([hx, hy]) => (hx && hy ? W > 40 && D > 40 : true)).map(([hx, hy]) => {
            const x = (hx * (W + 6)) / 2, y = (hy * (D + 6)) / 2;
            const r = hx && hy ? 16 : 18;
            // Where it is pressed: on a narrow piece wholly outside it, so a drag inside always moves it.
            const cx = hx && W < NARROW ? hx * (W / 2 + r) : x, cy = hy && D < NARROW ? hy * (D / 2 + r) : y;
            return (
              <g key={`h${hx}${hy}`}>
                <rect className="pl-handle pl-size-handle" x={x - 5} y={y - 5} width={10} height={10} rx={2} />
                <circle className="pl-hit-area" cx={cx} cy={cy} r={r} data-hit="fside" data-id={f.id} data-sx={hx} data-sy={hy}>
                  <title>Drag to make it bigger or smaller</title>
                </circle>
              </g>
            );
          })}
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
      if (isLineKind(f.kind)) {
        const [A, B] = lineEnds(f).map(S) as [Point, Point];
        overlay.push(<line key="sel" className="pl-sel-glow" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />);
        const r = resolveFixture(f);
        const n: Point = [-along(r.rotation)[1], along(r.rotation)[0]];
        overlay.push(<SizeTag key="size" at={[(A[0] + B[0]) / 2 + n[0] * 22, (A[1] + B[1]) / 2 + n[1] * 22]} text={fmtLen(r.length)} />);
        // Each end is a handle: drag it to make the strip longer or shorter, or to turn it; the other end stays.
        // The 48 px target sits mostly outside the line, reaching at most a quarter of the way in, so a
        // drag from the middle of even a short strip still moves it.
        const linePx = Math.hypot(B[0] - A[0], B[1] - A[1]);
        const u: Point = linePx > 0 ? [(B[0] - A[0]) / linePx, (B[1] - A[1]) / linePx] : [1, 0];
        const reachIn = Math.min(END_HIT, linePx / 4);
        const label = lampKind(f.kind).label;
        for (const [end, q, dir] of [['a', A, -1], ['b', B, 1]] as const) {
          const hc: Point = [q[0] + u[0] * dir * (END_HIT - reachIn), q[1] + u[1] * dir * (END_HIT - reachIn)];
          const active = activeEnd?.kind === 'fend' && activeEnd.id === f.id && activeEnd.end === end;
          overlay.push(
            <g key={`fe-${end}`} className="pl-end-handle" data-active={active} data-fend={end}>
              <circle className="pl-handle-halo" cx={q[0]} cy={q[1]} r={12} />
              <circle className="pl-handle" cx={q[0]} cy={q[1]} r={6} />
              <circle className="pl-hit-area" cx={hc[0]} cy={hc[1]} r={END_HIT} data-hit="fend" data-id={f.id} data-end={end}>
                <title>{`${end === 'a' ? 'Start' : 'End'} of the ${label.toLowerCase()}. Drag to make it longer or shorter.`}</title>
              </circle>
            </g>,
          );
        }
        if (activeEnd?.kind === 'fend' && activeEnd.id === f.id && !isSquareAngle(r.rotation)) {
          const fixed = activeEnd.end === 'a' ? B : A;
          overlay.push(<SizeTag key="angle" at={[fixed[0] - n[0] * 22, fixed[1] - n[1] * 22]} text={fmtDeg(r.rotation)} />);
        }
      } else {
        overlay.push(<circle key="sel" className="pl-sel-ring" cx={c[0]} cy={c[1]} r={Math.max(11, symbolRadius(f, s) + 5)} />);
      }
    }
  }
  if (sel?.type === 'opening') {
    const w = layout.walls[sel.wall];
    const o = w?.openings?.[sel.index];
    if (w && o) {
      const t = wallPx(w, s);
      const A = S(pointOnWall(w, o.at - o.width / 2)), B = S(pointOnWall(w, o.at + o.width / 2));
      overlay.push(<line key="glow" className="pl-sel-wall" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={t + 8} />);
      overlay.push(<StartMark key="start" w={w} view={view} />);
      for (const g of openingTags) overlay.push(<SizeTag key={g.key} quiet={g.quiet} at={g.at} text={g.text} />);
      // Square ends: drag one to make the door or window wider or narrower; the other end stays put.
      // Each end's 44 px target sits mostly outside the door, reaching at most a quarter of the way in,
      // so a drag from the middle of even a small door still slides it.
      const doorPx = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const u: Point = doorPx > 0 ? [(B[0] - A[0]) / doorPx, (B[1] - A[1]) / doorPx] : [1, 0];
      const reachIn = Math.min(22, doorPx / 4);
      for (const [side, q, dir] of [['start', A, -1], ['end', B, 1]] as const) {
        const hc: Point = [q[0] + u[0] * dir * (22 - reachIn), q[1] + u[1] * dir * (22 - reachIn)];
        overlay.push(
          <g key={`oe-${side}`}>
            <rect className="pl-handle" x={q[0] - 6} y={q[1] - 6} width={12} height={12} rx={3} />
            <circle className="pl-hit-area" cx={hc[0]} cy={hc[1]} r={22} data-hit="oend" data-wall={sel.wall} data-i={sel.index} data-side={side}>
              <title>Drag to make it wider or narrower</title>
            </circle>
          </g>,
        );
      }
    }
  }

  // ----- many picked: a dashed box round each, and the box being drawn -----
  if (group.length > 1) {
    for (const r of group) {
      const b = boundsOf(layout, r);
      if (!b) continue;
      const A = S([b[0], b[1]]), B = S([b[2], b[3]]);
      overlay.push(<rect key={`g-${refKey(r)}`} className="pl-sel-rect pl-group-item" x={A[0] - 4} y={A[1] - 4} width={B[0] - A[0] + 8} height={B[1] - A[1] + 8} rx={4} />);
    }
  }
  if (pickBox) {
    const [a, b] = pickBox;
    const A = S([Math.min(a[0], b[0]), Math.min(a[1], b[1])]), B = S([Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
    overlay.push(<rect key="pickbox" className="pl-pick-box" x={A[0]} y={A[1]} width={B[0] - A[0]} height={B[1] - A[1]} />);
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
            <SizeTag at={[(A[0] + B[0]) / 2, (A[1] + B[1]) / 2]} text={fmtLen(dd)} quiet />
          </g>,
        );
      }
    }
  }

  // ----- smart snapping: a marker on the target, the wall face it lies on, thin guide lines -----
  if (snapShow) {
    for (const [i, [g0, g1]] of snapShow.guides.entries()) {
      const A = S(g0), B = S(g1);
      guides.push(<line key={`sg${i}`} className="pl-snap-guide" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />);
    }
    if (snapShow.segment) {
      const A = S(snapShow.segment.a), B = S(snapShow.segment.b);
      guides.push(<line key="sface" className="pl-snap-face" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />);
    }
    const T = S(snapShow.target);
    guides.push(
      <g key="smark" className="pl-snap-mark" data-kind={snapShow.kind} transform={`translate(${T[0]} ${T[1]})`}>
        {/* Drawn round the handle (12 px) so it shows while the end sits on it. */}
        {snapShow.kind === 'corner' ? <rect x={-9} y={-9} width={18} height={18} />
          : snapShow.kind === 'end' ? <circle r={10} />
          : snapShow.kind === 'edge' ? <path d="M0 -11L11 0L0 11L-11 0Z" />
          : <path d="M-9 0H9M0 -9V9" />}
      </g>,
    );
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
      if (len > 0) preview.push(<SizeTag key="len" at={[(F[0] + C[0]) / 2, (F[1] + C[1]) / 2 - 18]} text={fmtLen(len)} />);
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
      preview.push(<SizeTag key="len" at={[(L[0] + C[0]) / 2, (L[1] + C[1]) / 2 - 18]} text={fmtLen(distance(last, cursor))} />);
    }
  }
  if (rect) {
    const [a, b] = rect;
    const A = S([Math.min(a[0], b[0]), Math.min(a[1], b[1])]);
    const B = S([Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
    preview.push(<rect key="rect" className="pl-draft-rect" x={A[0]} y={A[1]} width={B[0] - A[0]} height={B[1] - A[1]} />);
    preview.push(<SizeTag key="w" at={[(A[0] + B[0]) / 2, A[1] - 14]} text={fmtLen(Math.abs(b[0] - a[0]))} />);
    preview.push(<SizeTag key="h" at={[B[0] + 26, (A[1] + B[1]) / 2]} text={fmtLen(Math.abs(b[1] - a[1]))} />);
  }
  if (cursor && !rect && (tool === 'door' || tool === 'window')) {
    const hw = wallUnder(layout, cursor, s, 48);
    const w = hw ? layout.walls[hw.wall] : undefined;
    const width = tool === 'door' ? options.doorWidth : options.windowWidth;
    const at = hw && w ? fitOpeningAt(w, width, hw.at) : null;
    if (hw && w && at !== null) {
      const A = S(pointOnWall(w, at - width / 2)), B = S(pointOnWall(w, at + width / 2));
      preview.push(<line key="ghost" className="pl-ghost-opening" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={Math.max(4, (w.thickness ?? 0.12) * s + 2)} />);
    }
  }
  if (cursor && tool === 'furniture') {
    const [w, , d] = catalogItem(options.furnitureKind)?.size ?? UNKNOWN_FURNITURE_SIZE;
    const C = S(cursor);
    // Where a tap would really put it: moved flush when it is just inside something, red where it may not go at all.
    const would = fit(layout, addFurniture(layout, options.furnitureKind, snapAt(cursor), { id: 'ghost' }), REACH);
    const at = would.ok ? would.layout.furniture.find((f) => f.id === 'ghost') : undefined;
    const G = at ? S([at.position[0], at.position[2]]) : C;
    preview.push(<rect key="ghost" className="pl-ghost" data-ok={would.ok} x={G[0] - (w * s) / 2} y={G[1] - (d * s) / 2} width={w * s} height={d * s} rx={3} />);
    if (!would.ok) preview.push(<SizeTag key="why" at={[C[0], C[1] - (d * s) / 2 - 16]} text={would.words} warn />);
  }
  if (line) {
    const [a, b] = line;
    const A = S(a), B = S(b);
    const k = options.lampKind;
    const range = lengthRange(k);
    const len = snapLen(distance(a, b));
    const ok = !!range && len >= range[0] - 1e-9 && len <= range[1] + 1e-9;
    preview.push(<line key="line" className="pl-ghost-line" data-kind={k} data-ok={ok} x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />);
    preview.push(<circle key="start" className="pl-draft-dot" cx={A[0]} cy={A[1]} r={4.5} />);
    preview.push(<SizeTag key="len" at={[(A[0] + B[0]) / 2, (A[1] + B[1]) / 2 - 18]} text={fmtLen(len)} warn={!ok} />);
  } else if (cursor && tool === 'lamp') {
    const k = options.lampKind;
    if (isLineKind(k)) {
      // A tap places the default length, running right from the point (a track centred on it).
      const len = lampKind(k).defaults.length ?? 1;
      const a: Point = k === 'strip' ? cursor : [cursor[0] - len / 2, cursor[1]];
      const A = S(a), B = S([a[0] + len, a[1]]);
      preview.push(<line key="ghost" className="pl-ghost-line" data-kind={k} data-ok x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />);
    } else if (k === 'wall') {
      const mount = wallMount(layout, cursor, snapLen);
      const ghost: Fixture = { id: 'ghost', kind: 'wall', roomId: '', position: mount ? [mount.at[0], 0, mount.at[1]] : [cursor[0], 0, cursor[1]], rotation: mount?.rotation ?? 0 };
      preview.push(<g key="ghost" className="pl-ghost-fixture"><FixtureSymbol f={ghost} view={view} linked={false} lit={false} selected={false} warn={false} /></g>);
    } else {
      const C = S(cursor);
      const would = fit(layout, addFixture(layout, k, k === 'table_lamp' ? tableSpot(layout, cursor, false) : snapAt(cursor), { id: 'ghost' }), REACH);
      preview.push(<circle key="ghost" className="pl-ghost" data-ok={would.ok} cx={C[0]} cy={C[1]} r={Math.max(7, symbolRadius({ id: 'ghost', kind: k, roomId: '', position: [0, 0, 0] }, s))} />);
      if (!would.ok) preview.push(<SizeTag key="why" at={[C[0], C[1] - 26]} text={would.words} warn />);
    }
  }
  if (cursor && (tool === 'wall' || tool === 'room')) {
    const C = S(cursor);
    preview.push(<circle key="cur" className="pl-cursor" cx={C[0]} cy={C[1]} r={3.5} />);
  }

  // ----- what overlaps, and what is outside the home -----
  const clashMarks: ReactNode[] = [];
  const said = new Set<string>(), painted = new Set<string>();
  for (const c of [...met, ...outside]) {
    for (const t of c.b ? [c.a, c.b] : [c.a]) {
      const key = thingKey(t), b = solids.get(key);
      if (!b || painted.has(key) || !shown(t.type === 'furniture' ? 'furniture' : 'lamps')) continue;
      painted.add(key);
      const C = S([b.x, b.z]);
      clashMarks.push(
        <g key={key} className="pl-clash" data-id={t.id}>
          {b.solids.map((x, i) => <polygon key={i} points={outline(x).map((q) => S(q).join(',')).join(' ')} />)}
          {/* A lamp's foot is small: a ring so it is seen at any zoom. */}
          {t.type === 'fixture' && <circle cx={C[0]} cy={C[1]} r={15} />}
        </g>,
      );
    }
  }
  for (const c of [...met, ...outside]) {
    // One reason for each overlap: beside the one picked, else the smaller or later of the two.
    const picked = sel && (sel.type === 'furniture' || sel.type === 'fixture') && sel.type === c.a.type && sel.id === c.a.id;
    const subject = c.b && !picked ? c.b : c.a;
    const key = thingKey(subject), b = solids.get(key);
    if (!b || said.has(key) || said.size >= 6 || !painted.has(key)) continue;
    said.add(key);
    clashMarks.push(<SizeTag key={`why-${key}`} at={S([b.x, b.z])} text={c.out ? 'It is outside your home.' : clashWords(layout, c, subject)} warn />);
  }

  // ----- grid -----
  const empty = tool === 'select' && !draft && !layout.walls.length && !layout.rooms.length && !layout.furniture.length && !layout.fixtures.length;
  const minor = s >= MINOR_GRID_SCALE;
  const grid = gridShown(tool, empty || !!draft);
  const M = s; // 1 m in px
  const origin = S([0, 0]);

  return (
    <div className="plan-canvas" ref={wrapRef} data-low={low || undefined}>
      <PlanBackdrop rooms={layout.rooms} low={low} />
      <svg
        ref={svgRef} width={size.w} height={size.h} className="plan-svg" data-tool={tool} tabIndex={0} data-kbd={kbd}
        onKeyDown={() => setKbd(true)} onBlur={(e) => { quietFocus.current = document.activeElement === e.currentTarget; }}
        onFocus={() => { if (!quietFocus.current) setKbd(true); quietFocus.current = false; }}
        role="application" aria-roledescription="floor plan" aria-label="Floor plan, drawn to scale. Sizes in centimetres."
        onPointerDown={onPointerDown} onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)} onPointerCancel={(e) => finish(e, true)}
        onPointerLeave={() => { setHoverWall(null); if (!gesture.current) setCursor(null); }}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      >
        <defs>
          <pattern id={`${uid}-minor`} width={M / 10} height={M / 10} patternUnits="userSpaceOnUse" x={view.ox} y={view.oy}>
            <path d={`M ${M / 10} 0 L 0 0 0 ${M / 10}`} className="pl-grid-minor" />
          </pattern>
          <pattern id={`${uid}-major`} width={M} height={M} patternUnits="userSpaceOnUse" x={view.ox} y={view.oy}>
            <path d={`M ${M} 0 L 0 0 0 ${M}`} className="pl-grid-major" />
          </pattern>
          <LookDefs />
          {!low && (
            <>
              <filter id={`${uid}-rugshadow`} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
                <feDropShadow dx="0.6" dy="0.8" stdDeviation="1" floodColor="#2b1c10" floodOpacity="0.22" />
              </filter>
            </>
          )}
        </defs>
        <rect className="pl-bg" width={size.w} height={size.h} />
        <UnderLayer layout={layout} view={view} low={low} />
        <FloorLayer rooms={layout.rooms} view={view} uid={uid} low={low} />
        {p.underlay && (
          <image
            className="pl-underlay" href={p.underlay.src} pointerEvents="none" preserveAspectRatio="none"
            x={S(p.underlay.offset ?? [0, 0])[0]} y={S(p.underlay.offset ?? [0, 0])[1]} opacity={p.underlay.opacity / 100}
            width={(p.underlay.widthPx * p.underlay.cmPerPx / 100) * s} height={(p.underlay.heightPx * p.underlay.cmPerPx / 100) * s}
          />
        )}
        {grid && minor && <rect className="pl-grid" width={size.w} height={size.h} fill={`url(#${uid}-minor)`} pointerEvents="none" />}
        {grid && <rect className="pl-grid" width={size.w} height={size.h} fill={`url(#${uid}-major)`} pointerEvents="none" />}
        {grid && <path className="pl-origin" d={`M${origin[0] - 8} ${origin[1]}h16M${origin[0]} ${origin[1] - 8}v16`} />}
        {shown('rooms') && <g data-layer="rooms" pointerEvents={off('rooms')}>{roomNodes}</g>}
        {shown('furniture') && <g data-layer="furniture" pointerEvents={off('furniture')} filter={low ? undefined : `url(#${uid}-rugshadow)`}>{rugNodes}</g>}
        {shown('lamps') && <LightLayer layout={layout} view={view} low={low} />}
        {shown('walls') && <g data-layer="walls" pointerEvents={off('walls')}>{wallLayers}{wallNodes}</g>}
        {shown('walls') && <g pointerEvents={off('walls')}>{dimHits}</g>}
        {shown('openings') && <g data-layer="openings" pointerEvents={off('openings')}>{openingNodes}</g>}
        {shown('openings') && <FrontDoorMarks layout={layout} view={view} tags={doorTags} phone={phone} />}
        {!low && shown('furniture') && <FurnitureShadows items={layout.furniture} view={view} uid={uid} sizeOf={furnitureSize} />}
        {shown('furniture') && <g className="pl-furniture" data-layer="furniture" pointerEvents={off('furniture')}>{furnitureNodes}</g>}
        {shown('rooms') && <g pointerEvents="none">{roomLabels}</g>}
        {shown('lamps') && <g className="pl-lamps" data-layer="lamps" pointerEvents={off('lamps')}>{fixtureNodes}</g>}
        <g className="pl-clashes" pointerEvents="none">{clashMarks}</g>
        <g pointerEvents="none">{lockMarks}</g>
        <g pointerEvents="none">{dimNodes}</g>
        <g pointerEvents="none">{guides}</g>
        <g pointerEvents="none">{preview}</g>
        <g className="pl-overlay" data-locked={selLocked || undefined}>{overlay}</g>
      </svg>
      <div className="plan-scale" aria-hidden="true">
        <span className="plan-scale-bar" style={{ width: bar.m * s }} />
        <span>{bar.label}</span>
      </div>
      {why ? <div className="plan-hint plan-why glass" role="status" data-bad={why.ref ? true : undefined}>{why.words}</div>
        : hint && <div className="plan-hint glass" role="status">{hint}</div>}
      {barList.length > 0 && (
        <SelectionBar actions={barList} at={barAt} onAction={onBarAction} onSize={onBarSize}
          open={menu?.kind === 'more' ? 'more' : menu?.kind === 'lineup' ? 'line-up' : null} />
      )}
      {menu && menuList.length > 0 && (
        <PlanMenu rows={menuList} at={menu.at} canvas={size} onClose={closeMenu} label={menu.kind === 'lineup' ? 'Line up' : 'More'}
          onAction={(id) => { setMenu(null); runAction(id); }} />
      )}
      {editing && <SizeEditor store={store} layout={layout} editing={editing} size={size} wallKeep={p.wallKeep ?? 'a'} onClose={() => setEditing(null)} />}
      {empty && (
        <div className="plan-empty">
          <div className="plan-empty-card glass" role="region" aria-labelledby={`${uid}-empty`}>
            <h2 id={`${uid}-empty`}>Draw your home</h2>
            <p>Add a PDF or a picture of your floor plan and Lumen copies its walls and rooms. Or draw them yourself; every size can be typed exactly.</p>
            <div className="plan-empty-actions">
              <button className="btn primary" onClick={() => navigate('/plan/import')}>Use my own floor plan</button>
              {p.onHueRooms && <button className="btn plan-empty-hue" onClick={p.onHueRooms}>Use my Hue rooms</button>}
              <button className="btn" onClick={() => p.onTool?.('wall')}>Draw walls</button>
              <button className="btn" onClick={() => p.onTool?.('room')}>Draw a room</button>
            </div>
          </div>
        </div>
      )}
      {p.children}
    </div>
  );
}

/** Unit vector from `from` towards `p` (straight up when they coincide). */
function unitAway(p: Point, from: Point): Point {
  const d = Math.hypot(p[0] - from[0], p[1] - from[1]);
  return d > 1e-6 ? [(p[0] - from[0]) / d, (p[1] - from[1]) / d] : [0, -1];
}

/** "S" beside a wall's start: what "gap to the start corner" and "Start" measure from. */
function StartMark({ w, view }: { w: Wall; view: View }) {
  const a = toScreen(view, w.a), b = toScreen(view, w.b);
  const u = unitAway(b, a);
  const q: Point = [a[0] - u[0] * 16 - u[1] * 14, a[1] - u[1] * 16 + u[0] * 14];
  return (
    <g className="pl-start" pointerEvents="none">
      <circle cx={q[0]} cy={q[1]} r={9} />
      <text x={q[0]} y={q[1]} textAnchor="middle" dominantBaseline="central">S</text>
      <title>Wall start</title>
    </g>
  );
}

/** Keeps the size tags inside the canvas (never cut off under the inspector or the screen edge). */
const TagBounds = { w: 0, h: 0 };

/** Where a size tag lands (kept inside the canvas, as SizeTag draws it) and the box it covers. */
function tagPlace(raw: Point, text: string): { at: Point; text: string; box: Rect } {
  const w = text.length * 6.8 + 12;
  const at: Point = TagBounds.w > 0
    ? [Math.min(TagBounds.w - w / 2 - 4, Math.max(w / 2 + 4, raw[0])), Math.min(TagBounds.h - 14, Math.max(14, raw[1]))]
    : raw;
  return { at, text, box: { l: at[0] - w / 2, r: at[0] + w / 2, t: at[1] - 9.5, b: at[1] + 9.5 } };
}

function SizeTag({ at: raw, text, quiet, edge, warn, hit, label }: {
  at: Point; text: string; quiet?: boolean; edge?: boolean; warn?: boolean;
  /** Makes the tag a button on the plan (a 48 px target): data-hit and its data. */
  hit?: Record<string, string | number>;
  label?: string;
}) {
  const w = text.length * 6.8 + 12;
  const at: Point = TagBounds.w > 0
    ? [Math.min(TagBounds.w - w / 2 - 4, Math.max(w / 2 + 4, raw[0])), Math.min(TagBounds.h - 14, Math.max(14, raw[1]))]
    : raw;
  return (
    <g className={quiet ? 'pl-tag quiet' : 'pl-tag'} data-edge={edge || undefined} data-warn={warn || undefined} data-button={hit ? true : undefined}
      pointerEvents={hit ? undefined : 'none'}>
      <rect x={at[0] - w / 2} y={at[1] - 9.5} width={w} height={19} rx={9.5} />
      <text x={at[0]} y={at[1]} textAnchor="middle" dominantBaseline="central">{text}</text>
      {hit && (
        <rect className="pl-hit-area" x={at[0] - Math.max(48, w + 8) / 2} y={at[1] - 24} width={Math.max(48, w + 8)} height={48} {...Object.fromEntries(Object.entries(hit).map(([k, v]) => [`data-${k}`, v]))}>
          <title>{label ?? 'Change this size'}</title>
        </rect>
      )}
    </g>
  );
}

/** A wall's thickness on screen: its real thickness, never under 4 px (UI-PLAN-002 WT). */
const wallPx = (w: Wall, s: number) => Math.max(4, (w.thickness ?? WALL_DEFAULTS.thickness) * s);

function OpeningShape({ wall: w, o, view, wi, oi, swing, selected, warn }: { wall: Wall; o: Opening; view: View; wi: number; oi: number; swing?: DoorSwing; selected: boolean; warn: boolean }) {
  const len = wallLength(w);
  if (len === 0) return null;
  const s = view.scale;
  const t = wallPx(w, s);
  const A = toScreen(view, pointOnWall(w, o.at - o.width / 2));
  const B = toScreen(view, pointOnWall(w, o.at + o.width / 2));
  const u: Point = [(B[0] - A[0]) / Math.max(1e-9, Math.hypot(B[0] - A[0], B[1] - A[1])), (B[1] - A[1]) / Math.max(1e-9, Math.hypot(B[0] - A[0], B[1] - A[1]))];
  const n: Point = [-u[1], u[0]];
  const W = o.width * s;
  let shape: ReactNode = null;
  if (o.kind === 'window') {
    // The wall's two faces as hairline frames, one pale pane between them and a mullion across the middle.
    const k = t / 2 - 0.4, M: Point = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    shape = (
      <>
        <line className="pl-win pl-win-glass" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={Math.max(1.4, t * 0.34)} />
        <line className="pl-win" x1={A[0] + n[0] * k} y1={A[1] + n[1] * k} x2={B[0] + n[0] * k} y2={B[1] + n[1] * k} />
        <line className="pl-win" x1={A[0] - n[0] * k} y1={A[1] - n[1] * k} x2={B[0] - n[0] * k} y2={B[1] - n[1] * k} />
        {W > 24 && <line className="pl-win" x1={M[0] + n[0] * k} y1={M[1] + n[1] * k} x2={M[0] - n[0] * k} y2={M[1] - n[1] * k} />}
      </>
    );
  } else if (swing) {
    // Each leaf stands square to the wall, on the side it opens to, and its way there is dashed. A wide passage has none.
    const R = swing.two ? W / 2 : W, M: Point = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    const leaf = (H: Point, F: Point) => {
      const T: Point = [H[0] + n[0] * swing.s * R, H[1] + n[1] * swing.s * R];
      const cross = (F[0] - H[0]) * (T[1] - H[1]) - (F[1] - H[1]) * (T[0] - H[0]);
      return (
        <Fragment key={H === A ? 'a' : 'b'}>
          <line className="pl-door-leaf" x1={H[0]} y1={H[1]} x2={T[0]} y2={T[1]} />
          <path className="pl-door-swing" d={`M ${F[0]} ${F[1]} A ${R} ${R} 0 0 ${cross > 0 ? 1 : 0} ${T[0]} ${T[1]}`} />
        </Fragment>
      );
    };
    shape = swing.two ? [leaf(A, M), leaf(B, M)] : swing.hinge === 'x0' ? leaf(A, B) : leaf(B, A);
  }
  return (
    <g data-selected={selected} data-warn={warn} className="pl-opening">
      <line className="pl-gap" data-kind={o.kind} x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={t + 1.5} />
      {shape}
      {selected && <line className="pl-sel-line" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />}
      <line className="pl-hit" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} strokeWidth={Math.max(18, t + 8)} data-hit="opening" data-wall={wi} data-i={oi}>
        <title>{`${o.kind === 'door' ? 'Door' : 'Window'}, ${cm(o.width)} cm`}</title>
      </line>
    </g>
  );
}

/** Air between a room's name and a wall or a piece of furniture, px. */
const PLATE_AIR = 3, ROOMY = 7;

/** Plan radius in px of a round lamp symbol as drawn (its shade, arms or plate), for hit areas and rings. */
function symbolRadius(f: Fixture, scale: number): number {
  const r = resolveFixture(f);
  switch (f.kind) {
    case 'chandelier': return Math.max(10, chandelierReach(f) * scale + (r.shade ? Math.max(2.5, (r.shade.diameter / 2) * scale) : 3));
    case 'wall': return Math.max(7, ((r.shade?.diameter ?? WALL_PLATE * 2) / 2) * scale);
    case 'ceiling': return Math.max(6, 0.15 * scale);
    case 'recessed': return Math.max(5, 0.05 * scale);
    case 'strip': case 'track': return 6;
    default: return Math.max(6, r.shade ? (r.shade.diameter / 2) * scale : 6);
  }
}

/** Half the size of a lamp's sign, px. */
const signRadius = (scale: number) => Math.min(10, Math.max(7.5, 0.13 * scale));
/** The short stem from such a lamp to its sign, px: as over the 3D home. */
const STEM = 7;

/**
 * A lamp that stands (by the bed, on the desk, on the floor) is seen from above, so its sign is beside it on a short stem, not on it: over, right of,
 * left of or under it, or at a slant, the first that is clear of walls, other lamps and other furniture. No clear place: over it.
 */
function signsBeside(layout: HomeLayout, view: View, furniture: Rect[]): Map<string, Point> {
  const out = new Map<string, Point>(), s = view.scale, r = signRadius(s);
  const at = layout.fixtures.map((f) => ({ f, c: toScreen(view, [f.position[0], f.position[2]]) }));
  const walls = layout.walls.map((w) => ({ a: toScreen(view, w.a), b: toScreen(view, w.b), t: wallPx(w, s) / 2 }));
  const toLine = (p: Point, a: Point, b: Point) => {
    const u: Point = [b[0] - a[0], b[1] - a[1]], k = Math.max(0, Math.min(1, ((p[0] - a[0]) * u[0] + (p[1] - a[1]) * u[1]) / Math.max(1e-6, u[0] ** 2 + u[1] ** 2)));
    return Math.hypot(p[0] - a[0] - u[0] * k, p[1] - a[1] - u[1] * k);
  };
  for (const { f, c } of at) {
    if (f.kind !== 'table_lamp' && f.kind !== 'floor_lamp') continue;
    const d = symbolRadius(f, s) + STEM + r, k = d * Math.SQRT1_2;
    const spots = ([[0, -d], [d, 0], [-d, 0], [0, d], [k, -k], [-k, -k], [k, k], [-k, k]] as Point[]).map(([x, y]): Point => [c[0] + x, c[1] + y]);
    const others = furniture.filter((b) => !(c[0] > b.l && c[0] < b.r && c[1] > b.t && c[1] < b.b));
    const clear = (p: Point) => walls.every((w) => toLine(p, w.a, w.b) > w.t + r)
      && at.every((o) => o.f === f || Math.hypot(o.c[0] - p[0], o.c[1] - p[1]) > symbolRadius(o.f, s) + r)
      && !others.some((b) => p[0] + r > b.l && p[0] - r < b.r && p[1] + r > b.t && p[1] - r < b.b);
    out.set(f.id, spots.find(clear) ?? spots[0]!);
  }
  return out;
}
/** Where such a lamp is pressed: the lamp and its sign, both. */
function pressCircle(f: Fixture, s: number, c: Point, sign: Point): { x: number; y: number; r: number } {
  const shade = symbolRadius(f, s), r = signRadius(s), d = Math.hypot(sign[0] - c[0], sign[1] - c[1]), R = (shade + d + r) / 2, k = (R - shade) / Math.max(1e-6, d);
  return { x: c[0] + (sign[0] - c[0]) * k, y: c[1] + (sign[1] - c[1]) * k, r: Math.max(15, R + 1) };
}

/**
 * A lamp drawn to scale on the plan (docs/LIGHT-TYPES.md "In the Plan"): a strip or a track is a
 * line of its real length, a wall light a half-disc against its wall, a chandelier shows its arms,
 * and a shade's diameter is the circle round the lamp that has one. Tiny sizes keep a few pixels.
 */
/** A lamp from above: warm and glowing while its light is on, a plain grey symbol while it is off, dashed with no light. */
function FixtureSymbol({ f, view, linked, lit, selected, warn, signAt }: { f: Fixture; view: View; linked: boolean; lit: boolean; selected: boolean; warn: boolean; signAt?: Point }) {
  const s = view.scale;
  const r = resolveFixture(f);
  const c = toScreen(view, [f.position[0], f.position[2]]);
  const core = { className: 'pl-lamp', 'data-linked': linked, 'data-lit': lit, 'data-selected': selected, 'data-warn': warn };
  const shadeCircle = (cx: number, cy: number, key = 'shade') => r.shade && (
    <circle key={key} className="pl-shade" cx={cx} cy={cy} r={Math.max(2.5, (r.shade.diameter / 2) * s)}
      style={lit ? { fill: r.shade.color } : undefined} data-lit={lit} data-style={r.shade.style} />
  );
  /** The sign every lamp has on Home too: a small round key that says its kind, grey while off, full of light while on. One a lamp. */
  const sign = (x = c[0], y = c[1]) => {
    const r = signRadius(s);
    return (
      <g key="sign" className="pl-sign" data-lit={lit} data-linked={linked} data-warn={warn}>
        <circle cx={x} cy={y} r={r} />
        <LampSign kind={f.kind} at={{ x, y, size: r * 1.4 }} />
      </g>
    );
  };
  const glow = lit ? <circle className="pl-lamp-glow" cx={c[0]} cy={c[1]} r={Math.max(14, symbolRadius(f, s) + 6)} data-lit /> : null;
  /** A short tick the way a spot or the track's heads aim, longer the further from straight down. */
  const aim = (x: number, y: number, key: string) => {
    if (r.tilt >= 89.95) return null;
    const d = facing(r.rotation);
    const k = 6 + 12 * Math.cos((r.tilt * Math.PI) / 180);
    return <line key={key} className="pl-aim" x1={x} y1={y} x2={x + d[0] * k} y2={y + d[1] * k} />;
  };

  switch (f.kind) {
    case 'strip': case 'track': {
      const [A, B] = lineEnds(f).map((q) => toScreen(view, q)) as [Point, Point];
      if (f.kind === 'strip') {
        return (
          <g>
            <line className="pl-strip-glow" data-lit={lit} x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />
            <line {...core} className="pl-strip" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />
            <circle className="pl-strip-start" data-lit={lit} cx={A[0]} cy={A[1]} r={3} />
            {sign((A[0] + B[0]) / 2, (A[1] + B[1]) / 2)}
          </g>
        );
      }
      const heads = Array.from({ length: r.heads }, (_, i) => {
        const t = (i + 0.5) / r.heads;
        return [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t] as Point;
      });
      return (
        <g>
          {lit && <line className="pl-strip-glow" data-lit x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />}
          <line {...core} className="pl-track" x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]} />
          {heads.map((h, i) => aim(h[0], h[1], `a${i}`))}
          {heads.map((h, i) => <circle key={i} {...core} className="pl-lamp pl-head" cx={h[0]} cy={h[1]} r={3.5} />)}
          {sign((A[0] + B[0]) / 2, (A[1] + B[1]) / 2)}
        </g>
      );
    }
    case 'wall': {
      const rad = Math.max(7, ((r.shade?.diameter ?? WALL_PLATE * 2) / 2) * s);
      const t = along(r.rotation);
      const n = facing(r.rotation);
      const A: Point = [c[0] - t[0] * rad, c[1] - t[1] * rad];
      const B: Point = [c[0] + t[0] * rad, c[1] + t[1] * rad];
      // The arc bulges the way it faces: sweep chosen by which side `n` is of A→B.
      const sweep = (B[0] - A[0]) * n[1] - (B[1] - A[1]) * n[0] > 0 ? 1 : 0;
      return (
        <g>
          {glow}
          <path {...core} className="pl-lamp pl-wall-lamp" d={`M${A[0]} ${A[1]} A${rad} ${rad} 0 0 ${sweep} ${B[0]} ${B[1]} Z`}
            style={r.shade && lit ? { fill: r.shade.color } : undefined} data-shade={!!r.shade} />
          {sign(c[0] + n[0] * rad * 0.45, c[1] + n[1] * rad * 0.45)}
        </g>
      );
    }
    case 'chandelier': {
      // Arms where the 3D model puts them (engine chandelierArmEnds): the first along +x.
      const reach = Math.max(8, chandelierReach(f) * s);
      const tips = Array.from({ length: r.arms }, (_, i) => {
        const a = (i / r.arms) * Math.PI * 2;
        return [c[0] + Math.cos(a) * reach, c[1] + Math.sin(a) * reach] as Point;
      });
      return (
        <g>
          {glow}
          {tips.map((q, i) => <line key={`l${i}`} className="pl-arm" x1={c[0]} y1={c[1]} x2={q[0]} y2={q[1]} />)}
          {tips.map((q, i) => (r.shade ? shadeCircle(q[0], q[1], `s${i}`) : <circle key={`s${i}`} className="pl-lamp-dot" cx={q[0]} cy={q[1]} r={2.5} data-lit={lit} />))}
          <circle {...core} cx={c[0]} cy={c[1]} r={5} />
          {sign()}
        </g>
      );
    }
    case 'recessed': {
      const rad = Math.max(5, 0.05 * s);
      return (
        <g>
          {glow}
          <circle {...core} className="pl-lamp pl-recessed" cx={c[0]} cy={c[1]} r={rad} />
          {sign()}
        </g>
      );
    }
    case 'spot':
      return (
        <g>
          {glow}
          {aim(c[0], c[1], 'aim')}
          <circle {...core} cx={c[0]} cy={c[1]} r={Math.max(5, 0.04 * s)} />
          {sign()}
        </g>
      );
    case 'ceiling':
      return (
        <g>
          {glow}
          <circle {...core} className="pl-lamp pl-ceiling" cx={c[0]} cy={c[1]} r={Math.max(6, 0.15 * s)} />
          {sign()}
        </g>
      );
    case 'bulb':
      return <g>{glow}<circle {...core} cx={c[0]} cy={c[1]} r={5} />{sign()}</g>;
    default:
      // A lamp that stands: its cloth shade from above, open at the top, a thing in the room like the rest; a short stem goes to its sign.
      if (signAt) {
        const R = symbolRadius(f, s), dx = signAt[0] - c[0], dy = signAt[1] - c[1], far = Math.hypot(dx, dy) || 1, from: Point = [c[0] + (dx / far) * R * 0.8, c[1] + (dy / far) * R * 0.8];
        return (
          <g>
            {glow}
            {r.shade ? <>
              <circle className="pl-shade pl-shade-top" cx={c[0]} cy={c[1]} r={R} data-lit={lit} data-style={r.shade.style} />
              <circle className="pl-shade-open" cx={c[0]} cy={c[1]} r={R * 0.62} data-lit={lit} />
            </> : null}
            <circle {...core} className={r.shade ? 'pl-lamp pl-lamp-in' : 'pl-lamp'} cx={c[0]} cy={c[1]} r={r.shade ? Math.max(1.8, R * 0.2) : 6} />
            <line className="pl-stem pl-stem-edge" x1={from[0]} y1={from[1]} x2={signAt[0]} y2={signAt[1]} />
            <line className="pl-stem" x1={from[0]} y1={from[1]} x2={signAt[0]} y2={signAt[1]} />
            {sign(signAt[0], signAt[1])}
          </g>
        );
      }
      // A pendant: the shade's circle round the bulb (or just the bulb).
      return (
        <g>
          {glow}
          {shadeCircle(c[0], c[1])}
          <circle {...core} cx={c[0]} cy={c[1]} r={r.shade ? 4 : 6} />
          {sign()}
        </g>
      );
  }
}

/** A size typed straight on the plan, where it was tapped: one side of a room, or a wall's length. */
function SizeEditor({ store, layout, editing, size, wallKeep, onClose }: {
  store: Store; layout: HomeLayout; size: Size; wallKeep: 'a' | 'b' | 'mid';
  editing: { kind: 'edge'; room: string; edge: number; at: Point } | { kind: 'wall'; wall: number; at: Point } | { kind: 'name'; room: string; at: Point };
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** The box's own height, and where the phone's bottom sheet starts (the box stays above it). */
  const [fit, setFit] = useState({ h: 140, floor: Infinity });
  useLayoutEffect(() => {
    const box = ref.current;
    const wrap = box?.parentElement;
    if (!box || !wrap) return;
    const w = wrap.getBoundingClientRect();
    const panel = box.closest('.plan')?.querySelector<HTMLElement>('.plan-panel')?.getBoundingClientRect();
    // A sheet along the bottom (the phone), not the column on the right.
    const floor = panel && panel.left <= w.left + 1 && panel.top > w.top + 40 ? panel.top - w.top : Infinity;
    const h = box.offsetHeight;
    if (h !== fit.h || floor !== fit.floor) setFit({ h, floor });
  });
  useEffect(() => {
    // A mouse click puts the cursor in the box; a finger gets the − and + first (no keyboard popping up).
    // A name is typed, so its box gets the keyboard on a phone too.
    if (!isTouchNow() || editing.kind === 'name') ref.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, []);
  const nameOf = editing.kind === 'name' ? layout.rooms.find((x) => x.id === editing.room) : undefined;
  let label = '', value = 0;
  let apply: (l: HomeLayout, v: number) => HomeLayout;
  if (editing.kind === 'name') {
    if (!nameOf) return null;
    label = 'Room name';
    apply = (l) => l;
  } else if (editing.kind === 'edge') {
    const r = layout.rooms.find((x) => x.id === editing.room);
    const a = r?.polygon[editing.edge], b = r?.polygon[(editing.edge + 1) % (r?.polygon.length ?? 1)];
    if (!r || !a || !b) return null;
    label = `Side ${editing.edge + 1} to ${((editing.edge + 1) % r.polygon.length) + 1}`;
    value = distance(a, b);
    apply = (l, v) => setRoomEdgeLength(l, editing.room, editing.edge, v);
  } else {
    const w = layout.walls[editing.wall];
    if (!w) return null;
    label = 'Wall length';
    value = wallLength(w);
    apply = (l, v) => setWallLengthKeep(l, editing.wall, v, wallKeep);
  }
  const W = Math.min(300, size.w - 16);
  const left = Math.min(Math.max(8, editing.at[0] - W / 2), Math.max(8, size.w - W - 8));
  // Below the tap if it fits above the phone's sheet (or the canvas foot), else above the tap.
  const bottom = Math.min(size.h, fit.floor) - 8;
  const below = editing.at[1] + 28, above = editing.at[1] - 28 - fit.h;
  const top = Math.max(8, below + fit.h <= bottom ? below : above >= 8 ? above : bottom - fit.h);
  return (
    <div ref={ref} className="plan-size-edit glass" style={{ left, top, width: W }} role="dialog" aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
        // Enter keeps the name and closes the box (the field has kept it by now).
        if (e.key === 'Enter' && editing.kind === 'name' && (e.target as HTMLElement).tagName === 'INPUT') {
          e.stopPropagation();
          if ((e.target as HTMLInputElement).value.trim()) { setTimeout(onClose, 0); playSound('success'); } // no name: the field says so, and stays
        }
      }}>
      <div className="plan-fields">
        {editing.kind === 'name' && nameOf ? (
          <TextField label={label} value={nameOf.name} maxLength={LIMITS.name} emptyError="Give the room a name."
            onCommit={(v) => { store.editLayout((l) => updateRoom(l, editing.room, { name: v })); }} />
        ) : (
          <CmField label={label} value={value} min={1} max={Math.round(LIMITS.size * 100)}
            onCommit={(v, o) => { store.editLayout((l) => apply(l, v), o); }} />
        )}
      </div>
      <div className="plan-size-edit-actions">
        <button className="btn small primary" onClick={() => { (document.activeElement as HTMLElement | null)?.blur?.(); onClose(); playSound('success'); }}>Done</button>
      </div>
    </div>
  );
}
