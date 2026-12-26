/**
 * Plan → a window → "Photos of the view" (docs/WINDOW-VIEWS.md "Screens"), route /plan/window?id=<windowId>. The six
 * photos out of one window, day and night, each to the left, straight out and to the right, as a step-by-step
 * guide with what is still missing. On a phone each step opens the camera; on a computer each step picks a file,
 * and "Use my phone" runs the three steps of one time on the phone (a QR code).
 */
import { ArrowLeft, Camera, Check, CircleAlert, FileImage, Info, Smartphone, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HomeLayout, WindowViewAngle, WindowViews, WindowViewTime } from '../../../../shared/contract';
import { reencodeImage } from '../../lib/import-image';
import { importApiFor, importErrorText } from '../../lib/layoutImport';
import { browserWantsPhone, pairingApiFor, phoneTourBody, type PairingApi } from '../../lib/phone-pairing';
import { playSound } from '../../lib/sound';
import {
  ANGLE_WORDS, ANGLES, findView, findWindow, missingViews, refreshWindowViews, rememberWindowViews, stepText, TIME_HINT, TIME_WORDS, TIMES,
  useWindowViews, viewsLine, windowFrame, windowShots, windowViewsId, type WindowFrame,
} from '../../lib/window-views';
import { navigate, useApp, useAppStore } from '../context';
import { ConfirmDialog } from '../settings/ConfirmDialog';
import { PhoneTourSheet, usePhoneTour, useRoomKeeper, type Keeper } from './RoomPhoneDialog';

type Slot = { time: WindowViewTime; angle: WindowViewAngle };

