/**
 * Settings routes (docs/INSTALL-AND-SETTINGS.md §2): the list at /settings and one screen per row at
 * /settings/<id>. Also which tab any path lights, and a room's own address. Pure helpers, for the Shell, the sign-in gate
 * and tests.
 */
import type { GroupId } from '../../../../shared/contract';


export type ScreenId = 'start' | 'lights' | 'devices' | 'home' | 'sun' | 'day' | 'building' | 'app' | 'people' | 'me' | 'emails' | 'help' | 'credits';

/** The rows of the Settings list, in order. */
export const SCREENS: readonly { id: ScreenId; label: string }[] = [
  { id: 'start', label: 'Getting started' },
  { id: 'lights', label: 'My lights' },
  { id: 'devices', label: 'Switches and sensors' },
  { id: 'home', label: 'My home' },
  { id: 'sun', label: 'Sun and weather' },
  { id: 'day', label: 'My day' },
  { id: 'building', label: 'My building' },
  { id: 'app', label: 'Get the app' },
  { id: 'people', label: 'People' },
  { id: 'me', label: 'Me' },
  { id: 'emails', label: 'Stop emails' },
  { id: 'help', label: 'Help' },
  { id: 'credits', label: 'Credits' },
];

export const SETTINGS = '/settings';
export const settingsPath = (id: ScreenId) => `${SETTINGS}/${id}`;
export const screenLabel = (id: ScreenId) => SCREENS.find((s) => s.id === id)!.label;

/** /settings, /settings/ or /settings/<anything>. */
export function isSettingsPath(path: string): boolean {
  return path === SETTINGS || path.startsWith(`${SETTINGS}/`);
}

/**
 * Which screen a path opens: null for the list itself, undefined when the path isn't Settings.
 * An unknown /settings/<x> (an old link, a typo) is the list, never a blank page.
 */
export function screenFor(path: string): ScreenId | null | undefined {
  if (!isSettingsPath(path)) return undefined;
  const id = path.slice(SETTINGS.length + 1).replace(/\/+$/, '');
  return SCREENS.some((s) => s.id === id) ? (id as ScreenId) : null;
}

/**
 * The rows to show. Get the app goes away once Lumen is installed; People is the owner's only; Getting started is
 * for real homes and the new person's demo (`setup`), not the ready-made demo; Stop emails is for an account that
 * gets them (`mails`), not the owner, the household or the demo.
 */
export function visibleScreens(installed: boolean, owner = false, setup = false, mails = false): ScreenId[] {
  return SCREENS.map((s) => s.id)
    .filter((id) => (id !== 'app' || !installed) && (id !== 'people' || owner) && (id !== 'start' || setup) && (id !== 'emails' || mails));
}

/** A room's or group's own screen. */
export const roomPath = (id: GroupId) => `/rooms/${id}`;
/** The room or group /rooms/<id> opens, or null. */
export const roomOf = (path: string): GroupId | null => /^\/rooms\/([^/]+)\/?$/.exec(path)?.[1] ?? null;

/** The tab a path lights up. Settings, its screens and /get-app all light Settings; a room's screen lights Rooms. */
export function tabFor(path: string, tabs: readonly string[]): string {
  if (isSettingsPath(path) || path === '/get-app') return SETTINGS;
  if (roomOf(path)) return '/rooms';
  return tabs.includes(path) ? path : '/';
}

/**
 * Where to send a page load, before the Shell draws, or null to stay.
 * - Back from Philips (`/settings?hue=linked|error`): the My lights screen, keeping the query.
 * - Signed in without a bridge: Getting started is the first stop; its screens and /get-app may stay.
 */
export function landing(pathname: string, search: string, unlinked: boolean): string | null {
  const hue = new URLSearchParams(search).get('hue');
  if (hue && screenFor(pathname) === null) return settingsPath('lights') + search;
  if (unlinked && !isSettingsPath(pathname) && pathname !== '/get-app') return settingsPath('start') + search;
  return null;
}

/**
 * `landing` for the first page of a start only: a page load, or a sign-in. The gate draws again whenever a message
 * comes or a try-again ends, and somebody who has walked to the Plan by then must stay there.
 */
export class FirstStop {
  private landed = false;

  to(pathname: string, search: string, unlinked: boolean): string | null {
    if (this.landed) return null;
    this.landed = true;
    return landing(pathname, search, unlinked);
  }

  /** Signed out: the next sign-in is a new start. */
  again() { this.landed = false; }
}
