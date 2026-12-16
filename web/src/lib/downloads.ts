/**
 * The desktop app downloads (docs/DESKTOP-APP.md). One place for the links: the Get the app page, the
 * welcome card and the sidebar all read them from here, and a unit test pins the file names to the ones
 * .github/workflows/desktop.yml attaches to the `desktop-latest` release.
 */

import { useSyncExternalStore } from 'react';
import { timed } from './timeout';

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
/** A "not yet" is remembered for a minute only, so the button shows soon after the first release is up. */
export const RELEASE_MISSING_TTL = 60 * 1000;
export const RELEASE_CHECK_TIMEOUT = 5000;

/** 'checking' only until the first answer; then the release is there, not there yet, or unknown. */
export type Release = 'checking' | 'ready' | 'missing' | 'unknown';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * What the page can show about the published files: the version and each file's SHA-256. Both come out
 * of the release answer the check already gets, so there is no second request: the version from the
 * release title ("Lumen desktop 1.0.0"), the hashes from the table the workflow writes into the notes
 * (`| Mac | [Lumen-mac.dmg](…) | \`<sha256>\` |`).
 */
export type ReleaseInfo = { version: string | null; sha256: Record<string, string> };

export function parseReleaseInfo(json: unknown): ReleaseInfo | null {
  if (!json || typeof json !== 'object') return null;
  const r = json as { name?: unknown; body?: unknown };
  const version = typeof r.name === 'string' ? r.name.match(/\b(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)\b/)?.[1] ?? null : null;
  const sha256: Record<string, string> = {};
  if (typeof r.body === 'string') {
    for (const m of r.body.matchAll(/\[?(Lumen-[\w.-]+)\]?(?:\([^)\s]*\))?\s*\|\s*`([0-9a-fA-F]{64})`/g)) sha256[m[1]!] = m[2]!.toLowerCase();
  }
  return version || Object.keys(sha256).length ? { version, sha256 } : null;
}

/** "a1b2c3d4e5f6…": the start of a hash, enough to compare by eye. */
export const shortHash = (h: string) => `${h.slice(0, 12)}…`;

/** A remembered answer still fresh (a yes for 10 minutes, a no for 1), or null. */
export function cachedRelease(store: Store | null, now = Date.now()): 'ready' | 'missing' | null {
  return cachedEntry(store, now)?.state ?? null;
}

/** The version and hashes remembered with a 'ready' answer, or null. */
export function cachedReleaseInfo(store: Store | null, now = Date.now()): ReleaseInfo | null {
  return infoOf(cachedEntry(store, now));
}

type CacheEntry = { state: 'ready' | 'missing'; info?: ReleaseInfo | null };

const infoOf = (e: CacheEntry | null) => (e?.state === 'ready' ? e.info ?? null : null);

function cachedEntry(store: Store | null, now: number): CacheEntry | null {
  try {
    const v = JSON.parse(store?.getItem(RELEASE_CHECK_KEY) ?? 'null') as { state?: unknown; at?: unknown; info?: unknown } | null;
    if (!v || (v.state !== 'ready' && v.state !== 'missing') || typeof v.at !== 'number') return null;
    if (!(now - v.at >= 0 && now - v.at < (v.state === 'missing' ? RELEASE_MISSING_TTL : RELEASE_CHECK_TTL))) return null;
    const info = v.info && typeof v.info === 'object' ? v.info as ReleaseInfo : null;
    return { state: v.state, info: info && typeof info.sha256 === 'object' && info.sha256 ? info : null };
  } catch { return null; }
}

/** Ask GitHub whether the `desktop-latest` release exists. Never throws. */
export async function checkRelease(
  fetchFn: typeof fetch = fetch, store: Store | null = session(), now = Date.now(), timeout = RELEASE_CHECK_TIMEOUT,
): Promise<Exclude<Release, 'checking'>> {
  const cached = cachedRelease(store, now);
  if (cached) return cached;
  let state: Exclude<Release, 'checking'> = 'unknown';
  let info: ReleaseInfo | null = null;
  try {
    ({ state, info } = await timed(timeout, async (signal) => {
      const res = await fetchFn(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' }, signal, credentials: 'omit' });
      let info: ReleaseInfo | null = null;
      if (res.ok) { try { info = parseReleaseInfo(await res.json()); } catch { /* not JSON: no version to show */ } }
      return { state: res.ok ? 'ready' as const : res.status === 404 ? 'missing' as const : 'unknown' as const, info };
    }));
  } catch { state = 'unknown'; }
  if (state !== 'unknown') {
    try { store?.setItem(RELEASE_CHECK_KEY, JSON.stringify(info ? { state, at: now, info } : { state, at: now })); } catch { /* private mode */ }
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

let releaseInfo: ReleaseInfo | null = null;

function startCheck(): void {
  if (pending || release !== 'checking') return;
  const cached = cachedEntry(session(), Date.now());
  if (cached) { release = cached.state; releaseInfo = infoOf(cached); return; }
  pending = checkRelease().then((s) => {
    release = s; releaseInfo = cachedReleaseInfo(session()); pending = null; listeners.forEach((l) => l());
  });
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** The published version and hashes, once the check has them (null before, or when GitHub didn't say). */
export function useReleaseInfo(): ReleaseInfo | null {
  startCheck();
  return useSyncExternalStore(
    subscribe,
    () => releaseInfo,
    () => releaseInfo,
  );
}

/** Whether the desktop files exist. Starts the check the first time a button needs it. */
export function useRelease(): Release {
  startCheck();
  return useSyncExternalStore(
    subscribe,
    () => release,
    () => release,
  );
}

export function resetReleaseForTests(state: Release = 'checking', info: ReleaseInfo | null = null): void {
  release = state; releaseInfo = info; pending = null;
}

/** The desktop a device runs, if Lumen has a download for it (not ChromeOS, phones or tablets). */
export function desktopOf(os: string): DesktopOS | null {
  return (DESKTOP_OSES as readonly string[]).includes(os) ? (os as DesktopOS) : null;
}
