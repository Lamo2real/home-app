/** docs/DAYLIGHT.md "What the owner sees": the sentence beside the key, the status line, the room switches and the demo. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DayCycle, DaylightSettings, DaylightStatus, Fixture, Light, Room } from '../../shared/contract';
import { DEFAULT_CYCLE, withPart } from '../src/lib/cycle';
import { OFF_STAYS } from '../src/lib/daylight';
import { lampRows, needsPick, picked, withLamp } from '../src/lib/daylight';
import {
  BRIGHTNESS_CHOICES, DEFAULT_DAYLIGHT, autoSentence, brightnessChoice, colourWords, daylightLine, demoAuto,
  saveOverFresh, skyWords, whyNot, withMine,
} from '../src/lib/daylight';
import { DemoProvider, demoDaylight } from '../src/providers/demo';

const ON: DaylightSettings = { ...DEFAULT_DAYLIGHT, enabled: true };
const base: DaylightStatus = {
  phase: 'waiting', level: 0, startsAt: null, darkAt: null, weather: 'live', handsOff: [], lastRunAt: null,
};
const clock = { now: new Date('2026-12-13T10:00:00Z'), timeZone: 'UTC' };

describe('daylightLine', () => {
  it('says when the lights start today', () => {
    const line = daylightLine({ ...base, startsAt: '2026-12-13T14:05:00Z', darkAt: '2026-12-13T15:20:00Z' }, ON, clock);
    expect(line.text).toBe('Today your lights start at about 14:05 and are all the way on by 15:20.');
    expect(line.notes).toEqual([]);
  });

  it('says tomorrow, and light summer nights', () => {
    const late = { now: new Date('2026-06-21T23:30:00Z'), timeZone: 'UTC' };
    const line = daylightLine({ ...base, startsAt: '2026-06-22T20:15:00Z', darkAt: null }, ON, late);
    expect(line.text).toBe("Tomorrow your lights start at about 20:15. It doesn't get fully dark tonight.");
  });

  it('uses the time zone it is given', () => {
    const line = daylightLine({ ...base, startsAt: '2026-12-13T14:05:00Z', darkAt: '2026-12-13T15:20:00Z' }, ON,
      { now: clock.now, timeZone: 'Asia/Tokyo' });
    expect(line.text).toContain('23:05');
  });

  it('covers every phase in plain words', () => {
    const say = (s: Partial<DaylightStatus>, settings = ON) => daylightLine({ ...base, ...s }, settings, clock).text;
    expect(say({ phase: 'off' }, DEFAULT_DAYLIGHT)).toMatch(/^Off\./);
    expect(say({ phase: 'no_site' })).toMatch(/where your home is/);
    expect(say({ phase: 'no_hue' })).toMatch(/Connect Hue/);
    expect(say({ phase: 'following', level: 0.42 })).toMatch(/a little at a time \(42 % of the way\)/);
    expect(say({ phase: 'done', level: 1 })).toBe('Done for today. Your lights are all the way on.');
    expect(say({ phase: 'too_light' })).toMatch(/doesn't get dark enough/);
    expect(say({ phase: 'waiting', startsAt: '2026-12-13T09:00:00Z' })).toBe('Waiting for it to get dark.');
  });

  it('notes a clear-sky guess and lights left alone', () => {
    const line = daylightLine({ ...base, phase: 'following', weather: 'clear_sky', handsOff: ['a', 'b'] }, ON, clock);
    expect(line.notes).toEqual([
      'No weather right now, so Lumen guesses a clear sky.',
      'Lumen is leaving 2 lights alone tonight, because you changed them.',
    ]);
    expect(daylightLine({ ...base, phase: 'done', handsOff: ['a'] }, ON, clock).notes)
      .toEqual(['Lumen is leaving 1 light alone tonight, because you changed it.']);
  });
});

describe('the lamps picked for Automatic', () => {
  const off: DaylightSettings = { ...DEFAULT_DAYLIGHT };
  const all = [{ id: 'a', roomId: 'r1' }, { id: 'b', roomId: 'r1' }, { id: 'c', roomId: 'bath' }];

  it('asks for a pick only while off with nothing picked', () => {
    expect(needsPick(off)).toBe(true);
    expect(needsPick({ ...off, lightIds: [] })).toBe(true);
    expect(needsPick({ ...off, lightIds: ['a'] })).toBe(false);
    expect(needsPick({ ...off, auto: true })).toBe(false);
    expect(needsPick({ ...off, auto: true }, 'enabled')).toBe(true);
    expect(needsPick({ ...off, enabled: true }, 'enabled')).toBe(false);
  });

  it('ticks nothing until the owner does, and all where Automatic already ran', () => {
    expect(picked(off, all)).toEqual([]);
    expect(picked({ ...off, auto: true }, all)).toEqual(['a', 'b', 'c']);
    expect(withLamp(off, ['c', 'b'], true, all).lightIds).toEqual(['b', 'c']);
    expect(withLamp({ ...off, auto: true }, ['b'], false, all).lightIds).toEqual(['a', 'c']);
  });

  it('adds no lamp of a room that was off when the first tick writes the list', () => {
    const before = { ...off, auto: true, roomIds: ['r1'] };
    expect(picked(before, all)).toEqual(['a', 'b']);
    expect(withLamp(before, ['b'], false, all).lightIds).toEqual(['a']);
    expect(withLamp({ ...off, enabled: true, roomIds: ['r1'] }, ['c'], true, all).lightIds).toEqual(['a', 'b', 'c']);
  });

  it('forgets a picked lamp that is gone, and keeps the rest', () => {
    expect(withLamp({ ...off, lightIds: ['gone', 'c'] }, ['a'], true, all).lightIds).toEqual(['a', 'c']);
  });

  it('shows the bulbs of one lamp as one row', () => {
    const light = (id: string) => ({ id, name: id, roomId: 'r', supports: { dimming: true, ct: true, color: false } }) as Light;
    const rows = lampRows(
      [{ id: 'r', name: 'Bath' } as Room], ['a', 'b', 'c'].map(light), [{ hueLightId: 'a', bulbs: ['b'] } as Fixture],
    );
    expect(rows[0]!.lamps.map((l) => l.ids)).toEqual([['a', 'b'], ['c']]);
  });

  it('keeps the demo to the picked lamps', async () => {
    const p = new DemoProvider([0, 0]);
    const lamp = (await p.fetchHome()).lights.find((l) => l.on && l.supports.dimming)!;
    const res = await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true, lightIds: [lamp.id] });
    expect(res.settings.lightIds).toEqual([lamp.id]);
    expect(res.status.auto!.following).toBe(1);
  });
});

describe('brightness', () => {
  it('three choices, and a stored value shows as the nearest', () => {
    expect(BRIGHTNESS_CHOICES.map((c) => c.value)).toEqual([40, 70, 100]);
    expect(brightnessChoice(70)).toBe(70);
    expect(brightnessChoice(20)).toBe(40);
    expect(brightnessChoice(90)).toBe(100);
  });
});

describe('demoDaylight', () => {
  const site = { lat: 59.0, lon: 10.0, northDeg: 0 };
  it('guesses from sunset and follows the settings', () => {
    const noon = new Date('2026-12-13T11:00:00Z');
    expect(demoDaylight(DEFAULT_DAYLIGHT, site, noon).phase).toBe('off');
    const waiting = demoDaylight(ON, site, noon);
    expect(waiting.phase).toBe('waiting');
    expect(waiting.startsAt! < waiting.darkAt!).toBe(true);
    expect(demoDaylight(ON, site, new Date('2026-12-13T20:00:00Z')).phase).toBe('done');
    expect(demoDaylight(ON, null, noon).phase).toBe('no_site');
  });
});

describe('the sentence beside the Automatic key', () => {
  const auto = { brightness: 62, mirek: 370, sky: 'overcast' as const, following: 3 };
  const at = { now: new Date('2026-12-13T12:00:00Z'), timeZone: 'UTC', night: false };
  const say = (s: Partial<DaylightStatus>, clockAt = at) => autoSentence({ ...base, auto, ...s }, clockAt)!;

  it('says brightness, white, sky and when it gets dark', () => {
    expect(say({ darkAt: '2026-12-13T15:20:00Z' })).toEqual({
      full: 'Lamps follow the day: 62 %, warm white. Cloudy, dark at about 15:20.',
      short: '62 %, warm white',
    });
  });

  it('knows dark, light summer nights and a tomorrow that says nothing', () => {
    expect(say({ darkAt: '2026-12-13T11:00:00Z' }).full).toBe('Lamps follow the day: 62 %, warm white. Cloudy. It is dark outside.');
    expect(say({ auto: { ...auto, sky: 'clear' } }, { ...at, night: true }).full).toContain('Clear. It is dark outside.');
    expect(say({ phase: 'too_light' }).full).toContain('Cloudy. It stays light tonight.');
    expect(say({ darkAt: '2026-12-14T15:20:00Z' }).full).toBe('Lamps follow the day: 62 %, warm white. Cloudy.');
  });

  it('counts the lamps you set yourself, and waits for a lamp', () => {
    expect(say({ handsOff: ['a', 'b'] }).full).toMatch(/ 2 lamps are set by you\.$/);
    expect(say({ handsOff: ['a'] }).full).toMatch(/ 1 lamp is set by you\.$/);
    expect(say({ auto: { ...auto, following: 0 } }).full).toBe('Automatic is on. Lamps you turn on will follow the day.');
  });

  it('is silent while Automatic is off', () => {
    expect(autoSentence({ ...base, auto: null }, at)).toBeNull();
    expect(autoSentence(base, at)).toBeNull();
  });

  it('has a word for every white and every sky', () => {
    expect([370, 333, 332, 263, 262, 200].map(colourWords)).toEqual(['warm white', 'warm white', 'soft white', 'soft white', 'cool white', 'cool white']);
    expect(skyWords('clear', false)).toBe('Sunny');
    expect(skyWords('clear', true)).toBe('Clear');
    expect(skyWords(null, false)).toBe('No weather, so Lumen guesses a clear sky');
    expect(['partly_cloudy', 'fog', 'rain', 'snow', 'thunder'].map((c) => skyWords(c as 'fog', false))).toEqual(['A bit cloudy', 'Foggy', 'Rainy', 'Snowy', 'Stormy']);
  });

  it('says why it cannot run', () => {
    expect(whyNot({ ...base, phase: 'no_site' }, true)).toEqual({ text: 'Set where your home is first.', path: '/settings/sun' });
    expect(whyNot({ ...base, phase: 'off' }, true)).toEqual({ text: 'Connect Hue first.', path: '/settings/lights' });
    expect(whyNot({ ...base, phase: 'off' }, false)).toBeNull();
  });
});

describe('Automatic in the demo', () => {
  const site = { lat: 59.0, lon: 10.0, northDeg: 0 };
  /** A clock time on this computer: the demo goes by it. */
  const local = (h: number, month = 11) => new Date(2026, month, 13, h);

  it('is dimmer by day than in the evening, and small and warm at night', () => {
    const noon = demoAuto(site, local(12, 5), 70), evening = demoAuto(site, local(20), 70), night = demoAuto(site, local(2), 70);
    expect(noon.brightness).toBeLessThan(evening.brightness);
    expect(evening.brightness).toBe(70);
    expect(noon.mirek).toBeLessThan(evening.mirek);
    expect(night).toEqual({ brightness: 11, mirek: 454 });
  });

  it('sets the lamps that are on, leaves one you changed, and takes it back', async () => {
    const p = new DemoProvider([0, 0]);
    const lamps = async () => (await p.fetchHome()).lights;
    const offBefore = (await lamps()).filter((l) => !l.on);
    const first = await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true });
    expect(first.status.auto!.following).toBeGreaterThan(0);
    const on = (await lamps()).filter((l) => l.on && l.supports.dimming);
    expect(on.every((l) => l.brightness === first.status.auto!.brightness)).toBe(true);
    // Never turns a lamp on.
    expect((await lamps()).filter((l) => !l.on).map((l) => l.id)).toEqual(offBefore.map((l) => l.id));

    const mine = on[0]!.id;
    await p.send([{ target: { type: 'light', id: mine }, brightness: 33 }]);
    await new Promise((r) => setTimeout(r, 20));
    const after = await p.getDaylight();
    expect(after.status.handsOff).toEqual([mine]);
    expect((await lamps()).find((l) => l.id === mine)!.brightness).toBe(33);

    const back = await p.saveDaylight({ ...after.settings, takeBack: true });
    expect(back.status.handsOff).toEqual([]);
    expect('takeBack' in back.settings).toBe(false);
    expect((await lamps()).find((l) => l.id === mine)!.brightness).toBe(back.status.auto!.brightness);

    const off = await p.saveDaylight({ ...back.settings, auto: false });
    expect(off.status.auto).toBeNull();
  });
});

