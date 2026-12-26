/**
 * The moods of the light (docs/LIVE-SUN.md "The moods"): for each, which prepared sky stands overhead, how strong the sun
 * and the sky are, and how a camera would take the picture from the street, from above into the open home, and standing in
 * a room. The five fixed moods, and Live's, which slides from one to the next with the sun's height and the clouds, so no
 * 30-second step of Live is ever a jump. Numbers only: nothing is drawn here.
 */
import * as THREE from 'three';
import type { TimeOfDay } from '../../../../shared/contract';
import { kelvinToRgb } from '../../lib/color';
import type { ResolvedSky } from '../sun';
import { clamp01, smoothstep } from './ease';

export type Rgb = [number, number, number];
export type SkyName = 'morning' | 'day' | 'low' | 'winter' | 'golden' | 'blue' | 'night' | 'overcast';

/** How a camera takes the picture. `lamp`: the lamps' strength in it; `adapt`: how far the eye gets used to the lamps that are on. */
export type Look = { exposure: number; lamp: number; wb: Rgb; adapt: number };
export type Mood = {
  /** The prepared sky overhead. */
  sky: SkyName;
  /** The sun's (or moon's) colour, linear, and its light on a surface that faces it. */
  sun: Rgb; sunE: number;
  /** How much stronger the moon is in the rooms than in the street, whose picture is taken for the lamps. */
  moonIn?: number;
  /** The sky's light on flat ground, its tint, and how much of its own colour it keeps. */
  skyE: number; tint: Rgb; sat: number;
  /** The street, seen from anywhere. */
  out: { exposure: number; wb: Rgb };
  /** Into the open home from above; `sky`: how strong the sky's light is in there. */
  home: Look & { sky: number };
  /** Standing in a room; `view`: the outside through the windows, against how the street is seen from outside. */
  walk: Look & { view: number };
  /** How many windows are lit, 0..1, and the street lamps. */
  lit: number; street: number;
  /** Haze per metre, and the sun's disc, degrees. */
  haze: number; disc: number;
};

/** A picture's exposure on top of every mood's own: the tone curve's middle. */
export const EXPOSURE = 1.45;

export const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
export const linear = (css: string): Rgb => new THREE.Color(css).toArray() as Rgb;
const NONE: Rgb = [1, 1, 1];

/** A camera's white balance for light of colour `c`, `amount` of the way (1: that light turns white). Brightness stays. */
export function balance(c: Readonly<Rgb>, amount: number): Rgb {
  const g = c.map((v) => Math.pow(Math.max(v, 0.02), -amount)) as Rgb;
  const n = lum(c) / lum([c[0] * g[0], c[1] * g[1], c[2] * g[2]]);
  return [g[0] * n, g[1] * n, g[2] * n];
}

/** A black body's colour at `k` kelvin, linear rgb (lib/color.ts's own fit, so a lamp and its white agree). */
const planck = (k: number): Rgb => new THREE.Color().setRGB(...kelvinToRgb(k), THREE.SRGBColorSpace).toArray() as Rgb;

/** The white nearest to a light's colour, and how white the light is: 1 for warm, plain and cool white, toward 0 the more it is a colour of its own. */
export function whiteOf(c: Readonly<Rgb>): { white: Rgb; share: number; kelvin: number } {
  const e = 1e-4, [r, g, b] = c, m = Math.max(r, g, b);
  if (!(m > 1e-6)) return { white: NONE, share: 1, kelvin: 6500 };
  const want = Math.log((r + e * m) / (b + e * m));
  let lo = 1500, hi = 15000;
  for (let i = 0; i < 24; i++) {
    const k = Math.sqrt(lo * hi), q = planck(k);
    if (Math.log((q[0] + e) / (q[2] + e)) > want) lo = k; else hi = k;
  }
  const kelvin = Math.sqrt(lo * hi), white = planck(kelvin);
  const green = (q: readonly number[]) => Math.log((q[1]! + e) / Math.sqrt((q[0]! + e) * (q[2]! + e)));
  const off = green([r / m, g / m, b / m]) - green(white);
  return { white, share: Math.exp(-((off / 0.45) ** 2)), kelvin };
}

/**
 * The white balance for the light that is really there. Warm and cool white count as white, `amount` of the way; a
 * coloured lamp stays coloured: the further its light is from any white, the less the eye gets used to it. Nor does it
 * ever get quite used to candlelight: a lamp at 2200 K stays warmer than one at 2700 K.
 */
