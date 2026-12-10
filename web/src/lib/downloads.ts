/**
 * The desktop app downloads (docs/DESKTOP-APP.md). One place for the links: the Get the app page, the
 * welcome card and the sidebar all read them from here, and a unit test pins the file names to the ones
 * .github/workflows/desktop.yml attaches to the `desktop-latest` release.
 */

import { useSyncExternalStore } from 'react';

export const RELEASE_TAG = 'desktop-latest';
export const RELEASE_BASE = `https://github.com/Lamo2real/home-app/releases/download/${RELEASE_TAG}`;

/** The stable file names on the release. They never change, so the links never break. */
export const DESKTOP_FILES = {
  mac: 'Lumen-mac.dmg',
  windows: 'Lumen-windows-setup.exe',
  linux: 'Lumen-linux.AppImage',
  linuxDeb: 'Lumen-linux.deb',
} as const;

export type DesktopOS = 'mac' | 'windows' | 'linux';
export const DESKTOP_OSES: readonly DesktopOS[] = ['mac', 'windows', 'linux'];

export const downloadUrl = (file: string) => `${RELEASE_BASE}/${file}`;

export type Download = { file: string; url: string; label: string; kind: string };

const dl = (file: string, label: string, kind: string): Download => ({ file, url: downloadUrl(file), label, kind });

/** The big button for each desktop, and Linux's second file. */
export const DOWNLOADS: Record<DesktopOS, { main: Download; also?: Download; note: string }> = {
  mac: { main: dl(DESKTOP_FILES.mac, 'Download Lumen for Mac', '.dmg'), note: 'For every Mac, new and old.' },
  windows: { main: dl(DESKTOP_FILES.windows, 'Download Lumen for Windows', '.exe'), note: 'Adds Lumen to your desktop and Start menu.' },
  linux: {
    main: dl(DESKTOP_FILES.linux, 'Download Lumen for Linux', '.AppImage'),
    also: dl(DESKTOP_FILES.linuxDeb, 'Or get the .deb file', '.deb'),
    note: 'Works on most Linux computers.',
  },
};

/** "Download Lumen for Mac (.dmg)": the big button names the computer and the file. */
export const buttonText = (d: Download) => `${d.label} (${d.kind})`;

// ---------- does the release exist yet? ----------

/**
 * The files only exist once .github/workflows/desktop.yml has published the release. Before the page
 * shows a download button it asks GitHub (the API allows this from any site). A 404 means "not yet":
 * the page says the download is being prepared. Anything else that fails (offline, rate limit, a slow
 * answer) is "unknown", and the button shows: a working download is better than a false "not ready".
 */
export const RELEASE_API = `https://api.github.com/repos/Lamo2real/home-app/releases/tags/${RELEASE_TAG}`;
export const RELEASE_CHECK_KEY = 'lumen.release.check';
export const RELEASE_CHECK_TTL = 10 * 60 * 1000;
export const RELEASE_CHECK_TIMEOUT = 5000;

/** 'checking' only until the first answer; then the release is there, not there yet, or unknown. */
export type Release = 'checking' | 'ready' | 'missing' | 'unknown';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** A remembered answer younger than 10 minutes, or null. */
export function cachedRelease(store: Store | null, now = Date.now()): 'ready' | 'missing' | null {
  try {
    const v = JSON.parse(store?.getItem(RELEASE_CHECK_KEY) ?? 'null') as { state?: unknown; at?: unknown } | null;
    if (!v || (v.state !== 'ready' && v.state !== 'missing') || typeof v.at !== 'number') return null;
    return now - v.at >= 0 && now - v.at < RELEASE_CHECK_TTL ? v.state : null;
  } catch { return null; }
}

/** Ask GitHub whether the `desktop-latest` release exists. Never throws. */
export async function checkRelease(
  fetchFn: typeof fetch = fetch, store: Store | null = session(), now = Date.now(), timeout = RELEASE_CHECK_TIMEOUT,
): Promise<Exclude<Release, 'checking'>> {
  const cached = cachedRelease(store, now);
  if (cached) return cached;
  const ctl = typeof AbortController === 'undefined' ? null : new AbortController();
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout) : null;
  let state: Exclude<Release, 'checking'> = 'unknown';
  try {
    const res = await fetchFn(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' }, signal: ctl?.signal, credentials: 'omit' });
    state = res.ok ? 'ready' : res.status === 404 ? 'missing' : 'unknown';
  } catch { state = 'unknown'; }
  finally { if (timer) clearTimeout(timer); }
  if (state !== 'unknown') {
    try { store?.setItem(RELEASE_CHECK_KEY, JSON.stringify({ state, at: now })); } catch { /* private mode */ }
  }
  return state;
}

function session(): Store | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
}

// One check per page load, shared by every button on it.
let release: Release = 'checking';
let pending: Promise<unknown> | null = null;
const listeners = new Set<() => void>();

function startCheck(): void {
  if (pending || release !== 'checking') return;
  const cached = cachedRelease(session());
  if (cached) { release = cached; return; }
  pending = checkRelease().then((s) => { release = s; pending = null; listeners.forEach((l) => l()); });
}

/** Whether the desktop files exist. Starts the check the first time a button needs it. */
export function useRelease(): Release {
  startCheck();
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => release,
    () => release,
  );
}

export function resetReleaseForTests(state: Release = 'checking'): void {
  release = state; pending = null;
}

/** The desktop a device runs, if Lumen has a download for it (not ChromeOS, phones or tablets). */
export function desktopOf(os: string): DesktopOS | null {
  return (DESKTOP_OSES as readonly string[]).includes(os) ? (os as DesktopOS) : null;
}
