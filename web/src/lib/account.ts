/**
 * One device, more than one account (docs/PEOPLE.md "On a shared device"): what this browser keeps about a home is
 * forgotten at sign-out and when somebody else signs in, so nobody sees another person's floor plan picture or backup.
 */
import { forgetPhotos } from './photo-store';
import { PLACE_DB } from './place';
import { readItem, writeItem } from './storage';
import { STREET_DB } from './street-source';
import { stopAsking } from './street-ask';
import { noteKept, notePassed, sayStreetYes, STREET_NO_KEY } from './street-yes';
import { forgetUnsent } from './unsent';

export const ACCOUNT_KEY = 'lumen.account';
/** Shows a home, or says where it is. */
const HOME = ['lumen.import.backup', 'lumen.demo.import.backup', 'lumen.demo.layout', 'lumen.demo.scenes', 'lumen.demo.prefs', 'lumen.demo.automations'];
const HOME_SESSION = ['lumen.import.scan'];
const HOME_DB = ['lumen-import', STREET_DB, PLACE_DB];
/** One person's choices, which show nothing of a home: kept over their own sign-out. Sound, install and update choices stay for all. */
const CHOICES = ['lumen.underlay', 'lumen.sky', 'lumen.startView'];

/** Everything this device keeps of a home, gone: at sign-out, and for another account. */
export function forgetHome(): void {
  HOME.forEach((k) => writeItem(k, null));
  stopAsking();
  sayStreetYes(null);
  notePassed(null);
  noteKept(null);
  writeItem(STREET_NO_KEY, null);
  forgetUnsent();
  HOME_SESSION.forEach((k) => writeItem(k, null, 'session'));
  try { HOME_DB.forEach((db) => indexedDB.deleteDatabase(db)); } catch { /* no IndexedDB: nothing is kept there */ }
  forgetPhotos();
}

/** Remembers who signed in. True when it is somebody else than last time (their things are then gone). */
export function noteAccount(sub: string): boolean {
  const before = readItem(ACCOUNT_KEY);
  if (before === sub) return false;
  writeItem(ACCOUNT_KEY, sub);
  if (before === null) return false;
  CHOICES.forEach((k) => writeItem(k, null));
  forgetHome();
  return true;
}
