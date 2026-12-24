/**
 * The Live sky as the app shows it (docs/LIVE-SUN.md): from the home's site, the weather and the
 * time, what the engine should light the home with and what the readout says. Pure: no timers,
 * no network, no React.
 */
import type { Site, SkyCondition, SkyResponse, TimeOfDay } from '../../../shared/contract';
import type { LiveSky as EngineSky } from '../engine/sun';
import {
  clearSkyDirect, compassName, liveSky, sunDirectionInModel, sunPosition, sunTimes, type CompassPoint, type SunPosition,
} from '../lib/sun';

/** How often the sun is moved (ms): small steps, one frame each, no continuous animation. */
export const SUN_STEP_MS = 30_000;
/** How often the weather is asked for while the app is visible (ms). */
export const SKY_REFRESH_MS = 10 * 60_000;
/** Below this direct radiation (W/m², horizontal) there is no sun patch worth speaking of. */
export const DIRECT_SUN_MIN = 20;
/**
 * Apparent altitude (degrees) of the sun's centre at sunrise and sunset as sunTimes defines them
 * (upper rim on the horizon, geometric -0.833° plus NOAA refraction): from here on its disc shows.
 */
const RIM_ALTITUDE = -0.44;
/** Below this the sun's centre is "on the horizon" in the readout rather than "0° high". */
const ON_HORIZON = 0.5;

export type LiveView = {
  sun: SunPosition;
  compass: CompassPoint;
  /** Sunset of the solar day `now` falls in; null during polar night or midnight sun. */
  sunset: Date | null;
  /** The next sunrise after `now` (looks up to two days ahead); null in a polar night. */
  sunrise: Date | null;
  /** Sunrise of the solar day `now` falls in, for the detail card. */
  todaySunrise: Date | null;
  /** Between today's sunrise and sunset (the readout's times); by altitude on a polar day or night. */
  up: boolean;
  /** The sun reaches into the home (above the horizon and not hidden by cloud). */
  direct: boolean;
  /** What the engine lights the home with (engine `setLiveSky`). */
  engine: EngineSky;
  /** The fixed mood closest to the real sky, for the page's backdrop. */
  mood: TimeOfDay;
  /** One line for the readout chip. */
  summary: string;
  /** The same in fewer words for a narrow screen (below 480 px), so it stays on one line: "Sun down · up 8:41 AM". */
  short: string;
};

const CONDITION: Record<SkyCondition, string> = {
  clear: 'Clear',
  partly_cloudy: 'Partly cloudy',
  overcast: 'Overcast',
  fog: 'Fog',
  rain: 'Rain',
  snow: 'Snow',
  thunder: 'Thunderstorm',
};

/** The weather in a word or two. A clear sky with the sun shining in is "Sunny". */
export function conditionLabel(sky: SkyResponse | null, sunShining: boolean): string | null {
  if (!sky) return null;
  if (sky.condition === 'clear' && sunShining) return 'Sunny';
  return CONDITION[sky.condition] ?? null;
}

/**
 * Hours and minutes in the device's own time zone and style: 15:12 and 08:41 on a 24-hour clock, 3:12 PM
 * and 8:41 AM on a 12-hour one (no leading zero there, so the phone readout fits).
 */
export function clock(d: Date, locale?: string, timeZone?: string): string {
  const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric', timeZone }).resolvedOptions().hourCycle;
  const twelve = cycle === 'h11' || cycle === 'h12';
  return d.toLocaleTimeString(locale, { hour: twelve ? 'numeric' : '2-digit', minute: '2-digit', timeZone });
}

function nextSunrise(now: Date, site: Site): Date | null {
  for (let i = 0; i < 3; i++) {
    const t = sunTimes(new Date(now.getTime() + i * 86_400_000), site.lat, site.lon).sunrise;
    if (t && t.getTime() > now.getTime()) return t;
  }
  return null;
}

/**
 * Whether the sun shines through: measured direct radiation against what a clear sky would give,
 * or, with the sun so low that both are a few W/m² (dawn, dusk, a northern winter), the cloud.
 * `readingAltitudeDeg`: the sun's altitude when the weather was measured; the measurement is held
 * against the clear sky of that moment (defaults to `altitudeDeg`).
 */
export function hasDirectSun(altitudeDeg: number, sky: SkyResponse | null, readingAltitudeDeg?: number): boolean {
  if (!(altitudeDeg > RIM_ALTITUDE)) return false;
  if (!sky) return true;
  const at = readingAltitudeDeg !== undefined && Number.isFinite(readingAltitudeDeg) ? readingAltitudeDeg : altitudeDeg;
  const clear = clearSkyDirect(at);
  if (clear >= 60) return sky.directRadiation >= DIRECT_SUN_MIN && sky.directRadiation / clear >= 0.2;
  return (sky.condition === 'clear' || sky.condition === 'partly_cloudy') && sky.cloudCover < 80;
}

/** A reading older than this is held against the clear sky now: the sky then says little about the sun now. */
export const READING_MAX_AGE_MS = 3 * 3600_000;

