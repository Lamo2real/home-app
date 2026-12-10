/**
 * Where the sun is, and what the light looks like, for the Live mode (docs/LIVE-SUN.md).
 *
 * Pure functions, no network, no three.js. Sun position follows NOAA's solar calculator
 * (Meeus, "Astronomical Algorithms", low-precision series), good to about 0.05° in altitude and
 * azimuth for 1900–2100; altitude includes NOAA's atmospheric refraction correction, so it is the
 * apparent altitude an observer sees (the sun is "up" when altitudeDeg > -0.833° at its upper rim).
 */
import type { SkyCondition, SkyResponse } from '../../../shared/contract';

export type SunPosition = {
  /** Compass bearing of the sun: 0 = north, 90 = east, 180 = south, 270 = west (clockwise from above). 0..360. */
  azimuthDeg: number;
  /** Apparent altitude above the horizon in degrees, refraction included. Negative below the horizon. */
  altitudeDeg: number;
};

export type SunTimes = {
  /** null on a day of polar night or midnight sun. */
  sunrise: Date | null;
  sunset: Date | null;
  /** When the sun crosses the meridian (highest point), always defined. */
  solarNoon: Date;
};

export type CompassPoint =
  | 'north'
  | 'north-east'
  | 'east'
  | 'south-east'
  | 'south'
  | 'south-west'
  | 'west'
  | 'north-west';

/** Light parameters for the 3D home; same units and ranges as the engine's fixed moods. */
export type LiveSky = {
  /** Directional (sun) light colour, '#rrggbb'. */
  sunColor: string;
  /**
   * Directional light intensity, 0 (none) .. ~3 (clear summer noon). 0 whenever the sun is at or
   * below the horizon: twilight and night glow is soft light (hemiIntensity), never a sun patch.
   */
  sunIntensity: number;
  /** Hemisphere light sky colour, '#rrggbb'. */
  hemiSky: string;
  /** Hemisphere light ground colour, '#rrggbb'. */
  hemiGround: string;
  /**
   * Hemisphere light intensity, ~0.2 (night) .. ~1.6 (clear noon): the sky's diffuse light plus the
   * sun bounced off floors and walls (BOUNCE), so a sunny room is never duller than an overcast one.
   */
  hemiIntensity: number;
  /** Tone-mapping exposure, ~0.95 .. ~1.3. */
  exposure: number;
  /** Multiplier on lamp intensities, 0.55 (bright day) .. 1 (dark). */
  lampGain: number;
  /** 0 = crisp shadows (clear sun) .. 1 = no hard shadows (overcast, or the sun is down). */
  shadowSoftness: number;
};

type Vec3 = [number, number, number];

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const DAY_MS = 86_400_000;
/** Sunrise/sunset: centre of the sun 0.833° below the horizon (refraction + half the disc). */
const HORIZON_ZENITH = 90.833;

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mod360 = (d: number) => ((d % 360) + 360) % 360;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------------------------
// Sun position (NOAA)
// ---------------------------------------------------------------------------------------------

type SolarCoords = { declination: number; eqTimeMin: number };

/** Declination (degrees) and equation of time (minutes) at an instant, NOAA spreadsheet formulas. */
function solarCoords(ms: number): SolarCoords {
  const jd = ms / DAY_MS + 2440587.5;
  const t = (jd - 2451545) / 36525; // Julian centuries since J2000.0

  const l0 = mod360(280.46646 + t * (36000.76983 + t * 0.0003032)); // geometric mean longitude
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t); // geometric mean anomaly
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t); // orbit eccentricity
  const mr = m * RAD;
  const c =
    Math.sin(mr) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * mr) * (0.019993 - 0.000101 * t) +
    Math.sin(3 * mr) * 0.000289; // equation of centre
  const omega = (125.04 - 1934.136 * t) * RAD;
  const lambda = (l0 + c - 0.00569 - 0.00478 * Math.sin(omega)) * RAD; // apparent longitude
  const meanObliq = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const obliq = (meanObliq + 0.00256 * Math.cos(omega)) * RAD;

  const declination = Math.asin(Math.sin(obliq) * Math.sin(lambda)) * DEG;

  const y = Math.tan(obliq / 2) ** 2;
  const l0r = l0 * RAD;
  const eqTimeMin =
    4 *
    DEG *
    (y * Math.sin(2 * l0r) -
      2 * e * Math.sin(mr) +
      4 * e * y * Math.sin(mr) * Math.cos(2 * l0r) -
      0.5 * y * y * Math.sin(4 * l0r) -
      1.25 * e * e * Math.sin(2 * mr));

  return { declination, eqTimeMin };
}