describe('My day in the demo', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 13, 16)); });
  afterEach(() => { vi.useRealTimers(); });

  const landed = () => new Promise((r) => setTimeout(r, 20));
  const flat = (brightness: number): DayCycle => {
    const l = { brightness, mirek: 300 };
    return { ...DEFAULT_CYCLE, parts: { morning: l, day: l, evening: l, night: l }, sunDims: false };
  };
  const setUp = async (cycle: DayCycle) => {
    const p = new DemoProvider([0, 0]);
    const data = await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true, cycle });
    const lamps = async () => (await p.fetchHome()).lights;
    const lit = (await lamps()).filter((l) => l.on && l.supports.dimming);
    const lamp = async (id: string) => (await lamps()).find((l) => l.id === id)!;
    return { p, data, lamps, lamp, a: lit[0]!.id, b: lit[1]!.id };
  };
  const off = (id: string) => ({ target: { type: 'light' as const, id }, on: false });
  const on = (id: string) => ({ target: { type: 'light' as const, id }, on: true, brightness: 99, follow: true });

  it('gives each lamp the light of its part, its own where it has one, and keeps the cycle until cleared', async () => {
    const { p, data, lamp, a, b } = await setUp(flat(44));
    expect(data.status.auto).toMatchObject({ brightness: 44, mirek: 300 });
    const next = withPart(withPart(withPart(withPart(flat(44), 'day', { brightness: 12, mirek: 400 }, [a]),
      'evening', { brightness: 12, mirek: 400 }, [a]), 'night', { brightness: 12, mirek: 400 }, [a]), 'morning', { brightness: 12, mirek: 400 }, [a]);
    await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true, cycle: next });
    expect((await lamp(a)).brightness).toBe(12);
    expect((await lamp(b)).brightness).toBe(44);
    const kept = await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true });
    expect(kept.settings.cycle).toEqual(next);
    const cleared = await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true, cycle: null });
    expect('cycle' in cleared.settings).toBe(false);
  });

  it('turns a lamp on in the light for now and follows it, and never holds it for that', async () => {
    const { p, lamp, a } = await setUp(flat(44));
    await p.send([off(a)]);
    await landed();
    const [result] = await p.send([on(a)]);
    expect(result!.lights![a]!.brightness).toBe(44);
    await landed();
    expect(await lamp(a)).toMatchObject({ on: true, brightness: 44 });
    expect((await p.getDaylight()).status.handsOff).toEqual([]);
    const [second] = await p.send([off(a), on(a)]).then((r) => r.slice(1));
    expect(second!.lights![a]!.brightness).toBe(44);
    await landed();
    expect((await p.getDaylight()).status.handsOff).toEqual([]);
  });

  it('changes the lamps that follow when the cycle changes, not the ones set by hand', async () => {
    const { p, lamp, a, b } = await setUp(flat(44));
    await p.send([{ target: { type: 'light', id: a }, brightness: 33 }]);
    await landed();
    await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true, cycle: flat(50) });
    expect((await lamp(a)).brightness).toBe(33);
    expect((await lamp(b)).brightness).toBe(50);
  });

  it('turns the lamps off at the off time once, not for a time already passed, and leaves one turned on after', async () => {
    const { p, lamps, lamp, a, b } = await setUp({ ...flat(44), offAt: '15:00' });
    expect((await lamp(a)).on).toBe(true);
    vi.setSystemTime(new Date(2026, 11, 14, 15, 1));
    await p.getDaylight();
    expect((await lamps()).filter((l) => l.on && [a, b].includes(l.id))).toEqual([]);
    await p.send([on(a)]);
    await landed();
    await p.getDaylight();
    expect((await lamp(a)).on).toBe(true);
    // Nobody looked at the next off time before this press: it is done first, and the press stands.
    vi.setSystemTime(new Date(2026, 11, 15, 18));
    await p.send([on(b)]);
    await landed();
    await p.getDaylight();
    expect((await lamp(a)).on).toBe(false);
    expect((await lamp(b)).on).toBe(true);
  });

  it('has the sentence about lamps turned off', () => {
    expect(OFF_STAYS).toBe('A lamp you turn off stays off. Turn it on and it gets the light for that time.');
  });
});

