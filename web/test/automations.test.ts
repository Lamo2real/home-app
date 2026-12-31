// The Clock: its words, its filled-in answers, its timers and its looks (src/lib/automations.ts), and the two places
// it is drawn (src/ui/automations/, docs/drawings/hue-w5.html).
import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Automation, AutoTargets, Fixture, HomeState } from '../../shared/contract';
import { AUTOMATION_LIMITS } from '../../shared/contract';
import {
  addSlot, atWords, autoName, choiceOf, chooseLamps, chooseRooms, chosenWords, clockText, daysWords, endLight, firstRoom, fromMinutes, goingOff,
  groupPressed, inRoomsTimer, onlyOff, pressGroup, whyNoLamps, lightsNothing, lookTiles, lookWords, movedOffset,
  needsSun, newAutomationId, newDay, newSchedule, newSleep, newWake, oneGroupOf, retarget, roomChoices, rowSub, rowTitle,
  runningWords, shiftTime, slotNow, sunWords, timerFor, touches, whereWords, NIGHT_LIGHT,
} from '../src/lib/automations';
import { allGroups, listedGroups } from '../src/lib/groups';
import { targetLamps, withScene } from '../src/lib/looks';
import { DemoProvider } from '../src/providers/demo';
import { AutomationsScreen } from '../src/ui/automations/AutomationsScreen';
import { RoomAutomations } from '../src/ui/automations/RoomAutomations';
import { RoomScreen } from '../src/ui/rooms/RoomScreen';
import { RoomsPage } from '../src/ui/RoomsPage';
import { StoreContext } from '../src/ui/context';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import type { Store } from '../src/state/store';
import { memoryStorage } from './fake-provider';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(async () => { await undraw(); resetUndoNoteForTests(); vi.unstubAllGlobals(); });

const demo = () => bootStore(new DemoProvider([0, 0]));
const at = (s: Store, node: ReactNode) => createElement(StoreContext.Provider, { value: s }, node);
/** Lets what was asked of the pretend bridge arrive (it takes 30 ms to read the clock). */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 80)); });

const n = { id: 'a-1', timeZone: 'UTC', groupId: 'r-bed' };
const home = {
  lights: [
    { id: 'l1', name: 'Ceiling', roomId: 'r-bed' }, { id: 'l2', name: 'Desk', roomId: 'r-office' },
  ],
  rooms: [
    { id: 'r-office', name: 'Office', archetype: 'office', lightIds: ['l2'] },
    { id: 'r-bed', name: 'Bedroom', archetype: 'bedroom', lightIds: ['l1'] },
    { id: 'r-empty', name: 'Loft', archetype: 'attic', lightIds: [] },
  ],
  zones: [], hueScenes: [{ id: 'h1', name: 'Arctic aurora', groupId: 'r-bed' }],
} as unknown as HomeState;

