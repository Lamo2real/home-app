/**
 * Home moves like the owner's video (docs/BUILDING.md "Opening Home", docs/TOUR.md "Rooms on Home"), as pure rules:
 * the opening (the building settles, the fly-in to the plan, the walls rise, the home fills in), once per app launch,
 * and a room tapped on Home shown the way the tour shows it. The engine's tour (CONTRACT v1.18, `house.tour`) does the
 * moving; ui/HomeShow.tsx plays these beats on it. No clock of its own: the caller passes the time and the events.
 */
import type { HomeLayout, HomeState } from '../../../shared/contract';
import { FLIGHT_MS } from './flight';
import { roomLights, tourRooms } from './tour';
import { shotMs, type TourShot } from './tour-shots';

/** The building view settles this long before the fly-in, ms (engine settleOutside). */
export const SETTLE_MS = 2000;
/** The flat plan holds this long before the walls rise: long enough to read it as a plan, ms. From the building the
 *  fly-in has already shown it as it landed, so the hold is shorter. */
export const PLAN_HOLD_MS = { building: 500, home: 900 } as const;

/** One beat of the opening: the building settles, a hold, or a tour shot (with the blue wash when it is a flight). */
export type IntroBeat =
  | { kind: 'settle'; ms: number }
  | { kind: 'hold'; ms: number }
  | { kind: 'shot'; shot: TourShot; instant: boolean; wash: number };

/**
 * The opening's beats. From the building: it settles (2 s), the fly-in lands straight above the plan (2 s, the blue
 * wash), a short hold, the walls rise (2.4 s), the home fills in as the camera comes to Home's own view (1.8 s). Without
 * a building it starts on the plan (one frame). Reduce motion: no beats (the caller cuts to the end).
 */
export function introBeats(o: { building: boolean; reduced: boolean }): IntroBeat[] {
  if (o.reduced) return [];
  const tail: IntroBeat[] = [
    { kind: 'shot', shot: { kind: 'rise' }, instant: false, wash: 0 },
    { kind: 'shot', shot: { kind: 'home' }, instant: false, wash: 0 },
  ];
  if (o.building) {
    return [
      { kind: 'settle', ms: SETTLE_MS },
      { kind: 'shot', shot: { kind: 'plan' }, instant: false, wash: FLIGHT_MS },
      { kind: 'hold', ms: PLAN_HOLD_MS.building },
      ...tail,
    ];
  }
  return [{ kind: 'shot', shot: { kind: 'plan' }, instant: true, wash: 0 }, { kind: 'hold', ms: PLAN_HOLD_MS.home }, ...tail];
}

/** How long a beat may take before the opening moves on anyway (a lost event, a hidden tab), ms. */
export function beatLimit(b: IntroBeat): number {
  if (b.kind !== 'shot') return b.ms;
  const own = b.shot.kind === 'plan' && b.wash > 0 ? FLIGHT_MS : shotMs(b.shot.kind);
  return (b.instant ? 0 : own) + 1500;
}

/** The whole opening, ms, as planned (for tests and the docs; the real one waits on the engine's 'still'). */
export function introMs(beats: readonly IntroBeat[]): number {
  return beats.reduce((t, b) => t + (b.kind === 'shot' ? (b.instant ? 0 : b.shot.kind === 'plan' && b.wash > 0 ? FLIGHT_MS : shotMs(b.shot.kind)) : b.ms), 0);
}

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
 * and the plan has a room with a shape, and not turned off on this device.
 */
export function shouldPlayIntro(o: {
  played: boolean; path: string; visible: boolean; ready: boolean; failed: boolean; layout: HomeLayout; off: boolean; editMode: boolean;
}): boolean {
  return !o.played && !o.off && o.path === '/' && o.visible && o.ready && !o.failed && !o.editMode && tourRooms(o.layout).length > 0;
}

/** Any key skips the opening, except a modifier pressed on its own (a shortcut being started). */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn', 'OS', 'AltGraph']);
export const skipsIntro = (key: string): boolean => !MODIFIERS.has(key);

// ---------- a room on Home ----------

/**
 * What the room view on Home does next, from what runs now (`running`: the room shown, or null while it flies back to
 * the whole home; undefined: not running) and what is wanted (`want`: the focused room, null for none). `eligible`
 * false (walking, arranging, another tab, the tour): it ends at once.
 */
export type ShowAction = 'none' | 'start' | 'room' | 'leave' | 'end';
export function showAction(running: string | null | undefined, want: string | null, eligible: boolean): ShowAction {
  if (running === undefined) return eligible && want ? 'start' : 'none';
  if (!eligible) return 'end';
  if (want) return want === running ? 'none' : 'room';
  return running === null ? 'none' : 'leave';
}

/** Whether a room tapped on Home is shown the tour's way: it has a shape the tour can frame. */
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