/**
 * The sun's altitude when `sky` was measured (its fetchedAt, never later than `now`), or undefined
 * without a usable time or when the reading is older than READING_MAX_AGE_MS. The API asks
 * Open-Meteo for instant values, so fetchedAt is within its 15-minute step of the measurement.
 */
export function readingAltitude(sky: SkyResponse | null, site: Site, now: Date): number | undefined {
  if (!sky) return undefined;
  const t = Date.parse(sky.fetchedAt);
  if (!Number.isFinite(t) || now.getTime() - t > READING_MAX_AGE_MS) return undefined;
  return sunPosition(new Date(Math.min(t, now.getTime())), site.lat, site.lon).altitudeDeg;
}

function moodFor(sun: SunPosition): TimeOfDay {
  const alt = sun.altitudeDeg;
  if (alt < -6) return 'night';
  if (alt < 0) return 'blue_hour';
  if (alt < 10) return sun.azimuthDeg < 180 ? 'sunrise' : 'sunset';
  return 'afternoon';
}

/**
 * Everything Live needs at an instant. `sky` null: no weather yet (treated as a clear sky by the
 * light model, and the readout says nothing about the weather).
 */
export function liveView(site: Site, sky: SkyResponse | null, now: Date, opts: { locale?: string; timeZone?: string } = {}): LiveView {
  const northDeg = Number.isFinite(site.northDeg) ? site.northDeg : 0;
  const sun = sunPosition(now, site.lat, site.lon);
  const today = sunTimes(now, site.lat, site.lon);
  const ms = now.getTime();
  // The same definition as the times the readout shows, so it never says "below the horizon"
  // and "sets" in a minute in one line. A polar day or night has no times: the altitude decides.
  const up = today.sunrise && today.sunset
    ? ms >= today.sunrise.getTime() && ms < today.sunset.getTime()
    : sun.altitudeDeg > 0;
  const readAlt = readingAltitude(sky, site, now);
  const light = liveSky(sun.altitudeDeg, sky, { readingAltitudeDeg: readAlt });
  // The real direction, below the horizon too: the engine turns the sun and its shadows off
  // (y <= 0), and liveSky has put the twilight glow into the soft light.
  const direction = sunDirectionInModel(sun.azimuthDeg, sun.altitudeDeg, northDeg);
  const direct = up && hasDirectSun(sun.altitudeDeg, sky, readAlt);
  const compass = compassName(sun.azimuthDeg);
  const sunrise = nextSunrise(now, site);
  const cond = conditionLabel(sky, direct);
  const t = (d: Date) => clock(d, opts.locale, opts.timeZone);

  let summary: string;
  if (up) {
    if (direct) {
      const where = sun.altitudeDeg < ON_HORIZON
        ? `sun on the horizon in the ${compass}`
        : `sun ${Math.max(1, Math.round(sun.altitudeDeg))}° high in the ${compass}`;
      const parts = [
        ...(cond ? [cond] : []),
        where,
        // Near the horizon the measured direct light is a few W/m²: not worth a number.
        ...(sky && sky.directRadiation >= DIRECT_SUN_MIN ? [`${Math.round(sky.directRadiation)} W/m²`] : []),
      ];
      summary = parts.join(' · ');
      summary = summary.charAt(0).toUpperCase() + summary.slice(1);
    } else {
      summary = `${cond ?? 'Cloudy'} · no direct sun`;
    }
  } else if (today.sunset && today.sunrise && sunrise) {
    // The next event first: before dawn the sunrise, after dusk the sunset that was.
    summary = ms < today.sunrise.getTime()
      ? `Sun below the horizon · rises ${t(today.sunrise)} / sets ${t(today.sunset)}`
      : `Sun below the horizon · set ${t(today.sunset)} / rises ${t(sunrise)}`;
  } else if (sunrise) {
    summary = `Sun below the horizon · rises ${t(sunrise)}`;
  } else {
    summary = 'Sun below the horizon all day';
  }

  // One short line for a phone, in words a child knows: no numbers, no compass.
  const height = sun.altitudeDeg < 15 ? 'sun low' : sun.altitudeDeg < 40 ? 'sun halfway up' : 'sun high up';
  const short = up && direct ? (cond ? `${cond} · ${height}` : `S${height.slice(1)}`) : up ? summary : sunrise ? `Sun down · up ${t(sunrise)}` : 'Sun down all day';

  return {
    sun, compass, up, direct, short,
    sunset: today.sunset, sunrise, todaySunrise: today.sunrise,
    engine: { ...light, direction },
    mood: moodFor(sun),
    summary,
  };
}

/** "24° high, south-west" for the detail card; "on the horizon, east" within half a degree; "6° below the horizon" when down. */
export function describeSun(sun: SunPosition): string {
  const where = compassName(sun.azimuthDeg);
  if (Math.abs(sun.altitudeDeg) < ON_HORIZON) return `on the horizon, ${where}`;
  return sun.altitudeDeg > 0
    ? `${Math.round(sun.altitudeDeg)}° high, ${where}`
    : `${Math.round(-sun.altitudeDeg)}° below the horizon`;
}
