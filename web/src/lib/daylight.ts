/**
 * Automatic lamps (docs/DAYLIGHT.md "What the owner sees"): the sentence beside the Home key, the status line,
 * the room switches and the demo's guess at the day. Pure, for the key, the Settings card and their tests. The
 * worker that changes real lamps lives in the API.
 */
import type { DaylightPut, DaylightResponse, DaylightSettings, DaylightStatus, Fixture, Light, Room, Site, SkyCondition } from '../../../shared/contract';
import { bulbsOf, lampName, lampOf } from './bulbs';
import { sunPosition } from './sun';

export const DEFAULT_DAYLIGHT: DaylightSettings = { enabled: false, roomIds: null, brightness: 70, auto: false };

// ---------- the lamps picked for Automatic ----------

/** What happens to a lamp turned off (docs/DAYLIGHT.md "Off means off"). */
export const OFF_STAYS = 'A lamp you turn off stays off. Turn it on and it gets the light for that time.';

export const PICK_LINE = 'Pick the lamps that may change by themselves.';
export const NONE_PICKED = 'No lamp is picked, so Automatic changes nothing.';

/** The two switches of the card: Automatic, and "Turn lamps on when it gets dark". */
export type DaylightSwitch = 'auto' | 'enabled';

/** Nothing was ever picked and this switch is off: it does not start until the owner picks a lamp. */
export const needsPick = (s: DaylightSettings, which: DaylightSwitch = 'auto'): boolean => !s[which] && !s.lightIds?.length;

type Placed = Pick<Light, 'id' | 'roomId'>;

/** The ticked lamps (light ids). Already on with no list, from before there was one: the lamps of its rooms, as before. */
export function picked(s: DaylightSettings, lights: readonly Placed[]): string[] {
  return s.lightIds || s.auto || s.enabled ? lights.filter((l) => inScope(s, l)).map((l) => l.id) : [];
}

/** Tick or clear these lights (every bulb of one lamp together). Lights that are gone are dropped. */
export function withLamp(s: DaylightSettings, ids: readonly string[], on: boolean, lights: readonly Placed[]): DaylightSettings {
  const next = new Set(picked(s, lights));
  for (const id of ids) if (on) next.add(id); else next.delete(id);
  return { ...s, lightIds: lights.map((l) => l.id).filter((id) => next.has(id)) };
}

/** May Lumen change this light by itself? The picked lamps; with no list, the lamps of the chosen rooms. */
export function inScope(s: DaylightSettings, light: Pick<Light, 'id' | 'roomId'>): boolean {
  if (s.lightIds) return s.lightIds.includes(light.id);
  return s.roomIds === null || (!!light.roomId && s.roomIds.includes(light.roomId));
}

export type LampRow = { key: string; name: string; ids: string[] };
export type LampRoom = { id: string; name: string; lamps: LampRow[] };

/**
 * The lamps to pick from, room by room. The bulbs of one lamp on the plan are one row. `plugs`: also those that only
 * switch on and off, which can come on when it gets dark but have no brightness or warmth to follow the day with.
 */
export function lampRows(rooms: readonly Room[], lights: readonly Light[], fixtures: readonly Fixture[], plugs = false): LampRoom[] {
  const can = new Map(lights.filter((l) => plugs || l.supports.dimming || l.supports.ct).map((l) => [l.id, l]));
  const seen = new Set<string>();
  const out = new Map<string, LampRoom>(rooms.map((r) => [r.id, { id: r.id, name: r.name, lamps: [] }]));
  const other: LampRoom = { id: '', name: 'Other lamps', lamps: [] };
  for (const light of can.values()) {
    if (seen.has(light.id)) continue;
    const fixture = lampOf(fixtures, light.id);
    const ids = (fixture ? bulbsOf(fixture) : [light.id]).filter((id) => can.has(id) && !seen.has(id));
    for (const id of ids) seen.add(id);
    const first = can.get(ids[0]!)!;
    (out.get(first.roomId ?? '') ?? other).lamps.push({ key: first.id, name: lampName(fixtures, first), ids });
  }
  return [...out.values(), other].filter((r) => r.lamps.length);
}

