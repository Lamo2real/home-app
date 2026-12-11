import { Camera, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutRoom } from '../../../../shared/contract';
import { importErrorText, type RoomResult } from '../../lib/layoutImport';
import { roomWord, type RoomShots } from '../../lib/shot-planner';
import { createPhotoAttempts } from '../../lib/photo-attempt';
import { playSound } from '../../lib/sound';
import { isTimeout, PHOTO_TIMEOUT_MS, timed } from '../../lib/timeout';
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

/** A photo in the tour. `url` is empty for one saved earlier that this page has no picture of (after a reload). */
type Taken = { url: string; photoId: string };

/** Said when a photo was saving while the page was away (another app) and did not finish, or took too long. */
export const NOT_SAVED_TEXT = "That photo didn't save. Take it again.";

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
  // Photos given later (the phone page asks the API again when it comes back): added, local ones win.
  // A photo given up on coming back (`lostKey`) that now shows up as saved did save after all: the
  // "That photo didn't save" words go away, so the page never says both.
  const lostKey = useRef<string | null>(null);
  const prevGiven = useRef(p.given);
  useEffect(() => {
    const before = prevGiven.current;
    prevGiven.current = p.given;
    if (!p.given) return;
    setTaken((t) => ({ ...p.given, ...t }));
    const k = lostKey.current;
    if (k && p.given[k] && !before?.[k]) {
      lostKey.current = null;
      setError((e) => (e === NOT_SAVED_TEXT ? null : e));
    }
  }, [p.given]);

  // Coming back from another app (docs/LAYOUT-IMPORT.md "Phone camera"): a photo that was saving is given up
  // so the button works again, and the camera input is made new (iOS Safari can stop opening an input that
  // was there while the page was in the background, or after the camera was closed without a photo).
  const attempts = useRef(createPhotoAttempts());
  const savingKey = useRef<string | null>(null);
  const [inputKey, setInputKey] = useState(0);
  const freshInput = useCallback(() => setInputKey((k) => k + 1), []);
  useEffect(() => {
    const away = () => attempts.current.hidden();
    const back = () => {
      if (attempts.current.back()) {
        lostKey.current = savingKey.current;
        setBusy(false); setError(NOT_SAVED_TEXT); playSound('error');
      }
      freshInput();
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') away(); else back(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', away);
    window.addEventListener('pageshow', back);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', away);
      window.removeEventListener('pageshow', back);
    };
  }, [freshInput]);

  // The input's own listeners (not React's): an input swapped out by `freshInput` while the camera was open
  // still hands over its photo. They are taken off again when React lets go of the input (StrictMode attaches
  // a ref twice; without this one photo would be saved twice).
  const onFileRef = useRef<(file: File | undefined) => Promise<void>>(async () => {});
  const cameraInput = useCallback((el: HTMLInputElement | null) => {
    if (!el) return;
    const onChange = () => { void onFileRef.current(el.files?.[0]); el.value = ''; };
    const onCancel = () => { void onFileRef.current(undefined); };
    el.addEventListener('change', onChange);
    el.addEventListener('cancel', onCancel);
    return () => { el.removeEventListener('change', onChange); el.removeEventListener('cancel', onCancel); };
  }, []);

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
    freshInput();
    if (!file) return;
    const a = attempts.current.start();
    savingKey.current = key;
    lostKey.current = null;
    const at = { room: ri, shot: si };
    setBusy(true);
    setError(null);
    let done: { pic: Picture; photoId: string };
    try {
      // The calls inside have their own limits; this one is for everything together, so `busy` always ends.
      done = await timed(PHOTO_TIMEOUT_MS, async () => {
        const pic = await p.prepare(file);
        return { pic, photoId: await p.upload(pic.blob, at) };
      }, NOT_SAVED_TEXT);
    } catch (e) {
      if (!attempts.current.end(a)) { attempts.current.late(a); return; } // given up already: that said it
      setBusy(false);
      setError(isTimeout(e) ? NOT_SAVED_TEXT : importErrorText(e));
      playSound('error');
      return;
    }
    if (!attempts.current.end(a)) {
      // Given up on coming back, but it saved after all and nothing newer started: keep it after all.
      if (!attempts.current.late(a)) { URL.revokeObjectURL(done.pic.url); return; }
      lostKey.current = null;
      setError((e) => (e === NOT_SAVED_TEXT ? null : e));
    } else {
      setBusy(false);
    }
    setTaken((t) => {
      if (t[key]?.url.startsWith('blob:')) URL.revokeObjectURL(t[key]!.url);
      return { ...t, [key]: { url: done.pic.url, photoId: done.photoId } };
    });
    playSound('success');
  };

  onFileRef.current = onFile;

  // The label is the tap target (the tap is what lets the browser open the camera); the input is hidden
  // with sr-only, never display: none.
  const camera = (label: string, primary: boolean) => (
    <label className={`btn large imp-file${primary ? ' primary' : ''}`} data-busy={busy || undefined}>
      {primary ? <Camera size={18} aria-hidden="true" /> : <RotateCcw size={18} aria-hidden="true" />} {busy ? 'Saving the photo…' : label}
      <input key={inputKey} ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy} />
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
          {photo && (photo.url
            ? <img className="imp-thumb" src={photo.url} alt={`Photo ${si + 1} of the ${room.name}`} />
            : <p className="imp-help" role="status">This photo is saved.</p>)}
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
