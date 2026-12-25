import { describe, expect, it } from 'vitest';
import { detectPlatform } from '../src/lib/install';
import { insideAnotherApp, phoneGuide, safariVersion } from '../src/lib/phone-guide';

const ios = (rest: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${rest}`;
const safari = (v: number) => ios(`Version/${v}.2 Mobile/15E148 Safari/604.1`);
const android = (rest: string) => `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) ${rest}`;
const names = (ua: string, touch = 5) => {
  const g = phoneGuide(detectPlatform(ua, undefined, touch), ua);
  return g?.kind === 'steps' ? g.steps.map((s) => s.name) : g;
};

describe('the phone guide', () => {
  it('iPhone Safari: the taps of each version', () => {
    // iOS 27: walked through on a real iPhone screen, 2026-12-25.
    expect(names(safari(27))).toEqual(['small lines', 'Share', 'View More', 'Add to Home Screen', 'Add']);
    expect(names(safari(26))).toEqual(['three dots', 'Share', 'View More', 'Add to Home Screen', 'Add']);
    expect(names(safari(18))).toEqual(['Share', 'Add to Home Screen', 'Add']);
  });

  it('other iPhone browsers and the iPad start at Share', () => {
    for (const b of ['CriOS/159.0.0.0', 'FxiOS/150.0', 'EdgiOS/159.0']) {
      expect(names(ios(`${b} Mobile/15E148 Safari/604.1`))).toEqual(['Share', 'View More', 'Add to Home Screen', 'Add']);
    }
    const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';
    expect(names(ipad)).toEqual(['Share', 'View More', 'Add to Home Screen', 'Add']);
    expect(names(ipad, 0)).toBeNull(); // a Mac
  });

  it('Android: each browser has its own words', () => {
    expect(names(android('Chrome/159.0.0.0 Mobile Safari/537.36'))).toEqual(['three dots', 'Install and create shortcut', 'Install']);
    expect(names(android('SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36'))).toEqual(['three lines', 'Add page to', 'Home screen', 'Add']);
    expect(names('Mozilla/5.0 (Android 16; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0')).toEqual(['three dots', 'Install', 'Add']);
    expect(names(android('Chrome/159.0.0.0 Mobile Safari/537.36 EdgA/159.0'))).toHaveLength(3);
  });

  it('inside another app: the real browser first', () => {
    const insta = ios('Mobile/15E148 Instagram 400.0.0.0');
    expect(names(insta)).toEqual({ kind: 'in-app', browser: 'Safari' });
    const wv = 'Mozilla/5.0 (Linux; Android 14; Pixel 7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.0.0 Mobile Safari/537.36';
    expect(names(wv)).toEqual({ kind: 'in-app', browser: 'Chrome' });
    expect(insideAnotherApp(safari(27))).toBe(false);
    expect(insideAnotherApp(android('Chrome/159.0.0.0 Mobile Safari/537.36'))).toBe(false);
  });

  it('a computer has none, and help for another phone shows the newest iPhone', () => {
    expect(phoneGuide({ os: 'mac', browser: 'safari', canInstall: 'steps' })).toBeNull();
    const g = phoneGuide({ os: 'iphone', browser: 'safari', canInstall: 'steps' });
    expect(g?.kind === 'steps' && g.steps[0]!.name).toBe('small lines');
    expect(safariVersion('curl/8')).toBeNull();
  });
});
