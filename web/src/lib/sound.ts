/**
 * Click sounds (docs/SOUNDS-AND-CURSOR.md): "Screen Tap" for a click, "Double Buzz" for one that fails, made
 * live with Web Audio (no audio files). `startClickSounds` is the one listener that answers every button, link, switch,
 * tab and menu item; `playSound` is for what the app itself finds out: a failure, or something done without a button.
 * One sound an action. One AudioContext, created and resumed on the first user
 * gesture (iOS only lets it start inside one). Sound never breaks the app: every audio error is
 * swallowed. The owner's choice (on/off, volume 0..100) is kept per device in `lumen.sound`.
 */
import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from './storage';

export type SoundName = 'success' | 'error';

/** One layer of a sound: a tone, or noise through a band-pass filter at `freq` of width `q`; start and length in seconds, peak gain. */
export type Layer = { wave: 'sine' | 'square' | 'noise'; freq: number; q?: number; start: number; dur: number; gain: number };

export const RECIPES: Record<SoundName, readonly Layer[]> = {
  // Screen Tap: a short 1200 Hz tone with a tick of noise on it.
  success: [
    { wave: 'sine', freq: 1200, start: 0, dur: 0.035, gain: 0.5 },
    { wave: 'noise', freq: 3000, q: 2, start: 0, dur: 0.012, gain: 0.3 },
  ],
  // Double Buzz: a low square tone, twice.
  error: [
    { wave: 'square', freq: 150, start: 0, dur: 0.08, gain: 0.3 },
    { wave: 'square', freq: 150, start: 0.11, dur: 0.1, gain: 0.3 },
  ],
};

/** The same sound plays at most once in this many ms, so a slider drag doesn't machine-gun. */
const THROTTLE_MS = 60;
/** The volume slider's preview plays at most once in this many ms while dragging. */
const PREVIEW_THROTTLE_MS = 150;
const FLOOR = 0.0001;
/** A layer's source stops this long (s) after its envelope ends. */
const TAIL = 0.02;
/** A sound starts this long (s) after it is asked for, so a click that fails straight away can still take its tap back. */
const LEAD = 0.02;
/** An error this soon (ms) after a sound began takes that sound's place. */
const STRAIGHT_AWAY_MS = 100;
/** For this long (ms) after a click was heard, "it worked" is about that click and plays nothing more. */
const SAME_ACTION_MS = 2000;

// ---------- the setting ----------

export const SOUND_KEY = 'lumen.sound';
export type SoundSettings = { on: boolean; volume: number };
export const DEFAULT_SOUND: SoundSettings = { on: true, volume: 70 };

/** A whole volume in 0..100. */
const clampVolume = (v: number) => (Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : DEFAULT_SOUND.volume);

/** Overall gain for a volume of 0..100: (volume/100)², so 70 % is 0.49. */
export const gainFor = (volume: number) => (clampVolume(volume) / 100) ** 2;

/** The stored setting, or the default for anything missing or broken. */
export function readSoundSettings(): SoundSettings {
  try {
    const raw = readItem(SOUND_KEY);
    if (!raw) return { ...DEFAULT_SOUND };
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== 'object') return { ...DEFAULT_SOUND };
    return {
      on: typeof o.on === 'boolean' ? o.on : DEFAULT_SOUND.on,
      volume: typeof o.volume === 'number' ? clampVolume(o.volume) : DEFAULT_SOUND.volume,
    };
  } catch {
    return { ...DEFAULT_SOUND };
  }
}

let settings: SoundSettings | null = null;
const listeners = new Set<() => void>();

export function getSoundSettings(): SoundSettings {
  return (settings ??= readSoundSettings());
}

