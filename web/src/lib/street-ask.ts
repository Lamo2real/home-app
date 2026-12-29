/**
 * The press that asks for the street, and what became of it (docs/STREET.md "From the map"). It lives here and not in the
 * note: a tap on a lamp takes the note away, and the question goes on. A map that does not answer is asked again by
 * itself later in this visit.
 */
import { useSyncExternalStore } from 'react';
import { playSound } from './sound';
import { AGAIN_MS, findStreet, mapIsSilent, type StreetWish } from './street-source';

export type Asking = { osmId: string; state: 'busy' | 'failed' | 'none' } | null;
/** Just past the ten minutes the map is left alone after a "no". */
export const LATER_MS = AGAIN_MS + 1000;

let asking: Asking = null, stop: AbortController | null = null, later: ReturnType<typeof setTimeout> | undefined;
const heard = new Set<() => void>();
const say = (next: Asking) => { asking = next; heard.forEach((f) => f()); };
const listen = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };

export const useAsking = (): Asking => useSyncExternalStore(listen, () => asking);

type Wish = Pick<StreetWish, 'building' | 'site'>;

/** The home the press was made in: `kept` saves the yes; `still` says whether it wants the street yet (throws when it cannot tell). */
export type StreetHome = { kept: () => void; still: () => Promise<boolean> };

/**
 * The press the map is asked after. The yes is saved only when the map answered ("no streets here" is an answer).
 * `again`: the same press asked once more by itself, with no busy note and no sound. Ten minutes have passed then, so
 * the home is asked first, and once more before the yes is saved: a "no" or a change from anywhere ends it.
 */
export async function askForStreet(wish: Wish, home: StreetHome, again = false): Promise<void> {
  const osmId = wish.building.osmId;
  if (!osmId) return;
  clearTimeout(later);
  stop?.abort();
  const { signal } = stop = new AbortController();
  if (!again) say({ osmId, state: 'busy' });
  /** Whether to go on. */
  const wanted = async () => {
    if (!again) return true;
    const yes = await home.still().catch(() => null);
    if (signal.aborted) return false;
    if (yes) return true;
    if (yes === null) askLater(wish, home); else stopAsking();
    return false;
  };
  if (!(await wanted())) return;
  const street = await findStreet({ ...wish, demo: false, mayAsk: true }, { signal }).catch(() => null);
  if (signal.aborted) return;
  const silent = !street && mapIsSilent();
  if (silent) askLater(wish, home);
  else {
    if (!(await wanted())) return;
    say(street ? null : { osmId, state: 'none' });
    home.kept();
  }
  if (!again) playSound(silent ? 'error' : 'success');
}

/** The map did not answer a press: it is made again later. */
export function askLater(wish: Wish, home: StreetHome): void {
  if (!wish.building.osmId) return;
  say({ osmId: wish.building.osmId, state: 'failed' });
  clearTimeout(later);
  later = setTimeout(() => void askForStreet(wish, home, true), LATER_MS);
}

/** For a home that already has the yes: whether the map answered for it just now. */
export function mapAnswered(osmId: string, answered: boolean): void {
  if (!answered) say({ osmId, state: 'failed' });
  else if (asking?.osmId === osmId) { clearTimeout(later); say(null); }
}

/** "Not now", the yes taken back, or somebody signing out: nothing more comes of the press. */
export function stopAsking(): void {
  clearTimeout(later);
  stop?.abort();
  say(null);
}
