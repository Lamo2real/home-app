import { Camera, Check, CircleAlert, Images, Lamp, RotateCcw, Ruler, Sofa, Undo2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FixtureKind, HomeLayout } from '../../../../shared/contract';
import { FURNITURE_CATALOG, LAMP_KINDS } from '../../lib/catalog';
import { LIMITS } from '../../lib/layout-edit';
import { itemLabel, itemSummary, patchItem, reviewItems, roomFlags, type ReviewItem } from '../../lib/import-merge';
import type { ProposedFurniture, ProposedLamp, RoomMissingPhoto, RoomPhotos } from '../../lib/layoutImport';
import {
  applyCornerAngle, applyFeature, applyWallLength, checkItems, checkText, degText, metresText, openingRefs, shiftReviewItems, type CheckEdit, type CheckItem,
  type OpeningRef,
} from '../../lib/room-check';
import { confidenceWords, photosUrl, roomPhotosSupported } from '../../lib/room-photos';
import { playSound } from '../../lib/sound';
import { navigate, useAppStore } from '../context';
import { ConfirmDialog } from '../settings/ConfirmDialog';
import { CmField, DegField } from '../plan/fields';
import { MiniPlan } from './MiniPlan';
import { TakePhotoButton, type Keeper } from './RoomPhoneDialog';
import type { RoomJob } from './TourStep';

const cm = (m: number) => m / 100;

/** Said when an accepted wall, corner or opening could not be changed (the editor refused it). */
const CANT_CHANGE_TEXT = 'Lumen could not change that wall. Change it in the Plan.';

/**
 * Step 4 (docs/LAYOUT-IMPORT.md): the furniture and lamps Lumen saw, one room at a time. Everything
 * starts accepted; tap an item to fix it, remove what is wrong, then add the room to the home.
 * Above them (docs/ROOM-PHOTOS.md "Review additions"): how sure Lumen is, the photos it still needs ("To make
 * this exact, take these photos:", then Read the room again) and its wall checks ("Use 3.42 m" / "Keep 3.30 m").
 * "Back to the photos" (docs/LAYOUT-IMPORT.md "Look back, choose, save") opens the tour again on this room.
 */
/**
 * What the owner did on this step, kept by the page while the step is away ("Back to the photos"), so coming back
 * shows it as it was: their edits per room, the wall checks answered and the photos taken for Lumen's asks.
 */
export type ReviewMemo = {
  edited: Record<string, ReviewItem[]>;
  hidden: Set<string>;
  used: { key: string; roomId: string; text: string; items: ReviewItem[] }[];
  took: Set<string>;
};
export const newReviewMemo = (): ReviewMemo => ({ edited: {}, hidden: new Set(), used: [], took: new Set() });