describe('saving over fresh settings, and lamps changed a moment ago', () => {
  it('keeps what another device changed since the screen looked', async () => {
    const p = new DemoProvider([0, 0]);
    await p.saveDaylight({ ...DEFAULT_DAYLIGHT, enabled: true, brightness: 40 });
    await p.saveDaylight({ ...DEFAULT_DAYLIGHT, enabled: false, brightness: 100 }); // the other device
    const after = await saveOverFresh(p, (now) => ({ ...now, auto: true }));
    expect(after.settings).toMatchObject({ enabled: false, brightness: 100, auto: true });
  });

  it('gives one lamp back', async () => {
    const p = new DemoProvider([0, 0]);
    await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true });
    const [a, b] = (await p.fetchHome()).lights.filter((l) => l.on && l.supports.dimming);
    await p.send([{ target: { type: 'light', id: a!.id }, brightness: 33 }]);
    await p.send([{ target: { type: 'light', id: b!.id }, brightness: 34 }]);
    await new Promise((r) => setTimeout(r, 20));
    expect((await p.getDaylight()).status.handsOff.sort()).toEqual([a!.id, b!.id].sort());
    const back = await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true, giveBack: a!.id });
    expect(back.status.handsOff).toEqual([b!.id]);
  });

  it('tells a lamp set here as set by you until the worker has looked', async () => {
    const p = new DemoProvider([0, 0]);
    const data = await p.saveDaylight({ ...DEFAULT_DAYLIGHT, auto: true });
    const lights = (await p.fetchHome()).lights;
    const one = lights.find((l) => l.on && l.supports.dimming)!;
    const seen = withMine(data, { [one.id]: 5000 }, lights);
    expect(seen.status.handsOff).toEqual([one.id]);
    expect(seen.status.auto!.following).toBe(data.status.auto!.following - 1);
    const looked = { ...data, status: { ...data.status, lastRunAt: new Date(9000).toISOString() } };
    expect(withMine(looked, { [one.id]: 5000 }, lights)).toBe(looked);
  });

  it('says on a short line that not every lamp follows', () => {
    const at = { now: new Date('2026-12-13T12:00:00Z'), timeZone: 'UTC', night: false };
    const auto = { brightness: 36, mirek: 300, sky: 'clear' as const, following: 2 };
    expect(autoSentence({ ...base, auto, handsOff: ['a', 'b'] }, at)!.short).toBe('36 %, soft white. 2 set by you');
  });
});
