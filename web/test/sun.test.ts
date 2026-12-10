import { describe, expect, it } from 'vitest';
import type { SkyResponse } from '../../shared/contract';
import {
  BOUNCE,
  clearSkyDiffuse,
  clearSkyDirect,
  compassName,
  GLOW_TO_SKY,
  liveSky,
  sunDirectionInModel,
  sunPosition,
  sunTimes,
  SUN_FADE_DEG,
} from '../src/lib/sun';

// -------------------------------------------------------------------------------------------
// Independent reference: the Astronomical Almanac's low-precision solar formulas (sidereal-time
// route, not NOAA's equation-of-time route) plus Saemundsson's refraction. Good to ~0.01° in
// 1950–2050, written separately from src/lib/sun.ts so a slip in one shows up against the other.
// -------------------------------------------------------------------------------------------
const R = Math.PI / 180;
function reference(date: Date, lat: number, lon: number) {
  const n = date.getTime() / 86_400_000 + 2440587.5 - 2451545.0;
  const L = 280.46 + 0.9856474 * n;
  const g = (357.528 + 0.9856003 * n) * R;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * R;
  const eps = (23.439 - 0.0000004 * n) * R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const gmstDeg = 280.46061837 + 360.98564736629 * n;
  const ha = (gmstDeg + lon) * R - ra;
  const phi = lat * R;
  const sinAlt = Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha);
  const geo = Math.asin(sinAlt) / R;
  const y = -Math.cos(dec) * Math.sin(ha);
  const x = Math.sin(dec) * Math.cos(phi) - Math.cos(dec) * Math.sin(phi) * Math.cos(ha);
  const az = ((Math.atan2(y, x) / R) % 360 + 360) % 360;
  const refrArcmin = geo > -1 ? 1.02 / Math.tan((geo + 10.3 / (geo + 5.11)) * R) : 0;
  return { azimuthDeg: az, altitudeDeg: geo + refrArcmin / 60 };
}

const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

const STOCKHOLM = { lat: 59.33, lon: 18.07 };
const GOTHENBURG = { lat: 57.71, lon: 11.97 };

