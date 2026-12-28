/**
 * What the Clock screens say and build (docs/AUTOMATIONS.md, docs/drawings/hue-w5.html): the words of a time, of days
 * and of a row, the filled-in answers of each new one, and the looks it can carry. Pure; the store saves.
 */
import type {
  AppScene, Automation, AutoLook, AutomationState, AutoTargets, DaySlot, HomeState, LightTarget, LumenZone, Shortcut,
  TimeSpec, Weekday,
} from '../../../shared/contract';
import { AUTOMATION_LIMITS } from '../../../shared/contract';
import { kelvinToContractMirek } from './color';
import { allGroups, groupById, HOME_GROUP, type Group } from './groups';
import { lookFromScene, targetLamps } from './looks';
import { resolveTarget } from './scenes';

export type Kind = Automation['kind'];
export type Of<K extends Kind> = Extract<Automation, { kind: K }>;
/** The kinds with a form; a timer has keys of its own. */
export type FormAutomation = Of<'wake'> | Of<'sleep'> | Of<'schedule'> | Of<'day'>;

// ---------- days ----------

export const EVERY_DAY: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const DAY_CHOICES: readonly { word: string; days: readonly Weekday[] }[] = [
  { word: 'School days', days: EVERY_DAY.slice(0, 5) },
  { word: 'Weekend', days: EVERY_DAY.slice(5) },
  { word: 'Every day', days: EVERY_DAY },
  { word: 'Once', days: [] },
];

export const sameDays = (a: readonly Weekday[], b: readonly Weekday[]) => a.length === b.length && a.every((d) => b.includes(d));

export function daysWords(days: readonly Weekday[]): string {
  const known = DAY_CHOICES.find((c) => sameDays(c.days, days));
  if (known) return known.word.toLowerCase();
  return EVERY_DAY.filter((d) => days.includes(d)).map((d) => d[0]!.toUpperCase() + d.slice(1)).join(', ');
}

// ---------- times ----------

/** This device's time zone, as an IANA name. */
export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export const toMinutes = (time: string) => { const [h, m] = time.split(':').map(Number); return h! * 60 + m!; };
export function fromMinutes(minutes: number): string {
  const n = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}
export const shiftTime = (time: string, by: number) => fromMinutes(toMinutes(time) + by);
/** "07:00" as it is said: "7:00". */
export const clockText = (time: string) => `${Number(time.slice(0, 2))}:${time.slice(3)}`;
/** A moment (ISO 8601) on this device's clock: "21:30". */
export function momentText(iso: string): string {
  const d = new Date(iso);
  return clockText(fromMinutes(d.getHours() * 60 + d.getMinutes()));
}

export const OFFSET_STEP = 15;
/** A sun time, moved by its offset: "sunset", "15 min before sunset". */
export function sunWords(at: 'sunrise' | 'sunset', offsetMin: number): string {
  return offsetMin === 0 ? at : `${Math.abs(offsetMin)} min ${offsetMin < 0 ? 'before' : 'after'} ${at}`;
}
/** "at 7:00", "at sunset", "15 min before sunset". */
export function atWords(t: TimeSpec): string {
  if (t.at === 'clock') return `at ${clockText(t.time)}`;
  return t.offsetMin === 0 ? `at ${t.at}` : sunWords(t.at, t.offsetMin);
}
export const movedOffset = (offsetMin: number, by: number) =>
  Math.max(-AUTOMATION_LIMITS.offsetMaxMin, Math.min(AUTOMATION_LIMITS.offsetMaxMin, offsetMin + by));

/** Every time an automation names. */
export function timesOf(a: Automation): TimeSpec[] {
  if (a.kind === 'timer') return [];
  if (a.kind === 'day') return a.slots.map((s) => s.time);
  return a.kind === 'schedule' && a.end ? [a.time, a.end] : [a.time];
}
export const needsSun = (a: Automation) => timesOf(a).some((t) => t.at !== 'clock');

// ---------- which lamps ----------

/** The groups a room key can mean: those with lamps, then the whole home. */
export function roomChoices(listed: readonly Group[], home: HomeState): Group[] {
  const whole = groupById(home, null, HOME_GROUP)!;
  return [...listed.filter((g) => g.lightIds.length), whole];
}

/** The one group these targets are, or null when they are several, or lamps of their own. */
export const oneGroupOf = (t: AutoTargets): string | null => (t.groupIds.length === 1 && !t.lightIds.length ? t.groupIds[0]! : null);

const andWords = (names: readonly string[]) =>
  (names.length > 3 ? `${names.length} rooms` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '');

