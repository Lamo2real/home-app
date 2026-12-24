import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeLayout, Site, SkyResponse } from '../../shared/contract';
import demoLayout from '../src/engine/demo-layout.json';
import { clearSkyDiffuse, clearSkyDirect, liveSky, sunDirectionInModel, sunPosition, sunTimes } from '../src/lib/sun';
import { DEMO_SITE, demoHomeLayout, demoSky, DemoProvider } from '../src/providers/demo';
import { HueApiProvider } from '../src/providers/hue-api';
import { ProviderError } from '../src/providers/types';
import {
  clock,
  conditionLabel, describeSun, DIRECT_SUN_MIN, hasDirectSun, liveView, readingAltitude, READING_MAX_AGE_MS, SKY_REFRESH_MS, SUN_STEP_MS,
} from '../src/state/live';
import {
  cleanSite, cleanSky, liveActive, liveSelected, readSkyPref, rebaseLayout, SKY_PREF_KEY, SKY_RETRY_MS, skyKey, Store, withCleanSite,
} from '../src/state/store';
import { FakeHue, deferred, memoryStorage } from './fake-provider';
import { storedDemo } from './helpers';

const STOCKHOLM: Site = { lat: 59.3293, lon: 18.0686, northDeg: 180 };
const sky = (over: Partial<SkyResponse> = {}): SkyResponse => ({
  cloudCover: 5, directRadiation: 650, diffuseRadiation: 100, isDay: true, condition: 'clear',
  fetchedAt: '2026-06-21T10:55:00Z', stale: false, ...over,
});
const MIDDAY = new Date('2026-06-21T11:00:00Z');
const NIGHT = new Date('2026-12-10T21:00:00Z');
const opts = { locale: 'en-GB', timeZone: 'Europe/Stockholm' };

// ---------------------------------------------------------------------------------------------

