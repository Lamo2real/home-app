import { lampName as calledLamp, lampOf } from '../lib/bulbs';
import {
  AppWindow, BrickWall, SquareDashedMousePointer, DoorOpen, Image as ImageIcon, Lamp, Magnet, MousePointer2, Redo2, Scan, Sofa, Square, Undo2,
} from 'lucide-react';
import { clashes, thingKey } from '../lib/clash';
import { fit as judge } from '../lib/fit';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import type { FurnitureCategory } from '../lib/catalog';
import {
  deleteElement, DOOR_DEFAULTS, duplicateElement, elementBounds, newId, nudge, rotateFurniture, setFixtureRotation, standWords, validate, WINDOW_DEFAULTS, type ElementRef, type NudgeDirection,
  type WallKeep,
} from '../lib/layout-edit';
import { fixtureKindForArchetype, furnitureLabel, lampKind } from '../lib/catalog';
import { setPlanDraft, setPlanGesture } from '../lib/activity';
import { loadUnderlay, setUnderlayPrefs, useImportState } from '../lib/import-store';
import { importApiFor } from '../lib/layoutImport';
import { roomPhotoCount } from '../lib/room-photos';
import {
  alignMany, allRefs, cleanRefs, copyRefs, deleteMany, distributeMany, pasteClip, pasteOffsets, similarRefs, translateMany, type AlignMode, type Clip,
} from '../lib/multi';
import { playSound } from '../lib/sound';
import { unplacedLights } from '../lib/placement';
import { isBlank, isSampleHome } from '../lib/rooms-from-hue';
import { LampsNote, useMissingLamps } from './LampsNote';
import { canTurn, quarterTurn, type ActionId } from '../lib/plan-actions';
import { changeable, groupOf, groupThese, isLocked, loadLayers, pickable, reorder, saveLayers, setLocked, ungroup, type LayerView } from '../lib/arrange';
import { KeysSheet } from './plan/SelectionBar';
import { hintText, loadSeen, markPassed, nextHint, saveSeen, type HintId } from '../lib/first-hints';
import { navigate, useApp, useAppStore } from './context';
import { commitPolygon, PlanCanvas } from './plan/PlanCanvas';
import { useTouch } from './plan/input';
import { PHONE_QUERY, useMediaQuery } from './media';
import { fixtureBounds } from './plan/lamps';
import { NorthCompass } from './plan/NorthCompass';
import { PlanPanel } from './plan/PlanPanel';
import { NeatKey, NeatNote, useNeat } from './plan/NeatPlan';
import { DEFAULT_SNAP, SNAP_STEPS, type Draft, type Tool, type ToolOptions } from './plan/types';
import type { HomeLayout, Light } from '../../../shared/contract';
import { frontDoors } from '../lib/plan-look';
import { fitView, layoutBounds, type Insets, type Size, type View } from './plan/viewport';

type ToolDef = { id: Tool; label: string; Icon: ComponentType<{ size?: number; strokeWidth?: number }> };
const TOOLS: ToolDef[] = [
  { id: 'select', label: 'Select', Icon: MousePointer2 },
  { id: 'wall', label: 'Wall', Icon: BrickWall },
  { id: 'room', label: 'Room', Icon: Square },
  { id: 'door', label: 'Door', Icon: DoorOpen },
  { id: 'window', label: 'Window', Icon: AppWindow },
  { id: 'furniture', label: 'Furniture', Icon: Sofa },
  { id: 'lamp', label: 'Lamp', Icon: Lamp },
];
/** Tools that put one thing down and hand back to Select, with it selected (a room too, once it is closed). */
const PLACING: Tool[] = ['room', 'door', 'window', 'furniture', 'lamp'];
/** The Lamp tool's options with one of your lamps picked: its own shape comes with it. */
const withLamp = (o: ToolOptions, l: Light | undefined): ToolOptions =>
  (l ? { ...o, lampLight: l.id, lampKind: fixtureKindForArchetype(l.archetype) } : { ...o, lampLight: null });
/** Room left round the home on a phone, px: no less than showing a picked wall asks for (revealSelection: 8 + 16), so picking one never moves the plan. */
const PHONE_PAD = 30;
/** On a computer: clear of the panel and the list of rooms, with its lengths well inside. */
const WIDE_PAD = 34;
/** A little more room on the side the front door is on: its words stand out there, by the arrow. */
function withDoors(l: HomeLayout, i: Insets, phone: boolean): Insets {
  const by = { ...i };
  for (const { wall, out } of frontDoors(l)) {
    const w = l.walls[wall]!, dx = -(w.b[1] - w.a[1]) * out, dz = (w.b[0] - w.a[0]) * out;
    if (Math.abs(dx) > Math.abs(dz)) by[dx > 0 ? 'right' : 'left'] = phone ? 28 : 54;
  }
  return by;
}
/** The compass and the scale stand in a row under the home on a tall phone, px: it moves up for them where it can. */
const COMPASS_ROW = 96;
/** Tools that draw with taps on the plan: the phone's sheet stays down out of the way while they are on. */
const DRAWING: Tool[] = ['wall', 'room', 'door', 'window'];

const SNAP_KEY = 'lumen.plan.snap';
/** Stick to walls, corners and other things while dragging (docs/LAYOUT-EDITOR.md "Smart snapping"); on unless turned off. */
const STICK_KEY = 'lumen.plan.stick';

function readStick(): boolean {
  try { return localStorage.getItem(STICK_KEY) !== 'off'; } catch { return true; }
}

function readSnap(): number {
  try {
    const v = Number(localStorage.getItem(SNAP_KEY));
    return SNAP_STEPS.some((s) => s.value === v) && localStorage.getItem(SNAP_KEY) !== null ? v : DEFAULT_SNAP;
  } catch {
    return DEFAULT_SNAP;
  }
}

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

/** A copy lands beside what it was copied from, or as far as this away to find a clear spot, m. */
const COPY_REACH = 3;

