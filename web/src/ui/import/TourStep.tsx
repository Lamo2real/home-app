import { Camera, ChevronLeft, Download, ImagePlus, Images, Maximize2, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutRoom } from '../../../../shared/contract';
import { importErrorText, type RoomResult } from '../../lib/layoutImport';
import { browserWantsPhone } from '../../lib/phone-pairing';
import { downloadFile, photoFileName, savePhotos } from '../../lib/save-photos';
import {
  canAddPhoto, extrasTaken, fillSlots, MAX_SHOTS_PER_ROOM, nextShot, photoSignature, prevShot, roomPhotoIds, roomWord, withExtras, type RoomShots, type Shot,
} from '../../lib/shot-planner';
import { createPhotoAttempts } from '../../lib/photo-attempt';
import { playSound } from '../../lib/sound';
import { isTimeout, PHOTO_TIMEOUT_MS, timed } from '../../lib/timeout';
import { MiniPlan, type MiniLayout } from './MiniPlan';
import type { Picture } from './PlanImage';
import { SaveRoomButton, ShotStrip, TourViewer } from './TourPhotos';

/**
 * One room's furniture read. A failed read keeps the photos it was given so "Try again" can start a new
 * job with them; `canRetry` is false when trying again cannot help (the scan's room-read limit).
 */
export type RoomJob =
  | { status: 'running' }
  | { status: 'done'; result: RoomResult; jobId?: string }
  | { status: 'failed'; error: string; photoIds: string[]; canRetry: boolean };

/** A photo in the tour. `url` is empty for one saved earlier that this page has no picture of (after a reload). */
export type Taken = { url: string; photoId: string };

/** Said when a photo was saving while the page was away (another app) and did not finish, or took too long. */
export const NOT_SAVED_TEXT = "That photo didn't save. Take it again.";

/** A place in the tour: room index and shot index. */
export type TourAt = { room: number; shot: number };
/** What the tour needs of the home: the rooms (names for the words) and the walls for the small plan. */
export type TourLayout = {
  rooms: readonly Pick<LayoutRoom, 'id' | 'name' | 'archetype' | 'polygon'>[];
  walls: MiniLayout['walls'];
};

/** Said under the camera button on a phone: photos taken in a web page stay out of the phone's own Photos. */
export const PHONE_TIP_TEXT = "Tip: photos taken here aren't kept on your phone. Tap Save to my phone, or take them with the Camera app and choose them here.";

/**
 * The photo tour (docs/LAYOUT-IMPORT.md, step 3): one room at a time, one shot at a time, with a small
 * plan showing where to stand and which way to point. The phone's camera opens straight away; a
 * computer picks a file. Every shot can be skipped or taken again. The phone page (/snap, docs/LAYOUT-IMPORT.md
 * "Phone camera") shows this same tour: it starts where the tour got to and says where it is with `onMove`.
 * "Add another photo of this room" adds photos on top of the planned ones, up to `perRoom` a room; they get the
 * shot numbers after the planned ones, so they go with the room to its read like the rest.
 *
 * Look back, choose, save (docs/LAYOUT-IMPORT.md "Look back, choose, save"): Back and a row of this room's shots go
 * back to any photo, which shows big and full screen; a room that was sent already can be retaken or added to, and
 * is sent again when the owner leaves it only if its photos changed (photoSignature). Photos can be chosen instead
 * of taken, one or several. Photos taken with the camera here are kept in this page so "Save to my phone" can hand
 * them to the phone.
 */