describe('liveView: what the readout says and what the engine gets', () => {
  it('clear midday: sunny, how high and where, the measured W/m²', () => {
    const v = liveView(STOCKHOLM, sky(), MIDDAY, opts);
    expect(v.up).toBe(true);
    expect(v.direct).toBe(true);
    expect(v.summary).toMatch(/^Sunny · sun 5\d° high in the south · 650 W\/m²$/);
    expect(v.mood).toBe('afternoon');
    // The engine's direction is the real sun, in the model's frame (north is plan down here).
    const p = sunPosition(MIDDAY, STOCKHOLM.lat, STOCKHOLM.lon);
    expect(v.engine.direction).toEqual(sunDirectionInModel(p.azimuthDeg, p.altitudeDeg, 180));
    expect(v.engine.direction[1]).toBeGreaterThan(0.75);
    expect(v.engine.direction[2]).toBeLessThan(0); // the south sun shines from plan up (-z)
    expect(v.engine.shadowSoftness).toBeLessThan(0.2);
    expect(v.engine.sunIntensity).toBeGreaterThan(2);
  });

  it('overcast midday: no direct sun, soft shadows, a weak sun', () => {
    const v = liveView(STOCKHOLM, sky({ cloudCover: 100, directRadiation: 6, diffuseRadiation: 160, condition: 'overcast' }), MIDDAY, opts);
    expect(v.direct).toBe(false);
    expect(v.summary).toBe('Overcast · no direct sun');
    expect(v.engine.shadowSoftness).toBeGreaterThan(0.8);
    expect(v.engine.sunIntensity).toBeLessThan(0.4);
  });

  it('night: below the horizon, with the sunset of the day and the next sunrise', () => {
    const v = liveView(STOCKHOLM, sky({ cloudCover: 30, directRadiation: 0, diffuseRadiation: 0, isDay: false, condition: 'partly_cloudy' }), NIGHT, opts);
    expect(v.up).toBe(false);
    expect(v.direct).toBe(false);
    expect(v.mood).toBe('night');
    // After dusk: the sunset that was, then the next sunrise.
    expect(v.summary).toMatch(/^Sun below the horizon · set 14:4\d \/ rises 08:\d\d$/);
    // The narrow screen's line: fewer words, the next sunrise.
    expect(v.short).toMatch(/^Sun down · up 08:\d\d$/);
    expect(v.sunrise!.getTime()).toBeGreaterThan(NIGHT.getTime());
    expect(v.sunrise!.getTime() - NIGHT.getTime()).toBeLessThan(12 * 3600_000);
    // The engine gets the real sun, under the floor: sun and shadows off; the night is soft light.
    expect(v.engine.direction[1]).toBeLessThan(0);
    expect(v.engine.sunIntensity).toBe(0);
    expect(v.engine.hemiIntensity).toBeGreaterThan(0.1);
  });

  it('before dawn: the sunrise first, then the sunset to come', () => {
    const v = liveView(STOCKHOLM, null, new Date('2026-12-10T04:00:00Z'), opts); // 05:00 local
    expect(v.up).toBe(false);
    expect(v.summary).toMatch(/^Sun below the horizon · rises 08:\d\d \/ sets 14:4\d$/);
    // Shortly after midnight the next solar day is already the one shown.
    const night = liveView(STOCKHOLM, null, new Date('2026-12-10T00:30:00Z'), opts);
    expect(night.summary).toMatch(/^Sun below the horizon · rises 08:\d\d \/ sets 14:4\d$/);
  });

  it('never lights the home from below the horizon, and nothing jumps when the sun crosses it', () => {
    // Stockholm, 10 Dec, the south-facing demo home (north is plan down): twilight sun in the south-east.
    const site = { ...STOCKHOLM };
    const day = new Date('2026-12-10T00:00:00Z').getTime();
    const s = sky({ cloudCover: 10, directRadiation: 0, diffuseRadiation: 0, fetchedAt: '2026-12-10T00:00:00Z' });
    let prev: ReturnType<typeof liveView> | null = null;
    for (let m = 0; m < 24 * 60; m += 0.5) {
      const now = new Date(day + m * 60_000);
      const v = liveView(site, null, now, opts);
      const w = liveView(site, s, now, opts);
      for (const x of [v, w]) {
        if (x.sun.altitudeDeg < 0) {
          expect(x.engine.direction[1]).toBeLessThanOrEqual(0);
          expect(x.engine.sunIntensity).toBe(0);
        }
        expect(x.engine.direction.every(Number.isFinite)).toBe(true);
      }
      if (prev) {
        // One 30 s step: the light changes by a hair, never a pop (the old twilight jump was 0.4+).
        expect(Math.abs(v.engine.sunIntensity - prev.engine.sunIntensity)).toBeLessThan(0.02);
        expect(Math.abs(v.engine.hemiIntensity - prev.engine.hemiIntensity)).toBeLessThan(0.02);
      }
      prev = v;
    }
    // At 07:00Z (1.5 h before sunrise, sun ~4° down in the south-east) there is no sun patch.
    const preDawn = liveView(site, null, new Date('2026-12-10T07:00:00Z'), opts);
    expect(preDawn.sun.altitudeDeg).toBeLessThan(-2);
    expect(preDawn.engine.sunIntensity).toBe(0);
    // Across the horizon itself: continuous within rounding.
    const a = liveSky(0.005, null);
    const b = liveSky(-0.005, null);
    expect(Math.abs(a.sunIntensity - b.sunIntensity)).toBeLessThan(0.005);
    expect(Math.abs(a.hemiIntensity - b.hemiIntensity)).toBeLessThan(0.005);
  });

  it('the readout agrees with the sunrise and sunset it shows', () => {
    const { sunset, sunrise } = sunTimes(new Date('2026-12-10T12:00:00Z'), STOCKHOLM.lat, STOCKHOLM.lon);
    const at = (ms: number) => liveView(STOCKHOLM, sky({ cloudCover: 0, directRadiation: 0, diffuseRadiation: 5 }), new Date(ms), opts);
    const before = at(sunset!.getTime() - 60_000);
    expect(before.up).toBe(true);
    expect(before.summary).toMatch(/^Sunny · sun on the horizon in the south-west$/);
    expect(before.summary).not.toMatch(/0° high/);
    const atSet = at(sunset!.getTime());
    expect(atSet.up).toBe(false);
    expect(atSet.summary).toMatch(/^Sun below the horizon · set 14:4\d \/ rises 08:\d\d$/);
    const after = at(sunset!.getTime() + 60_000);
    expect(after.up).toBe(false);
    expect(after.summary).toBe(atSet.summary);
    // Sunrise likewise: one minute before it is still the night line, at it the sun is up.
    expect(at(sunrise!.getTime() - 60_000).summary).toMatch(/^Sun below the horizon · rises 08:\d\d/);
    expect(at(sunrise!.getTime()).up).toBe(true);
    // A centre a third of a degree up is never "0° high".
    const low = liveView(STOCKHOLM, null, new Date('2026-12-10T13:40:00Z'), opts);
    expect(low.sun.altitudeDeg).toBeGreaterThan(0);
    expect(low.sun.altitudeDeg).toBeLessThan(0.5);
    expect(low.summary).toBe('Sun on the horizon in the south-west');
  });

  it('on a phone the line is short and plain: no numbers, no compass', () => {
    const v = liveView(STOCKHOLM, sky({ condition: 'clear', cloudCover: 2, directRadiation: 600 }), MIDDAY, opts);
    expect(v.short).toBe('Sunny · sun high up');
    expect(liveView(STOCKHOLM, null, new Date('2026-12-10T11:00:00Z'), opts).short).toBe('Sun low');
  });

  it('a clear sky with no measured beam is "Clear", never "Sunny · no direct sun"', () => {
    const v = liveView(STOCKHOLM, sky({ condition: 'clear', cloudCover: 2, directRadiation: 5 }), MIDDAY, opts);
    expect(v.sun.altitudeDeg).toBeGreaterThan(40);
    expect(v.direct).toBe(false);
    expect(v.summary).toBe('Clear · no direct sun');
  });

  it('compares the weather with the sun at the time it was measured', () => {
    // A clear midsummer morning: the reading is 20 minutes old and was taken with the sun lower.
    const now = new Date('2026-06-21T03:20:00Z');
    const then = new Date(now.getTime() - 20 * 60_000);
    const altThen = sunPosition(then, STOCKHOLM.lat, STOCKHOLM.lon).altitudeDeg;
    const altNow = sunPosition(now, STOCKHOLM.lat, STOCKHOLM.lon).altitudeDeg;
    expect(altNow - altThen).toBeGreaterThan(1.5);
    const reading = sky({ cloudCover: 0, directRadiation: clearSkyDirect(altThen), diffuseRadiation: clearSkyDiffuse(altThen), fetchedAt: then.toISOString() });
    expect(readingAltitude(reading, STOCKHOLM, now)).toBeCloseTo(altThen, 6);
    const v = liveView(STOCKHOLM, reading, now, opts);
    expect(v.engine.sunIntensity).toBeCloseTo(liveView(STOCKHOLM, null, now, opts).engine.sunIntensity, 2);
    expect(v.direct).toBe(true);
    // A reading from the future counts as now; one too old to say anything is held against now.
    expect(readingAltitude({ ...reading, fetchedAt: new Date(now.getTime() + 60_000).toISOString() }, STOCKHOLM, now)).toBeCloseTo(altNow, 6);
    expect(readingAltitude({ ...reading, fetchedAt: new Date(now.getTime() - READING_MAX_AGE_MS - 1).toISOString() }, STOCKHOLM, now)).toBeUndefined();
    expect(readingAltitude({ ...reading, fetchedAt: 'yesterday' }, STOCKHOLM, now)).toBeUndefined();
    expect(readingAltitude(null, STOCKHOLM, now)).toBeUndefined();
  });

  it('a site from the server without a usable north never gives NaN', () => {
    const broken = { lat: 59.3293, lon: 18.0686 } as unknown as Site;
    const layout = withCleanSite({ ...(demoLayout as unknown as HomeLayout), site: broken });
    expect(layout.site).toBeUndefined();
    const fine = withCleanSite({ ...(demoLayout as unknown as HomeLayout), site: { lat: 59.3293, lon: 18.0686, northDeg: -90, address: 'Main st 1' } as unknown as Site });
    expect(fine.site).toEqual({ lat: 59.3293, lon: 18.0686, northDeg: 270 });
    expect(cleanSite({ lat: 95, lon: 0, northDeg: 0 })).toBeUndefined();
    expect(cleanSite({ lat: 0, lon: 0, northDeg: Number.NaN })).toBeUndefined();
    expect(cleanSite([1, 2])).toBeUndefined();
    expect(cleanSite(null)).toBeUndefined();
    // Even handed a broken site directly, liveView stays finite (north 0).
    const v = liveView(broken, sky(), MIDDAY, opts);
    expect(v.engine.direction.every(Number.isFinite)).toBe(true);
    expect(v.engine.direction).toEqual(liveView({ ...broken, northDeg: 0 }, sky(), MIDDAY, opts).engine.direction);
  });

  it('before sunrise the next sunrise is today, after sunset it is tomorrow', () => {
    const early = new Date('2026-12-10T05:00:00Z'); // 06:00 local
    const v = liveView(STOCKHOLM, null, early, opts);
    expect(v.sunrise!.toISOString().slice(0, 10)).toBe('2026-12-10');
    const late = liveView(STOCKHOLM, null, NIGHT, opts);
    expect(late.sunrise!.toISOString().slice(0, 10)).toBe('2026-12-11');
  });

  it('no weather yet: says nothing about the weather, assumes a clear sky', () => {
    const v = liveView(STOCKHOLM, null, MIDDAY, opts);
    expect(v.summary).toMatch(/^Sun 5\d° high in the south$/);
    expect(v.direct).toBe(true);
  });

  it('a low sun leaves out a W/m² too small to mean anything', () => {
    // Stockholm, 10 Dec 08:55 local: the sun just up, a few W/m².
    const v = liveView(STOCKHOLM, sky({ directRadiation: 3, diffuseRadiation: 10 }), new Date('2026-12-10T07:55:00Z'), opts);
    expect(v.up).toBe(true);
    expect(v.summary).not.toContain('W/m²');
    expect(v.summary).toMatch(/^Sunny · sun \d° high in the south-east$/);
  });

  it('polar night: below the horizon all day', () => {
    const v = liveView({ lat: 78.22, lon: 15.65, northDeg: 0 }, null, new Date('2026-12-21T11:00:00Z'), opts);
    expect(v.summary).toBe('Sun below the horizon all day');
    expect(v.sunset).toBeNull();
  });

  it('weather words, with "Sunny" only while the sun is up', () => {
    expect(conditionLabel(sky(), true)).toBe('Sunny');
    expect(conditionLabel(sky(), false)).toBe('Clear');
    expect(conditionLabel(sky({ condition: 'partly_cloudy' }), true)).toBe('Partly cloudy');
    expect(conditionLabel(sky({ condition: 'thunder' }), true)).toBe('Thunderstorm');
    expect(conditionLabel(null, true)).toBeNull();
  });

  it('direct sun: measured against the clear sky, by the cloud when the sun is low', () => {
    expect(hasDirectSun(-1, null)).toBe(false);
    expect(hasDirectSun(40, null)).toBe(true);
    expect(hasDirectSun(40, sky({ directRadiation: DIRECT_SUN_MIN - 1 }))).toBe(false);
    expect(hasDirectSun(40, sky({ directRadiation: 400 }))).toBe(true);
    expect(hasDirectSun(40, sky({ directRadiation: 60 }))).toBe(false); // a tenth of a clear sky: veiled
    expect(hasDirectSun(1, sky({ directRadiation: 2 }))).toBe(true);
    expect(hasDirectSun(1, sky({ directRadiation: 2, condition: 'overcast', cloudCover: 100 }))).toBe(false);
  });

  it('describes the sun for the card', () => {
    expect(describeSun({ altitudeDeg: 24.4, azimuthDeg: 225 })).toBe('24° high, south-west');
    expect(describeSun({ altitudeDeg: -6.4, azimuthDeg: 300 })).toBe('6° below the horizon');
    expect(describeSun({ altitudeDeg: 0.2, azimuthDeg: 90 })).toBe('on the horizon, east');
    expect(describeSun({ altitudeDeg: -0.3, azimuthDeg: 240 })).toBe('on the horizon, south-west');
    expect(describeSun({ altitudeDeg: 0.6, azimuthDeg: 90 })).toBe('1° high, east');
  });
});

