import { Check, CircleAlert, Laptop } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { reencodeImage } from '../../lib/import-image';
import { codeIsGone, createSnapApi, snapErrorText, takeSnapCode, type SnapSession, type TourAt } from '../../lib/phone-pairing';
import { playSound } from '../../lib/sound';
import { BrandMark } from '../BrandMark';
import type { Picture } from '../import/PlanImage';
import { TourStep } from '../import/TourStep';

type State =
  | { id: 'loading' }
  | { id: 'tour'; session: SnapSession }
  | { id: 'finishing'; error?: string }
  | { id: 'done' }
  | { id: 'gone'; text: string };

async function toPicture(file: Blob): Promise<Picture> {
  const r = await reencodeImage(file); // JPEG, at most 2048 px, no EXIF or GPS: the same as on the computer
  return { ...r, url: URL.createObjectURL(r.blob) };
}

/**
 * `/snap#<code>`: the phone's page for the photo tour (docs/LAYOUT-IMPORT.md "Phone camera"). No sign-in: the
 * code from the computer's QR code opens that one scan's tour. The same guided tour as on the computer; the
 * photos go to the computer, which starts the room reads.
 */
export function SnapPage({ apiBase }: { apiBase: string | null }) {
  const [code] = useState(() => takeSnapCode(location, sessionStorage, () => history.replaceState(null, '', '/snap')));
  const api = useMemo(() => (apiBase && code ? createSnapApi(apiBase, code) : null), [apiBase, code]);
  const [state, setState] = useState<State>(() =>
    !code ? { id: 'gone', text: 'Scan the code on your computer to start.' }
      : !apiBase ? { id: 'gone', text: 'This page works with your own Lumen. Scan the code on your computer.' }
        : { id: 'loading' });
  const at = useRef<TourAt>({ room: 0, shot: 0 });

  // A new code scanned into this same tab only changes the #: start again with it.
  useEffect(() => {
    const onHash = () => { if (takeSnapCode(location, sessionStorage, () => {})) location.replace('/snap'); };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const gone = useCallback((e: unknown) => { setState({ id: 'gone', text: snapErrorText(e) }); playSound('error'); }, []);

  useEffect(() => {
    if (!api) return;
    let live = true;
    api.session().then((session) => {
      if (!live) return;
      at.current = session.at;
      setState(session.done ? { id: 'done' } : { id: 'tour', session });
      playSound('success');
    }).catch((e) => { if (live) gone(e); });
    return () => { live = false; };
  }, [api, gone]);

  const onMove = useCallback((next: TourAt) => {
    at.current = next;
    api?.move(next).catch((e) => { if (codeIsGone(e)) gone(e); });
  }, [api, gone]);

  const upload = useCallback(async (blob: Blob, place: TourAt) => {
    if (!api) throw new Error('no api');
    try { return await api.sendPhoto(blob, place); } catch (e) {
      if (codeIsGone(e)) gone(e);
      throw Object.assign(new Error(snapErrorText(e)), { code: 'snap' });
    }
  }, [api, gone]);

  const finish = useCallback(async () => {
    if (!api) return;
    setState({ id: 'finishing' });
    try {
      await api.move(at.current, true);
      setState({ id: 'done' });
      playSound('success');
    } catch (e) {
      if (codeIsGone(e)) { gone(e); return; }
      setState({ id: 'finishing', error: snapErrorText(e) });
      playSound('error');
    }
  }, [api, gone]);

  let body: React.ReactNode;
  switch (state.id) {
    case 'loading':
      body = <p className="imp-lead" role="status">Opening the photo tour…</p>;
      break;
    case 'tour': {
      const s = state.session;
      const start = s.tour[s.at.room] ? { room: s.at.room, shot: Math.min(s.at.shot, s.tour[s.at.room]!.shots.length - 1) } : { room: 0, shot: 0 };
      body = (
        <TourStep layout={s.plan} tour={s.tour} prepare={toPicture} upload={upload} start={start} onMove={onMove}
          onRoomDone={() => {}} onFinish={() => void finish()} />
      );
      break;
    }
    case 'finishing':
      body = state.error ? (
        <>
          <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> {state.error}</p>
          <div className="imp-actions"><button className="btn primary large" onClick={() => void finish()}>Try again</button></div>
        </>
      ) : <p className="imp-lead" role="status">Telling your computer…</p>;
      break;
    case 'done':
      body = (
        <div className="imp-done snap-done">
          <span className="imp-done-mark" aria-hidden="true"><Check size={22} /></span>
          <h2>Done</h2>
          <p><Laptop size={18} aria-hidden="true" /> Go back to your computer.</p>
        </div>
      );
      break;
    case 'gone':
      body = (
        <div className="imp-done snap-gone">
          <span className="imp-done-mark snap-gone-mark" aria-hidden="true"><CircleAlert size={22} /></span>
          <h2>This code does not work</h2>
          <p role="alert">{state.text}</p>
        </div>
      );
      break;
  }

  return (
    <div className="page imp snap" data-step={state.id}>
      <div className="imp-inner">
        <div className="snap-head"><BrandMark /> <span>Lumen</span></div>
        <h1 className="page-title">Photos of your home</h1>
        <section className="imp-card" aria-live="polite">{body}</section>
      </div>
    </div>
  );
}
