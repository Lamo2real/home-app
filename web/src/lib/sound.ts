/**
 * Click sounds (docs/SOUNDS-AND-CURSOR.md): "Droplet" for success, "Step down" for an error, made
 * live with Web Audio (no audio files). One AudioContext, created and resumed on the first user
 * gesture (iOS only lets it start inside one). Sound never breaks the app: every audio error is
 * swallowed. The owner's choice (on/off, volume 0..100) is kept per device in `lumen.sound`.
 */
import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from './storage';

export type SoundName = 'success' | 'error';

/** One sine layer of a sound: frequency (sliding to `to` when given), start and length in seconds, peak gain. */
export type Layer = { freq: number; to?: number; start: number; dur: number; gain: number };

export const RECIPES: Record<SoundName, readonly Layer[]> = {
  // Droplet: a sine sliding 900 → 1700 Hz (exponential), 50 ms.
  success: [{ freq: 900, to: 1700, start: 0, dur: 0.05, gain: 0.45 }],
  // Step down: 440 Hz, then 330 Hz.
  error: [
    { freq: 440, start: 0, dur: 0.09, gain: 0.35 },
    { freq: 330, start: 0.1, dur: 0.16, gain: 0.35 },
  ],
};

/** The same sound plays at most once in this many ms, so a slider drag doesn't machine-gun. */
const THROTTLE_MS = 60;
/** The volume slider's preview plays at most once in this many ms while dragging. */
const PREVIEW_THROTTLE_MS = 150;
const FLOOR = 0.0001;
/** A layer's oscillator stops this long (s) after its envelope ends. */
const TAIL = 0.02;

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
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}

const now = () => performance.now();

function throttled(key: string, gap: number): boolean {
  const t = now();
  const last = lastAt.get(key);
  if (last !== undefined && t - last < gap) return true;
  lastAt.set(key, t);
  return false;
}

/** Schedules one sound's layers at `volume` (0..100). */
function render(name: SoundName, volume: number) {
  const ac = context();
  if (!ac) return;
  // A context the browser holds suspended (no tap yet: iOS, autoplay rules) would keep the sound and
  // play it on the next tap. Drop it instead, unless a tap just happened and is resuming the context.
  if (ac.state !== 'running' && !gestureJustHappened()) return;
  const master = ac.createGain();
  master.gain.value = gainFor(volume);
  master.connect(ac.destination);
  const t0 = ac.currentTime;
  for (const l of RECIPES[name]) {
    const start = t0 + l.start;
    const end = start + l.dur;
    const osc = ac.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(l.freq, start);
    if (l.to) osc.frequency.exponentialRampToValueAtTime(l.to, end);
    const env = ac.createGain();
    env.gain.setValueAtTime(FLOOR, start);
    env.gain.exponentialRampToValueAtTime(l.gain, start + Math.min(0.004, l.dur / 4));
    env.gain.exponentialRampToValueAtTime(FLOOR, end);
    osc.connect(env);
    env.connect(master);
    osc.start(start);
    osc.stop(end + TAIL);
  }
}

/** Plays a click sound, if sounds are on. Never throws. */
export function playSound(name: SoundName): void {
  try {
    const s = getSoundSettings();
    if (!s.on || s.volume <= 0) return;
    if (throttled(name, THROTTLE_MS)) return;
    render(name, s.volume);
  } catch { /* sound never breaks the app */ }
}

/** The volume slider's preview: the success sound at `volume`, at most every 150 ms. */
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
  lastAt.clear();
  settings = null;
  listeners.clear();
  unlockStarted = false;
  lastGestureAt = -Infinity;
}
