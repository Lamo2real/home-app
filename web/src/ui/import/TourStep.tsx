import { Camera, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LayoutRoom } from '../../../../shared/contract';
import { importErrorText, type RoomResult } from '../../lib/layoutImport';
import { roomWord, type RoomShots } from '../../lib/shot-planner';
import { playSound } from '../../lib/sound';
import { MiniPlan, type MiniLayout } from './MiniPlan';
import type { Picture } from './PlanImage';

/**
 * One room's furniture read. A failed read keeps the photos it was given so "Try again" can start a new
 * job with them; `canRetry` is false when trying again cannot help (the scan's room-read limit).
 */
export type RoomJob =
  | { status: 'running' }
  | { status: 'done'; result: RoomResult }
  | { status: 'failed'; error: string; photoIds: string[]; canRetry: boolean };

type Taken = { url: string; photoId: string };

/** A place in the tour: room index and shot index. */
export type TourAt = { room: number; shot: number };
/** What the tour needs of the home: the rooms (names for the words) and the walls for the small plan. */
export type TourLayout = {
  rooms: readonly Pick<LayoutRoom, 'id' | 'name' | 'archetype' | 'polygon'>[];
  walls: MiniLayout['walls'];
};

/**
 * The photo tour (docs/LAYOUT-IMPORT.md, step 3): one room at a time, one shot at a time, with a small
 * plan showing where to stand and which way to point. The phone's camera opens straight away; a
 * computer picks a file. Every shot can be skipped or taken again. The phone page (/snap, docs/LAYOUT-IMPORT.md
 * "Phone camera") shows this same tour: it starts where the tour got to and says where it is with `onMove`.
 */
export function TourStep(p: {
  layout: TourLayout;
  tour: RoomShots[];
  prepare: (file: Blob) => Promise<Picture>;
  upload: (blob: Blob, at: TourAt) => Promise<string>;
  onRoomDone: (roomId: string, photoIds: string[]) => void;
  jobs?: Record<string, RoomJob>;
  onFinish: (stoppedEarly: boolean) => void;
  start?: TourAt;
  /** Photos already taken (by the phone), keyed `room:shot`: shown and sent with their room like the rest. */
  given?: Record<string, Taken>;
  onMove?: (at: TourAt) => void;
}) {
  const [ri, setRi] = useState(p.start?.room ?? 0);
  const [si, setSi] = useState(p.start?.shot ?? 0);
  const { onMove } = p;
  useEffect(() => { onMove?.({ room: ri, shot: si }); }, [onMove, ri, si]);
  const [taken, setTaken] = useState<Record<string, Taken>>(() => ({ ...p.given }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rooms = p.tour;
  const current = rooms[ri];
  const room = current ? p.layout.rooms.find((r) => r.id === current.roomId) : undefined;
  if (!current || !room) return null;
  const shot = current.shots[si]!;
  const key = `${ri}:${si}`;
  const photo = taken[key];

  /** Sends this room's photos to be read. */
  const submit = (from: number) => {
    const ids = current.shots.map((_, i) => taken[`${from}:${i}`]?.photoId).filter((x): x is string => !!x);
    if (ids.length) p.onRoomDone(current.roomId, ids);
  };
  const nextRoom = (from: number, send = true) => {
    if (send) submit(from);
    if (from + 1 >= rooms.length) { p.onFinish(false); return; }
    setRi(from + 1);
    setSi(0);
  };
  const next = () => {
    setError(null);
    if (si + 1 < current.shots.length) setSi(si + 1);
    else nextRoom(ri);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const pic = await p.prepare(file);
      const photoId = await p.upload(pic.blob, { room: ri, shot: si });
      setTaken((t) => {
        if (t[key]?.url.startsWith('blob:')) URL.revokeObjectURL(t[key]!.url);
        return { ...t, [key]: { url: pic.url, photoId } };
      });
      playSound('success');
    } catch (e) {
      setError(importErrorText(e));
      playSound('error');
    } finally { setBusy(false); }
  };

  const camera = (label: string, primary: boolean) => (
    <label className={`btn large imp-file${primary ? ' primary' : ''}`} data-busy={busy || undefined}>
      {primary ? <Camera size={18} aria-hidden="true" /> : <RotateCcw size={18} aria-hidden="true" />} {busy ? 'Saving the photo…' : label}
      <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy}
        onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
    </label>
  );

  return (
    <div className="imp-tour">
      <p className="imp-tour-count" role="status">
        <strong>{room.name}</strong> {ri + 1} of {rooms.length} · photo {si + 1} of {current.shots.length}
      </p>
      <div className="imp-tour-body">
        <MiniPlan layout={p.layout} room={room} shot={shot} label={`Plan of the ${room.name}. The dot is where to stand.${shot.kind === 'ceiling' ? '' : ' The arrow is where to point.'}`} />
        <div className="imp-tour-side">
          <p className="imp-tour-say">{shot.text}</p>
          {photo && <img className="imp-thumb" src={photo.url} alt={`Photo ${si + 1} of the ${room.name}`} />}
          <div className="imp-actions">
            {photo ? (
              <>
                <button className="btn primary large" onClick={next} disabled={busy}>Next</button>
                {camera('Take it again', false)}
              </>
            ) : (
              <>
                {camera('Take the photo', true)}
                <button className="btn large" onClick={next} disabled={busy}>Skip this photo</button>
              </>
            )}
          </div>
          {error && <p className="notice warn" role="alert">{error}</p>}
        </div>
      </div>
      <div className="imp-tour-foot">
        <button className="btn ghost large" onClick={() => nextRoom(ri, false)} disabled={busy}>Skip {roomWord(room)}</button>
        <button className="btn ghost large" onClick={() => { submit(ri); p.onFinish(true); }} disabled={busy}>Stop the photo tour</button>
      </div>
    </div>
  );
}
