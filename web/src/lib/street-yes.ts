/**
 * Whether the owner said yes to asking the map for the street round this building (docs/STREET.md "From the map"). The
 * answer is kept with the home's building (`streetOk`, CONTRACT v1.32), so every device has it; this device keeps its own
 * yes too, for one given before that. Another building is asked about anew. Without a yes the map is never asked.
 */
import { useSyncExternalStore } from 'react';
import type { Building } from '../../../shared/contract';
import { readItem, writeItem } from './storage';

/** Forgotten when somebody else signs in (lib/account.ts). */
export const STREET_YES_KEY = 'lumen.streetYes';
/** "Not now" to the offer on Home, for that one building (ui/StreetOffer.tsx). */
export const STREET_NO_KEY = 'lumen.streetNo';
/** The building whose answer the home has had from this device, or had already: its yes is not passed on again. */
export const STREET_PASSED_KEY = 'lumen.streetPassed';
export const wasPassed = (osmId: string): boolean => readItem(STREET_PASSED_KEY) === osmId;
export const notePassed = (osmId: string | null): void => writeItem(STREET_PASSED_KEY, osmId);
/** The building whose answer the server was seen to keep. From then on this device's own yes does not speak for the home. */
export const STREET_KEPT_KEY = 'lumen.streetKept';
export const noteKept = (osmId: string | null): void => writeItem(STREET_KEPT_KEY, osmId);
/** A copy that came from the server: an old server drops the answer, and then this says nothing. */
export const noteServerAnswer = (l: { building?: Building } | null): void => { if (l?.building?.osmId && l.building.streetOk !== undefined) noteKept(l.building.osmId); };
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

/**
 * The home's answer when it has one, else this device's own yes, but only while the server was never seen to keep an
 * answer for the building: one that did and says nothing now (removed and saved again, say) is asked about anew.
 */
export const mayStreet = (building: Building | undefined, here = streetYes(building?.osmId)): boolean =>
  !!building?.osmId && (building.streetOk ?? (here && readItem(STREET_KEPT_KEY) !== building.osmId));
export function useStreetMay(building: Building | undefined): boolean {
  return mayStreet(building, useStreetYes(building?.osmId));
}
