import { Laptop, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { importErrorText } from '../../lib/layoutImport';
import { hasCode } from '../../providers/types';
import {
  browserWantsPhone, pairingApiFor, phoneProgress, phoneTourBody, roomsToRead, snapUrl, type PairingApi, type PairingView,
} from '../../lib/phone-pairing';
import { playSound } from '../../lib/sound';
import { useAppStore } from '../context';
import { QrCode } from './QrCode';
import { TourStep, type TourAt } from './TourStep';

type TourProps = ComponentProps<typeof TourStep>;
type Props = TourProps & { scanId: () => Promise<string> };

/** How often the computer asks the API what the phone did. */
export const POLL_MS = 2000;
/** A photo's link is kept this long before a fresh one is used (the API's links last 15 minutes). */
const URL_KEEP_MS = 10 * 60_000;

/**
 * Step 3 (docs/LAYOUT-IMPORT.md "Phone camera"). On a computer the photos are taken with the phone: a QR code
 * first, then each photo as it arrives. "Use this computer's camera instead" is the same tour as before. On a
 * phone or tablet the camera tour starts straight away. Opened again with `start` ("Back to the photos" on the
 * Furniture step, docs/LAYOUT-IMPORT.md "Look back, choose, save"): this device's tour at once, with every photo given.
 */
export function PhotoTour(p: Props) {
  const store = useAppStore();
  const api = useMemo(() => pairingApiFor(store.provider), [store]);
  // `true`: this device's camera from the start. A hand-over: from where the phone got to, with its photos.
  const [here, setHere] = useState<HandOver | true | null>(() => (p.start ? { start: p.start, given: p.given ?? {} } : !api || !browserWantsPhone() ? true : null));
  if (here === true || !api) return <TourStep {...p} />;
  if (here) return <TourStep {...p} start={here.start} given={here.given} />;
  return <PhoneTour {...p} api={api} onHere={setHere} />;
}

type HandOver = { start: TourAt; given: Record<string, { url: string; photoId: string }> };

function PhoneTour(p: Props & { api: PairingApi; onHere: (h: HandOver) => void }) {
  const { api, scanId, tour, onRoomDone, onFinish, onPhotos } = p;
  // The tour as the phone gets it: fixed for this step (the layout does not change while photos are taken).
  const [body] = useState(() => phoneTourBody(p.layout, tour));
  const [code, setCode] = useState<string | null>(null);
  const [view, setView] = useState<PairingView | null>(null);
  const [stopped, setStopped] = useState(false);
  const [renewed, setRenewed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scan = useRef<string | null>(null);
  // Rooms sent to be read, with the photoSignature they were sent with (a room the phone went back to and changed goes again).
  const started = useRef(new Map<number, string>());
  const finished = useRef(false);
  const making = useRef(false);
  const leaving = useRef(false);
  const [goingHere, setGoingHere] = useState(false);
  const urls = useRef(new Map<string, { url: string; at: number }>());

  const newCode = useCallback(async (afterExpiry = false) => {
    if (making.current) return;
    making.current = true;
    setBusy(true);
    try {
      scan.current ??= await scanId();
      const made = await api.create(scan.current, body);
      // The owner already chose this computer's camera while the code was being made: turn it off again.
      if (finished.current) { void api.stop(scan.current).catch(() => {}); return; }
      setCode(made.code);
      setView(made);
      setStopped(false);
      setRenewed(afterExpiry);
      setError(null);
    } catch (e) {
      setError(importErrorText(e));
      playSound('error');
      // No new code: stop asking (an automatic renewal is not tried again) until the owner picks what to do.
      setStopped(true);
      setCode(null);
    } finally {
      making.current = false;
      setBusy(false);
    }
  }, [api, body, scanId]);

  // A code as soon as the step opens; the code stops working when the owner leaves the step.
  useEffect(() => {
    void newCode();
    return () => { if (scan.current && !finished.current) void api.stop(scan.current).catch(() => {}); };
  }, [api, newCode]);

  // Poll while a code is out.
  useEffect(() => {
    if (!code || stopped) return;
    let live = true;
    const tick = async () => {
      if (!scan.current) return;
      try {
        const v = await api.get(scan.current);
        if (live) setView(v);
      } catch (e) {
        if (live && hasCode(e, 'no_pairing')) { setStopped(true); setCode(null); }
      }
    };
    const t = setInterval(() => { void tick(); }, POLL_MS);
    return () => { live = false; clearInterval(t); };
  }, [api, code, stopped]);

  const finish = useCallback((early: boolean, v: PairingView | null) => {
    if (finished.current) return;
    finished.current = true;
    for (const r of roomsToRead(v ?? { at: { room: 0, shot: 0 }, done: true, photos: [] }, tour, started.current, true)) {
      started.current.set(r.index, r.signature);
      if (r.photoIds.length) onRoomDone(r.roomId, r.photoIds, r.byShot);
    }
    if (scan.current) void api.stop(scan.current).catch(() => {});
    if (!early) playSound('success');
    onFinish(early);
  }, [api, onFinish, onRoomDone, tour]);

  // What a new answer means: rooms the phone moved past are read now (as with the computer's camera), a
  // finished phone ends the step, and an old code is swapped for a new one (the photos stay).
  const seen = useRef({ connected: false, photos: 0 });
  useEffect(() => {
    if (!view || finished.current || stopped) return;
    if (view.status === 'stopped') { setStopped(true); setCode(null); return; }
    if (view.status === 'expired') { void newCode(true); return; }
    const connected = view.status !== 'waiting';
    if ((connected && !seen.current.connected) || view.photos.length > seen.current.photos) playSound('success');
    onPhotos?.(Object.fromEntries(view.photos.map((ph) => [`${ph.room}:${ph.shot}`, { url: ph.url, photoId: ph.photoId }])));
    seen.current = { connected: connected || seen.current.connected, photos: view.photos.length };
    for (const r of roomsToRead(view, tour, started.current)) {
      started.current.set(r.index, r.signature);
      if (r.photoIds.length) onRoomDone(r.roomId, r.photoIds, r.byShot);
    }
    if (view.done) finish(false, view);
  }, [view, tour, onRoomDone, onPhotos, finish, newCode, stopped]);

  const stop = async () => {
    setBusy(true);
    try {
      if (scan.current) await api.stop(scan.current);
      setStopped(true);
      setCode(null);
    } catch (e) { setError(importErrorText(e)); playSound('error'); } finally { setBusy(false); }
  };
  // This computer's camera goes on from where the phone got to: rooms the phone finished are read already, and
  // the photos of the room it is in are kept (Stop keeps them on the server too).
  const useHere = async () => {
    if (leaving.current) return;
    leaving.current = true;
    setGoingHere(true);
    let v = view;
    if (scan.current) {
      v = await api.get(scan.current).catch(() => view);
      void api.stop(scan.current).catch(() => {});
    }
    setCode(null);
    const at = v?.at ?? { room: 0, shot: 0 };
    for (const r of roomsToRead(v ?? { at, done: false, photos: [] }, tour, started.current)) {
      started.current.set(r.index, r.signature);
      if (r.photoIds.length) onRoomDone(r.roomId, r.photoIds, r.byShot);
    }
    const given: HandOver['given'] = {};
    for (const ph of v?.photos ?? []) if (ph.room >= at.room) given[`${ph.room}:${ph.shot}`] = { url: ph.url, photoId: ph.photoId };
    finished.current = true; // the step goes on here: leaving PhoneTour must not stop anything again
    p.onHere({ start: at.room < tour.length ? at : { room: 0, shot: 0 }, given });
  };

  const roomName = (id: string) => p.layout.rooms.find((r) => r.id === id)?.name ?? 'Room';
  const photos = (view?.photos ?? []).map((ph) => {
    const kept = urls.current.get(ph.photoId);
    if (!kept || Date.now() - kept.at > URL_KEEP_MS) urls.current.set(ph.photoId, { url: ph.url, at: Date.now() });
    return { ...ph, url: urls.current.get(ph.photoId)!.url };
  });
  const connected = !!view && !stopped && (view.status === 'connected' || view.status === 'done');
  const url = code ? snapUrl(location.origin, code) : null;
  const otherWay = <button className="btn large" onClick={() => void useHere()} disabled={goingHere}><Laptop size={18} aria-hidden="true" /> Use this computer's camera instead</button>;
  const cont = photos.length > 0 && <button className="btn primary large" onClick={() => finish(!view?.done, view)}>Continue</button>;

  return (
    <div className="imp-phone" data-state={stopped ? 'stopped' : connected ? 'connected' : 'waiting'}>
      {stopped ? (
        <>
          <h2 className="imp-phone-title">The code is off</h2>
          <p className="imp-lead">Your phone can't send photos now.</p>
          <div className="imp-actions">
            {cont}
            <button className={photos.length ? 'btn large' : 'btn primary large'} onClick={() => void newCode()} disabled={busy}><Smartphone size={18} aria-hidden="true" /> Show a new code</button>
            {otherWay}
          </div>
        </>
      ) : connected && view ? (
        <>
          <h2 className="imp-phone-title">Your phone is connected</h2>
          <p className="imp-tour-count" role="status" data-testid="phone-progress">{phoneProgress(view, tour, roomName)}</p>
          <p className="imp-help">Follow the steps on your phone. The photos show up here.</p>
        </>
      ) : (
        <>
          <h2 className="imp-phone-title">Take the photos with your phone</h2>
          {renewed && <p className="notice info" role="status">The old code got too old. Here is a new one. Your photos are kept.</p>}
          <div className="imp-qr-row">
            {url ? <QrCode text={url} label="QR code. Scan it with your phone's camera." /> : <div className="imp-qr imp-qr-wait" aria-hidden="true" />}
            <div className="imp-qr-say">
              <p className="imp-lead">Open the camera on your phone and point it at this code.</p>
              <p className="imp-help">The code works for 30 minutes.</p>
            </div>
          </div>
        </>
      )}
      {photos.length > 0 && (
        <ul className="imp-arrived" aria-label="Photos from your phone">
          {photos.map((ph) => (
            <li key={ph.photoId}>
              <img src={ph.url} alt={`Photo ${ph.shot + 1} of the ${roomName(tour[ph.room]?.roomId ?? '')}`} />
            </li>
          ))}
        </ul>
      )}
      {photos.length > 0 && <p className="imp-help" role="status">{photos.length} {photos.length === 1 ? 'photo' : 'photos'} so far</p>}
      {error && <p className="notice warn" role="alert">{error}</p>}
      {!stopped && (
        <div className="imp-tour-foot">
          {cont}
          {otherWay}
          {code && <button className="btn ghost large" onClick={() => void stop()} disabled={busy}>Stop</button>}
        </div>
      )}
    </div>
  );
}
