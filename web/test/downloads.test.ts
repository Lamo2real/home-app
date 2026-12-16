import { describe, expect, it, vi } from 'vitest';
import WORKFLOW from '../../.github/workflows/desktop.yml?raw';
import {
  DESKTOP_FILES, DOWNLOADS, RELEASE_API, RELEASE_BASE, RELEASE_CHECK_KEY, RELEASE_CHECK_TTL, RELEASE_MISSING_TTL, RELEASE_TAG, buttonText, cachedRelease,
  cachedReleaseInfo, checkRelease, desktopOf, downloadUrl, parseReleaseInfo, shortHash,
} from '../src/lib/downloads';

// These names are what .github/workflows/desktop.yml attaches to the `desktop-latest` release.
// Changing one here without the workflow (or the other way round) breaks every download link.
describe('desktop downloads', () => {
  it('pins the release file names', () => {
    expect(DESKTOP_FILES).toEqual({
      mac: 'Lumen-mac.dmg',
      windows: 'Lumen-windows-setup.exe',
      linux: 'Lumen-linux.AppImage',
      linuxDeb: 'Lumen-linux.deb',
    });
  });

  it('matches the file names .github/workflows/desktop.yml builds and attaches', () => {
    const yml = WORKFLOW;
    const lines = yml.split('\n');
    // Each name is what a `take <glob> <name>` step renames a build to...
    const taken = lines.flatMap((l) => [...l.matchAll(/\btake\s+"[^"]+"\s+(\S+)/g)].map((m) => m[1]));
    // ...and what the release step checks, hashes and uploads.
    const forLine = lines.find((l) => /^\s*for f in Lumen-/.test(l)) ?? '';
    const sumLine = lines.find((l) => /^\s*sha256sum\s/.test(l)) ?? '';
    // The one list both `gh release upload` and `gh release create` attach.
    const filesLine = lines.find((l) => /^\s*release_files=\(/.test(l)) ?? '';
    expect(lines.filter((l) => /gh release (upload|create) "\$TAG" "\$\{release_files\[@\]\}"/.test(l))).toHaveLength(2);
    const uploaded = filesLine.match(/dist\/(Lumen-[^\s)]+)/g)?.map((s) => s.slice('dist/'.length)) ?? [];

    const names = Object.values(DESKTOP_FILES).sort();
    expect([...taken].sort()).toEqual(names);
    expect([...uploaded].sort()).toEqual(names);
    for (const n of names) {
      expect(forLine.split(/[\s;]+/)).toContain(n);
      expect(sumLine.split(/[\s;]+/)).toContain(n);
    }
    expect(yml).toContain(RELEASE_TAG);
  });

  it('links to the fixed desktop-latest release on the public repo', () => {
    expect(RELEASE_BASE).toBe('https://github.com/Lamo2real/home-app/releases/download/desktop-latest');
    expect(DOWNLOADS.mac.main.url).toBe('https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-mac.dmg');
    expect(DOWNLOADS.windows.main.url).toBe('https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-windows-setup.exe');
    expect(DOWNLOADS.linux.main.url).toBe('https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-linux.AppImage');
    expect(DOWNLOADS.linux.also?.url).toBe('https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-linux.deb');
    expect(DOWNLOADS.mac.also).toBeUndefined();
    expect(downloadUrl('x')).toBe(`${RELEASE_BASE}/x`);
  });

  it('offers a download only on Mac, Windows and Linux', () => {
    expect(desktopOf('mac')).toBe('mac');
    expect(desktopOf('windows')).toBe('windows');
    expect(desktopOf('linux')).toBe('linux');
    for (const os of ['chromeos', 'iphone', 'ipad', 'android', 'unknown', 'ios']) expect(desktopOf(os)).toBeNull();
  });

  it('labels every button in plain words', () => {
    expect(DOWNLOADS.mac.main.label).toBe('Download Lumen for Mac');
    expect(DOWNLOADS.windows.main.label).toBe('Download Lumen for Windows');
    expect(DOWNLOADS.linux.main.label).toBe('Download Lumen for Linux');
  });

  it('names the OS and the file on the big button', () => {
    expect(buttonText(DOWNLOADS.mac.main)).toBe('Download Lumen for Mac (.dmg)');
    expect(buttonText(DOWNLOADS.windows.main)).toBe('Download Lumen for Windows (.exe)');
    expect(buttonText(DOWNLOADS.linux.main)).toBe('Download Lumen for Linux (.AppImage)');
  });
});

describe('does the desktop release exist yet?', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
  };
  const answer = (status: number) => vi.fn(async () => new Response('{}', { status })) as unknown as typeof fetch;

  it('asks GitHub for the desktop-latest release', async () => {
    expect(RELEASE_API).toBe('https://api.github.com/repos/Lamo2real/home-app/releases/tags/desktop-latest');
    const f = answer(200);
    expect(await checkRelease(f, memory(), 1000)).toBe('ready');
    expect(f).toHaveBeenCalledWith(RELEASE_API, expect.anything());
  });

  it('404 is "being prepared"; other failures are unknown, so the button still shows', async () => {
    expect(await checkRelease(answer(404), memory(), 1000)).toBe('missing');
    expect(await checkRelease(answer(403), memory(), 1000)).toBe('unknown');
    expect(await checkRelease(answer(500), memory(), 1000)).toBe('unknown');
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    expect(await checkRelease(offline, memory(), 1000)).toBe('unknown');
    expect(await checkRelease(answer(200), null, 1000)).toBe('ready'); // no storage: still works
  });

  it('a slow answer counts as unknown', async () => {
    const slow = ((_: unknown, init?: RequestInit) => new Promise((_r, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })) as unknown as typeof fetch;
    expect(await checkRelease(slow, memory(), 1000, 10)).toBe('unknown');
  });

  it('remembers a yes for 10 minutes and a no for 1 minute in this tab; never an unknown', async () => {
    const s = memory();
    expect(await checkRelease(answer(404), s, 1000)).toBe('missing');
    expect(JSON.parse(s.m.get(RELEASE_CHECK_KEY)!)).toEqual({ state: 'missing', at: 1000 });
    const f = answer(200);
    expect(await checkRelease(f, s, 1000 + RELEASE_MISSING_TTL - 1)).toBe('missing');
    expect(f).not.toHaveBeenCalled();
    expect(await checkRelease(f, s, 1000 + RELEASE_MISSING_TTL)).toBe('ready');
    expect(f).toHaveBeenCalledOnce();
    const later = answer(404);
    expect(await checkRelease(later, s, 1000 + RELEASE_MISSING_TTL + RELEASE_CHECK_TTL - 1)).toBe('ready');
    expect(later).not.toHaveBeenCalled();

    const u = memory();
    expect(await checkRelease(answer(500), u, 1000)).toBe('unknown');
    expect(u.m.size).toBe(0);
    expect(cachedRelease(u, 1000)).toBeNull();
    u.setItem(RELEASE_CHECK_KEY, 'not json');
    expect(cachedRelease(u, 1000)).toBeNull();
    u.setItem(RELEASE_CHECK_KEY, JSON.stringify({ state: 'ready', at: 5000 }));
    expect(cachedRelease(u, 1000)).toBeNull(); // from the future: ask again
  });
});

