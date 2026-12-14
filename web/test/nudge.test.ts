import { describe, expect, it } from 'vitest';
import {
  NUDGE_GAP_MS, NUDGE_MAX, dismissNudge, mayInterrupt, nudgeDue, nudgesDisabled, offerWanted, readNudge, welcomeWanted,
  type Activity,
} from '../src/lib/nudge';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 10, 12);
const browser = { installed: false, running: false, desktop: null, downloaded: null };

function fakeSession() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

describe('welcome card schedule', () => {
  it('shows the first time', () => {
    expect(nudgeDue(null, T0)).toBe(true);
  });

  it('Not now: back no sooner than 3 days later', () => {
    const once = dismissNudge(null, T0);
    expect(once).toEqual({ dismissedAt: T0, count: 1 });
    expect(nudgeDue(once, T0 + DAY)).toBe(false);
    expect(nudgeDue(once, T0 + 3 * DAY - 1)).toBe(false);
    expect(nudgeDue(once, T0 + 3 * DAY)).toBe(true);
    expect(NUDGE_GAP_MS).toBe(3 * DAY);
  });

  it('at most 3 times in all', () => {
    let s = dismissNudge(null, T0);
    s = dismissNudge(s, T0 + 3 * DAY);
    expect(nudgeDue(s, T0 + 6 * DAY)).toBe(true);
    s = dismissNudge(s, T0 + 6 * DAY);
    expect(s.count).toBe(NUDGE_MAX);
    expect(nudgeDue(s, T0 + 365 * DAY)).toBe(false);
  });

  it('reads what it stored, and ignores rubbish', () => {
    expect(readNudge(JSON.stringify({ dismissedAt: 5, count: 2 }))).toEqual({ dismissedAt: 5, count: 2 });
    expect(readNudge('{oops')).toBeNull();
    expect(readNudge(null)).toBeNull();
    expect(readNudge('{"count":"x"}')).toBeNull();
  });

  it('never once installed, in the desktop app, or after a download', () => {
    expect(welcomeWanted(browser, null, T0, false)).toBe(true);
    expect(welcomeWanted({ ...browser, installed: true }, null, T0, false)).toBe(false);
    expect(welcomeWanted({ ...browser, running: true }, null, T0, false)).toBe(false);
    expect(welcomeWanted({ ...browser, desktop: { version: '1.0.0', os: 'macos' } }, null, T0, false)).toBe(false);
    expect(welcomeWanted({ ...browser, downloaded: { os: 'mac', at: T0 } }, null, T0, false)).toBe(false);
    expect(welcomeWanted(browser, null, T0, true)).toBe(false);
    // The chip and sidebar stay after a download is only about the card; installing hides every offer.
    expect(offerWanted({ ...browser })).toBe(true);
    expect(offerWanted({ ...browser, installed: true })).toBe(false);
  });
});

describe('turning the nudges off', () => {
  it('?nonudge=1 turns them off for the visit', () => {
    const s = fakeSession();
    expect(nudgesDisabled('?nonudge=1', false, s)).toBe(true);
    expect(nudgesDisabled('', false, s)).toBe(true);
  });

  it('off under test automation unless a test opts in with ?nudge=1', () => {
    expect(nudgesDisabled('', true, fakeSession())).toBe(true);
    const s = fakeSession();
    expect(nudgesDisabled('?nudge=1', true, s)).toBe(false);
    expect(nudgesDisabled('', true, s)).toBe(false);
    expect(nudgesDisabled('', false, fakeSession())).toBe(false);
    expect(nudgesDisabled('?demo=1', false, null)).toBe(false);
  });
});

describe('never interrupt', () => {
  const calm: Activity = { signingIn: false, homeLoaded: true, planGesture: false, savePending: false, dialogOpen: false };
  it('waits for sign-in, a Plan gesture, a dialog', () => {
    expect(mayInterrupt(calm)).toBe(true);
    expect(mayInterrupt({ ...calm, signingIn: true })).toBe(false);
    expect(mayInterrupt({ ...calm, planGesture: true })).toBe(false);
    expect(mayInterrupt({ ...calm, dialogOpen: true })).toBe(false);
    expect(mayInterrupt({ ...calm, typing: true })).toBe(false);
    expect(mayInterrupt({ ...calm, walking: true })).toBe(false);
  });
  it('waits for the home to load and a save when asked', () => {
    expect(mayInterrupt({ ...calm, homeLoaded: false })).toBe(true);
    expect(mayInterrupt({ ...calm, homeLoaded: false }, { needsHome: true })).toBe(false);
    expect(mayInterrupt({ ...calm, savePending: true })).toBe(true);
    expect(mayInterrupt({ ...calm, savePending: true }, { waitForSave: true })).toBe(false);
  });
});