/** NOAA's approximate atmospheric refraction (degrees) for a geometric elevation (degrees). */
function refraction(elevation: number): number {
  if (elevation > 85) return 0;
  const te = Math.tan(elevation * RAD);
  let arcsec: number;
  if (elevation > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (elevation > -0.575)
    arcsec = 1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)));
  else arcsec = -20.772 / te;
  return arcsec / 3600;
}

function assertCoords(lat: number, lon: number) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new RangeError('sun: latitude must be within -90..90 and longitude within -180..180');
  }
}

function assertDate(date: Date) {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new RangeError('sun: invalid date');
}

/**
 * The sun's apparent position seen from `lat`, `lon` (degrees, north and east positive) at `date`.
 * Azimuth is a compass bearing (0 = north, 90 = east, clockwise); altitude includes refraction.
 */
export function sunPosition(date: Date, lat: number, lon: number): SunPosition {
  assertDate(date);
  assertCoords(lat, lon);
  const ms = date.getTime();
  const { declination, eqTimeMin } = solarCoords(ms);

  const utcMin = (((ms % DAY_MS) + DAY_MS) % DAY_MS) / 60_000;
  const trueSolarMin = (((utcMin + eqTimeMin + 4 * lon) % 1440) + 1440) % 1440;
  const hourAngle = (trueSolarMin / 4 - 180) * RAD; // 0 at solar noon, positive in the afternoon

  const phi = lat * RAD;
  const dec = declination * RAD;
  const cosZenith = clamp(
    Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(hourAngle),
    -1,
    1,
  );
  const elevation = 90 - Math.acos(cosZenith) * DEG;

  // Bearing measured from south towards west, then turned to a compass bearing. atan2 keeps it well
  // defined everywhere except exactly at the poles / zenith, where any azimuth is as good as another.
  const fromSouth = Math.atan2(
    Math.sin(hourAngle),
    Math.cos(hourAngle) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi),
  );
  const azimuthDeg = mod360(fromSouth * DEG + 180);

  return { azimuthDeg, altitudeDeg: elevation + refraction(elevation) };
}

/** UTC instant (ms) of solar noon near the mean solar noon `approxNoonMs`, corrected by the equation of time. */
function solarNoonMs(approxNoonMs: number): number {
  let noon = approxNoonMs;
  for (let i = 0; i < 3; i++) {
    const { eqTimeMin } = solarCoords(noon);
    noon = approxNoonMs - eqTimeMin * 60_000;
  }
  return noon;
}

/** Hour angle (degrees) at which the sun's centre is at HORIZON_ZENITH, or NaN/±Infinity for polar cases. */
function horizonHourAngle(lat: number, declination: number): number {
  const phi = lat * RAD;
  const dec = declination * RAD;
  const cosH = Math.cos(HORIZON_ZENITH * RAD) / (Math.cos(phi) * Math.cos(dec)) - Math.tan(phi) * Math.tan(dec);
  if (cosH > 1) return -Infinity; // polar night: never rises
  if (cosH < -1) return Infinity; // midnight sun: never sets
  return Math.acos(cosH) * DEG;
}

/** Refine a sunrise (sign -1) or sunset (+1) around a given solar noon. Null on polar day/night. */
function horizonCrossing(noonMs: number, lat: number, sign: -1 | 1): Date | null {
  let event = noonMs;
  for (let i = 0; i < 4; i++) {
    const { declination } = solarCoords(event);
    const h = horizonHourAngle(lat, declination);
    if (!Number.isFinite(h)) return null;
    // Solar noon at this instant's equation of time; the drift over a few hours is < 1 s.
    event = noonMs + sign * h * 4 * 60_000;
  }
  return new Date(Math.round(event));
}

/**
 * Sunrise, sunset and solar noon of the local solar day containing `date` at `lon`: the 24 hours
 * centred on that day's solar noon (local mean solar time from the longitude, not the clock time
 * zone). Sunrise and sunset are null when the sun stays down (polar night) or up (midnight sun) all
 * day. To get the next sunrise after sunset, call it again with `date` + 24 h.
 */