describe('words', () => {
  it('says days as a person would', () => {
    expect(daysWords(['mon', 'tue', 'wed', 'thu', 'fri'])).toBe('school days');
    expect(daysWords(['sun', 'sat'])).toBe('weekend');
    expect(daysWords([])).toBe('once');
    expect(daysWords(['wed', 'mon'])).toBe('Mon, Wed');
  });

  it('keeps a clock time on the clock, and says it without the first zero', () => {
    expect(shiftTime('23:55', 5)).toBe('00:00');
    expect(shiftTime('00:00', -5)).toBe('23:55');
    expect(fromMinutes(7 * 60)).toBe('07:00');
    expect(clockText('07:00')).toBe('7:00');
  });

  it('says a sun time and keeps its offset inside the contract', () => {
    expect(sunWords('sunset', -15)).toBe('15 min before sunset');
    expect(atWords({ at: 'sunrise', offsetMin: 0 })).toBe('at sunrise');
    expect(atWords({ at: 'sunset', offsetMin: 30 })).toBe('30 min after sunset');
    expect(movedOffset(AUTOMATION_LIMITS.offsetMaxMin, 15)).toBe(AUTOMATION_LIMITS.offsetMaxMin);
  });

  it('names the lamps, and a row by its kind', () => {
    expect(whereWords({ groupIds: ['r-bed', 'r-office'], lightIds: [] }, home, [])).toBe('Bedroom and Office');
    expect(whereWords({ groupIds: [], lightIds: ['l2'] }, home, [])).toBe('Desk');
    expect(whereWords({ groupIds: ['gone'], lightIds: [] }, home, [])).toBe('No lamps');
    const wake = newWake(n);
    expect(rowTitle(wake, home)).toBe('Wake up at 7:00');
    expect(rowSub(wake, home, [])).toBe('Bedroom · school days');
    expect(rowTitle(newSleep(n), home)).toBe('Go to sleep at 20:30');
    expect(rowTitle(newSchedule(n, { kind: 'state', state: { on: false } }), home)).toBe('Off at 18:00');
    expect(rowTitle(newDay(n), home)).toBe('Change through the day');
    expect(lookWords({ kind: 'hueScene', sceneId: 'h1' }, home)).toBe('Arctic aurora');
    expect(autoName(wake, 'x'.repeat(80)).length).toBeLessThanOrEqual(AUTOMATION_LIMITS.nameMax);
  });

  it('says when a running timer ends', () => {
    const t = timerFor([], 'r-bed', n, 30, false, 'Bedroom');
    const ends = new Date(2026, 11, 27, 21, 30).toISOString();
    expect(runningWords(t, { id: t.id, running: true, endsAt: ends } as never, home, [])).toBe('Bedroom off at 21:30');
    expect(runningWords(t, { id: t.id, running: false } as never, home, [])).toBeNull();
  });
});

