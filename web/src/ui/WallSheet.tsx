/**
 * Fix a wall from inside, while walking (docs/WALK.md "Fix a wall from inside"): a tap or click on a wall opens this
 * sheet. Its inside length, corner to corner, and its height, typed exactly (each an undo step); the room photo
 * nearest to your view, to replace; a photo of this wall to add; and Read the room again.
 */
import { RefreshCw, RotateCcw, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { insideHold, insideRun, setInsideLength, updateWall, WALL_DEFAULTS, LIMITS, type Point } from '../lib/layout-edit';
import { importApiFor, importErrorText, type ImportInfo, type RoomPhotos } from '../lib/layoutImport';
import { cachedRoomPhotos, nearestPhoto, photosUrl, readState, rememberRoomPhotos, roomPhotosSupported } from '../lib/room-photos';
import { walkWallShot } from '../lib/shot-planner';
import { playSound } from '../lib/sound';
import { navigate, useApp, useAppStore } from './context';
import { costText, readRoomAgain } from './import/RoomPhotosPage';
import { TakePhotoButton, useRoomKeeper } from './import/RoomPhoneDialog';
import { CmField } from './plan/fields';

/** The wall tapped while walking: the engine's `wall` event, and where you stood. */
export type WallPick = { roomId: string | null; wallIndex: number; at: Point; from: Point };

export function WallSheet({ pick, onClose }: { pick: WallPick; onClose: () => void }) {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const canUndo = useApp((s) => s.layoutHistory.canUndo);
  const i = pick.wallIndex;
  // The corner nearer to you stays put; the run is found again from just inside it after every change.
  const [hold] = useState(() => insideHold(store.get().layout, i, pick.at, pick.from));
  const run = hold ? insideRun(layout, i, hold.at, pick.from) : null;
  const wall = layout.walls[i];
  // The sheet's own undo steps: stepping a field joins one step (as the store's history does), so Undo here never
  // reaches an edit made before the sheet opened.
  const [steps, setSteps] = useState(0);
  const lastKey = useRef<string | null>(null);
  const box = useRef<HTMLElement>(null);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // The keyboard comes here, so the walking keys rest; Escape here closes the sheet (the engine leaves the walk
    // only for an Escape outside a dialog), unless a photo dialog above took it.
    const el = box.current;
    el?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && el?.contains(e.target as Node)) close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (el?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); // the keys walk again
    };
  }, []);

  const edit = (op: Parameters<typeof store.editLayout>[0], o: { coalesceKey?: string }) => {
    if (!store.editLayout(op, o)) return;
    const key = o.coalesceKey ?? null;
    const joins = key !== null && key === lastKey.current;
    lastKey.current = key;
    setSteps((n) => (joins && n > 0 ? n : n + 1));
  };
  const undo = () => {
    lastKey.current = null;
    if (store.undoLayout()) setSteps((n) => n - 1);
  };

  const roomId = pick.roomId ?? store.get().focusRoom;
  const room = roomId ? layout.rooms.find((r) => r.id === roomId) ?? null : null;
  if (!wall || !hold || !run) return null;
  const max = LIMITS.size * 100;
  return (
    <section ref={box} tabIndex={-1} className="inspector glass piece-sheet wall-sheet" role="dialog" aria-label="This wall" data-testid="wall-sheet">
      <div className="insp-head piece-head wall-head">
        <h2 className="insp-name">This wall{room ? ` · ${room.name}` : ''}</h2>
        <button className="btn ghost wall-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
      </div>
      <div className="plan-fields">
        <CmField label="Inside length" value={run.length} min={5} max={max}
          help="Measure inside the room, from one corner to the other. The far corner moves."
          onCommit={(v, o) => edit((l) => setInsideLength(l, i, hold.at, pick.from, v, hold.keep), o)} />
        <CmField label="Height" value={wall.height ?? WALL_DEFAULTS.height} min={1} max={max}
          help="From the floor up to the ceiling."
          onCommit={(v, o) => edit((l) => updateWall(l, i, { height: v }), o)} />
      </div>
      {steps > 0 && canUndo && (
        <div className="insp-foot wall-undo">
          <button className="btn small" onClick={undo}><Undo2 size={16} aria-hidden="true" /> Undo</button>
        </div>
      )}
      {room && <WallPhotos pick={pick} roomId={room.id} />}
    </section>
  );
}