export function sunTimes(date: Date, lat: number, lon: number): SunTimes {
  assertDate(date);
  assertCoords(lat, lon);
  const lonOffsetMs = (lon / 360) * DAY_MS; // local mean solar time = UTC + lon/15 h
  const meanDay = Math.floor((date.getTime() + lonOffsetMs) / DAY_MS);
  const approxNoon = meanDay * DAY_MS + DAY_MS / 2 - lonOffsetMs;
  const noon = solarNoonMs(approxNoon);
  return {
    sunrise: horizonCrossing(noon, lat, -1),
    sunset: horizonCrossing(noon, lat, 1),
    solarNoon: new Date(Math.round(noon)),
  };
}

const COMPASS: CompassPoint[] = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

/** The nearest of the 8 compass points to a bearing in degrees (any value; wraps). Sectors are 45° wide, centred on each point. */
export function compassName(azimuthDeg: number): CompassPoint {
  if (!Number.isFinite(azimuthDeg)) return 'north';
  return COMPASS[Math.round(mod360(azimuthDeg) / 45) % 8]!;
}

/**
 * Unit vector from the home towards the sun, in layout/model coordinates (three.js, y up).
 *
 * Convention (CONTRACT v1.4): plan x = model x, plan y = model z, plan "up" is -z. `northDeg` is the
 * clockwise angle, seen from above, from plan up to true north (0 = plan up is north, 90 = plan
 * right (+x) is north). A compass bearing `A` therefore lies at plan angle `northDeg + A` clockwise
 * from plan up, which is `(x, z) = (sin, -cos)` of that angle. With northDeg 0: north = -z, east = +x,
 * south = +z, west = -x. Altitude tilts the vector towards +y.
 */
export function sunDirectionInModel(azimuthDeg: number, altitudeDeg: number, northDeg: number): Vec3 {
  const plan = (mod360(northDeg) + azimuthDeg) * RAD;
  const alt = clamp(altitudeDeg, -90, 90) * RAD;
  const horizontal = Math.cos(alt);
  const x = horizontal * Math.sin(plan);
  const y = Math.sin(alt);
  const z = -horizontal * Math.cos(plan);
  // Remove -0 so callers comparing or serialising get clean zeros.
  return [x + 0, y + 0, z + 0].map((v) => (Math.abs(v) < 1e-12 ? 0 : v)) as Vec3;
}

// ---------------------------------------------------------------------------------------------
// Live light model
// ---------------------------------------------------------------------------------------------

type Rgb = [number, number, number]; // linear 0..1

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function hexToLinear(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [srgbToLinear(((n >> 16) & 255) / 255), srgbToLinear(((n >> 8) & 255) / 255), srgbToLinear((n & 255) / 255)];
}

