/**
 * Scan lamps (docs/HUE.md "Scan a lamp"): the camera with a frame that says where the code goes, and under it the lamps
 * scanned so far. As many as you like, one after another; each is looked up at once, so one that is already added is told
 * and never added twice. It calls no API itself: ui/ScanFlow.tsx says what a code is. A photo and typing the 6 characters
 * are beside the camera, which stops on close and when the page is hidden, and starts again on return.
 */
import { ArrowLeft, Camera, Check, Flashlight, ImagePlus, Keyboard, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { lampCode } from '../lib/find-lamps';
import { parseHueQr } from '../lib/hue-qr';
import { browserDecode, fitWithin, MAX_SIDE } from '../lib/import-image';
import { detectDesktopShell } from '../lib/install';
import { qrReaderReady, readQr } from '../lib/qr-read';
import { playSound } from '../lib/sound';
import { Opal, useGlow } from './parts/lamp';
import { LampSign } from './parts/LampSign';
import { dialogKey, dialogOpener, FOCUSABLE, nextFocus } from './settings/ConfirmDialog';
import '../styles/scan-lamp.css';

export type ScanFound = { mac: string; code: string } | { serial: string };
/** What a read code turned out to be. */
export type ScanVerdict = { state: 'new' | 'added' | 'twice'; says: string };
/** A lamp in the tray. `added`: found out a moment later that the home has it, so it is not added again. */
export type ScanItem = { key: string; name: string; what: ScanFound; added?: boolean };

/** Between two looks. A look itself is short, and none is made while an answer is on the screen. */
const LOOK_EVERY_MS = 120;
const FRAME_SIDE = 1080;
/** How long an answer stands in the frame: two green blinks, or long enough to read why not (styles/scan-lamp.css). */
export const GOT_MS = 1100;
export const NOT_MS = 2400;
/** The code just answered stays quiet until it has been out of the picture this long. */
const GONE_MS = 1200;
/** Nothing read for this long: how to hold it. */
const HELP_AFTER_MS = 7000;

const MATTER = 'This is a Matter code. The Hue Bridge can’t use it. Type the 6 characters on the lamp.';
const NOT_A_LAMP = 'That is not a lamp’s code. Look for the square code on the lamp or its box.';
const NO_CAMERA = 'Lumen can’t use the camera. Take a photo of the code, or type the 6 characters.';

/** The picture's pixels, at most `max` on the long side; null while there is no picture yet. */
function pixels(canvas: HTMLCanvasElement, source: CanvasImageSource, w: number, h: number, max: number, square = false): ImageData | null {
  if (!w || !h) return null;
  // The camera shows the middle square of its picture (`square`): what is seen is what is read, at its full sharpness.
  const side = Math.min(w, h), [sw, sh] = square ? [side, side] : [w, h];
  const { width, height } = fitWithin(sw, sh, max);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

/** Escape closes, Tab stays inside, focus goes back where it came from. */
function useDialog(box: RefObject<HTMLElement | null>, onClose: () => void) {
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
  }, [box]);
}

/** The sheet over everything, for each step after the codes. */
export function ScanSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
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

type Says = 'look' | 'check' | 'got' | 'warn' | 'no';

/** Four round corners; an answer fills them with its own light and its sign. */
function Aim({ state }: { state: Says }) {
  return (
    <div className="scan-aim" aria-hidden="true">
      <svg viewBox="0 0 100 100">
        <rect x="3" y="3" width="94" height="94" rx="20" />
        <path className="scan-corners" d="M3 33V23A20 20 0 0 1 23 3H33M67 3H77A20 20 0 0 1 97 23V33M97 67V77A20 20 0 0 1 77 97H67M33 97H23A20 20 0 0 1 3 77V67" />
        {state === 'got' && <path className="scan-mark" d="M34 52L46 64L68 38" />}
        {state === 'warn' && <path className="scan-mark" d="M50 30V54M50 69V69.1" />}
        {state === 'no' && <path className="scan-mark" d="M37 37L63 63M63 37L37 63" />}
      </svg>
    </div>
  );
}

type ScanLampProps = {
  items: readonly ScanItem[];
  /** Looks a code up and, when it is a new lamp, puts it in the tray. */
  onFound: (found: ScanFound) => Promise<ScanVerdict>;
  onRemove: (key: string) => void;
  onNext: () => void;
  onClose: () => void;
  /** The demo's lamp, for a press in place of a code. */
  pretend?: ScanFound;
  /** About the lamp just told as already added: where it is, and the way there. */
  children?: ReactNode;
};

