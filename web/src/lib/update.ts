/**
 * The "new version" pop-up (docs/UPDATES.md). The service worker installs a new build and waits; this
 * module finds the waiting worker, decides whether the pop-up is due (snoozed per version for 6 hours or
 * until the next launch), and on Update now tells the worker to take over and reloads once.
 */
import { useSyncExternalStore } from 'react';
import { playSound } from './sound';

export const SNOOZE_KEY = 'lumen.update.snooze';
export const SNOOZE_MS = 6 * 60 * 60 * 1000;
export const CHECK_EVERY_MS = 30 * 60 * 1000;
/** sessionStorage: when this tab last reloaded for an update. */
export const RELOAD_KEY = 'lumen.update.reloadedAt';
/** A second update reload within this long is a loop: don't. */
export const RELOAD_GUARD_MS = 15_000;

export type Snooze = { version: string; until: number; launch: string };

export function readSnooze(raw: string | null): Snooze | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Snooze>;
    if (typeof v.version === 'string' && typeof v.until === 'number') return { version: v.version, until: v.until, launch: String(v.launch ?? '') };
  } catch { /* broken: not snoozed */ }
  return null;
}

/** Later holds for this version until 6 hours have passed or Lumen is opened again, whichever is first. */
export function isSnoozed(s: Snooze | null, version: string, now: number, launch: string): boolean {
  return !!s && s.version === version && s.launch === launch && now < s.until;
}

export function makeSnooze(version: string, now: number, launch: string): Snooze {
  return { version, until: now + SNOOZE_MS, launch };
}

/** The reload-loop guard: reload unless this tab already reloaded for an update moments ago. */
export function mayReload(lastAt: number | null, now: number): boolean {
  if (lastAt === null || !Number.isFinite(lastAt)) return true;
  if (lastAt > now) return true; // the clock went back: don't get stuck
  return now - lastAt > RELOAD_GUARD_MS;
}

// ---------- the store ----------

export type UpdateSnapshot = {
  /** A new version is waiting and not snoozed: show the pop-up. */
  available: boolean;
  /** A new version is waiting at all. */
  waiting: boolean;
  version: string | null;
  /** Service workers run here (production build, supporting browser). */
  supported: boolean;
};

/** This launch of Lumen (one page load). */
const LAUNCH = Math.random().toString(36).slice(2) + Date.now().toString(36);

let reg: ServiceWorkerRegistration | null = null;
let container: ServiceWorkerContainer | null = null;
let waitingWorker: ServiceWorker | null = null;
let version: string | null = null;
let requested = false;
let started = false;
let snap: UpdateSnapshot = { available: false, waiting: false, version: null, supported: false };
const listeners = new Set<() => void>();
let timers: ReturnType<typeof setInterval>[] = [];
let offs: (() => void)[] = [];

const local = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const session = (): Storage | null => { try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; } };

function publish() {
  const waiting = !!waitingWorker;
  // Not until the worker has said which build it is (askVersion answers within 1.5 s), so Later always
  // snoozes the real version and the pop-up doesn't come straight back.
  const known = version !== null;
  const snoozed = version !== null && isSnoozed(readSnooze(local()?.getItem(SNOOZE_KEY) ?? null), version, Date.now(), LAUNCH);
  const next: UpdateSnapshot = { available: waiting && known && !snoozed, waiting, version, supported: !!reg };
  if (next.available === snap.available && next.waiting === snap.waiting && next.version === snap.version && next.supported === snap.supported) return;
  snap = next;
  listeners.forEach((l) => l());
}

/** Asks a worker which build it is (sw.js answers GET_VERSION); "unknown" if it doesn't say in time. */
function askVersion(w: ServiceWorker): Promise<string> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: string) => { if (!done) { done = true; resolve(v); } };
    setTimeout(() => finish('unknown'), 1500);
    try {
      const ch = new MessageChannel();
      ch.port1.onmessage = (e) => finish(typeof e.data?.version === 'string' ? e.data.version : 'unknown');
      w.postMessage({ type: 'GET_VERSION' }, [ch.port2]);
    } catch { finish('unknown'); }
  });
}

function setWaiting(w: ServiceWorker | null) {
  if (w === waitingWorker) return;
  waitingWorker = w;
  version = null;
  if (!w) { publish(); return; }
  void askVersion(w).then((v) => { if (waitingWorker === w) { version = v; publish(); } });
}

/** A worker waits only when there is a controller to take over from; the very first install doesn't. */
function adopt(r: ServiceWorkerRegistration) {
  if (r.waiting && container?.controller) setWaiting(r.waiting);
}

