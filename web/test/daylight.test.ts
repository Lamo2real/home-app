/** docs/DAYLIGHT.md "What the owner sees": the sentence beside the key, the status line, the room switches and the demo. */
import { describe, expect, it } from 'vitest';
import type { DaylightSettings, DaylightStatus } from '../../shared/contract';
import {
  BRIGHTNESS_CHOICES, DEFAULT_DAYLIGHT, autoSentence, brightnessChoice, colourWords, daylightLine, demoAuto, roomOn,
  saveOverFresh, skyWords, whyNot, withEveryRoom, withMine, withRoom,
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

describe('room switches', () => {
  const all = ['r1', 'r2', 'r3'];

  it('every room is on while Every room is on', () => {
    expect(roomOn(ON, 'anything')).toBe(true);
  });

  it('turning one room off keeps the others', () => {
    const next = withRoom(ON, 'r2', false, all);
    expect(next.roomIds).toEqual(['r1', 'r3']);
    expect(roomOn(next, 'r2')).toBe(false);
    expect(withRoom(next, 'r2', true, all).roomIds).toEqual(['r1', 'r2', 'r3']);
  });

  it('drops rooms that are gone and keeps the home order', () => {
    expect(withRoom({ ...ON, roomIds: ['old', 'r3'] }, 'r1', true, all).roomIds).toEqual(['r1', 'r3']);
  });

  it('Every room switches between all and a list', () => {
    expect(withEveryRoom(ON, false, all).roomIds).toEqual(all);
    expect(withEveryRoom({ ...ON, roomIds: ['r1'] }, true, all).roomIds).toBeNull();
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