/** "Bedroom", "Bedroom and Office", "2 lamps". */
export function whereWords(targets: AutoTargets, home: HomeState, zones: LumenZone[]): string {
  const groups = allGroups(home, { zones });
  const names = targets.groupIds.map((id) => groups.find((g) => g.id === id)?.name).filter((n): n is string => !!n);
  const lamps = targets.lightIds.map((id) => home.lights.find((l) => l.id === id)?.name).filter((n): n is string => !!n);
  if (lamps.length === 1 && !names.length) return lamps[0]!;
  const parts = [...names, ...(lamps.length ? [`${lamps.length} lamp${lamps.length > 1 ? 's' : ''}`] : [])];
  return andWords(parts) || 'No lamps';
}

/** Is this automation about lamps of this group (the room screen)? */
export function touches(a: Automation, group: Group, home: HomeState, zones: LumenZone[]): boolean {
  if (a.targets.groupIds.includes(group.id)) return true;
  return targetLamps(a, home, zones).some((id) => group.lightIds.includes(id));
}

// ---------- looks ----------

export type Named = { name: string; state: LightTarget };
const white = (brightness: number, kelvin: number): LightTarget => ({ on: true, brightness, mirek: kelvinToContractMirek(kelvin) });
export const NIGHT_LIGHT: LightTarget = { on: true, brightness: 1, mirek: kelvinToContractMirek(2200) };

/** The four the day starts with (SPEC 10). */
export const DAY_LIGHTS: readonly (Named & { key: string; from: string })[] = [
  { key: 'morning', name: 'Morning', from: '07:00', state: white(70, 3500) },
  { key: 'bright', name: 'Bright day', from: '12:00', state: white(100, 5000) },
  { key: 'evening', name: 'Evening', from: '18:00', state: white(40, 2500) },
  { key: 'sleepy', name: 'Sleepy', from: '22:00', state: white(10, 2200) },
];

const sameState = (a: LightTarget, b: LightTarget) =>
  a.on === b.on && (a.brightness ?? null) === (b.brightness ?? null) && (a.mirek ?? null) === (b.mirek ?? null)
  && (a.xy?.x ?? null) === (b.xy?.x ?? null) && (a.xy?.y ?? null) === (b.xy?.y ?? null);

export function sameLook(a: AutoLook, b: AutoLook): boolean {
  if (a.kind === 'state') return b.kind === 'state' && sameState(a.state, b.state);
  if (a.kind === 'hueScene') return b.kind === 'hueScene' && a.sceneId === b.sceneId;
  return b.kind === 'lights' && (a.sceneId ? a.sceneId === b.sceneId : a.name === b.name);
}

export function lookWords(look: AutoLook, home: HomeState): string {
  if (look.kind === 'lights') return look.name;
  if (look.kind === 'hueScene') return home.hueScenes.find((s) => s.id === look.sceneId)?.name ?? 'A Hue scene';
  if (look.state.on === false) return 'Off';
  return DAY_LIGHTS.find((d) => sameState(d.state, look.state))?.name ?? 'Light on';
}

/** `hue`: a scene made in the Hue app, listed under its own words. */
export type LookTile = { key: string; name: string; look: AutoLook; swatch?: string; state?: LightTarget; hue?: true };
export type LookSources = { home: HomeState; zones: LumenZone[]; scenes: readonly AppScene[]; shortcuts: readonly Shortcut[] };

/** A look that lights nothing: a day's time only changes lamps that are on, so it is not offered there. */
export const lightsNothing = (look: AutoLook) =>
  (look.kind === 'state' ? !look.state.on : look.kind === 'lights' && !Object.values(look.lights).some((t) => t.on));

/** The Hue app's scenes of the rooms and zones meant. */
const hueScenesFor = (targets: AutoTargets, home: HomeState) =>
  home.hueScenes.filter((s) => targets.groupIds.includes(s.roomId ?? s.zoneId ?? HOME_GROUP));

/**
 * What a light can be (SPEC 10 "What?"): the scenes that light these lamps, the light of the owner's buttons, the Hue
 * app's scenes of these rooms, and Off. A Lumen scene is copied for these lamps, as the worker knows no scene; a Hue
 * one is played on the bridge.
 */
