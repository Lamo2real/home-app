/** The 24-hour circle's sums (docs/DAYLIGHT.md "My day"): src/lib/day-circle.ts. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_CYCLE, timesFit } from '../src/lib/cycle';
import { arc, daySky, dragged, firstOff, HALF, minuteAt, moved, reach, ring, slice, spot, STEPS, stretches, turned, typed } from '../src/lib/day-circle';

const c = DEFAULT_CYCLE; // 06:30 to 22:30
const site = { lat: 59.33, lon: 18.07, northDeg: 0 };

describe('where a time stands', () => {
  it('midnight is at the bottom, six at the left, noon at the top, eighteen at the right', () => {
    const near = (h: number, x: number, y: number) => { const p = spot(h, 100); expect(p[0]).toBeCloseTo(x); expect(p[1]).toBeCloseTo(y); };
    near(0, HALF, HALF + 100); near(6, HALF - 100, HALF); near(12, HALF, HALF - 100); near(18, HALF + 100, HALF);
  });
  it('a point on the circle gives its minute back', () => {
    for (let m = 0; m < 1440; m += 35) { const [x, y] = spot(m / 60, 150); expect(minuteAt(x - HALF, y - HALF)).toBeCloseTo(m, 6); }
  });
  it('turns the short way, also over midnight', () => {
    expect(turned(1430, 10)).toBe(20);
    expect(turned(10, 1430)).toBe(-20);
  });
});

describe('moving a time', () => {
  it('goes in steps of five minutes, over midnight too', () => {
    expect(moved(c, 'morningAt', 7).morningAt).toBe('06:35');
    expect(moved({ ...c, offAt: '23:55' }, 'offAt', 10).offAt).toBe('00:05');
    expect(moved(c, 'offAt', 10)).toBe(c); // none set: nothing to move
  });
  it('stops where the day or the night would be too short, and never jumps over', () => {
    expect(moved(c, 'morningAt', 900).morningAt).toBe('18:30');
    expect(moved(c, 'morningAt', -900).morningAt).toBe('00:30');
    expect(moved(c, 'nightAt', 900).nightAt).toBe('04:30');
    expect(moved(c, 'nightAt', -1400).nightAt).toBe('10:30');
    for (let by = -2000; by <= 2000; by += 85) for (const h of ['morningAt', 'nightAt'] as const) {
      const m = moved(c, h, by);
      expect(timesFit(m.morningAt, m.nightAt), `${h} ${by}`).toBe(true);
    }
  });
  it('a typed time that does not fit goes to the nearest that does', () => {
    expect(typed(c, 'nightAt', 21 * 60).nightAt).toBe('21:00');
    expect(typed(c, 'nightAt', 9 * 60).nightAt).toBe('10:30');
    expect(typed(c, 'nightAt', 5 * 60).nightAt).toBe('04:30');
    expect(typed(c, 'offAt', 60).offAt).toBe('01:00');
    for (let m = 0; m < 1440; m += 15) for (const h of ['morningAt', 'nightAt'] as const) {
      const t = typed(c, h, m);
      expect(timesFit(t.morningAt, t.nightAt), `${h} ${m}`).toBe(true);
    }
  });
  it('a drag goes with the hand, waits at the end over the gap, and is there again past it', () => {
    let d = dragged(c, 'nightAt', 20 * 60 + 2);
    expect(d.nightAt).toBe('20:00');
    for (const h of [15, 10, 8, 6]) d = dragged(d, 'nightAt', h * 60); // the gap is 04:30 to 10:30
    expect(d.nightAt).toBe('10:30');
    expect(dragged(d, 'nightAt', 3 * 60).nightAt).toBe('03:00');
    expect(dragged({ ...c, offAt: '23:00' }, 'offAt', 1443).offAt).toBe('00:05');
  });
  it('the first off time is 23:00, or just into the night when that is still evening', () => {
    expect(firstOff(c)).toBe('23:00');
    expect(firstOff({ ...c, nightAt: '23:30' })).toBe('00:00');
    expect(firstOff({ ...c, nightAt: '01:00' })).toBe('01:30');
  });
});

describe('the ring', () => {
  const winter = daySky(site, new Date(2026, 11, 13));
  it('night is weak and warm, the middle of the day strong and cooler', () => {
    const steps = ring(c, winter);
    expect(steps).toHaveLength(STEPS);
    expect(steps[12]).toMatchObject({ brightness: 10, mirek: 454, part: 'night' });
    const noon = steps[Math.round(winter.noon * 6) % STEPS]!;
    expect(noon).toMatchObject({ part: 'day', brightness: 80, mirek: 233 });
    expect(reach(noon.brightness)).toBeGreaterThan(reach(10));
  });
  it('one lamp with its own light has its own ring', () => {
    const own = { ...c, lamps: { a: { night: { brightness: 40, mirek: 400 } } } };
    expect(ring(own, winter, 'a')[12]).toMatchObject({ brightness: 40, mirek: 400 });
    expect(ring(own, winter, 'b')[12]!.brightness).toBe(10);
  });
  it('the sun comes up before it goes down; with no place there are no times', () => {
    expect(turned(winter.sunrise! * 60, winter.noon * 60)).toBeGreaterThan(0);
    expect(turned(winter.noon * 60, winter.sunset! * 60)).toBeGreaterThan(0);
    const none = daySky(null, new Date(2026, 5, 1));
    expect([none.sunrise, none.sunset]).toEqual([null, null]);
    expect(none.dark).toHaveLength(STEPS);
  });
  it('the night is one stretch over midnight', () => {
    const night = stretches(ring(c, winter), 'night');
    expect(night).toHaveLength(1);
    expect(night[0]![0]).toBeGreaterThan(20);
    expect(night[0]![1]).toBeGreaterThan(24);
  });
  it('draws numbers only', () => {
    const steps = ring(c, winter);
    for (let i = 0; i < STEPS; i++) expect(slice(steps, i)).not.toMatch(/NaN|undefined/);
    expect(arc(0, 24, 100)).not.toMatch(/NaN/);
  });
});
