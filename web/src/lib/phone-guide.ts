/**
 * Putting Lumen on a phone, tap by tap (docs/INSTALL-AND-SETTINGS.md §1 "The phone guide"): which buttons to
 * press, in order, for this phone and this browser. Pure words; ui/PhoneGuide.tsx draws them.
 */
import type { Platform } from './install';

/** The button on the phone, drawn next to the words. */
export type GuideIcon = 'lines' | 'dots' | 'dots-up' | 'menu' | 'share' | 'more' | 'add-home' | 'home' | 'confirm';

export type GuideStep = {
  icon: GuideIcon;
  /** Before the button's name, its name exactly as the phone writes it, and after it. */
  before?: string;
  name: string;
  after?: string;
  /** What to do when it looks different. */
  hint?: string;
  /** A little address bar with the button lit, on the side of the screen it is really on. */
  bar?: { at: 'left' | 'right' | 'middle'; edge: 'top' | 'bottom' };
};

export type Guide =
  /** This page is open inside another app (Instagram, Messenger…), which can't add anything: open the real browser first. */
  | { kind: 'in-app'; browser: 'Safari' | 'Chrome' }
  | { kind: 'steps'; steps: GuideStep[] };

const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|MicroMessenger|Snapchat|LinkedInApp|musical_ly|BytedanceWebview|TikTok|Twitter|Pinterest| Line\//;

/** Is this page shown inside another app, not in a browser? */
export function insideAnotherApp(ua: string): boolean {
  if (IN_APP.test(ua)) return true;
  if (/iPhone|iPad|iPod/.test(ua)) return !/Safari\//.test(ua); // every real browser on an iPhone says Safari
  return /Android/.test(ua) && /; wv\)/.test(ua);
}

/** Safari's own number. The iPhone's stopped counting at 18, so this is the one that tells them apart. */
export function safariVersion(ua: string): number | null {
  const m = /Version\/(\d+)/.exec(ua);
  return m ? Number(m[1]) : null;
}

const SHARE: GuideStep = { icon: 'share', before: 'Tap', name: 'Share' };
const VIEW_MORE: GuideStep = { icon: 'more', before: 'Tap', name: 'View More', hint: 'No such button? Scroll down instead.' };
const ADD_HOME: GuideStep = { icon: 'add-home', before: 'Tap', name: 'Add to Home Screen' };
const ADD: GuideStep = { icon: 'confirm', before: 'Tap', name: 'Add', after: 'at the top right' };
const SQUARE = "It's the square with an arrow pointing up.";

function iosSteps(p: Platform, ua: string): GuideStep[] {
  const end = [VIEW_MORE, ADD_HOME, ADD];
  if (p.os === 'ipad') return [{ ...SHARE, after: 'at the top right', hint: SQUARE, bar: { at: 'right', edge: 'top' } }, ...end];
  if (p.browser === 'chrome') return [{ ...SHARE, after: 'next to the web address', hint: SQUARE, bar: { at: 'right', edge: 'top' } }, ...end];
  if (p.browser !== 'safari') return [{ ...SHARE, hint: `${SQUARE} Can't see it? Open the browser's menu first.` }, ...end];
  const v = safariVersion(ua);
  if (v !== null && v < 26) {
    return [
      { ...SHARE, after: 'at the bottom', hint: SQUARE, bar: { at: 'middle', edge: 'bottom' } },
      { ...ADD_HOME, hint: 'Scroll down to find it.' }, ADD,
    ];
  }
  const already = 'See the Share square already? Tap that and skip step 2.';
  const open: GuideStep = v === 26
    ? { icon: 'dots', before: 'Tap the', name: 'three dots', after: 'next to the web address', hint: already, bar: { at: 'right', edge: 'bottom' } }
    : { icon: 'lines', before: 'Tap the', name: 'small lines', after: 'next to the web address', hint: already, bar: { at: 'left', edge: 'bottom' } };
  return [open, SHARE, ...end];
}

function androidSteps(p: Platform): GuideStep[] {
  const dots: GuideStep = { icon: 'dots-up', before: 'Tap the', name: 'three dots', after: 'next to the web address', bar: { at: 'right', edge: 'top' } };
  if (p.browser === 'samsung') {
    return [
      { icon: 'menu', before: 'Tap the', name: 'three lines', after: 'at the bottom right', bar: { at: 'right', edge: 'bottom' } },
      { icon: 'add-home', before: 'Tap', name: 'Add page to', hint: 'On some phones it says Add to.' },
      { icon: 'home', before: 'Tap', name: 'Home screen' },
      { icon: 'confirm', before: 'Tap', name: 'Add' },
    ];
  }
  if (p.browser === 'firefox') {
    return [dots, { icon: 'add-home', before: 'Tap', name: 'Install', hint: 'On some phones it says Add to Home screen.' }, { icon: 'confirm', before: 'Tap', name: 'Add' }];
  }
  if (p.browser === 'chrome') {
    return [
      dots,
      { icon: 'add-home', before: 'Tap', name: 'Install and create shortcut', hint: 'On some phones it says Add to Home screen or Install app.' },
      { icon: 'confirm', before: 'Tap', name: 'Install' },
    ];
  }
  return [
    { icon: 'menu', before: 'Open the', name: "browser's menu", hint: 'It looks like three dots or three lines.' },
    { icon: 'add-home', before: 'Tap', name: 'Add to Home screen', hint: 'On some phones it says Install app or Add to phone.' },
    { icon: 'confirm', before: 'Tap', name: 'Install', hint: 'Or Add, if it says that.' },
  ];
}

/** The taps for this phone, or null on a computer. Without a user agent (help for another phone): the newest iPhone. */
export function phoneGuide(p: Platform, ua = ''): Guide | null {
  const ios = p.os === 'iphone' || p.os === 'ipad';
  if (!ios && p.os !== 'android') return null;
  if (ua && insideAnotherApp(ua)) return { kind: 'in-app', browser: ios ? 'Safari' : 'Chrome' };
  return { kind: 'steps', steps: ios ? iosSteps(p, ua) : androidSteps(p) };
}