export function TourStep(p: {
  layout: TourLayout;
  tour: RoomShots[];
  prepare: (file: Blob) => Promise<Picture>;
  upload: (blob: Blob, at: TourAt) => Promise<string>;
  /** A room's photos are final: their ids in shot order, `byShot[i]` the photo of shot `i`, and the shots (added ones too). */
  onRoomDone: (roomId: string, photoIds: string[], byShot?: (string | undefined)[], shots?: Shot[]) => void;
  jobs?: Record<string, RoomJob>;
  onFinish: (stoppedEarly: boolean) => void;
  start?: TourAt;
  /** Photos already taken (by the phone, or earlier in this tour), keyed `room:shot`: shown and sent with their room like the rest. */
  given?: Record<string, Taken>;
  onMove?: (at: TourAt) => void;
  /** The most photos of one room, added ones included (the API's photosPerRoom, at most MAX_SHOTS_PER_ROOM). */
  perRoom?: number;
  /** Rooms sent already, by room id, with the photoSignature they were sent with: sent again only when changed. */
  sent?: Readonly<Record<string, string>>;
  /** Every photo of the tour, keyed `room:shot`, each time one is saved (so a tour opened again has them all). */
  onPhotos?: (taken: Record<string, Taken>) => void;
  /** The camera photos for "Save to my phone", keyed `room:shot`: the page's, so a tour opened again can still save them. */
  originals?: Map<string, File>;
}) {
  const cap = Math.min(MAX_SHOTS_PER_ROOM, p.perRoom ?? MAX_SHOTS_PER_ROOM);
  const [ri, setRi] = useState(p.start?.room ?? 0);
  // A start past the room's planned shots is on an added photo (the phone came back to one): kept when it is saved.
  const [si, setSi] = useState(() => {
    const r = p.start?.room ?? 0, planned = p.tour[r]?.shots.length ?? 1;
    const count = planned + extrasTaken(Object.keys(p.given ?? {}), r, planned);
    return Math.max(0, Math.min(p.start?.shot ?? 0, count - 1));
  });
  // Photos added to each room (by room index), on top of the ones the plan asked for.
  const [added, setAdded] = useState<Record<number, number>>({});
  // Added from the middle of a room: where to go back to after it.
  const resume = useRef<number | null>(null);
  const { onMove } = p;
  useEffect(() => { onMove?.({ room: ri, shot: si }); }, [onMove, ri, si]);
  const [taken, setTaken] = useState<Record<string, Taken>>(() => ({ ...p.given }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "3 photos added. 2 did not fit.", "The photos are in your downloads."
  const [note, setNote] = useState<string | null>(null);
  // The full-screen photo: its shot index in this room, or null.
  const [viewing, setViewing] = useState<number | null>(null);
  // A phone (or tablet) has the camera in hand: "Save to my phone" and the tip are for it only.
  const [onPhone] = useState(() => !browserWantsPhone());
  // The photos taken with the camera here, as they came from it (memory only), keyed `room:shot`.
  const ownOriginals = useRef(new Map<string, File>());
  const originals = { current: p.originals ?? ownOriginals.current };
  // Each room's photos as last sent (by room id), and rooms left with Back before they were sent (by index).
  const sentRef = useRef<Record<string, string>>({ ...p.sent });
  const owed = useRef(new Set<number>());
  // Rooms left with "Skip the room": the end of the tour sends nothing of them (until they are left with Next again).
  const skippedRooms = useRef(new Set<number>());
  // A share the browser refused: these files are downloaded in a new tap ("Download them").
  const [refused, setRefused] = useState<File[] | null>(null);
  const { onPhotos } = p;
  useEffect(() => { onPhotos?.(taken); }, [onPhotos, taken]);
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
  // The "Choose" inputs the same way (the picker's "Take Photo" puts the page in the background on an iPhone too).
  const onChosenRef = useRef<(files: File[]) => Promise<void>>(async () => {});
  const chooseInput = useCallback((el: HTMLInputElement | null) => {
    if (!el) return;
    const onChange = () => { const files = Array.from(el.files ?? []); el.value = ''; void onChosenRef.current(files); };
    const onCancel = () => { void onChosenRef.current([]); };
    el.addEventListener('change', onChange);
    el.addEventListener('cancel', onCancel);
    return () => { el.removeEventListener('change', onChange); el.removeEventListener('cancel', onCancel); };
  }, []);

  const rooms = p.tour;
  const current = rooms[ri];
  const room = current ? p.layout.rooms.find((r) => r.id === current.roomId) : undefined;
  if (!current || !room) return null;
  /** Room `r`'s shots now: the planned ones and the added ones. */
  const shotsOf = (r: number): Shot[] => {
    const t = rooms[r];
    const lr = t ? p.layout.rooms.find((x) => x.id === t.roomId) : undefined;
    if (!t || !lr) return [];
    const extras = Math.max(added[r] ?? 0, extrasTaken(Object.keys(taken), r, t.shots.length));
    return withExtras(t.shots, extras, lr, Math.max(cap, t.shots.length));
  };
  const shots = shotsOf(ri);
  const shot = shots[si] ?? shots[shots.length - 1]!;
  const key = `${ri}:${si}`;
  const photo = taken[key];
  const has = (i: number) => !!taken[`${ri}:${i}`];

  /** Sends room `from`'s photos to be read, unless they are the same photos it was sent with last time. */
  const submit = (from: number) => {
    const t = rooms[from];
    if (!t) return;
    const all = shotsOf(from);
    const ids = roomPhotoIds(taken, from, MAX_SHOTS_PER_ROOM);
    const byShot = Array.from({ length: all.length }, (_, i) => taken[`${from}:${i}`]?.photoId);
    const sig = photoSignature(byShot);
    owed.current.delete(from);
    skippedRooms.current.delete(from);
    if (!ids.length || sentRef.current[t.roomId] === sig) return;
    sentRef.current[t.roomId] = sig;
    p.onRoomDone(t.roomId, ids, byShot, all);
  };
  /** The end of the tour: this room, rooms left with Back, and sent rooms that changed go to be read. */
  const finish = (early: boolean, skipped = false) => {
    if (!skipped) submit(ri);
    rooms.forEach((t, r) => {
      if (r === ri || skippedRooms.current.has(r)) return;
      if (owed.current.has(r) || sentRef.current[t.roomId] !== undefined) submit(r);
    });
    p.onFinish(early);
  };
  const nextRoom = (from: number, send = true) => {
    resume.current = null;
    setViewing(null);
    if (send) submit(from); else { owed.current.delete(from); skippedRooms.current.add(from); }
    if (from + 1 >= rooms.length) { finish(false, !send); return; }
    setRi(from + 1);
    setSi(0);
  };
  const next = () => {
    setError(null);
    setNote(null);
    const to = nextShot(si, shots.length, current.shots.length, has, resume.current);
    resume.current = null;
    if (to === null) nextRoom(ri);
    else setSi(to);
  };
  /** To any shot: in this room (the row of squares), or back into the room before (Back at a room's first shot). */
  const goTo = (r: number, s: number) => {
    setError(null);
    setNote(null);
    resume.current = null;
    if (r !== ri && roomPhotoIds(taken, ri, MAX_SHOTS_PER_ROOM).length) owed.current.add(ri);
    setRi(r);
    setSi(s);
  };
  const before = prevShot({ room: ri, shot: si }, (r) => shotsOf(r).length);
  const back = () => { if (before) goTo(before.room, before.shot); };
  /** "Add another photo of this room": one more step at the end of the room; from the middle, back after it. */
  const addPhoto = () => {
    setError(null);
    setNote(null);
    const at = shots.length;
    // Back to this shot after it, or to the one after it when this one has its photo already.
    const backTo = photo ? si + 1 : si;
    if (backTo < at) resume.current = backTo;
    setAdded((a) => ({ ...a, [ri]: at + 1 - current.shots.length }));
    setSi(at);
  };
  const canAdd = canAddPhoto(shots.length, cap);

  /**
   * Prepares and uploads one photo for shot `at` (the same path for a taken and a chosen photo). True when it is
   * saved; on a failure the words are shown and the error sound plays. `camera`: kept for "Save to my phone".
   */
  const saveOne = async (file: File, at: TourAt, camera: boolean): Promise<boolean> => {
    const k = `${at.room}:${at.shot}`;
    const a = attempts.current.start();
    savingKey.current = k;
    lostKey.current = null;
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
      if (!attempts.current.end(a)) { attempts.current.late(a); return false; } // given up already: that said it
      setBusy(false);
      setError(isTimeout(e) ? NOT_SAVED_TEXT : importErrorText(e));
      playSound('error');
      return false;
    }
    if (!attempts.current.end(a)) {
      // Given up on coming back, but it saved after all and nothing newer started: keep it after all.
      if (!attempts.current.late(a)) { URL.revokeObjectURL(done.pic.url); return false; }
      lostKey.current = null;
      setError((e) => (e === NOT_SAVED_TEXT ? null : e));
    } else {
      setBusy(false);
    }
    if (camera) originals.current.set(k, file); else originals.current.delete(k);
    setTaken((t) => {
      if (t[k]?.url.startsWith('blob:')) URL.revokeObjectURL(t[k]!.url);
      return { ...t, [k]: { url: done.pic.url, photoId: done.photoId } };
    });
    return true;
  };

  const onFile = async (file: File | undefined) => {
    freshInput();
    if (!file) return;
    setNote(null);
    if (await saveOne(file, { room: ri, shot: si }, true)) playSound('success');
  };
  onFileRef.current = onFile;

  /** "Choose a photo" / "Choose several photos": this shot first, then the next empty ones, then added photos. */
  const onChosen = async (list: File[]) => {
    freshInput();
    if (!list.length || busy) return;
    setNote(null);
    if (list.length === 1) {
      if (await saveOne(list[0]!, { room: ri, shot: si }, false)) playSound('success');
      return;
    }
    const { slots, dropped } = fillSlots(si, shots.length, has, list.length, Math.max(cap, current.shots.length));
    let saved = 0;
    for (const [i, slot] of slots.entries()) {
      if (!(await saveOne(list[i]!, { room: ri, shot: slot }, false))) break;
      saved++;
    }
    setBusy(false);
    const failed = saved < slots.length;
    const parts = [`${saved} ${saved === 1 ? 'photo' : 'photos'} added.`];
    if (dropped) parts.push(`${dropped} did not fit. A room takes ${Math.max(cap, current.shots.length)} photos.`);
    if (failed) parts.push(`${slots.length - saved} did not save.`);
    setNote(parts.join(' '));
    if (!failed) playSound(dropped ? 'error' : 'success');
  };
  onChosenRef.current = onChosen;

  /** Hands the photos to the phone. Called straight from the tap: the browser only shares inside one. */
  const save = (keys: string[]) => {
    setRefused(null);
    const files: File[] = [];
    for (const k of keys) {
      const f = originals.current.get(k);
      if (f) files.push(new File([f], photoFileName(room.name, Number(k.split(':')[1]), f.type), { type: f.type || 'image/jpeg' }));
    }
    void savePhotos(files).then((how) => {
      if (how === 'downloaded') { setNote(files.length === 1 ? 'The photo is in your downloads.' : 'The photos are in your downloads.'); playSound('success'); }
      // Past the tap now, so downloads would be blocked: a new tap on "Download them" does it.
      else if (how === 'refused') { setNote(null); setRefused(files); playSound('error'); }
    });
  };
  /** "Download them": the photos the share sheet did not take, one download each, inside this tap. */
  const downloadRefused = () => {
    const files = refused ?? [];
    setRefused(null);
    for (const f of files) downloadFile(f);
    if (files.length) { setNote(files.length === 1 ? 'The photo is in your downloads.' : 'The photos are in your downloads.'); playSound('success'); }
  };
  const roomKeys = shots.map((_, i) => `${ri}:${i}`).filter((k) => originals.current.has(k));

  // The label is the tap target (the tap is what lets the browser open the camera); the input is hidden
  // with sr-only, never display: none.
  const camera = (label: string, primary: boolean) => (
    <label className={`btn large imp-file${primary ? ' primary' : ''}`} data-busy={busy || undefined}>
      {primary ? <Camera size={18} aria-hidden="true" /> : <RotateCcw size={18} aria-hidden="true" />} {busy ? 'Saving the photo…' : label}
      <input key={inputKey} ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy} />
    </label>
  );
  // Choosing from the phone's photos or the computer's files: no `capture`, so the picker opens, not the camera.
  const choose = (label: string, several: boolean) => (
    <label className="btn large imp-file imp-choose" data-busy={busy || undefined}>
      {several ? <Images size={18} aria-hidden="true" /> : <ImagePlus size={18} aria-hidden="true" />} {label}
      <input key={inputKey} ref={chooseInput} type="file" accept="image/*" multiple={several} className="sr-only" disabled={busy} />
    </label>
  );

  const viewable = shots.map((_, i) => ({ shot: i, url: taken[`${ri}:${i}`]?.url ?? '' })).filter((v) => v.url);
  const viewAt = viewing === null ? -1 : viewable.findIndex((v) => v.shot === viewing);
  const last = si === shots.length - 1;

  return (
    <div className="imp-tour">
      <p className="imp-tour-count" role="status">
        <strong>{room.name}</strong> {ri + 1} of {rooms.length} · photo {si + 1} of {shots.length}
      </p>
      <ShotStrip room={room.name} at={si} disabled={busy} onPick={(i) => goTo(ri, i)}
        shots={shots.map((_, i) => { const t = taken[`${ri}:${i}`]; return { taken: !!t, url: t?.url ?? '' }; })} />
      <div className="imp-tour-body">
        <MiniPlan layout={p.layout} room={room} shot={shot} label={shot.kind === 'extra' ? `Plan of the ${room.name}.` : `Plan of the ${room.name}. The dot is where to stand.${shot.kind === 'ceiling' ? '' : ' The arrow is where to point.'}`} />
        <div className="imp-tour-side">
          <p className="imp-tour-say">{shot.text}</p>
          {photo && (photo.url
            ? (
              <div className="imp-photo">
                <img className="imp-thumb" data-press="" src={photo.url} alt={`Photo ${si + 1} of the ${room.name}`} onClick={() => setViewing(si)} />
                <div className="imp-actions">
                  <button className="btn large" onClick={() => setViewing(si)}><Maximize2 size={18} aria-hidden="true" /> See it full screen</button>
                  {onPhone && originals.current.has(key) && <button className="btn large imp-save" onClick={() => save([key])}><Download size={18} aria-hidden="true" /> Save to my phone</button>}
                </div>
              </div>
            )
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
            <button className="btn large imp-tour-back" onClick={back} disabled={busy || !before}><ChevronLeft size={18} aria-hidden="true" /> Back</button>
          </div>
          {onPhone && <p className="imp-help imp-phone-tip">{PHONE_TIP_TEXT}</p>}
          <div className="imp-actions">
            {choose('Choose a photo', false)}
            {choose('Choose several photos', true)}
          </div>
          {canAdd && (
            <button className="btn large imp-add-photo" onClick={addPhoto} disabled={busy}>
              <Camera size={18} aria-hidden="true" /> Add another photo of this room
            </button>
          )}
          {onPhone && last && <SaveRoomButton n={roomKeys.length} disabled={busy} onSave={() => save(roomKeys)} />}
          {note && <p className="imp-help imp-note" role="status" data-testid="tour-note">{note}</p>}
          {refused && (
            <div className="notice warn" role="alert">
              <p>Your phone did not open the share sheet.</p>
              <button className="btn large" onClick={downloadRefused}><Download size={18} aria-hidden="true" /> Download them</button>
            </div>
          )}
          {error && <p className="notice warn" role="alert">{error}</p>}
        </div>
      </div>
      <div className="imp-tour-foot">
        <button className="btn ghost large" onClick={() => nextRoom(ri, false)} disabled={busy}>Skip {roomWord(room)}</button>
        <button className="btn ghost large" onClick={() => finish(true)} disabled={busy}>Stop the photo tour</button>
      </div>
      {viewAt >= 0 && (
        <TourViewer photos={viewable} at={viewAt} room={room.name}
          onAt={(i) => { const v = viewable[i]; if (v) setViewing(v.shot); }}
          onClose={() => { const v = viewable[viewAt]; setViewing(null); if (v && v.shot !== si) goTo(ri, v.shot); }}
          extra={onPhone ? <SaveRoomButton n={roomKeys.length} onSave={() => save(roomKeys)} /> : undefined} />
      )}
    </div>
  );
}
