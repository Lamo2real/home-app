/**
 * Getting Lumen onto a device as an app (docs/INSTALL-AND-SETTINGS.md, section 1).
 *
 * - detectPlatform: a pure function from the user agent to { os, browser, canInstall }.
 * - The install store: catches `beforeinstallprompt` / `appinstalled` once at start (main.tsx calls
 *   startInstallCapture before React mounts), knows whether Lumen is already installed, and is read
 *   from React with useInstall().
 */
import { useSyncExternalStore } from 'react';
import type { DesktopOS } from './downloads';
import { playSound } from './sound';

export type OS = 'windows' | 'mac' | 'linux' | 'chromeos' | 'iphone' | 'ipad' | 'android' | 'unknown';
export type Browser = 'chrome' | 'edge' | 'firefox' | 'safari' | 'opera' | 'brave' | 'vivaldi' | 'samsung' | 'other';
/** prompt: the browser has its own install dialog. steps: install by hand from a menu. unsupported: this browser can't. */
export type CanInstall = 'prompt' | 'steps' | 'unsupported';
export type Platform = { os: OS; browser: Browser; canInstall: CanInstall };

/** The parts of navigator.userAgentData this reads. */
export type UAData = { platform?: string; mobile?: boolean; brands?: { brand: string; version: string }[] };

/** The device tiles on the Get the app page. iPhone and iPad share one. */
export type DeviceKind = 'windows' | 'mac' | 'linux' | 'ios' | 'android' | 'chromeos';
export const DEVICES: DeviceKind[] = ['windows', 'mac', 'linux', 'ios', 'android', 'chromeos'];

export function deviceOf(os: OS): DeviceKind | null {
  if (os === 'iphone' || os === 'ipad') return 'ios';
  if (os === 'unknown') return null;
  return os;
}

function osFrom(ua: string, uaData: UAData | undefined, touch: number): OS {
  const p = (uaData?.platform ?? '').toLowerCase();
  if (p) {
    if (p === 'windows') return 'windows';
    if (p === 'android') return 'android';
    if (p === 'chrome os' || p === 'chromeos' || p === 'chromium os') return 'chromeos';
    if (p === 'ios') return /iPad/.test(ua) ? 'ipad' : 'iphone';
    if (p === 'macos') return touch > 1 ? 'ipad' : 'mac';
    if (p === 'linux') return /Android/.test(ua) ? 'android' : 'linux';
  }
  if (/iPad/.test(ua)) return 'ipad';
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/Android/.test(ua)) return 'android';
  if (/CrOS/.test(ua)) return 'chromeos';
  if (/Windows/.test(ua)) return 'windows';
  // iPadOS asks for the desktop site and says "Macintosh"; only the touch screen gives it away.
  if (/Macintosh|Mac OS X/.test(ua)) return touch > 1 ? 'ipad' : 'mac';
  if (/Linux|X11/.test(ua)) return 'linux';
  return 'unknown';
}

