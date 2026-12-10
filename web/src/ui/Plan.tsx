import {
  AppWindow, BrickWall, DoorOpen, Image as ImageIcon, Lamp, Magnet, MousePointer2, Redo2, Scan, Sofa, Square, Undo2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import type { FurnitureCategory } from '../lib/catalog';
import {
  deleteElement, duplicateElement, elementBounds, newId, nudge, validate, type ElementRef, type NudgeDirection,
} from '../lib/layout-edit';
import { setPlanDraft, setPlanGesture } from '../lib/activity';
import { loadUnderlay, setUnderlayPrefs, useImportState } from '../lib/import-store';
import { importApiFor } from '../lib/layoutImport';
import { playSound } from '../lib/sound';
import { useApp, useAppStore } from './context';
import { commitPolygon, PlanCanvas } from './plan/PlanCanvas';
import { useTouch } from './plan/input';
import { fixtureBounds } from './plan/lamps';
import { NorthCompass } from './plan/NorthCompass';
import { PlanPanel } from './plan/PlanPanel';
import { DEFAULT_SNAP, SNAP_STEPS, type Draft, type Tool, type ToolOptions } from './plan/types';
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
/** Tools that put one thing down and hand back to Select, with it selected. */
const PLACING: Tool[] = ['door', 'window', 'furniture', 'lamp'];

const SNAP_KEY = 'lumen.plan.snap';
const PHONE = '(max-width: 767px)';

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

/** The Plan: every wall, opening, room, piece of furniture and lamp, by dragging and by exact centimetres. */
export function PlanPage() {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const home = useApp((s) => s.home);
  const selection = useApp((s) => s.planSelection);
  const history = useApp((s) => s.layoutHistory);

  const [tool, setToolState] = useState<Tool>('select');
  // Leaving the Plan mid-gesture must not leave pop-ups waiting forever.
  useEffect(() => () => setPlanGesture(false), []);
  const [options, setOptions] = useState<ToolOptions>({ furnitureKind: 'sofa', lampKind: 'ceiling', lampLight: null });
  const [category, setCategory] = useState<FurnitureCategory>('living');
  const [snapStep, setSnapStep] = useState<number>(readSnap);
  const [draft, setDraft] = useState<Draft | null>(null);
  // An unfinished wall or room holds pop-ups back too, like a press-drag does.
  useEffect(() => { setPlanDraft(!!draft); }, [draft]);
  useEffect(() => () => setPlanDraft(false), []);
  const [size, setSize] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null);
  const [confirm, setConfirm] = useState<'empty' | 'sample' | null>(null);
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  const [sheetOpen, setSheetOpen] = useState(false);
  const touch = useTouch();
  // Whether the tool bar shows its last button (on the phone it scrolls, and fades while it can).
  const barRef = useRef<HTMLDivElement>(null);
  const [barEnd, setBarEnd] = useState(true);
  const measureBar = useCallback(() => {
    const el = barRef.current;
    if (el) setBarEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
  }, []);
  useEffect(() => {
    measureBar();
    const el = barRef.current;
    if (!el) return;
    const ro = new ResizeObserver(measureBar);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measureBar]);

  // The owner's plan picture under the plan, for tracing (docs/LAYOUT-IMPORT.md).
  const importApi = useMemo(() => importApiFor(store.provider), [store]);
  useEffect(() => { void loadUnderlay(importApi); }, [importApi]);
  const { image: underlayImage, prefs: underlayPrefs } = useImportState();
  const underlay = underlayImage && underlayPrefs.visible ? { ...underlayImage, opacity: underlayPrefs.opacity, offset: underlayPrefs.offset } : null;

  const warnings = useMemo(() => validate(layout), [layout]);
  const lightNames = useMemo(() => new Map((home?.lights ?? []).map((l) => [l.id, l.name])), [home]);

  useEffect(() => {
    const mq = matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);

  // Free screen area of the canvas: the tool bar floats over its top, the phone's sheet over its bottom.
  const insets = useCallback((): Insets => (phone ? { top: 64, right: 0, bottom: 72, left: 0 } : { top: 72, right: 0, bottom: 36, left: 0 }), [phone]);
  const fit = useCallback(() => {
    if (!size.w || !size.h) return;
    setView(fitView(layoutBounds(store.get().layout), size, insets()));
  }, [size, insets, store]);

  // First frame with a size: frame the whole home.
  useEffect(() => { if (!view && size.w && size.h) fit(); }, [view, size, fit]);

  // The sheet opens for whatever needs fields or a choice, and closes when that's done.
  const needsSheet = !!selection || tool === 'furniture' || tool === 'lamp';
  useEffect(() => { setSheetOpen(needsSheet); }, [needsSheet, selection]);

  // Bring the selection into the part of the canvas nothing covers (on the phone, above the sheet).
  // Like scrollIntoView 'nearest': nothing moves while it is in view; otherwise the view moves
  // just enough. Never during a press: a selection made by pressing an item waits until the
  // finger lifts, so a drag that follows the press is never shifted under the pointer.
  const planRef = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);
  const panWaiting = useRef(false);
  const latestView = useRef({ size, phone, insets });
  latestView.current = { size, phone, insets };
  const revealSelection = useCallback(() => {
    const { size: sz, phone: ph, insets: ins } = latestView.current;
    const sel = store.get().planSelection;
    const l = store.get().layout;
    // A lamp's box as drawn: a strip or track its whole length, a shade its diameter.
    const fx = sel?.type === 'fixture' ? l.fixtures.find((x) => x.id === sel.id) : undefined;
    const b = fx ? fixtureBounds(fx) : sel ? elementBounds(l, sel) : null;
    if (!b || !sz.w || !sz.h) return;
    const i = ins();
    const panel = planRef.current?.querySelector<HTMLElement>('.plan-panel');
    const bottom = ph && panel ? Math.min(sz.h - i.bottom, panel.offsetTop) : sz.h - i.bottom;
    const margin = 8;
    const area = { x0: i.left + margin, x1: sz.w - i.right - margin, y0: i.top + margin, y1: bottom - margin };
    setView((v) => {
      if (!v) return v;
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
      return dx === 0 && dy === 0 ? v : { ...v, ox: v.ox + dx, oy: v.oy + dy };
    });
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
  const onGesture = useCallback((active: boolean) => {
    pressing.current = active;
    setPlanGesture(active);
    if (!active && panWaiting.current) {
      panWaiting.current = false;
      setTimeout(revealSelection, 60);
    }
  }, [revealSelection]);

  const select = useCallback((ref: ElementRef | null) => store.setPlanSelection(ref), [store]);

  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    setDraft(null);
    if (t !== 'select') store.setPlanSelection(null);
  }, [store]);

  // Plan edits committed (add, delete; undo and redo in the store) play the success sound.
  const onCreated = useCallback((ref: ElementRef) => {
    playSound('success');
    store.setPlanSelection(ref);
    if (PLACING.includes(tool)) {
      setToolState('select');
      if (tool === 'lamp') setOptions((o) => ({ ...o, lampLight: null }));
    }
  }, [store, tool]);

  const onDelete = useCallback(() => {
    const sel = store.get().planSelection;
    if (!sel) return;
    if (store.editLayout((l) => deleteElement(l, sel))) playSound('success');
    store.setPlanSelection(null);
  }, [store]);

  const onDuplicate = useCallback(() => {
    const sel = store.get().planSelection;
    if (!sel || (sel.type !== 'furniture' && sel.type !== 'fixture')) return;
    const id = newId(sel.type === 'furniture' ? 'fu' : 'fx');
    if (store.editLayout((l) => duplicateElement(l, sel, id))) { playSound('success'); store.setPlanSelection({ type: sel.type, id }); }
  }, [store]);

  const doConfirm = () => {
    if (confirm === 'empty') store.clearLayout();
    if (confirm === 'sample') store.restoreSampleLayout();
    if (confirm) playSound('success');
    setConfirm(null);
    setDraft(null);
    store.setPlanSelection(null);
    if (size.w && size.h) setView(fitView(layoutBounds(store.get().layout), size, insets()));
  };

  const changeSnap = (v: number) => {
    setSnapStep(v);
    try { localStorage.setItem(SNAP_KEY, String(v)); } catch { /* private mode: not kept */ }
  };

  // ----- keyboard -----
  const nudgeAt = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirm || e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      const typing = isTyping(e.target);
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) store.redoLayout(); else store.undoLayout();
        return;
      }
      if (mod && key === 'y' && !typing) { e.preventDefault(); store.redoLayout(); return; }
      if (mod && key === 'd' && !typing) { e.preventDefault(); onDuplicate(); return; }
      if (typing || mod || e.altKey) return;
      const sel = store.get().planSelection;
      if (e.key === 'Escape') {
        if (draft) setDraft(null);
        else if (tool !== 'select') setTool('select');
        else if (sel) store.setPlanSelection(null);
        else return;
        e.preventDefault();
        return;
      }
      if (e.key === 'Enter' && draft?.kind === 'polygon' && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
        e.preventDefault();
        const ref = draft.points.length >= 3 ? commitPolygon(store, draft.points) : null;
        setDraft(null);
        if (ref) { playSound('success'); store.setPlanSelection(ref); }
        return;
      }
      if (!sel) return;
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); onDelete(); return; }
      const dirs: Record<string, NudgeDirection> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      const dir = dirs[e.key];
      if (!dir) return;
      e.preventDefault();
      // A burst of presses on one item is one undo step; a pause starts a new one.
      const now = performance.now();
      if (now - nudgeAt.current > 1000) store.endLayoutGesture();
      nudgeAt.current = now;
      store.editLayout((l) => nudge(l, sel, dir, e.shiftKey ? 0.1 : 0.01), { coalesceKey: `nudge-${JSON.stringify(sel)}` });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm, draft, tool, store, setTool, onDelete, onDuplicate]);

  const v = view ?? { ox: size.w / 2, oy: size.h / 2, scale: 60 };
  // While drawing, a one-line prompt says what the next tap does (touch has no hover preview).
  const verb = touch ? 'Tap' : 'Click';
  const corners = draft?.kind === 'polygon' ? draft.points.length : 0;
  const drawing: { text: string; action: 'cancel' | 'done' | 'close' } | null =
    tool === 'wall' ? (draft?.kind === 'wall'
      ? { text: `${verb} where this wall ends`, action: 'done' }
      : { text: `${verb} where the wall starts`, action: 'cancel' })
    : tool === 'room' ? (draft?.kind !== 'polygon'
      ? { text: `Drag a rectangle, or ${verb.toLowerCase()} each corner`, action: 'cancel' }
      : corners < 3 ? { text: `${verb} the next corner (${corners} so far)`, action: 'cancel' }
      : { text: `${verb} the first corner to close`, action: 'close' })
    : null;
  const onDrawingAction = () => {
    if (drawing?.action === 'close' && draft?.kind === 'polygon') {
      const ref = commitPolygon(store, draft.points);
      setDraft(null);
      if (ref) store.setPlanSelection(ref);
      return;
    }
    if (drawing?.action === 'done' || draft) { setDraft(null); return; }
    setTool('select');
  };

  return (
    <div className="plan" data-sheet={sheetOpen} ref={planRef}>
      <h1 className="sr-only">Plan</h1>
      <PlanCanvas
        store={store} layout={layout} view={v} size={size} onView={(fn) => setView((cur) => fn(cur ?? v))} onSize={setSize}
        tool={tool} options={options} snapStep={snapStep} selection={selection} onSelect={select}
        draft={draft} onDraft={setDraft} onCreated={onCreated} warnings={warnings} lightNames={lightNames}
        onGesture={onGesture} onTool={setTool} underlay={underlay}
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
            <Undo2 size={18} strokeWidth={1.8} />
          </button>
          <button className="plan-tool" onClick={() => store.redoLayout()} disabled={!history.canRedo} title="Redo" aria-label="Redo">
            <Redo2 size={18} strokeWidth={1.8} />
          </button>
          <span className="plan-sep" aria-hidden="true" />
          <label className="plan-snap" title="Snap to grid">
            <Magnet size={18} strokeWidth={1.8} aria-hidden="true" />
            <span className="sr-only">Snap</span>
            <select className="plan-snap-select" value={snapStep} onChange={(e) => changeSnap(Number(e.target.value))} aria-label="Snap">
              {SNAP_STEPS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <button className="plan-tool" onClick={fit} title="Fit the plan" aria-label="Fit the plan to the screen">
            <Scan size={18} strokeWidth={1.8} />
          </button>
          {underlayImage && (
            <button className="plan-tool" aria-pressed={underlayPrefs.visible} title="Plan picture" aria-label="Show my plan picture under the plan"
              onClick={() => { setUnderlayPrefs({ visible: !underlayPrefs.visible }); playSound('success'); }}>
              <ImageIcon size={18} strokeWidth={1.8} />
            </button>
          )}
        </div>
        <NorthCompass store={store} layout={layout} />
        {drawing && (
          <div className="plan-drawing glass">
            <span role="status">{drawing.text}</span>
            <button className="btn small ghost" onClick={onDrawingAction}>
              {drawing.action === 'close' ? 'Close room' : drawing.action === 'done' ? 'Done' : 'Cancel'}
            </button>
          </div>
        )}
      </PlanCanvas>

      <PlanPanel
        store={store} layout={layout} home={home} selection={selection} tool={tool}
        options={options} onOptions={(o) => setOptions((cur) => ({ ...cur, ...o }))}
        category={category} onCategory={setCategory} warnings={warnings}
        onSelect={select} onDelete={onDelete} onDuplicate={onDuplicate} onConfirm={setConfirm}
        open={sheetOpen} onToggle={() => setSheetOpen((o) => !o)}
      />

      {confirm && <ConfirmDialog what={confirm} onCancel={() => setConfirm(null)} onConfirm={doConfirm} />}
    </div>
  );
}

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
