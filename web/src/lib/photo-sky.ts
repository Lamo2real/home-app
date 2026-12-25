/**
 * The light of the sky in a photograph (docs/LOOK.md "Photographs"): from bright day to moonlight, from the same sun and
 * clouds the rest of the interface follows. Steps are coarse on purpose, so a photograph is only made again when the
 * light has really changed: 5 degrees of sun (about 20 minutes), four steps of cloud, and one step for the whole night.
 * Pure.
 */
import type { P3, RGB3 } from './photo-rays';

export type SkyIn = { altitude: number; dir: P3; direct: number };
export type PhotoSky = {
  zenith: RGB3; horizon: RGB3; ground: RGB3;
  /** A little light from everywhere. */
  amb: RGB3;
  sun: RGB3 | null;
  /** Towards the sun. */
  dir: P3;
  /** 0 night .. 1 day. */
  day: number;
  /** 0..1: how much of a sunset there is: strongest with the sun at the edge of a clear sky. */
  low: number;
};

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** A town at night: its street lamps warm the sky a little. */
const NIGHT = { zenith: [0.0078, 0.0072, 0.0068], horizon: [0.026, 0.022, 0.018], ground: [0.02, 0.014, 0.007], amb: [0.03, 0.024, 0.017] } as const;
const DAY = { zenith: [9.8, 12, 15], horizon: [10, 10.8, 11.4], ground: [4.2, 4, 3.4], amb: [0.22, 0.22, 0.21] } as const;
/** Below this the whole night is one light, degrees. */
export const NIGHT_BELOW = -6;

/** The sky in steps: what a photograph's key says, and the light it is taken in. */
export function skyStep(s: SkyIn): SkyIn & { key: string } {
  if (s.altitude < NIGHT_BELOW) return { altitude: -20, dir: [0, 1, 0], direct: 0, key: 'night' };
  const flat = Math.hypot(s.dir[0], s.dir[2]);
  const up = Math.atan2(s.dir[1], flat) * (180 / Math.PI), way = Math.atan2(s.dir[0], s.dir[2]) * (180 / Math.PI);
  const alt = Math.round(s.altitude / 5) * 5, u = Math.max(3, Math.round(up / 5) * 5), w = (Math.round(way / 5) * 5 + 360) % 360;
  const direct = alt > -3 ? Math.round(clamp(s.direct) * 4) / 4 : 0;
  const a = (u * Math.PI) / 180, b = (w * Math.PI) / 180;
  return { altitude: alt, dir: [Math.sin(b) * Math.cos(a), Math.sin(a), Math.cos(b) * Math.cos(a)], direct, key: direct ? `${alt}/${u}/${w}/${direct}` : `${alt}/-` };
}

export function photoSky(s: SkyIn): PhotoSky {
  const day = smooth(-7, 14, s.altitude), sunk = 1 - smooth(3, 16, s.altitude);
  const low = (1 - smooth(-1, 14, s.altitude)) * smooth(-8, -2, s.altitude) * (0.35 + 0.65 * s.direct);
  const mix = (a: RGB3, b: RGB3): RGB3 => [0, 1, 2].map((i) => Math.exp(Math.log(a[i]!) * (1 - day) + Math.log(b[i]!) * day)) as unknown as RGB3;
  const tint = (c: RGB3, t: RGB3, k: number): RGB3 => [0, 1, 2].map((i) => c[i]! * (1 + (t[i]! - 1) * k)) as unknown as RGB3;
  const horizon = tint(mix(NIGHT.horizon, DAY.horizon), [1.35, 0.95, 0.62], low);
  // Clouds: the blue goes out of the sky above and it turns as bright as the edge.
  const zenith = tint(mix(NIGHT.zenith, DAY.zenith), [1.35, 1.12, 0.84], (1 - s.direct) * day);
  const strong = smooth(-1, 12, s.altitude) * s.direct;
  return {
    zenith, horizon, ground: tint(mix(NIGHT.ground, DAY.ground), [1.2, 0.96, 0.72], low), amb: mix(NIGHT.amb, DAY.amb),
    sun: strong > 0.02 ? (tint([62, 57, 48], [0.95, 0.56, 0.24], sunk).map((v) => v * strong) as unknown as RGB3) : null,
    dir: s.dir, day, low,
  };
}