function browserFrom(ua: string, uaData: UAData | undefined): Browser {
  const brands = (uaData?.brands ?? []).map((b) => b.brand.toLowerCase());
  if (brands.some((b) => b.includes('brave'))) return 'brave';
  if (brands.some((b) => b.includes('edge'))) return 'edge';
  if (brands.some((b) => b.includes('opera'))) return 'opera';
  if (brands.some((b) => b.includes('vivaldi'))) return 'vivaldi';
  if (/SamsungBrowser\//.test(ua)) return 'samsung';
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'edge';
  if (/OPR\/|OPiOS\/|Opera/.test(ua)) return 'opera';
  if (/Vivaldi\//.test(ua)) return 'vivaldi';
  if (/Brave\//.test(ua)) return 'brave';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'firefox';
  if (/CriOS\/|Chrome\/|Chromium\/|HeadlessChrome\//.test(ua)) return 'chrome';
  if (brands.some((b) => b.includes('chrom'))) return 'chrome';
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'safari';
  if (/AppleWebKit/.test(ua) && /Mobile\//.test(ua)) return 'safari'; // home-screen web views leave out "Safari/"
  return 'other';
}

function safariMajor(ua: string): number {
  const m = /Version\/(\d+)/.exec(ua);
  return m ? Number(m[1]) : 0;
}

const CHROMIUM: Browser[] = ['chrome', 'edge', 'opera', 'brave', 'vivaldi', 'samsung'];

/** Which device and browser this is, and how Lumen installs on it. Pure, for tests. */
export function detectPlatform(ua: string, uaData?: UAData | null, maxTouchPoints = 0): Platform {
  const os = osFrom(ua, uaData ?? undefined, maxTouchPoints);
  const browser = browserFrom(ua, uaData ?? undefined);
  return { os, browser, canInstall: canInstallOn(os, browser, ua) };
}

function canInstallOn(os: OS, browser: Browser, ua: string): CanInstall {
  switch (os) {
    // Every browser on an iPhone or iPad is Safari inside; Share → Add to Home Screen works in all of them.
    case 'iphone':
    case 'ipad':
      return 'steps';
    case 'android':
      if (browser === 'firefox') return 'steps'; // ⋮ → Install
      return CHROMIUM.includes(browser) ? 'prompt' : 'steps';
    case 'mac':
      if (browser === 'safari') return safariMajor(ua) >= 17 ? 'steps' : 'unsupported';
      return CHROMIUM.includes(browser) ? 'prompt' : 'unsupported';
    case 'windows':
    case 'linux':
    case 'chromeos':
      return CHROMIUM.includes(browser) ? 'prompt' : 'unsupported';
    default:
      return 'unsupported';
  }
}

export const OS_NAME: Record<OS, string> = {
  windows: 'Windows', mac: 'Mac', linux: 'Linux', chromeos: 'Chromebook',
  iphone: 'iPhone', ipad: 'iPad', android: 'Android', unknown: 'this device',
};

export const BROWSER_NAME: Record<Browser, string> = {
  chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox', safari: 'Safari', opera: 'Opera',
  brave: 'Brave', vivaldi: 'Vivaldi', samsung: 'Samsung Internet', other: 'your browser',
};

export const DEVICE_NAME: Record<DeviceKind, string> = {
  windows: 'Windows', mac: 'Mac', linux: 'Linux', ios: 'iPhone & iPad', android: 'Android', chromeos: 'Chromebook',
};

/**
 * The device as a thing, for sentences: "this Windows computer", "your Android phone". OS_NAME stays the
 * short name for labels ("Get the app for Windows").
 */
export const OS_THING: Record<OS, string> = {
  windows: 'Windows computer', mac: 'Mac', linux: 'Linux computer', chromeos: 'Chromebook',
  iphone: 'iPhone', ipad: 'iPad', android: 'Android phone', unknown: 'device',
};

/** The Other devices tiles as things: "On a Windows computer", "Open this link on the Linux computer". */
export const DEVICE_THING: Record<DeviceKind, string> = {
  windows: 'Windows computer', mac: 'Mac', linux: 'Linux computer', ios: 'iPhone or iPad', android: 'Android phone', chromeos: 'Chromebook',
};

/** "Your Mac · Safari", "Your Windows computer · Edge" */
export function deviceLine(p: Platform): string {
  const where = p.os === 'unknown' ? 'This device' : `Your ${OS_THING[p.os]}`;
  return p.browser === 'other' ? where : `${where} · ${BROWSER_NAME[p.browser]}`;
}

/**
 * The sidebar item: "Download Lumen for Mac" on a computer that has a download (docs/DESKTOP-APP.md),
 * "Get the app for Chromebook" elsewhere, or just "Get the app".
 */
export function getAppLabel(p: Platform): string {
  if (p.os === 'mac' || p.os === 'windows' || p.os === 'linux') return `Download Lumen for ${OS_NAME[p.os]}`;
  return p.os === 'unknown' ? 'Get the app' : `Get the app for ${OS_NAME[p.os]}`;
}

/** "Put Lumen on this Mac", "Put Lumen on this Windows computer" (the Settings row's status line). */
export function putOnLine(p: Platform): string {
  return `Put Lumen on this ${OS_THING[p.os]}`;
}

// ---------- the desktop app (docs/DESKTOP-APP.md) ----------

/** What the Lumen desktop shell tells the page: ` LumenDesktop/<version>` in the user agent, and this. */
export type DesktopShell = { version: string; os: string };

declare global {
  interface Window { __LUMEN_DESKTOP__?: { version?: string; os?: string } }
}

/** The desktop shell Lumen is running in, or null in a browser. Pure, for tests. */
export function detectDesktopShell(ua: string, injected?: { version?: string; os?: string } | null): DesktopShell | null {
  const m = / LumenDesktop\/([^\s;)]+)/.exec(ua);
  if (!m && !injected) return null;
  const version = String(injected?.version || m?.[1] || '').trim();
  const os = String(injected?.os || '').toLowerCase();
  return { version, os };
}

/** "Mac", "Windows", "Linux": the shell's own word for its OS, else the detected one. */
function shellOsName(shell: DesktopShell, fallback: OS): string {
  if (/mac|darwin/.test(shell.os)) return 'Mac';
  if (/win/.test(shell.os)) return 'Windows';
  if (/linux/.test(shell.os)) return 'Linux';
  // The desktop app only exists for these three; anything else is just "desktop".
  return fallback === 'mac' || fallback === 'windows' || fallback === 'linux' ? OS_NAME[fallback] : 'desktop';
}

/** "Lumen for Mac 1.0.0" (Settings → Me inside the desktop app). */
export function desktopAppName(shell: DesktopShell, fallback: OS): string {
  return `Lumen for ${shellOsName(shell, fallback)}${shell.version ? ` ${shell.version}` : ''}`;
}

function currentShell(): DesktopShell | null {
  if (typeof navigator === 'undefined') return null;
  const injected = typeof window === 'undefined' ? undefined : window.__LUMEN_DESKTOP__;
  return detectDesktopShell(navigator.userAgent ?? '', injected);
}

/** A download of the desktop app from this browser: `lumen.install.downloaded` = { os, at }. */
export type Downloaded = { os: DesktopOS; at: number };
export const DOWNLOADED_KEY = 'lumen.install.downloaded';

export function readDownloaded(raw: string | null): Downloaded | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Downloaded>;
    if ((v.os === 'mac' || v.os === 'windows' || v.os === 'linux') && typeof v.at === 'number') return { os: v.os, at: v.at };
  } catch { /* a broken value is no download */ }
  return null;
}

// ---------- install store ----------

/** Chrome's install event (not in the DOM typings). */
export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export type InstallSnapshot = {
  /** Lumen is installed on this device: running as the app, or the browser said so. */
  installed: boolean;
  /** Running as the installed app (its own window, no browser bars). */
  running: boolean;
  platform: Platform;
  /** The browser handed over its install dialog; prompt() will show it. */
  canPrompt: boolean;
  /** The owner closed the install dialog without installing. */
  dismissed: boolean;
  /** Installed while in the browser and the quiet "Lumen is installed" line has not been shown before. */
  installedNote: boolean;
  /** Running inside the Lumen desktop app (counts as running). */
  desktop: DesktopShell | null;
  /** The desktop app was downloaded from this browser: the nudges stop. */
  downloaded: Downloaded | null;
  /** Installed during this visit (for the "Lumen is installed" message). */
  justInstalled: boolean;
};

export type PromptResult = 'accepted' | 'dismissed' | 'unavailable';

const INSTALLED_KEY = 'lumen.installed';
const NOTE_KEY = 'lumen.installedNoteSeen';
/** Display modes only an installed app runs in. A browser tab never matches these. */
const APP_MODES = ['standalone', 'window-controls-overlay', 'minimal-ui'];
/**
 * A browser tab in fullscreen (F11, macOS full screen, a video) also matches `display-mode: fullscreen`,
 * so it only counts as the app when there is other evidence that Lumen is installed here.
 */
const FULLSCREEN = 'fullscreen';
const DISPLAY_MODES = [...APP_MODES, FULLSCREEN];

function storage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

/** Evidence apart from the window itself: the stored flag, `appinstalled`, or getInstalledRelatedApps. */
let known = false;

function runningInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  if (currentShell()) return true;
  if ((navigator as { standalone?: boolean }).standalone) return true;
  if (typeof matchMedia !== 'function') return false;
  if (APP_MODES.some((m) => matchMedia(`(display-mode: ${m})`).matches)) return true;
  if (!matchMedia(`(display-mode: ${FULLSCREEN})`).matches) return false;
  const pageFullscreen = typeof document !== 'undefined' && !!document.fullscreenElement;
  return known && !pageFullscreen;
}

function currentPlatform(): Platform {
  if (typeof navigator === 'undefined') return { os: 'unknown', browser: 'other', canInstall: 'unsupported' };
  const uaData = (navigator as { userAgentData?: UAData }).userAgentData;
  return detectPlatform(navigator.userAgent, uaData, navigator.maxTouchPoints ?? 0);
}

let deferred: BeforeInstallPromptEvent | null = null;
let snap: InstallSnapshot = {
  installed: false, running: false, platform: { os: 'unknown', browser: 'other', canInstall: 'unsupported' },
  canPrompt: false, dismissed: false, installedNote: false, desktop: null, downloaded: null, justInstalled: false,
};
const listeners = new Set<() => void>();
let started = false;

/**
 * Applies a change. `installed` is always worked out from its sources (running as the app now, or
 * evidence it is installed), never carried over: leaving the app's window (or a fullscreen tab) must not
 * leave "installed" stuck on.
 */
function set(patch: Partial<Omit<InstallSnapshot, 'installed'>>) {
  const next = { ...snap, ...patch };
  next.installed = next.running || known;
  next.installedNote = next.installedNote && next.installed && !next.running;
  if (Object.keys(next).every((k) => next[k as keyof InstallSnapshot] === snap[k as keyof InstallSnapshot])) return;
  snap = next;
  listeners.forEach((l) => l());
}

/** Installed just now (the browser said so): the success sound, once. */
function installedNow() {
  const fresh = !known;
  if (fresh) playSound('success');
  markInstalled();
  if (fresh) set({ justInstalled: true });
}

function markInstalled() {
  storage()?.setItem(INSTALLED_KEY, '1');
  deferred = null;
  known = true;
  const fresh = !storage()?.getItem(NOTE_KEY);
  set({ running: runningInstalled(), canPrompt: false, installedNote: fresh });
}

/**
 * Starts listening for the browser's install events. Call once at app start, before React mounts, so an
 * early `beforeinstallprompt` is not missed. Safe to call again (it only starts once).
 */
export function startInstallCapture(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  known = storage()?.getItem(INSTALLED_KEY) === '1';
  const running = runningInstalled();
  snap = {
    installed: running || known,
    running,
    platform: currentPlatform(),
    canPrompt: false,
    dismissed: false,
    installedNote: known && !running && !storage()?.getItem(NOTE_KEY),
    desktop: currentShell(),
    downloaded: readDownloaded(storage()?.getItem(DOWNLOADED_KEY) ?? null),
    justInstalled: false,
  };

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // keep the mini-infobar away; Lumen shows its own button
    deferred = e as BeforeInstallPromptEvent;
    // The browser only offers this when Lumen is not installed, so an old flag is stale (it was removed).
    if (storage()?.getItem(INSTALLED_KEY)) storage()?.removeItem(INSTALLED_KEY);
    known = false;
    set({ canPrompt: true, running: runningInstalled(), installedNote: false });
  });
  window.addEventListener('appinstalled', installedNow);

  const recheck = () => set({ running: runningInstalled() });
  if (typeof matchMedia === 'function') {
    for (const m of DISPLAY_MODES) {
      matchMedia(`(display-mode: ${m})`).addEventListener?.('change', recheck);
    }
  }
  document.addEventListener?.('fullscreenchange', recheck);

  // Chromium can say whether this very app is installed (the manifest lists itself in related_applications).
  const related = (navigator as { getInstalledRelatedApps?: () => Promise<unknown[]> }).getInstalledRelatedApps;
  if (typeof related === 'function') {
    related.call(navigator).then((apps) => { if (apps.length) markInstalled(); }).catch(() => {});
  }
}

