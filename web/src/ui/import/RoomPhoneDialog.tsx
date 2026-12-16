/**
 * Taking room photos outside the tour (docs/ROOM-PHOTOS.md "Screens"): "Add photos", "Replace" and Lumen's
 * "Take this photo". Every picture is re-encoded (≤ 2048 px, no metadata), uploaded to this tab's scan, then kept
 * with the room. On a phone or tablet the camera opens straight away; on a computer the owner picks: **Use my
 * phone** (a QR code; each photo is kept as it arrives) or **Pick a file**.
 */
import { Camera, FileImage, Smartphone, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { HomeLayout, LayoutRoom } from '../../../../shared/contract';
import { reencodeImage } from '../../lib/import-image';
import {
  importErrorText, isNoScan, scanKeeper, type ImportApi, type KeepPhoto, type RoomMissingPhoto, type RoomPhoto, type RoomPhotos,
} from '../../lib/layoutImport';
import { browserWantsPhone, pairingApiFor, phoneTourBody, snapUrl, type PairingApi, type PairingView } from '../../lib/phone-pairing';
import { keepForAsk, rememberRoomPhotos, shotInfo } from '../../lib/room-photos';
import { hasCode } from '../../providers/types';
import { againShot, extraShot, missingShot, type Shot } from '../../lib/shot-planner';
import { playSound } from '../../lib/sound';
import { useAppStore } from '../context';
import { QrCode } from './QrCode';

export type Keeper = ReturnType<typeof useRoomKeeper>;

/** What the photos are for. `shot`: where an added photo was taken from and aimed at, when that is known. */
export type PhotoGoal =
  | { kind: 'add'; shot?: Shot }
  | { kind: 'replace'; photo: RoomPhoto; number: number }
  | { kind: 'asks'; asks: RoomMissingPhoto[] };

type Scans = ReturnType<typeof scanKeeper>;
type KeepRoom = Pick<LayoutRoom, 'id' | 'polygon'>;

/**
 * Uploads pictures to this tab's scan and keeps them with a room. A gone or full scan is made new, once. `shared`:
 * the import page's own scan keeper, so both use one scan; without it the scan is deleted when the screen goes.
 */
export function useRoomKeeper(api: ImportApi | null, shared?: Scans | null) {
  const own = useMemo(() => (api && !shared ? scanKeeper(api) : null), [api, shared]);
  const scans = shared ?? own;
  // Its own scan's copies are only needed until they are kept: they go with the screen that made them.
  useEffect(() => () => {
    const id = own?.peek();
    if (api && id) void api.deletePhotos(id).catch(() => {});
  }, [api, own]);
  const onScan = useCallback(async <T,>(fn: (scanId: string) => Promise<T>): Promise<T> => {
    if (!scans) throw new Error('no api');
    const scanId = await scans.get();
    try { return await fn(scanId); } catch (e) {
      if (!isNoScan(e) && !hasCode(e, 'photo_limit')) throw e;
      scans.forget(scanId);
      return fn(await scans.get());
    }
  }, [scans]);

  /** One picture up to `scanId`: its photo id. */
  const upload = useCallback(async (scanId: string, blob: Blob) => {
    if (!api) throw new Error('no api');
    const [ticket] = await api.uploadUrls(scanId, [{ kind: 'photo', bytes: blob.size }]);
    if (!ticket) throw new Error('No upload link came back. Try again.');
    await api.upload(ticket, blob);
    return ticket.photoId;
  }, [api]);

  /** The KeepPhoto for picture `i` of a goal (asks: the i-th ask; past them, an added photo). */
  const keepFor = useCallback((room: KeepRoom, goal: PhotoGoal, photoId: string, i: number): KeepPhoto => {
    if (goal.kind === 'asks' && goal.asks[i]) return keepForAsk(photoId, goal.asks[i]!.text, missingShot(room, goal.asks[i]!));
    return { photoId, shot: goal.kind === 'add' && goal.shot ? shotInfo(goal.shot) : null, source: 'added', ask: null };
  }, []);

  /** Files from this device: re-encoded, uploaded and kept. Replace takes the first file only. */
  const keepFiles = useCallback(async (room: KeepRoom, files: Blob[], goal: PhotoGoal): Promise<RoomPhotos> => {
    if (!api) throw new Error('no api');
    const pics = await Promise.all((goal.kind === 'replace' ? files.slice(0, 1) : files).map((f) => reencodeImage(f)));
    const rp = await onScan(async (scanId) => {
      const ids: string[] = [];
      for (const pic of pics) ids.push(await upload(scanId, pic.blob));
      if (goal.kind === 'replace') return api.replaceRoomPhoto(room.id, goal.photo.id, scanId, ids[0]!);
      return api.addRoomPhotos(room.id, scanId, ids.map((id, i) => keepFor(room, goal, id, i)));
    });
    rememberRoomPhotos(rp);
    return rp;
  }, [api, onScan, upload, keepFor]);

  return { api, scans, keepFiles, keepFor, onScan, upload };
}

/**
 * The button for one goal. Phone or tablet: the label opens the camera. Computer: a small choice, Use my phone
 * (QR code) or Pick a file.
 */
export function TakePhotoButton(p: {
  keeper: Keeper;
  layout: HomeLayout;
  room: LayoutRoom;
  goal: PhotoGoal;
  label: string;
  icon?: ReactNode;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  onKept: (rp: RoomPhotos) => void;
  onError: (text: string) => void;
}) {
  const store = useAppStore();
  const pairing = useMemo(() => pairingApiFor(store.provider), [store]);
  const [busy, setBusy] = useState(false);
  const [choose, setChoose] = useState(false);
  const [phone, setPhone] = useState(false);
  const [inputKey, setInputKey] = useState(0);
  const computer = useMemo(() => browserWantsPhone(), []);
  const many = p.goal.kind === 'add';

  const onFiles = async (list: FileList | null) => {
    setInputKey((k) => k + 1);
    const files = list ? Array.from(list) : [];
    if (!files.length) return;
    setChoose(false);
    setBusy(true);
    try {
      const rp = await p.keeper.keepFiles(p.room, files, p.goal);
      playSound('success');
      p.onKept(rp);
    } catch (e) {
      playSound('error');
      p.onError(importErrorText(e));
    } finally { setBusy(false); }
  };

  const input = (capture: boolean) => (
    <input key={inputKey} type="file" accept="image/*" className="sr-only" disabled={busy || p.disabled} multiple={many && !capture}
      {...(capture ? { capture: 'environment' as const } : {})} onChange={(e) => void onFiles(e.target.files)} />
  );
  const cls = p.className ?? 'btn large';
  const icon = p.icon ?? <Camera size={18} aria-hidden="true" />;

  if (!computer) {
    return (
      <label className={`${cls} imp-file`} data-busy={busy || undefined} aria-disabled={p.disabled || undefined} {...(p.ariaLabel ? { 'aria-label': p.ariaLabel } : {})}>
        {icon} {busy ? 'Saving the photo…' : p.label}
        {input(true)}
      </label>
    );
  }
  return (
    <>
      <button className={cls} onClick={() => setChoose(true)} disabled={busy || p.disabled} data-busy={busy || undefined} {...(p.ariaLabel ? { 'aria-label': p.ariaLabel } : {})}>
        {icon} {busy ? 'Saving the photo…' : p.label}
      </button>
      {choose && (
        <Sheet title={goalTitle(p.goal)} onClose={() => setChoose(false)}>
          <p className="imp-help">Take it with your phone, or pick a photo on this computer.</p>
          <div className="imp-actions">
            {pairing && (
              <button className="btn primary large" onClick={() => { setChoose(false); setPhone(true); }}>
                <Smartphone size={18} aria-hidden="true" /> Use my phone
              </button>
            )}
            <label className={`btn large imp-file${pairing ? '' : ' primary'}`}>
              <FileImage size={18} aria-hidden="true" /> {many ? 'Pick files' : 'Pick a file'}
              {input(false)}
            </label>
          </div>
        </Sheet>
      )}
      {phone && pairing && (
        <RoomPhoneDialog pairing={pairing} keeper={p.keeper} layout={p.layout} room={p.room} goal={p.goal}
          onKept={p.onKept} onClose={() => setPhone(false)} />
      )}
    </>
  );
}

const goalTitle = (g: PhotoGoal) => (g.kind === 'replace' ? `Replace photo ${g.number}` : g.kind === 'asks' ? 'Take this photo' : 'Add photos');

/** The shots the phone shows for a goal. */
export function phoneShots(goal: PhotoGoal, room: Pick<LayoutRoom, 'polygon'>): Shot[] {
  if (goal.kind === 'replace') return [againShot(goal.photo, room)];
  if (goal.kind === 'asks') return goal.asks.slice(0, 20).map((a) => missingShot(room, a));
  return [goal.shot ?? extraShot(room)];
}

/** How often the computer asks the API what the phone sent. */
const POLL_MS = 2000;

/**
 * A phone tour on this tab's scan for as long as the caller is open: a code for the QR, then where the phone is and
 * what it sent (polled). The code stops working when the caller closes. Shared by room photos and window views.
 */
export function usePhoneTour(pairing: PairingApi, keeper: Keeper, body: Parameters<PairingApi['create']>[1]) {
  const [code, setCode] = useState<string | null>(null);
  const [view, setView] = useState<PairingView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scan = useRef<string | null>(null);
  const closed = useRef(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const made = await keeper.onScan(async (scanId) => { const m = await pairing.create(scanId, body); scan.current = scanId; return m; });
        if (!live) { if (scan.current) void pairing.stop(scan.current).catch(() => {}); return; }
        setCode(made.code);
        setView(made);
      } catch (e) {
        if (live) { setError(importErrorText(e)); playSound('error'); }
      }
    })();
    return () => { live = false; closed.current = true; if (scan.current) void pairing.stop(scan.current).catch(() => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one pairing for the caller's life
  }, []);

  useEffect(() => {
    if (!code) return;
    let live = true;
    const t = setInterval(() => {
      if (!scan.current) return;
      pairing.get(scan.current).then((v) => { if (live) setView(v); }).catch((e) => {
        if (live && hasCode(e, 'no_pairing')) { setCode(null); setError('The code is off. Close this and try again.'); }
      });
    }, POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [code, pairing]);

  return { code, view, error, setError, scan, closed };
}

/** The phone dialog: the QR code until the phone is connected, how many photos were kept, Done. */
export function PhoneTourSheet({ code, view, kept, error, onClose }: { code: string | null; view: PairingView | null; kept: number; error: string | null; onClose: () => void }) {
  const url = code ? snapUrl(location.origin, code) : null;
  const connected = view?.status === 'connected' || view?.status === 'done';
  return (
    <Sheet title="Take it with your phone" onClose={onClose} wide>
      {connected
        ? <p className="imp-lead" role="status">Your phone is connected. Follow the steps on it. Each photo is kept here as it arrives.</p>
        : (
          <div className="imp-qr-row">
            {url ? <QrCode text={url} label="QR code. Scan it with your phone's camera." /> : <div className="imp-qr imp-qr-wait" aria-hidden="true" />}
            <div className="imp-qr-say">
              <p className="imp-lead">Open the camera on your phone and point it at this code.</p>
              <p className="imp-help">The code works for 30 minutes.</p>
            </div>
          </div>
        )}
      <p className="imp-help" role="status" data-testid="phone-kept">{kept ? `${kept} ${kept === 1 ? 'photo' : 'photos'} kept` : 'No photos yet.'}</p>
      {error && <p className="notice warn" role="alert">{error}</p>}
      <div className="imp-actions">
        <button className="btn primary large" onClick={onClose}>Done</button>
      </div>
    </Sheet>
  );
}

/**
 * "Use my phone": a QR code for a one-room tour on this tab's scan. Each photo that arrives is kept once (added,
 * or put in the photo's place for Replace); a shot taken again on the phone replaces what was kept for it.
 */
export function RoomPhoneDialog(p: {
  pairing: PairingApi;
  keeper: Keeper;
  layout: HomeLayout;
  room: LayoutRoom;
  goal: PhotoGoal;
  onKept: (rp: RoomPhotos) => void;
  onClose: () => void;
}) {
  const { pairing, keeper, goal, room } = p;
  const [shots] = useState(() => phoneShots(goal, room));
  const [body] = useState(() => phoneTourBody(p.layout, [{ roomId: room.id, shots }]));
  const { code, view, error, setError, scan, closed } = usePhoneTour(pairing, keeper, body);
  const [kept, setKept] = useState(0);
  // Shot index → what was kept for it: the photo id that arrived, and the slot it went into.
  const done = useRef(new Map<number, { photoId: string; slotId: string | null }>());
  const queue = useRef(Promise.resolve());
  const onKept = useRef(p.onKept);
  onKept.current = p.onKept;

  // Each new arrival is kept, one at a time, in the order they came.
  useEffect(() => {
    const api = keeper.api;
    if (!view || !api || !scan.current) return;
    const scanId = scan.current;
    for (const ph of view.photos) {
      if (ph.room !== 0) continue;
      const before = done.current.get(ph.shot);
      if (before?.photoId === ph.photoId) continue;
      done.current.set(ph.shot, { photoId: ph.photoId, slotId: before?.slotId ?? null });
      queue.current = queue.current.then(async () => {
        if (closed.current) return;
        try {
          const entry = done.current.get(ph.shot)!;
          const slot = goal.kind === 'replace' && ph.shot === 0 ? goal.photo.id : entry.slotId;
          let rp: RoomPhotos;
          if (slot) {
            rp = await api.replaceRoomPhoto(room.id, slot, scanId, ph.photoId);
          } else {
            const had = new Set((await api.roomPhotos(room.id)).photos.map((x) => x.id));
            const k = keeper.keepFor(room, goal, ph.photoId, ph.shot);
            if (goal.kind !== 'asks' || !goal.asks[ph.shot]) k.shot = ph.shot < shots.length ? shotInfo(shots[ph.shot]!) : null;
            rp = await api.addRoomPhotos(room.id, scanId, [k]);
            entry.slotId = rp.photos.find((x) => !had.has(x.id))?.id ?? null;
          }
          rememberRoomPhotos(rp);
          setKept((n) => n + 1);
          playSound('success');
          onKept.current(rp);
        } catch (e) {
          setError(importErrorText(e));
          playSound('error');
        }
      });
    }
  }, [view, keeper, goal, room, shots, scan, closed, setError]);

  return <PhoneTourSheet code={code} view={view} kept={kept} error={error} onClose={p.onClose} />;
}

/** A small dialog over the page: a title, a Close button, Escape closes it. */
function Sheet({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  const close = useRef(onClose);
  close.current = onClose;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close.current(); } };
    document.addEventListener('keydown', onKey);
    box.current?.querySelector<HTMLElement>('button, label')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return createPortal(
    <div className="confirm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className={`confirm glass rp-sheet${wide ? ' rp-sheet-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="rp-sheet-head">
          <h2 className="confirm-title">{title}</h2>
          <button className="btn ghost rp-close" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