function linearToHex(c: Rgb): string {
  return (
    '#' +
    c
      .map((v) => Math.round(clamp(linearToSrgb(clamp(v))) * 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const luminance = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

type Key = {
  alt: number;
  sun: Rgb;
  sunI: number;
  sky: Rgb;
  ground: Rgb;
  hemi: number;
  exposure: number;
  lampGain: number;
};

const key = (
  alt: number,
  sun: string,
  sunI: number,
  sky: string,
  ground: string,
  hemi: number,
  exposure: number,
  lampGain: number,
): Key => ({ alt, sun: hexToLinear(sun), sunI, sky: hexToLinear(sky), ground: hexToLinear(ground), hemi, exposure, lampGain });

/**
 * Clear-sky moods by sun altitude. Anchored on the engine's fixed moods (engine SKIES) so Live and
 * the previews look like the same home: night below nautical twilight, blue hour around -6°, a deep
 * orange sun at the horizon, golden hour up to ~6°, full day from ~20°.
 */
const KEYS: Key[] = [
  key(-12, '#8ea2d6', 0.16, '#26304e', '#0d0b0a', 0.16, 1.2, 1),
  key(-6, '#7389c4', 0.35, '#4c5e8e', '#16120f', 0.32, 1.15, 1),
  key(-2, '#a184b0', 0.45, '#8a6f8f', '#201814', 0.42, 1.1, 0.95),
  key(0.5, '#ff8a4c', 0.95, '#e39b78', '#2b1f19', 0.55, 1.05, 0.88),
  key(6, '#ffb47e', 1.7, '#f3c7a1', '#3b2b22', 0.75, 1.0, 0.7),
  key(20, '#fff0dc', 2.5, '#dfe4e6', '#57473a', 1.0, 0.96, 0.58),
  key(45, '#fff5e8', 2.85, '#d8e3ec', '#5c4b3c', 1.1, 0.95, 0.55),
];

function clearMood(alt: number): Key {
  const first = KEYS[0]!;
  const last = KEYS[KEYS.length - 1]!;
  if (!(alt > first.alt)) return first; // also catches NaN
  if (alt >= last.alt) return last;
  let i = 1;
  while (KEYS[i]!.alt < alt) i++;
  const a = KEYS[i - 1]!;
  const b = KEYS[i]!;
  const t = smoothstep(0, 1, (alt - a.alt) / (b.alt - a.alt));
  return {
    alt,
    sun: mixRgb(a.sun, b.sun, t),
    sunI: lerp(a.sunI, b.sunI, t),
    sky: mixRgb(a.sky, b.sky, t),
    ground: mixRgb(a.ground, b.ground, t),
    hemi: lerp(a.hemi, b.hemi, t),
    exposure: lerp(a.exposure, b.exposure, t),
    lampGain: lerp(a.lampGain, b.lampGain, t),
  };
}

/**
 * Clear-sky direct radiation on a horizontal plane (W/m²) at an altitude: Meinel's air-mass model
 * (DNI = 1353 · 0.7^(AM^0.678), Kasten–Young air mass) times sin(altitude).
 */
export function clearSkyDirect(altitudeDeg: number): number {
  if (!(altitudeDeg > 0)) return 0;
  const zenith = 90 - altitudeDeg;
  const airMass = 1 / (Math.cos(zenith * RAD) + 0.50572 * (96.07995 - zenith) ** -1.6364);
  return 1353 * 0.7 ** (airMass ** 0.678) * Math.sin(altitudeDeg * RAD);
}

/** Rough clear-sky diffuse radiation on a horizontal plane (W/m²) at an altitude. */
export function clearSkyDiffuse(altitudeDeg: number): number {
  if (!(altitudeDeg > 0)) return 0;
  return 120 * Math.sqrt(Math.sin(altitudeDeg * RAD));
}

/** Share of the direct sun that comes back as soft light, bounced off floors and walls. */
export const BOUNCE = 0.18;
/** Below the horizon the clear-sky "sun" of the moods is glow: this share of it goes into the soft light. */
export const GLOW_TO_SKY = 0.8;
/** The directional light fades in over this many degrees above the horizon (no pop at sunrise or sunset). */
export const SUN_FADE_DEG = 4;
/**
 * However bright the cloud makes the sky, its lift of the soft light stays below this share of the
 * soft light a clear sun gives at the same altitude: a sunny room is always the brighter one.
 */
const CLOUD_LIFT_CAP = 0.7;

/** How much a condition caps the direct sun when only cloud cover is known to judge by. */
const CONDITION_CAP: Record<SkyCondition, number> = {
  clear: 1,
  partly_cloudy: 1,
  overcast: 0.1,
  fog: 0.15,
  rain: 0.2,
  snow: 0.2,
  thunder: 0.15,
};

const finiteOr = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/**
 * Light parameters for the home at a sun altitude (degrees, as from sunPosition) under a sky.
 *
 * Clear-sky moods blend smoothly by altitude from night through blue hour and golden hour to day.
 * With weather, the direct sun scales by measured direct radiation against the clear-sky estimate
 * (falling back to cloud cover near the horizon, where both are tiny and the ratio is noise);
 * clouds desaturate and cool the sun, grey the sky, lift the soft hemisphere light (following
 * measured diffuse radiation), and soften shadows. `sky` null means a clear sky. A stale sky is
 * still used: it is the last good answer.
 *
 * `readingAltitudeDeg` is the sun's altitude when the weather was measured (`sky.fetchedAt`). The
 * measured direct light is compared with the clear sky at that moment, and the resulting fraction
 * applied to the sun now: a reading from a rising morning sun is not mistaken for haze.
 *
 * The directional light is the sun only: it fades out over the last SUN_FADE_DEG above the horizon
 * and is 0 below it. What the clear-sky moods give as twilight or moonlight glow goes into the soft
 * hemisphere light instead, so nothing casts window patches while the sun is down.
 */
export function liveSky(sunAlt: number, sky: SkyResponse | null, opts: { readingAltitudeDeg?: number } = {}): LiveSky {
  const alt = finiteOr(sunAlt, -90);
  const readAlt = finiteOr(opts.readingAltitudeDeg, alt);
  const base = clearMood(alt);

  const cloud = sky ? clamp(finiteOr(sky.cloudCover, 0) / 100) : 0;
  /**
   * How much weather shapes the directional light: 0 in the night (moon and stars), rising through
   * twilight (clouds dim the glow too) to 1 once the sun's disc is up.
   */
  const day = smoothstep(-4, 0.5, alt);

  // Fraction of clear-sky direct sun that gets through (0..1.15).
  let direct = 1;
  let hemiFactor = 1;
  if (sky) {
    const byCloud = Math.min(1 - 0.95 * smoothstep(0.2, 0.95, cloud), CONDITION_CAP[sky.condition] ?? 1);
    const clearDirect = clearSkyDirect(readAlt);
    const measured = finiteOr(sky.directRadiation, NaN);
    const trustDirect = Number.isFinite(measured) ? smoothstep(15, 80, clearDirect) : 0;
    const byRadiation = clearDirect > 0 ? clamp(Math.max(0, measured) / clearDirect, 0, 1.15) : 0;
    direct = lerp(byCloud, Number.isFinite(byRadiation) ? byRadiation : byCloud, trustDirect);

    const byCloudHemi = 1 + 0.4 * cloud;
    const clearDiffuse = clearSkyDiffuse(readAlt);
    const diffuse = finiteOr(sky.diffuseRadiation, NaN);
    const trustDiffuse = Number.isFinite(diffuse) ? smoothstep(10, 40, clearDiffuse) : 0;
    const byDiffuse = clearDiffuse > 0 ? clamp(Math.sqrt(Math.max(0, diffuse) / clearDiffuse), 0.6, 1.5) : 1;
    // Measured diffuse light informs the sky light, but clouds always lift it a little: an overcast
    // room is lit by the whole bright sky even when the total light is lower.
    hemiFactor = lerp(1, lerp(byCloudHemi, byDiffuse, 0.5 * trustDiffuse), day);
  }
  const lost = (1 - clamp(direct)) * day; // how much of the daytime sun clouds took away
  /** The sun's disc is visible: only then can there be hard shadows. */
  const discUp = smoothstep(-1, 2, alt);

  // At night clouds hide the moon and stars too, but more gently.
  const nightDim = 1 - 0.5 * cloud * (1 - day);
  /** The moods' directional light at this altitude after the weather: the sun, or glow when down. */
  const sunTotal = Math.max(0, base.sunI * lerp(1, direct, day) * nightDim);
  /** How much of it is the sun's disc shining straight in. */
  const fade = smoothstep(0, SUN_FADE_DEG, alt);
  const sunIntensity = sunTotal * fade;
  /** The share of `sunTotal` that ends up as soft light: bounce from the sun, all of the glow below it. */
  const toFill = BOUNCE * fade + GLOW_TO_SKY * (1 - fade);
  // Clouds lift the sky light, but never past what a clear sun bounces into the room.
  const maxLift = (CLOUD_LIFT_CAP * toFill * base.sunI * day) / base.hemi;
  const skyLight = base.hemi * (1 + Math.min(hemiFactor - 1, maxLift)) * nightDim;
  const fill = sunTotal * toFill;
  const hemiIntensity = skyLight + fill;

  const overcastSun = hexToLinear('#e4e7ea');
  const sunColor = mixRgb(base.sun, overcastSun, 0.6 * cloud * day);

  const grey = (c: Rgb): Rgb => [luminance(c), luminance(c), luminance(c)];
  // The bounced sun and the glow carry the sun's light into the soft light: the hemisphere takes
  // on its colour (and brightness) in proportion, most of all from below, where the sunlit floor
  // sends it. At night this is what keeps the moonlit home readable without a directional moon.
  const share = hemiIntensity > 0 ? fill / hemiIntensity : 0;
  const tint = (c: Rgb, k: number): Rgb => mixRgb(c, sunColor, clamp(k));
  const hemiSky = tint(mixRgb(base.sky, grey(base.sky), 0.7 * cloud), share * (1 - 0.5 * fade));
  const hemiGround = tint(mixRgb(base.ground, grey(base.ground), 0.4 * cloud), share);

  return {
    sunColor: linearToHex(sunColor),
    sunIntensity: round3(sunIntensity),
    hemiSky: linearToHex(hemiSky),
    hemiGround: linearToHex(hemiGround),
    hemiIntensity: round3(hemiIntensity),
    exposure: round3(base.exposure),
    lampGain: round3(Math.min(1, base.lampGain + 0.25 * lost)),
    shadowSoftness: round3(clamp(1 - discUp * clamp(direct) * (1 - 0.3 * cloud))),
  };
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
