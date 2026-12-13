/**
 * Lights follow the daylight (docs/DAYLIGHT.md "What the owner sees"): the plain-words status line and the
 * room switches. Pure, for the Settings card and its tests. The worker that turns lamps on lives in the API.
 */
import type { DaylightSettings, DaylightStatus } from '../../../shared/contract';

export const DEFAULT_DAYLIGHT: DaylightSettings = { enabled: false, roomIds: null, brightness: 70 };

export const BRIGHTNESS_CHOICES: readonly { label: string; value: number }[] = [
  { label: 'A little', value: 40 },
  { label: 'Medium', value: 70 },
  { label: 'Bright', value: 100 },
];

/** The choice nearest a stored brightness (any 20..100 is valid in the contract). */
export function brightnessChoice(value: number): number {
  return BRIGHTNESS_CHOICES.reduce((best, c) => (Math.abs(c.value - value) < Math.abs(best - value) ? c.value : best), 70);
}

/** Is this room's switch on? Every room is on while "Every room" is on. */
export function roomOn(settings: DaylightSettings, roomId: string): boolean {
  return settings.roomIds === null || settings.roomIds.includes(roomId);
}

/**
 * Flip one room. Turning one off while "Every room" is on keeps all the others, so nothing else changes.
 * The list stays in the order of `allRoomIds`, and rooms that no longer exist are dropped.
 */
export function withRoom(settings: DaylightSettings, roomId: string, on: boolean, allRoomIds: readonly string[]): DaylightSettings {
  const current = new Set(settings.roomIds ?? allRoomIds);
  if (on) current.add(roomId); else current.delete(roomId);
  return { ...settings, roomIds: allRoomIds.filter((id) => current.has(id)) };
}

export function withEveryRoom(settings: DaylightSettings, every: boolean, allRoomIds: readonly string[]): DaylightSettings {
  return { ...settings, roomIds: every ? null : [...allRoomIds] };
}

type Clock = { now: Date; timeZone?: string };

function hhmm(iso: string, { timeZone }: Clock): string {
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(iso));
}

function dayOf(date: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(date);
}

/** "today", "tomorrow" or "" (further away, or in the past). */
function whichDay(iso: string, clock: Clock): string {
  const day = dayOf(new Date(iso), clock.timeZone);
  if (day === dayOf(clock.now, clock.timeZone)) return 'today';
  if (day === dayOf(new Date(clock.now.getTime() + 86_400_000), clock.timeZone)) return 'tomorrow';
  return '';
}

export type DaylightLine = { text: string; notes: string[] };

/** What the card says, in words a 7-year-old understands. */
export function daylightLine(status: DaylightStatus, settings: DaylightSettings, clock: Clock): DaylightLine {
  const notes: string[] = [];
  if (status.weather === 'clear_sky' && settings.enabled && ['waiting', 'following'].includes(status.phase)) {
    notes.push('No weather right now, so Lumen guesses a clear sky.');
  }
  const n = status.handsOff.length;
  if (settings.enabled && n > 0) {
    notes.push(`Lumen is leaving ${n === 1 ? '1 light' : `${n} lights`} alone tonight, because you changed ${n === 1 ? 'it' : 'them'}.`);
  }
  switch (status.phase) {
    case 'off':
      return { text: 'Off. Your lights stay just as you leave them.', notes: [] };
    case 'no_site':
      return { text: 'Set where your home is first, above.', notes: [] };
    case 'no_hue':
      return { text: 'Connect Hue first, in My lights.', notes: [] };
    case 'too_light':
      return { text: "It doesn't get dark enough for lamps right now.", notes };
    case 'done':
      return { text: 'Done for today. Your lights are all the way on.', notes };
    case 'following':
      return { text: `It's getting dark. Your lights are coming on, a little at a time (${Math.round(status.level * 100)} % of the way).`, notes };
    case 'waiting': {
      if (!status.startsAt || new Date(status.startsAt) < clock.now) return { text: 'Waiting for it to get dark.', notes };
      const day = whichDay(status.startsAt, clock);
      const when = day === 'today' ? 'Today your' : day === 'tomorrow' ? 'Tomorrow your' : 'Your';
      const start = `${when} lights start at about ${hhmm(status.startsAt, clock)}`;
      const end = status.darkAt ? ` and are all the way on by ${hhmm(status.darkAt, clock)}.` : ". It doesn't get fully dark tonight.";
      return { text: start + end, notes };
    }
  }
}
