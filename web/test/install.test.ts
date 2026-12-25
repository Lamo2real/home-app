import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DOWNLOADED_KEY, confirmInstalled, desktopAppName, detectDesktopShell, detectPlatform, deviceLine, deviceOf, forgetInstalled, getAppLabel, getInstallSnapshot,
  markDownloaded, noteInstalledSeen, promptInstall, putOnLine, readDownloaded, resetInstallForTests, startInstallCapture,
  subscribeInstall, type UAData,
} from '../src/lib/install';
import { memoryStorage } from './fake-provider';

// Real user agent strings, as the browsers send them.
const UA = {
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  winOpera: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0',
  winVivaldi: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Vivaldi/7.0.3495.18',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  macHeadless: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.6778.33 Safari/537.36',
  macEdge: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70',
  macSafari18: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  macSafari16: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
  macFirefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0',
  macOpera: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0',
  linuxChrome: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  linuxFirefox: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  linuxEdge: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70',
  chromeos: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  iphoneEdge: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.2903.68 Mobile/15E148 Safari/605.1.15',
  ipadOld: 'Mozilla/5.0 (iPad; CPU OS 12_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidEdge: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.2903.87',
  androidSamsung: 'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
};

const brands = (...names: string[]): UAData['brands'] => names.map((brand) => ({ brand, version: '131' }));

