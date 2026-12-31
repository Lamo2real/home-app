/**
 * What the Clock screens say and build (docs/AUTOMATIONS.md, docs/drawings/hue-w5.html): the words of a time, of days
 * and of a row, the filled-in answers of each new one, and the looks it can carry. Pure; the store saves.
 */
import type {
  AppScene, Automation, AutoLook, AutomationState, AutoTargets, DaySlot, Fixture, HomeState, LightTarget, LumenZone, Shortcut,
  TimeSpec, Weekday,
} from '../../../shared/contract';
import { AUTOMATION_LIMITS } from '../../../shared/contract';
import { lampName, lampOf } from './bulbs';
import { kelvinToContractMirek } from './color';
import { lampRows, type LampRoom } from './daylight';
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
export const oneGroupOf = (t: AutoTargets): string | null =>
  (t.groupIds.length === 1 && !t.lightIds.length && !t.offLightIds?.length ? t.groupIds[0]! : null);

/** It lights nothing and only switches lamps off. */
export const onlyOff = (t: AutoTargets) => !t.groupIds.length && !t.lightIds.length && !!t.offLightIds?.length;

/** Whole rooms and zones: Hue may be told of them as one. */
export const wholeGroups = (t: AutoTargets) => !t.lightIds.length && !t.offLightIds?.length;

const targetsOf = (groupIds: string[], lightIds: string[], off: string[]): AutoTargets =>
  ({ groupIds, lightIds, ...(off.length ? { offLightIds: off } : {}) });

/** A room key pressed: that room too, or not any more. The whole home and single rooms put each other out. */
export function pressGroup(t: AutoTargets, id: string, home: HomeState, zones: LumenZone[]): AutoTargets {
  const pressed = t.groupIds.includes(id);
  if (id === HOME_GROUP) return targetsOf(pressed ? [] : [HOME_GROUP], [], []);
  if (t.groupIds.includes(HOME_GROUP)) return targetsOf([id], [], []);
  // The room is taken whole: what was chosen lamp by lamp in it goes.
  const inside = new Set(groupById(home, { zones }, id)?.lightIds);
  const others = (ids: readonly string[] = []) => ids.filter((x) => !inside.has(x));
  return targetsOf(pressed ? t.groupIds.filter((g) => g !== id) : [...t.groupIds, id], others(t.lightIds), others(t.offLightIds));
}

/** What a room key shows: the whole room, some of its lamps, or none. */
export function groupPressed(t: AutoTargets, g: Group): boolean | 'mixed' {
  const own = (ids: readonly string[] = []) => ids.some((id) => g.lightIds.includes(id));
  if (t.groupIds.includes(g.id)) return own(t.offLightIds) ? 'mixed' : true;
  return g.kind === 'room' && (own(t.lightIds) || own(t.offLightIds)) ? 'mixed' : false;
}

/** On: it takes part. Off: it goes off when it starts. Leave: it is not touched. */
export type LampChoice = 'on' | 'off' | 'leave';

/** What was chosen for these lights, or null when they do not all have the same. */
export function choiceOf(t: AutoTargets, ids: readonly string[], home: HomeState, zones: LumenZone[]): LampChoice | null {
  const on = new Set(targetLamps({ targets: t }, home, zones)), off = new Set(t.offLightIds);
  const each = new Set(ids.map((id): LampChoice => (off.has(id) ? 'off' : on.has(id) ? 'on' : 'leave')));
  return each.size === 1 ? [...each][0]! : null;
}

/**
 * These lights chosen one by one. A room with every lamp On is kept as the room, so a lamp added to it later takes part;
 * one with exceptions is kept as its lamps.
 */
export function chooseLamps(t: AutoTargets, ids: readonly string[], choice: LampChoice, home: HomeState, zones: LumenZone[]): AutoTargets {
  const on = new Set(targetLamps({ targets: t }, home, zones)), off = new Set(t.offLightIds);
  for (const id of ids) { on.delete(id); off.delete(id); if (choice === 'on') on.add(id); else if (choice === 'off') off.add(id); }
  const groups = new Map(allGroups(home, { zones }).map((g) => [g.id, g.lightIds]));
  const whole = (id: string) => !!groups.get(id)?.length && groups.get(id)!.every((x) => on.has(x));
  if (whole(HOME_GROUP)) return targetsOf([HOME_GROUP], [], [...off]);
  const kept = t.groupIds.filter((id) => !groups.has(id) || whole(id));
  // What was part of a group that is not whole any more is looked at again, room by room.
  const changed = new Set([...ids, ...t.groupIds.filter((id) => !kept.includes(id)).flatMap((id) => groups.get(id) ?? [])]);
  const rooms = home.rooms.map((r) => r.id).filter((id) => !kept.includes(id) && whole(id) && groups.get(id)!.some((x) => changed.has(x)));
  const all = [...kept, ...rooms];
  const inside = new Set(all.flatMap((id) => groups.get(id) ?? []));
  return targetsOf(all, [...on].filter((id) => !inside.has(id)), [...off]);
}

