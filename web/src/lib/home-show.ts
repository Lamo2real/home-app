/**
 * Home's opening and a room shown on Home, as pure rules (docs/BUILDING.md "Opening Home", docs/LOOK.md "A room on
 * Home"): the building settles, then the camera flies in to the home, once per app launch. ui/HomeShow.tsx and
 * ui/RoomView.tsx play them. No clock of its own: the caller passes the time and the events.
 */
import type { HomeLayout, HomeState } from '../../../shared/contract';
import { FLIGHT_MS } from './flight';
import { roomLights, tourRooms } from './tour';

/** The building view settles this long before the fly-in, ms (engine settleOutside). */
export const SETTLE_MS = 2000;

/** One beat of the opening: the building settles, or the flight in through the roof. */
export type IntroBeat = { kind: 'settle' | 'inside'; ms: number };

/**
 * The opening's beats: the building settles (2 s), then the fly-in to Home's own view (2 s). A home with no building
 * has nothing to fly in from, and Reduce motion cuts to the end: no beats.
 */
export function introBeats(o: { building: boolean; reduced: boolean }): IntroBeat[] {
  return o.reduced || !o.building ? [] : [{ kind: 'settle', ms: SETTLE_MS }, { kind: 'inside', ms: FLIGHT_MS }];
}

/** The whole opening, ms. */
export const introMs = (beats: readonly IntroBeat[]): number => beats.reduce((t, b) => t + b.ms, 0);

// ---------- once per app launch ----------

let played = false;
/** Whether the opening has played (or was skipped) since the app launched. */
export const introPlayed = (): boolean => played;
export function markIntroPlayed(): void { played = true; }
export function resetHomeShowForTests(): void { played = false; }

/** localStorage key: 'off' turns the opening off (e2e/test.ts sets it unless a spec asks for it). */
export const INTRO_KEY = 'lumen.intro';

/**
 * Whether the opening plays now: once per launch, on Home itself (not the tour at /tour), when the 3D view is there
 * and there is a building to fly in from, and not turned off on this device.
 */
export function shouldPlayIntro(o: {
  played: boolean; path: string; visible: boolean; ready: boolean; failed: boolean; layout: HomeLayout; off: boolean; editMode: boolean;
}): boolean {
  return !o.played && !o.off && o.path === '/' && o.visible && o.ready && !o.failed && !o.editMode && !!o.layout.building && tourRooms(o.layout).length > 0;
}

/** Any key skips the opening, except a modifier pressed on its own (a shortcut being started). */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'OS', 'AltGraph']);
export const skipsIntro = (key: string): boolean => !MODIFIERS.has(key);

// ---------- a room on Home ----------

/** Whether a room tapped on Home gets its own view: it has a shape to stand in front of. */
export function showsRoom(layout: HomeLayout, roomId: string | null): boolean {
  return !!roomId && tourRooms(layout).some((r) => r.id === roomId);
}

/** The room before or after this one in the tour's order, round the ends (← and →, a swipe). */
export function neighbourRoom(layout: HomeLayout, roomId: string, dir: 1 | -1): string | null {
  const ids = tourRooms(layout).map((r) => r.id);
  const i = ids.indexOf(roomId);
  if (i < 0 || ids.length < 2) return null;
  return ids[(i + dir + ids.length) % ids.length]!;
}

/** The lamps the room view puts one tap away: the room's lights (as the tour counts them), in name order. */
export function roomLampIds(layout: HomeLayout, home: HomeState | null | undefined, roomId: string): string[] {
  return roomLights(layout, home, roomId).slice().sort((a, b) => a.name.localeCompare(b.name)).map((l) => l.id);
}