describe('detectPlatform', () => {
  it.each([
    ['winChrome', 'windows', 'chrome', 'prompt'],
    ['winEdge', 'windows', 'edge', 'prompt'],
    ['winFirefox', 'windows', 'firefox', 'unsupported'],
    ['winOpera', 'windows', 'opera', 'prompt'],
    ['winVivaldi', 'windows', 'vivaldi', 'prompt'],
    ['macChrome', 'mac', 'chrome', 'prompt'],
    ['macHeadless', 'mac', 'chrome', 'prompt'],
    ['macEdge', 'mac', 'edge', 'prompt'],
    ['macSafari18', 'mac', 'safari', 'steps'],
    ['macSafari16', 'mac', 'safari', 'unsupported'],
    ['macFirefox', 'mac', 'firefox', 'unsupported'],
    ['macOpera', 'mac', 'opera', 'prompt'],
    ['linuxChrome', 'linux', 'chrome', 'prompt'],
    ['linuxFirefox', 'linux', 'firefox', 'unsupported'],
    ['linuxEdge', 'linux', 'edge', 'prompt'],
    ['chromeos', 'chromeos', 'chrome', 'prompt'],
    ['iphoneSafari', 'iphone', 'safari', 'steps'],
    ['iphoneChrome', 'iphone', 'chrome', 'steps'],
    ['iphoneFirefox', 'iphone', 'firefox', 'steps'],
    ['iphoneEdge', 'iphone', 'edge', 'steps'],
    ['ipadOld', 'ipad', 'safari', 'steps'],
    ['androidChrome', 'android', 'chrome', 'prompt'],
    ['androidEdge', 'android', 'edge', 'prompt'],
    ['androidSamsung', 'android', 'samsung', 'prompt'],
    ['androidFirefox', 'android', 'firefox', 'steps'],
  ] as const)('%s → %s · %s · %s', (key, os, browser, canInstall) => {
    expect(detectPlatform(UA[key])).toEqual({ os, browser, canInstall });
  });

  it('counts an iPad that says it is a Mac as an iPad (touch screen)', () => {
    expect(detectPlatform(UA.macSafari18, undefined, 5)).toEqual({ os: 'ipad', browser: 'safari', canInstall: 'steps' });
    expect(detectPlatform(UA.macSafari18, undefined, 0).os).toBe('mac');
    expect(detectPlatform(UA.macSafari18, undefined, 1).os).toBe('mac');
  });

  it('reads userAgentData first', () => {
    // Brave sends Chrome's user agent string; only its brands tell them apart.
    expect(detectPlatform(UA.winChrome, { platform: 'Windows', brands: brands('Not A(Brand', 'Brave', 'Chromium') }))
      .toEqual({ os: 'windows', browser: 'brave', canInstall: 'prompt' });
    expect(detectPlatform(UA.macChrome, { platform: 'macOS', brands: brands('Brave', 'Chromium') }).browser).toBe('brave');
    expect(detectPlatform(UA.linuxChrome, { platform: 'Linux', brands: brands('Brave') }))
      .toEqual({ os: 'linux', browser: 'brave', canInstall: 'prompt' });
    expect(detectPlatform(UA.winChrome, { platform: 'Windows', brands: brands('Microsoft Edge', 'Chromium') }).browser).toBe('edge');
    expect(detectPlatform(UA.winChrome, { platform: 'Windows', brands: brands('Opera', 'Chromium') }).browser).toBe('opera');
    expect(detectPlatform(UA.linuxChrome, { platform: 'Chrome OS', brands: brands('Google Chrome') }).os).toBe('chromeos');
    expect(detectPlatform(UA.linuxChrome, { platform: 'Chromium OS' }).os).toBe('chromeos');
    expect(detectPlatform(UA.androidChrome, { platform: 'Android', mobile: true, brands: brands('Google Chrome') }).os).toBe('android');
    // Reduced user agent strings say Windows / Mac even when the platform hint is more exact; the hint wins.
    expect(detectPlatform(UA.winChrome, { platform: 'Linux' }).os).toBe('linux');
    // An empty hint falls back to the string.
    expect(detectPlatform(UA.macChrome, { platform: '' }).os).toBe('mac');
    expect(detectPlatform(UA.macChrome, null).os).toBe('mac');
  });

  it('gives up politely on something it does not know', () => {
    expect(detectPlatform('curl/8.4.0')).toEqual({ os: 'unknown', browser: 'other', canInstall: 'unsupported' });
    expect(detectPlatform('')).toEqual({ os: 'unknown', browser: 'other', canInstall: 'unsupported' });
  });

  it('words', () => {
    expect(deviceLine(detectPlatform(UA.macSafari18))).toBe('Your Mac · Safari');
    expect(deviceLine(detectPlatform(UA.androidSamsung))).toBe('Your Android phone · Samsung Internet');
    expect(deviceLine(detectPlatform(UA.winEdge))).toBe('Your Windows computer · Edge');
    expect(putOnLine(detectPlatform(UA.winEdge))).toBe('Put Lumen on this Windows computer');
    expect(putOnLine(detectPlatform(UA.linuxChrome))).toBe('Put Lumen on this Linux computer');
    expect(deviceLine(detectPlatform('curl/8'))).toBe('This device');
    expect(getAppLabel(detectPlatform(UA.winEdge))).toBe('Download for Windows');
    expect(getAppLabel(detectPlatform(UA.macChrome))).toBe('Download for Mac');
    expect(getAppLabel(detectPlatform(UA.linuxChrome))).toBe('Download for Linux');
    expect(getAppLabel(detectPlatform(UA.chromeos))).toBe('Get the app for Chromebook');
    expect(getAppLabel(detectPlatform('curl/8'))).toBe('Get the app');
    expect(putOnLine(detectPlatform(UA.macChrome))).toBe('Put Lumen on this Mac');
    expect(deviceOf('ipad')).toBe('ios');
    expect(deviceOf('unknown')).toBeNull();
  });
});

// ---------- the install store ----------

function fakeMatchMedia(modes: string[]) {
  return vi.fn((q: string) => ({
    matches: modes.some((m) => q.includes(m)),
    media: q, addEventListener: () => {}, removeEventListener: () => {},
  }));
}

function installEvent(outcome: 'accepted' | 'dismissed') {
  const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
  e.prompt = vi.fn(async () => {});
  e.userChoice = Promise.resolve({ outcome });
  return e;
}