/** The lamps to choose from, room by room in the owner's order; a hidden room only when a lamp of it is chosen. */
export function chooseRooms(t: AutoTargets, home: HomeState, zones: LumenZone[], fixtures: readonly Fixture[], listed: readonly Group[]): LampRoom[] {
  const at = (id: string) => { const i = listed.findIndex((g) => g.id === id); return i < 0 ? listed.length : i; };
  const lights = new Map(home.lights.map((l) => [l.id, l]));
  return lampRows(home.rooms, home.lights, fixtures, true)
    .filter((r) => !r.id || at(r.id) < listed.length || choiceOf(t, r.lamps.flatMap((l) => l.ids), home, zones) !== 'leave')
    .sort((a, b) => at(a.id) - at(b.id))
    .map((r) => ({ ...r, lamps: r.lamps.map((l) => ({ ...l, name: lampName(fixtures, lights.get(l.key)!) })) }));
}

/** How many lamps these lights are: the bulbs of one lamp are one. */
const countLamps = (ids: readonly string[], fixtures: readonly Fixture[]) => new Set(ids.map((id) => lampOf(fixtures, id)?.id ?? id)).size;
const lampsWord = (n: number) => `${n} lamp${n === 1 ? '' : 's'}`;

/** What is chosen, in a line: "All 6 lamps in Hallway", "3 of 8 lamps, 2 go off". */
export function chosenWords(t: AutoTargets, home: HomeState, zones: LumenZone[], fixtures: readonly Fixture[]): string {
  const there = new Set(home.lights.map((l) => l.id));
  const on = targetLamps({ targets: t }, home, zones).filter((id) => there.has(id)), off = (t.offLightIds ?? []).filter((id) => there.has(id));
  const n = countLamps(on, fixtures), o = countLamps(off, fixtures);
  const goOff = `${o} go${o === 1 ? 'es' : ''} off`;
  if (!n) return o ? `${lampsWord(o)} go${o === 1 ? 'es' : ''} off` : 'No lamps yet';
  if (wholeGroups(t)) {
    if (t.groupIds.includes(HOME_GROUP)) return `All ${lampsWord(n)}`;
    return `${n === 1 ? '1 lamp' : `All ${n} lamps`} in ${whereWords(t, home, zones, fixtures)}`;
  }
  const chosen = new Set([...on, ...off]);
  const around = home.rooms.filter((r) => r.lightIds.some((id) => chosen.has(id))).flatMap((r) => r.lightIds).filter((id) => there.has(id));
  const all = countLamps([...chosen, ...around], fixtures);
  return `${n === all ? lampsWord(n) : `${n} of ${all} lamps`}${o ? `, ${goOff}` : ''}`;
}

/** Why it cannot be saved with these lamps, or null. */
export function whyNoLamps(a: FormAutomation, home: HomeState, zones: LumenZone[]): string | null {
  if (targetLamps(a, home, zones).length) return null;
  if (onlyOff(a.targets)) {
    if (a.kind === 'schedule') return null;
    return a.kind === 'wake' ? 'Set one lamp to On, so it can wake you.' : 'Set one lamp to On first. Now they all go off.';
  }
  return a.targets.groupIds.length ? 'There are no lamps there yet. Pick another room.' : 'Pick a room or a lamp first.';
}

const andWords = (names: readonly string[]) =>
  (names.length > 3 ? `${names.length} rooms` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '');

