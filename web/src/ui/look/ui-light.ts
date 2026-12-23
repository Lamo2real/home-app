/**
 * The light on the interface, worked out from the light on the home (docs/LOOK.md "One light"). Pure: no clock, no
 * DOM. The whole interface hangs on one wall that the same sun lights as the home: a low sun throws long shadows to
 * one side, clouds make them soft, after dark the plates are dark and the lamps do the lighting.
 */
import type { TimeOfDay } from '../../../../shared/contract';

/** Light plates or dark plates. Sunset is "day", warmed: the two are never mixed with the dark set. */
export type Finish = 'day' | 'night';

export type SkyLight = {
  /** Height of the sun, degrees. */
  altitude: number;
  /** Towards the sun in the plan's axes: x right, y up, z down the plan. */
  dir: readonly [number, number, number];
  /** 0..1: how much of the sun gets through the clouds. */
  direct: number;
};

export type UiLight = {
  finish: Finish;
  /** 0 = midday colours, 1 = sunset colours. */
  warm: number;
  /** Where the light comes from: -1 left .. 1 right, and 0.5 (low) .. 1 (above). Never from below. */
  lx: number;
  ly: number;
  /** How far a shadow falls, and how soft it is. */
  reach: number;
  soft: number;
  /** How much a lamp's own light shows on the wall round it. */
  spill: number;
  /** 0..1: how much light the lamps that are on give together. */
  lamps: number;
};

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const r2 = (v: number) => Math.round(v * 100) / 100 + 0; // + 0: never -0

/** The five fixed skies. The sun heights are chosen for the interface; the directions are the engine's (SKIES). */
export const FIXED_SKY: Record<TimeOfDay, SkyLight> = {
  sunrise: { altitude: 3.5, dir: [6, 3.2, 4], direct: 1 },
  afternoon: { altitude: 45, dir: [3, 9, 5], direct: 1 },
  sunset: { altitude: 2, dir: [-7, 2.6, 3], direct: 1 },
  blue_hour: { altitude: -5, dir: [-5, 4, -4], direct: 0 },
  night: { altitude: -20, dir: [-3, 8, -5], direct: 0 },
};

/** Where Home's camera stands until the engine says so (radians round the upright axis). */
export const HOME_HEADING = -0.62;

/** Dark below -3 degrees, light again above -1: around the switch-over it never flips back and forth. */
export const DARK_BELOW = -3;
export const LIGHT_ABOVE = -1;

/**
 * `lampLevel`: 0..1. `heading`: Home's first camera angle, a constant, so turning the home by hand never moves the
 * shadows on the buttons. `was`: the finish on screen now.
 */
export function uiLight(sky: SkyLight, lampLevel = 0, heading = HOME_HEADING, was: Finish | null = null): UiLight {
  const alt = sky.altitude, d = clamp(sky.direct);
  const finish: Finish = was === 'night' ? (alt > LIGHT_ABOVE ? 'day' : 'night') : alt < DARK_BELOW ? 'night' : 'day';
  const lamps = r2(clamp(lampLevel));
  if (finish === 'night') return { finish, warm: 0, lx: -0.25, ly: 1, reach: 0.15, soft: 1, spill: 1, lamps };
  const h = Math.hypot(sky.dir[0], sky.dir[2]) || 1;
  const side = clamp((sky.dir[0] * Math.cos(heading) - sky.dir[2] * Math.sin(heading)) / h, -1, 1);
  const low = 1 - smooth(3, 32, alt);
  return {
    finish,
    warm: r2((1 - smooth(1, 9, alt)) * (0.3 + 0.7 * d)),
    lx: r2(side * (0.25 + 0.7 * d)),
    ly: r2(1 - 0.5 * low * d),
    reach: r2(0.15 + 0.85 * low * d),
    soft: r2(0.35 + 0.65 * (1 - d) + 0.15 * (1 - low) * d),
    spill: r2(0.28 + 0.3 * low),
    lamps,
  };
}

/** The lamps that are on, as one level: four lamps at full light the whole wall. */
export function lampLevel(lights: readonly { on: boolean; brightness: number; reachable?: boolean }[]): number {
  return clamp(lights.reduce((n, l) => n + (l.on && l.reachable !== false ? l.brightness : 0), 0) / 400);
}

/** What goes on <html>: numbers only, so a change of light never redraws a component. */
export function lightVars(l: UiLight): Record<string, string> {
  return {
    '--lx': String(l.lx), '--ly': String(l.ly), '--reach': String(l.reach), '--soft': String(l.soft),
    '--spill': String(l.spill), '--lamps': String(l.lamps), '--low-sun': `${Math.round(l.warm * 100)}%`,
  };
}
