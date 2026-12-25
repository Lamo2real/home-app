/**
 * One device, more than one account (docs/PEOPLE.md "On a shared device"): what this browser keeps about a home is
 * forgotten when somebody else signs in, so nobody sees another person's floor plan picture or backup.
 */
import { forgetPhotos } from './photo-store';
import { readItem, writeItem } from './storage';
import { STREET_DB } from './street-source';
import { sayStreetYes } from './street-yes';
import { forgetUnsent } from './unsent';

export const ACCOUNT_KEY = 'lumen.account';
/** Kept per device but about one person's home. Sound, install and update choices stay. */
const PERSONAL = ['lumen.underlay', 'lumen.import.backup', 'lumen.sky', 'lumen.startView', 'lumen.demo.layout', 'lumen.demo.scenes'];
const PERSONAL_SESSION = ['lumen.import.scan'];
const PERSONAL_DB = ['lumen-import', STREET_DB];

/** Remembers who signed in. True when it is somebody else than last time (their things are then gone). */
export function noteAccount(sub: string): boolean {
  const before = readItem(ACCOUNT_KEY);
  if (before === sub) return false;
  writeItem(ACCOUNT_KEY, sub);
  if (before === null) return false;
  PERSONAL.forEach((k) => writeItem(k, null));
  sayStreetYes(null);
  forgetUnsent();
  PERSONAL_SESSION.forEach((k) => writeItem(k, null, 'session'));
  try { PERSONAL_DB.forEach((db) => indexedDB.deleteDatabase(db)); } catch { /* no IndexedDB: nothing is kept there */ }
  forgetPhotos();
  return true;
}
