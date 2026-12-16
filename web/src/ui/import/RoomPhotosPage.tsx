/**
 * Plan → a room → "See this room's photos" (docs/ROOM-PHOTOS.md "Screens"), route /plan/photos?room=<id>. Every
 * photo the room keeps, with Replace and Delete on each; Add photos; Lumen's "take these photos" asks; and Read the
 * room again, which opens the review (/plan/import?room=<id>&job=<jobId>).
 */
import { ArrowLeft, Camera, Check, ChevronLeft, ChevronRight, CircleAlert, Info, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { HomeLayout } from '../../../../shared/contract';
import { importApiFor, importErrorText, PHOTOS_PER_ROOM, type ImportApi, type ImportInfo, type RoomPhoto, type RoomPhotos } from '../../lib/layoutImport';
import { roomReadBody } from '../../lib/room-check';
import {
  askAnswered, confidenceWords, forgetRoomPhotos, newSinceRead, partialReadWords, photosLine, photosRoomId, photoWords, readState, rememberRoomPhotos, roomPhotosSupported, timeAgo,
} from '../../lib/room-photos';
import { playSound } from '../../lib/sound';
import { navigate, useApp, useAppStore } from '../context';
import { ConfirmDialog } from '../settings/ConfirmDialog';
import { MiniPlan } from './MiniPlan';
import { TakePhotoButton, useRoomKeeper } from './RoomPhoneDialog';

/** What a room read costs: the API's `roomReadCostHint`, or this when it did not say. */
const COST_HINT = 'About $1–5 a room read';
export const costText = (info: ImportInfo | null | undefined): string => `${info?.roomReadCostHint ?? COST_HINT}.`;
/** The photo links stop working at `expiresAt`: load them again this long before. */
const RENEW_EARLY_MS = 60_000;

/** "Read the room again": reads every kept photo of the room and opens the review. Throws, in plain words. */
export async function readRoomAgain(api: ImportApi, layout: HomeLayout, roomId: string): Promise<void> {
  const body = roomReadBody(layout, roomId, null);
  if (!body) throw new Error("Lumen can't find that room in your plan. Pick it again in the Plan.");
  const job = await api.readRoom(roomId, body);
  playSound('success');
  navigate(`/plan/import?room=${encodeURIComponent(roomId)}&job=${encodeURIComponent(job.id)}`);
}

export function RoomPhotosPage() {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const ready = useApp((s) => s.status === 'ready');
  const [roomId] = useState(() => photosRoomId(location.search));
  const room = roomId ? layout.rooms.find((r) => r.id === roomId) ?? null : null;
  const api = useMemo(() => importApiFor(store.provider), [store]);
  const keeper = useRoomKeeper(api);
  const [rp, setRp] = useState<RoomPhotos | null>(null);
  const [info, setInfo] = useState<ImportInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'one'; photo: RoomPhoto } | { kind: 'all' } | null>(null);
  const [view, setView] = useState<number | null>(null);

  const fail = useCallback((e: unknown) => { setError(typeof e === 'string' ? e : importErrorText(e, { resetAt: info?.aiReadsResetAt })); playSound('error'); }, [info]);
  const got = useCallback((next: RoomPhotos) => { rememberRoomPhotos(next); setRp(next); setError(null); }, []);

  useEffect(() => {
    if (!api || !roomId || !roomPhotosSupported(roomId)) return;
    let live = true;
    api.roomPhotos(roomId).then((r) => { if (live) got(r); }).catch((e) => { if (live) fail(e); });
    api.info().then((i) => { if (live) setInfo(i); }).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loaded once for the page
  }, [api, roomId]);

  // The photo links last 15 minutes (docs/ROOM-PHOTOS.md "Storage"): fresh ones a minute before they stop working,
  // and at once when the page comes back into view after they have.
  // At most once a minute, so a device clock that runs ahead of the API's cannot make it ask over and over.
  const expiresAt = rp?.expiresAt;
  const renewedAt = useRef(0);
  useEffect(() => {
    if (!api || !roomId || !expiresAt) return;
    const end = Date.parse(expiresAt);
    if (!Number.isFinite(end)) return;
    let live = true;
    const due = () => Math.max(end - RENEW_EARLY_MS, renewedAt.current + RENEW_EARLY_MS);
    const renew = () => {
      renewedAt.current = Date.now();
      // Quietly: a failed renewal leaves the page as it is, and the next action says what went wrong.
      api.roomPhotos(roomId).then((r) => { if (live) { rememberRoomPhotos(r); setRp(r); } }).catch(() => {});
    };
    const timer = setTimeout(renew, Math.max(0, due() - Date.now()));
    const onShow = () => { if (document.visibilityState === 'visible' && Date.now() >= due()) renew(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onShow); };
  }, [api, roomId, expiresAt]);

  const back = <button className="btn ghost imp-back" onClick={() => navigate('/plan')}><ArrowLeft size={18} /> Plan</button>;
  const frame = (body: React.ReactNode) => (
    <div className="page imp rp" data-step="photos">
      <div className="imp-inner">
        {back}
        <h1 className="page-title">Photos · {room?.name ?? 'this room'}</h1>
        <section className="imp-card" aria-live="polite">
          {body}
          {error && <p className="notice warn imp-error" role="alert"><CircleAlert size={16} aria-hidden="true" /> {error}</p>}
        </section>
      </div>
    </div>
  );

  if (!api) {
    return frame(<>
      <p className="notice info"><Info size={16} aria-hidden="true" /> In the demo Lumen can't keep photos. Sign in to see this room's photos.</p>
      <div className="imp-actions"><button className="btn primary large" onClick={() => navigate('/plan')}>Back to the Plan</button></div>
    </>);
  }
  if ((ready && !room) || !roomId || !roomPhotosSupported(roomId)) {
    return frame(<>
      <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> Lumen can't find that room in your plan. Pick it again in the Plan.</p>
      <div className="imp-actions"><button className="btn primary large" onClick={() => navigate('/plan')}>Back to the Plan</button></div>
    </>);
  }
  if (!room || !rp) return frame(<p className="imp-help" role="status">Opening the photos…</p>);

  const photos = rp.photos;
  const max = rp.limits?.photosPerRoom ?? PHOTOS_PER_ROOM;
  const full = photos.length >= max;
  const lr = rp.lastRead;
  const answered = askAnswered(lr, photos);
  const fresh = newSinceRead(lr, photos);
  const state = readState(rp, info);
  const partial = partialReadWords(lr, photos);
  const readFirst = photos.length > 0 && (fresh > 0 || answered.size > 0 || partial !== null);
  const confidence = confidenceWords(lr?.confidence);
  const asks = lr?.missing ?? [];
  const open = asks.filter((m) => !answered.has(m.id));

  const readAgain = async () => {
    if (!state.can) { fail(state.why ?? 'Try again.'); return; }
    setBusy(true);
    try { await readRoomAgain(api, store.get().layout, room.id); } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const doDelete = async () => {
    const c = confirm;
    if (!c) return;
    setBusy(true);
    try {
      if (c.kind === 'one') got(await api.deleteRoomPhoto(room.id, c.photo.id));
      else {
        await api.deleteAllRoomPhotos(room.id);
        forgetRoomPhotos(room.id);
        setRp({ ...rp, photos: [], lastRead: null });
      }
      setConfirm(null);
      setView(null);
      playSound('success');
    } catch (e) { setConfirm(null); fail(e); } finally { setBusy(false); }
  };

  const take = (goal: Parameters<typeof TakePhotoButton>[0]['goal'], label: string, extra: Partial<Parameters<typeof TakePhotoButton>[0]> = {}) => (
    <TakePhotoButton keeper={keeper} layout={layout} room={room} goal={goal} label={label} onKept={got} onError={fail} {...extra} />
  );

  return frame(<>
    <p className="imp-lead rp-line" data-testid="photos-line">{photosLine(rp)}</p>
    {confidence && <p className="rp-sure" data-testid="room-sure">{confidence}</p>}
    {partial && <p className="rp-sure" data-testid="read-partial">{partial}</p>}
    {rp.reading && (
      <div className="notice info rp-reading" role="status"><Info size={16} aria-hidden="true" />
        <span>Lumen is reading this room… <button className="btn ghost" onClick={() => navigate(`/plan/import?room=${encodeURIComponent(room.id)}&job=${encodeURIComponent(rp.reading!.jobId)}`)}>See how it is going</button></span>
      </div>
    )}

    {asks.length > 0 && (
      <section className="rp-asks" aria-labelledby="rp-asks-title" data-testid="missing-photos">
        <h2 className="rp-asks-title" id="rp-asks-title">To make this exact, take these photos:</h2>
        <ol className="rp-ask-list">
          {asks.map((m) => {
            const done = answered.has(m.id);
            return (
              <li key={m.id} className="rp-ask" data-done={done || undefined}>
                <MiniPlan layout={layout} room={room} mark={{ wall: m.wall, corner: m.corner }} label={m.wall !== null ? `Plan of the ${room.name}. Wall ${m.wall + 1} is marked.` : m.corner !== null ? `Plan of the ${room.name}. Corner ${m.corner + 1} is marked.` : `Plan of the ${room.name}.`} />
                <div className="rp-ask-say">
                  <p>{m.text}</p>
                  {done
                    ? <p className="rp-ask-done" role="status"><Check size={16} aria-hidden="true" /> You took this one</p>
                    : take({ kind: 'asks', asks: [m] }, 'Take this photo', { className: 'btn primary large', disabled: full })}
                </div>
              </li>
            );
          })}
        </ol>
        {open.length > 1 && take({ kind: 'asks', asks: open }, 'Take them all', { className: 'btn large', disabled: full })}
      </section>
    )}

    {photos.length > 0 ? (
      <ul className="rp-grid" aria-label={`Photos of the ${room.name}`}>
        {photos.map((ph, i) => (
          <li key={ph.id} className="rp-tile" data-testid="room-photo">
            <button className="rp-pic" onClick={() => setView(i)} aria-label={`Open photo ${i + 1}`}>
              <img src={ph.thumbUrl} alt="" loading="lazy" />
              <span className="rp-num" aria-hidden="true">{i + 1}</span>
            </button>
            <p className="rp-words">{photoWords(ph) || 'A photo you added.'}</p>
            {ph.replacedAt && <p className="rp-changed">Changed {timeAgo(ph.replacedAt)}</p>}
            <div className="rp-tile-actions">
              {take({ kind: 'replace', photo: ph, number: i + 1 }, 'Replace', { className: 'btn rp-act', icon: <RefreshCw size={16} aria-hidden="true" />, ariaLabel: `Replace photo ${i + 1}` })}
              <button className="btn rp-act" data-danger onClick={() => setConfirm({ kind: 'one', photo: ph })} aria-label={`Delete photo ${i + 1}`}>
                <Trash2 size={16} aria-hidden="true" /> Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    ) : (
      <p className="imp-help">This room has no photos yet. Add some, and Lumen can read the room from them.</p>
    )}

    <div className="imp-actions rp-main">
      {take({ kind: 'add' }, 'Add photos', { className: photos.length ? 'btn large' : 'btn primary large', disabled: full })}
      {photos.length > 0 && (
        <button className={readFirst ? 'btn primary large' : 'btn large'} onClick={() => void readAgain()} disabled={busy || !!rp.reading}>
          <RotateCcw size={18} aria-hidden="true" /> Read the room again
        </button>
      )}
      <button className="btn large" onClick={() => navigate(`/plan/import?room=${encodeURIComponent(room.id)}`)}><Camera size={18} aria-hidden="true" /> Take all photos again</button>
    </div>
    {full && <p className="imp-help">This room has {max} photos. Delete some to add more.</p>}
    {photos.length > 0 && (
      <p className="imp-cost" data-testid="read-cost">
        {state.can ? `Uses 1 of today's AI reads (${state.left} left). ${costText(info)}` : state.why}
      </p>
    )}
    {photos.length > 0 && (
      <div className="imp-actions rp-end">
        <button className="btn large" data-danger onClick={() => setConfirm({ kind: 'all' })}><Trash2 size={18} aria-hidden="true" /> Delete all photos</button>
      </div>
    )}

    {confirm && (
      <ConfirmDialog
        title={confirm.kind === 'one' ? 'Delete this photo?' : `Delete all ${photos.length} photos of ${room.name}?`}
        confirmLabel={confirm.kind === 'one' ? 'Yes, delete it' : 'Yes, delete them'} cancelLabel="Keep"
        onConfirm={() => void doDelete()} onCancel={() => setConfirm(null)} busy={busy}>
        <p>{confirm.kind === 'one' ? 'It is gone for good.' : 'They are gone for good. The furniture stays.'}</p>
      </ConfirmDialog>
    )}
    {view !== null && photos[view] && (
      <Viewer photos={photos} at={view} room={room.name} onAt={setView} onClose={() => setView(null)} />
    )}
  </>);
}

/** One photo full size, with Previous and Next. */
function Viewer({ photos, at, room, onAt, onClose }: { photos: RoomPhoto[]; at: number; room: string; onAt: (i: number) => void; onClose: () => void }) {
  const ph = photos[at]!;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && at > 0) onAt(at - 1);
      else if (e.key === 'ArrowRight' && at < photos.length - 1) onAt(at + 1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [at, photos.length, onAt, onClose]);
  return createPortal(
    <div className="confirm-backdrop rp-viewer" role="dialog" aria-modal="true" aria-label={`Photo ${at + 1} of ${photos.length}`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <figure className="rp-viewer-box">
        <img src={ph.url} alt={`Photo ${at + 1} of the ${room}`} />
        <figcaption>{at + 1} of {photos.length}{photoWords(ph) ? ` · ${photoWords(ph)}` : ''}</figcaption>
        <div className="imp-actions">
          <button className="btn large" onClick={() => onAt(at - 1)} disabled={at === 0}><ChevronLeft size={18} aria-hidden="true" /> Previous</button>
          <button className="btn large" onClick={() => onAt(at + 1)} disabled={at >= photos.length - 1}>Next <ChevronRight size={18} aria-hidden="true" /></button>
          <button className="btn primary large" onClick={onClose}><X size={18} aria-hidden="true" /> Close</button>
        </div>
      </figure>
    </div>,
    document.body,
  );
}