export function lookTiles(targets: AutoTargets, { home, zones, scenes, shortcuts }: LookSources): LookTile[] {
  const lampIds = targetLamps({ targets } as Automation, home, zones);
  const lamps = home.lights.filter((l) => lampIds.includes(l.id));
  const roomOfLamp = (id: string) => home.rooms.find((r) => r.lightIds.includes(id));
  const lit = scenes.filter((s) => s.id !== 'off' && lamps.some((l) => resolveTarget(s, l, roomOfLamp(l.id))?.on));
  const tiles: LookTile[] = lit.map((s) => ({ key: `scene:${s.id}`, name: s.name, swatch: s.swatch, look: lookFromScene(s, home, lampIds) }));
  for (const b of shortcuts) {
    const a = b.action;
    if (a.type === 'set' && a.on) {
      const state: LightTarget = {
        on: true, ...(a.brightness !== undefined ? { brightness: a.brightness } : {}),
        ...(a.xy ? { xy: a.xy } : a.kelvin !== undefined ? { mirek: kelvinToContractMirek(a.kelvin) } : {}),
      };
      tiles.push({ key: `button:${b.id}`, name: b.name, state, look: { kind: 'state', state } });
    }
  }
  for (const s of hueScenesFor(targets, home)) tiles.push({ key: `hue:${s.id}`, name: s.name, hue: true, look: { kind: 'hueScene', sceneId: s.id } });
  tiles.push({ key: 'off', name: 'Off', look: { kind: 'state', state: { on: false } } });
  return tiles;
}

// ---------- new ones, with the answers filled in ----------

export const newAutomationId = (now = Date.now(), rand = Math.random()) =>
  `a-${now.toString(36)}${Math.floor(rand * 36 ** 4).toString(36).padStart(4, '0')}`;

export type New = { id: string; timeZone: string; groupId: string };
const base = ({ id, timeZone, groupId }: New) => ({ id, name: '', enabled: true, timeZone, targets: { groupIds: [groupId], lightIds: [] as string[] } });
const at = (time: string): TimeSpec => ({ at: 'clock', time });

export const newWake = (n: New): Of<'wake'> => ({
  ...base(n), kind: 'wake', time: at('07:00'), days: [...DAY_CHOICES[0]!.days], fadeMin: 20, brightness: 100, mirek: kelvinToContractMirek(4000),
});
export const newSleep = (n: New): Of<'sleep'> => ({ ...base(n), kind: 'sleep', time: at('20:30'), days: [...EVERY_DAY], fadeMin: 20, end: 'off' });
export const newSchedule = (n: New, look: AutoLook): Of<'schedule'> => ({ ...base(n), kind: 'schedule', time: at('18:00'), days: [...EVERY_DAY], fadeMin: 0, look });
export const startSlot = (d: (typeof DAY_LIGHTS)[number]): DaySlot => ({ time: at(d.from), fadeMin: 30, look: { kind: 'state', state: { ...d.state } } });
export const newDay = (n: New): Of<'day'> => ({ ...base(n), kind: 'day', days: [...EVERY_DAY], slots: DAY_LIGHTS.map(startSlot) });

/** One more step of the day: two hours after the last one with a time, with the same light. */
export function addSlot(slots: readonly DaySlot[]): DaySlot[] {
  const last = slots[slots.length - 1]!;
  const from = [...slots].reverse().find((s) => s.time.at === 'clock')?.time;
  const time = at(from?.at === 'clock' ? shiftTime(from.time, 120) : '12:00');
  return [...slots, { ...last, time }];
}

/** Which room a new one starts with: the bedroom for waking and sleeping, else the first. */
export function firstRoom(choices: readonly Group[], kind: Kind): string {
  const bed = kind === 'wake' || kind === 'sleep'
    ? choices.find((g) => g.archetype === 'bedroom') ?? choices.find((g) => /bed ?room/i.test(g.name)) : undefined;
  return (bed ?? choices[0])!.id;
}

/** Other lamps: a scene's copy is taken again for them. */
export function retarget<A extends Automation>(a: A, targets: AutoTargets, { home, zones, scenes }: Omit<LookSources, 'shortcuts'>): A {
  const next = { ...a, targets };
  const lampIds = targetLamps(next, home, zones);
  const again = (look: AutoLook): AutoLook => {
    // A Hue scene lights its own room: the new room's scene of the same name, else the evening light.
    if (look.kind === 'hueScene') {
      const here = hueScenesFor(targets, home);
      if (here.some((s) => s.id === look.sceneId)) return look;
      const name = home.hueScenes.find((s) => s.id === look.sceneId)?.name;
      const twin = here.find((s) => s.name === name);
      if (twin) return { kind: 'hueScene', sceneId: twin.id };
      const evening = scenes.find((s) => s.id === 'evening');
      return evening ? lookFromScene(evening, home, lampIds) : { kind: 'state', state: { ...DAY_LIGHTS[2]!.state } };
    }
    if (look.kind !== 'lights' || !look.sceneId) return look;
    const scene = scenes.find((s) => s.id === look.sceneId);
    return scene ? lookFromScene(scene, home, lampIds) : look;
  };
  if (next.kind === 'day') return { ...next, slots: next.slots.map((s) => ({ ...s, look: again(s.look) })) };
  if (next.kind === 'schedule' || next.kind === 'timer') return { ...next, look: again(next.look) };
  return next;
}