/** The photos part: in the demo a plain word that photos need sign-in. */
function WallPhotos({ pick, roomId }: { pick: WallPick; roomId: string }) {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const api = useMemo(() => importApiFor(store.provider), [store]);
  const keeper = useRoomKeeper(api);
  const [rp, setRp] = useState<RoomPhotos | null>(() => cachedRoomPhotos(roomId));
  const [info, setInfo] = useState<ImportInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = useCallback((e: unknown) => { setError(typeof e === 'string' ? e : importErrorText(e, { resetAt: info?.aiReadsResetAt })); playSound('error'); }, [info]);
  const got = useCallback((next: RoomPhotos) => { rememberRoomPhotos(next); setRp(next); setError(null); }, []);
  const supported = roomPhotosSupported(roomId);

  useEffect(() => {
    if (!api || !supported) return;
    let live = true;
    api.roomPhotos(roomId).then((r) => { if (live) got(r); }).catch((e) => { if (live) fail(e); });
    api.info().then((x) => { if (live) setInfo(x); }).catch((e) => { if (live) fail(e); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loaded once for the sheet
  }, [api, roomId]);

  const room = layout.rooms.find((r) => r.id === roomId);
  const wall = layout.walls[pick.wallIndex];
  if (!room || !wall) return null;
  if (!api || !supported) {
    return <p className="notice info wall-note" data-testid="wall-photos-demo">Photos need you to sign in. Here in the demo you can still measure the wall.</p>;
  }
  if (!rp) return <p className="imp-help wall-note" role="status">Opening the photos…</p>;

  const photos = rp.photos;
  const near = nearestPhoto(photos, wall, pick.from, pick.at);
  const number = near ? photos.indexOf(near) + 1 : 0;
  const full = photos.length >= (rp.limits?.photosPerRoom ?? 60);
  const state = readState(rp, info);
  const take = (goal: Parameters<typeof TakePhotoButton>[0]['goal'], label: string, extra: Partial<Parameters<typeof TakePhotoButton>[0]> = {}) => (
    <TakePhotoButton keeper={keeper} layout={layout} room={room} goal={goal} label={label} onKept={got} onError={fail} className="btn" {...extra} />
  );
  const readAgain = async () => {
    if (!state.can) { fail(state.why ?? 'Try again.'); return; }
    setBusy(true);
    try { await readRoomAgain(api, store.get().layout, roomId); } catch (e) { fail(e); } finally { setBusy(false); }
  };

  return (
    <div className="wall-photos" aria-live="polite">
      <h3 className="plan-group-title">Photos</h3>
      {near ? (
        <div className="wall-near">
          <img src={near.thumbUrl} alt={`Photo ${number}, the one nearest to where you look`} />
          {take({ kind: 'replace', photo: near, number }, 'Replace photo', { icon: <RefreshCw size={16} aria-hidden="true" />, ariaLabel: `Replace photo ${number}` })}
        </div>
      ) : (
        <p className="imp-help">{photos.length ? "Lumen can't tell which photo shows this wall." : 'This room has no photos yet.'}</p>
      )}
      <div className="wall-photo-actions">
        {take({ kind: 'add', shot: walkWallShot(pick.from, pick.at) }, 'Add photo', { disabled: full })}
        {photos.length > 0 && <button className="btn" onClick={() => navigate(photosUrl(roomId))}>See all photos</button>}
      </div>
      {photos.length > 0 && (
        <>
          <button className="btn primary wall-read" onClick={() => void readAgain()} disabled={busy || !state.can}>
            <RotateCcw size={16} aria-hidden="true" /> Read the room again
          </button>
          <p className="imp-cost" data-testid="wall-read-cost">{state.can ? `Uses 1 of today's AI reads (${state.left} left). ${costText(info)}` : state.why}</p>
        </>
      )}
      {error && <p className="notice warn" role="alert">{error}</p>}
    </div>
  );
}