// ---------- the sentence beside the key ----------

export function colourWords(mirek: number): string {
  return mirek >= 333 ? 'warm white' : mirek >= 263 ? 'soft white' : 'cool white';
}

const SKY_WORDS: Record<SkyCondition, string> = {
  clear: 'Sunny', partly_cloudy: 'A bit cloudy', overcast: 'Cloudy', fog: 'Foggy', rain: 'Rainy', snow: 'Snowy', thunder: 'Stormy',
};

export function skyWords(sky: SkyCondition | null, night: boolean): string {
  if (!sky) return 'No weather, so Lumen guesses a clear sky';
  return sky === 'clear' && night ? 'Clear' : SKY_WORDS[sky];
}

/** Why Automatic cannot run yet: nothing is saved, and the press goes where it can be put right. */
export function whyNot(status: DaylightStatus, unlinked: boolean): { text: string; path: string } | null {
  if (status.phase === 'no_site') return { text: 'Set where your home is first.', path: '/settings/sun' };
  if (status.phase === 'no_hue' || unlinked) return { text: 'Connect Hue first.', path: '/settings/lights' };
  return null;
}

export type AutoSentence = { full: string; short: string };

/** What Automatic is doing, while it is on. `night`: the sun is down where the home stands. */
export function autoSentence(status: DaylightStatus, clock: Clock & { night: boolean }): AutoSentence | null {
  const auto = status.auto;
  if (!auto) return null;
  const n = status.handsOff.length;
  const hand = n ? ` ${n === 1 ? '1 lamp is' : `${n} lamps are`} set by you.` : '';
  // An upright phone has room for less, and must still say that not every lamp follows.
  const few = n ? `. ${n} set by you` : '';
  if (!auto.following || auto.brightness === null || auto.mirek === null) {
    const text = 'Automatic is on. Lamps you turn on will follow the day.';
    return { full: text + hand, short: text + hand };
  }
  const short = `${Math.round(auto.brightness)} %, ${colourWords(auto.mirek)}`;
  const dark = status.darkAt ? new Date(status.darkAt) : null;
  const today = !!status.darkAt && whichDay(status.darkAt, clock) === 'today';
  let tail = '.';
  if (clock.night || (today && dark! <= clock.now)) tail = '. It is dark outside.';
  else if (today) tail = `, dark at about ${hhmm(status.darkAt!, clock)}.`;
  else if (!dark && status.phase === 'too_light') tail = '. It stays light tonight.';
  return { full: `Lamps follow the day: ${short}. ${skyWords(auto.sky, clock.night)}${tail}${hand}`, short: short + few };
}

// ---------- saving, and lamps changed a moment ago ----------

/**
 * Save one change over the settings as they are now, not as this screen last saw them: another device may have
 * changed the rest since.
 */
