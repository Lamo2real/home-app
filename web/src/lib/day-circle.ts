/**
 * The 24-hour circle of My day (docs/DAYLIGHT.md "My day"): where a time stands on the ring, what the ring is drawn from
 * (lib/cycle.ts), and what a drag comes to. Pure, for ui/settings/DayCircle.tsx and its tests. Midnight is at the bottom,
 * noon at the top, and the day goes round like a clock.
 */
import type { DayCycle, DayPart, PartLight, Site } from '../../../shared/contract';
import {
  clearDark, hhmmOf, hourOf, hoursFrom, MIN_AWAKE, MIN_NIGHT, mix, noonHour, PARTS, shares,
} from './cycle';
import { sunTimes } from './sun';

/** The ring is worked out every ten minutes. */
export const STEPS = 144;
/** A drag and an arrow key move a time this many minutes at a time. */
export const DRAG_STEP = 5;
/** Half the drawing's width: everything below is in these units. */
export const HALF = 200;

/** The three times that can be moved. */
export type Handle = 'morningAt' | 'nightAt' | 'offAt';

export const minutesOf = (hhmm: string): number => Math.round(hourOf(hhmm) * 60);
export const timeOf = (minutes: number): string => hhmmOf(minutes / 60);

/** Where an hour stands, `r` from the middle: 0 at the bottom, 6 at the left, 12 at the top, 18 at the right. */
export function spot(hour: number, r: number): [x: number, y: number] {
  const a = (hour / 24) * 2 * Math.PI;
  return [HALF - r * Math.sin(a), HALF + r * Math.cos(a)];
}

/** The minute of the day a point lies at, measured from the middle of the circle. */
export function minuteAt(dx: number, dy: number): number {
  return ((Math.atan2(-dx, dy) / (2 * Math.PI)) * 1440 + 1440) % 1440;
}

/** The short way round from one minute to another, -720..720. */
export function turned(from: number, to: number): number {
  const d = (((to - from) % 1440) + 1440) % 1440;
  return d > 720 ? d - 1440 : d;
}

/** The time `handle` has now; an off time that is not set has none. */
export const timeAt = (c: DayCycle, handle: Handle): string | null => c[handle] ?? null;

/**
 * Moves a time by so many minutes, in steps of five. Morning and night stop where the day or the night would get too
 * short (lib/cycle.ts `timesFit`) and never jump over; the off time goes anywhere.
 */
export function moved(c: DayCycle, handle: Handle, byMinutes: number): DayCycle {
  const was = timeAt(c, handle);
  if (was === null) return c;
  const start = minutesOf(was);
  const to = Math.round((start + byMinutes) / DRAG_STEP) * DRAG_STEP;
  if (handle === 'offAt') return { ...c, offAt: timeOf(to) };
  const awake = hoursFrom(hourOf(c.morningAt), hourOf(c.nightAt)) * 60;
  const wanted = handle === 'nightAt' ? awake + (to - start) : awake - (to - start);
  const held = Math.min((24 - MIN_NIGHT) * 60, Math.max(MIN_AWAKE * 60, wanted));
  return { ...c, [handle]: handle === 'nightAt' ? timeOf(minutesOf(c.morningAt) + held) : timeOf(minutesOf(c.nightAt) - held) };
}

/** Puts a time where it was typed, or as near as it fits. */
export function typed(c: DayCycle, handle: Handle, minutes: number): DayCycle {
  const want = { ...c, [handle]: timeOf(minutes) };
  if (handle === 'offAt') return want;
  const awake = hoursFrom(hourOf(want.morningAt), hourOf(want.nightAt)) * 60;
  const least = MIN_AWAKE * 60, most = (24 - MIN_NIGHT) * 60;
  if (awake >= least && awake <= most) return want;
  // Between the two ends there is a gap of six hours: the nearer end.
  const over = awake > most ? awake - most : awake + 1440 - most;
  const held = over < least + (1440 - most) - over ? most : least;
  return { ...c, [handle]: handle === 'nightAt' ? timeOf(minutesOf(c.morningAt) + held) : timeOf(minutesOf(c.nightAt) - held) };
}

