/** docs/DAYLIGHT.md "What the owner sees": the status line and the room switches. */
import { describe, expect, it } from 'vitest';
import type { DaylightSettings, DaylightStatus } from '../../shared/contract';
import {
  BRIGHTNESS_CHOICES, DEFAULT_DAYLIGHT, brightnessChoice, daylightLine, roomOn, withEveryRoom, withRoom,
} from '../src/lib/daylight';
import { demoDaylight } from '../src/providers/demo';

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
