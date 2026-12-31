/**
 * "Change room" and "New room" (docs/LOOK.md "Pages"; CONTRACT.md "v1.29 HTTP API"): a name, what kind, which lamps,
 * Save and Delete. A room is on the Hue Bridge; a group of lamps uses the same form (ZoneEditor.tsx). A bridge that
 * refuses says so in its own sentence, and the form stays.
 */
import { bulbsOf, lampName, lampOf } from '../../lib/bulbs';
import { Bath, BedDouble, Check, CookingPot, DoorOpen, Lightbulb, Monitor, Shapes, Sofa, Trash2, Utensils } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import type { GroupChange, Light, RoomArchetype } from '../../../../shared/contract';
import { useApp, useAppStore } from '../context';
import { ConfirmDialog } from '../settings/ConfirmDialog';
import { replacePath, RoomsFrame } from './Frame';

export const NAME_MAX = 32;

export const KINDS: readonly [RoomArchetype, string, typeof Sofa][] = [
  ['living_room', 'Living room', Sofa], ['bedroom', 'Bedroom', BedDouble], ['kitchen', 'Kitchen', CookingPot],
  ['bathroom', 'Bathroom', Bath], ['office', 'Office', Monitor], ['hallway', 'Hallway', DoorOpen],
  ['dining', 'Dining', Utensils], ['other', 'Other', Shapes],
];

export type GroupValues = { name: string; archetype: RoomArchetype; lightIds: string[] };

/** What of a room or group was changed: the rest is not sent. */
export function changedParts(was: GroupValues, now: GroupValues): GroupChange {
  const same = was.lightIds.length === now.lightIds.length && now.lightIds.every((id) => was.lightIds.includes(id));
  return {
    ...(now.name !== was.name ? { name: now.name } : {}),
    ...(now.archetype !== was.archetype ? { archetype: now.archetype } : {}),
    ...(same ? {} : { lightIds: now.lightIds }),
  };
}