export async function saveOverFresh(
  provider: { getDaylight(): Promise<DaylightResponse>; saveDaylight(s: DaylightPut): Promise<DaylightResponse> },
  change: (now: DaylightSettings) => DaylightPut,
): Promise<DaylightResponse> {
  const { settings } = await provider.getDaylight();
  return provider.saveDaylight({ ...change(settings), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
}

/**
 * The worker looks every 5 minutes. Until it has, a lamp changed here since its last look is told as set by you
 * (`handSet`: lamp id to the time of the change).
 */
export function withMine(
  data: DaylightResponse, handSet: Readonly<Record<string, number>>, lights: readonly Light[],
): DaylightResponse {
  const { status, settings } = data;
  if (!status.auto) return data;
  const since = status.lastRunAt ? Date.parse(status.lastRunAt) : 0;
  const mine = lights
    .filter((l) => l.on && l.reachable && (l.supports.dimming || l.supports.ct))
    .filter((l) => inScope(settings, l))
    .filter((l) => (handSet[l.id] ?? 0) > since && !status.handsOff.includes(l.id))
    .map((l) => l.id);
  if (!mine.length) return data;
  const auto = { ...status.auto, following: Math.max(0, status.auto.following - mine.length) };
  return { settings, status: { ...status, handsOff: [...status.handsOff, ...mine], auto } };
}

let pickAsked = false;
/** The key was pressed with no lamp picked: the card opens asking for them. */
export function askForPick(): void { pickAsked = true; askForCard(); }
export function takePickAsk(): boolean {
  const asked = pickAsked;
  pickAsked = false;
  return asked;
}

let cardAsked = false;
/** The sentence beside the key was pressed: Settings opens at the Automatic card. */
export function askForCard(): void { cardAsked = true; }
export function takeCardAsk(): boolean {
  const asked = cardAsked;
  cardAsked = false;
  return asked;
}

// ---------- the demo's guess ----------

/** A straight line through (x, y) points, level outside them. */
function ramp(x: number, points: readonly (readonly [number, number])[]): number {
  let [ax, ay] = points[0]!;
  if (x <= ax) return ay;
  for (const [bx, by] of points.slice(1)) {
    if (x <= bx) return ay + ((by - ay) * (x - ax)) / (bx - ax);
    [ax, ay] = [bx, by];
  }
  return ay;
}

export function sunIsDown(site: Site, now: Date): boolean {
  return sunPosition(now, site.lat, site.lon).altitudeDeg <= -4;
}

/**
 * The demo has no worker: brightness and white from the sun's height and the clock alone, close to the curve in
 * docs/DAYLIGHT.md for a room with a window. `top` is the owner's "How bright?" choice.
 */
export function demoAuto(site: Site, now: Date, top: number): { brightness: number; mirek: number } {
  const el = sunPosition(now, site.lat, site.lon).altitudeDeg;
  const h = now.getHours() + now.getMinutes() / 60;
  // Just past midnight counts on from the evening.
  const late = h < 5.5 ? h + 24 : h;
  const factor = ramp(el, [[-6, 1], [10, 0.35]]);
  const cap = h >= 5.5 && h < 7.5 ? ramp(h, [[5.5, 0.15], [7.5, 1]]) : h >= 7.5 && h < 20.5 ? 1
    : ramp(late, [[20.5, 1], [23, 0.4], [24.5, 0.15]]);
  const sun = ramp(el, [[-2, 370], [3, 333], [10, 286], [25, 238], [45, 222]]);
  const clockWhite = h >= 5.5 && h < 19 ? ramp(h, [[5.5, 454], [7.5, 222]]) : ramp(late, [[19, 222], [21, 370], [23, 435], [24.5, 454]]);
  return { brightness: Math.max(10, Math.round(top * Math.min(factor, cap))), mirek: Math.round(Math.max(sun, clockWhite)) };
}

export const BRIGHTNESS_CHOICES: readonly { label: string; value: number }[] = [
  { label: 'A little', value: 40 },
  { label: 'Medium', value: 70 },
  { label: 'Bright', value: 100 },
];

/** The choice nearest a stored brightness (any 20..100 is valid in the contract). */
export function brightnessChoice(value: number): number {
  return BRIGHTNESS_CHOICES.reduce((best, c) => (Math.abs(c.value - value) < Math.abs(best - value) ? c.value : best), 70);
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

/** What the card says about turning lamps on, in words a 7-year-old understands. */
export function daylightLine(status: DaylightStatus, settings: DaylightSettings, clock: Clock): DaylightLine {
  const notes: string[] = [];
  if (status.weather === 'clear_sky' && settings.enabled && ['waiting', 'following'].includes(status.phase)) {
    notes.push('No weather right now, so Lumen guesses a clear sky.');
  }
  const n = status.handsOff.length;
  if (settings.enabled && !settings.auto && n > 0) {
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