export function WindowViewsPage() {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const [id] = useState(() => windowViewsId(location.search));
  const ref = id ? findWindow(layout, id) : null;
  const frame = ref ? windowFrame(layout, ref.wall, ref.index) : null;
  const room = frame?.roomId ? layout.rooms.find((r) => r.id === frame.roomId) ?? null : null;
  const api = useMemo(() => importApiFor(store.provider), [store]);
  const pairing = useMemo(() => pairingApiFor(store.provider), [store]);
  const keeper = useRoomKeeper(api);
  const views = useWindowViews(id);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Slot | 'all' | null>(null);
  const [phone, setPhone] = useState<WindowViewTime | null>(null);
  const computer = useMemo(() => browserWantsPhone(), []);

  const fail = useCallback((e: unknown) => { setError(importErrorText(e)); playSound('error'); }, []);
  const got = useCallback((wv: WindowViews) => { rememberWindowViews(wv); setError(null); playSound('success'); }, []);

  useEffect(() => {
    if (!api || !id) return;
    let live = true;
    refreshWindowViews(api, true).then(() => { if (live) setLoaded(true); }, (e: unknown) => { if (live) fail(e); });
    return () => { live = false; };
  }, [api, id, fail]);

  // Uploads that never became a view (a skipped step on the phone) go when the owner leaves this page.
  useEffect(() => () => {
    const scanId = keeper.scans?.peek();
    if (api && scanId) api.deletePhotos(scanId).catch((e) => console.warn('The unused uploads were not deleted.', e));
  }, [api, keeper.scans]);

  const title = `Views · ${room ? `${room.name} window` : 'this window'}`;
  const frameOf = (body: React.ReactNode) => (
    <div className="page imp rp wv" data-step="window-views">
      <div className="imp-inner">
        <button className="btn ghost imp-back" onClick={() => navigate('/plan')}><ArrowLeft size={18} /> Plan</button>
        <h1 className="page-title">{title}</h1>
        <section className="imp-card" aria-live="polite">
          {body}
          {error && <p className="notice warn imp-error" role="alert"><CircleAlert size={16} aria-hidden="true" /> {error}</p>}
        </section>
      </div>
    </div>
  );
  const backToPlan = <div className="imp-actions"><button className="btn primary large" onClick={() => navigate('/plan')}>Back to the Plan</button></div>;

  if (!api) {
    return frameOf(<>
      <p className="notice info"><Info size={16} aria-hidden="true" /> In the demo Lumen can't keep photos. Sign in to add the views out of your windows.</p>
      {backToPlan}
    </>);
  }
  // With or without the lights: the pages only show once the plan is read.
  if (!id || !frame) {
    return frameOf(<>
      <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> Lumen can't find that window in your plan. Pick it again in the Plan.</p>
      {backToPlan}
    </>);
  }
  if (!loaded) return frameOf(<p className="imp-help" role="status">Opening the photos…</p>);

  const keepFile = async (slot: Slot, file: Blob) => {
    setBusy(`${slot.time}:${slot.angle}`);
    try {
      const pic = await reencodeImage(file);
      got(await keeper.onScan(async (scanId) => api.keepWindowView(id, slot.time, slot.angle, scanId, await keeper.upload(scanId, pic.blob))));
    } catch (e) { fail(e); } finally { setBusy(null); }
  };

  const doDelete = async () => {
    const c = confirm;
    if (!c) return;
    setBusy('delete');
    try {
      if (c === 'all') {
        await api.deleteWindowViews(id);
        rememberWindowViews({ windowId: id, views: [] });
        playSound('success');
      } else got(await api.deleteWindowView(id, c.time, c.angle));
      setConfirm(null);
    } catch (e) { setConfirm(null); fail(e); } finally { setBusy(null); }
  };

  const missing = missingViews(views);
  return frameOf(<>
    <p className="imp-lead" data-testid="views-line">{viewsLine(views)}</p>
    <p className="imp-help">From inside the room you see these photos out of the window, by day or by night.</p>
    {TIMES.map((time) => {
      const left = missing.filter((m) => m.time === time).length;
      return (
        <section key={time} className="wv-time" aria-labelledby={`wv-${time}`} data-time={time}>
          <h2 className="rp-asks-title" id={`wv-${time}`}>{TIME_WORDS[time]}{left ? ` · ${left} still missing` : <> · <Check size={18} aria-label="all taken" /></>}</h2>
          <p className="imp-help">{TIME_HINT[time]}</p>
          <ol className="wv-steps">
            {ANGLES.map((angle, i) => {
              const v = findView(views, time, angle);
              const key = `${time}:${angle}`;
              return (
                <li key={angle} className="rp-tile wv-step" data-testid="window-view" data-done={!!v || undefined}>
                  {v
                    ? <img className="wv-pic" src={v.thumbUrl} alt={`${TIME_WORDS[time]}, ${ANGLE_WORDS[angle].toLowerCase()}`} />
                    : <div className="wv-pic wv-empty" aria-hidden="true">{i + 1}</div>}
                  <p className="wv-say"><strong>{i + 1}. {ANGLE_WORDS[angle]}</strong> {stepText(angle)}</p>
                  <p className="wv-state">{v ? <><Check size={16} aria-hidden="true" /> Taken</> : 'Still missing'}</p>
                  <div className="rp-tile-actions">
                    <FileButton label={v ? 'Take again' : computer ? 'Pick a file' : 'Take photo'} camera={!computer} busy={busy === key}
                      disabled={!!busy} ariaLabel={`${v ? 'Take again' : 'Take'}: ${TIME_WORDS[time].toLowerCase()}, ${ANGLE_WORDS[angle].toLowerCase()}`}
                      onFile={(f) => void keepFile({ time, angle }, f)} />
                    {v && (
                      <button className="btn rp-act" data-danger disabled={!!busy} onClick={() => setConfirm({ time, angle })}
                        aria-label={`Delete: ${TIME_WORDS[time].toLowerCase()}, ${ANGLE_WORDS[angle].toLowerCase()}`}>
                        <Trash2 size={16} aria-hidden="true" /> Delete
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {computer && pairing && room && (
            <button className="btn large" disabled={!!busy} onClick={() => setPhone(time)}>
              <Smartphone size={18} aria-hidden="true" /> Use my phone for the {time} photos
            </button>
          )}
        </section>
      );
    })}
    {views.length > 0 && (
      <div className="imp-actions rp-end">
        <button className="btn large" data-danger disabled={!!busy} onClick={() => setConfirm('all')}><Trash2 size={18} aria-hidden="true" /> Delete all photos of this window</button>
      </div>
    )}

    {confirm && (
      <ConfirmDialog
        title={confirm === 'all' ? `Delete all ${views.length} photos of this window?` : 'Delete this photo?'}
        confirmLabel={confirm === 'all' ? 'Yes, delete them' : 'Yes, delete it'} cancelLabel="Keep"
        onConfirm={() => void doDelete()} onCancel={() => setConfirm(null)} busy={busy === 'delete'}>
        <p>{confirm === 'all' ? 'They are gone for good. The window stays.' : 'It is gone for good.'}</p>
      </ConfirmDialog>
    )}
    {phone && pairing && room && (
      <WindowPhoneDialog pairing={pairing} keeper={keeper} layout={layout} frame={frame} roomId={room.id} windowId={id} time={phone}
        angles={missing.some((m) => m.time === phone) ? missing.filter((m) => m.time === phone).map((m) => m.angle) : ANGLES}
        onKept={got} onError={fail} onClose={() => setPhone(null)} />
    )}
  </>);
}

/** One step's button: the camera on a phone or tablet, a file on a computer. */
function FileButton(p: { label: string; camera: boolean; busy: boolean; disabled: boolean; ariaLabel: string; onFile: (f: Blob) => void }) {
  const [inputKey, setInputKey] = useState(0);
  return (
    <label className="btn rp-act imp-file" data-busy={p.busy || undefined} aria-disabled={p.disabled || undefined} aria-label={p.ariaLabel}>
      {p.camera ? <Camera size={16} aria-hidden="true" /> : <FileImage size={16} aria-hidden="true" />} {p.busy ? 'Saving…' : p.label}
      <input key={inputKey} type="file" accept="image/*" className="sr-only" disabled={p.disabled}
        {...(p.camera ? { capture: 'environment' as const } : {})}
        onChange={(e) => { const f = e.target.files?.[0]; setInputKey((k) => k + 1); if (f) p.onFile(f); }} />
    </label>
  );
}

/** "Use my phone": the steps of one time on the phone; each photo becomes that step's view as it arrives. */
function WindowPhoneDialog(p: {
  pairing: PairingApi; keeper: Keeper; layout: HomeLayout; frame: WindowFrame; roomId: string; windowId: string;
  time: WindowViewTime; angles: readonly WindowViewAngle[];
  onKept: (wv: WindowViews) => void; onError: (e: unknown) => void; onClose: () => void;
}) {
  const [angles] = useState(p.angles);
  const [body] = useState(() => phoneTourBody(p.layout, [{ roomId: p.roomId, shots: windowShots(p.frame, angles) }]));
  const { code, view, error, scan, closed } = usePhoneTour(p.pairing, p.keeper, body);
  const [kept, setKept] = useState(0);
  const done = useRef(new Map<number, string>());
  const queue = useRef(Promise.resolve());
  const cb = useRef(p);
  cb.current = p;

  useEffect(() => {
    const api = p.keeper.api;
    if (!view || !api || !scan.current) return;
    const scanId = scan.current;
    for (const ph of view.photos) {
      const angle = angles[ph.shot];
      if (ph.room !== 0 || !angle || done.current.get(ph.shot) === ph.photoId) continue;
      done.current.set(ph.shot, ph.photoId);
      queue.current = queue.current.then(async () => {
        if (closed.current) return;
        try {
          cb.current.onKept(await api.keepWindowView(p.windowId, p.time, angle, scanId, ph.photoId));
          setKept((n) => n + 1);
        } catch (e) { cb.current.onError(e); }
      });
    }
  }, [view, angles, p.keeper.api, p.windowId, p.time, scan, closed]);

  return <PhoneTourSheet code={code} view={view} kept={kept} error={error} onClose={p.onClose} />;
}