describe('install store', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    resetInstallForTests();
    vi.stubGlobal('matchMedia', fakeMatchMedia([]));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { standalone?: boolean }).standalone;
  });

  it('a full or private-mode storage does not stop an install from counting', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => { throw new DOMException('full', 'QuotaExceededError'); },
      removeItem: () => {},
    });
    startInstallCapture();
    window.dispatchEvent(new Event('appinstalled'));
    expect(getInstallSnapshot()).toMatchObject({ installed: true, justInstalled: true });
    expect(() => noteInstalledSeen()).not.toThrow();
  });

  it('starts not installed in a plain browser tab', () => {
    startInstallCapture();
    const s = getInstallSnapshot();
    expect(s).toMatchObject({ installed: false, running: false, canPrompt: false, dismissed: false, installedNote: false });
  });

  it.each(['standalone', 'window-controls-overlay', 'minimal-ui'])('running as the app (display-mode %s) counts as installed', (mode) => {
    vi.stubGlobal('matchMedia', fakeMatchMedia([`display-mode: ${mode}`]));
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: true, installedNote: false });
  });

  it('a browser tab in fullscreen is not the app; with an install remembered, fullscreen is the app', () => {
    vi.stubGlobal('matchMedia', fakeMatchMedia(['display-mode: fullscreen']));
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: false, running: false });

    resetInstallForTests();
    localStorage.setItem('lumen.installed', '1');
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: true });
  });

  it('running as the app, then not: "installed" follows, it does not stay stuck on', () => {
    const modes: string[] = [];
    const changes = new Set<() => void>();
    vi.stubGlobal('matchMedia', vi.fn((q: string) => ({
      get matches() { return modes.some((m) => q.includes(m)); },
      media: q, addEventListener: (_: string, l: () => void) => changes.add(l), removeEventListener: () => {},
    })));
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: false, running: false });
    modes.push('display-mode: standalone');
    changes.forEach((l) => l());
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: true });
    modes.length = 0;
    changes.forEach((l) => l());
    expect(getInstallSnapshot()).toMatchObject({ installed: false, running: false });
  });

  it('iOS home-screen apps (navigator.standalone) count as installed', () => {
    (navigator as { standalone?: boolean }).standalone = true;
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: true });
  });

  it('remembers an install from an earlier visit (lumen.installed=1)', () => {
    localStorage.setItem('lumen.installed', '1');
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: false, installedNote: true });
    noteInstalledSeen();
    resetInstallForTests();
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, installedNote: false });
  });

  it('beforeinstallprompt → prompt() shows the dialog; accepting marks it installed', async () => {
    startInstallCapture();
    const seen = vi.fn();
    subscribeInstall(seen);
    const e = installEvent('accepted');
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(getInstallSnapshot().canPrompt).toBe(true);
    expect(seen).toHaveBeenCalled();
    await expect(promptInstall()).resolves.toBe('accepted');
    expect(e.prompt).toHaveBeenCalledOnce();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, canPrompt: false, installedNote: true });
    expect(localStorage.getItem('lumen.installed')).toBe('1');
  });

  it('dismissing keeps the offer and flags dismissed; a second prompt has nothing to show', async () => {
    startInstallCapture();
    window.dispatchEvent(installEvent('dismissed'));
    await expect(promptInstall()).resolves.toBe('dismissed');
    expect(getInstallSnapshot()).toMatchObject({ installed: false, dismissed: true, canPrompt: false });
    await expect(promptInstall()).resolves.toBe('unavailable');
  });

  it('appinstalled marks it installed and stores the flag', () => {
    startInstallCapture();
    window.dispatchEvent(new Event('appinstalled'));
    expect(getInstallSnapshot()).toMatchObject({ installed: true, installedNote: true });
    expect(localStorage.getItem('lumen.installed')).toBe('1');
  });

  it('"Yes, it\'s there" installs by hand, and "It\'s not there" takes it back', () => {
    startInstallCapture();
    confirmInstalled();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: false, justInstalled: true });
    expect(localStorage.getItem('lumen.installed')).toBe('1');
    forgetInstalled();
    expect(getInstallSnapshot()).toMatchObject({ installed: false, justInstalled: false, installedNote: false });
    expect(localStorage.getItem('lumen.installed')).toBeNull();
  });

  it('a new install offer means an old flag is stale (the app was removed)', () => {
    localStorage.setItem('lumen.installed', '1');
    startInstallCapture();
    window.dispatchEvent(installEvent('dismissed'));
    expect(getInstallSnapshot()).toMatchObject({ installed: false, canPrompt: true, installedNote: false });
    expect(localStorage.getItem('lumen.installed')).toBeNull();
  });

  it('getInstalledRelatedApps finding Lumen marks it installed', async () => {
    const nav = navigator as { getInstalledRelatedApps?: () => Promise<unknown[]> };
    nav.getInstalledRelatedApps = async () => [{ platform: 'webapp' }];
    try {
      startInstallCapture();
      await vi.waitFor(() => expect(getInstallSnapshot().installed).toBe(true));
    } finally {
      delete nav.getInstalledRelatedApps;
    }
  });
});