export function adaptTo(c: Readonly<Rgb>, amount: number): Rgb {
  if (!(Math.max(...c) > 1e-6) || amount <= 0) return NONE;
  const { white, share, kelvin } = whiteOf(c);
  return balance(white, amount * share * Math.min(1, Math.max(0.45, (kelvin - 1100) / 1500)));
}

/** What a lamp has to throw so its colour comes out right in a picture with balance `wb`: a white lamp its own light (the balance is for whites), a coloured one the balance taken out again. */
export function lampLight(c: Readonly<Rgb>, wb: Readonly<Rgb>): Rgb {
  const own = 1 - whiteOf(c).share;
  return own < 0.01 ? [...c] : c.map((v, i) => v * Math.pow(Math.max(0.05, wb[i]!), -own)) as Rgb;
}

/** The five fixed moods. */
export const MOODS: Record<TimeOfDay, Mood> = {
  sunrise: {
    sky: 'morning', sun: linear('#ffc490'), sunE: 1.9, skyE: 0.72, tint: [1, 0.97, 0.98], sat: 0.8,
    out: { exposure: 1.65, wb: balance([1, 0.86, 0.72], 0.4) },
    home: { exposure: 1.45, lamp: 0.35, wb: balance([1, 0.8, 0.62], 0.5), adapt: 0, sky: 1 },
    walk: { exposure: 9, lamp: 0.1, wb: balance([1, 0.8, 0.62], 0.5), adapt: 0, view: 2 },
    lit: 0.3, street: 0, haze: 0.0016, disc: 0.35,
  },
  afternoon: {
    sky: 'day', sun: linear('#ffecd2'), sunE: 7.2, skyE: 1.15, tint: [1.02, 1, 0.97], sat: 0.66,
    out: { exposure: 1.72, wb: NONE },
    home: { exposure: 1.7, lamp: 0.16, wb: NONE, adapt: 0, sky: 1 },
    walk: { exposure: 9.4, lamp: 0.013, wb: NONE, adapt: 0, view: 3 },
    lit: 0, street: 0, haze: 0.0009, disc: 0.3,
  },
  sunset: {
    sky: 'golden', sun: linear('#ffa468'), sunE: 1.7, skyE: 0.62, tint: [1.05, 0.95, 0.95], sat: 0.85,
    out: { exposure: 1.68, wb: balance([1, 0.8, 0.6], 0.3) },
    home: { exposure: 1.4, lamp: 0.6, wb: balance([1, 0.7, 0.45], 0.45), adapt: 0, sky: 1 },
    walk: { exposure: 5, lamp: 0.22, wb: balance([1, 0.7, 0.45], 0.45), adapt: 0, view: 1.5 },
    lit: 0.55, street: 0.25, haze: 0.0016, disc: 0.35,
  },
  blue_hour: {
    sky: 'blue', sun: linear('#8fa4d8'), sunE: 0, skyE: 0.18, tint: [0.98, 0.98, 0.98], sat: 0.36,
    out: { exposure: 4, wb: balance([1, 0.72, 0.5], 0.15) },
    home: { exposure: 1.2, lamp: 1, wb: NONE, adapt: 0.56, sky: 1.6 },
    walk: { exposure: 2, lamp: 1, wb: NONE, adapt: 0.72, view: 0.4 },
    lit: 1, street: 0.8, haze: 0.0014, disc: 2,
  },
  night: {
    // A town at night is lit by its lamps and windows. The moon only tells a roof's two sides apart: any stronger, and its shadows make a grey day of it.
    sky: 'night', sun: linear('#bccbe8'), sunE: 0.13, skyE: 0.019, moonIn: 4.8, tint: [0.94, 0.99, 1.09], sat: 0.22,
    out: { exposure: 6.6, wb: balance([1, 0.62, 0.34], 0.14) },
    home: { exposure: 1.35, lamp: 1, wb: NONE, adapt: 0.85, sky: 2.2 },
    walk: { exposure: 2.75, lamp: 1, wb: NONE, adapt: 0.88, view: 0.44 },
    lit: 1, street: 1, haze: 0.0011, disc: 4,
  },
};