/** "Bedroom", "Bedroom and Office", "Desk", "2 lamps in Hallway", "Hallway, 2 lamps off", "Living room, Kitchen off". */
export function whereWords(targets: AutoTargets, home: HomeState, zones: LumenZone[], fixtures: readonly Fixture[] = []): string {
  const groups = allGroups(home, { zones });
  const names = targets.groupIds.map((id) => groups.find((g) => g.id === id)?.name).filter((n): n is string => !!n);
  const known = (ids: readonly string[]) => new Set(home.lights.filter((l) => ids.includes(l.id)).map((l) => l.id));
  const off = known(targets.offLightIds ?? []), on = known(targets.lightIds.filter((id) => !off.has(id)));
  const offNames: string[] = [];
  for (const r of home.rooms) {
    const ids = r.lightIds.filter((id) => on.has(id) || off.has(id));
    if (!ids.length || ids.length < r.lightIds.length || !ids.some((id) => off.has(id))) continue;
    // Every lamp of the room has its part: the room, and how many of it go off.
    if (ids.some((id) => on.has(id))) { names.push(r.name); for (const id of ids) on.delete(id); }
    else { offNames.push(r.name); for (const id of ids) off.delete(id); }
  }
  const some = (ids: ReadonlySet<string>, alone: boolean): string[] => {
    const n = countLamps([...ids], fixtures);
    if (!n) return [];
    if (!alone) return [lampsWord(n)];
    const room = home.rooms.find((r) => [...ids].every((id) => r.lightIds.includes(id)));
    if (n === 1) {
      const name = lampName(fixtures, home.lights.find((l) => ids.has(l.id))!);
      // Many a room has a "Ceiling": then it is said whose.
      const again = home.lights.some((l) => !room?.lightIds.includes(l.id) && lampName(fixtures, l) === name);
      return [room && again ? `${name} in ${room.name}` : name];
    }
    return [`${n} lamps${room ? ` in ${room.name}` : ''}`];
  };
  const lit = andWords([...names, ...some(on, !names.length)]);
  const dark = andWords([...offNames, ...some(off, !lit && !offNames.length)]);
  return lit && dark ? `${lit}, ${dark} off` : lit || dark || 'No lamps';
}

