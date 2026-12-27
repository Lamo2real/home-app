/**
 * Scan a lamp (docs/HUE.md "Scan a lamp"): a sheet with the camera, "Take a photo" and typing the 6
 * characters. It only says what it found; it calls no API. The camera starts on a tap, stops when something is found,
 * on close and when the page is hidden, and starts again on return. The page's address is not changed while it is on.
 */
import { Camera, ImagePlus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { lampCode } from '../lib/find-lamps';
import { parseHueQr } from '../lib/hue-qr';
import { browserDecode, fitWithin, MAX_SIDE } from '../lib/import-image';
import { detectDesktopShell } from '../lib/install';
import { qrReaderReady, readQr } from '../lib/qr-read';
import { playSound } from '../lib/sound';
import { dialogKey, dialogOpener, FOCUSABLE, nextFocus } from './settings/ConfirmDialog';
import '../styles/scan-lamp.css';

export type ScanFound = { mac: string; code: string } | { serial: string };

const LOOK_EVERY_MS = 250;
const FRAME_SIDE = 1280;

const MATTER = 'This is a Matter code. The Hue Bridge can’t use it. Type the 6 characters on the lamp.';
const NOT_A_LAMP = 'That is not a lamp’s code. Look for the square code on the lamp or its box.';
const NO_CAMERA = 'Lumen can’t use the camera. Take a photo of the code, or type the 6 characters.';

/** The picture's pixels, at most `max` on the long side; null while there is no picture yet. */
function pixels(canvas: HTMLCanvasElement, source: CanvasImageSource, w: number, h: number, max: number): ImageData | null {
  if (!w || !h) return null;
  const { width, height } = fitWithin(w, h, max);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

/** The sheet over everything: Escape closes, Tab stays inside, focus goes back where it came from. */
export function ScanSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = dialogOpener();
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const what = dialogKey(e.key);
      if (what === 'cancel') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      if (what !== 'trap' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const next = nextFocus(items.length, items.indexOf(document.activeElement as HTMLElement), e.shiftKey);
      if (next < 0) return;
      e.preventDefault();
      items[next]!.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);
  return createPortal(
    <div className="confirm-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="confirm glass scan-lamp" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} tabIndex={-1}>
        <div className="scan-head">
          <h2 className="confirm-title" id={`${id}-h`}>{title}</h2>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** `children`: one more way in, under the camera and the photo (the demo's pretend lamp). */
export function ScanLamp({ onFound, onClose, children }: { onFound: (found: ScanFound) => void; onClose: () => void; children?: ReactNode }) {
  const id = useId();
  // The Mac app has no words for the camera in its Info.plist: asking for it there would end the app.
  const [desktop] = useState(() => !!detectDesktopShell(navigator.userAgent, window.__LUMEN_DESKTOP__));
  const [ready, setReady] = useState<boolean | null>(null);
  const [wanted, setWanted] = useState(false);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [note, setNote] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [photoKey, setPhotoKey] = useState(0);
  const [typed, setTyped] = useState('');
  const [bad, setBad] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const said = useRef<string | null>(null);
  /** Goes up with every new thing the person does, and on close: an older photo still being read is then ignored. */
  const attempt = useRef(0);
  const found = useRef(onFound);
  found.current = onFound;

  /** What went wrong, with a buzz; the same words again stay quiet (the camera sees the same code over and over). */
  const say = (words: string) => {
    if (said.current === words) return;
    said.current = words;
    setNote(words);
    playSound('error');
  };
  const fresh = () => {
    said.current = null;
    setNote(null);
    setBad(false);
    setReading(false);
    return ++attempt.current;
  };
  const report = (what: ScanFound) => {
    attempt.current++;
    setWanted(false);
    playSound('success');
    found.current(what);
  };
  /** True when the read text is a Hue lamp's code (and it has been passed on). */
  const take = (text: string): boolean => {
    const got = parseHueQr(text);
    if (got && !('matter' in got)) { report(got); return true; }
    say(got ? MATTER : NOT_A_LAMP);
    return false;
  };

  useEffect(() => {
    if (desktop) return;
    let gone = false;
    void qrReaderReady().then((r) => { if (!gone) setReady(r); });
    return () => { gone = true; };
  }, [desktop]);

  useEffect(() => {
    const seen = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, []);

  const live = wanted && !hidden;
  useEffect(() => {
    const view = video.current;
    if (!live || !view) return;
    const canvas = document.createElement('canvas');
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      view.srcObject = null;
    };
    const fail = (words: string) => {
      stop();
      setWanted(false);
      say(words);
    };
    const look = async () => {
      const image = pixels(canvas, view, view.videoWidth, view.videoHeight, FRAME_SIDE);
      const text = image ? await readQr(image) : null;
      if (stopped) return;
      if (text && take(text)) { stop(); return; }
      timer = setTimeout(() => void look(), LOOK_EVERY_MS);
    };
    void (async () => {
      try {
        const got = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
        });
        if (stopped) { got.getTracks().forEach((t) => t.stop()); return; }
        stream = got;
        got.getTracks().forEach((t) => { t.onended = () => { if (!stopped) fail('The camera stopped. Open it again.'); }; });
        view.muted = true;
        view.setAttribute('muted', '');
        view.srcObject = got;
        await view.play();
        if (!stopped) void look();
      } catch {
        if (!stopped) fail(NO_CAMERA);
      }
    })();
    return stop;
  }, [live]);

  // A photo still being read when the sheet goes is ignored.
  useEffect(() => () => { attempt.current++; }, []);

  const photo = async (file: File) => {
    const mine = fresh();
    setReading(true);
    setPhotoKey((k) => k + 1); // a fresh input, so the next photo is heard even if it is the same file
    let text: string | null = null;
    let trouble = 'No code found in that photo. Move closer, hold still and take it again, or type the 6 characters.';
    try {
      const picture = await browserDecode(file);
      try {
        const image = pixels(document.createElement('canvas'), picture.source, picture.width, picture.height, MAX_SIDE);
        if (image) text = await readQr(image);
      } finally {
        picture.close?.();
      }
    } catch {
      trouble = 'That photo doesn’t open here. Take it again, or type the 6 characters.';
    }
    if (mine !== attempt.current) return;
    setReading(false);
    if (text) take(text);
    else say(trouble);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const serial = lampCode(typed);
    fresh();
    if (!serial) { setBad(true); playSound('error'); return; }
    report({ serial });
  };

  const canScan = !desktop && ready === true;
  return (
    <ScanSheet title="Scan a lamp" onClose={onClose}>
      {desktop && <p><b>Scan with your phone.</b> Open Lumen there and scan the lamp. Or type the 6 characters here.</p>}
      {!desktop && ready === false && <p>This device can’t read the square code yet. Type the 6 characters on the lamp.</p>}
      {canScan && (
        <>
          <p>Point the camera at the square code on the lamp or its box.</p>
          {wanted && (
            <div className="scan-view">
              <video ref={video} playsInline muted aria-label="Camera" />
            </div>
          )}
          <div className="scan-keys">
            {!wanted && (
              <button className="btn large primary" onClick={() => { fresh(); setWanted(true); }}>
                <Camera size={18} aria-hidden="true" /> Open the camera
              </button>
            )}
            <label className="btn large imp-file" data-busy={reading || undefined}>
              <ImagePlus size={18} aria-hidden="true" /> {reading ? 'Reading the photo…' : 'Take a photo'}
              <input key={photoKey} type="file" accept="image/*" capture="environment" className="sr-only" disabled={reading}
                onClick={() => setWanted(false)} onChange={(e) => { const file = e.target.files?.[0]; if (file) void photo(file); }} />
            </label>
          </div>
        </>
      )}
      {note && <p className="notice warn" role="alert">{note}</p>}
      {children}
      <form className="scan-type" onSubmit={submit} noValidate>
        <label className="set-label" htmlFor={`${id}-code`}>Type the 6 characters</label>
        <input id={`${id}-code`} className="input" value={typed} placeholder="1A2B3C" maxLength={12}
          autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done"
          aria-invalid={bad || undefined} aria-describedby={bad ? `${id}-bad` : undefined}
          onChange={(e) => { setTyped(e.target.value); setBad(false); }} />
        {bad && <p className="scan-bad" id={`${id}-bad`} role="alert">The code is 6 long: numbers, and letters from A to F.</p>}
        <button className="btn large" type="submit">Use this code</button>
      </form>
    </ScanSheet>
  );
}