/** A sun weaker than this is not worth a shadow: no picture counts it. */
export const SUN_LEAST = 0.05;

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** Between two strengths of light, as the eye counts them: in equal steps of times, not of plus. */
const geo = (a: number, b: number, k: number) => (a > 1e-4 && b > 1e-4 ? a * Math.pow(b / a, k) : lerp(a, b, k));
const geo3 = (a: Rgb, b: Rgb, k: number): Rgb => [geo(a[0], b[0], k), geo(a[1], b[1], k), geo(a[2], b[2], k)];
export const mix3 = (a: Rgb, b: Rgb, k: number): Rgb => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];

/** One mood `k` of the way to another. The sky's picture is the nearer one's: a picture does not mix, the light does. */
export function mixMood(a: Mood, b: Mood, k: number): Mood {
  if (k <= 0) return a;
  if (k >= 1) return b;
  const look = <L extends Look>(p: L, q: L): L => {
    const out = { ...p, exposure: geo(p.exposure, q.exposure, k), lamp: geo(p.lamp, q.lamp, k), wb: geo3(p.wb, q.wb, k), adapt: lerp(p.adapt, q.adapt, k) };
    return out;
  };
  return {
    sky: k < 0.5 ? a.sky : b.sky,
    sun: mix3(a.sun, b.sun, k), sunE: lerp(a.sunE, b.sunE, k),
    skyE: geo(a.skyE, b.skyE, k), tint: mix3(a.tint, b.tint, k), sat: lerp(a.sat, b.sat, k),
    out: { exposure: geo(a.out.exposure, b.out.exposure, k), wb: geo3(a.out.wb, b.out.wb, k) },
    home: { ...look(a.home, b.home), sky: geo(a.home.sky, b.home.sky, k) },
    walk: { ...look(a.walk, b.walk), view: geo(a.walk.view, b.walk.view, k) },
    lit: lerp(a.lit, b.lit, k), street: lerp(a.street, b.street, k),
    haze: lerp(a.haze, b.haze, k), disc: lerp(a.disc, b.disc, k),
  };
}

/**
 * A day mood with the camera opened up by `open`: a low sun is still day, there is only less of it. Standing in a room it
 * opens by `room`: the less sun there is on the ground outside, the less of it comes in at the window.
 */
const opened = (open: number, m: Partial<Mood>, room = open): Mood => {
  const A = MOODS.afternoon;
  return { ...A, out: { ...A.out, exposure: A.out.exposure * open }, home: { ...A.home, exposure: A.home.exposure * open }, walk: { ...A.walk, exposure: A.walk.exposure * room }, ...m };
};

/** Clear skies by the sun's height, degrees; between two the light slides. */
const KEYS: { el: number; mood: (morning: boolean) => Mood }[] = [
  { el: -7, mood: () => MOODS.night },
  { el: -4.5, mood: () => ({ ...MOODS.blue_hour, skyE: 0.13, out: { ...MOODS.blue_hour.out, exposure: 3.8 } }) },
  { el: -1, mood: () => ({ ...MOODS.blue_hour, skyE: 0.3, out: { ...MOODS.blue_hour.out, exposure: 3.2 }, lit: 0.8, street: 0.5 }) },
  { el: 1, mood: (am) => { const m = am ? MOODS.sunrise : MOODS.sunset; return { ...m, sunE: 0.5, out: { ...m.out, exposure: 1.4 }, lit: 0.35, street: 0.1 }; } },
  { el: 5, mood: () => opened(1.95, { sky: 'winter', skyE: 0.64, sunE: 1.9, sat: 0.8 }, 2.8) },
  { el: 12, mood: () => opened(1.85, { sky: 'winter', skyE: 0.69, sunE: 3.9, sat: 0.8 }, 2.35) },
  { el: 13, mood: () => opened(1.8, { sky: 'low', skyE: 0.7, sunE: 4, sat: 0.75 }, 2.27) },
  { el: 30, mood: () => opened(1.08, { sky: 'low', skyE: 0.9, sunE: 5.6 }, 1.2) },
  { el: 42, mood: () => MOODS.afternoon },
];

/** The clear sky's mood with the sun `el` degrees up. */
export function clearMood(el: number, morning: boolean): Mood {
  let i = 0;
  while (i < KEYS.length - 1 && KEYS[i + 1]!.el <= el) i++;
  const a = KEYS[i]!, b = KEYS[i + 1];
  if (!b || el <= a.el) return a.mood(morning);
  return mixMood(a.mood(morning), b.mood(morning), (el - a.el) / (b.el - a.el));
}