describe('sunPosition', () => {
  const cases: [string, string, { lat: number; lon: number }][] = [
    ['Stockholm, midsummer morning', '2026-06-21T10:00:00Z', STOCKHOLM],
    ['Stockholm, midwinter noon', '2026-12-21T11:00:00Z', STOCKHOLM],
    ['Stockholm, evening', '2026-06-21T18:30:00Z', STOCKHOLM],
    ['Gothenburg, equinox', '2026-03-20T11:15:00Z', GOTHENBURG],
    ['Gothenburg, winter afternoon', '2026-12-10T13:30:00Z', GOTHENBURG],
    ['Gothenburg, summer evening', '2026-07-15T17:45:00Z', GOTHENBURG],
    ['Sydney, summer', '2026-01-05T02:00:00Z', { lat: -33.87, lon: 151.21 }],
    ['Quito, near the zenith', '2026-03-20T17:00:00Z', { lat: -0.18, lon: -78.47 }],
    ['Anchorage, date line side', '2026-09-01T22:00:00Z', { lat: 61.22, lon: -149.9 }],
    ['Fiji, east of 180', '2026-04-01T23:30:00Z', { lat: -18.14, lon: 178.44 }],
  ];
  for (const [name, iso, { lat, lon }] of cases) {
    it(`agrees with the reference within 0.5° (${name})`, () => {
      const got = sunPosition(new Date(iso), lat, lon);
      const ref = reference(new Date(iso), lat, lon);
      expect(Math.abs(got.altitudeDeg - ref.altitudeDeg)).toBeLessThan(0.5);
      // Azimuth is ill-defined right at the zenith; elsewhere it must agree too.
      if (ref.altitudeDeg < 85) expect(angleDiff(got.azimuthDeg, ref.azimuthDeg)).toBeLessThan(0.5);
    });
  }

  it('is much tighter than 0.5° over a sweep of places and times (sun above 1°)', () => {
    let worstAlt = 0;
    let worstAz = 0;
    let checked = 0;
    for (const lat of [-66, -45, -20, 0, 20, 45, 57.71, 59.33, 66, 78]) {
      for (const lon of [-170, -90, -12, 0, 11.97, 18.07, 100, 179]) {
        for (let d = 0; d < 365; d += 23) {
          for (let h = 0; h < 24; h += 1.75) {
            const date = new Date(Date.UTC(2026, 0, 1 + d) + h * 3_600_000);
            const ref = reference(date, lat, lon);
            if (ref.altitudeDeg < 1 || ref.altitudeDeg > 85) continue;
            const got = sunPosition(date, lat, lon);
            worstAlt = Math.max(worstAlt, Math.abs(got.altitudeDeg - ref.altitudeDeg));
            worstAz = Math.max(worstAz, angleDiff(got.azimuthDeg, ref.azimuthDeg));
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(2000);
    expect(worstAlt).toBeLessThan(0.1);
    expect(worstAz).toBeLessThan(0.1);
  });

  it('matches what the sky in Stockholm looks like', () => {
    // Midsummer at 10:00 UTC (12:00 CEST): about 50 minutes before solar noon, high in the south-south-east.
    const summer = sunPosition(new Date('2026-06-21T10:00:00Z'), STOCKHOLM.lat, STOCKHOLM.lon);
    expect(summer.altitudeDeg).toBeGreaterThan(51);
    expect(summer.altitudeDeg).toBeLessThan(54.2); // max at noon: 90 - 59.33 + 23.44 = 54.11
    expect(summer.azimuthDeg).toBeGreaterThan(140);
    expect(summer.azimuthDeg).toBeLessThan(175);
    // Midwinter at 11:00 UTC (12:00 CET): about at its lowest noon, ~7° up, almost due south.
    const winter = sunPosition(new Date('2026-12-21T11:00:00Z'), STOCKHOLM.lat, STOCKHOLM.lon);
    expect(winter.altitudeDeg).toBeGreaterThan(6.5);
    expect(winter.altitudeDeg).toBeLessThan(7.5); // 90 - 59.33 - 23.44 = 7.23 + refraction
    expect(angleDiff(winter.azimuthDeg, 180)).toBeLessThan(5);
    // Midnight: below the horizon, to the north.
    const night = sunPosition(new Date('2026-12-21T23:00:00Z'), STOCKHOLM.lat, STOCKHOLM.lon);
    expect(night.altitudeDeg).toBeLessThan(-40);
    expect(compassName(night.azimuthDeg)).toBe('north');
  });

  it('peaks at solar noon, rising in the east and setting in the west', () => {
    const { lat, lon } = GOTHENBURG;
    const day = new Date('2026-04-15T12:00:00Z');
    const { solarNoon, sunrise, sunset } = sunTimes(day, lat, lon);
    const noon = sunPosition(solarNoon, lat, lon);
    expect(angleDiff(noon.azimuthDeg, 180)).toBeLessThan(0.2);
    for (const offsetMin of [-30, -5, 5, 30]) {
      expect(sunPosition(new Date(solarNoon.getTime() + offsetMin * 60_000), lat, lon).altitudeDeg).toBeLessThan(
        noon.altitudeDeg,
      );
    }
    expect(compassName(sunPosition(sunrise!, lat, lon).azimuthDeg)).toBe('east');
    expect(compassName(sunPosition(sunset!, lat, lon).azimuthDeg)).toBe('west');
  });

  it('puts the sun north at noon south of the tropics', () => {
    const { solarNoon } = sunTimes(new Date('2026-06-21T02:00:00Z'), -33.87, 151.21);
    expect(angleDiff(sunPosition(solarNoon, -33.87, 151.21).azimuthDeg, 0)).toBeLessThan(0.5);
  });

  it('always returns an azimuth in [0, 360) and a finite altitude, poles included', () => {
    for (const lat of [-90, -89.9, 0, 89.9, 90]) {
      for (const lon of [-180, 0, 180]) {
        const p = sunPosition(new Date('2026-06-21T06:00:00Z'), lat, lon);
        expect(p.azimuthDeg).toBeGreaterThanOrEqual(0);
        expect(p.azimuthDeg).toBeLessThan(360);
        expect(Number.isFinite(p.altitudeDeg)).toBe(true);
      }
    }
  });

  it('rejects invalid input', () => {
    expect(() => sunPosition(new Date('nope'), 59, 18)).toThrow(RangeError);
    expect(() => sunPosition(new Date(), 91, 18)).toThrow(RangeError);
    expect(() => sunPosition(new Date(), 59, 181)).toThrow(RangeError);
    expect(() => sunPosition(new Date(), NaN, 18)).toThrow(RangeError);
    expect(() => sunTimes(new Date(), 59, -200)).toThrow(RangeError);
  });
});

describe('sunTimes', () => {
  const minutes = (a: Date, iso: string) => Math.abs(a.getTime() - new Date(iso).getTime()) / 60_000;

  it('matches published Stockholm sunrise and sunset (within 2 minutes)', () => {
    // Published (timeanddate / SMHI): 21 Jun 2026 03:30 / 22:08 CEST; 21 Dec 2026 08:43 / 14:48 CET.
    const june = sunTimes(new Date('2026-06-21T10:00:00Z'), STOCKHOLM.lat, STOCKHOLM.lon);
    expect(minutes(june.sunrise!, '2026-06-21T01:30:30Z')).toBeLessThan(2);
    expect(minutes(june.sunset!, '2026-06-21T20:08:00Z')).toBeLessThan(2);
    const dec = sunTimes(new Date('2026-12-21T11:00:00Z'), STOCKHOLM.lat, STOCKHOLM.lon);
    expect(minutes(dec.sunrise!, '2026-12-21T07:43:30Z')).toBeLessThan(2);
    expect(minutes(dec.sunset!, '2026-12-21T13:48:30Z')).toBeLessThan(2);
  });

  it('puts the sun on the horizon (-0.833° geometric, ~0° apparent) at sunrise and sunset', () => {
    for (const { lat, lon } of [STOCKHOLM, GOTHENBURG, { lat: -33.87, lon: 151.21 }, { lat: 40.7, lon: -74 }]) {
      for (const iso of ['2026-02-10T12:00:00Z', '2026-06-21T12:00:00Z', '2026-12-10T12:00:00Z']) {
        const t = sunTimes(new Date(iso), lat, lon);
        for (const event of [t.sunrise!, t.sunset!]) {
          // Reference altitude at the event: upper limb on the horizon, i.e. apparent centre ≈ -0.27°.
          const alt = reference(event, lat, lon).altitudeDeg;
          expect(alt).toBeGreaterThan(-0.6);
          expect(alt).toBeLessThan(0.1);
        }
        expect(t.sunrise!.getTime()).toBeLessThan(t.solarNoon.getTime());
        expect(t.solarNoon.getTime()).toBeLessThan(t.sunset!.getTime());
      }
    }
  });

  it('gives Gothenburg a longer winter day than Stockholm and a later noon', () => {
    const day = new Date('2026-12-21T12:00:00Z');
    const g = sunTimes(day, GOTHENBURG.lat, GOTHENBURG.lon);
    const s = sunTimes(day, STOCKHOLM.lat, STOCKHOLM.lon);
    const len = (t: typeof g) => t.sunset!.getTime() - t.sunrise!.getTime();
    expect(len(g)).toBeGreaterThan(len(s));
    // 6.1° of longitude ≈ 24.4 minutes.
    expect((g.solarNoon.getTime() - s.solarNoon.getTime()) / 60_000).toBeCloseTo(24.4, 0);
  });

  it('returns the solar day containing the instant, even near UTC midnight', () => {
    // 23:30 UTC in Stockholm is already 00:42 local mean solar time on the next day.
    const t = sunTimes(new Date('2026-06-20T23:30:00Z'), STOCKHOLM.lat, STOCKHOLM.lon);
    expect(t.solarNoon.toISOString().slice(0, 10)).toBe('2026-06-21');
    // Far west: 03:00 UTC is still the previous evening in Hawaii.
    const h = sunTimes(new Date('2026-06-21T03:00:00Z'), 21.3, -157.86);
    expect(h.solarNoon.toISOString().slice(0, 13)).toBe('2026-06-20T22');
    // Any instant in the day maps to the same noon.
    const a = sunTimes(new Date('2026-03-01T00:00:00Z'), 0, 0).solarNoon.getTime();
    const b = sunTimes(new Date('2026-03-01T23:59:00Z'), 0, 0).solarNoon.getTime();
    expect(a).toBe(b);
    // Solar noon lands within 20 minutes of mean noon everywhere (equation of time < 17 min).
    for (const lon of [-179.9, -90, 0, 90, 179.9]) {
      const noon = sunTimes(new Date('2026-11-03T12:00:00Z'), 10, lon).solarNoon;
      const solarClock = (noon.getUTCHours() * 60 + noon.getUTCMinutes() + lon * 4 + 1440 * 2) % 1440;
      expect(Math.abs(solarClock - 720)).toBeLessThan(20);
    }
  });

  it('returns null sunrise and sunset in polar night and midnight sun', () => {
    const tromso = { lat: 69.65, lon: 18.96 };
    const summer = sunTimes(new Date('2026-06-21T12:00:00Z'), tromso.lat, tromso.lon);
    expect(summer.sunrise).toBeNull();
    expect(summer.sunset).toBeNull();
    expect(sunPosition(summer.solarNoon, tromso.lat, tromso.lon).altitudeDeg).toBeGreaterThan(40);
    const winter = sunTimes(new Date('2026-12-21T12:00:00Z'), tromso.lat, tromso.lon);
    expect(winter.sunrise).toBeNull();
    expect(winter.sunset).toBeNull();
    expect(winter.solarNoon).toBeInstanceOf(Date);
    // South pole is the other way round.
    expect(sunTimes(new Date('2026-12-21T12:00:00Z'), -89, 0).sunrise).toBeNull();
    // Stockholm never gets either.
    expect(sunTimes(new Date('2026-06-21T12:00:00Z'), STOCKHOLM.lat, STOCKHOLM.lon).sunrise).not.toBeNull();
  });
});

describe('compassName', () => {
  it('names the 8 points with 45° sectors centred on each', () => {
    expect(compassName(0)).toBe('north');
    expect(compassName(22.4)).toBe('north');
    expect(compassName(22.6)).toBe('north-east');
    expect(compassName(45)).toBe('north-east');
    expect(compassName(90)).toBe('east');
    expect(compassName(135)).toBe('south-east');
    expect(compassName(180)).toBe('south');
    expect(compassName(225)).toBe('south-west');
    expect(compassName(270)).toBe('west');
    expect(compassName(315)).toBe('north-west');
    expect(compassName(337.4)).toBe('north-west');
    expect(compassName(337.6)).toBe('north');
    expect(compassName(359.9)).toBe('north');
  });
  it('wraps any angle', () => {
    expect(compassName(360)).toBe('north');
    expect(compassName(-90)).toBe('west');
    expect(compassName(720 + 180)).toBe('south');
    expect(compassName(NaN)).toBe('north');
  });
});

describe('sunDirectionInModel', () => {
  const close = (v: number[], e: number[]) => v.forEach((x, i) => expect(x).toBeCloseTo(e[i]!, 9));

  it('with north up the plan: north is -z, east +x, south +z, west -x', () => {
    close(sunDirectionInModel(0, 0, 0), [0, 0, -1]);
    close(sunDirectionInModel(90, 0, 0), [1, 0, 0]);
    close(sunDirectionInModel(180, 0, 0), [0, 0, 1]);
    close(sunDirectionInModel(270, 0, 0), [-1, 0, 0]);
  });

  it('turns with northDeg clockwise from plan up', () => {
    // North is plan-right (+x): the northern sun is at +x, the southern at -x, east at +z.
    close(sunDirectionInModel(0, 0, 90), [1, 0, 0]);
    close(sunDirectionInModel(180, 0, 90), [-1, 0, 0]);
    close(sunDirectionInModel(90, 0, 90), [0, 0, 1]);
    // North is plan-down (+z).
    close(sunDirectionInModel(0, 0, 180), [0, 0, 1]);
    // North 30° clockwise from up: a sun due north points 30° right of -z.
    close(sunDirectionInModel(0, 0, 30), [Math.sin(30 * R), 0, -Math.cos(30 * R)]);
    // northDeg wraps.
    close(sunDirectionInModel(45, 20, -90), sunDirectionInModel(45, 20, 270));
  });

  it('tilts up with altitude and stays a unit vector', () => {
    close(sunDirectionInModel(123, 90, 17), [0, 1, 0]);
    close(sunDirectionInModel(180, 30, 0), [0, 0.5, Math.cos(30 * R)]);
    expect(sunDirectionInModel(0, -10, 0)[1]).toBeLessThan(0);
    for (let i = 0; i < 50; i++) {
      const [x, y, z] = sunDirectionInModel(i * 37, i * 3.7 - 90, i * 11);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 12);
    }
  });

  it('is right-handed: seen from above with -z up, east is to the right of north', () => {
    const n = sunDirectionInModel(0, 0, 0);
    const e = sunDirectionInModel(90, 0, 0);
    // Turning clockwise seen from +y means (n × e) points down (-y).
    const crossY = n[2] * e[0] - n[0] * e[2];
    expect(crossY).toBeLessThan(0);
  });
});

describe('clear-sky radiation estimates', () => {
  it('is zero below the horizon and grows with altitude', () => {
    expect(clearSkyDirect(-5)).toBe(0);
    expect(clearSkyDirect(0)).toBe(0);
    expect(clearSkyDiffuse(-1)).toBe(0);
    let prev = 0;
    for (let a = 1; a <= 90; a += 1) {
      const d = clearSkyDirect(a);
      expect(d).toBeGreaterThan(prev);
      prev = d;
    }
    // Typical clear-sky direct on a horizontal plane: ~750–900 W/m² with the sun overhead.
    expect(clearSkyDirect(90)).toBeGreaterThan(750);
    expect(clearSkyDirect(90)).toBeLessThan(1000);
    expect(clearSkyDirect(7)).toBeLessThan(80);
  });
});

describe('liveSky', () => {
  const sky = (over: Partial<SkyResponse> = {}): SkyResponse => ({
    cloudCover: 0,
    directRadiation: 0,
    diffuseRadiation: 0,
    isDay: true,
    condition: 'clear',
    fetchedAt: '2026-12-10T12:00:00Z',
    stale: false,
    ...over,
  });
  const hex = /^#[0-9a-f]{6}$/;
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
  const warmth = (h: string) => rgb(h)[0] - rgb(h)[2];
  const saturation = (h: string) => Math.max(...rgb(h)) - Math.min(...rgb(h));

  it('returns well-formed values across all altitudes and skies', () => {
    const skies = [null, sky(), sky({ cloudCover: 100, condition: 'overcast', diffuseRadiation: 150 }), sky({ cloudCover: 40, directRadiation: 300, diffuseRadiation: 90, condition: 'partly_cloudy' })];
    for (const s of skies) {
      for (let alt = -90; alt <= 90; alt += 2.5) {
        const m = liveSky(alt, s);
        expect(m.sunColor).toMatch(hex);
        expect(m.hemiSky).toMatch(hex);
        expect(m.hemiGround).toMatch(hex);
        for (const v of [m.sunIntensity, m.hemiIntensity, m.exposure, m.lampGain, m.shadowSoftness]) {
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
        }
        expect(m.sunIntensity).toBeLessThan(3.5);
        expect(m.hemiIntensity).toBeLessThan(2);
        expect(m.exposure).toBeGreaterThan(0.9);
        expect(m.exposure).toBeLessThan(1.4);
        expect(m.lampGain).toBeLessThanOrEqual(1);
        expect(m.shadowSoftness).toBeLessThanOrEqual(1);
      }
    }
  });

  it('matches the fixed night and day moods at the ends', () => {
    const night = liveSky(-30, null);
    // The night mood's moonlight is soft light in Live: no directional light, no window patches.
    expect(night).toMatchObject({ sunColor: '#8ea2d6', sunIntensity: 0, lampGain: 1, shadowSoftness: 1 });
    expect(night.hemiIntensity).toBeCloseTo(0.16 * (1 + GLOW_TO_SKY), 3);
    const noon = liveSky(55, null);
    expect(noon.sunIntensity).toBeCloseTo(2.85, 2);
    expect(noon.lampGain).toBeCloseTo(0.55, 2);
    expect(noon.shadowSoftness).toBe(0);
  });

  it('blends smoothly: no jumps between nearby altitudes', () => {
    for (const s of [null, sky({ cloudCover: 60, directRadiation: 200, diffuseRadiation: 120, condition: 'partly_cloudy' })]) {
      let prev = liveSky(-20, s);
      for (let alt = -19.9; alt <= 60; alt += 0.1) {
        const m = liveSky(alt, s);
        expect(Math.abs(m.sunIntensity - prev.sunIntensity)).toBeLessThan(0.06);
        expect(Math.abs(m.hemiIntensity - prev.hemiIntensity)).toBeLessThan(0.035); // twilight glow folds in steeply, still no pop
        expect(Math.abs(m.exposure - prev.exposure)).toBeLessThan(0.01);
        expect(Math.abs(m.shadowSoftness - prev.shadowSoftness)).toBeLessThan(0.06);
        const [a, b] = [rgb(m.sunColor), rgb(prev.sunColor)];
        expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThan(12);
        prev = m;
      }
    }
  });

  it('brightens monotonically from night to day under a clear sky', () => {
    let prev = liveSky(-20, null).sunIntensity;
    for (let alt = -19; alt <= 60; alt += 1) {
      const i = liveSky(alt, null).sunIntensity;
      expect(i).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = i;
    }
  });

  it('goes through a blue hour, then a warm low sun, then a neutral high sun', () => {
    const blue = liveSky(-6, null);
    expect(rgb(blue.hemiSky)[2]).toBeGreaterThan(rgb(blue.hemiSky)[0]); // bluish sky
    const golden = liveSky(3, null);
    expect(warmth(golden.sunColor)).toBeGreaterThan(100);
    const high = liveSky(50, null);
    expect(warmth(golden.sunColor)).toBeGreaterThan(warmth(high.sunColor) + 40);
    expect(golden.sunIntensity).toBeLessThan(high.sunIntensity);
    expect(blue.lampGain).toBeGreaterThan(high.lampGain);
  });

  it('casts no hard shadows while the sun is below the horizon', () => {
    for (const alt of [-20, -6, -3, -1.5, -1]) expect(liveSky(alt, null).shadowSoftness).toBe(1);
    expect(liveSky(2, null).shadowSoftness).toBe(0);
  });

  it('cloud lifts the sky light, more with more measured diffuse light, but never past a clear sun', () => {
    const clear = liveSky(40, null);
    const noSun = liveSky(40, sky({ cloudCover: 0, condition: 'clear', directRadiation: 0, diffuseRadiation: clearSkyDiffuse(40) }));
    const dull = liveSky(40, sky({ cloudCover: 100, condition: 'overcast', diffuseRadiation: 60 }));
    const bright = liveSky(40, sky({ cloudCover: 100, condition: 'overcast', diffuseRadiation: 250 }));
    // The sky's own light under cloud is above a sunless clear sky's, and follows the diffuse light...
    expect(dull.hemiIntensity).toBeGreaterThanOrEqual(noSun.hemiIntensity);
    expect(bright.hemiIntensity).toBeGreaterThan(dull.hemiIntensity);
    // ...but the clear sun's bounce keeps the sunny room the brighter one.
    expect(bright.hemiIntensity).toBeLessThan(clear.hemiIntensity);
  });

  it('a sunny room has more soft fill than an overcast one, and patches that read clearly', () => {
    // Stockholm, midsummer 13:00 (sun ~54°): the e2e review skies.
    const CLEAR = sky({ cloudCover: 4, directRadiation: 655, diffuseRadiation: 105 });
    const OVERCAST = sky({ cloudCover: 100, directRadiation: 6, diffuseRadiation: 160, condition: 'overcast' });
    for (const alt of [54, 30, 15, 8]) {
      const c = liveSky(alt, CLEAR);
      const o = liveSky(alt, OVERCAST);
      expect(c.hemiIntensity).toBeGreaterThan(o.hemiIntensity);
      expect(c.exposure).toBeLessThanOrEqual(o.exposure);
    }
    const c = liveSky(54, CLEAR);
    // A floor patch (sun x sin(alt) on top of the fill) is well over twice as bright as the shade.
    const patch = c.sunIntensity * Math.sin((54 * Math.PI) / 180) + c.hemiIntensity;
    expect(patch / c.hemiIntensity).toBeGreaterThan(2.2);
    // The bounce is the sun's light coming back off the floor: it scales with the sun let in.
    const noBounce = liveSky(54, sky({ cloudCover: 4, directRadiation: 0, diffuseRadiation: 105 }));
    expect(c.hemiIntensity - noBounce.hemiIntensity).toBeCloseTo(BOUNCE * c.sunIntensity, 1);
  });

  it('holds the measurement against the clear sky of its own time (a rising sun is not haze)', () => {
    // A clear summer morning: the reading was taken 20 minutes ago at ~6.7°, the sun is at 10° now.
    const reading = sky({ cloudCover: 0, directRadiation: clearSkyDirect(6.7), diffuseRadiation: clearSkyDiffuse(6.7) });
    const now = liveSky(10, reading, { readingAltitudeDeg: 6.7 });
    expect(now.sunIntensity).toBeCloseTo(liveSky(10, null).sunIntensity, 2);
    // Against the clear sky now, the same reading looks like half the sun.
    const naive = liveSky(10, reading);
    expect(naive.sunIntensity).toBeLessThan(now.sunIntensity * 0.75);
    // A missing or broken reading altitude falls back to the current one.
    expect(liveSky(10, reading, { readingAltitudeDeg: NaN })).toEqual(naive);
  });

  it('the sun fades out over the last degrees: no directional light at or below the horizon', () => {
    for (const s of [null, sky({ cloudCover: 30, directRadiation: 0, diffuseRadiation: 0, condition: 'partly_cloudy' })]) {
      for (const alt of [-30, -6, -2, -0.3, 0]) expect(liveSky(alt, s).sunIntensity).toBe(0);
      expect(liveSky(SUN_FADE_DEG / 2, s).sunIntensity).toBeGreaterThan(0);
      expect(liveSky(SUN_FADE_DEG / 2, s).sunIntensity).toBeLessThan(liveSky(SUN_FADE_DEG + 1, s).sunIntensity);
    }
    // The light the moods give below the horizon is kept, as soft light: twilight is not darker.
    expect(liveSky(-3, null).hemiIntensity).toBeGreaterThan(0.42);
  });

  it('treats a missing sky as clear', () => {
    const clear = sky({ cloudCover: 0, condition: 'clear', directRadiation: clearSkyDirect(35), diffuseRadiation: clearSkyDiffuse(35) });
    const a = liveSky(35, null);
    const b = liveSky(35, clear);
    expect(b.sunIntensity).toBeCloseTo(a.sunIntensity, 2);
    expect(b.hemiIntensity).toBeCloseTo(a.hemiIntensity, 2);
    expect(b.shadowSoftness).toBeCloseTo(a.shadowSoftness, 2);
  });

  it('follows measured direct radiation when the sun is well up', () => {
    const clear = clearSkyDirect(40);
    const full = liveSky(40, sky({ directRadiation: clear }));
    const half = liveSky(40, sky({ directRadiation: clear / 2, cloudCover: 50, condition: 'partly_cloudy' }));
    const none = liveSky(40, sky({ directRadiation: 0, cloudCover: 30, condition: 'partly_cloudy' }));
    expect(half.sunIntensity).toBeCloseTo(full.sunIntensity / 2, 1);
    expect(none.sunIntensity).toBeLessThan(0.05);
    expect(none.shadowSoftness).toBeGreaterThan(0.95);
    // Never more than slightly above clear sky, whatever the API says.
    expect(liveSky(40, sky({ directRadiation: 5000 })).sunIntensity).toBeLessThan(full.sunIntensity * 1.2);
    // Negative or missing numbers do not break it.
    expect(liveSky(40, sky({ directRadiation: -10 })).sunIntensity).toBe(0);
    expect(Number.isFinite(liveSky(40, sky({ directRadiation: NaN, cloudCover: 0 })).sunIntensity)).toBe(true);
    expect(liveSky(40, sky({ directRadiation: NaN, cloudCover: 0 })).sunIntensity).toBeCloseTo(full.sunIntensity, 1);
  });

  it('fully overcast: no hard shadows, dim and neutral sun, brighter greyer sky light, lamps up', () => {
    const clear = liveSky(30, null);
    const overcast = liveSky(30, sky({ cloudCover: 100, condition: 'overcast', directRadiation: 5, diffuseRadiation: 180 }));
    expect(overcast.shadowSoftness).toBeGreaterThan(0.95);
    expect(overcast.sunIntensity).toBeLessThan(clear.sunIntensity * 0.1);
    // Less soft light than a clear day (no sun to bounce in), and no brighter exposure to fake it.
    expect(overcast.hemiIntensity).toBeLessThan(clear.hemiIntensity);
    expect(overcast.hemiIntensity).toBeGreaterThan(clear.hemiIntensity * 0.7);
    expect(saturation(overcast.hemiSky)).toBeLessThan(saturation(clear.hemiSky));
    expect(saturation(overcast.sunColor)).toBeLessThan(saturation(clear.sunColor));
    expect(overcast.lampGain).toBeGreaterThan(clear.lampGain);
    expect(overcast.exposure).toBe(clear.exposure);
  });

  it('near the horizon trusts cloud cover over noisy radiation ratios', () => {
    // At 1° the clear-sky direct is a few W/m²; 0 W/m² measured on a clear day must not kill the sunset.
    const clearDay = liveSky(1, sky({ cloudCover: 0, directRadiation: 0, condition: 'clear' }));
    expect(clearDay.sunIntensity).toBeCloseTo(liveSky(1, null).sunIntensity, 2);
    const cloudy = liveSky(1, sky({ cloudCover: 100, directRadiation: 0, condition: 'overcast' }));
    expect(cloudy.sunIntensity).toBeLessThan(clearDay.sunIntensity * 0.2);
  });

  it('weather conditions cap the sun when only cloud cover is there to judge by', () => {
    const low = liveSky(1, sky({ cloudCover: 10, condition: 'fog' }));
    expect(low.sunIntensity).toBeLessThan(liveSky(1, null).sunIntensity * 0.3);
  });

  it('more cloud never means a harder shadow', () => {
    let prev = -1;
    for (let c = 0; c <= 100; c += 5) {
      const s = liveSky(25, sky({ cloudCover: c, condition: 'partly_cloudy', directRadiation: clearSkyDirect(25) * (1 - c / 100) })).shadowSoftness;
      expect(s).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = s;
    }
  });

  it('clouds at night dim the moon-and-sky fill a little but do not touch lamps', () => {
    const clear = liveSky(-20, null);
    const cloudy = liveSky(-20, sky({ cloudCover: 100, condition: 'overcast', isDay: false }));
    expect(cloudy.hemiIntensity).toBeLessThan(clear.hemiIntensity);
    expect(cloudy.hemiIntensity).toBeGreaterThan(clear.hemiIntensity * 0.4);
    expect(cloudy.lampGain).toBe(clear.lampGain);
    expect(cloudy.exposure).toBe(clear.exposure);
  });

  it('survives a non-finite altitude', () => {
    expect(liveSky(NaN, null)).toEqual(liveSky(-90, null));
  });
});
