// The Clock: its words, its filled-in answers, its timers and its looks (src/lib/automations.ts), and the two places
// it is drawn (src/ui/automations/, docs/drawings/hue-w5.html).
import { act, createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Automation, HomeState } from '../../shared/contract';
import { AUTOMATION_LIMITS } from '../../shared/contract';
import {
  addSlot, atWords, autoName, clockText, daysWords, endLight, firstRoom, fromMinutes, inRoomsTimer, lightsNothing, lookTiles, lookWords, movedOffset,
  needsSun, newAutomationId, newDay, newSchedule, newSleep, newWake, oneGroupOf, retarget, roomChoices, rowSub, rowTitle,
  runningWords, shiftTime, slotNow, sunWords, timerFor, touches, whereWords, NIGHT_LIGHT,
} from '../src/lib/automations';
import { listedGroups } from '../src/lib/groups';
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