/** How far the sun is veiled, 0 clear .. 1 gone: what is left of the sharp shadows it would throw (lib/sun.ts liveSky). */
function veilOf(s: ResolvedSky, el: number): number {
  const up = smoothstep(-1, 2, el);
  return up > 0.02 ? clamp01(1 - (1 - s.shadowSoftness) / up) : 0;
}

/** Live's mood (docs/LIVE-SUN.md): the sun's height and colour and the clouds as they are now; `morning`: the sun is still rising. */
export function liveMood(s: ResolvedSky, morning: boolean): Mood {
  const el = (Math.asin(THREE.MathUtils.clamp(s.direction.y, -1, 1)) * 180) / Math.PI;
  const clear = { ...clearMood(el, morning) }, veil = veilOf(s, el);
  const own = smoothstep(-0.5, 3, el);
  const sun = mix3(clear.sun, linear(s.sunColor), own);
  // Under a grey sky there are no shadows to speak of, and the light is even and white.
  const grey = smoothstep(0.35, 0.85, veil) * own;
  const k = clamp01(el / 30);
  // The sun comes up from nothing over 4 degrees, so that no step of it shows: under the horizon it (and the moon, whose place Live does not know) throws no light.
  // Where the moon would be, Live has the sky alone: a little more of it, or its night is darker than the fixed one.
  clear.skyE *= 1 + 0.45 * smoothstep(-4.5, -7, el);
  clear.sunE *= s.castShadow ? smoothstep(0, 4, el) : 0;
  const cloudy = opened(1.32 + 0.9 * (1 - k), { sky: 'overcast', skyE: 0.55 + 0.7 * k, tint: NONE, sat: 0.5, sunE: 0.3 * s.sunIntensity, disc: 4, haze: 0.0022 }, 1.2 * (1.32 + 0.9 * (1 - k)));
  // (The clear day's exposure outside is made for the sun; under cloud there is none to make room for, and the eye opens: a grey day is even and light, not dusk.)
  cloudy.out = { ...cloudy.out, exposure: cloudy.out.exposure * 1.2 };
  cloudy.lit = lerp(0.3, 0.1, k);
  return mixMood({ ...clear, sun, sunE: clear.sunE * (1 - 0.5 * veil * own) }, { ...cloudy, sun }, grey);
}

/** How far apart two moods are as pictures: the largest share any of the light in them changes by. */
export function moodStep(a: Mood, b: Mood): number {
  if (a.sky !== b.sky) return 1;
  // What a white thing gets in the street, in the open home and in a room, from the sun and from the sky; then the lamps.
  const lights = (m: Mood) => [
    ...m.sun.map((c) => c * m.sunE * m.out.exposure), ...m.tint.map((c) => c * m.skyE * m.out.exposure), m.sunE * m.home.exposure,
    m.skyE * m.home.exposure * m.home.sky, m.skyE * m.walk.exposure, m.lit, m.street, m.home.lamp * m.home.exposure, m.walk.lamp * m.walk.exposure,
  ];
  const p = lights(a), q = lights(b);
  return Math.max(...p.map((v, i) => Math.abs(v - q[i]!) / Math.max(v, q[i]!, 0.2)));
}

/** Where a fixed mood's sun stands: degrees round from the way the building faces you, and up. It lights one of the two walls you see. */
export const PRESET_SUN: Record<TimeOfDay, [number, number]> = {
  sunrise: [-62, 9], afternoon: [-60, 41], sunset: [-58, 8], blue_hour: [-50, 40], night: [-60, 38],
};

/** How far round from where you look the afternoon's sun may stand, degrees. Nearer than this the walls are lit flat and pale, every shadow hidden behind what throws it; further than the most it is behind the house, and every wall you see is in the shade. */
const FLANK = { least: 50, most: 125 } as const;

/**
 * The azimuth PRESET_SUN turns from, for a house that says from which side it is seen (`seen`): `home` (from the
 * building's middle to the home's) where that leaves the sun on your flank, else turned so that it does. Radians.
 */
export function litFrom(home: number, seen: number): number {
  const rad = Math.PI / 180, turn = PRESET_SUN.afternoon[0] * rad;
  const round = Math.atan2(Math.sin(home + turn - seen), Math.cos(home + turn - seen)), far = Math.abs(round) / rad;
  if (far >= FLANK.least && far <= FLANK.most) return home;
  return seen + (round < 0 ? -1 : 1) * Math.min(FLANK.most - 5, Math.max(FLANK.least + 5, far)) * rad - turn;
}
