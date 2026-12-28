/**
 * The press of "Show them" on Home (docs/STREET.md "From the map"). It lives here and not in the note: a tap on a lamp
 * takes the note away, and the question goes on.
 */
import { useSyncExternalStore } from 'react';
import { playSound } from './sound';
import { findStreet, type StreetWish } from './street-source';
import { sayStreetYes } from './street-yes';

export type Asking = { osmId: string; state: 'busy' | 'failed' } | null;

let asking: Asking = null, stop: AbortController | null = null;
const heard = new Set<() => void>();
const say = (next: Asking) => { asking = next; heard.forEach((f) => f()); };
const listen = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };

export const useAsking = (): Asking => useSyncExternalStore(listen, () => asking);

/** The one press the map is asked after. The yes is kept only when the map answered. */
export async function askForStreet(wish: Pick<StreetWish, 'building' | 'site'>): Promise<void> {
  const osmId = wish.building.osmId;
  if (!osmId) return;
  stop?.abort();
  const { signal } = stop = new AbortController();
  say({ osmId, state: 'busy' });
  const street = await findStreet({ ...wish, demo: false, mayAsk: true }, { signal }).catch(() => null);
  if (signal.aborted) return;
  say(street ? null : { osmId, state: 'failed' });
  if (street) sayStreetYes(osmId);
  playSound(street ? 'success' : 'error');
}

/** "Not now", or somebody signing out: nothing more comes of the press. */
export function stopAsking(): void {
  stop?.abort();
  say(null);
}