describe('new ones', () => {
  it('fills in the answers', () => {
    expect(newWake(n)).toMatchObject({ time: { at: 'clock', time: '07:00' }, fadeMin: 20, brightness: 100, enabled: true });
    expect(newWake(n).days).toHaveLength(5);
    expect(newSleep(n)).toMatchObject({ time: { at: 'clock', time: '20:30' }, fadeMin: 20, end: 'off' });
    expect(newDay(n).slots.map((s) => (s.time.at === 'clock' ? s.time.time : ''))).toEqual(['07:00', '12:00', '18:00', '22:00']);
    expect(newAutomationId(0, 0)).toBe('a-00000');
  });

  it('starts in the bedroom for waking and sleeping, else in the first room with lamps', () => {
    const rooms = roomChoices(listedGroups(home, { zones: [], hiddenRooms: [], roomOrder: [] } as never), home);
    expect(rooms.map((g) => g.name)).not.toContain('Loft');
    expect(rooms[rooms.length - 1]!.name).toMatch(/home/i);
    expect(firstRoom(rooms, 'wake')).toBe('r-bed');
    expect(firstRoom(rooms, 'sleep')).toBe('r-bed');
    expect(firstRoom(rooms, 'day')).toBe(rooms[0]!.id);
  });

  it('uses a room’s timer again, and turns its lamps off', () => {
    const first = timerFor([], 'r-bed', n, 10, false, 'Bedroom');
    const again = timerFor([first], 'r-bed', { id: 'a-2', timeZone: 'UTC' }, 60, true, 'Bedroom');
    expect(again).toMatchObject({ id: first.id, minutes: 60, flash: true, look: { kind: 'state', state: { on: false } } });
    expect(timerFor([first], 'r-office', { id: 'a-2', timeZone: 'UTC' }, 5, false, 'Office').id).toBe('a-2');
    expect(oneGroupOf(again.targets)).toBe('r-bed');
  });

  it('adds a time two hours after the last one', () => {
    const next = addSlot(newDay(n).slots);
    expect(next).toHaveLength(5);
    expect(next[4]!.time).toEqual({ at: 'clock', time: '00:00' });
  });

  it('knows which step the day is at', () => {
    const { slots } = newDay(n);
    expect(slotNow(slots, new Date(2026, 0, 1, 13, 0))).toBe(slots[1]);
    expect(slotNow(slots, new Date(2026, 0, 1, 3, 0))).toBe(slots[3]); // before the first: still last night's
  });

  it('knows what a room is touched by, and what needs the sun', () => {
    const bed = roomChoices(listedGroups(home, { zones: [], hiddenRooms: [], roomOrder: [] } as never), home).find((g) => g.id === 'r-bed')!;
    expect(touches(newWake(n), bed, home, [])).toBe(true);
    expect(touches(newWake({ ...n, groupId: 'r-office' }), bed, home, [])).toBe(false);
    expect(needsSun(newWake(n))).toBe(false);
    expect(needsSun({ ...newSleep(n), time: { at: 'sunset', offsetMin: 0 } })).toBe(true);
    expect(oneGroupOf({ groupIds: ['r-bed'], lightIds: ['l2'] })).toBeNull();
  });

  it('shows the end of each in the lamps, for Try it', () => {
    const now = new Date(2026, 0, 1, 19, 0);
    expect(endLight(newSleep(n), home, [], now)).toEqual({ l1: { on: false } });
    expect(endLight({ ...newSleep(n), end: 'nightlight' }, home, [], now)).toEqual({ l1: NIGHT_LIGHT });
    expect(endLight(newWake(n), home, [], now)!.l1).toMatchObject({ on: true, brightness: 100 });
    expect(endLight(newDay(n), home, [], now)!.l1).toMatchObject({ brightness: 40 });
    expect(endLight(newSchedule(n, { kind: 'hueScene', sceneId: 'h1' }), home, [], now)).toBeNull();
  });

  it('offers scenes copied for these lamps and Off, and takes the copy again for other lamps', async () => {
    const s = await demo();
    const h = s.get().home!;
    const [one, two] = h.rooms.filter((r) => r.lightIds.length);
    const src = { home: h, zones: s.get().prefs.zones, scenes: s.scenes, shortcuts: s.get().prefs.shortcuts };
    const tiles = lookTiles({ groupIds: [one!.id], lightIds: [] }, src);
    expect(tiles[tiles.length - 1]).toMatchObject({ key: 'off', look: { kind: 'state', state: { on: false } } });
    const evening = tiles.find((t) => t.key === 'scene:evening')!;
    const moved = retarget(newSchedule({ ...n, groupId: one!.id }, evening.look), { groupIds: [two!.id], lightIds: [] }, src);
    expect(moved.look.kind).toBe('lights');
    if (moved.look.kind === 'lights') expect(Object.keys(moved.look.lights).every((id) => two!.lightIds.includes(id))).toBe(true);
  });
});

