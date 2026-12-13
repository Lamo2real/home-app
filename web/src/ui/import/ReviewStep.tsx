import { CircleAlert, Lamp, RotateCcw, Sofa } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { FixtureKind, HomeLayout } from '../../../../shared/contract';
import { FURNITURE_CATALOG, LAMP_KINDS } from '../../lib/catalog';
import { LIMITS } from '../../lib/layout-edit';
import { itemLabel, itemSummary, patchItem, reviewItems, roomFlags, type ReviewItem } from '../../lib/import-merge';
import type { ProposedFurniture, ProposedLamp } from '../../lib/layoutImport';
import { CmField, DegField } from '../plan/fields';
import { MiniPlan } from './MiniPlan';
import type { RoomJob } from './TourStep';

const cm = (m: number) => m / 100;

/**
 * Step 4 (docs/LAYOUT-IMPORT.md): the furniture and lamps Lumen saw, one room at a time. Everything
 * starts accepted; tap an item to fix it, remove what is wrong, then add the room to the home.
 */
export function ReviewStep(p: {
  layout: HomeLayout;
  jobs: Record<string, RoomJob>;
  /** Adds the room's items. `false`: not yet (the page asks first, "Retake one room"), so the review stays on this room. */
  onApply: (roomId: string, items: ReviewItem[]) => false | void;
  /** Starts a new read of a failed room with the photos it kept. */
  onRetry: (roomId: string, photoIds: string[]) => void;
  onDone: () => void;
  /** A message about the last room added (some things could not be added). */
  notice?: string | null;
}) {
  // Every room that was sent to be read, in plan order. A room being read again stays in its place.
  const roomIds = useMemo(() => p.layout.rooms.map((r) => r.id).filter((id) => p.jobs[id]), [p.layout.rooms, p.jobs]);
  const [ri, setRi] = useState(0);
  // The owner's edits, per room; a room read again starts from its new result.
  const [edited, setItems] = useState<Record<string, ReviewItem[]>>({});
  const itemsOf = (id: string): ReviewItem[] => {
    const j = p.jobs[id];
    return edited[id] ?? (j?.status === 'done' ? reviewItems(j.result) : []);
  };
  const [open, setOpen] = useState<string | null>(null);
  const uid = useId();

  const roomId = roomIds[ri];
  const room = p.layout.rooms.find((r) => r.id === roomId);
  const job = roomId ? p.jobs[roomId] : undefined;
  if (!roomId || !room || !job) return null;
  const list = itemsOf(roomId);
  const accepted = list.filter((i) => i.accepted).length;

  const next = () => {
    setOpen(null);
    if (ri + 1 < roomIds.length) setRi(ri + 1); else p.onDone();
  };
  const set = (key: string, fn: (it: ReviewItem) => ReviewItem) =>
    setItems((m) => ({ ...m, [roomId]: (m[roomId] ?? itemsOf(roomId)).map((it) => (it.key === key ? fn(it) : it)) }));
  const add = (all: boolean) => {
    const use = all ? list.map((i) => ({ ...i, accepted: true })) : list;
    if (p.onApply(roomId, use) === false) return;
    next();
  };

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
          {job.canRetry && job.photoIds.length > 0 && (
            <button className="btn primary large" onClick={() => { setItems(({ [roomId]: _old, ...rest }) => rest); p.onRetry(roomId, job.photoIds); }}>
              <RotateCcw size={18} aria-hidden="true" /> Try again
            </button>
          )}
          <button className={job.canRetry && job.photoIds.length ? 'btn large' : 'btn primary large'} onClick={next}>Next</button>
        </div>
      </div>
    );
  }

  if (job.status !== 'done') return null;
  const furniture = list.filter((i): i is Extract<ReviewItem, { type: 'furniture' }> => i.type === 'furniture');
  const lamps = list.filter((i): i is Extract<ReviewItem, { type: 'lamp' }> => i.type === 'lamp');
  return (
    <div className="imp-review">
      {head}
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
          {job.result.notes && <p className="imp-help">{job.result.notes}</p>}
          {roomFlags(job.result).map((f, i) => <p key={i} className="notice info"><CircleAlert size={16} aria-hidden="true" /> {f.message}</p>)}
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
          </div>
        </div>
      </div>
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