/** Shows the browser's own install dialog, if it gave Lumen one. */
export async function promptInstall(): Promise<PromptResult> {
  const e = deferred;
  if (!e) return 'unavailable';
  deferred = null; // an install event can only be shown once
  set({ canPrompt: false });
  try {
    await e.prompt();
    const choice = await e.userChoice;
    if (choice.outcome === 'accepted') { installedNow(); return 'accepted'; }
  } catch { /* the browser refused to show it */ }
  set({ dismissed: true });
  return 'dismissed';
}

/** The owner clicked a desktop download: remember it, so the nudges stop on this browser. */
export function markDownloaded(os: DesktopOS, now = Date.now()): void {
  const d: Downloaded = { os, at: now };
  try { storage()?.setItem(DOWNLOADED_KEY, JSON.stringify(d)); } catch { /* private mode: only this visit */ }
  set({ downloaded: d });
}

/** The "Lumen is installed" message has been shown. */
export function clearJustInstalled(): void {
  set({ justInstalled: false });
}

/** The quiet "Lumen is installed" line has been shown; it won't come back after this visit. */
export function noteInstalledSeen(): void {
  storage()?.setItem(NOTE_KEY, '1');
}

export function getInstallSnapshot(): InstallSnapshot {
  return snap;
}

export function subscribeInstall(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export type UseInstall = InstallSnapshot & { prompt: () => Promise<PromptResult> };

/** { installed, running, platform, canPrompt, dismissed, installedNote, prompt() } */
export function useInstall(): UseInstall {
  startInstallCapture();
  const s = useSyncExternalStore(subscribeInstall, getInstallSnapshot, getInstallSnapshot);
  return { ...s, prompt: promptInstall };
}

/** For tests: forget everything and read the device again. */
export function resetInstallForTests(): void {
  started = false;
  known = false;
  deferred = null;
  listeners.clear();
}