/** The Plan: every wall, opening, room, piece of furniture and lamp, by dragging and by exact centimetres. */
export function PlanPage() {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const planNote = useApp((s) => s.planNote);
  const home = useApp((s) => s.home);
  const selection = useApp((s) => s.planSelection);
  const history = useApp((s) => s.layoutHistory);
  const { neat, press: makeNeat, close: closeNeat } = useNeat(store);

  const [tool, setToolState] = useState<Tool>('select');
  // Leaving the Plan mid-gesture must not leave pop-ups waiting forever.
  useEffect(() => () => setPlanGesture(false), []);
  const [options, setOptions] = useState<ToolOptions>({
    furnitureKind: 'sofa', lampKind: 'ceiling', lampLight: null, doorWidth: DOOR_DEFAULTS.width, windowWidth: WINDOW_DEFAULTS.width, roomWalls: true,
  });
  /** A piece or lamp type has been picked from the sheet: the phone's sheet steps down so the plan shows. */
  const [picked, setPicked] = useState(false);
  const [wallKeep, setWallKeep] = useState<WallKeep>('a');
  const [alsoHere, setAlsoHere] = useState<ElementRef[]>([]);
  const [category, setCategory] = useState<FurnitureCategory>('living');
  const [snapStep, setSnapStep] = useState<number>(readSnap);
  const [stick, setStick] = useState<boolean>(readStick);
  /** Two or more things picked at once (docs/LAYOUT-EDITOR.md "Many at once"); one thing is `selection`. */
  const [groupState, setGroupState] = useState<ElementRef[]>([]);
  const group = useMemo(() => cleanRefs(layout, groupState), [layout, groupState]);
  /** "Many": taps add and take away, and a drag draws a box, also with a finger. */
  const [many, setMany] = useState(false);
  /** What Copy or Cut kept, and how many times it was pasted since (each paste steps further out). */
  const clip = useRef<{ clip: Clip; pasted: number } | null>(null);
  const [hasClip, setHasClip] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  // An unfinished wall or room holds pop-ups back too, like a press-drag does.
  useEffect(() => { setPlanDraft(!!draft); }, [draft]);
  useEffect(() => () => setPlanDraft(false), []);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  /** The view as last drawn, for the moves that work out how far to shift it. */
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  const [confirm, setConfirm] = useState<'empty' | 'sample' | null>(null);
  const phone = useMediaQuery(PHONE_QUERY);
  const [sheetOpen, setSheetOpen] = useState(false);
  const touch = useTouch();
  // Whether the tool bar shows its last button (on the phone it scrolls, and fades while it can).
  const barRef = useRef<HTMLDivElement>(null);
  const [barEnd, setBarEnd] = useState(true);
  const measureBar = useCallback(() => {
    const el = barRef.current;
    if (!el) return;
    setBarEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
    // A narrow phone or wider letters put the tools on another row: what stands under the bar follows its real height.
    // The page round it knows it too: the offline note stands below the bar (parts.css).
    if (el.offsetHeight) for (const box of ['.plan', '.main']) el.closest<HTMLElement>(box)?.style.setProperty('--plan-bar-h', `${el.offsetHeight}px`);
  }, []);
  useEffect(() => {
    measureBar();
    const el = barRef.current;
    if (!el) return;
    const ro = new ResizeObserver(measureBar);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measureBar]);
  // How high the phone's sheet stands while it is down: the compass and the scale keep clear of it. The plan keeps clear of
  // it as it is with its room keys, and stays there when they step out for a tool or a picked piece: the home never jumps.
  const sheetDown = useRef({ high: 74, on: 0 });
  const remeasure = useRef(() => {});
  useLayoutEffect(() => {
    const plan = planRef.current, sheet = plan?.querySelector<HTMLElement>('.plan-panel');
    if (!phone || !plan || !sheet) return;
    const measure = remeasure.current = () => {
      if (sheet.dataset.open !== 'false' || !sheet.offsetHeight) return;
      if (sheet.dataset.rooms || sheet.dataset.notice || sheetDown.current.on !== innerHeight) sheetDown.current = { high: sheet.offsetHeight, on: innerHeight };
      plan.style.setProperty('--plan-sheet-collapsed', `${sheet.offsetHeight}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(sheet);
    return () => { ro.disconnect(); plan.style.removeProperty('--plan-sheet-collapsed'); };
  }, [phone]);

  // The owner's plan picture under the plan, for tracing (docs/LAYOUT-IMPORT.md).
  const importApi = useMemo(() => importApiFor(store.provider), [store]);
  useEffect(() => { void loadUnderlay(importApi); }, [importApi]);
  const { image: underlayImage, prefs: underlayPrefs } = useImportState();
  const underlay = underlayImage && underlayPrefs.visible ? { ...underlayImage, opacity: underlayPrefs.opacity, offset: underlayPrefs.offset } : null;

  const warnings = useMemo(() => validate(layout), [layout]);
  // How many pieces and lamps are inside a wall or each other: offered a fix, once nothing is being dragged.
  const overlapping = useMemo(() => new Set(clashes(layout).flatMap((c) => (c.b ? [c.a, c.b] : [c.a])).map(thingKey)).size, [layout]);
  const [held, setHeld] = useState(false);
  const lightNames = useMemo(() => new Map((home?.lights ?? []).map((l) => [l.id, calledLamp(layout.fixtures, l)])), [home, layout.fixtures]);
  const onKey = (home?.lights ?? []).filter((l) => l.on).map((l) => l.id).join('|');
  const lightsOn = useMemo(() => new Set(onKey.split('|')), [onKey]);

  // Free screen area of the canvas: the tool bar floats over its top, the phone's sheet over its bottom.
  // The bar's real height counts: on the phone its labelled tools make it taller than one row of icons.
  const insets = useCallback((): Insets => {
    const bar = barRef.current;
    const barBottom = bar ? bar.offsetTop + bar.offsetHeight + 8 : 0;
    return phone ? { top: Math.max(64, barBottom), right: 0, bottom: sheetDown.current.high - 2, left: 0 } : { top: Math.max(72, barBottom), right: 0, bottom: 36, left: 0 };
  }, [phone]);
  const whole = useCallback(() => fitView(layoutBounds(store.get().layout), size, withDoors(store.get().layout, insets(), phone), phone ? PHONE_PAD : WIDE_PAD, phone && sheetDown.current.high > 100 ? COMPASS_ROW : 0), [size, insets, phone, store]);
  /** The view the last fit made: the same one still up means the plan was not moved since. */
  const fitted = useRef<View | null>(null);
  const fit = useCallback(() => { if (size.w && size.h) setView(fitted.current = whole()); }, [size, whole]);

  // First frame with a size: frame the whole home.
  useEffect(() => { if (!view && size.w && size.h) fit(); }, [view, size, fit]);

  // The sheet opens for whatever needs fields or a choice, and closes when that's done. While a
  // tool draws with taps on the plan it stays down, so the plan can be tapped; once a piece or a
  // lamp type is picked it steps down too. A selection made by pressing opens it when the finger
  // lifts, never under the finger.
  const pressing = useRef(false);
  const openWaiting = useRef(false);
  const drawingTool = DRAWING.includes(tool);
  const pickingTool = tool === 'furniture' || tool === 'lamp';
  // While picking many on a phone the sheet stays down, so it never covers the next thing to tap; its
  // header still says how many are picked, and one tap on it opens the actions.
  const needsSheet = drawingTool || (phone && many) ? false : pickingTool ? !picked : !!selection || group.length > 1;
  useEffect(() => {
    if (needsSheet && pressing.current) { openWaiting.current = true; return; }
    openWaiting.current = false;
    setSheetOpen(needsSheet);
  }, [needsSheet, selection]);

  // Bring the selection into the part of the canvas nothing covers (on the phone, above the sheet).
  // Like scrollIntoView 'nearest': nothing moves while it is in view; otherwise the view moves
  // just enough. Never during a press: a selection made by pressing an item waits until the
  // finger lifts, so a drag that follows the press is never shifted under the pointer.
  const planRef = useRef<HTMLDivElement>(null);
  const panWaiting = useRef(false);
  /** How far the plan was moved to show the selection above the open sheet; moved back when it closes. */
  const sheetShift = useRef({ x: 0, y: 0 });
  const latestView = useRef({ size, phone, insets, pickingTool });
  latestView.current = { size, phone, insets, pickingTool };
  const revealSelection = useCallback(() => {
    const { size: sz, phone: ph, insets: ins, pickingTool: choosing } = latestView.current;
    const sel = store.get().planSelection;
    const l = store.get().layout;
    // A lamp's box as drawn: a strip or track its whole length, a shade its diameter.
    const fx = sel?.type === 'fixture' ? l.fixtures.find((x) => x.id === sel.id) : undefined;
    // On a phone, choosing a piece or a lamp from the sheet: the whole plan is where it can go, so all of it is in view.
    const all = ph && choosing && l.walls.length ? layoutBounds(l) : null;
    const b = fx ? fixtureBounds(fx) : sel ? elementBounds(l, sel) : all && ([all.x0, all.y0, all.x1, all.y1] as const);
    if (!b || !sz.w || !sz.h) return;
    const i = ins();
    const panel = planRef.current?.querySelector<HTMLElement>('.plan-panel');
    const sheetUp = ph && panel?.dataset.open === 'true';
    const bottom = ph && panel ? Math.min(sz.h - i.bottom, panel.offsetTop) : sz.h - i.bottom;
    const margin = 8;
    const area = { x0: i.left + margin, x1: sz.w - i.right - margin, y0: i.top + margin, y1: bottom - margin };
    const v = viewRef.current;
    if (!v) return;
    const shift = (lo: number, hi: number, a0: number, a1: number) => {
      if (hi - lo > a1 - a0) return (a0 + a1) / 2 - (lo + hi) / 2; // bigger than the space: centre it
      if (lo < a0) return a0 - lo;
      if (hi > a1) return a1 - hi;
      return 0;
    };
    // Room for what is drawn around the selection: furniture's rotate handle and size tag.
    const pad = sel?.type === 'furniture' ? 36 : 16;
    const dx = shift(b[0] * v.scale + v.ox - pad, b[2] * v.scale + v.ox + pad, area.x0, area.x1);
    const dy = shift(b[1] * v.scale + v.oy - pad, b[3] * v.scale + v.oy + pad, area.y0, area.y1);
    if (dx === 0 && dy === 0) return;
    if (sheetUp) { sheetShift.current.x += dx; sheetShift.current.y += dy; }
    const next = { ...v, ox: v.ox + dx, oy: v.oy + dy };
    viewRef.current = next;
    setView(next);
  }, [store]);
  const selKey = selection ? JSON.stringify(selection) : null;
  useEffect(() => {
    if (!selKey) return;
    // After the sheet has laid out for the new selection.
    const t = setTimeout(() => {
      if (pressing.current) panWaiting.current = true;
      else revealSelection();
    }, 60);
    return () => clearTimeout(t);
  }, [selKey, phone, revealSelection]);
  // Opening the sheet (its bar, or a new selection) brings the selection above it; closing it puts
  // the plan back where it was, unless the owner has moved the plan since.
  useEffect(() => {
    if (!phone) return;
    if (sheetOpen) {
      if (pressing.current) { panWaiting.current = true; return; }
      const t = setTimeout(revealSelection, 80);
      return () => clearTimeout(t);
    }
    const back = sheetShift.current;
    sheetShift.current = { x: 0, y: 0 };
    if (back.x || back.y) setView((v) => (v ? { ...v, ox: v.ox - back.x, oy: v.oy - back.y } : v));
  }, [sheetOpen, phone, revealSelection]);
  const onGesture = useCallback((active: boolean) => {
    pressing.current = active;
    setHeld(active);
    setPlanGesture(active);
    if (active) return;
    if (openWaiting.current) {
      openWaiting.current = false;
      setSheetOpen(true);
    }
    if (panWaiting.current) {
      panWaiting.current = false;
      setTimeout(revealSelection, 60);
    }
  }, [revealSelection]);
  /** The owner moved or zoomed the plan: closing the sheet leaves it where they put it. */
  const userView = useCallback((fn: (v: View) => View) => {
    sheetShift.current = { x: 0, y: 0 };
    setView((cur) => fn(cur ?? { ox: size.w / 2, oy: size.h / 2, scale: 60 }));
  }, [size]);

  // The click a browser sends after a tap on the plan lands on whatever is under the finger by
  // then (the sheet that just opened): it is dropped for a moment after each tap.
  const touchTapAt = useRef(-Infinity);
  const onTouchTap = useCallback(() => { touchTapAt.current = performance.now(); }, []);
  useEffect(() => {
    const swallow = (e: Event) => {
      if (performance.now() - touchTapAt.current > 450) return;
      const t = e.target as Element | null;
      if (t?.closest?.('.plan-panel')) { e.preventDefault(); e.stopPropagation(); }
    };
    for (const type of ['click', 'mousedown', 'mouseup'] as const) document.addEventListener(type, swallow, true);
    return () => { for (const type of ['click', 'mousedown', 'mouseup'] as const) document.removeEventListener(type, swallow, true); };
  }, []);

  /** Picks many: one becomes the usual selection, none clears it. */
  const pickGroup = useCallback((refs: ElementRef[]) => {
    const list = cleanRefs(store.get().layout, refs);
    if (list.length <= 1) { setGroupState([]); store.setPlanSelection(list[0] ?? null); return; }
    store.setPlanSelection(null);
    setGroupState(list);
    setAlsoHere([]);
  }, [store]);
  /** Picks one thing, or the whole group it is in (docs/LAYOUT-EDITOR.md "Layers, lock and groups"). */
  const select = useCallback((ref: ElementRef | null) => {
    const g = ref ? groupOf(store.get().layout, ref) : [];
    if (g.length > 1) { pickGroup(g); return; }
    setGroupState([]);
    store.setPlanSelection(ref);
  }, [store, pickGroup]);
  /** Picks just this one, even when it is in a group (the chips in the panel). */
  const selectOne = useCallback((ref: ElementRef | null) => { setGroupState([]); store.setPlanSelection(ref); }, [store]);
  // Layers on this device: hidden ones are not drawn, locked ones cannot be picked.
  const [layers, setLayersState] = useState<LayerView>(loadLayers);
  const setLayers = useCallback((v: LayerView) => { setLayersState(v); saveLayers(v); playSound('success'); }, []);
  const layersRef = useRef(layers);
  layersRef.current = layers;
  /** Of what is picked, the ones that may change: a locked thing, or one on a locked layer, stays put. */
  const free = useCallback((refs: ElementRef[]) => changeable(store.get().layout, refs, layersRef.current), [store]);
  // Letting go of everything (Esc, the X, a tap on open floor) ends picking many too.
  const hadPicks = useRef(false);
  useEffect(() => {
    const has = !!selection || group.length > 0;
    if (hadPicks.current && !has) setMany(false);
    hadPicks.current = has;
  }, [selection, group.length]);
  // A single pick made anywhere (a tool, the 3D view, undo) ends a group.
  useEffect(() => { if (selection) setGroupState([]); }, [selection]);
  /** What the next action works on: the group, else the one selected thing. */
  const picked_ = useCallback((): ElementRef[] => {
    const sel = store.get().planSelection;
    return group.length ? group : sel ? [sel] : [];
  }, [group, store]);

  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    setDraft(null);
    setPicked(false);
    setAlsoHere([]);
    if (t !== 'select') { store.setPlanSelection(null); setGroupState([]); }
    // The Lamp tool starts with your first lamp that has no place picked (docs/LAYOUT-EDITOR.md "Your lamps").
    if (t === 'lamp') {
      const { layout: l, home: h } = store.get();
      setOptions((o) => withLamp(o, h ? unplacedLights(l, h)[0] : undefined));
    }
  }, [store]);
  const onOptions = useCallback((o: Partial<ToolOptions>) => {
    setOptions((cur) => ({ ...cur, ...o }));
    // Picking a piece or a lamp type: the plan comes back into view to tap where it goes.
    if (o.furnitureKind !== undefined || o.lampKind !== undefined) setPicked(true);
  }, []);
  /** Ends a wall chain: back to Select with the last wall chosen, so its length can be typed. */
  const finishWalls = useCallback(() => {
    const last = draft?.kind === 'wall' ? draft.lastWall : null;
    setToolState('select');
    setDraft(null);
    if (last !== null && last !== undefined) store.setPlanSelection({ type: 'wall', index: last });
  }, [draft, store]);

  const unplaced = useMemo(() => (home ? unplacedLights(layout, home) : []), [layout, home]);
  // The picked lamp got its place some other way (Redo, another device): the first one still without one is picked.
  useEffect(() => {
    if (tool === 'lamp' && options.lampLight && !unplaced.some((l) => l.id === options.lampLight)) setOptions((o) => withLamp(o, unplaced[0]));
  }, [tool, options.lampLight, unplaced]);

  // A scanned lamp (docs/HUE.md "Scan a lamp"): shown where it is when it has a place, else picked with its kind, so
  // one tap places it. Never a second place for the same lamp.
  const lampForPlan = useApp((s) => s.lampForPlan);
  const scanned = useRef<string | null>(null);
  useEffect(() => {
    if (!lampForPlan) return;
    const { lightId, kind } = lampForPlan;
    store.setLampForPlan(null);
    const placed = lampOf(store.get().layout.fixtures, lightId);
    if (placed || !kind) { setTool('select'); selectOne(placed ? { type: 'fixture', id: placed.id } : null); return; }
    setTool('lamp');
    setOptions((o) => ({ ...o, lampLight: lightId, lampKind: kind }));
    setPicked(true);
    scanned.current = lightId;
  }, [lampForPlan, store, setTool, selectOne]);

  // Plan edits committed (add, delete; undo and redo in the store) play the success sound.
  const onCreated = useCallback((ref: ElementRef) => {
    playSound('success');
    // One of your lamps got its place: the next one is picked, and the tool stays on.
    // A scanned lamp is the only one asked for: after its tap it is picked, not the next one.
    const one = scanned.current !== null && scanned.current === options.lampLight;
    scanned.current = null;
    const at = !one && tool === 'lamp' && ref.type === 'fixture' ? unplaced.findIndex((l) => l.id === options.lampLight) : -1;
    const rest = at < 0 ? [] : unplaced.filter((l) => l.id !== options.lampLight);
    if (rest.length) {
      setOptions((o) => withLamp(o, rest[at] ?? rest[0]));
      store.setPlanSelection(null);
      setAlsoHere([]);
      return;
    }
    store.setPlanSelection(ref);
    setAlsoHere([]);
    if (PLACING.includes(tool)) {
      setToolState('select');
      setPicked(false);
      if (tool === 'lamp') setOptions((o) => ({ ...o, lampLight: null }));
    }
  }, [store, tool, unplaced, options.lampLight]);

  // A deleted room's photos go a day later (docs/ROOM-PHOTOS.md "Room deleted"): said once, with how to keep them.
  const [goneNote, setGoneNote] = useState<string | null>(null);
  useEffect(() => {
    if (!goneNote) return;
    const t = setTimeout(() => setGoneNote(null), 8000);
    return () => clearTimeout(t);
  }, [goneNote]);
  // A table lamp put on a table or taken off one is said once (docs/LAYOUT-EDITOR.md "On the table").
  const [standNote, setStandNote] = useState<string | null>(null);
  const stoodIn = useRef(layout);
  useEffect(() => {
    const was = stoodIn.current, said = history.canUndo ? standWords(was, layout) : null;
    stoodIn.current = layout;
    const links = (l: HomeLayout) => l.fixtures.map((f) => f.standsOn ?? '').join();
    // What was said is taken back once it may not be so any more (an Undo, say).
    if (said) setStandNote(said);
    else if (links(was) !== links(layout)) setStandNote(null);
  }, [layout, history.canUndo]);
  useEffect(() => {
    if (!standNote) return;
    const t = setTimeout(() => setStandNote(null), 6000);
    return () => clearTimeout(t);
  }, [standNote]);
  const onDelete = useCallback(() => {
    if (group.length) {
      const refs = free(group);
      if (!refs.length) { playSound('error'); return; }
      if (store.editLayout((l) => deleteMany(l, refs))) playSound('success');
      // What was locked stays, and stays picked.
      pickGroup(group.filter((r) => !refs.includes(r)));
      return;
    }
    const sel = store.get().planSelection;
    if (!sel) return;
    if (isLocked(store.get().layout, sel)) { playSound('error'); return; }
    const room = sel.type === 'room' ? store.get().layout.rooms.find((r) => r.id === sel.id) : null;
    if (store.editLayout((l) => deleteElement(l, sel))) {
      playSound('success');
      if (room && roomPhotoCount(room.id) > 0) setGoneNote(`${room.name}'s photos go tomorrow. Undo brings them back.`);
    }
    store.setPlanSelection(null);
  }, [store, group]);

  /** Puts a copy of what Copy kept on the plan, a step further out each time, and picks it. */
  const paste = useCallback((c: Clip, step: number) => {
    let added: ElementRef[] = [];
    const now = store.get().layout, offsets = pasteOffsets(c, step);
    const at = offsets.find((o) => judge(now, pasteClip(now, c, o).layout, COPY_REACH, { copy: true }).ok) ?? offsets[0]!;
    const ok = store.editLayout((l) => { const r = pasteClip(l, c, at); added = r.refs; return r.layout; }, { reach: COPY_REACH, copy: true });
    if (ok && added.length) { playSound('success'); pickGroup(added); }
    else playSound('error');
    return ok;
  }, [store, pickGroup]);
  const onCopy = useCallback((cut = false) => {
    const refs = picked_();
    const c = copyRefs(store.get().layout, refs, { riders: !cut });
    if (!c) return;
    clip.current = { clip: c, pasted: cut ? -1 : 0 };
    setHasClip(true);
    if (cut) { if (store.editLayout((l) => deleteMany(l, free(refs)))) playSound('success'); select(null); }
  }, [picked_, store, select, free]);
  const onPaste = useCallback(() => {
    const c = clip.current;
    if (!c) return;
    // After Cut the first paste goes back where it was; after Copy it steps out so both show.
    c.pasted += 1;
    paste(c.clip, c.pasted);
  }, [paste]);
  const onSelectAll = useCallback(() => { setTool('select'); pickGroup(allRefs(store.get().layout).filter((r) => pickable(layersRef.current, r))); }, [pickGroup, store]);
  const onSelectSimilar = useCallback(() => {
    const sel = store.get().planSelection ?? group[0];
    if (sel) pickGroup(similarRefs(store.get().layout, sel));
  }, [group, pickGroup, store]);
  const onAlign = useCallback((m: AlignMode) => { if (store.editLayout((l) => alignMany(l, free(group), m))) playSound('success'); }, [group, store, free]);
  const onSpread = useCallback((axis: 'x' | 'y') => { if (store.editLayout((l) => distributeMany(l, free(group), axis))) playSound('success'); }, [group, store, free]);
  /** Lock, unlock, group, ungroup, to the front or back (docs/LAYOUT-EDITOR.md "Layers, lock and groups"). */
  const onKeep = useCallback((id: 'lock' | 'unlock' | 'group' | 'ungroup' | 'front' | 'back') => {
    const refs = picked_();
    if (!refs.length) return;
    const ok = store.editLayout((l) => {
      switch (id) {
        case 'lock': return setLocked(l, refs, true);
        case 'unlock': return setLocked(l, refs, false);
        case 'group': return groupThese(l, refs, newId('grp'));
        case 'ungroup': return ungroup(l, refs);
        case 'front': return reorder(l, free(refs), 'front');
        case 'back': return reorder(l, free(refs), 'back');
      }
    });
    playSound(ok ? 'success' : 'error');
  }, [picked_, store, free]);

  /** A quarter turn to the right for the picked piece or line lamp. */
  const onTurn = useCallback(() => {
    const l = store.get().layout;
    const sel = store.get().planSelection;
    if (!sel || !canTurn(l, sel)) return;
    if (isLocked(l, sel)) { playSound('error'); return; }
    const ok = sel.type === 'furniture'
      ? store.editLayout((x) => rotateFurniture(x, sel.id, quarterTurn(l.furniture.find((f) => f.id === sel.id)?.rotation)))
      : sel.type === 'fixture' && store.editLayout((x) => setFixtureRotation(x, sel.id, quarterTurn(l.fixtures.find((f) => f.id === sel.id)?.rotation)));
    if (ok) playSound('success');
  }, [store]);
  const [keysOpen, setKeysOpen] = useState(false);
  // First-use tips (docs/LAYOUT-EDITOR.md "First-use tips"): one sentence, once per device.
  const [seenTips, setSeenTips] = useState<ReadonlySet<HintId>>(loadSeen);
  const keepSeen = useCallback((n: ReadonlySet<HintId>) => { setSeenTips(n); saveSeen(n); }, []);
  useEffect(() => {
    const n = markPassed(seenTips, { picked: !!selection, many: group.length > 1 });
    if (n !== seenTips) keepSeen(n);
  }, [selection, group.length, seenTips, keepSeen]);
  const closeKeys = useCallback(() => setKeysOpen(false), []);

  const onDuplicate = useCallback(() => {
    if (group.length) { const c = copyRefs(store.get().layout, group); if (c) paste(c, 1); return; }
    const sel = store.get().planSelection;
    if (!sel) return;
    // Walls, rooms and doors' walls copy through the clipboard path; furniture and lamps keep their own.
    if (sel.type !== 'furniture' && sel.type !== 'fixture') {
      const c = sel.type === 'opening' ? null : copyRefs(store.get().layout, [sel]);
      if (c) paste(c, 1);
      return;
    }
    const id = newId(sel.type === 'furniture' ? 'fu' : 'fx');
    if (store.editLayout((l) => duplicateElement(l, sel, id), { reach: COPY_REACH, copy: true })) { playSound('success'); store.setPlanSelection({ type: sel.type, id }); }
  }, [store, group, paste]);

  /** What the bar next to the selection and its menu ask for (docs/LAYOUT-EDITOR.md "The bar, the menu and the keys"). */
  const onAction = (id: ActionId) => {
    if (!seenTips.has('bar')) keepSeen(new Set([...seenTips, 'bar']));
    switch (id) {
      case 'turn': onTurn(); return;
      case 'duplicate': onDuplicate(); return;
      case 'delete': onDelete(); return;
      case 'copy': onCopy(); playSound('success'); return;
      case 'cut': onCopy(true); return;
      case 'paste': onPaste(); return;
      case 'similar': onSelectSimilar(); return;
      case 'pick-more': setMany(true); playSound('success'); return;
      case 'select-all': onSelectAll(); return;
      case 'fit': fit(); return;
      case 'keys': setKeysOpen(true); return;
      case 'spread-x': onSpread('x'); return;
      case 'spread-y': onSpread('y'); return;
      case 'lock': case 'unlock': case 'group': case 'ungroup': case 'front': case 'back': onKeep(id); return;
      default:
        if (id.startsWith('align-')) onAlign(id.slice(6) as AlignMode);
    }
  };

  const doConfirm = () => {
    // The card that says where to start stands on the plan: the phone's sheet steps down for it.
    if (confirm === 'empty') { store.clearLayout(); setSheetOpen(false); }
    if (confirm === 'sample') store.restoreSampleLayout();
    if (confirm) playSound('success');
    setConfirm(null);
    setDraft(null);
    store.setPlanSelection(null);
    if (size.w && size.h) setView(whole());
  };

  // The magnet's card: under its button, inside the screen; a press anywhere else puts it away.
  const magnetRef = useRef<HTMLButtonElement>(null), magnetCard = useRef<HTMLDivElement>(null);
  const [magnet, setMagnet] = useState<{ x: number; y: number } | null>(null);
  const cmStep = SNAP_STEPS.find((x) => x.value === snapStep)?.label ?? '';
  const magnetSays = `${stick ? 'jumps to walls and corners' : 'does not jump to walls'}, ${snapStep ? `steps of ${cmStep}` : 'no steps'}`;
  const openMagnet = (open: boolean) => {
    const b = magnetRef.current?.getBoundingClientRect(), home = planRef.current?.getBoundingClientRect();
    setMagnet(open && b && home ? { x: Math.max(8, Math.min(b.left - home.left, home.width - 280)), y: b.bottom - home.top + 10 } : null);
  };
  useEffect(() => {
    if (!magnet) return;
    const away = (e: PointerEvent) => {
      if (!magnetCard.current?.contains(e.target as Node) && !magnetRef.current?.contains(e.target as Node)) setMagnet(null);
    };
    // Heard by the page, not the card: Safari puts no focus on a pressed button, so the card would hear no key.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMagnet(null); magnetRef.current?.focus(); } };
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', esc, true);
    return () => { removeEventListener('pointerdown', away, true); removeEventListener('keydown', esc, true); };
  }, [magnet]);
  const toggleStick = () => {
    const on = !stick;
    setStick(on);
    playSound('success');
    try { localStorage.setItem(STICK_KEY, on ? 'on' : 'off'); } catch { /* private mode: not kept */ }
  };

  const changeSnap = (v: number) => {
    setSnapStep(v);
    try { localStorage.setItem(SNAP_KEY, String(v)); } catch { /* private mode: not kept */ }
  };

  // ----- keyboard -----
  const nudgeAt = useRef(0);
  const groupRef = useRef(group);
  groupRef.current = group;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirm || e.defaultPrevented || store.get().scanning) return;
      const mod = e.metaKey || e.ctrlKey;
      // While something is held, only turning it and letting go: another change mid-drag would get past the check.
      if (pressing.current && !['r', 'escape'].includes(e.key.toLowerCase())) { if (mod) e.preventDefault(); return; }
      const typing = isTyping(e.target);
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) store.redoLayout(); else store.undoLayout();
        return;
      }
      if (mod && key === 'y' && !typing) { e.preventDefault(); store.redoLayout(); return; }
      if (mod && key === 'd' && !typing) { e.preventDefault(); onDuplicate(); return; }
      if (mod && key === 'a' && !typing) { e.preventDefault(); onSelectAll(); return; }
      if (mod && key === 'c' && !typing && !window.getSelection()?.toString()) { e.preventDefault(); onCopy(); return; }
      if (mod && key === 'x' && !typing) { e.preventDefault(); onCopy(true); return; }
      if (mod && key === 'v' && !typing) { e.preventDefault(); onPaste(); return; }
      if (mod && key === 'g' && !typing) { e.preventDefault(); onKeep(e.shiftKey ? 'ungroup' : 'group'); return; }
      if (typing || mod || e.altKey) return;
      if (e.key === '?') { e.preventDefault(); setKeysOpen((o) => !o); return; }
      if (key === 'r' && !e.shiftKey && !groupRef.current.length && store.get().planSelection) { e.preventDefault(); onTurn(); return; }
      if (key === 'l' && !e.shiftKey && (groupRef.current.length || store.get().planSelection)) {
        e.preventDefault();
        const refs = groupRef.current.length ? groupRef.current : [store.get().planSelection!];
        onKeep(refs.some((r) => isLocked(store.get().layout, r)) ? 'unlock' : 'lock');
        return;
      }
      if (groupRef.current.length) {
        const g = groupRef.current;
        if (e.key === 'Escape') { e.preventDefault(); setGroupState([]); return; }
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onDelete(); return; }
        const g2 = changeable(store.get().layout, g, layersRef.current);
        const step = e.shiftKey ? 0.1 : 0.01;
        const dd: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
        const d = dd[e.key];
        if (!d) return;
        e.preventDefault();
        const now = performance.now();
        if (now - nudgeAt.current > 1000) store.endLayoutGesture();
        nudgeAt.current = now;
        if (!g2.length) { playSound('error'); return; }
        store.editLayout((l) => translateMany(l, g2, d[0], d[1]), { coalesceKey: 'nudge-many', reach: 0 });
        return;
      }
      const sel = store.get().planSelection;
      if (e.key === 'Escape') {
        if (draft?.kind === 'wall') finishWalls();
        else if (draft) setDraft(null);
        else if (tool !== 'select') setTool('select');
        else if (sel) store.setPlanSelection(null);
        else return;
        e.preventDefault();
        return;
      }
      if (e.key === 'Enter' && draft?.kind === 'polygon' && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
        e.preventDefault();
        const ref = draft.points.length >= 3 ? commitPolygon(store, draft.points, options.roomWalls) : null;
        setDraft(null);
        if (ref) onCreated(ref);
        return;
      }
      if (!sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onDelete(); return; }
      const dirs: Record<string, NudgeDirection> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      const dir = dirs[e.key];
      if (!dir) return;
      e.preventDefault();
      if (isLocked(store.get().layout, sel)) { playSound('error'); return; }
      // A burst of presses on one item is one undo step; a pause starts a new one.
      const now = performance.now();
      if (now - nudgeAt.current > 1000) store.endLayoutGesture();
      nudgeAt.current = now;
      store.editLayout((l) => nudge(l, sel, dir, e.shiftKey ? 0.1 : 0.01), { coalesceKey: `nudge-${JSON.stringify(sel)}`, reach: 0 });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm, draft, tool, store, setTool, onDelete, onDuplicate, finishWalls, onCreated, options.roomWalls, onSelectAll, onCopy, onPaste, onTurn, onKeep]);

  const v = view ?? { ox: size.w / 2, oy: size.h / 2, scale: 60 };
  const emptyPlan = layout.walls.length === 0 && layout.rooms.length === 0;
  const tip = keysOpen || confirm ? null : nextHint(seenTips, { tool, picked: !!selection, many: group.length > 1, drawing: !!draft || emptyPlan });
  const [barShown, setBarShown] = useState<ActionId[]>([]);
  /** Got it: the phone's sheet gets lower, and a plan nobody moved takes the room back. */
  const gotIt = (id: HintId) => {
    const unmoved = phone && !selection && !group.length && viewRef.current === fitted.current;
    keepSeen(new Set([...seenTips, id]));
    playSound('success');
    if (unmoved) requestAnimationFrame(() => { remeasure.current(); fit(); });
  };
  // While a tool is on, a one-line prompt says what the next tap does (touch has no hover preview),
  // with one button: the way out, or the way to finish.
  const verb = touch ? 'Tap' : 'Click';
  const corners = draft?.kind === 'polygon' ? draft.points.length : 0;
  const wallLen = draft?.kind === 'wall' && draft.lastWall !== null ? layout.walls[draft.lastWall] : undefined;
  const pieceName = furnitureLabel(options.furnitureKind);
  const lamp = unplaced.find((l) => l.id === options.lampLight);
  const lampRoom = home?.rooms.find((r) => r.id === lamp?.roomId)?.name;
  const lampName = lamp ? `${lamp.name}${lampRoom ? ` (${lampRoom})` : ''}` : null;
  const drawing: { text: string; action: 'cancel' | 'done' | 'close'; change?: boolean } | null =
    tool === 'wall' ? (draft?.kind === 'wall'
      ? { text: wallLen ? `${verb} where the next wall ends (last one ${cmText(wallLen)})` : `${verb} where this wall ends`, action: 'done' }
      : { text: `${verb} where the wall starts`, action: 'cancel' })
    : tool === 'room' ? (draft?.kind !== 'polygon'
      ? { text: `Drag a rectangle, or ${verb.toLowerCase()} each corner`, action: 'cancel' }
      : corners < 3 ? { text: `${verb} the next corner (${corners} so far)`, action: 'cancel' }
      : { text: `${verb} the first corner to close`, action: 'close' })
    : tool === 'door' || tool === 'window' ? { text: `${verb} a wall to add a ${tool}, ${Math.round((tool === 'door' ? options.doorWidth : options.windowWidth) * 100)} cm wide`, action: 'cancel', change: true }
    : tool === 'furniture' && picked ? { text: `${verb} the plan to place the ${pieceName}`, action: 'cancel', change: true }
    // A phone's sheet may be down with a lamp picked: the line says which one the next tap places.
    : tool === 'lamp' && (picked || (phone && !sheetOpen && lampName)) ? {
      text: lampName ? (options.lampKind === 'table_lamp' ? `${verb} the table where ${lampName} stands` : `${verb} the plan where ${lampName} is`) : `${verb} the plan to place the ${lampKind(options.lampKind).label.toLowerCase()}`,
      action: 'cancel', change: true,
    }
    : null;
  const onDrawingAction = () => {
    if (drawing?.action === 'close' && draft?.kind === 'polygon') {
      const ref = commitPolygon(store, draft.points, options.roomWalls);
      setDraft(null);
      if (ref) onCreated(ref);
      return;
    }
    if (drawing?.action === 'done') { finishWalls(); return; }
    if (draft) { setDraft(null); return; }
    setTool('select');
  };
  const onDrawingChange = () => {
    if (tool === 'furniture' || tool === 'lamp') setPicked(false);
    setSheetOpen(true);
  };

  // ----- the one thing to do next (docs/LAYOUT-EDITOR.md "A home from your Hue rooms") -----
  const connected = useApp((s) => (s.mode === 'hue' ? s.status === 'ready' : !!store.provider.fresh && !!s.me?.hue.linked));
  const lampsLost = useApp((s) => s.lampsLost);
  /** A real home, or the new person's demo, with no bridge connected yet. */
  const unconnected = useApp((s) => (s.mode === 'hue' ? s.status === 'unlinked' : !!store.provider.fresh && !s.me?.hue.linked));
  const example = useMemo(() => (connected || unconnected) && isSampleHome(layout, home ?? undefined), [connected, unconnected, home, layout]);
  const canMake = connected && !!home?.lights.length;
  const missing = useMissingLamps();
  /** Said once the home was made from the Hue rooms, until "OK". */
  const [madeNote, setMadeNote] = useState(false);
  const [making, setMaking] = useState(false);
  const fromHueRooms = async () => {
    setMaking(true);
    // Held upright, the rows of rooms run down the screen. A refusal says why, with its own sound.
    const made = await store.makeRoomsFromHue(window.innerHeight > window.innerWidth);
    setMaking(false);
    if (!made) return;
    playSound('success');
    select(null);
    setSheetOpen(false);
    setMadeNote(true);
    requestAnimationFrame(() => { remeasure.current(); fit(); });
  };
  const notice = lampsLost ? (
    <div className="plan-next" data-testid="plan-lamps-lost">
      <strong role="status">Your lamps were disconnected.</strong>
      <div className="empty-note-actions"><button className="btn primary" onClick={() => navigate('/settings/lights')}>Connect my lights</button></div>
    </div>
  ) : example ? (
    <div className="plan-next" data-testid="plan-example">
      <strong role="status">This is an example home.</strong>
      <div className="empty-note-actions">
        {canMake && <button className="btn primary" disabled={making} onClick={() => void fromHueRooms()}>Use my Hue rooms</button>}
        {unconnected && <button className="btn primary" onClick={() => navigate('/settings/lights')}>Connect my lights</button>}
        <button className="btn" onClick={() => navigate('/plan/import')}>Use a picture of my floor plan</button>
      </div>
    </div>
  ) : madeNote ? (
    <div className="plan-next">
      <span role="status">These are your Hue rooms. Change anything you like. Undo takes it back.</span>
      <div className="empty-note-actions"><button className="btn" onClick={() => setMadeNote(false)}>OK</button></div>
    </div>
  ) : missing.shown ? <LampsNote lamps={missing} className="plan-next" testId="plan-lamps" /> : undefined;
  // It comes or goes: a phone's plan that nobody moved, with nothing picked, takes the room there is now. A thing just
  // drawn or picked keeps the view that shows it above the sheet.
  const noticed = !!notice;
  useEffect(() => {
    if (!phone || tool !== 'select' || selection || group.length || viewRef.current !== fitted.current) return;
    const t = requestAnimationFrame(() => { remeasure.current(); fit(); });
    return () => cancelAnimationFrame(t);
  }, [noticed, phone, fit]);

  return (
    <div className="plan" data-sheet={sheetOpen} ref={planRef}>
      <h1 className="sr-only">Plan</h1>
      <PlanCanvas
        store={store} layout={layout} view={v} size={size} onView={userView} onSize={setSize}
        tool={tool} options={options} snapStep={snapStep} stick={stick} selection={selection} onSelect={select}
        draft={draft} onDraft={setDraft} onCreated={onCreated} warnings={warnings} lightNames={lightNames} lightsOn={lightsOn} note={planNote}
        onGesture={onGesture} onTool={setTool} underlay={underlay}
        onAlsoHere={setAlsoHere} onTouchTap={onTouchTap} wallKeep={wallKeep}
        onHueRooms={canMake && isBlank(layout) && !making ? () => void fromHueRooms() : undefined}
        group={group} onGroup={pickGroup} many={many} canPaste={hasClip} layers={layers}
        // On a phone the open sheet has its own buttons: the bar shows when the sheet is down.
        onAction={phone && sheetOpen ? undefined : onAction} onBarShown={setBarShown}
      >
        <div className="plan-toolbar glass" role="toolbar" aria-label="Plan tools" ref={barRef} data-end={barEnd} onScroll={measureBar}>
          <div className="plan-tools" role="group" aria-label="Tools">
            {TOOLS.map(({ id, label, Icon }) => (
              <button key={id} className="plan-tool" aria-pressed={tool === id} onClick={() => setTool(id)} title={label} aria-label={label}>
                <Icon size={18} strokeWidth={1.8} /><span className="plan-tool-label">{label}</span>
              </button>
            ))}
          </div>
          <span className="plan-sep" aria-hidden="true" />
          <button className="plan-tool" onClick={() => store.undoLayout()} disabled={!history.canUndo} title="Undo" aria-label="Undo">
            <Undo2 size={18} strokeWidth={1.8} /><span className="plan-tool-label">Undo</span>
          </button>
          <button className="plan-tool" onClick={() => store.redoLayout()} disabled={!history.canRedo} title="Redo" aria-label="Redo">
            <Redo2 size={18} strokeWidth={1.8} /><span className="plan-tool-label">Redo</span>
          </button>
          <NeatKey onPress={makeNeat} />
          <span className="plan-sep" aria-hidden="true" />
          <button className="plan-tool plan-magnet" ref={magnetRef} aria-haspopup="dialog" aria-expanded={magnet !== null} onClick={() => openMagnet(magnet === null)}
            aria-label={`Magnet: ${magnetSays}`} title="What things jump to while you drag them. Hold Alt (Option) to drag freely.">
            <Magnet size={18} strokeWidth={1.8} aria-hidden="true" /><span className="plan-tool-label">Magnet: {stick ? 'on' : snapStep ? cmStep : 'off'}</span>
          </button>
          <button className="plan-tool plan-tool-many" aria-pressed={many} onClick={() => { setMany((m) => !m); setTool('select'); playSound('success'); }}
            aria-label="Pick many" title="Pick many things: tap each one, or drag a box round them">
            <SquareDashedMousePointer size={18} strokeWidth={1.8} aria-hidden="true" /><span className="plan-tool-label">Pick many</span>
          </button>
          <button className="plan-tool" onClick={fit} title="Show the whole plan" aria-label="Fit the plan to the screen">
            <Scan size={18} strokeWidth={1.8} /><span className="plan-tool-label">Show all</span>
          </button>
          {underlayImage && (
            <button className="plan-tool" aria-pressed={underlayPrefs.visible} title="Plan picture" aria-label="Show my plan picture under the plan"
              onClick={() => { setUnderlayPrefs({ visible: !underlayPrefs.visible }); playSound('success'); }}>
              <ImageIcon size={18} strokeWidth={1.8} />
            </button>
          )}
        </div>
        {magnet !== null && (
          <div className="plan-magnet-card glass" role="dialog" aria-label="Magnet" ref={magnetCard} style={{ left: magnet.x, top: magnet.y }}>
            <button type="button" className="plan-magnet-row" role="switch" aria-checked={stick} onClick={toggleStick} aria-label="Jump to walls and corners">
              <span>Jump to walls and corners</span><span className="switch" aria-hidden="true" data-on={stick} />
            </button>
            <h3 id="plan-steps">Move in steps of</h3>
            <div className="plan-magnet-steps" role="group" aria-labelledby="plan-steps">
              {SNAP_STEPS.map((x) => (
                <button key={x.value} type="button" className="plan-tool" aria-pressed={snapStep === x.value} onClick={() => { changeSnap(x.value); playSound('success'); }}>{x.value ? x.label : 'None'}</button>
              ))}
            </div>
          </div>
        )}
        <NorthCompass store={store} layout={layout} />
        {neat && !goneNote && !standNote && !drawing && <NeatNote store={store} layout={layout} neat={neat} onClose={closeNeat} />}
        {goneNote && !drawing && (
          <div className="plan-drawing glass" data-testid="photos-gone-note"><span role="status">{goneNote}</span></div>
        )}
        {standNote && !goneNote && !drawing && (
          <div className="plan-drawing plan-stand-note glass" data-testid="stand-note"><span role="status">{standNote}</span></div>
        )}
        {overlapping > 0 && !drawing && !held && !goneNote && !standNote && !neat && (
          <div className="plan-drawing plan-overlaps glass" data-testid="overlap-note">
            <span role="status">{overlapping === 1 ? '1 thing is inside a wall or another thing.' : `${overlapping} things are inside walls or each other.`}</span>
            <button className="btn small" onClick={() => store.tidyLayout()}>{overlapping === 1 ? 'Move it out' : 'Move them out'}</button>
          </div>
        )}
        {drawing && (
          <div className="plan-drawing glass">
            <span role="status">{standNote ?? drawing.text}</span>
            {drawing.change && (
              <button className="btn small ghost" onClick={onDrawingChange}>{tool === 'door' || tool === 'window' ? 'Width' : 'Change'}</button>
            )}
            <button className="btn small ghost" onClick={onDrawingAction}>
              {drawing.action === 'close' ? 'Close room' : drawing.action === 'done' ? 'Done' : 'Cancel'}
            </button>
          </div>
        )}
      </PlanCanvas>

      <PlanPanel
        store={store} layout={layout} home={home} selection={selection} tool={tool}
        options={options} onOptions={onOptions}
        category={category} onCategory={setCategory} warnings={warnings}
        onSelect={selectOne} onDelete={onDelete} onDuplicate={onDuplicate} onConfirm={setConfirm} layers={layers} onLayers={setLayers} onAction={onAction}
        open={sheetOpen} onToggle={() => setSheetOpen((o) => !o)} onOpen={setSheetOpen}
        wallKeep={wallKeep} onWallKeep={setWallKeep} alsoHere={alsoHere} onCancelTool={() => setTool('select')}
        // The tip stands in the panel, never on the plan: there it would lie over room names.
        phone={phone} notice={notice} tip={tip && !goneNote && !standNote && !drawing ? { id: tip, text: hintText(tip, touch, { bar: barShown, closed: phone && !sheetOpen }), onGot: () => gotIt(tip) } : undefined}
        group={group} onGroup={pickGroup} onAlign={onAlign} onSpread={onSpread} onCopy={() => onCopy()} onSelectSimilar={onSelectSimilar}
        onPickMore={() => { setMany(true); playSound('success'); }} picking={many} onShowKeys={() => setKeysOpen(true)}
      />

      {confirm && <ConfirmDialog what={confirm} onCancel={() => setConfirm(null)} onConfirm={doConfirm} />}
      {keysOpen && <KeysSheet onClose={closeKeys} />}
    </div>
  );
}