// ---------------------------------------------------------------------------------------------

describe('sky answers and choices', () => {
  it('cleanSky keeps a good answer, clamps, and refuses a broken one', () => {
    expect(cleanSky(sky())).toEqual(sky());
    expect(cleanSky({ ...sky(), cloudCover: 140, directRadiation: -3 })).toMatchObject({ cloudCover: 100, directRadiation: 0 });
    expect(cleanSky({ ...sky(), condition: 'tornado' })).toBeNull();
    expect(cleanSky({ ...sky(), directRadiation: 'lots' })).toBeNull();
    expect(cleanSky({ ...sky(), fetchedAt: 'yesterday' })).toBeNull();
    expect(cleanSky(null)).toBeNull();
    expect(cleanSky({ ...sky(), stale: 'yes' })!.stale).toBe(false);
  });

  it('Live is chosen, or the default once there is a site', () => {
    const l = structuredClone(demoLayout) as HomeLayout;
    const withSite = { ...l, site: STOCKHOLM };
    expect(liveSelected({ skyPref: null, layout: l })).toBe(false);
    expect(liveSelected({ skyPref: null, layout: withSite })).toBe(true);
    expect(liveSelected({ skyPref: 'preset', layout: withSite })).toBe(false);
    expect(liveSelected({ skyPref: 'live', layout: l })).toBe(true);
    expect(liveActive({ skyPref: 'live', layout: l })).toBe(false); // nothing to run on: the prompt shows
    expect(liveActive({ skyPref: 'live', layout: withSite })).toBe(true);
  });

  it('the weather is per ~1 km', () => {
    expect(skyKey({ lat: 59.32934, lon: 18.06861, northDeg: 0 })).toBe('59.33,18.07');
    expect(skyKey({ lat: -33.8688, lon: 151.2093, northDeg: 0 })).toBe('-33.87,151.21');
  });

  it('a site edited here survives another device\'s save, and a removal too', () => {
    const base = { ...(structuredClone(demoLayout) as HomeLayout), site: STOCKHOLM };
    const fresh = { ...base, name: 'Renamed there', version: 9 };
    const moved = rebaseLayout(base, { ...base, site: { ...STOCKHOLM, northDeg: 90 } }, fresh);
    expect(moved.site).toEqual({ ...STOCKHOLM, northDeg: 90 });
    expect(moved.name).toBe('Renamed there');
    const { site: _s, ...noSite } = base;
    expect(rebaseLayout(base, noSite as HomeLayout, fresh).site).toBeUndefined();
    // Not changed here: the other device's site stands.
    expect(rebaseLayout(base, base, { ...fresh, site: { lat: 1, lon: 2, northDeg: 3 } }).site).toEqual({ lat: 1, lon: 2, northDeg: 3 });
    // No common copy: a site set here is kept when the server has none.
    expect(rebaseLayout(null, base, { ...fresh, site: undefined }).site).toEqual(STOCKHOLM);
  });
});