describe('the Hue app’s own scenes', () => {
  const src = async () => {
    const s = await demo();
    return { s, src: { home: s.get().home!, zones: s.get().prefs.zones, scenes: s.scenes, shortcuts: s.get().prefs.shortcuts } };
  };
  const of = (groupId: string) => ({ groupIds: [groupId], lightIds: [] });

  it('are offered for their own room or zone, with Off still last', async () => {
    const { src: from } = await src();
    const tiles = lookTiles(of('living'), from);
    expect(tiles.filter((t) => t.hue).map((t) => t.name)).toEqual(['Relax', 'Northern lights']);
    expect(tiles.filter((t) => t.hue)[0]!.look).toEqual({ kind: 'hueScene', sceneId: 'demo-hs-relax' });
    expect(tiles[tiles.length - 1]!.key).toBe('off');
    expect(lookTiles(of('demo-zone-corner'), from).filter((t) => t.hue).map((t) => t.name)).toEqual(['Sunset corner']);
    expect(lookTiles(of('kitchen'), from).some((t) => t.hue)).toBe(false);
  });

  it('do not follow to another room: its scene of the same name, else the evening light', async () => {
    const { src: from } = await src();
    const relax = newSchedule({ ...n, groupId: 'living' }, { kind: 'hueScene', sceneId: 'demo-hs-relax' });
    expect(retarget(relax, of('living'), from).look).toEqual(relax.look);
    const moved = retarget(relax, of('bedroom'), from).look;
    expect(moved).toMatchObject({ kind: 'lights', sceneId: 'evening' });
  });

  it('knows what lights nothing', () => {
    expect(lightsNothing({ kind: 'state', state: { on: false } })).toBe(true);
    expect(lightsNothing({ kind: 'lights', name: 'x', lights: { l1: { on: false } } })).toBe(true);
    expect(lightsNothing({ kind: 'lights', name: 'x', lights: { l1: { on: false }, l2: { on: true } } })).toBe(false);
    expect(lightsNothing({ kind: 'hueScene', sceneId: 'h1' })).toBe(false);
  });

  it('are picked for Every day, and for a time of the day, where Off is not', async () => {
    const s = await demo();
    const el = await draw(at(s, createElement(AutomationsScreen)));
    await settle();
    await press(named(el, 'Every day'));
    await press(named(el, 'Living room'));
    await press(named(el, 'Northern lights'));
    await press(named(el, 'Save'));
    await settle();
    expect(s.get().automations!.automations.some((a) => a.kind === 'schedule' && a.look.kind === 'hueScene' && a.look.sceneId === 'demo-hs-aurora')).toBe(true);
    await press(named(el, 'Every day'));
    await press(named(el, 'Living room'));
    await press(named(el, 'Change through the day'));
    const options = [...el.querySelector('select[aria-label="Light at 7:00"]')!.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toContain('Northern lights');
    expect(options).not.toContain('Off');
  });

  it('gives a room one countdown, whoever starts it', () => {
    const first = timerFor([], 'r-bed', n, 10, false, 'Bedroom');
    expect(inRoomsTimer([first], { ...first, id: 'mood-1' }).id).toBe(first.id);
    expect(inRoomsTimer([first], { ...first, id: 'mood-1', targets: { groupIds: ['r-office'], lightIds: [] } }).id).toBe('mood-1');
  });
});

describe('which lamps', () => {
  // A made-up home: a hallway with a row of six spots joined as one lamp, a kitchen, and a room of one lamp.
  const lamp = (id: string, name: string, roomId: string, on = true) => ({ id, name, roomId, on, supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 500], reachable: true });
  const spots = ['s1', 's2', 's3', 's4', 's5', 's6'];
  const h = {
    lights: [...spots.map((id, i) => lamp(id, `Spot ${i + 1}`, 'hall')), lamp('door', 'Door lamp', 'hall'), lamp('mirror', 'Mirror', 'hall', false),
      lamp('k1', 'Ceiling', 'kitchen'), lamp('k2', 'Counter', 'kitchen'), lamp('b1', 'Ceiling', 'bath')],
    rooms: [
      { id: 'hall', name: 'Hallway', archetype: 'hallway', lightIds: [...spots, 'door', 'mirror'] },
      { id: 'kitchen', name: 'Kitchen', archetype: 'kitchen', lightIds: ['k1', 'k2'] },
      { id: 'bath', name: 'Bathroom', archetype: 'bathroom', lightIds: ['b1'] },
    ],
    hueZones: [], hueScenes: [
      { id: 'hs-hall', name: 'Glow', roomId: 'hall' }, { id: 'hs-kitchen', name: 'Cook', roomId: 'kitchen' },
    ],
  } as unknown as HomeState;
  const fixtures = [{ id: 'f1', hueLightId: 's1', bulbs: spots.slice(1), name: 'Row of spots' }, { id: 'f2', hueLightId: 'door' }] as unknown as Fixture[];
  const of = (...groupIds: string[]): AutoTargets => ({ groupIds, lightIds: [] });
  const set = (t: AutoTargets, ids: string[], c: 'on' | 'off' | 'leave') => chooseLamps(t, ids, c, h, []);
  const words = (t: AutoTargets) => [chosenWords(t, h, [], fixtures), whereWords(t, h, [], fixtures)];

  it('presses several rooms, and the whole home puts them out and the other way round', () => {
    const two = pressGroup(of('hall'), 'kitchen', h, []);
    expect(two).toEqual(of('hall', 'kitchen'));
    expect(pressGroup(two, 'hall', h, [])).toEqual(of('kitchen'));
    expect(pressGroup(two, 'home', h, [])).toEqual(of('home'));
    expect(pressGroup(of('home'), 'bath', h, [])).toEqual(of('bath'));
    expect(pressGroup(of('home'), 'home', h, [])).toEqual(of());
    // A room pressed is taken whole, whatever was chosen in it; the other rooms keep theirs.
    expect(pressGroup({ groupIds: [], lightIds: ['door', 'k1'], offLightIds: ['s1', 'k2'] }, 'hall', h, [])).toEqual({ groupIds: ['hall'], lightIds: ['k1'], offLightIds: ['k2'] });
  });

  it('keeps a whole room as the room, one with exceptions as its lamps', () => {
    const off = set(of('hall', 'kitchen'), ['door'], 'off');
    expect(off).toEqual({ groupIds: ['kitchen'], lightIds: [...spots, 'mirror'], offLightIds: ['door'] });
    expect(set(off, ['mirror'], 'leave')).toEqual({ groupIds: ['kitchen'], lightIds: spots, offLightIds: ['door'] });
    expect(set(off, ['door'], 'on')).toEqual(of('kitchen', 'hall')); // as it was: a new lamp takes part again
    expect(set(of(), ['k1', 'k2'], 'on')).toEqual(of('kitchen'));
    expect(set(of('home'), ['door'], 'leave')).toEqual({ groupIds: ['kitchen', 'bath'], lightIds: [...spots, 'mirror'] });
    expect(set(set(of('home'), ['door'], 'leave'), ['door'], 'on')).toEqual(of('home'));
    expect(set(of('kitchen'), ['k1', 'k2'], 'leave')).toEqual(of());
    // A room nobody touched here stays as it was saved.
    expect(set({ groupIds: [], lightIds: ['b1'] }, ['k1'], 'on')).toEqual({ groupIds: [], lightIds: ['b1', 'k1'] });
  });

  it('reads back what was saved, by the rules of the server: off wins over its room', () => {
    const t: AutoTargets = { groupIds: ['hall'], lightIds: ['k1'], offLightIds: ['door'] };
    expect(targetLamps({ targets: t }, h)).toEqual(['k1', ...spots, 'mirror']);
    expect(['door', 'mirror', 'k1', 'k2'].map((id) => choiceOf(t, [id], h, []))).toEqual(['off', 'on', 'on', 'leave']);
    expect(choiceOf({ groupIds: [], lightIds: ['s1'] }, spots, h, [])).toBeNull(); // the bulbs of one lamp do not agree
    const group = (id: string) => allGroups(h).find((g) => g.id === id)!;
    expect(['hall', 'kitchen', 'bath', 'home'].map((id) => groupPressed(t, group(id)))).toEqual(['mixed', 'mixed', false, false]);
    expect(groupPressed(of('hall'), group('hall'))).toBe(true);
  });

  it('lists the lamps room by room, lamps joined as one in one row under their own name', () => {
    const listed = allGroups(h).filter((g) => g.id === 'kitchen' || g.id === 'hall').reverse();
    const rooms = chooseRooms(of('hall'), h, [], fixtures, listed);
    expect(rooms.map((r) => r.name)).toEqual(['Kitchen', 'Hallway']); // the owner's order, without the hidden bathroom
    expect(rooms[1]!.lamps.map((l) => l.name)).toEqual(['Row of spots', 'Door lamp', 'Mirror']);
    expect(rooms[1]!.lamps[0]!.ids).toEqual(spots);
    expect(chooseRooms(of('home'), h, [], fixtures, listed).map((r) => r.name)).toContain('Bathroom');
  });

  it('says what is chosen in short words, lamps joined as one counted once', () => {
    expect(words(of('hall'))).toEqual(['All 3 lamps in Hallway', 'Hallway']);
    expect(words(of('bath'))).toEqual(['1 lamp in Bathroom', 'Bathroom']);
    expect(words(of('hall', 'kitchen'))).toEqual(['All 5 lamps in Hallway and Kitchen', 'Hallway and Kitchen']);
    expect(words(of('home'))).toEqual(['All 6 lamps', 'Whole home']);
    expect(words(set(of('hall'), ['door', 'mirror'], 'off'))).toEqual(['1 of 3 lamps, 2 go off', 'Hallway, 2 lamps off']);
    expect(words(set(of('hall'), ['door'], 'leave'))).toEqual(['2 of 3 lamps', '2 lamps in Hallway']);
    expect(words(set(of('hall'), ['k1', 'k2'], 'off'))).toEqual(['3 of 5 lamps, 2 go off', 'Hallway, Kitchen off']);
    expect(words(set(of(), ['door'], 'off'))).toEqual(['1 lamp goes off', 'Door lamp']);
    expect(words(set(of(), spots, 'on'))).toEqual(['1 of 3 lamps', 'Row of spots']);
    expect(words(of())).toEqual(['No lamps yet', 'No lamps']);
    const off = newSchedule({ ...n, groupId: 'hall' }, { kind: 'state', state: { on: true } });
    expect(rowTitle({ ...off, targets: set(of(), ['k1', 'k2'], 'off') }, h)).toBe('Off at 18:00');
    expect(rowSub({ ...off, targets: set(of('hall'), ['door'], 'off') }, h, [], fixtures)).toBe('Hallway, 1 lamp off · every day');
  });

  it('one that only switches off has no hour to stop at', () => {
    const on = { ...newSchedule({ ...n, groupId: 'hall' }, { kind: 'state', state: { on: true } }), end: { at: 'sunset', offsetMin: 0 } as const };
    const src = { home: h, zones: [], scenes: [] };
    expect(retarget(on, { groupIds: ['hall'], lightIds: [] }, src).end).toBeDefined();
    expect(retarget(on, { groupIds: [], lightIds: [], offLightIds: ['door'] }, src).end).toBeUndefined();
  });

  it('says why it cannot be saved', () => {
    const wake = newWake({ ...n, groupId: 'hall' }), plan = newSchedule({ ...n, groupId: 'hall' }, { kind: 'state', state: { on: true } });
    const off = set(of(), ['door'], 'off');
    expect(onlyOff(off)).toBe(true);
    expect(whyNoLamps(wake, h, [])).toBeNull();
    expect(whyNoLamps({ ...wake, targets: of() }, h, [])).toBe('Pick a room or a lamp first.');
    expect(whyNoLamps({ ...wake, targets: of('gone') }, h, [])).toBe('There are no lamps there yet. Pick another room.');
    expect(whyNoLamps({ ...wake, targets: off }, h, [])).toBe('Set one lamp to On, so it can wake you.');
    expect(whyNoLamps({ ...plan, targets: off }, h, [])).toBeNull(); // it only switches off
  });

  it('gives no light to a lamp that goes off or is left alone, also with a scene', () => {
    const src = { home: h, zones: [], scenes: [{ id: 'evening', name: 'Evening', builtIn: true, swatch: '#fff', default: { on: true, brightness: 40 } }] as never, shortcuts: [] };
    const look = { kind: 'lights' as const, name: 'Mine', lights: { door: { on: true }, mirror: { on: true }, k1: { on: true } } };
    const t = set(of('hall'), ['door'], 'off');
    const a = retarget(newSchedule({ ...n, groupId: 'hall' }, look), t, src);
    expect(Object.keys(endLight(a, h, [], new Date())!)).toEqual(['mirror']);
    expect(goingOff(set(t, ['mirror'], 'off'), h)).toEqual({ door: { on: false } }); // the mirror lamp is off already
    const evening = retarget({ ...a, look: { ...look, sceneId: 'evening' } }, t, src);
    expect(evening.look.kind === 'lights' && 'door' in evening.look.lights).toBe(false);
    const again = withScene(evening, { ...(src.scenes[0] as object), default: { on: true, brightness: 20 } } as never, h)!;
    expect(again.kind === 'schedule' && again.look.kind === 'lights' && 'door' in again.look.lights).toBe(false);
    // With nothing to light the scene waits; one that sets none of the lamps becomes the evening light.
    expect(retarget(evening, set(of(), ['door'], 'off'), src).look).toEqual(evening.look);
    const only = { id: 'mine', name: 'Mine', builtIn: false, swatch: '#fff', targets: {} };
    const gone = retarget({ ...a, look: { ...look, sceneId: 'mine' } }, of('bath'), { ...src, scenes: [only, ...src.scenes as never[]] as never }).look;
    expect(gone).toMatchObject({ kind: 'lights', sceneId: 'evening', lights: { b1: { on: true } } });
  });

  it('offers a Hue scene only for lamps of its own room, with or without exceptions', () => {
    const names = (t: AutoTargets) => lookTiles(t, { home: h, zones: [], scenes: [], shortcuts: [] }).filter((x) => x.hue).map((x) => x.name);
    expect(names(of('hall'))).toEqual(['Glow']);
    expect(names(set(of('hall'), ['door'], 'off'))).toEqual(['Glow']);
    expect(names(of('hall', 'kitchen'))).toEqual([]);
    expect(names(set(of(), ['door'], 'off'))).toEqual([]);
  });

  it('is chosen in a form, saved, and opened again as it was', async () => {
    const s = await demo();
    const el = await draw(at(s, createElement(AutomationsScreen)));
    await settle();
    await press(named(el, 'Every day'));
    const form = () => el.querySelector('.clock-form')!;
    await press(named(form(), 'Bedroom')); // in place of the room the form guessed
    await press(named(el, 'Choose lamps'));
    const lamp = (name: string) => el.querySelector<HTMLElement>(`[role="group"][aria-label="${name}"]`)!;
    await press(named(lamp('Bedside left, Bedroom'), 'Off'));
    await press(named(lamp('Bedside right, Bedroom'), 'Leave it'));
    expect(el.querySelector('.clock-choose')!.textContent).toContain('1 of 3 lamps, 1 goes off');
    await press(named(el, 'Save'));
    await settle();
    const saved = s.get().automations!.automations.find((a) => a.targets.offLightIds)!;
    expect(saved).toMatchObject({ name: 'Every day in Ceiling in Bedroom', targets: { groupIds: [], lightIds: ['demo-bedroom-ceiling'], offLightIds: ['demo-bedroom-left'] } });
    await press(named(el, /^Change Evening at 18:00, Ceiling in Bedroom, 1 lamp off/));
    expect(named(form(), 'Bedroom').getAttribute('aria-pressed')).toBe('mixed');
    await press(named(el, 'Choose lamps'));
    expect(['Ceiling, Bedroom', 'Bedside left, Bedroom', 'Bedside right, Bedroom'].map((x) => lamp(x).querySelector('[aria-pressed="true"]')!.textContent))
      .toEqual(['On', 'Off', 'Leave it']);
    await press(named(lamp('All in Bedroom'), 'Leave all'));
    expect(el.textContent).toContain('Pick a room or a lamp first.');
    expect(named(el, 'Save').disabled).toBe(true);
  });

  it('goes off in the demo as it starts, and not again', async () => {
    const s = await demo();
    const on = (id: string) => s.get().home!.lights.find((l) => l.id === id)!.on;
    const sleep = { ...newSleep({ ...n, groupId: 'living' }), targets: { groupIds: ['living'], lightIds: [], offLightIds: ['demo-living-arc'] } };
    expect(on('demo-living-arc')).toBe(true);
    await act(async () => { await s.automations.save(sleep); await s.automations.run(sleep.id); });
    expect([on('demo-living-arc'), on('demo-living-ceiling')]).toEqual([false, true]);
  });
});