// ---------- the desktop app (docs/DESKTOP-APP.md) ----------

describe('desktop shell detection', () => {
  it('reads " LumenDesktop/<version>" from the user agent', () => {
    expect(detectDesktopShell(`${UA.macSafari18} LumenDesktop/1.0.0`)).toEqual({ version: '1.0.0', os: '' });
    expect(detectDesktopShell(`${UA.winEdge} LumenDesktop/1.2.3-beta`)).toEqual({ version: '1.2.3-beta', os: '' });
    expect(detectDesktopShell(UA.macSafari18)).toBeNull();
    expect(detectDesktopShell('LumenDesktopX')).toBeNull();
  });

  it('reads window.__LUMEN_DESKTOP__ too, which wins', () => {
    expect(detectDesktopShell(UA.macChrome, { version: '1.0.0', os: 'macos' })).toEqual({ version: '1.0.0', os: 'macos' });
    expect(detectDesktopShell(`${UA.linuxChrome} LumenDesktop/0.9.0`, { os: 'linux' })).toEqual({ version: '0.9.0', os: 'linux' });
  });

  it('names it for Settings → Me', () => {
    expect(desktopAppName({ version: '1.0.0', os: 'macos' }, 'mac')).toBe('Lumen for Mac 1.0.0');
    expect(desktopAppName({ version: '1.0.0', os: 'windows' }, 'unknown')).toBe('Lumen for Windows 1.0.0');
    expect(desktopAppName({ version: '2.0.0', os: 'linux' }, 'linux')).toBe('Lumen for Linux 2.0.0');
    expect(desktopAppName({ version: '1.0.0', os: '' }, 'mac')).toBe('Lumen for Mac 1.0.0');
    expect(desktopAppName({ version: '', os: 'darwin' }, 'mac')).toBe('Lumen for Mac');
  });
});

describe('install store: desktop app and downloads', () => {
  const realUA = navigator.userAgent;
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    resetInstallForTests();
    vi.stubGlobal('matchMedia', fakeMatchMedia([]));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.__LUMEN_DESKTOP__;
    Object.defineProperty(navigator, 'userAgent', { value: realUA, configurable: true });
  });

  it('inside the desktop app (user agent): installed and running, so no offer anywhere', () => {
    Object.defineProperty(navigator, 'userAgent', { value: `${UA.macSafari18} LumenDesktop/1.0.0`, configurable: true });
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: true, desktop: { version: '1.0.0' }, installedNote: false });
  });

  it('inside the desktop app (window.__LUMEN_DESKTOP__): installed and running', () => {
    window.__LUMEN_DESKTOP__ = { version: '1.0.0', os: 'windows' };
    startInstallCapture();
    expect(getInstallSnapshot()).toMatchObject({ installed: true, running: true, desktop: { version: '1.0.0', os: 'windows' } });
  });

  it('a download click is remembered (lumen.install.downloaded) and survives a reload', () => {
    startInstallCapture();
    expect(getInstallSnapshot().downloaded).toBeNull();
    markDownloaded('mac', 1234);
    expect(getInstallSnapshot()).toMatchObject({ downloaded: { os: 'mac', at: 1234 }, installed: false });
    expect(JSON.parse(localStorage.getItem(DOWNLOADED_KEY)!)).toEqual({ os: 'mac', at: 1234 });
    resetInstallForTests();
    startInstallCapture();
    expect(getInstallSnapshot().downloaded).toEqual({ os: 'mac', at: 1234 });
  });

  it('ignores a broken downloaded value', () => {
    expect(readDownloaded('{"os":"amiga","at":1}')).toBeNull();
    expect(readDownloaded('nope')).toBeNull();
    expect(readDownloaded(null)).toBeNull();
    expect(readDownloaded('{"os":"linux","at":5}')).toEqual({ os: 'linux', at: 5 });
  });

  it('installing during this visit flags justInstalled (for the "Lumen is installed" message)', () => {
    startInstallCapture();
    window.dispatchEvent(new Event('appinstalled'));
    expect(getInstallSnapshot().justInstalled).toBe(true);
  });
});
