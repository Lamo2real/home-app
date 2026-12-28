/**
 * Whether the owner said yes to asking the map for the street round this building (docs/STREET.md "From the map"). Kept
 * on this device, for that one building: another building is asked about anew. Without a yes the map is never asked.
 */
import { useSyncExternalStore } from 'react';
import { readItem, writeItem } from './storage';

/** Forgotten when somebody else signs in (lib/account.ts). */
export const STREET_YES_KEY = 'lumen.streetYes';
/** "Not now" to the offer on Home, for that one building (ui/StreetOffer.tsx). */
export const STREET_NO_KEY = 'lumen.streetNo';
const heard = new Set<() => void>();
/** For this visit when the browser keeps nothing. */
let now: string | null | undefined;

export const streetYes = (osmId: string | undefined): boolean => !!osmId && (readItem(STREET_YES_KEY) ?? now) === osmId;
/** The building's id is a yes, null takes it back. */
export function sayStreetYes(osmId: string | null): void {
  now = osmId;
  writeItem(STREET_YES_KEY, osmId);
  heard.forEach((f) => f());
}
export const useStreetYes = (osmId: string | undefined): boolean => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => streetYes(osmId));
