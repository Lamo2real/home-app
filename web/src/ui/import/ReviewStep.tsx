import { CircleAlert, Lamp, Sofa } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { FixtureKind, HomeLayout } from '../../../../shared/contract';
import { FURNITURE_CATALOG, LAMP_KINDS } from '../../lib/catalog';
import { itemLabel, itemSummary, patchItem, reviewItems, roomFlags, type ReviewItem } from '../../lib/import-merge';
import type { ProposedFurniture, ProposedLamp } from '../../lib/layoutImport';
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
  onApply: (roomId: string, items: ReviewItem[]) => void;
  onDone: () => void;
}) {
  const roomIds = useMemo(() => p.layout.rooms.map((r) => r.id).filter((id) => p.jobs[id] && p.jobs[id]!.status !== 'running'), [p.layout.rooms, p.jobs]);
  const [ri, setRi] = useState(0);
  const [items, setItems] = useState<Record<string, ReviewItem[]>>(() => {
    const out: Record<string, ReviewItem[]> = {};
    for (const [id, j] of Object.entries(p.jobs)) if (j.status === 'done') out[id] = reviewItems(j.result);
    return out;
  });
  const [open, setOpen] = useState<string | null>(null);
  const uid = useId();

  const roomId = roomIds[ri];
  const room = p.layout.rooms.find((r) => r.id === roomId);
  const job = roomId ? p.jobs[roomId] : undefined;
  if (!roomId || !room || !job) return null;
  const list = items[roomId] ?? [];
  const accepted = list.filter((i) => i.accepted).length;

  const next = () => {
    setOpen(null);
    if (ri + 1 < roomIds.length) setRi(ri + 1); else p.onDone();
  };
  const set = (key: string, fn: (it: ReviewItem) => ReviewItem) =>
    setItems((m) => ({ ...m, [roomId]: (m[roomId] ?? []).map((it) => (it.key === key ? fn(it) : it)) }));
  const add = (all: boolean) => {
    const use = all ? list.map((i) => ({ ...i, accepted: true })) : list;
    p.onApply(roomId, use);
    next();
  };

  const head = (
    <p className="imp-tour-count" role="status"><strong>{room.name}</strong> {ri + 1} of {roomIds.length} rooms</p>
  );

  if (job.status === 'failed') {
    return (
      <div className="imp-review">
        {head}
        <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> {job.error}</p>
        <p className="imp-help">You can add this room's furniture and lamps in the Plan.</p>
        <div className="imp-actions"><button className="btn primary large" onClick={next}>Next</button></div>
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

/** "Tap to fix": the kind and exact sizes, in cm. */
function ItemFields({ id, it, onPatch }: { id: string; it: ReviewItem; onPatch: (p: Partial<ProposedFurniture> | Partial<ProposedLamp>) => void }) {
  const num = (label: string, value: number, set: (v: number) => void, unit = 'cm') => (
    <label className="imp-field">
      <span>{label}</span>
      <span className="imp-cm-field">
        <input className="input imp-input" inputMode="numeric" defaultValue={Math.round(value)} aria-label={`${label} in ${unit}`}
          onBlur={(e) => { const v = Number(e.target.value.replace(',', '.')); if (Number.isFinite(v) && v >= 0) set(v); else e.target.value = String(Math.round(value)); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
        <span aria-hidden="true">{unit}</span>
      </span>
    </label>
  );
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
        {num('Width', w, (v) => onPatch({ sizeCm: [v, h, d] }))}
        {num('Depth', d, (v) => onPatch({ sizeCm: [w, h, v] }))}
        {num('Height', h, (v) => onPatch({ sizeCm: [w, v, d] }))}
        {num('Turned', f.rotation ?? 0, (v) => onPatch({ rotation: v }), '°')}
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
      {num('Height', l.position[1], (v) => onPatch({ position: [l.position[0], v, l.position[2]] }))}
    </div>
  );
}