describe('Back', () => {
  const back = () => act(async () => { history.back(); await new Promise((r) => setTimeout(r, 80)); });
  /** At a page, once the steps the forms of earlier tests left have been taken out. */
  const stand = async (path: string) => { await settle(); history.pushState(null, '', path); };

  it('closes the number pad, then the form, and stays on the Clock', async () => {
    await stand('/clock');
    const s = await demo();
    const el = await draw(at(s, createElement(AutomationsScreen)));
    await settle();
    await press(named(el, 'Wake up'));
    await press(named(el, /^7:00/));
    await back();
    expect(el.querySelector('.number-pad')).toBeNull();
    expect(el.querySelector('.clock-form')).not.toBeNull();
    await back();
    expect(el.querySelector('.clock-form')).toBeNull();
    expect(location.pathname).toBe('/clock');
  });

  it('returns from Change room to the room', async () => {
    await stand('/rooms/bedroom');
    const s = await demo();
    const el = await draw(at(s, createElement(RoomScreen, { groupId: 'bedroom', onClose: () => {} })));
    await settle();
    await press(named(el, 'Change room'));
    expect(el.textContent).toContain('Which lamps?');
    await back();
    expect(el.textContent).not.toContain('Which lamps?');
    expect(location.pathname).toBe('/rooms/bedroom');
  });

  it('keeps the place in the Rooms list', async () => {
    const s = await demo();
    let el = await draw(at(s, createElement(RoomsPage)));
    el.querySelector<HTMLElement>('.rooms-page')!.scrollTop = 420;
    await undraw();
    el = await draw(at(s, createElement(RoomsPage)));
    expect(el.querySelector<HTMLElement>('.rooms-page')!.scrollTop).toBe(420);
  });
});

