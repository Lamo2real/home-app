/** Finding new lamps (docs/HUE.md "Finding new lamps"; CONTRACT.md v1.27): the code on a lamp, and how long to keep looking. */
import { hasCode } from '../providers/types';

/** A bridge may not say it is looking at once: it is not believed to be done before this. */
export const SEARCH_MIN_MS = 10_000;
export const SEARCH_POLL_MS = 5_000;
export const SEARCH_MAX_MS = 120_000;

/** The six characters printed on a lamp, 0-9 and A-F, however they were typed (a letter O is a zero); else null. */
export function lampCode(typed: string): string | null {
  const code = typed.replace(/[\s-]/g, '').toUpperCase().replace(/O/g, '0');
  return /^[0-9A-F]{6}$/.test(code) ? code : null;
}

/** Asking again would not help: the bridge cannot search, or it is not connected any more. */
const FINAL = ['hue_search_unavailable', 'hue_not_linked', 'signed_out'];

/**
 * Looks in every 5 s until the bridge says it is done (never before 10 s) or 2 minutes are up, then calls `over` once,
 * with what the last look failed on, if it did. A look that fails on something passing is tried again. Returns how to
 * stop, which leaves no timer behind.
 */
export function watchSearch(look: () => Promise<{ active: boolean }>, over: (error: unknown) => void): () => void {
  const from = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const wait = () => { timer = setTimeout(() => void again(), Math.max(0, Math.min(SEARCH_POLL_MS, SEARCH_MAX_MS - (Date.now() - from)))); };
  const again = async () => {
    timer = null;
    let active = true, error: unknown = null;
    try { active = (await look()).active; } catch (e) { error = e; }
    if (stopped) return;
    const spent = Date.now() - from;
    if (FINAL.some((c) => hasCode(error, c)) || spent >= SEARCH_MAX_MS || (!active && spent >= SEARCH_MIN_MS)) over(error);
    else wait();
  };
  wait();
  return () => { stopped = true; if (timer) clearTimeout(timer); timer = null; };
}
