/**
 * My day (docs/DAYLIGHT.md "My day", CONTRACT v1.35): the owner's light for morning, day, evening and night, and what a
 * lamp gets from it at any hour. Pure. The API's `daylight/cycle.py` is the same sums with the real weather; here the sky
 * is clear, for the 24-hour circle and the demo.
 */
import type { DayCycle, DayPart, PartLight, Site } from '../../../shared/contract';
import { sunPosition } from './sun';

export const PARTS: readonly DayPart[] = ['morning', 'day', 'evening', 'night'];
export const PART_NAMES: Record<DayPart, string> = { morning: 'Morning', day: 'Day', evening: 'Evening', night: 'Night' };

export const DEFAULT_CYCLE: DayCycle = {
  parts: {
    morning: { brightness: 60, mirek: 357 },
    day: { brightness: 80, mirek: 233 },
    evening: { brightness: 70, mirek: 370 },
    night: { brightness: 10, mirek: 454 },
  },
  morningAt: '06:30', nightAt: '22:30', offAt: null, sunDims: true,
};

/** Shortest wake (morning to night) and shortest night, in hours. */
export const MIN_AWAKE = 4;
export const MIN_NIGHT = 2;

export const hourOf = (hhmm: string): number => Number(hhmm.slice(0, 2)) + Number(hhmm.slice(3, 5)) / 60;
export const hhmmOf = (hour: number): string => {
  const m = ((Math.round(hour * 60) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
/** Hours forward round the clock from `a` to `b`, 0..24. */
export const hoursFrom = (a: number, b: number): number => (((b - a) % 24) + 24) % 24;

export function timesFit(morningAt: string, nightAt: string): boolean {
  const awake = hoursFrom(hourOf(morningAt), hourOf(nightAt));
  return awake >= MIN_AWAKE && 24 - awake >= MIN_NIGHT;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Night's share: it comes over the hour before `nightAt` and goes over the half hour before `morningAt`. */
export function nightShare(c: DayCycle, hour: number): number {
  const start = hourOf(c.nightAt) - 1;
  const t = hoursFrom(start, hour);
  const ends = hoursFrom(start, hourOf(c.morningAt));
  if (t < 1) return t;
  if (t < ends - 0.5) return 1;
  return t < ends ? (ends - t) / 0.5 : 0;
}

/**
 * How much of each part there is at `hour`; they add up to 1. `dark`: 0 in daylight, 1 when it is dark outside.
 * `noon`: the local hour the sun is highest.
 */
export function shares(c: DayCycle, hour: number, dark: number, noon: number): Record<DayPart, number> {
  const night = nightShare(c, hour);
  const morningAt = hourOf(c.morningAt);
  const up = hoursFrom(morningAt, hour);
  // The morning is seen every day, also in summer: night turns into it in the half hour before, then it is there for half
  // an hour whole, then an hour on its way out.
  const waking = up >= 23.5 ? 1 : clamp01(1.5 - up);
  const noonIn = hoursFrom(morningAt, noon);
  // Somebody who gets up after noon has evening, not morning, once it is dark.
  const late = noonIn > 12 ? 1 : clamp01((up - noonIn + 1) / 2);
  const lamp = Math.max(dark, waking);
  const am = Math.max(waking, 1 - late);
  const awake = 1 - night;
  return { morning: awake * lamp * am, day: awake * (1 - lamp), evening: awake * lamp * (1 - am), night };
}

/** The light a lamp has for a part: its own, else everybody's. */
export function partLight(c: DayCycle, part: DayPart, lightId?: string): PartLight {
  return (lightId ? c.lamps?.[lightId]?.[part] : undefined) ?? c.parts[part];
}

/** `daylight`: 0..1, how full of daylight the room is. */
export function mix(c: DayCycle, share: Record<DayPart, number>, lightId?: string, daylight = 0): PartLight {
  let brightness = 0, mirek = 0;
  for (const p of PARTS) {
    const l = partLight(c, p, lightId);
    brightness += share[p] * l.brightness * (p === 'day' && c.sunDims ? 1 - 0.65 * daylight : 1);
    mirek += share[p] * l.mirek;
  }
  return { brightness: Math.max(1, Math.round(brightness)), mirek: Math.round(mirek) };
}

/** How dark it is outside under a clear sky: 0 with the sun 1.5° up, 1 with it 6° down. */
export function clearDark(site: Site, at: Date): number {
  const t = clamp01((1.5 - sunPosition(at, site.lat, site.lon).altitudeDeg) / 7.5);
  return t * t * (3 - 2 * t);
}

const localHour = (at: Date) => at.getHours() + at.getMinutes() / 60;

/** The local hour of solar noon, on this device's clock (a few minutes off: no equation of time). */
export function noonHour(site: Site, at: Date): number {
  const solar = at.getUTCHours() + at.getUTCMinutes() / 60 + site.lon / 15;
  return hoursFrom(0, localHour(at) + 12 - solar);
}

export function sharesAt(c: DayCycle, site: Site, at: Date): Record<DayPart, number> {
  return shares(c, localHour(at), clearDark(site, at), noonHour(site, at));
}

/** What a lamp gets at this moment under a clear sky. */
export function lightAt(c: DayCycle, site: Site, at: Date, lightId?: string, daylight = 0): PartLight {
  return mix(c, sharesAt(c, site, at), lightId, daylight);
}

/** The part there is most of now. */
export function partNow(c: DayCycle, site: Site, at: Date): DayPart {
  const s = sharesAt(c, site, at);
  return PARTS.reduce((best, p) => (s[p] > s[best] ? p : best), 'morning' as DayPart);
}

/** Change one part for every lamp (`ids` null; lamps with their own light for it keep that) or for these lights alone. */
export function withPart(c: DayCycle, part: DayPart, light: PartLight, ids: readonly string[] | null): DayCycle {
  if (!ids) return { ...c, parts: { ...c.parts, [part]: light } };
  const lamps = { ...c.lamps };
  for (const id of ids) lamps[id] = { ...lamps[id], [part]: light };
  return { ...c, lamps };
}

/** These lights go back to everybody's light, in one part or in all of them. */
export function withoutOwn(c: DayCycle, ids: readonly string[], part?: DayPart): DayCycle {
  const lamps = { ...c.lamps };
  for (const id of ids) {
    const { [part ?? 'day']: _, ...rest } = lamps[id] ?? {};
    if (part && Object.keys(rest).length) lamps[id] = rest; else delete lamps[id];
  }
  const { lamps: _, ...bare } = c;
  return Object.keys(lamps).length ? { ...bare, lamps } : bare;
}