describe('the version and SHA-256 the page shows', () => {
  const A = 'a'.repeat(64), B = 'B'.repeat(64);
  // The table .github/workflows/desktop.yml writes into the release notes.
  const RELEASE = {
    tag_name: 'desktop-latest',
    name: 'Lumen desktop 1.0.0',
    body: [
      'Lumen for Mac, Windows and Linux, version 1.0.0.',
      '',
      '| Computer | File | SHA-256 |',
      '|---|---|---|',
      `| Mac | [Lumen-mac.dmg](${RELEASE_BASE}/Lumen-mac.dmg) | \`${A}\` |`,
      `| Windows | [Lumen-windows-setup.exe](${RELEASE_BASE}/Lumen-windows-setup.exe) | \`${B}\` |`,
    ].join('\n'),
  };

  it('reads the version from the title and each file\'s hash from the notes', () => {
    expect(parseReleaseInfo(RELEASE)).toEqual({
      version: '1.0.0',
      sha256: { 'Lumen-mac.dmg': A, 'Lumen-windows-setup.exe': B.toLowerCase() },
    });
    expect(parseReleaseInfo({ tag_name: 'desktop-latest' })).toBeNull();
    expect(parseReleaseInfo(null)).toBeNull();
    expect(shortHash(A)).toBe(`${'a'.repeat(12)}…`);
  });

  it('matches what the workflow writes into the notes', () => {
    expect(WORKFLOW).toContain('echo "| $who | [$file]($base/$file) | \\`$sum\\` |"');
    expect(WORKFLOW).toContain('--title "Lumen desktop $VERSION"');
  });

  it('keeps them with the "ready" answer for 10 minutes, with no second request', async () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
    const f = vi.fn(async () => new Response(JSON.stringify(RELEASE), { status: 200 })) as unknown as typeof fetch;
    expect(await checkRelease(f, store, 1000)).toBe('ready');
    expect(f).toHaveBeenCalledOnce();
    expect(cachedReleaseInfo(store, 1001)?.sha256['Lumen-mac.dmg']).toBe(A);
    expect(cachedReleaseInfo(store, 1000 + RELEASE_CHECK_TTL)).toBeNull();
  });
});