/**
 * A time dragged to a minute of the day. It goes with the hand wherever it fits; over the gap where it does not, it waits at
 * the end it came to.
 */
export function dragged(c: DayCycle, handle: Handle, minute: number): DayCycle {
  const want = Math.round(minute / DRAG_STEP) * DRAG_STEP;
  const got = typed(c, handle, want);
  return got[handle] === timeOf(want) ? got : moved(c, handle, turned(minutesOf(timeAt(c, handle)!), want));
}

/** The off time a first press gives: 23:00, or half an hour into the night when 23:00 is not in it. */
export function firstOff(c: DayCycle): string {
  const night = hourOf(c.nightAt);
  return hoursFrom(night, 23) < hoursFrom(night, hourOf(c.morningAt)) ? '23:00' : hhmmOf(night + 0.5);
}

/** How dark it is round the clock under a clear sky, and when the sun is highest. Worked out once a day, not per drag. */
export type DaySky = { dark: number[]; noon: number; sunrise: number | null; sunset: number | null };

const clockHour = (d: Date | null) => (d ? d.getHours() + d.getMinutes() / 60 : null);

/** Today at the home. With no place set: a plain day in the middle of the map, and no times for the sun. */
export function daySky(site: Site | null | undefined, day: Date): DaySky {
  const at = (minutes: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes);
  const noonDay = at(720);
  const place: Site = site ?? { lat: 45, lon: -noonDay.getTimezoneOffset() / 4, northDeg: 0 };
  const sun = site ? sunTimes(noonDay, site.lat, site.lon) : null;
  return {
    dark: Array.from({ length: STEPS }, (_, i) => clearDark(place, at(i * 10))),
    noon: noonHour(place, noonDay),
    sunrise: clockHour(sun?.sunrise ?? null),
    sunset: clockHour(sun?.sunset ?? null),
  };
}

/** One step of the ring: what a lamp gets then, and the part there is most of. */
export type RingStep = PartLight & { part: DayPart };

export function ring(c: DayCycle, sky: DaySky, lightId?: string): RingStep[] {
  return sky.dark.map((dark, i) => {
    const s = shares(c, (i * 24) / STEPS, dark, sky.noon);
    return { ...mix(c, s, lightId), part: PARTS.reduce((best, p) => (s[p] > s[best] ? p : best), 'morning' as DayPart) };
  });
}

/** The ring starts here; the stronger the light, the further out it reaches. */
export const RING_IN = 138;
export const RING_OUT = 178;
export const reach = (brightness: number): number => RING_IN + 5 + ((RING_OUT - RING_IN - 5) * brightness) / 100;

const at = (hour: number, r: number) => spot(hour, r).map((n) => n.toFixed(2)).join(' ');

/** The slice of the ring from step `i` to the next, a hair over it so no gap shows. */
export function slice(steps: readonly RingStep[], i: number): string {
  const a = (i * 24) / STEPS, b = ((i + 1.12) * 24) / STEPS;
  const out = reach(steps[i]!.brightness), next = reach(steps[(i + 1) % steps.length]!.brightness);
  return `M${at(a, RING_IN)}L${at(a, out)}L${at(b, next)}L${at(b, RING_IN)}Z`;
}

/** The stretches of the day (from hour, to hour) where `part` is the most there is. One over midnight is one stretch. */
export function stretches(steps: readonly RingStep[], part: DayPart): [from: number, to: number][] {
  const n = steps.length, is = (i: number) => steps[((i % n) + n) % n]!.part === part;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    if (!is(i) || is(i - 1)) continue;
    let end = i + 1;
    while (is(end) && end < i + n) end++;
    out.push([(i * 24) / n, (end * 24) / n]);
  }
  if (!out.length) return is(0) ? [[0, 24]] : [];
  // The few minutes between two other parts are not a time of their own.
  const long = out.filter(([a, b]) => b - a > 0.6);
  return long.length ? long : out;
}

/** A line along the circle from one hour to a later one. */
export function arc(from: number, to: number, r: number): string {
  const end = Math.min(to, from + 23.99);
  return `M${at(from, r)}A${r} ${r} 0 ${end - from > 12 ? 1 : 0} 1 ${at(end, r)}`;
}