const cmText = (w: { a: [number, number]; b: [number, number] }) => `${Math.round(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) * 100)} cm`;

function ConfirmDialog({ what, onCancel, onConfirm }: { what: 'empty' | 'sample'; onCancel: () => void; onConfirm: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLButtonElement>('[data-autofocus]')?.focus();
    return () => prev?.focus?.();
  }, []);
  const text = what === 'empty'
    ? { title: 'Start from an empty plan?', body: 'Every wall, room, piece of furniture and lamp comes off the plan. Your Hue lights stay on the bridge. You can undo this.', go: 'Empty the plan' }
    : { title: 'Restore the sample home?', body: 'The plan is replaced by the sample apartment. You can undo this.', go: 'Restore the sample' };
  return (
    <div className="plan-dialog-back" onPointerDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div
        ref={ref} className="plan-dialog glass" role="alertdialog" aria-modal="true" aria-labelledby="plan-dialog-t" aria-describedby="plan-dialog-d"
        onKeyDown={(e) => {
          if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
          if (e.key === 'Tab') {
            // Keep focus inside the dialog.
            const btns = [...(ref.current?.querySelectorAll('button') ?? [])];
            const i = btns.indexOf(document.activeElement as HTMLButtonElement);
            const next = btns[(i + (e.shiftKey ? -1 : 1) + btns.length) % btns.length];
            e.preventDefault();
            next?.focus();
          }
        }}
      >
        <h2 id="plan-dialog-t">{text.title}</h2>
        <p id="plan-dialog-d">{text.body}</p>
        <div className="plan-dialog-actions">
          <button className="btn ghost" onClick={onCancel}>Cancel</button>
          <button className="btn primary" data-autofocus onClick={onConfirm}>{text.go}</button>
        </div>
      </div>
    </div>
  );
}