export function GroupForm({ title, start, room, roomId, bridgeId = roomId, onBack, onSave, onDelete }: {
  title: string;
  start: GroupValues;
  /** A room of the bridge: a lamp is in one room at most. Else a group of lamps, which needs one. */
  room: boolean;
  /** The room being changed; null for a new one. */
  roomId?: string | null;
  /** The bridge's room or group being changed, which has Hue's own scenes. None for a group of Lumen's. */
  bridgeId?: string | null;
  onBack: () => void;
  /** False: it did not work, and the form stays. */
  onSave: (values: GroupValues) => Promise<boolean>;
  onDelete?: () => Promise<boolean>;
}) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const [name, setName] = useState(start.name);
  const [archetype, setArchetype] = useState(start.archetype);
  const [ids, setIds] = useState(start.lightIds);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const id = useId();
  const what = room ? 'room' : 'group';
  // Hue removes a room's or group's scenes with it, and takes a lamp that leaves out of them. Neither comes back.
  const hueScenes = [...(home?.hueScenes ?? []), ...(home?.smartScenes ?? [])];
  const goes = bridgeId ? hueScenes.filter((s) => (s.roomId ?? s.zoneId) === bridgeId).length : 0;
  // A lamp moved into a room leaves the one it is in. In a new room that is only so once such a lamp is ticked.
  const leaving = !room ? goes > 0 : roomId ? hueScenes.some((s) => !!s.roomId)
    : !!home?.rooms.some((r) => r.lightIds.some((l) => ids.includes(l)) && hueScenes.some((s) => s.roomId === r.id));
  const why = !name.trim() ? 'Give it a name first.' : !room && !ids.length ? 'Tick at least one lamp.' : null;
  // The lamps it has now stand first, and stay there while you tick: a row never moves under a finger.
  // (Lamps joined as one are one row: they go to a room together.)
  const fixtures = useApp((x) => x.layout.fixtures);
  const together = (id: string) => { const lamp = lampOf(fixtures, id); return lamp ? bulbsOf(lamp).filter((x) => home?.lights.some((l) => l.id === x)) : [id]; };
  const lamps = (home?.lights ?? []).filter((l) => together(l.id)[0] === l.id).sort((a, b) => Number(start.lightIds.includes(b.id)) - Number(start.lightIds.includes(a.id)));

  const tick = (light: string) => { const all = together(light); setIds((v) => (v.includes(light) ? v.filter((x) => !all.includes(x)) : [...new Set([...v, ...all])])); };
  const run = async (job: () => Promise<boolean>) => {
    setBusy(true);
    if (!(await job())) setBusy(false);
  };

  /** Where a lamp is, and where Save puts it. */
  const where = (light: Light, on: boolean): string => {
    const at = home?.rooms.find((r) => r.lightIds.includes(light.id));
    const elsewhere = at && at.id !== roomId ? at.name : null;
    if (!room) return at ? `In ${at.name}` : 'Not in a room';
    if (on) return elsewhere ? `Moves here from ${elsewhere}` : 'In this room';
    if (elsewhere) return `In ${elsewhere}`;
    return at ? 'Will not be in a room' : 'Not in a room';
  };

  return (
    <RoomsFrame title={title} back="Back" onBack={onBack}>
      <form className="rooms-form" onSubmit={(e) => { e.preventDefault(); if (!why && !busy) void run(() => onSave({ name: name.trim(), archetype, lightIds: ids })); }}>
        <section className="plate rooms-card">
          <h2 className="rooms-card-title"><label htmlFor={`${id}-name`}>Name</label></h2>
          <input id={`${id}-name`} className="input" value={name} maxLength={NAME_MAX} placeholder={room ? 'Like: Play room' : 'Like: Reading lamps'} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </section>
        <section className="plate rooms-card">
          <h2 className="rooms-card-title" id={`${id}-kind`}>What kind?</h2>
          <div className="kind-keys" role="group" aria-labelledby={`${id}-kind`}>
            {KINDS.map(([kind, word, Sign]) => (
              <button type="button" key={kind} className="chip kind-key" aria-pressed={archetype === kind} onClick={() => setArchetype(kind)}>
                <Sign size={24} aria-hidden="true" />
                <span>{word}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="plate rooms-card">
          <h2 className="rooms-card-title" id={`${id}-lamps`}>Which lamps?</h2>
          {leaving && <p className="rooms-why">A lamp that leaves a room or group also leaves its scenes from the Hue app.</p>}
          {lamps.length ? (
            <ul className="pick-list" aria-labelledby={`${id}-lamps`}>
              {lamps.map((light) => {
                const on = ids.includes(light.id);
                return (
                  <li key={light.id} className="pick-row">
                    <button type="button" className="pick-lamp" role="checkbox" aria-checked={on} aria-label={lampName(fixtures, light)} aria-describedby={`${id}-at-${light.id}`} onClick={() => tick(light.id)}>
                      <span className="pick-box" aria-hidden="true">{on && <Check size={24} strokeWidth={2.6} />}</span>
                      <span className="pick-text">
                        <span className="pick-name">{lampName(fixtures, light)}</span>
                        <span className="pick-sub" id={`${id}-at-${light.id}`}>{where(light, on)}{light.reachable ? '' : '. Not answering'}</span>
                      </span>
                    </button>
                    <button type="button" className="btn pick-blink" aria-label={`Blink it, ${lampName(fixtures, light)}`} disabled={!light.reachable} onClick={() => together(light.id).forEach((x) => store.identify(x))}>
                      <Lightbulb size={18} aria-hidden="true" /> Blink it
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p className="rooms-none">There are no lamps yet.</p>}
        </section>
        {/* Stays in sight under a long list of lamps, with why it cannot be pressed. */}
        <div className="rooms-save">
          {why && <p className="rooms-why" id={`${id}-why`}>{why}</p>}
          <button type="submit" className="btn primary large rooms-done" disabled={!!why || busy} aria-describedby={why ? `${id}-why` : undefined}>
            <Check size={20} aria-hidden="true" /> {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
        {onDelete && (
          <button type="button" className="btn danger large rooms-done" disabled={busy} onClick={() => setAsking(true)}>
            <Trash2 size={20} aria-hidden="true" /> Delete {what}
          </button>
        )}
      </form>
      {asking && onDelete && (
        <ConfirmDialog title={`Delete ${start.name}?`} confirmLabel="Yes, delete it" cancelLabel="Keep it" onCancel={() => setAsking(false)}
          onConfirm={() => { setAsking(false); void run(onDelete); }}>
          Its lamps stay.{goes === 1 && ' Its 1 scene from the Hue app is deleted too and can’t be brought back.'}
          {goes > 1 && ` Its ${goes} scenes from the Hue app are deleted too and can’t be brought back.`}
        </ConfirmDialog>
      )}
    </RoomsFrame>
  );
}

const EMPTY: GroupValues = { name: '', archetype: 'other', lightIds: [] };

/** A new room of the bridge. */
export function NewRoom({ onBack }: { onBack: () => void }) {
  const store = useAppStore();
  return (
    <GroupForm title="New room" start={EMPTY} room roomId={null} onBack={onBack}
      onSave={async (values) => {
        const made = await store.rooms.createRoom(values);
        if (made) replacePath(`/rooms/${made}`);
        return !!made;
      }} />
  );
}

/** A room of the bridge: what it is called, what kind, which lamps; or away with it. */
export function RoomEdit({ roomId, onBack, onGone }: { roomId: string; onBack: () => void; onGone: () => void }): ReactNode {
  const store = useAppStore();
  const room = useApp((s) => s.home?.rooms.find((r) => r.id === roomId));
  // The form starts from the room as it was when it opened: a poll does not undo what is being typed.
  const [start] = useState<GroupValues | null>(() => (room ? { name: room.name, archetype: room.archetype, lightIds: [...room.lightIds] } : null));
  if (!start) return null;
  return (
    <GroupForm title="Change room" start={start} room roomId={roomId} onBack={onBack}
      onSave={async (values) => {
        const change = changedParts(start, values);
        const ok = !Object.keys(change).length || await store.rooms.changeRoom(roomId, change);
        if (ok) onBack();
        return ok;
      }}
      onDelete={async () => {
        const ok = await store.rooms.deleteRoom(roomId);
        if (ok) onGone();
        return ok;
      }} />
  );
}