// ---------- names and rows ----------

const cut = (name: string) => name.slice(0, AUTOMATION_LIMITS.nameMax).trim();

export function autoName(a: Automation, where: string): string {
  if (a.kind === 'wake') return cut(`Wake up in ${where}`);
  if (a.kind === 'sleep') return cut(`Go to sleep in ${where}`);
  if (a.kind === 'timer') return cut(`Timer in ${where}`);
  if (a.kind === 'day') return cut(`All day in ${where}`);
  return cut(`Every day in ${where}`);
}

/** A row's first line: "Wake up at 7:00". */
export function rowTitle(a: Automation, home: HomeState): string {
  if (a.kind === 'wake') return `Wake up ${atWords(a.time)}`;
  if (a.kind === 'sleep') return `Go to sleep ${atWords(a.time)}`;
  if (a.kind === 'day') return 'Change through the day';
  if (a.kind === 'timer') return `${lookWords(a.look, home)} in ${a.minutes} min`;
  return `${lookWords(a.look, home)} ${atWords(a.time)}`;
}

/** A row's second line: "Bedroom · school days". */
export function rowSub(a: Automation, home: HomeState, zones: LumenZone[]): string {
  const where = whereWords(a.targets, home, zones);
  return a.kind === 'timer' ? where : `${where} · ${daysWords(a.days)}`;
}

/** What is said while one runs: "Living room off at 21:30". */
export function runningWords(a: Automation, state: AutomationState, home: HomeState, zones: LumenZone[]): string | null {
  if (!state.running) return null;
  const until = state.endsAt ? momentText(state.endsAt) : null;
  if (a.kind === 'timer') {
    const what = a.look.kind === 'state' && a.look.state.on === false ? 'off' : 'changes';
    return `${whereWords(a.targets, home, zones)} ${what}${until ? ` at ${until}` : ' soon'}`;
  }
  return until ? `Going now, until ${until}` : 'Going now';
}

// ---------- timers ----------

export const TIMER_KEYS = [5, 10, 30, 60] as const;

/** A timer made elsewhere (a mood) takes the place of its room's timer, so a room has one countdown. */
export function inRoomsTimer(all: readonly Automation[], a: Of<'timer'>): Of<'timer'> {
  const group = oneGroupOf(a.targets);
  const old = group ? all.find((x) => x.kind === 'timer' && oneGroupOf(x.targets) === group) : undefined;
  return old ? { ...a, id: old.id } : a;
}

/** A room's timer is one automation, used again: its id, else a new one. */
export function timerFor(all: readonly Automation[], groupId: string, n: { id: string; timeZone: string }, minutes: number, flash: boolean, where: string): Of<'timer'> {
  const old = all.find((a) => a.kind === 'timer' && oneGroupOf(a.targets) === groupId);
  const a: Of<'timer'> = {
    ...base({ ...n, id: old?.id ?? n.id, groupId }), kind: 'timer', minutes, flash, look: { kind: 'state', state: { on: false } },
  };
  return { ...a, name: autoName(a, where) };
}

// ---------- what it will look like ----------

/** The light each lamp ends with, for "Try it". A Hue scene is not said lamp by lamp: null. */
export function endLight(a: FormAutomation, home: HomeState, zones: LumenZone[], now: Date): Record<string, LightTarget> | null {
  const lampIds = targetLamps(a, home, zones);
  const all = (t: LightTarget) => Object.fromEntries(lampIds.map((id) => [id, t]));
  const ofLook = (look: AutoLook) => (look.kind === 'state' ? all(look.state) : look.kind === 'lights' ? look.lights : null);
  if (a.kind === 'wake') return all({ on: true, brightness: a.brightness, ...(a.mirek ? { mirek: a.mirek } : {}) });
  if (a.kind === 'sleep') return all(a.end === 'off' ? { on: false } : NIGHT_LIGHT);
  return ofLook(a.kind === 'schedule' ? a.look : slotNow(a.slots, now).look);
}

/** The step the day is at by the clock (a sun step is not counted unless there is no other). */
export function slotNow(slots: readonly DaySlot[], now: Date): DaySlot {
  const minute = now.getHours() * 60 + now.getMinutes();
  const clocked = slots.filter((s) => s.time.at === 'clock')
    .map((s) => ({ s, m: toMinutes((s.time as { time: string }).time) })).sort((x, y) => x.m - y.m);
  if (!clocked.length) return slots[0]!;
  return ([...clocked].reverse().find((x) => x.m <= minute) ?? clocked[clocked.length - 1]!).s;
}
