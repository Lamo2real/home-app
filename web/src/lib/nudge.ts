/**
 * Encouraging the install (docs/INSTALL-AND-SETTINGS.md §3): when the welcome card may show, and the
 * gate that keeps it (and the update pop-up) away from edits, dialogs and sign-in.
 */
import type { InstallSnapshot } from './install';

export const NUDGE_KEY = 'lumen.install.nudge';
/** After Not now, the card waits at least this long. */
export const NUDGE_GAP_MS = 3 * 24 * 60 * 60 * 1000;
/** The card is put away with Not now at most this many times; then only the sidebar item and Settings row stay. */
export const NUDGE_MAX = 3;

export type NudgeState = { dismissedAt: number; count: number };

export function readNudge(raw: string | null): NudgeState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<NudgeState>;
    if (typeof v.dismissedAt === 'number' && typeof v.count === 'number') return { dismissedAt: v.dismissedAt, count: v.count };
  } catch { /* broken: start over */ }
  return null;
}

/** Whether the card is due by the schedule alone: first time, or 3 days after Not now, at most 3 times. */
export function nudgeDue(state: NudgeState | null, now: number): boolean {
  if (!state) return true;
  if (state.count >= NUDGE_MAX) return false;
  return now - state.dismissedAt >= NUDGE_GAP_MS;
}

/** Not now: the next state to store. */
export function dismissNudge(state: NudgeState | null, now: number): NudgeState {
  return { dismissedAt: now, count: (state?.count ?? 0) + 1 };
}

/**
 * Nudges are off with `?nonudge=1` (kept for the visit), and under test automation (navigator.webdriver)
 * unless a test opts in with `?nudge=1`.
 */
export function nudgesDisabled(search: string, webdriver: boolean, session?: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  const q = new URLSearchParams(search);
  if (q.get('nonudge') === '1') { try { session?.setItem('lumen.nonudge', '1'); } catch { /* ignore */ } return true; }
  if (q.get('nudge') === '1') { try { session?.setItem('lumen.nonudge', '0'); } catch { /* ignore */ } return false; }
  const kept = (() => { try { return session?.getItem('lumen.nonudge') ?? null; } catch { return null; } })();
  if (kept === '1') return true;
  if (kept === '0') return false;
  return webdriver;
}

/** Any offer to install (card, chip) only in a browser that doesn't have Lumen yet. */
export function offerWanted(s: Pick<InstallSnapshot, 'installed' | 'running' | 'desktop'>): boolean {
  return !s.installed && !s.running && !s.desktop;
}

/** The welcome card: wanted, not downloaded already, due, and allowed here. */
export function welcomeWanted(
  s: Pick<InstallSnapshot, 'installed' | 'running' | 'desktop' | 'downloaded'>,
  state: NudgeState | null, now: number, disabled: boolean,
): boolean {
  return !disabled && offerWanted(s) && !s.downloaded && nudgeDue(state, now);
}

/** What may be going on that a pop-up must not interrupt. */
export type Activity = {
  signingIn: boolean; homeLoaded: boolean; planGesture: boolean; savePending: boolean; dialogOpen: boolean;
  /** Typing in a field: a pop-up that takes focus could turn the next Enter into its button. */
  typing?: boolean;
  /** Walking inside a room (docs/WALK.md): the card waits until the owner leaves. */
  walking?: boolean;
};

/** A card or pop-up may appear only over a loaded home with no edit, save or dialog in progress. */
export function mayInterrupt(a: Activity, opts: { needsHome?: boolean; waitForSave?: boolean } = {}): boolean {
  if (a.signingIn || a.planGesture || a.dialogOpen || a.typing || a.walking) return false;
  if (opts.needsHome && !a.homeLoaded) return false;
  if (opts.waitForSave && a.savePending) return false;
  return true;
}