export function ReviewStep(p: {
  layout: HomeLayout;
  jobs: Record<string, RoomJob>;
  /** Adds the room's items; `replace`: the owner said yes to "Replace the furniture in …?". */
  onApply: (roomId: string, items: ReviewItem[], replace: boolean) => void;
  /** True when adding this room's items replaces what is there (asks first). */
  needsReplace?: (roomId: string) => boolean;
  /** Starts a new read of a room with the photos it kept. */
  onRetry: (roomId: string, photoIds: string[]) => void;
  onDone: () => void;
  /** A message about the last room added (some things could not be added). */
  notice?: string | null;
  /** Takes the extra photos Lumen asks for (null: the demo). */
  keeper?: Keeper | null;
  /** The layout openings a room's read was sent, when the page knows them (else taken when its review first shows). */
  openingRefs?: (roomId: string) => OpeningRef[] | undefined;
  /** The room to show first (back from "Back to the photos"). */
  startRoom?: string | null;
  /** "Back to the photos": the tour again on this room, with every photo it has (none: the tour is not here). */
  onBackToPhotos?: (roomId: string) => void;
  /** Where this step keeps what the owner did while it is away. */
  memo?: ReviewMemo;
}) {
  const store = useAppStore();
  // Every room that was sent to be read, in plan order. A room being read again stays in its place.
  const roomIds = useMemo(() => p.layout.rooms.map((r) => r.id).filter((id) => p.jobs[id]), [p.layout.rooms, p.jobs]);
  const [ri, setRi] = useState(() => Math.max(0, p.startRoom ? roomIds.indexOf(p.startRoom) : 0));
  // The owner's edits, per room; a room read again starts from its new result.
  const [edited, setItems] = useState<Record<string, ReviewItem[]>>(() => p.memo?.edited ?? {});
  const itemsOf = (id: string): ReviewItem[] => {
    const j = p.jobs[id];
    return edited[id] ?? (j?.status === 'done' ? reviewItems(j.result) : []);
  };
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ roomId: string; items: ReviewItem[] } | null>(null);
  // Wall checks answered ("Keep" hides, "Use" shows what changed with Undo), and asks answered, per room read.
  const [hidden, setHidden] = useState<Set<string>>(() => p.memo?.hidden ?? new Set());
  const [used, setUsed] = useState<ReviewMemo['used']>(() => p.memo?.used ?? []);
  const [took, setTook] = useState<Set<string>>(() => p.memo?.took ?? new Set());
  const { memo } = p;
  useEffect(() => { if (memo) Object.assign(memo, { edited, hidden, used, took }); }, [memo, edited, hidden, used, took]);
  const [checkError, setCheckError] = useState<string | null>(null);
  const refsSeen = useRef(new Map<string, OpeningRef[]>());
  const uid = useId();

  const roomId = roomIds[ri];
  const room = p.layout.rooms.find((r) => r.id === roomId);
  const job = roomId ? p.jobs[roomId] : undefined;
  if (!roomId || !room || !job) return null;
  const list = itemsOf(roomId);
  const accepted = list.filter((i) => i.accepted).length;

  const next = () => {
    setOpen(null);
    setCheckError(null);
    if (ri + 1 < roomIds.length) setRi(ri + 1); else p.onDone();
  };
  const set = (key: string, fn: (it: ReviewItem) => ReviewItem) =>
    setItems((m) => ({ ...m, [roomId]: (m[roomId] ?? itemsOf(roomId)).map((it) => (it.key === key ? fn(it) : it)) }));
  const add = (all: boolean) => {
    const use = all ? list.map((i) => ({ ...i, accepted: true })) : list;
    if (p.needsReplace?.(roomId)) { setConfirm({ roomId, items: use }); return; }
    p.onApply(roomId, use, false);
    next();
  };
  const readAgain = () => {
    setItems(({ [roomId]: _old, ...rest }) => rest);
    setCheckError(null);
    p.onRetry(roomId, job.status === 'failed' ? job.photoIds : []);
  };

  const backToPhotos = p.onBackToPhotos && (
    <button className="btn large imp-back-photos" onClick={() => p.onBackToPhotos!(roomId)}><Camera size={18} aria-hidden="true" /> Back to the photos</button>
  );
  const head = (
    <>
      <p className="imp-tour-count" role="status"><strong>{room.name}</strong> {ri + 1} of {roomIds.length} rooms</p>
      {p.notice && <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> {p.notice}</p>}
    </>
  );

  if (job.status === 'running') {
    return (
      <div className="imp-review">
        {head}
        <div className="imp-progress" role="status">
          <div className="imp-progress-bar" aria-hidden="true"><span /></div>
          <strong>Lumen is looking at your photos again</strong>
          <p>This takes about 20 to 60 seconds.</p>
        </div>
      </div>
    );
  }

  if (job.status === 'failed') {
    return (
      <div className="imp-review">
        {head}
        <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> {job.error}</p>
        <p className="imp-help">{job.canRetry ? 'Try again, or add this room\'s furniture and lamps in the Plan.' : 'You can add this room\'s furniture and lamps in the Plan.'}</p>
        <div className="imp-actions">
          {job.canRetry && (
            <button className="btn primary large" onClick={readAgain}>
              <RotateCcw size={18} aria-hidden="true" /> Try again
            </button>
          )}
          <button className={job.canRetry ? 'btn large' : 'btn primary large'} onClick={next}>Next</button>
          {backToPhotos}
        </div>
      </div>
    );
  }

  if (job.status !== 'done') return null;
  const result = job.result;
  const readKey = `${roomId}:${job.jobId ?? ''}`;
  const check = result.check;
  const sure = confidenceWords(check?.confidence);
  const asks = check?.missing ?? [];
  const tookHere = asks.filter((m) => took.has(`${readKey}:${m.id}`));
  if (!refsSeen.current.has(readKey)) refsSeen.current.set(readKey, p.openingRefs?.(roomId) ?? openingRefs(p.layout, roomId));
  const refs = refsSeen.current.get(readKey);
  const cards = checkItems(p.layout, roomId, check, refs, result.flags).filter((it) => !hidden.has(`${readKey}:${it.key}`));
  const usedHere = used.filter((u) => u.roomId === roomId);
  const corners = room.polygon.length;

  /** "Use": one undo step through the editor's own ops; the review's furniture moves with a wall that moved. */
  const use = (it: CheckItem) => {
    const before = store.get().layout.rooms.find((r) => r.id === roomId);
    let edit: CheckEdit = { layout: store.get().layout, ok: false };
    const changed = store.editLayout((l) => {
      edit = it.type === 'wall' ? applyWallLength(l, roomId, it.wall, it.suggestM)
        : it.type === 'corner' ? applyCornerAngle(l, roomId, it.corner, it.suggestDeg)
          : it.type === 'feature' ? applyFeature(l, roomId, it.feature, refs) : { layout: l, ok: false };
      return edit.ok ? edit.layout : l;
    });
    if (!changed || !edit.ok) { setCheckError(CANT_CHANGE_TEXT); playSound('error'); return; }
    setCheckError(null);
    const after = store.get().layout.rooms.find((r) => r.id === roomId);
    const prev = itemsOf(roomId);
    if (before && after) setItems((m) => ({ ...m, [roomId]: shiftReviewItems(prev, before, after) }));
    const text = it.type === 'wall' ? `The wall is now ${metresText(it.suggestM)}.`
      : it.type === 'corner' ? `Corner ${it.corner + 1} is now ${degText(it.suggestDeg)}.`
        : it.type === 'feature' ? (it.mode === 'add' ? `The ${it.feature.kind} is in.` : `The ${it.feature.kind === 'door' ? 'door' : 'window'} is moved.`) : '';
    setUsed((u) => [...u, { key: `${readKey}:${it.key}`, roomId, text, items: prev }]);
    setHidden((h) => new Set(h).add(`${readKey}:${it.key}`));
    playSound('success');
  };
  const undoUse = (key: string) => {
    const u = used[used.length - 1];
    if (!u || u.key !== key) return;
    store.undoLayout();
    setItems((m) => ({ ...m, [u.roomId]: u.items }));
    setUsed((all) => all.filter((x) => x.key !== key));
    setHidden((h) => { const n = new Set(h); n.delete(key); return n; });
  };
  const keep = (it: CheckItem) => setHidden((h) => new Set(h).add(`${readKey}:${it.key}`));
  const markOf = (it: CheckItem) => (it.type === 'corner' || it.type === 'corner_unsure' ? { corner: it.corner } : { wall: it.type === 'feature' ? it.feature.wall : it.wall });
  const buttons = (it: CheckItem) => {
    switch (it.type) {
      case 'wall': return [`Use ${metresText(it.suggestM)}`, `Keep ${metresText(it.planM)}`];
      case 'corner': return [`Use ${degText(it.suggestDeg)}`, `Keep ${degText(it.planDeg)}`];
      case 'feature': return it.mode === 'niche' ? null : [it.mode === 'add' ? 'Add it' : 'Move it', 'No'];
      default: return null;
    }
  };
  const askLabel = (m: RoomMissingPhoto) => (m.wall !== null ? `Plan of the ${room.name}. Wall ${m.wall + 1} is marked.` : m.corner !== null ? `Plan of the ${room.name}. Corner ${m.corner + 1} is marked.` : `Plan of the ${room.name}.`);
  const onTook = (m: RoomMissingPhoto) => (_rp: RoomPhotos) => setTook((t) => new Set(t).add(`${readKey}:${m.id}`));

  const furniture = list.filter((i): i is Extract<ReviewItem, { type: 'furniture' }> => i.type === 'furniture');
  const lamps = list.filter((i): i is Extract<ReviewItem, { type: 'lamp' }> => i.type === 'lamp');
  return (
    <div className="imp-review">
      {head}
      {sure && <p className="rp-sure" data-testid="room-sure">{sure}</p>}
      {asks.length > 0 && (
        <section className="rp-asks" aria-labelledby={`${uid}-asks`} data-testid="missing-photos">
          <h2 className="rp-asks-title" id={`${uid}-asks`}>To make this exact, take these photos:</h2>
          <ol className="rp-ask-list">
            {asks.map((m) => {
              const done = took.has(`${readKey}:${m.id}`);
              return (
                <li key={m.id} className="rp-ask" data-done={done || undefined}>
                  <MiniPlan layout={p.layout} room={room} mark={{ wall: m.wall, corner: m.corner }} label={askLabel(m)} />
                  <div className="rp-ask-say">
                    <p>{m.text}</p>
                    {done
                      ? <p className="rp-ask-done" role="status"><Check size={16} aria-hidden="true" /> You took this one</p>
                      : p.keeper && <TakePhotoButton keeper={p.keeper} layout={p.layout} room={room} goal={{ kind: 'asks', asks: [m] }} label="Take this photo"
                        className="btn primary large" onKept={onTook(m)} onError={(t) => setCheckError(t)} />}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="imp-actions">
            <button className={tookHere.length ? 'btn primary large' : 'btn large'} onClick={readAgain}>
              <RotateCcw size={18} aria-hidden="true" /> Read the room again
            </button>
            {roomPhotosSupported(roomId) && <button className="btn ghost large" onClick={() => navigate(photosUrl(roomId))}><Images size={18} aria-hidden="true" /> See all photos of this room</button>}
          </div>
        </section>
      )}
      {(cards.length > 0 || usedHere.length > 0) && (
        <section className="rp-checks" aria-labelledby={`${uid}-checks`} data-testid="wall-checks">
          <h2 className="rp-asks-title" id={`${uid}-checks`}><Ruler size={18} aria-hidden="true" /> Check the walls</h2>
          <ul className="rp-check-list">
            {cards.map((it) => {
              const b = buttons(it);
              return (
                <li key={it.key} className="rp-check" data-testid="wall-check">
                  <MiniPlan layout={p.layout} room={room} mark={markOf(it)} label={`Plan of the ${room.name} with the part Lumen checked marked.`} />
                  <div className="rp-ask-say">
                    <p>{checkText(it, corners)}</p>
                    {b && (
                      <div className="imp-actions">
                        <button className="btn primary large" onClick={() => use(it)}>{b[0]}</button>
                        <button className="btn large" onClick={() => keep(it)}>{b[1]}</button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
            {usedHere.map((u) => (
              <li key={u.key} className="rp-check rp-check-used" role="status">
                <p><Check size={16} aria-hidden="true" /> {u.text}</p>
                {/* Undo takes back the newest layout change, so only the newest "Use" can be undone here. */}
                {u.key === used[used.length - 1]?.key && <button className="btn large" onClick={() => undoUse(u.key)}><Undo2 size={18} aria-hidden="true" /> Undo</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {checkError && <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> {checkError}</p>}
      <div className="imp-tour-body">
        <MiniPlan
          layout={p.layout} room={room} label={`Plan of the ${room.name} with what Lumen found`}
          furniture={furniture.map((i) => ({
            key: i.key, on: i.accepted, selected: open === i.key,
            f: { position: [cm(i.item.position[0]), cm(i.item.position[1]), cm(i.item.position[2])], rotation: i.item.rotation ?? 0, size: [cm(i.item.sizeCm[0]), cm(i.item.sizeCm[1]), cm(i.item.sizeCm[2])] },
          }))}
          lamps={lamps.map((i) => ({ key: i.key, on: i.accepted, selected: open === i.key, at: [cm(i.item.position[0]), cm(i.item.position[2])] }))}
        />
        <div className="imp-tour-side">
          {result.notes && <p className="imp-help">{result.notes}</p>}
          {roomFlags(result).map((f, i) => <p key={i} className="notice info"><CircleAlert size={16} aria-hidden="true" /> {f.message}</p>)}
          {!list.length && <p className="imp-help">Lumen did not see any furniture or lamps here. You can add them in the Plan.</p>}
          <ul className="imp-items" aria-label={`What Lumen found in the ${room.name}`}>
            {list.map((it) => {
              const name = itemLabel(it);
              const isOpen = open === it.key;
              return (
                <li key={it.key} data-off={!it.accepted || undefined}>
                  <div className="imp-item-row">
                    <button className="imp-item" aria-expanded={isOpen} aria-controls={`${uid}-${it.key}`} onClick={() => setOpen(isOpen ? null : it.key)}>
                      {it.type === 'furniture' ? <Sofa size={18} aria-hidden="true" /> : <Lamp size={18} aria-hidden="true" />}
                      <span className="imp-item-text"><span className="imp-item-name">{name}</span><span className="imp-item-sum">{itemSummary(it)}</span></span>
                    </button>
                    <button className="btn imp-toggle" onClick={() => set(it.key, (x) => ({ ...x, accepted: !x.accepted }))} aria-label={it.accepted ? `Remove ${name}` : `Put ${name} back`}>
                      {it.accepted ? 'Remove' : 'Put back'}
                    </button>
                  </div>
                  {it.flags.map((f, i) => <p key={i} className="imp-flag"><CircleAlert size={14} aria-hidden="true" /> {f.message}</p>)}
                  {isOpen && <ItemFields id={`${uid}-${it.key}`} it={it} onPatch={(patch) => set(it.key, (x) => patchItem(x, patch))} />}
                </li>
              );
            })}
          </ul>
          <div className="imp-actions">
            {list.length > 0 && <button className="btn primary large" onClick={() => add(true)}>Accept all</button>}
            {list.length > 0 && accepted < list.length && accepted > 0 && (
              <button className="btn large" onClick={() => add(false)}>Add {accepted} to my home</button>
            )}
            <button className="btn ghost large" onClick={next}>{list.length ? 'Skip this room' : 'Next'}</button>
            {backToPhotos}
          </div>
        </div>
      </div>
      {confirm && (
        <ConfirmDialog title={`Replace the furniture in ${room.name}?`} confirmLabel="Yes, replace it" cancelLabel="Keep what I have"
          onConfirm={() => { const c = confirm; setConfirm(null); p.onApply(c.roomId, c.items, true); next(); }} onCancel={() => setConfirm(null)}>
          <p>The furniture there now goes, and what you picked goes in. Lamps linked to your lights stay. You can undo it.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Sizes and heights the review accepts: the Plan editor's own ranges, in cm. */
const SIZE_CM = LIMITS.size * 100;

/**
 * "Tap to fix": the kind and exact sizes, in cm. The same fields as the Plan, with the same ranges, so a
 * size that does not fit is refused with the allowed range and the error sound, never silently changed.
 */
function ItemFields({ id, it, onPatch }: { id: string; it: ReviewItem; onPatch: (p: Partial<ProposedFurniture> | Partial<ProposedLamp>) => void }) {
  const toCm = (metres: number) => Math.round(metres * 100);
  if (it.type === 'furniture') {
    const f = it.item;
    const [w, h, d] = f.sizeCm;
    return (
      <div className="imp-fields" id={id}>
        <label className="imp-field">
          <span>What it is</span>
          <select className="select imp-select" value={f.kind} onChange={(e) => onPatch({ kind: e.target.value })}>
            {FURNITURE_CATALOG.map((c) => <option key={c.kind} value={c.kind}>{c.label}</option>)}
          </select>
        </label>
        <CmField label="Width" value={cm(w)} min={1} max={SIZE_CM} onCommit={(v) => onPatch({ sizeCm: [toCm(v), h, d] })} />
        <CmField label="Depth" value={cm(d)} min={1} max={SIZE_CM} onCommit={(v) => onPatch({ sizeCm: [w, h, toCm(v)] })} />
        <CmField label="Height" value={cm(h)} min={1} max={SIZE_CM} onCommit={(v) => onPatch({ sizeCm: [w, toCm(v), d] })} />
        <CmField label="Off the floor" value={cm(f.position[1])} min={0} max={SIZE_CM}
          onCommit={(v) => onPatch({ position: [f.position[0], toCm(v), f.position[2]] })} />
        <DegField label="Turned" value={f.rotation ?? 0} onCommit={(v) => onPatch({ rotation: v })} />
      </div>
    );
  }
  const l = it.item;
  return (
    <div className="imp-fields" id={id}>
      <label className="imp-field">
        <span>What it is</span>
        <select className="select imp-select" value={l.kind} onChange={(e) => onPatch({ kind: e.target.value as FixtureKind })}>
          {LAMP_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
        </select>
      </label>
      <CmField label="Height" value={cm(l.position[1])} min={0} max={SIZE_CM}
        onCommit={(v) => onPatch({ position: [l.position[0], toCm(v), l.position[2]] })} />
    </div>
  );
}