export function ScanLamp({ items, onFound, onRemove, onNext, onClose, pretend, children }: ScanLampProps) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  const glow = useGlow();
  // The Mac app has no words for the camera in its Info.plist: asking for it there would end the app.
  const [desktop] = useState(() => !!detectDesktopShell(navigator.userAgent, window.__LUMEN_DESKTOP__));
  const [ready, setReady] = useState<boolean | null>(null);
  // On a phone the press on "Scan a lamp" was the press for the camera. A computer's points at a face: it waits for one.
  const [wanted, setWanted] = useState(() => !!navigator.mediaDevices?.getUserMedia && !!window.matchMedia?.('(pointer: coarse)').matches);
  const [hidden, setHidden] = useState(() => document.hidden);
  const [says, setSays] = useState<{ state: Says; words: string }>({ state: 'look', words: '' });
  const [help, setHelp] = useState(false);
  const [photo, setPhoto] = useState(false);
  const [reading, setReading] = useState(false);
  const [photoKey, setPhotoKey] = useState(0);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const [bad, setBad] = useState(false);
  /** The phone's own lamp: null where the camera has none. */
  const [torch, setTorch] = useState<boolean | null>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const shot = useRef<HTMLCanvasElement>(null);
  /** An answer is being found or shown: the camera looks at nothing meanwhile. */
  const busy = useRef(false);
  const last = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  /** Goes up with every new thing the person does, and on close: an older photo or answer is then ignored. */
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const found = useRef(onFound);
  found.current = onFound;

  const quiet = () => {
    clearTimeout(timer.current);
    busy.current = false;
    setPhoto(false);
    setSays({ state: 'look', words: '' });
  };
  const show = (state: Says, words: string) => {
    clearTimeout(timer.current);
    setSays({ state, words });
    setHelp(false);
    playSound(state === 'got' ? 'success' : 'error');
    timer.current = setTimeout(quiet, state === 'got' ? GOT_MS : NOT_MS);
  };
  const lookUp = async (what: ScanFound) => {
    const mine = ++attempt.current;
    busy.current = true;
    setSays({ state: 'check', words: 'One moment…' });
    const verdict = await found.current(what);
    if (mine !== attempt.current) return;
    show(verdict.state === 'new' ? 'got' : 'warn', verdict.says);
  };
  const take = (text: string) => {
    const read = parseHueQr(text);
    if (read && !('matter' in read)) { void lookUp(read); return; }
    attempt.current++;
    busy.current = true;
    show('no', read ? MATTER : NOT_A_LAMP);
  };
  const takeRef = useRef(take);
  takeRef.current = take;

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

  // What is still being read or answered when the sheet goes is ignored.
  useEffect(() => () => { attempt.current++; clearTimeout(timer.current); }, []);

  const canScan = !desktop && ready === true;
  const live = canScan && wanted && !hidden;
  useEffect(() => {
    const view = video.current;
    if (!live || !view) return;
    const canvas = document.createElement('canvas');
    let stopped = false;
    let stream: MediaStream | null = null;
    let next: ReturnType<typeof setTimeout> | undefined;
    const slow = setTimeout(() => setHelp(true), HELP_AFTER_MS);
    const stop = () => {
      stopped = true;
      clearTimeout(next);
      clearTimeout(slow);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      track.current = null;
      setTorch(null);
      view.srcObject = null;
    };
    const fail = (words: string) => {
      stop();
      setWanted(false);
      attempt.current++;
      show('no', words);
    };
    const look = async () => {
      if (!busy.current) {
        const image = pixels(canvas, view, view.videoWidth, view.videoHeight, FRAME_SIDE, true);
        const text = image ? await readQr(image) : null;
        if (stopped) return;
        const now = Date.now(), before = last.current;
        const again = text !== null && text === before.text && now - before.at < GONE_MS;
        if (text) last.current = { text, at: now };
        if (text && !again && !busy.current) takeRef.current(text);
      } else if (last.current.text) last.current.at = Date.now();
      next = setTimeout(() => void look(), LOOK_EVERY_MS);
    };
    void (async () => {
      try {
        const got = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
        });
        if (stopped) { got.getTracks().forEach((t) => t.stop()); return; }
        stream = got;
        got.getTracks().forEach((t) => { t.onended = () => { if (!stopped) fail('The camera stopped. Open it again.'); }; });
        const eye = got.getTracks()[0]!;
        // Not every browser can say it, and most computers have no lamp by the camera.
        if ((eye.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) { track.current = eye; setTorch(false); }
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

  const light = async () => {
    const on = !torch;
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorch(on);
    } catch { setTorch(null); }
  };

  const readPhoto = async (file: File) => {
    const mine = ++attempt.current;
    quiet();
    setReading(true);
    setPhotoKey((k) => k + 1); // a fresh input, so the next photo is heard even if it is the same file
    let text: string | null = null;
    let trouble = 'No code found in that photo. Move closer, hold still and take it again, or type the 6 characters.';
    const canvas = document.createElement('canvas');
    try {
      const picture = await browserDecode(file);
      try {
        const image = pixels(canvas, picture.source, picture.width, picture.height, MAX_SIDE);
        if (image) text = await readQr(image);
      } finally {
        picture.close?.();
      }
    } catch {
      trouble = 'That photo doesn’t open here. Take it again, or type the 6 characters.';
    }
    setReading(false);
    if (mine !== attempt.current) return;
    // The answer stands over the photo itself.
    const to = shot.current, side = Math.min(canvas.width, canvas.height);
    if (to) to.getContext('2d')?.drawImage(canvas, (canvas.width - side) / 2, (canvas.height - side) / 2, side, side, 0, 0, to.width, to.height);
    setPhoto(true);
    if (text) take(text);
    else { busy.current = true; show('no', trouble); }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const serial = lampCode(typed);
    setReading(false);
    // A photo still being read is dropped; a lamp being looked up is not.
    if (!serial) { if (reading) attempt.current++; setBad(true); playSound('error'); return; }
    setTyped('');
    void lookUp({ serial });
  };

  const { state } = says;
  const words = says.words || (help ? 'A hand away, and hold still' : 'Put the square code in the frame');
  const fresh = items.filter((i) => !i.added).length;
  const plain = desktop || ready === false;
  return createPortal(
    <div className="confirm-backdrop scan-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} className="scan-lamp scan-room" data-state={state} data-plain={plain || undefined} role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} tabIndex={-1}>
        {!plain && (
          <div className="scan-view">
            <video ref={video} playsInline muted aria-label="Camera" hidden={!wanted || photo} />
            <canvas ref={shot} width={640} height={640} hidden={!photo} />
            {(wanted || photo || state !== 'look') && <Aim state={state} />}
            {!wanted && !photo && state === 'look' && (
              <button type="button" className="btn large primary scan-open" disabled={!canScan} onClick={() => { quiet(); setWanted(true); }}>
                <Camera size={18} aria-hidden="true" /> Open the camera
              </button>
            )}
            <button type="button" className="scan-round scan-leave" aria-label="Close" onClick={onClose}><ArrowLeft size={22} aria-hidden="true" /></button>
            {torch !== null && (
              <button type="button" className="scan-round scan-torch" aria-label="Phone light" aria-pressed={torch} onClick={() => void light()}>
                <Flashlight size={22} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <section className="scan-plate">
          {/* Heard when it changes; the frame's own light says the same to the eye. */}
          {(!plain || state !== 'look') && (wanted || photo || state !== 'look') && (
            <p className="scan-says" role={state === 'warn' || state === 'no' ? 'alert' : 'status'}>{words}</p>
          )}
          <div className="scan-head">
            <h2 className="confirm-title" id={`${id}-h`}>Scan your lamps</h2>
            {plain && <button className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button>}
          </div>
          {children ?? (!items.length && (
            <p className="scan-lead">
              {desktop ? <><b>Scan with your phone.</b> Open Lumen there and scan the lamp. Or type the 6 characters here.</>
                : plain ? 'This device can’t read the square code yet. Type the 6 characters on the lamp.'
                  : 'The square code is on the lamp or its box. Scan as many as you like.'}
            </p>
          ))}
          {items.length > 0 && (
            <ul className="scan-tray" aria-label="Lamps you scanned">
              {items.map((i) => (
                <li key={i.key} className="scan-tile" data-added={i.added || undefined}>
                  <Opal on={!i.added} glow={glow({ mirek: 370, brightness: 80 })}><LampSign kind="bulb" /></Opal>
                  <span className="scan-tile-name">{i.name}</span>
                  {i.added && <span className="scan-tile-sub">Already added</span>}
                  <button type="button" className="scan-out" aria-label={`Take out ${i.name}`} onClick={() => onRemove(i.key)}><span><X size={14} strokeWidth={2.6} aria-hidden="true" /></span></button>
                </li>
              ))}
            </ul>
          )}
          {(typing || plain) && (
            <form className="scan-type" onSubmit={submit} noValidate>
              <label className="set-label" htmlFor={`${id}-code`}>Type the 6 characters</label>
              <div className="scan-type-row">
                <input id={`${id}-code`} className="input" value={typed} placeholder="1A2B3C" maxLength={12}
                  autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="done"
                  aria-invalid={bad || undefined} aria-describedby={bad ? `${id}-bad` : undefined}
                  onChange={(e) => { setTyped(e.target.value); setBad(false); }} />
                <button className="btn large" type="submit" aria-label="Use this code"><Check size={20} aria-hidden="true" /> Use</button>
              </div>
              {bad && <p className="scan-bad" id={`${id}-bad`} role="alert">The code is 6 long: numbers, and letters from A to F.</p>}
            </form>
          )}
          {!plain && (
            <div className="scan-ways">
              <label className="btn imp-file" data-busy={reading || undefined}>
                <ImagePlus size={18} aria-hidden="true" /> {reading ? 'Reading…' : 'Photo'}
                <input key={photoKey} type="file" accept="image/*" capture="environment" className="sr-only" disabled={reading || !canScan} aria-label="Take a photo of the code"
                  onChange={(e) => { const file = e.target.files?.[0]; if (file) void readPhoto(file); }} />
              </label>
              <button type="button" className="btn" aria-expanded={typing} onClick={() => setTyping((t) => !t)}><Keyboard size={18} aria-hidden="true" /> Type it</button>
            </div>
          )}
          {pretend && !items.length && <button type="button" className="btn" onClick={() => void lookUp(pretend)}>Try with a pretend lamp</button>}
          {fresh > 0 && <button type="button" className="btn large primary scan-next" onClick={onNext}>{fresh === 1 ? 'Add this lamp' : `Add ${fresh} lamps`}</button>}
        </section>
      </div>
    </div>,
    document.body,
  );
}