function watch(r: ServiceWorkerRegistration) {
  const onFound = () => {
    const w = r.installing;
    if (!w) return;
    w.addEventListener('statechange', () => {
      if (w.state === 'installed' && container?.controller) setWaiting(w);
      if (w.state === 'redundant' && waitingWorker === w) setWaiting(null);
    });
  };
  r.addEventListener('updatefound', onFound);
  offs.push(() => r.removeEventListener('updatefound', onFound));
}

function reloadOnce() {
  const s = session();
  const last = s?.getItem(RELOAD_KEY);
  const now = Date.now();
  if (!mayReload(last ? Number(last) : null, now)) return;
  try { s?.setItem(RELOAD_KEY, String(now)); } catch { /* ignore */ }
  location.reload(); // the same URL: the current route is kept
}

/** Asks the browser to look for a new sw.js. */
async function check(): Promise<void> {
  if (!reg) return;
  try { await reg.update(); } catch { /* offline: try again later */ }
  adopt(reg);
  publish();
}

/**
 * Registers sw.js and starts looking for updates: on launch, when Lumen comes back to the foreground,
 * and every 30 minutes. Call once, in production only.
 */
export function startUpdates(sw: ServiceWorkerContainer | undefined = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker): void {
  if (started || !sw) return;
  started = true;
  container = sw;
  const onController = () => { if (requested) reloadOnce(); };
  sw.addEventListener('controllerchange', onController);
  offs.push(() => sw.removeEventListener('controllerchange', onController));
  sw.register('/sw.js').then((r) => {
    reg = r;
    watch(r);
    adopt(r);
    publish();
  }).catch(() => { /* blocked or unsupported: no updates pop-up */ });

  const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
  document.addEventListener('visibilitychange', onVisible);
  offs.push(() => document.removeEventListener('visibilitychange', onVisible));
  timers.push(setInterval(() => void check(), CHECK_EVERY_MS));
}

/**
 * Update now: the waiting worker takes over; the page reloads once on controllerchange. If another
 * Lumen window already updated (the new worker is active, so no controllerchange will come here), this
 * window is still on the old build: reload it straight away.
 */
export function applyUpdate(): boolean {
  const w = waitingWorker ?? reg?.waiting ?? null;
  if (!w) return false;
  requested = true;
  playSound('success');
  if (w.state === 'activating' || w.state === 'activated') { reloadOnce(); return true; }
  w.postMessage({ type: 'SKIP_WAITING' });
  return true;
}

/** Later: hide the pop-up for this version until the next launch or 6 hours, whichever is first. */
export function snoozeUpdate(now = Date.now()): void {
  if (version === null) return; // the pop-up isn't up before the version is known
  try { local()?.setItem(SNOOZE_KEY, JSON.stringify(makeSnooze(version, now, LAUNCH))); } catch { /* ignore */ }
  publish();
}

/** `failed`: nothing could be checked (offline, or no service worker in this browser or window). */
export type CheckResult = 'available' | 'latest' | 'failed';

/** Help → Check for updates. A version found (or already waiting) shows the pop-up even if snoozed. */
export async function checkForUpdates(): Promise<CheckResult> {
  if (!reg) return 'failed';
  let failed = false;
  try { await reg.update(); } catch { failed = true; }
  const installing = reg.installing;
  if (installing && installing.state !== 'installed') {
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, 10_000);
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' || installing.state === 'redundant' || installing.state === 'activated') { clearTimeout(t); resolve(); }
      });
    });
  }
  adopt(reg);
  if (!waitingWorker) { publish(); return failed ? 'failed' : 'latest'; }
  try { local()?.removeItem(SNOOZE_KEY); } catch { /* ignore */ }
  publish();
  return 'available';
}

export function getUpdateSnapshot(): UpdateSnapshot {
  return snap;
}

export function subscribeUpdate(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useUpdate(): UpdateSnapshot {
  return useSyncExternalStore(subscribeUpdate, getUpdateSnapshot, getUpdateSnapshot);
}

/** For tests: forget everything. */
export function resetUpdatesForTests(): void {
  offs.forEach((f) => f());
  timers.forEach((t) => clearInterval(t));
  offs = []; timers = [];
  reg = null; container = null; waitingWorker = null; version = null; requested = false; started = false;
  snap = { available: false, waiting: false, version: null, supported: false };
  listeners.clear();
}

export const LAUNCH_ID_FOR_TESTS = LAUNCH;
