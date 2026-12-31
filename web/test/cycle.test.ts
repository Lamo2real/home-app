/** My day (docs/DAYLIGHT.md "My day"): the shares of the four parts, a lamp's own light and the two times. */
import { describe, expect, it } from 'vitest';
import type { DayCycle } from '../../shared/contract';
import {
  clearDark, DEFAULT_CYCLE, hhmmOf, hourOf, hoursFrom, lightAt, mix, nightShare, noonHour, partLight, PARTS, partNow, shares,
  sharesAt, timesFit, withoutOwn, withPart,
} from '../src/lib/cycle';

/** A made-up place, not anybody's home. */
const site = { lat: 59, lon: 10, northDeg: 0 };
const SEASONS = [['summer', 5], ['winter', 11]] as const;
const day = (month: number, hour: number) => new Date(2026, month, 21, Math.floor(hour), Math.round((hour % 1) * 60));
const sum = (s: Record<string, number>) => Object.values(s).reduce((a, b) => a + b, 0);
const own = { brightness: 33, mirek: 300 };

describe('the shares of the day', () => {
  it.each(SEASONS)('add up to 1 at every quarter hour in %s', (_, month) => {
    for (let h = 0; h < 24; h += 0.25) {
      const s = sharesAt(DEFAULT_CYCLE, site, day(month, h));
      expect(sum(s)).toBeCloseTo(1, 9);
      for (const p of PARTS) expect(s[p]).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it('keeps night over midnight', () => {
    for (const h of [23, 23.99, 0, 3, 5.9]) expect(nightShare(DEFAULT_CYCLE, h)).toBe(1);
    expect(nightShare(DEFAULT_CYCLE, 22)).toBeCloseTo(0.5);
    expect(nightShare(DEFAULT_CYCLE, 6.25)).toBeCloseTo(0.5);
    expect(nightShare(DEFAULT_CYCLE, 12)).toBe(0);
  });

  it('gives somebody who gets up after noon the evening, not the morning, once it is dark', () => {
    const late: DayCycle = { ...DEFAULT_CYCLE, morningAt: '14:00', nightAt: '04:00' };
    const s = shares(late, 18, 1, 13);
    expect(s.morning).toBe(0);
    expect(s.evening).toBe(1);
    expect(shares(late, 14, 1, 13).morning).toBe(1);
  });

  it.each(SEASONS)('never jumps between one 5 minutes and the next in %s', (_, month) => {
    let before = sharesAt(DEFAULT_CYCLE, site, day(month, 0));
    for (let m = 5; m <= 24 * 60; m += 5) {
      const now = sharesAt(DEFAULT_CYCLE, site, day(month, (m % 1440) / 60));
      for (const p of PARTS) expect(Math.abs(now[p] - before[p]), `${p} at minute ${m}`).toBeLessThanOrEqual(0.17);
      before = now;
    }
  });

  it('knows when it is dark and when the sun is highest', () => {
    const noon = day(5, 12);
    const at = noonHour(site, noon);
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at).toBeLessThan(24);
    const top = new Date(2026, 5, 21, Math.floor(at), Math.round((at % 1) * 60));
    expect(clearDark(site, top)).toBe(0);
    expect(clearDark(site, new Date(top.getTime() + 12 * 3600_000))).toBeGreaterThanOrEqual(0);
    expect(partNow(DEFAULT_CYCLE, site, day(11, 2))).toBe('night');
  });
});

describe('the light of a lamp', () => {
  const all = { morning: 0, day: 0, evening: 0, night: 0 };
  const mine = withPart(DEFAULT_CYCLE, 'evening', own, ['a']);

  it('is its own where it has one, else everybody’s', () => {
    expect(partLight(mine, 'evening', 'a')).toEqual(own);
    expect(partLight(mine, 'day', 'a')).toEqual(DEFAULT_CYCLE.parts.day);
    expect(partLight(mine, 'evening', 'b')).toEqual(DEFAULT_CYCLE.parts.evening);
    expect(mix(mine, { ...all, evening: 1 }, 'a')).toEqual(own);
    expect(lightAt(mine, site, day(11, 2), 'a')).toEqual(DEFAULT_CYCLE.parts.night);
  });

  it('changes one part for everybody or for these lamps alone, and gives it back', () => {
    const everybody = withPart(mine, 'evening', { brightness: 20, mirek: 400 }, null);
    expect(partLight(everybody, 'evening', 'b')).toEqual({ brightness: 20, mirek: 400 });
    expect(partLight(everybody, 'evening', 'a')).toEqual(own);
    const two = withPart(mine, 'night', own, ['a']);
    expect(withoutOwn(two, ['a'], 'night').lamps).toEqual(mine.lamps);
    expect(withoutOwn(mine, ['a'], 'evening')).toEqual(DEFAULT_CYCLE);
    expect(withoutOwn(two, ['a'])).toEqual(DEFAULT_CYCLE);
    expect(DEFAULT_CYCLE.lamps).toBeUndefined();
  });

  it('gets less than its Day strength in a room full of daylight, only when the owner wants that', () => {
    const noon = { ...all, day: 1 };
    expect(mix(DEFAULT_CYCLE, noon, undefined, 1).brightness).toBe(28);
    expect(mix({ ...DEFAULT_CYCLE, sunDims: false }, noon, undefined, 1).brightness).toBe(80);
    expect(mix(DEFAULT_CYCLE, { ...all, night: 1 }, undefined, 1).brightness).toBe(10);
  });
});

describe('the two times', () => {
  it('need 4 hours awake and 2 hours of night, round the clock', () => {
    expect(timesFit('06:30', '22:30')).toBe(true);
    expect(timesFit('06:00', '10:00')).toBe(true);
    expect(timesFit('06:00', '09:59')).toBe(false);
    expect(timesFit('06:00', '04:00')).toBe(true);
    expect(timesFit('06:00', '04:01')).toBe(false);
    expect(timesFit('14:00', '04:00')).toBe(true);
    expect(timesFit('08:00', '08:00')).toBe(false);
  });

  it('reads and writes hours', () => {
    expect(hourOf('06:30')).toBe(6.5);
    expect(hhmmOf(6.5)).toBe('06:30');
    expect(hhmmOf(-0.5)).toBe('23:30');
    expect(hhmmOf(24)).toBe('00:00');
    expect(hoursFrom(22, 6)).toBe(8);
  });
});