/** Is this automation about lamps of this group (the room screen)? */
export function touches(a: Automation, group: Group, home: HomeState, zones: LumenZone[]): boolean {
  if (a.targets.groupIds.includes(group.id)) return true;
  return [...targetLamps(a, home, zones), ...(a.targets.offLightIds ?? [])].some((id) => group.lightIds.includes(id));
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

/** The Hue app's scenes of the room or zone meant. One is of one room, so it is not offered for lamps outside it. */
function hueScenesFor(targets: AutoTargets, home: HomeState, zones: LumenZone[]) {
  const lamps = targetLamps({ targets }, home, zones);
  const groups = new Map(allGroups(home).map((g) => [g.id, g.lightIds]));
  return home.hueScenes.filter((s) => {
    const of = s.roomId ?? s.zoneId ?? HOME_GROUP;
    if (targets.groupIds.length && !targets.groupIds.includes(of)) return false;
    return oneGroupOf(targets) === of || (lamps.length > 0 && lamps.every((id) => groups.get(of)?.includes(id)));
  });
}

/**
 * What a light can be (SPEC 10 "What?"): the scenes that light these lamps, the light of the owner's buttons, the Hue
 * app's scenes of these rooms, and Off. A Lumen scene is copied for these lamps, as the worker knows no scene; a Hue
 * one is played on the bridge.
 */
export function lookTiles(targets: AutoTargets, { home, zones, scenes, shortcuts }: LookSources): LookTile[] {
  const lampIds = targetLamps({ targets }, home, zones);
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
  for (const s of hueScenesFor(targets, home, zones)) tiles.push({ key: `hue:${s.id}`, name: s.name, hue: true, look: { kind: 'hueScene', sceneId: s.id } });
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
  // It only switches off: there is nothing to stop later, and its question is not shown.
  if (next.kind === 'schedule' && onlyOff(targets)) delete next.end;
  const lampIds = targetLamps(next, home, zones);
  /** The evening light, for a look these lamps cannot have. */
  const evening = (): AutoLook => {
    const scene = scenes.find((s) => s.id === 'evening');
    const taken = scene && lookFromScene(scene, home, lampIds);
    return taken?.kind === 'lights' && Object.keys(taken.lights).length ? taken : { kind: 'state', state: { ...DAY_LIGHTS[2]!.state } };
  };
  const again = (look: AutoLook): AutoLook => {
    if (!lampIds.length) return look; // nothing to light now: the light waits for a lamp
    // A Hue scene lights its own room: the new room's scene of the same name, else the evening light.
    if (look.kind === 'hueScene') {
      const here = hueScenesFor(targets, home, zones);
      if (here.some((s) => s.id === look.sceneId)) return look;
      const name = home.hueScenes.find((s) => s.id === look.sceneId)?.name;
      const twin = here.find((s) => s.name === name);
      return twin ? { kind: 'hueScene', sceneId: twin.id } : evening();
    }
    if (look.kind !== 'lights' || !look.sceneId) return look;
    const scene = scenes.find((s) => s.id === look.sceneId);
    if (!scene) return look;
    const taken = lookFromScene(scene, home, lampIds);
    return taken.kind === 'lights' && !Object.keys(taken.lights).length ? evening() : taken; // it sets none of them
  };
  if (next.kind === 'day') return { ...next, slots: next.slots.map((s) => ({ ...s, look: again(s.look) })) };
  if (next.kind === 'schedule' || next.kind === 'timer') return { ...next, look: again(next.look) };
  return next;
}

// ---------- names and rows ----------

/** Too long: first without its last part ("…, 2 lamps off"), so none is left half said. */
function cut(name: string): string {
  const comma = name.lastIndexOf(',');
  return (name.length > AUTOMATION_LIMITS.nameMax && comma > 0 ? name.slice(0, comma) : name).slice(0, AUTOMATION_LIMITS.nameMax).trim();
}

export function autoName(a: Automation, where: string): string {
  if (a.kind === 'wake') return cut(`Wake up in ${where}`);
  if (a.kind === 'sleep') return cut(`Go to sleep in ${where}`);
  if (a.kind === 'timer') return cut(`Timer in ${where}`);
  if (a.kind === 'day') return cut(`All day in ${where}`);
  return cut(`Every day in ${where}`);
}

/** A row's first line: "Wake up at 7:00". */
export function rowTitle(a: Automation, home: HomeState): string {
  if (a.kind === 'schedule' && onlyOff(a.targets)) return `Off ${atWords(a.time)}`;
  if (a.kind === 'wake') return `Wake up ${atWords(a.time)}`;
  if (a.kind === 'sleep') return `Go to sleep ${atWords(a.time)}`;
  if (a.kind === 'day') return 'Change through the day';
  if (a.kind === 'timer') return `${lookWords(a.look, home)} in ${a.minutes} min`;
  return `${lookWords(a.look, home)} ${atWords(a.time)}`;
}

/** A row's second line: "Bedroom · school days". */
export function rowSub(a: Automation, home: HomeState, zones: LumenZone[], fixtures: readonly Fixture[] = []): string {
  const where = whereWords(a.targets, home, zones, fixtures);
  return a.kind === 'timer' ? where : `${where} · ${daysWords(a.days)}`;
}

/** What is said while one runs: "Living room off at 21:30". */
export function runningWords(a: Automation, state: AutomationState, home: HomeState, zones: LumenZone[], fixtures: readonly Fixture[] = []): string | null {
  if (!state.running) return null;
  const until = state.endsAt ? momentText(state.endsAt) : null;
  if (a.kind === 'timer') {
    const what = a.look.kind === 'state' && a.look.state.on === false ? 'off' : 'changes';
    return `${whereWords(a.targets, home, zones, fixtures)} ${what}${until ? ` at ${until}` : ' soon'}`;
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

/** The lamps that are on and go off when it starts. */
export const goingOff = (t: AutoTargets, home: HomeState): Record<string, LightTarget> =>
  Object.fromEntries(home.lights.filter((l) => l.on && t.offLightIds?.includes(l.id)).map((l) => [l.id, { on: false }]));

/** The light each lamp ends with, for "Try it", without those that go off. A Hue scene is not said lamp by lamp: null. */
export function endLight(a: FormAutomation, home: HomeState, zones: LumenZone[], now: Date): Record<string, LightTarget> | null {
  const lampIds = targetLamps(a, home, zones);
  const all = (t: LightTarget) => Object.fromEntries(lampIds.map((id) => [id, t]));
  const ofLook = (look: AutoLook) => (look.kind === 'state' ? all(look.state) : look.kind === 'lights' ? onlyFor(lampIds, look.lights) : null);
  if (a.kind === 'wake') return all({ on: true, brightness: a.brightness, ...(a.mirek ? { mirek: a.mirek } : {}) });
  if (a.kind === 'sleep') return all(a.end === 'off' ? { on: false } : NIGHT_LIGHT);
  return ofLook(a.kind === 'schedule' ? a.look : slotNow(a.slots, now).look);
}

/** A scene's lamps that take part. */
export const onlyFor = (lampIds: readonly string[], lights: Record<string, LightTarget>) =>
  Object.fromEntries(Object.entries(lights).filter(([id]) => lampIds.includes(id)));

/** The step the day is at by the clock (a sun step is not counted unless there is no other). */
export function slotNow(slots: readonly DaySlot[], now: Date): DaySlot {
  const minute = now.getHours() * 60 + now.getMinutes();
  const clocked = slots.filter((s) => s.time.at === 'clock')
    .map((s) => ({ s, m: toMinutes((s.time as { time: string }).time) })).sort((x, y) => x.m - y.m);
  if (!clocked.length) return slots[0]!;
  return ([...clocked].reverse().find((x) => x.m <= minute) ?? clocked[clocked.length - 1]!).s;
}
