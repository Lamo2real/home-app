import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalSpaceAround, AlignStartHorizontal,
  AlignStartVertical, AlignVerticalSpaceAround, ClipboardCopy, CopyPlus,
} from 'lucide-react';
import { ScanButton } from '../settings/FindLamps';
import { AlertTriangle, BringToFront, Camera, ChevronDown, ChevronUp, Copy, Eraser, Eye, EyeOff, Group as GroupIcon, Home as HomeIcon, Images, Lightbulb, Lock, LockOpen, Mountain, Plus, SendToBack, Trash2, Ungroup, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { Fixture, FixtureKind, HomeLayout, HomeState, RoomArchetype, Shade, ShadeStyle } from '../../../../shared/contract';
import {
  ARCHETYPES, carriesShade, catalogItem, fieldApplies, FIXTURE_RANGES, fixtureKindForArchetype, FLOORS, FURNITURE_CATALOG,
  FURNITURE_CATEGORIES, furnitureLabel, furnitureSize, LAMP_GROUPS, LAMP_KINDS, lampKind, lengthRange, resolveFixture, SHADE_STYLES,
  type FixtureField, type FloorKind, type FurnitureCategory,
} from '../../lib/catalog';
import { bulbsOf, joinedName } from '../../lib/bulbs';
import {
  addOpeningFitted, addShade, changeFixtureKind, distance, DOOR_DEFAULTS, insertVertex, isRectRoom, linkFixture, LIMITS, moveFixture, moveFurniture, moveVertex,
  removeShade, removeVertex, renameLayout, resizeFurniture, setNorth, roomArea, rotateFurniture, sameRef, setFixtureArms, setFixtureHeads,
  setFixtureHeight, setFixtureLength, setFixtureRotation, setFixtureTilt, setFurnitureElevation, updateShade,
  setFurnitureKind, setOpeningEndGap, setOpeningStartGap, setOpeningWidthFit, setRoomEdgeLength, setWallAngle, setWallLengthKeep, updateOpening, updateRoom, updateWall, wallAngle, wallJoints, wallLength, wallMount, WALL_DEFAULTS,
  WINDOW_DEFAULTS, type ElementRef, type LayoutWarning, type WallKeep,
} from '../../lib/layout-edit';
import { photosUrl, roomPhotosSupported, useRoomPhotoCount } from '../../lib/room-photos';
import { importApiFor } from '../../lib/layoutImport';
import { refreshWindowViews, useWindowViews, VIEWS_PER_WINDOW, windowViewsUrl } from '../../lib/window-views';
import { playSound } from '../../lib/sound';
import { refKey, type AlignMode } from '../../lib/multi';
import { unplacedLights } from '../../lib/placement';
import { canGroup, canReorder, inAnyGroup, isLocked, LAYERS, toggleLayer, type LayerView } from '../../lib/arrange';
import type { ActionId } from '../../lib/plan-actions';
import type { Store } from '../../state/store';
import { navigate } from '../context';
import { OwnPlanControls } from '../import/OwnPlanControls';
import { CmField, DegField, IntField, NorthField, SelectField, TextField, type CommitOpts } from './fields';
import { toolHelpText, useTouch } from './input';
import { LampIcon } from './lamps';
import type { Tool, ToolOptions } from './types';
import { cm, fmtArea } from './viewport';
import type { HintId } from '../../lib/first-hints';

const COORD = LIMITS.coord * 100;
const SIZE = LIMITS.size * 100;

type Props = {
  store: Store;
  layout: HomeLayout;
  home: HomeState | null;
  selection: ElementRef | null;
  tool: Tool;
  options: ToolOptions;
  onOptions: (o: Partial<ToolOptions>) => void;
  phone?: boolean;
  /** The first-use tip to show, if any. */
  tip?: { id: HintId; text: string; onGot: () => void };
  /**
   * The one thing to do next, if there is one: the example home, lamps that are not on the plan, lamps disconnected
   * (docs/LAYOUT-EDITOR.md "A home from your Hue rooms"). It stands where the tip does, and before it.
   */
  notice?: ReactNode;
  category: FurnitureCategory;
  onCategory: (c: FurnitureCategory) => void;
  warnings: LayoutWarning[];
  onSelect: (ref: ElementRef | null) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onConfirm: (what: 'empty' | 'sample') => void;
  open: boolean;
  onToggle: () => void;
  /** Open (true) or close (false) the phone's sheet, as a drag of its bar asks. */
  onOpen?: (open: boolean) => void;
  /** Which end of a wall stays put when its length is typed. */
  wallKeep: WallKeep;
  onWallKeep: (k: WallKeep) => void;
  /** Other things under the last tap, to pick instead (lamps over tables …). */
  alsoHere: ElementRef[];
  /** Leaves the tool in use (the big Cancel while drawing or placing). */
  onCancelTool: () => void;
  /** Two or more things picked at once, and what can be done to them (docs/LAYOUT-EDITOR.md "Many at once"). */
  group?: ElementRef[];
  onGroup?: (refs: ElementRef[]) => void;
  onAlign?: (m: AlignMode) => void;
  onSpread?: (axis: 'x' | 'y') => void;
  onCopy?: () => void;
  onSelectSimilar?: () => void;
  /** Turn on picking many from the one thing picked: each next tap adds or takes away. */
  onPickMore?: () => void;
  /** Picking many is on. */
  picking?: boolean;
  /** Opens the sheet of every key (also the ? key). */
  onShowKeys?: () => void;
  /** Lock, group and order (docs/LAYOUT-EDITOR.md "Layers, lock and groups"): the same actions as the bar's. */
  onAction?: (id: ActionId) => void;
  /** Which kinds of thing are hidden or locked on this device, and how to change that. */
  layers?: LayerView;
  onLayers?: (v: LayerView) => void;
};

/** Lock it, group these, to the front or back: big buttons with words. */
function KeepRow(p: Props & { refs: ElementRef[] }) {
  const { layout, refs, onAction } = p;
  if (!onAction || !refs.length) return null;
  const locked = refs.some((r) => isLocked(layout, r));
  const many = refs.length > 1;
  return (
    <div className="plan-arrange plan-keep" role="group" aria-label="Keep it">
      {locked
        ? <button className="plan-arrange-btn" onClick={() => onAction('unlock')}><LockOpen size={20} aria-hidden="true" /><span>Unlock</span></button>
        : <button className="plan-arrange-btn" onClick={() => onAction('lock')} aria-label={many ? 'Lock them' : 'Lock it'}><Lock size={20} aria-hidden="true" /><span>Lock</span></button>}
      {many && canGroup(refs) && !locked && <button className="plan-arrange-btn" onClick={() => onAction('group')} aria-label="Group these"><GroupIcon size={20} aria-hidden="true" /><span>Group</span></button>}
      {inAnyGroup(layout, refs) && <button className="plan-arrange-btn" onClick={() => onAction('ungroup')}><Ungroup size={20} aria-hidden="true" /><span>Ungroup</span></button>}
      {canReorder(refs) && !locked && <button className="plan-arrange-btn" onClick={() => onAction('front')} aria-label="To the front"><BringToFront size={20} aria-hidden="true" /><span>Front</span></button>}
      {canReorder(refs) && !locked && <button className="plan-arrange-btn" onClick={() => onAction('back')} aria-label="To the back"><SendToBack size={20} aria-hidden="true" /><span>Back</span></button>}
    </div>
  );
}

/** Show or hide each kind of thing, and lock a whole kind so a tap goes past it. */
function LayerRows(p: Props) {
  const v = p.layers, set = p.onLayers;
  if (!v || !set) return null;
  return (
    <section className="plan-group plan-layers" aria-labelledby="plan-layers-h">
      <h3 className="plan-group-title" id="plan-layers-h">Show and lock</h3>
      <ul className="plan-layer-list">
        {LAYERS.map(({ id, label }) => {
          const hidden = v.hidden.includes(id), locked = v.locked.includes(id);
          return (
            <li key={id} className="plan-layer" data-layer={id} data-hidden={hidden || undefined}>
              <span className="plan-layer-name">{label}</span>
              <button className="plan-icon-btn" aria-pressed={!hidden} aria-label={hidden ? `Show ${label.toLowerCase()}` : `Hide ${label.toLowerCase()}`}
                title={hidden ? 'Show' : 'Hide'} onClick={() => set(toggleLayer(v, id, 'hidden'))}>
                {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
              <button className="plan-icon-btn" aria-pressed={locked} aria-label={locked ? `Unlock ${label.toLowerCase()}` : `Lock ${label.toLowerCase()}`}
                title={locked ? 'Unlock' : 'Lock'} onClick={() => set(toggleLayer(v, id, 'locked'))}>
                {locked ? <Lock size={18} /> : <LockOpen size={18} />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="field-help">Hidden things are not drawn. Locked ones can be seen, but a tap goes past them.</p>
    </section>
  );
}

/**
 * One edit from a field: the layout op gets the value; arrow-key steps share an undo step. False when the app refused
 * or moved it and has said so, so the field says nothing of its own.
 */
const useCommit = (store: Store) =>
  <T,>(op: (l: HomeLayout, v: T) => HomeLayout) => (v: T, o: CommitOpts = {}) => {
    const said = store.get().planNote?.n;
    store.editLayout((l) => op(l, v), o);
    return store.get().planNote?.n === said;
  };

function titleFor(layout: HomeLayout, sel: ElementRef | null, tool: Tool): { title: string; sub?: string } {
  if (sel) {
    switch (sel.type) {
      case 'wall': { const w = layout.walls[sel.index]; return { title: 'Wall', sub: w ? `${cm(wallLength(w))} cm` : undefined }; }
      case 'opening': { const o = layout.walls[sel.wall]?.openings?.[sel.index]; return { title: o?.kind === 'door' ? 'Door' : 'Window', sub: o ? `${cm(o.width)} cm wide` : undefined }; }
      case 'room': { const r = layout.rooms.find((x) => x.id === sel.id); return { title: r?.name ?? 'Room', sub: r ? `${fmtArea(roomArea(r))} m²` : undefined }; }
      case 'furniture': { const f = layout.furniture.find((x) => x.id === sel.id); return { title: f ? furnitureLabel(f.kind) : 'Furniture' }; }
      case 'fixture': { const f = layout.fixtures.find((x) => x.id === sel.id); return { title: f ? lampKind(f.kind).label : 'Lamp' }; }
    }
  }
  switch (tool) {
    case 'wall': return { title: 'Draw walls' };
    case 'room': return { title: 'Draw a room' };
    case 'door': return { title: 'Add a door' };
    case 'window': return { title: 'Add a window' };
    case 'furniture': return { title: 'Add furniture' };
    case 'lamp': return { title: 'Add a lamp' };
    default: return { title: layout.name || 'Plan', sub: `${layout.rooms.length} rooms · ${layout.walls.length} walls` };
  }
}

/** What the selection is called in "Delete this …". */
function whatIs(layout: HomeLayout, sel: ElementRef): string {
  switch (sel.type) {
    case 'wall': return 'wall';
    case 'opening': return layout.walls[sel.wall]?.openings?.[sel.index]?.kind ?? 'opening';
    case 'room': return 'room';
    case 'furniture': return 'piece';
    case 'fixture': return 'lamp';
  }
}

/** What an item is called in lists and in "Also here". */
function nameOf(l: HomeLayout, ref: ElementRef, lights?: { id: string; name: string }[]): string {
  switch (ref.type) {
    case 'room': return l.rooms.find((r) => r.id === ref.id)?.name ?? 'Room';
    case 'furniture': { const f = l.furniture.find((x) => x.id === ref.id); return f ? furnitureLabel(f.kind) : 'Furniture'; }
    case 'fixture': {
      const f = l.fixtures.find((x) => x.id === ref.id);
      return f ? ((joinedName(f) ?? (f.hueLightId && lights?.find((x) => x.id === f.hueLightId)?.name)) || lampKind(f.kind).label) : 'Lamp';
    }
    case 'wall': return 'Wall';
    case 'opening': return l.walls[ref.wall]?.openings?.[ref.index]?.kind === 'door' ? 'Door' : 'Window';
  }
}

export function PlanPanel(p: Props) {
  const { layout, selection: sel, tool } = p;
  const group = p.group ?? [];
  const many = group.length > 1;
  const { title, sub } = many ? { title: `${group.length} things picked`, sub: undefined } : titleFor(layout, sel, tool);
  const what = sel ? whatIs(layout, sel) : '';
  const canDuplicate = sel?.type === 'furniture' || sel?.type === 'fixture';
  const selWarnings = sel ? p.warnings.filter((w) => sameRef(w.ref, sel)) : [];
  const others = sel && p.alsoHere.some((r) => sameRef(r, sel)) ? p.alsoHere.filter((r) => !sameRef(r, sel)) : [];
  const selLocked = !!sel && isLocked(layout, sel);

  let body: ReactNode;
  if (many) body = <GroupInspector {...p} group={group} />;
  else if (sel) {
    body = (
      <>
        {p.onSelectSimilar && sel.type !== 'opening' && (
          <div className="plan-also" role="group" aria-label="Pick more">
            {p.onPickMore && (
              <button className="chip plan-also-btn" aria-pressed={!!p.picking} onClick={p.onPickMore}>{p.picking ? 'Tap more to add them' : 'Pick more'}</button>
            )}
            <button className="chip plan-also-btn" onClick={p.onSelectSimilar}>Pick all like this</button>
          </div>
        )}
        {others.length > 0 && (
          <div className="plan-also" role="group" aria-label="Also here">
            <span>Also here:</span>
            {others.map((r) => (
              <button key={JSON.stringify(r)} className="chip plan-also-btn" onClick={() => p.onSelect(r)}>{nameOf(layout, r, p.home?.lights)}</button>
            ))}
          </div>
        )}
        {selWarnings.map((w, i) => <p key={i} className="notice warn plan-warn"><AlertTriangle size={16} /><span>{w.message}</span></p>)}
        {selLocked && <p className="notice plan-locked-note"><Lock size={16} /><span>Locked, so it cannot be moved, changed or deleted. Tap Unlock to change it.</span></p>}
        <KeepRow {...p} refs={[sel]} />
        <fieldset className="plan-lockable" disabled={selLocked}>
          {sel.type === 'wall' && <WallInspector {...p} index={sel.index} />}
          {sel.type === 'opening' && <OpeningInspector {...p} wall={sel.wall} index={sel.index} />}
          {sel.type === 'room' && <RoomInspector {...p} id={sel.id} />}
          {sel.type === 'furniture' && <FurnitureInspector {...p} id={sel.id} />}
          {sel.type === 'fixture' && <FixtureInspector {...p} id={sel.id} />}
        </fieldset>
      </>
    );
  } else if (tool === 'furniture') body = <FurniturePicker {...p} />;
  else if (tool === 'lamp') body = <LampPicker {...p} />;
  else if (tool !== 'select') body = <ToolPanel {...p} />;
  else body = <Overview {...p} />;

  // The first-use tip (docs/LAYOUT-EDITOR.md "First-use tips"): at the top of the panel; in the head of a
  // phone's sheet while it is down, where it shows.
  const tipInHead = !!p.phone && !p.open;
  const notice = !sel && !many && tool === 'select' ? p.notice : undefined;
  const tip = notice || (p.tip && (
    <div className="plan-tip plan-panel-tip" data-tip={p.tip.id}>
      <span role="status">{p.tip.text}</span>
      <button className="btn small ghost" onClick={p.tip.onGot}>Got it</button>
    </div>
  ));

  const showsRooms = !p.open && !sel && !many && !notice && tool === 'select' && p.layout.rooms.length > 0;

  // The bar on top of the phone's sheet: tap to open or close it, or drag it up or down.
  const drag = useRef<{ y: number; moved: boolean } | null>(null);
  const onGrabDown = (e: RPointerEvent<HTMLButtonElement>) => {
    drag.current = { y: e.clientY, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* gone */ }
  };
  const onGrabMove = (e: RPointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) < 24) return;
    d.moved = true;
    const want = dy < 0;
    if (want !== p.open) (p.onOpen ?? (() => p.onToggle()))(want);
    d.y = e.clientY;
  };
  const onGrabUp = () => { setTimeout(() => { drag.current = null; }, 0); };

  return (
    <aside className="plan-panel" data-open={p.open} data-rooms={showsRooms || undefined} data-notice={notice ? true : undefined} aria-label="Plan inspector">
      <div className="plan-panel-head">
        <button className="plan-panel-grab" onClick={() => { if (!drag.current?.moved) p.onToggle(); }} aria-expanded={p.open} aria-controls="plan-panel-body"
          onPointerDown={onGrabDown} onPointerMove={onGrabMove} onPointerUp={onGrabUp} onPointerCancel={onGrabUp}
          aria-label={p.open ? 'Collapse the inspector' : 'Expand the inspector'}>
          <span className="plan-panel-handle" aria-hidden="true" />
        </button>
        <div className="plan-panel-title">
          <h2>{title}</h2>
          {sub && <span className="num">{sub}</span>}
        </div>
        {many ? (
          <div className="plan-panel-tools">
            <button className="plan-icon-btn plan-head-action" onClick={p.onDuplicate} aria-label="Duplicate these" title="Duplicate"><Copy size={18} /></button>
            <button className="plan-icon-btn plan-head-action" data-danger onClick={p.onDelete} aria-label={`Delete these ${group.length}`} title="Delete"><Trash2 size={18} /></button>
            <button className="insp-close" onClick={() => p.onGroup?.([])} aria-label="Clear the selection"><X size={18} /></button>
          </div>
        ) : sel ? (
          <div className="plan-panel-tools">
            {/* On the phone the actions sit here, not at the end of a long form. */}
            {canDuplicate && (
              <button className="plan-icon-btn plan-head-action" onClick={p.onDuplicate} aria-label={`Duplicate this ${what}`} title="Duplicate">
                <Copy size={18} />
              </button>
            )}
            {!selLocked && (
              <button className="plan-icon-btn plan-head-action" data-danger onClick={p.onDelete} aria-label={`Delete this ${what}`} title="Delete">
                <Trash2 size={18} />
              </button>
            )}
            <button className="insp-close" onClick={() => p.onSelect(null)} aria-label="Clear the selection"><X size={18} /></button>
          </div>
        ) : (
          <button className="btn plan-panel-more" onClick={p.onToggle} aria-hidden="true" tabIndex={-1}>
            {p.open ? 'Close' : 'More'} {p.open ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
          </button>
        )}
        {tipInHead && tip}
      </div>
      {/* A tall phone, the sheet down and nothing picked: the rooms are at hand under the plan (plan.css shows them there only). */}
      {showsRooms && (
        <div className="plan-rooms" role="group" aria-label="Rooms on the plan">
          {p.layout.rooms.map((r) => (
            <button key={r.id} className="plan-room-key" onClick={() => p.onSelect({ type: 'room', id: r.id })}>
              <span>{r.name}</span><span className="num">{Math.round(roomArea(r))} m²</span>
            </button>
          ))}
        </div>
      )}
      {/* Keyed by what it shows, so a new selection or tool starts at its top. */}
      <div className="plan-panel-body" id="plan-panel-body" key={many ? 'group' : sel ? JSON.stringify(sel) : `tool-${tool}`}>{!tipInHead && tip}{body}</div>
    </aside>
  );
}

const ALIGN: { m: AlignMode; label: string; Icon: typeof AlignStartVertical }[] = [
  { m: 'left', label: 'Left', Icon: AlignStartVertical },
  { m: 'centre', label: 'Centre', Icon: AlignCenterVertical },
  { m: 'right', label: 'Right', Icon: AlignEndVertical },
  { m: 'top', label: 'Top', Icon: AlignStartHorizontal },
  { m: 'middle', label: 'Middle', Icon: AlignCenterHorizontal },
  { m: 'bottom', label: 'Bottom', Icon: AlignEndHorizontal },
];

/** Many things picked: line them up, space them evenly, copy, duplicate or delete them all. */
function GroupInspector(p: Props & { group: ElementRef[] }) {
  const { group, layout } = p;
  const lights = p.home?.lights;
  const shown = group.slice(0, 12);
  const room = group.filter((r) => r.type !== 'opening').length;
  return (
    <>
      <p className="field-help">Drag any of them to move them all. Tap a name to pick just that one.</p>
      <div className="plan-also" role="group" aria-label="Picked">
        {shown.map((r) => <button key={refKey(r)} className="chip plan-also-btn" onClick={() => p.onSelect(r)}>{nameOf(layout, r, lights)}</button>)}
        {group.length > shown.length && <span>and {group.length - shown.length} more</span>}
      </div>
      <h3 className="plan-group-title">Line these up</h3>
      <div className="plan-arrange" role="group" aria-label="Line these up">
        {ALIGN.map(({ m, label, Icon }) => (
          <button key={m} className="plan-arrange-btn" onClick={() => p.onAlign?.(m)} disabled={room < 2} aria-label={`Line up the ${label.toLowerCase()} edges`} title={`Line up the ${label.toLowerCase()} edges`}>
            <Icon size={20} aria-hidden="true" /><span>{label}</span>
          </button>
        ))}
      </div>
      <h3 className="plan-group-title">Space these evenly</h3>
      <div className="plan-arrange" role="group" aria-label="Space these evenly">
        <button className="plan-arrange-btn" onClick={() => p.onSpread?.('x')} disabled={room < 3} aria-label="Space them evenly across"><AlignHorizontalSpaceAround size={20} aria-hidden="true" /><span>Across</span></button>
        <button className="plan-arrange-btn" onClick={() => p.onSpread?.('y')} disabled={room < 3} aria-label="Space them evenly up and down"><AlignVerticalSpaceAround size={20} aria-hidden="true" /><span>Up and down</span></button>
      </div>
      {room < 3 && <p className="field-help">Pick 3 or more to space them evenly.</p>}
      <KeepRow {...p} refs={group} />
      <div className="plan-actions">
        <button className="btn" onClick={p.onCopy}><ClipboardCopy size={16} /> Copy</button>
        <button className="btn" onClick={p.onDuplicate}><CopyPlus size={16} /> Duplicate</button>
        <button className="btn danger" onClick={p.onDelete} aria-label={`Delete these ${group.length}`}><Trash2 size={16} /> Delete all</button>
      </div>
    </>
  );
}

function Actions({ onDelete, onDuplicate, what }: { onDelete: () => void; onDuplicate?: () => void; what: string }) {
  return (
    <div className="plan-actions">
      {onDuplicate && <button className="btn" onClick={onDuplicate}><Copy size={16} /> Duplicate</button>}
      <button className="btn danger" onClick={onDelete} aria-label={`Delete this ${what}`}><Trash2 size={16} /> Delete</button>
    </div>
  );
}

function Group({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <section className="plan-group">
      <h3 className="plan-group-title">{title}</h3>
      {note && <p className="plan-note">{note}</p>}
      <div className="plan-fields">{children}</div>
    </section>
  );
}

// ---------- walls and openings ----------

/**
 * The ends joined to this wall, as they were before the inspector's own edits: typing Start x
 * and then Start y must not pick up another wall whose end the first value happened to land on.
 * Anything else that moves the wall (a drag, undo, another device) takes a fresh reading.
 */
function useJoints(layout: HomeLayout, index: number) {
  const own = useRef(false);
  const w = layout.walls[index];
  const sig = w ? `${index}:${layout.walls.length}:${w.a.join(',')}:${w.b.join(',')}` : '';
  const [joints, setJoints] = useState(() => wallJoints(layout, index));
  const latest = useRef(layout);
  latest.current = layout;
  useEffect(() => {
    if (own.current) { own.current = false; return; }
    setJoints(wallJoints(latest.current, index));
  }, [sig, index]);
  return { joints, markOwn: () => { own.current = true; } };
}

function WallInspector(p: Props & { index: number }) {
  const commit = useCommit(p.store);
  const { joints, markOwn } = useJoints(p.layout, p.index);
  const w = p.layout.walls[p.index];
  if (!w) return null;
  const i = p.index;
  const len = wallLength(w);
  const keep = p.wallKeep;
  const at = (l: HomeLayout) => l.walls[i]!;
  /** An end typed exactly: the ends joined before the inspector's edits move with it. */
  const end = (l: HomeLayout, patch: { a?: [number, number]; b?: [number, number] }) => {
    const next = updateWall(l, i, patch, { a: joints.a, b: joints.b });
    if (next !== l) markOwn();
    return next;
  };
  return (
    <>
      <Group title="Size">
        <CmField label="Length" value={len} min={1} max={SIZE} onCommit={commit((l, v: number) => setWallLengthKeep(l, i, v, keep))} />
        <div className="pf pf-wide">
          <span className="pf-label" id={`keep-${i}`}>When the length changes, keep still</span>
          <div className="segmented plan-seg plan-keep" role="group" aria-labelledby={`keep-${i}`}>
            {([['a', 'Start'], ['mid', 'Middle'], ['b', 'End']] as const).map(([k, text]) => (
              <button key={k} className="seg" aria-pressed={keep === k} onClick={() => p.onWallKeep(k)}>{text}</button>
            ))}
          </div>
          <p className="pf-help">The pin on the plan shows the end that stays. Walls and floors joined to the other end move with it.</p>
        </div>
        <CmField label="Thickness" value={w.thickness ?? WALL_DEFAULTS.thickness} min={1} max={SIZE} onCommit={commit((l, v: number) => updateWall(l, i, { thickness: v }))} />
        <CmField label="Height" value={w.height ?? WALL_DEFAULTS.height} min={1} max={SIZE} onCommit={commit((l, v: number) => updateWall(l, i, { height: v }))} />
      </Group>
      <section className="plan-group">
        <h3 className="plan-group-title">Doors and windows</h3>
        {(w.openings ?? []).length > 0 && (
          <ul className="plan-list">
            {(w.openings ?? []).map((o, oi) => (
              <li key={oi}>
                <button className="plan-list-btn" onClick={() => p.onSelect({ type: 'opening', wall: i, index: oi })}>
                  <span>{o.kind === 'door' ? 'Door' : 'Window'}</span>
                  <span className="num">{cm(o.width)} cm wide · {cm(o.at - o.width / 2)} cm from the start</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="plan-inline-actions">
          {(['door', 'window'] as const).map((kind) => (
            <button key={kind} className="btn small" onClick={() => {
              let index = -1;
              const width = kind === 'door' ? p.options.doorWidth : p.options.windowWidth;
              if (p.store.editLayout((l) => { const n = addOpeningFitted(l, i, kind, len / 2, { width }); index = (n.walls[i]?.openings?.length ?? 0) - 1; return n; })) {
                playSound('success');
                p.onSelect({ type: 'opening', wall: i, index });
              } else playSound('error');
            }}><Plus size={16} /> Add a {kind}</button>
          ))}
        </div>
      </section>
      <details className="plan-group plan-details">
        <summary className="plan-group-title">Exact position</summary>
        <p className="plan-note">Measured from the cross on the plan. Joined walls move with each end.</p>
        <div className="plan-fields">
          <DegField label="Angle" value={wallAngle(w)} onCommit={commit((l, v: number) => setWallAngle(l, i, v))} />
          <CmField label="Start x" value={w.a[0]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => end(l, { a: [v, at(l).a[1]] }))} />
          <CmField label="Start y" value={w.a[1]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => end(l, { a: [at(l).a[0], v] }))} />
          <CmField label="End x" value={w.b[0]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => end(l, { b: [v, at(l).b[1]] }))} />
          <CmField label="End y" value={w.b[1]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => end(l, { b: [at(l).b[0], v] }))} />
        </div>
      </details>
      <Actions onDelete={p.onDelete} what="wall" />
    </>
  );
}

function OpeningInspector(p: Props & { wall: number; index: number }) {
  const commit = useCommit(p.store);
  const w = p.layout.walls[p.wall];
  const o = w?.openings?.[p.index];
  if (!w || !o) return null;
  const { wall: wi, index: oi } = p;
  const len = wallLength(w);
  const wallH = w.height ?? WALL_DEFAULTS.height;
  const head = o.head ?? (o.kind === 'door' ? DOOR_DEFAULTS.head : WINDOW_DEFAULTS.head);
  const sill = o.sill ?? WINDOW_DEFAULTS.sill;
  const edge = o.at - o.width / 2;
  const gapEnd = len - o.at - o.width / 2;
  // Typed values never get refused: the plan slides or trims the opening so it fits, and says so.
  const whole = (m: number) => Math.max(0, Math.floor(m * 100 + 1e-6));
  return (
    <>
      <div className="segmented plan-seg" role="group" aria-label="Kind of opening">
        {(['door', 'window'] as const).map((k) => (
          <button key={k} className="seg" aria-pressed={o.kind === k} onClick={() => p.store.editLayout((l) => updateOpening(l, wi, oi, { kind: k }))}>
            {k === 'door' ? 'Door' : 'Window'}
          </button>
        ))}
      </div>
      <Group title="Size">
        <CmField label="Width" value={o.width} min={10} max={Math.max(10, whole(len))} onCommit={commit((l, v: number) => setOpeningWidthFit(l, wi, oi, v))}
          help="Drag the square ends on the plan to stretch it." />
        {o.kind === 'window' && (
          <CmField label="Sill height" value={sill} min={0} max={Math.max(0, cm(head) - 10)} help="From the floor to the bottom of the window."
            onCommit={commit((l, v: number) => updateOpening(l, wi, oi, { sill: v }))} />
        )}
        <CmField label="Head height" value={head} min={o.kind === 'window' ? cm(sill) + 10 : 10} max={Math.max(10, whole(wallH))}
          help={`From the floor to the top of the ${o.kind}. The wall is ${cm(wallH)} cm high.`}
          onCommit={commit((l, v: number) => updateOpening(l, wi, oi, { head: v }))} />
      </Group>
      <Group title="Where it is on the wall" note={`The wall is ${cm(len)} cm long. Its start is marked S on the plan.`}>
        <CmField label="Gap to the start corner" value={edge} min={0} max={whole(len)} onCommit={commit((l, v: number) => setOpeningStartGap(l, wi, oi, v))} />
        <CmField label="Gap to the end corner" value={gapEnd} min={0} max={whole(len)} onCommit={commit((l, v: number) => setOpeningEndGap(l, wi, oi, v))} />
      </Group>
      {o.kind === 'window' && o.id && <WindowViewsGroup store={p.store} id={o.id} />}
      <div className="plan-inline-actions">
        <button className="btn small" onClick={() => p.onSelect({ type: 'wall', index: wi })}>Select its wall</button>
      </div>
      <Actions onDelete={p.onDelete} what={o.kind} />
    </>
  );
}

/** The way to a window's views out (docs/WINDOW-VIEWS.md "Where to find it"). */
function WindowViewsGroup({ store, id }: { store: Store; id: string }) {
  const count = useWindowViews(id).length;
  useEffect(() => {
    const api = importApiFor(store.provider);
    if (api) refreshWindowViews(api).catch((e) => console.warn('The window views did not load.', e));
  }, [store, id]);
  return (
    <section className="plan-group" data-testid="window-views">
      <h3 className="plan-group-title">View out of the window</h3>
      <p className="plan-note">Take photos out of this window, by day and by night. Inside the room in 3D, you see them through the glass.</p>
      <button className="btn large plan-retake" onClick={() => navigate(windowViewsUrl(id))}>
        <Mountain size={18} aria-hidden="true" /> Photos of the view{count ? ` (${count} of ${VIEWS_PER_WINDOW})` : ''}
      </button>
    </section>
  );
}

// ---------- rooms ----------

function RoomInspector(p: Props & { id: string }) {
  const commit = useCommit(p.store);
  const photoCount = useRoomPhotoCount(p.id);
  const r = p.layout.rooms.find((x) => x.id === p.id);
  if (!r) return null;
  const id = r.id;
  const hueRooms = p.home?.rooms ?? [];
  const matched = !r.hueRoomId ? p.store.hueRoomFor(id) : null;
  const matchedName = matched ? hueRooms.find((h) => h.id === matched)?.name : null;
  const pieces = p.layout.furniture.filter((f) => f.roomId === id);
  const lamps = p.layout.fixtures.filter((f) => f.roomId === id);
  const corner = (l: HomeLayout, i: number) => l.rooms.find((x) => x.id === id)!.polygon[i]!;
  const n = r.polygon.length;
  const side = (i: number) => distance(r.polygon[i]!, r.polygon[(i + 1) % n]!);
  const rect = isRectRoom(r);
  return (
    <>
      <Group title="Room">
        <TextField label="Name" value={r.name} maxLength={LIMITS.name} emptyError="Give the room a name." onCommit={(v) => p.store.editLayout((l) => updateRoom(l, id, { name: v }))} />
        <SelectField<RoomArchetype> label="Type" value={r.archetype} options={ARCHETYPES.map((a) => ({ value: a.id, label: a.label }))}
          onChange={(v) => p.store.editLayout((l) => updateRoom(l, id, { archetype: v }))} />
      </Group>
      <Group title="Size" note={rect ? 'Or tap a size on the plan and type it.' : 'Each side runs from one numbered corner to the next. Or tap a size on the plan.'}>
        {rect ? (
          <>
            <CmField label="Width" value={side(0)} min={1} max={SIZE} help="Corners 1 to 2." onCommit={commit((l, v: number) => setRoomEdgeLength(l, id, 0, v))} />
            <CmField label="Length" value={side(1)} min={1} max={SIZE} help="Corners 2 to 3." onCommit={commit((l, v: number) => setRoomEdgeLength(l, id, 1, v))} />
          </>
        ) : r.polygon.map((_, i) => (
          <CmField key={i} label={`Side ${i + 1} to ${((i + 1) % n) + 1}`} value={side(i)} min={1} max={SIZE}
            onCommit={commit((l, v: number) => setRoomEdgeLength(l, id, i, v))} />
        ))}
        <div className="pf pf-wide plan-readout">
          <span className="pf-label">Area</span>
          <span className="num">{fmtArea(roomArea(r))} m²</span>
        </div>
      </Group>
      {(pieces.length > 0 || lamps.length > 0) && (
        <section className="plan-group">
          <h3 className="plan-group-title">In this room</h3>
          <ul className="plan-list">
            {pieces.map((f) => (
              <li key={f.id}><button className="plan-list-btn" onClick={() => p.onSelect({ type: 'furniture', id: f.id })}>
                <span>{furnitureLabel(f.kind)}</span><span className="num">{cmSize(f)}</span>
              </button></li>
            ))}
            {lamps.map((f) => (
              <li key={f.id}><button className="plan-list-btn" onClick={() => p.onSelect({ type: 'fixture', id: f.id })}>
                <span>{(joinedName(f) ?? (f.hueLightId && p.home?.lights.find((x) => x.id === f.hueLightId)?.name)) || lampKind(f.kind).label}</span><span>Lamp</span>
              </button></li>
            ))}
          </ul>
        </section>
      )}
      {roomPhotosSupported(id) && (
        <section className="plan-group" data-testid="retake-room">
          <h3 className="plan-group-title">Photos</h3>
          <p className="plan-note">See every photo of this room, replace one, or add more. Lumen reads the room again from them. Lamps linked to your lights stay.</p>
          <button className="btn large plan-retake" onClick={() => navigate(photosUrl(id))}>
            <Images size={18} aria-hidden="true" /> See this room's photos{photoCount ? ` (${photoCount})` : ''}
          </button>
          <button className="btn large plan-retake" onClick={() => navigate(retakeUrl(id))}><Camera size={18} aria-hidden="true" /> Take all photos again</button>
        </section>
      )}
      <Group title="Look and lights">
        <SelectField<FloorKind | ''> label="Floor" value={r.floor ?? ''} options={[{ value: '', label: 'Default' }, ...FLOORS.map((f) => ({ value: f.id, label: f.label }))]}
          onChange={(v) => p.store.editLayout((l) => updateRoom(l, id, { floor: v || null }))} />
        <SelectField<string> label="Hue room" value={r.hueRoomId ?? ''} disabled={!p.home}
          options={[{ value: '', label: matchedName ? `By name: ${matchedName}` : 'Not linked' }, ...hueRooms.map((h) => ({ value: h.id, label: h.name }))]}
          help={!p.home ? 'Connect your Hue Bridge in Settings to link rooms.' : 'Scenes for this room go to the Hue room linked here.'}
          onChange={(v) => p.store.editLayout((l) => updateRoom(l, id, { hueRoomId: v || null }))} />
      </Group>
      <details className="plan-group plan-details">
        <summary className="plan-group-title">Exact corners</summary>
        <p className="plan-note">Drag a numbered corner on the plan, or drag a + on a side to add a corner there.</p>
        <ol className="plan-corners">
          {r.polygon.map((pt, i) => (
            <li key={i} className="plan-corner">
              <span className="plan-corner-n num" aria-hidden="true">{i + 1}</span>
              <CmField label={`Corner ${i + 1} x`} value={pt[0]} min={-COORD} max={COORD} stepper={false} onCommit={commit((l, v: number) => moveVertex(l, id, i, [v, corner(l, i)[1]]))} />
              <CmField label={`Corner ${i + 1} y`} value={pt[1]} min={-COORD} max={COORD} stepper={false} onCommit={commit((l, v: number) => moveVertex(l, id, i, [corner(l, i)[0], v]))} />
              <button className="plan-icon-btn" data-danger disabled={r.polygon.length <= 3} aria-label={`Remove corner ${i + 1}`}
                onClick={() => p.store.editLayout((l) => removeVertex(l, id, i))}><Eraser size={16} /></button>
            </li>
          ))}
        </ol>
        <div className="plan-inline-actions">
          <button className="btn small" disabled={r.polygon.length >= LIMITS.roomCorners}
            onClick={() => p.store.editLayout((l) => insertVertex(l, id, r.polygon.length - 1))}><Plus size={16} /> Add a corner</button>
        </div>
      </details>
      <p className="plan-note plan-note-end">Deleting the room keeps its furniture and lamps.</p>
      <Actions onDelete={p.onDelete} what="room" />
    </>
  );
}

/** "Take all photos again" (docs/LAYOUT-IMPORT.md "Retake one room"). */
const retakeUrl = (roomId: string) => `/plan/import?room=${encodeURIComponent(roomId)}`;

const cmSize = (f: { kind: string; size?: [number, number, number] }) => {
  const s = furnitureSize(f);
  return `${cm(s[0])} × ${cm(s[2])} cm`;
};

// ---------- furniture and lamps ----------

function roomName(l: HomeLayout, id: string) {
  return l.rooms.find((r) => r.id === id)?.name ?? 'No room';
}

function FurnitureInspector(p: Props & { id: string }) {
  const commit = useCommit(p.store);
  const f = p.layout.furniture.find((x) => x.id === p.id);
  if (!f) return null;
  const id = f.id;
  const size = furnitureSize(f);
  const cur = (l: HomeLayout) => l.furniture.find((x) => x.id === id)!;
  const sizeOf = (l: HomeLayout) => furnitureSize(cur(l));
  const kinds = FURNITURE_CATALOG.map((c) => ({ value: c.kind, label: c.label }));
  if (!catalogItem(f.kind)) kinds.unshift({ value: f.kind, label: furnitureLabel(f.kind) });
  return (
    <>
      <Group title="Size" note="Or drag the squares on its sides on the plan.">
        <CmField label="Width" value={size[0]} min={1} max={SIZE} onCommit={commit((l, v: number) => { const s = sizeOf(l); return resizeFurniture(l, id, [v, s[1], s[2]]); })} />
        <CmField label="Depth" value={size[2]} min={1} max={SIZE} onCommit={commit((l, v: number) => { const s = sizeOf(l); return resizeFurniture(l, id, [s[0], s[1], v]); })} />
        <CmField label="Height" value={size[1]} min={1} max={SIZE} onCommit={commit((l, v: number) => { const s = sizeOf(l); return resizeFurniture(l, id, [s[0], v, s[2]]); })} />
        <DegField label="Turned" value={f.rotation ?? 0} onCommit={commit((l, v: number) => rotateFurniture(l, id, v))} help="Or drag the round handle on the plan." />
      </Group>
      <Group title="Piece">
        <SelectField label="Kind" value={f.kind} options={kinds} onChange={(v) => p.store.editLayout((l) => setFurnitureKind(l, id, v))}
          help={`In ${roomName(p.layout, f.roomId)}.`} />
      </Group>
      <details className="plan-group plan-details">
        <summary className="plan-group-title">Exact position</summary>
        <p className="plan-note">X and Y are the centre of the piece, from the cross on the plan. Raised is its underside above the floor.</p>
        <div className="plan-fields">
          <CmField label="X" value={f.position[0]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => moveFurniture(l, id, [v, cur(l).position[2]]))} />
          <CmField label="Y" value={f.position[2]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => moveFurniture(l, id, [cur(l).position[0], v]))} />
          <CmField label="Raised" value={f.position[1]} min={0} max={SIZE} onCommit={commit((l, v: number) => setFurnitureElevation(l, id, v))} />
        </div>
      </details>
      <Actions onDelete={p.onDelete} onDuplicate={p.onDuplicate} what="piece" />
    </>
  );
}

/** What a table lamp stands on, as the panel says it. */
function standsOn(l: HomeLayout, f: Fixture) {
  const on = l.furniture.find((x) => x.id === f.standsOn);
  if (on) return furnitureLabel(on.kind);
  return f.position[1] === 0 ? 'the floor' : 'something not on the plan';
}

function FixtureInspector(p: Props & { id: string }) {
  const commit = useCommit(p.store);
  const f = p.layout.fixtures.find((x) => x.id === p.id);
  if (!f) return null;
  const id = f.id;
  const cur = (l: HomeLayout) => l.fixtures.find((x) => x.id === id)!;
  const lights = p.home?.lights ?? [];
  const shownBy = new Map(p.layout.fixtures.filter((x) => x.id !== id).flatMap((x) => bulbsOf(x).map((light) => [light, x.id] as const)));
  const k = lampKind(f.kind);
  const r = resolveFixture(f);
  const uses = (field: FixtureField) => fieldApplies(f.kind, field);
  const len = lengthRange(f.kind);
  const [armsLo, armsHi] = FIXTURE_RANGES.arms;
  const [headsLo, headsHi] = FIXTURE_RANGES.heads;
  const where: Record<FixtureKind, string> = {
    ceiling: 'X and Y are its centre. Height is the ceiling it sits under.',
    pendant: 'X and Y are where it hangs. Height is the bulb above the floor, which sets the drop.',
    chandelier: 'X and Y are where it hangs. Height is its bulbs above the floor, which sets the drop.',
    recessed: 'X and Y are its centre. Height is the ceiling it is set into.',
    spot: 'X and Y are where it is mounted. Height is above the floor.',
    track: 'X and Y are the centre of the rail. Height is the ceiling it hangs from.',
    wall: 'X and Y are the point on the wall face. Height is above the floor.',
    floor_lamp: 'X and Y are where it stands. Height is the floor it stands on, usually 0.',
    table_lamp: 'X and Y are where it stands. Put it on a table and it moves with the table. Typing a height takes it off.',
    strip: 'X and Y are where the strip starts. Height is above the floor.',
    bulb: 'X and Y are where it is. Height is above the floor.',
  };
  return (
    <>
      <Group title="Lamp">
        <LampKindField value={f.kind} onChange={(v) => p.store.editLayout((l) => changeFixtureKind(l, id, v, wallMount))} help={`In ${roomName(p.layout, f.roomId)}.`} />
        <SelectField<string> label="Hue light" value={f.hueLightId ?? ''} disabled={!p.home}
          options={[{ value: '', label: 'Not linked' }, ...lights.map((l) => ({ value: l.id, label: shownBy.has(l.id) ? `${l.name} (moves here)` : l.name }))]}
          help={!p.home ? 'Connect your Hue Bridge in Settings to link lamps.' : 'The real light this lamp shows and controls.'}
          onChange={(v) => p.store.editLayout((l) => linkFixture(l, id, v || null))} />
      </Group>
      <Group title="Position" note={where[f.kind]}>
        {f.kind === 'table_lamp' && <p className="plan-note plan-stands">Stands on: {standsOn(p.layout, f)}</p>}
        <CmField label="X" value={f.position[0]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => moveFixture(l, id, [v, cur(l).position[2]]))} />
        <CmField label="Y" value={f.position[2]} min={-COORD} max={COORD} onCommit={commit((l, v: number) => moveFixture(l, id, [cur(l).position[0], v]))} />
        <CmField label="Height" value={f.position[1]} min={0} max={SIZE} onCommit={commit((l, v: number) => setFixtureHeight(l, id, v))} />
      </Group>
      {(uses('rotation') || uses('tilt') || uses('length') || uses('arms') || uses('heads')) && (
        <Group title={k.label}>
          {len && (
            <CmField label="Length" value={r.length} min={Math.round(len[0] * 100)} max={Math.round(len[1] * 100)}
              onCommit={commit((l, v: number) => setFixtureLength(l, id, v))} />
          )}
          {uses('rotation') && (
            <DegField label="Rotation" value={r.rotation} onCommit={commit((l, v: number) => setFixtureRotation(l, id, v))}
              help={f.kind === 'wall' ? 'The way it faces into the room.' : f.kind === 'strip' || f.kind === 'track' ? 'The way the line runs, 0° is to the right.' : 'The way it is aimed.'} />
          )}
          {uses('tilt') && (
            <DegField label="Tilt" value={r.tilt} min={FIXTURE_RANGES.tilt[0]} max={FIXTURE_RANGES.tilt[1]}
              onCommit={commit((l, v: number) => setFixtureTilt(l, id, v))} help="Down from level. 90° points straight down." />
          )}
          {uses('heads') && (
            <IntField label="Heads" value={r.heads} min={headsLo} max={headsHi} onCommit={commit((l, v: number) => setFixtureHeads(l, id, v))} />
          )}
          {uses('arms') && (
            <IntField label="Arms" value={r.arms} min={armsLo} max={armsHi} onCommit={commit((l, v: number) => setFixtureArms(l, id, v))} />
          )}
        </Group>
      )}
      {carriesShade(f.kind) && <ShadeSection store={p.store} id={id} shade={r.shade} />}
      <p className="plan-note plan-note-end">Deleting a lamp only takes it off the plan. The Hue light stays on your bridge.</p>
      <Actions onDelete={p.onDelete} onDuplicate={p.onDuplicate} what="lamp" />
    </>
  );
}

/** The lamp's type, grouped as the Lamp tool groups them. */
function LampKindField({ value, onChange, help }: { value: FixtureKind; onChange: (v: FixtureKind) => void; help?: string }) {
  const fid = useId();
  return (
    <div className="pf pf-wide">
      <label className="pf-label" htmlFor={fid}>Type</label>
      <select id={fid} className="select pf-select" value={value} onChange={(e) => onChange(e.target.value as FixtureKind)}
        aria-describedby={help ? `${fid}-help` : undefined}>
        {LAMP_GROUPS.map((g) => (
          <optgroup key={g.id} label={g.label}>
            {LAMP_KINDS.filter((k) => k.group === g.id).map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </optgroup>
        ))}
      </select>
      {help && <p className="pf-help" id={`${fid}-help`}>{help}</p>}
    </div>
  );
}

/** A lamp's shade: add one, change its style, colour and size, or take it off. */
function ShadeSection({ store, id, shade }: { store: Store; id: string; shade: Shade | null }) {
  const commit = useCommit(store);
  const colorId = useId();
  const focus = useRef(0);
  const [dLo, dHi] = FIXTURE_RANGES.shadeDiameter;
  const [hLo, hHi] = FIXTURE_RANGES.shadeHeight;
  return (
    <section className="plan-group plan-shade" aria-labelledby={`${colorId}-h`}>
      <h3 className="plan-group-title" id={`${colorId}-h`}>Shade</h3>
      {!shade ? (
        <>
          <p className="plan-note">No shade: the bulb shows bare.</p>
          <div className="plan-inline-actions">
            <button className="btn small" onClick={() => store.editLayout((l) => addShade(l, id))}><Plus size={16} /> Add shade</button>
          </div>
        </>
      ) : (
        <>
          <div className="plan-fields">
            <SelectField<ShadeStyle> label="Style" value={shade.style} options={SHADE_STYLES.map((s) => ({ value: s.id, label: s.label }))}
              onChange={(v) => store.editLayout((l) => updateShade(l, id, { style: v }))} />
            <div className="pf pf-wide">
              <label className="pf-label" htmlFor={colorId}>Colour</label>
              <div className="plan-color">
                <input id={colorId} type="color" className="plan-color-input" value={shade.color}
                  onFocus={() => { focus.current++; }}
                  onChange={(e) => {
                    const v = e.target.value.toLowerCase();
                    if (/^#[0-9a-f]{6}$/.test(v)) store.editLayout((l) => updateShade(l, id, { color: v }), { coalesceKey: `shade-color-${id}-${focus.current}` });
                  }} />
                <span className="num plan-color-hex">{shade.color}</span>
              </div>
            </div>
            <CmField label="Diameter" value={shade.diameter} min={Math.round(dLo * 100)} max={Math.round(dHi * 100)}
              onCommit={commit((l, v: number) => updateShade(l, id, { diameter: v }))} />
            <CmField label="Shade height" value={shade.height} min={Math.round(hLo * 100)} max={Math.round(hHi * 100)}
              onCommit={commit((l, v: number) => updateShade(l, id, { height: v }))} />
          </div>
          <div className="plan-inline-actions">
            <button className="btn small" onClick={() => store.editLayout((l) => removeShade(l, id))}><Eraser size={16} /> Remove shade</button>
          </div>
        </>
      )}
    </section>
  );
}

// ---------- tool panels ----------

/** While drawing or adding a door or window: what to do, the tool's own settings, and a way out. Nothing else. */
function ToolPanel(p: Props) {
  const touch = useTouch();
  const t = p.tool;
  return (
    <>
      <p className="plan-tool-help">{toolHelpText(t, touch)}</p>
      {(t === 'door' || t === 'window') && (
        <div className="plan-fields plan-tool-fields">
          <CmField label={`Width of the new ${t}`} value={t === 'door' ? p.options.doorWidth : p.options.windowWidth} min={10} max={SIZE}
            onCommit={(v) => p.onOptions(t === 'door' ? { doorWidth: v } : { windowWidth: v })} />
        </div>
      )}
      {t === 'room' && (
        <label className="plan-check">
          <input type="checkbox" checked={p.options.roomWalls} onChange={(e) => p.onOptions({ roomWalls: e.target.checked })} />
          <span>Put walls round the new room (only where there are none yet)</span>
        </label>
      )}
      <div className="plan-inline-actions">
        <button className="btn" onClick={p.onCancelTool}>Cancel</button>
      </div>
    </>
  );
}

function FurniturePicker(p: Props) {
  const touch = useTouch();
  const items = FURNITURE_CATALOG.filter((c) => c.category === p.category);
  return (
    <>
      <p className="plan-tool-help">{toolHelpText('furniture', touch)}</p>
      <div className="plan-cats" role="group" aria-label="Furniture categories">
        {FURNITURE_CATEGORIES.map((c) => (
          <button key={c.id} className="chip plan-cat" aria-pressed={p.category === c.id} onClick={() => p.onCategory(c.id)}>{c.label}</button>
        ))}
      </div>
      <div className="plan-catalog" role="group" aria-label="Furniture">
        {items.map((c) => (
          <button key={c.kind} className="plan-cat-item" aria-pressed={p.options.furnitureKind === c.kind} onClick={() => p.onOptions({ furnitureKind: c.kind })}>
            <span className="plan-cat-shape" aria-hidden="true"
              style={{ width: `${Math.max(14, Math.min(44, (c.size[0] / 2.4) * 44))}px`, height: `${Math.max(8, Math.min(30, (c.size[2] / 2.4) * 44))}px` }} />
            <span className="plan-cat-name">{c.label}</span>
            <span className="plan-cat-size num">{cm(c.size[0])} × {cm(c.size[2])}</span>
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * The Lamp tool (docs/LAYOUT-EDITOR.md "Your lamps"): your own lamps first, one of them picked already, then the
 * shapes a lamp can have.
 */
function LampPicker(p: Props) {
  const unplaced = p.home ? unplacedLights(p.layout, p.home) : [];
  const rooms = new Map((p.home?.rooms ?? []).map((r) => [r.id, r.name]));
  const kind = p.options.lampKind;
  const picked = unplaced.find((l) => l.id === p.options.lampLight);
  const touch = useTouch();
  const click = touch ? 'Tap' : 'Click';
  const line = kind === 'strip' || kind === 'track';
  const table = kind === 'table_lamp';
  const where = kind === 'wall' ? `${click} near the wall where` : line ? `Drag on the plan along where` : table ? `${click} the table where` : `${click} the plan where`;
  return (
    <>
      <section className="plan-group plan-your-lamps" aria-labelledby="plan-yours-h">
        <h3 className="plan-group-title" id="plan-yours-h">Your lamps {unplaced.length > 0 && <span className="plan-count num">{unplaced.length}</span>}</h3>
        {!p.home ? <p className="plan-note">Connect your Hue Bridge in Settings to place your real lights.</p>
          : unplaced.length === 0 ? <p className="plan-note">Every lamp is on the plan.</p> : (
          <>
            <p className="plan-tool-help">{picked ? <>{where} <strong>{picked.name}</strong> {table ? 'stands' : 'is'}.</> : `${click} a lamp’s name, then the plan where it is.`}</p>
            <ul className="plan-list" aria-label="Your lamps">
              {unplaced.map((l) => (
                <li key={l.id}>
                  <button className="plan-list-btn" aria-pressed={p.options.lampLight === l.id}
                    onClick={() => p.onOptions(p.options.lampLight === l.id
                      ? { lampLight: null }
                      : { lampLight: l.id, lampKind: fixtureKindForArchetype(l.archetype) })}>
                    <Lightbulb size={16} aria-hidden="true" />
                    <span>{l.name}</span>
                    <span>{rooms.get(l.roomId ?? '') ?? 'No room'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {p.home && <ScanButton />}
      </section>
      <section className="plan-group" aria-labelledby="plan-shapes-h">
        <h3 className="plan-group-title" id="plan-shapes-h">Lamp shapes</h3>
        <p className={unplaced.length ? 'plan-note' : 'plan-tool-help'}>{unplaced.length ? 'Lumen picks the shape for you. Change it here if it looks different.'
          : `Pick a shape, then ${kind === 'wall' ? `${click.toLowerCase()} near a wall: it goes on the nearest wall, facing into the room.`
            : line ? `drag on the plan from where it starts to where it ends. A ${click.toLowerCase()} places ${cm(lampKind(kind).defaults.length ?? 1)} cm.`
            : `${click.toLowerCase()} the plan where it is.`}`}</p>
        <div className="plan-lamp-picker" role="group" aria-label="Type of lamp">
          {LAMP_GROUPS.map((g) => (
            <section key={g.id} className="plan-lamp-group" aria-label={g.label}>
              <h3 className="plan-group-title">{g.label}</h3>
              <div className="plan-lamp-grid">
                {LAMP_KINDS.filter((k) => k.group === g.id).map((k) => (
                  <button key={k.kind} className="plan-lamp-item" aria-pressed={kind === k.kind} data-kind={k.kind}
                    onClick={() => p.onOptions({ lampKind: k.kind })}>
                    <LampIcon kind={k.kind} />
                    <span>{k.label}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </section>
    </>
  );
}

// ---------- nothing selected ----------

function Overview(p: Props) {
  const l = p.layout;
  const touch = useTouch();
  const named = (ref: ElementRef): string => (ref.type === 'wall' ? `Wall ${ref.index + 1}` : nameOf(l, ref, p.home?.lights));
  return (
    <>
      {p.warnings.length > 0 && (
        <section className="plan-group" aria-labelledby="plan-warn-h">
          <h3 className="plan-group-title" id="plan-warn-h">To check <span className="plan-count num">{p.warnings.length}</span></h3>
          <ul className="plan-list plan-warnings">
            {p.warnings.map((w, i) => (
              <li key={i}>
                <button className="plan-list-btn" onClick={() => p.onSelect(w.ref)}>
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>{named(w.ref)}</span>
                  <span>{w.message}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Group title="Home">
        <TextField label="Name" value={l.name} emptyError="Give your home a name." onCommit={(v) => p.store.editLayout((x) => renameLayout(x, v))} />
      </Group>
      {/* North only matters once there are walls (and windows) to face a way. */}
      {l.walls.length > 0 && <section className="plan-group" aria-labelledby="plan-north-h">
        <h3 className="plan-group-title" id="plan-north-h">Which way is north</h3>
        {l.site ? (
          <>
            <p className="plan-note">This tells Lumen which windows the sun shines into. Turn the compass on the plan until N points north.</p>
            <div className="plan-fields">
              <NorthField label="North" value={l.site.northDeg} onCommit={(v, o) => { p.store.editLayout((x) => setNorth(x, v), o); p.store.confirmNorth(); }} help="0° means north is at the top." />
            </div>
          </>
        ) : (
          <>
            <p className="plan-note">Set where the home is first. Then north can be set here, so the sun comes in through the right windows.</p>
            <button className="btn small" onClick={() => navigate('/settings/sun')}>Set the location in Settings</button>
          </>
        )}
      </section>}
      {l.rooms.length > 0 && (
        <section className="plan-group">
          <h3 className="plan-group-title">Rooms</h3>
          <ul className="plan-list">
            {l.rooms.map((r) => (
              <li key={r.id}>
                <button className="plan-list-btn" onClick={() => p.onSelect({ type: 'room', id: r.id })}>
                  <span>{r.name}</span><span className="num">{fmtArea(roomArea(r))} m²</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {l.furniture.length > 0 && (
        <details className="plan-group plan-details">
          <summary className="plan-group-title">Furniture <span className="plan-count num">{l.furniture.length}</span></summary>
          <ul className="plan-list">
            {l.furniture.map((f) => (
              <li key={f.id}>
                <button className="plan-list-btn" onClick={() => p.onSelect({ type: 'furniture', id: f.id })}>
                  <span>{furnitureLabel(f.kind)}</span><span>{roomName(l, f.roomId)}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {l.fixtures.length > 0 && (
        <details className="plan-group plan-details">
          <summary className="plan-group-title">Lamps <span className="plan-count num">{l.fixtures.length}</span></summary>
          <ul className="plan-list">
            {l.fixtures.map((f) => (
              <li key={f.id}>
                <button className="plan-list-btn" onClick={() => p.onSelect({ type: 'fixture', id: f.id })}>
                  <span>{(joinedName(f) ?? (f.hueLightId && p.home?.lights.find((x) => x.id === f.hueLightId)?.name)) || lampKind(f.kind).label}</span>
                  <span>{roomName(l, f.roomId)}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {/* Not while a tool is in use: the phone's sheet stays short so the canvas keeps room to draw. */}
      {p.tool === 'select' && (
        <section className="plan-group">
          <h3 className="plan-group-title">Your own floor plan</h3>
          <p className="plan-note">Add a picture of your plan. Lumen draws the walls and rooms, or you trace them.</p>
          <OwnPlanControls store={p.store} compact />
        </section>
      )}
      <section className="plan-group">
        <h3 className="plan-group-title">Start over</h3>
        <p className="plan-note">Both can be undone.</p>
        <div className="plan-start">
          <button className="btn" onClick={() => p.onConfirm('empty')}><Eraser size={16} /> Start from an empty plan</button>
          <button className="btn" onClick={() => p.onConfirm('sample')}><HomeIcon size={16} /> Restore the sample home</button>
        </div>
      </section>
      <LayerRows {...p} />
      {!touch && <section className="plan-group plan-keys" aria-label="Keyboard shortcuts">
        <h3 className="plan-group-title">Keys</h3>
        <dl>
          <dt>Arrows</dt><dd>Move 1 cm (Shift: 10 cm)</dd>
          <dt>Delete</dt><dd>Delete the selection</dd>
          <dt>⌘ D</dt><dd>Duplicate</dd>
          <dt>⌘ Z / ⇧⌘ Z</dt><dd>Undo / redo</dd>
          <dt>Esc</dt><dd>Finish drawing, clear the selection</dd>
        </dl>
        {p.onShowKeys && <button className="btn small ghost plan-keys-all" onClick={p.onShowKeys}>All the keys <kbd>?</kbd></button>}
      </section>}
    </>
  );
}