/** Changes the setting; it takes effect for the next sound and is remembered on this device. */
export function setSoundSettings(patch: Partial<SoundSettings>): SoundSettings {
  const cur = getSoundSettings();
  const next: SoundSettings = {
    on: patch.on ?? cur.on,
    volume: patch.volume === undefined ? cur.volume : clampVolume(patch.volume),
  };
  if (next.on === cur.on && next.volume === cur.volume) return cur;
  settings = next;
  if (!next.on) { hush(); newPress(); }
  writeItem(SOUND_KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
  return next;
}

export function subscribeSound(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The sound setting, for React. */
export function useSoundSettings(): SoundSettings {
  return useSyncExternalStore(subscribeSound, getSoundSettings, getSoundSettings);
}

// ---------- playing ----------

type Ctor = new () => AudioContext;
let ctx: AudioContext | null = null;
const lastAt = new Map<string, number>();

function audioCtor(): Ctor | null {
  const g = globalThis as { AudioContext?: Ctor; webkitAudioContext?: Ctor };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/** The one AudioContext, created on first need and resumed if the browser suspended it. */
function context(): AudioContext | null {
  try {
    if (!ctx) {
      const C = audioCtor();
      if (!C) return null;
      ctx = new C();
    }
    // Not only 'suspended': after a call or Siri an iPhone leaves it 'interrupted'.
    if (ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

const now = () => performance.now();

const throttling = (key: string, gap: number) => now() - (lastAt.get(key) ?? -Infinity) < gap;
function throttled(key: string, gap: number): boolean {
  if (throttling(key, gap)) return true;
  lastAt.set(key, now());
  return false;
}

/** The sound that began last, so a failure can take its place; and when a click was heard, until the next press. */
let latest: { master: GainNode; at: number } | null = null;
let heardAt: number | null = null;
/** When a failure was last heard, until the next press: that press is told, so its click adds no tap. */
let failedAt: number | null = null;

/** Something new is pressed: what is heard from here on is about that. A game controller's buttons say so themselves (ui/walk-pad.ts). */
export function newPress(): void {
  heardAt = null;
  failedAt = null;
}

/** Silences the sound that began last. */
function hush() {
  latest?.master.disconnect();
  latest = null;
}

/** What makes a layer's sound: a tone, or a moment of noise through a filter. */
function source(ac: AudioContext, l: Layer, start: number, out: AudioNode): AudioScheduledSourceNode {
  if (l.wave !== 'noise') {
    const osc = ac.createOscillator();
    osc.type = l.wave;
    osc.frequency.setValueAtTime(l.freq, start);
    osc.connect(out);
    return osc;
  }
  const buf = ac.createBuffer(1, Math.ceil(ac.sampleRate * l.dur), ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const band = ac.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = l.freq;
  band.Q.value = l.q ?? 1;
  src.connect(band);
  band.connect(out);
  return src;
}

/** Schedules one sound's layers at `volume` (0..100). True when it will be heard. */
function render(name: SoundName, volume: number): boolean {
  const ac = context();
  if (!ac) return false;
  // A context the browser holds suspended (no tap yet: iOS, autoplay rules) would keep the sound and
  // play it on the next tap. Drop it instead, unless a tap just happened and is resuming the context.
  if (ac.state !== 'running' && !gestureJustHappened()) return false;
  if (ac.state !== 'running') hush(); // what waits for the browser is only the last sound, not all at once
  const master = ac.createGain();
  master.gain.value = gainFor(volume);
  master.connect(ac.destination);
  latest = { master, at: now() };
  const t0 = ac.currentTime + LEAD;
  for (const l of RECIPES[name]) {
    const start = t0 + l.start;
    const end = start + l.dur;
    const env = ac.createGain();
    env.gain.setValueAtTime(FLOOR, start);
    env.gain.exponentialRampToValueAtTime(l.gain, start + Math.min(0.002, l.dur / 4));
    env.gain.exponentialRampToValueAtTime(FLOOR, end);
    env.connect(master);
    const src = source(ac, l, start, env);
    src.start(start);
    src.stop(end + TAIL);
  }
  return true;
}

/**
 * Plays a sound, if sounds are on. Never throws. 'error' takes the place of a tap that has only just begun; 'success' is
 * quiet when the click that asked for it was heard already.
 */
export function playSound(name: SoundName): void {
  try {
    if (name === 'success' && heardAt !== null && now() - heardAt < SAME_ACTION_MS) return;
    const s = getSoundSettings();
    if (!s.on || s.volume <= 0) return;
    if (name === 'error' && latest && now() - latest.at < STRAIGHT_AWAY_MS && !throttling(name, THROTTLE_MS)) hush();
    if (throttled(name, THROTTLE_MS)) return;
    if (render(name, s.volume) && name === 'error') failedAt = now();
  } catch { /* sound never breaks the app */ }
}

/** What answers a click with a sound; `data-press` marks what is pressed but is no control by itself (a room on a picture). A slider and a place to type are not here: their value is what counts. */
const PRESSABLE = ['[data-press]', 'button', 'a[href]', 'summary', 'select', 'label',
  ...['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].map((t) => `input[type='${t}']`),
  ...['button', 'link', 'switch', 'checkbox', 'radio', 'tab', 'option', 'menuitem', 'menuitemradio', 'menuitemcheckbox'].map((r) => `[role='${r}']`)].join(',');

/** The control an event is on, if it is one that is pressed. A label counts as the control it belongs to. */
function pressed(e: Event): Element | null {
  const el = e.target instanceof Element ? e.target.closest(PRESSABLE) : null;
  if (!(el instanceof HTMLLabelElement)) return el;
  return el.control?.matches(PRESSABLE) ? (el.control.matches(':disabled') ? el.control : el) : null;
}
const isOff = (el: Element) => el.matches(':disabled') || !!el.closest("[aria-disabled='true']");

/** A click on something that is pressed: the tap, remembered so that what comes of the click plays nothing more. */
function tap(): void {
  try {
    const s = getSoundSettings();
    if (!s.on || s.volume <= 0) return;
    if (failedAt !== null && now() - failedAt < SAME_ACTION_MS) { heardAt = now(); return; }
    if (throttled('success', THROTTLE_MS) || render('success', s.volume)) heardAt = now();
  } catch { /* sound never breaks the app */ }
}

/**
 * The one place clicks get their sound, for every control on every page, with a finger, a mouse, keys or a gamepad. It hears
 * them before the app does; an app that then says 'error' takes the tap back. A disabled control gets no click from the
 * browser, so its press is heard from the pointer. Call once at app start; returns how to stop.
 */
export function startClickSounds(): () => void {
  let off: { el: Element; x: number; y: number } | null = null;
  const down = (e: PointerEvent) => {
    newPress();
    const el = e.button === 0 && e.target instanceof Element ? e.target.closest(':disabled') : null;
    off = el?.matches(PRESSABLE) ? { el, x: e.clientX, y: e.clientY } : null;
  };
  const up = (e: PointerEvent) => {
    if (off && e.target instanceof Element && e.target.closest(':disabled') === off.el && Math.hypot(e.clientX - off.x, e.clientY - off.y) < 10) playSound('error');
    off = null;
  };
  const cancel = () => { off = null; };
  const click = (e: Event) => { const el = pressed(e); if (el) { if (isOff(el)) playSound('error'); else tap(); } };
  const change = (e: Event) => {
    if (e.target instanceof HTMLSelectElement) tap();
    // A file picked or a photo taken: some time after the click that asked, and an action of its own.
    else if (e.target instanceof HTMLInputElement && e.target.type === 'file') newPress();
  };
  const invalid = () => playSound('error'); // the browser itself refuses a form
  const on: [string, (e: never) => void][] = [['pointerdown', down], ['pointerup', up], ['pointercancel', cancel], ['keydown', newPress], ['click', click], ['change', change], ['invalid', invalid]];
  for (const [type, fn] of on) window.addEventListener(type, fn as EventListener, { capture: true, passive: true });
  return () => { for (const [type, fn] of on) window.removeEventListener(type, fn as EventListener, true); };
}

/** The volume slider's preview: the tap at `volume`, at most every 150 ms. */
export function previewSound(volume: number): void {
  try {
    if (!getSoundSettings().on || clampVolume(volume) <= 0) return;
    if (throttled('preview', PREVIEW_THROTTLE_MS)) return;
    render('success', volume);
  } catch { /* sound never breaks the app */ }
}

/** For the app's other sounds (lib/footsteps.ts): the one AudioContext and how loud they may be; null while sounds are off or the browser holds them back. */
export function soundOut(): { ac: AudioContext; gain: number } | null {
  const s = getSoundSettings();
  if (!s.on || s.volume <= 0) return null;
  const ac = context();
  return ac?.state === 'running' ? { ac, gain: gainFor(s.volume) } : null;
}

let unlockStarted = false;
/** When the last tap/key happened (performance clock), or -Infinity before the first one. */
let lastGestureAt = -Infinity;
const GESTURE_WINDOW_MS = 1000;
function gestureJustHappened(): boolean {
  return now() - lastGestureAt < GESTURE_WINDOW_MS;
}
/**
 * Creates and resumes the AudioContext inside the first user gesture (iOS needs that), then stops
 * listening. Call once at app start.
 */
export function startSoundUnlock(): void {
  if (unlockStarted) return;
  unlockStarted = true;
  const events = ['pointerdown', 'touchend', 'keydown'] as const;
  const unlock = () => {
    lastGestureAt = now();
    const ac = context();
    if (!ac || ac.state === 'running') events.forEach((e) => window.removeEventListener(e, unlock, true));
  };
  events.forEach((e) => window.addEventListener(e, unlock, { capture: true, passive: true }));
  const mark = () => { lastGestureAt = now(); };
  events.forEach((e) => window.addEventListener(e, mark, { capture: true, passive: true }));
}

/** Test hook: forgets the context, the throttle and the cached setting. */
export function resetSoundForTests(): void {
  ctx = null;
  latest = null;
  newPress();
  lastAt.clear();
  settings = null;
  listeners.clear();
  unlockStarted = false;
  lastGestureAt = -Infinity;
}