// ---------------------------------------------------------------------------------------------

describe('providers: GET /api/sky', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('Hue API: returns the answer, maps 409 no_site to null, throws the rest', async () => {
    const calls: string[] = [];
    const answers = [
      new Response(JSON.stringify(sky()), { status: 200 }),
      new Response(JSON.stringify({ error: { code: 'no_site', message: 'x' } }), { status: 409 }),
      new Response(JSON.stringify({ error: { code: 'sky_unavailable', message: 'down' } }), { status: 502 }),
    ];
    vi.stubGlobal('fetch', async (url: string) => { calls.push(url); return answers.shift()!; });
    const p = new HueApiProvider('https://api.example/api', async () => 'tok');
    await expect(p.getSky()).resolves.toEqual(sky());
    await expect(p.getSky()).resolves.toBeNull();
    await expect(p.getSky()).rejects.toMatchObject({ code: 'sky_unavailable', status: 502 });
    expect(calls).toEqual(Array(3).fill('https://api.example/api/sky'));
  });

  it('demo: a plausible clear or partly cloudy sky for the demo site', () => {
    for (let h = 0; h < 48; h += 1.5) {
      const now = new Date(Date.UTC(2026, 5, 21) + h * 3600_000);
      const s = demoSky(DEMO_SITE, now);
      expect(['clear', 'partly_cloudy']).toContain(s.condition);
      expect(s.cloudCover).toBeGreaterThanOrEqual(0);
      expect(s.cloudCover).toBeLessThanOrEqual(45);
      expect(s.directRadiation).toBeGreaterThanOrEqual(0);
      expect(cleanSky(s)).toEqual(s);
      const up = sunPosition(now, DEMO_SITE.lat, DEMO_SITE.lon).altitudeDeg > 0;
      if (!up) expect(s.directRadiation).toBe(0);
    }
    const noon = demoSky(DEMO_SITE, MIDDAY);
    expect(noon.directRadiation).toBeGreaterThan(300);
    expect(noon.isDay).toBe(true);
  });

  it('demo: the home has a Stockholm site (2 decimals), and no site means no sky', async () => {
    expect(demoHomeLayout().site).toEqual({ lat: 59.33, lon: 18.07, northDeg: 180 });
    const p = new DemoProvider([0, 0]);
    expect((await p.getLayout()).site).toEqual(DEMO_SITE);
    const sky1 = p.getSky();
    await new Promise((r) => setTimeout(r, 40));
    expect(await sky1).not.toBeNull();
    const { site: _s, ...rest } = await p.getLayout();
    await p.saveLayout(rest as HomeLayout);
    await expect(p.getSky()).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------

describe('store: Live clocks', () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    vi.useFakeTimers({ now: MIDDAY });
    storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  async function hue(site: Site | null = STOCKHOLM) {
    const p = new FakeHue();
    p.stored = storedDemo(site);
    const s = new Store(p);
    await s.boot();
    await vi.advanceTimersByTimeAsync(0);
    return { s, p };
  }

  it('with a site and no choice made: Live, the weather asked for at once', async () => {
    const { s, p } = await hue();
    expect(liveActive(s.get())).toBe(true);
    expect(p.calls.getSky).toBe(1);
    expect(s.get().sky).toEqual(p.sky);
    expect(s.get().skyStatus).toBe('ok');
  });

  it('the sun steps every 30 s and the weather every 10 minutes, while visible', async () => {
    const { s, p } = await hue();
    const t0 = s.get().now;
    await vi.advanceTimersByTimeAsync(SUN_STEP_MS - 1);
    expect(s.get().now).toBe(t0);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.get().now).toBe(t0 + SUN_STEP_MS);
    await vi.advanceTimersByTimeAsync(SKY_REFRESH_MS - SUN_STEP_MS);
    expect(p.calls.getSky).toBe(2);

    // Hidden: nothing moves, nothing is fetched.
    s.setVisible(false);
    const hiddenAt = s.get().now;
    const calls = p.calls.getSky!;
    await vi.advanceTimersByTimeAsync(3 * SKY_REFRESH_MS);
    expect(s.get().now).toBe(hiddenAt);
    expect(p.calls.getSky).toBe(calls);

    // Back: the sun jumps to now, and the overdue weather is asked for.
    s.setVisible(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().now).toBe(Date.now());
    expect(p.calls.getSky).toBe(calls + 1);
  });

  it('saving the location for the first time turns Live on, even after a fixed mood was previewed', async () => {
    const { s } = await hue(null);
    s.setTimeOfDay('sunset');
    expect(liveActive(s.get())).toBe(false);
    s.setSite({ lat: STOCKHOLM.lat, lon: STOCKHOLM.lon });
    expect(liveActive(s.get())).toBe(true);
    expect(storage.map.get(SKY_PREF_KEY)).toBe('live');
  });

  it('moving a home that already has a location keeps a fixed mood', async () => {
    const { s } = await hue();
    s.setTimeOfDay('sunset');
    s.setSite({ lat: STOCKHOLM.lat + 0.1, lon: STOCKHOLM.lon });
    expect(liveActive(s.get())).toBe(false);
  });

  it('a fixed mood stops Live and is remembered; Live again too', async () => {
    const { s, p } = await hue();
    s.setTimeOfDay('night');
    expect(liveActive(s.get())).toBe(false);
    expect(storage.map.get(SKY_PREF_KEY)).toBe('night');
    const calls = p.calls.getSky!;
    const now = s.get().now;
    await vi.advanceTimersByTimeAsync(2 * SKY_REFRESH_MS);
    expect(p.calls.getSky).toBe(calls);
    expect(s.get().now).toBe(now);
    expect(readSkyPref()).toEqual({ pref: 'preset', timeOfDay: 'night' });

    const again = new Store(new FakeHue());
    expect(again.get().skyPref).toBe('preset');
    expect(again.get().timeOfDay).toBe('night');

    s.setLive();
    expect(storage.map.get(SKY_PREF_KEY)).toBe('live');
    expect(liveActive(s.get())).toBe(true);
    expect(readSkyPref()).toEqual({ pref: 'live', timeOfDay: null });
  });

  it('a stored choice that is not one is ignored', () => {
    storage.setItem(SKY_PREF_KEY, 'noon');
    expect(readSkyPref()).toEqual({ pref: null, timeOfDay: null });
  });

  it('no site: nothing runs, Live chosen shows the prompt (not active)', async () => {
    const { s, p } = await hue(null);
    expect(liveActive(s.get())).toBe(false);
    s.setLive();
    expect(liveSelected(s.get())).toBe(true);
    expect(liveActive(s.get())).toBe(false);
    await vi.advanceTimersByTimeAsync(SKY_REFRESH_MS);
    expect(p.calls.getSky ?? 0).toBe(0);
  });

  it('a site set here: the weather is asked for once the layout carrying it is saved', async () => {
    const { s, p } = await hue(null);
    expect(s.setSite({ lat: 57.70887, lon: 11.97456 })).toBe(true);
    expect(s.get().layout.site).toEqual({ lat: 57.7089, lon: 11.9746, northDeg: 0 });
    expect(liveActive(s.get())).toBe(true); // never chose otherwise
    expect(p.calls.getSky ?? 0).toBe(0); // the API would not know the site yet
    await vi.advanceTimersByTimeAsync(800); // the debounced save
    await vi.advanceTimersByTimeAsync(0);
    expect(p.stored!.site).toEqual({ lat: 57.7089, lon: 11.9746, northDeg: 0 });
    expect(p.calls.getSky).toBe(1);
    expect(s.get().skyStatus).toBe('ok');
  });

  it('moving the site far away drops the old weather and asks for the new place', async () => {
    const { s, p } = await hue();
    expect(s.get().sky).not.toBeNull();
    s.setSite({ lat: -33.8688, lon: 151.2093 });
    expect(s.get().sky).toBeNull();
    await vi.advanceTimersByTimeAsync(800);
    await vi.advanceTimersByTimeAsync(0);
    expect(p.calls.getSky).toBe(2);
    expect(s.get().sky).not.toBeNull();
    // Turning north is not a new place: no new fetch.
    s.setSite({ northDeg: 90 });
    await vi.advanceTimersByTimeAsync(800);
    await vi.advanceTimersByTimeAsync(0);
    expect(p.calls.getSky).toBe(2);
  });

  it('weather down: the last answer stays, retried after a minute', async () => {
    const { s, p } = await hue();
    const good = s.get().sky;
    p.onSky = () => Promise.reject(new ProviderError('sky_unavailable', 'down', 502));
    await vi.advanceTimersByTimeAsync(SKY_REFRESH_MS);
    expect(p.calls.getSky).toBe(2);
    expect(s.get().skyStatus).toBe('unavailable');
    expect(s.get().sky).toEqual(good);
    expect(s.get().message).toBeNull(); // not a banner: the readout says it
    p.onSky = null;
    await vi.advanceTimersByTimeAsync(SKY_RETRY_MS);
    expect(p.calls.getSky).toBe(3);
    expect(s.get().skyStatus).toBe('ok');
  });

  it('a broken answer is not used', async () => {
    const p = new FakeHue();
    p.stored = { ...(structuredClone(demoLayout) as HomeLayout), version: 1, placeholder: false, site: STOCKHOLM };
    p.onSky = async () => ({ ...p.sky, condition: 'tornado' } as unknown as SkyResponse);
    const s = new Store(p);
    await s.boot();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().sky).toBeNull();
    expect(s.get().skyStatus).toBe('unavailable');
  });

  it('the API says no site (not saved yet elsewhere): status no_site, asked again after a save', async () => {
    const { s, p } = await hue();
    p.onSky = async () => null;
    s.refreshSky();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().skyStatus).toBe('no_site');
    p.onSky = null;
    s.editLayout((l) => ({ ...l, name: 'Saved again' }));
    await vi.advanceTimersByTimeAsync(800);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().skyStatus).toBe('ok');
  });

  it('one request at a time', async () => {
    const { s, p } = await hue();
    const d = deferred<SkyResponse | null>();
    p.onSky = () => d.promise;
    s.refreshSky();
    s.refreshSky();
    s.refreshSky();
    await vi.advanceTimersByTimeAsync(0);
    expect(p.calls.getSky).toBe(2);
    d.resolve(p.sky);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().skyStatus).toBe('ok');
  });

  it('a session that ended while asking signs out', async () => {
    const { s, p } = await hue();
    p.onSky = () => Promise.reject(new ProviderError('signed_out', 'Your session ended.', 401));
    s.refreshSky();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.get().status).toBe('signed_out');
    const calls = p.calls.getSky!;
    await vi.advanceTimersByTimeAsync(2 * SKY_REFRESH_MS);
    expect(p.calls.getSky).toBe(calls);
  });

  it('emptying the plan or restoring the sample keeps the site', async () => {
    const { s } = await hue();
    s.clearLayout();
    expect(s.get().layout.site).toEqual(STOCKHOLM);
    expect(s.get().layout.walls).toHaveLength(0);
    s.restoreSampleLayout();
    expect(s.get().layout.site).toEqual(STOCKHOLM);
    expect(s.get().layout.walls.length).toBeGreaterThan(0);
  });

  it('a site edit is one undo step', async () => {
    const { s } = await hue();
    s.setSite({ northDeg: 45 });
    expect(s.get().layout.site!.northDeg).toBe(45);
    s.undoLayout();
    expect(s.get().layout.site!.northDeg).toBe(180);
    s.redoLayout();
    expect(s.get().layout.site!.northDeg).toBe(45);
  });

  it('demo: Live runs on the demo site with the simulated weather', async () => {
    const s = new Store(new DemoProvider([0, 0]));
    const boot = s.boot();
    await vi.advanceTimersByTimeAsync(100);
    await boot;
    await vi.advanceTimersByTimeAsync(100);
    expect(s.get().layout.site).toEqual(DEMO_SITE);
    expect(liveActive(s.get())).toBe(true);
    expect(s.get().sky?.condition).toMatch(/clear|partly_cloudy/);
    s.setVisible(false);
  });
});

describe('clock', () => {
  it('has no leading zero on the hour, so the phone readout fits ("2:48 PM", not "02:48 PM")', () => {
    const at = new Date(Date.UTC(2026, 0, 1, 14, 48));
    expect(clock(at, 'en-US', 'UTC')).toBe('2:48 PM');
    expect(clock(new Date(Date.UTC(2026, 0, 1, 8, 33)), 'en-US', 'UTC')).toBe('8:33 AM');
    expect(clock(at, 'en-GB', 'UTC')).toBe('14:48');
    expect(clock(new Date(Date.UTC(2026, 0, 1, 8, 33)), 'en-GB', 'UTC')).toBe('08:33');
  });
});