describe('the screens', () => {
  it('starts a room’s timer with one key and says when it ends', async () => {
    const s = await demo();
    const el = await draw(at(s, createElement(AutomationsScreen)));
    await settle();
    await press(named(el, '30 minutes'));
    await settle();
    expect(el.querySelector('[data-testid="clock-going"]')?.textContent).toMatch(/off at \d{1,2}:\d{2}/);
    const timer = s.get().automations!.automations.find((a) => a.kind === 'timer') as Automation & { minutes: number };
    expect(timer.minutes).toBe(30);
  });

  it('saves a wake-up as it was filled in, and says so', async () => {
    const s = await demo();
    const el = await draw(at(s, createElement(AutomationsScreen)));
    await settle();
    const before = s.get().automations!.automations.length;
    await press(named(el, 'Wake up'));
    await press(named(el, 'Save'));
    await settle();
    expect(s.get().automations!.automations).toHaveLength(before + 1);
    expect(el.querySelector('.clock-done')?.textContent).toContain('Saved: Wake up at 7:00, Bedroom · school days.');
  });

  it('keeps what was opened in a form while a number is typed', async () => {
    const s = await demo();
    const el = await draw(at(s, createElement(AutomationsScreen)));
    await settle();
    await press(named(el, 'Wake up'));
    await press(named(el, 'More'));
    await press(named(el, /^7:00/));
    expect(el.querySelector('.number-pad')).not.toBeNull();
    await press(named(el.querySelector('.number-pad')!, 'Back'));
    expect(el.querySelector('.number-pad')).toBeNull();
    expect(el.textContent).toContain('Off after');
  });

  it('says what Try it did and leaves a way back', async () => {
    const s = await demo();
    const el = await draw(at(s, createElement(AutomationsScreen)));
    await settle();
    await press(named(el, 'Go to sleep'));
    await press(named(el, 'Try it'));
    expect(undoNote()?.text).toBe('Trying the light in Bedroom.');
  });

  it('shows one room its own, with three keys to make more', async () => {
    const s = await demo();
    const bed = s.get().home!.rooms.find((r) => r.archetype === 'bedroom')!;
    const el = await draw(at(s, createElement(RoomAutomations, { groupId: bed.id })));
    await settle();
    expect(el.textContent).toContain('Wake up at 7:00');
    expect(el.textContent).not.toContain('Change through the day');
    await press(named(el, 'Go to sleep'));
    await press(named(el, 'Save'));
    await settle();
    expect(el.textContent).toContain('Go to sleep at 20:30');
  });

  it('says so when a room has nothing set', async () => {
    const s = await demo();
    const kitchen = s.get().home!.rooms.find((r) => r.archetype === 'kitchen')!;
    const el = await draw(at(s, createElement(RoomAutomations, { groupId: kitchen.id })));
    await settle();
    expect(el.textContent).toContain('Nothing is set for these lamps.');
  });
});