/** How bright a room comes out by day: as the 3D home itself does, whose white walls are white. */
export const DAY_LOOK = 0.6;
/**
 * What is left of a lamp's light on walls and floors next to the light of the sky: by day hardly a tint, as when you walk
 * there (engine/light/moods.ts `walk.lamp`); a room full of warm lamps came out pink all over. After dark all of it.
 */
export const lampShare = (day: number): number => 1 - 0.88 * day;
/**
 * How much the picture is lifted, from its average brightness: a bright scene stays brighter, a night light stays dim.
 * `lit`: 1 with a lamp of the room itself on, 0.5 with only a light from the next room, 0 with none: after dark a room
 * with its lamps off has to look like one.
 */
export function exposure(average: number, day: number, lit = 1, dim = 0, keen = 0): number {
  const a = Math.log(Math.max(1e-4, average));
  // A low lamp of the room's own is still seen to be on: a night light is dim, never black.
  const dark = Math.max(Math.log(0.34 + 0.1 * lit) - 0.42 * a, lit === 1 ? Math.log(0.07) - a : -Infinity) + Math.log(1 - 0.62 * dim) + Math.log(1 + 0.95 * keen);
  return Math.exp(dark * (1 - day) + (Math.log(DAY_LOOK) - a) * day);
}
/**
 * How low a room's own lamps burn, 0 .. 1 (`level`: the strongest of them, 0 .. 1; none on: 0). Low light looks low in its
 * picture: darker, and as warm as a small flame, where the eye gets used to a bright warm lamp and sees it as white.
 * `small`: a picture as small as a stamp, where only a night light may be that dark: a dinner at 15 % has to be made out.
 */
export const dimness = (level: number, small = false): number => (level > 0 ? 1 - (small ? smooth(0.05, 0.15, level) : smooth(0.08, 0.4, level)) : 0);
/** How much a low light that is no night light, a dinner's, is lifted in a picture as small as a stamp, 0 .. 1. */
export const lifted = (level: number): number => (level > 0 ? smooth(0.05, 0.15, level) * (1 - smooth(0.15, 0.4, level)) : 0);
/** How white a lamp's light is, 0 .. 1: light to work by is cool, light to read by is warm. */
export const coolness = ([r, , b]: RGB3): number => (r > 0 && b <= r ? smooth(0.24, 0.42, b / r) : 0);
/** How near full its lamps are, 0 .. 1: light to read or work by has a bright picture, beside a cosy evening's. */
export const brightness = (level: number): number => smooth(0.55, 0.85, level);
/**
 * What counts as white: daylight by day; after dark only half way to lamplight, so a warm scene is golden, reading light is
 * nearly white and work light is cool, side by side.
 */
export const whiteBalance = (day: number, dim = 0): RGB3 => { const k = dim * (1 - day); return [0.78 + 0.25 * day + 0.1 * k, 1, 1.6 - 0.64 * day - 0.12 * k]; };
/** Where the eye pulls a very warm lamp to after dark. */
const SOFT_WHITE: RGB3 = [1, 0.55, 0.26];
/**
 * A lamp's colour (linear) as you see it in a dark room: the eye gets used to warm light, the more the warmer it is. So
 * a night light is a soft amber and not an orange fog, and white tiles stay tiles. Coloured and white lamps keep theirs.
 */
export function seenLamp(rgb: RGB3, day: number): RGB3 {
  const [r, g, b] = rgb;
  if (!(r >= g && g >= b && g > 0.18 * r)) return rgb;
  const k = clamp((0.55 - g / r) * 2.2, 0, 0.65) * (1 - day);
  return [r, g + (SOFT_WHITE[1] * r - g) * k, b + (Math.max(b, SOFT_WHITE[2] * r) - b) * k];
}
