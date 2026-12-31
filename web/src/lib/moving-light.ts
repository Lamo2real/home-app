/**
 * Moving light (docs/LIVE-SUN.md "Moving light", CONTRACT.md "v1.29" effects): how each of a lamp's own effects looks and
 * moves in the 3D home, and what to send for it. Pure. A real lamp plays its effect by itself; this is its picture.
 */
import type { Light, LightEffect, LightTarget } from '../../../shared/contract';
import { lightRgb } from './color';

export type Rgb = readonly [number, number, number];
/** Two pictures of the same home are mixed: the light at its highest, and at its lowest. sRGB, 0..1. */
export type MovingLook = {
  high: Rgb; low: Rgb;
  /** How strong the lowest is against the highest. */
  floor: number;
  /** `flame`: restless, with sudden dips. `embers`: broad and deep. `wave`: slow, one light passing into the other. `glint`: calm, with short bright moments. */
  way: 'flame' | 'embers' | 'wave' | 'glint';
};

// (A flame's colours are those of a glowing body, 2700 K down to 2000 K: any other orange is pink on a white wall.)
const LOOKS: Record<string, MovingLook> = {
  candle: { high: [1, 0.64, 0.32], low: [1, 0.585, 0.18], floor: 0.22, way: 'flame' },
  fire: { high: [1, 0.59, 0.19], low: [1, 0.55, 0.1], floor: 0.12, way: 'embers' },
  sparkle: { high: [1, 0.93, 0.8], low: [1, 0.8, 0.58], floor: 0.5, way: 'glint' },
  glisten: { high: [0.92, 0.96, 1], low: [0.72, 0.82, 1], floor: 0.55, way: 'glint' },
  opal: { high: [1, 0.8, 0.88], low: [0.7, 0.88, 0.95], floor: 0.75, way: 'wave' },
  prism: { high: [1, 0.35, 0.6], low: [0.2, 0.75, 1], floor: 0.8, way: 'wave' },
  sunbeam: { high: [1, 0.88, 0.6], low: [1, 0.62, 0.3], floor: 0.5, way: 'wave' },
  underwater: { high: [0.25, 0.9, 0.95], low: [0.08, 0.35, 0.95], floor: 0.5, way: 'wave' },
  enchant: { high: [0.85, 0.45, 1], low: [0.4, 0.3, 1], floor: 0.5, way: 'wave' },
  cosmos: { high: [0.6, 0.55, 1], low: [0.15, 0.12, 0.6], floor: 0.35, way: 'glint' },
};

/** What a lamp plays now, when it is on and it is one the 3D home can show. */
export function movingOf(l: Pick<Light, 'on' | 'reachable' | 'effect'>): { look: MovingLook; speed: number } | null {
  const name = l.on && l.reachable ? l.effect?.name : undefined, look = name ? LOOKS[name] : undefined;
  return look ? { look, speed: l.effect?.speed ?? 0.5 } : null;
}

/** The colour a lamp shows at its highest while it plays this; null: nothing Lumen has a picture for. */
export function movingRgb(e: LightEffect | null | undefined): Rgb | null {
  const look = e ? LOOKS[e.name] : undefined;
  return look ? tintOf(e!) ?? look.high : null;
}
/** The colour or the white picked for an effect. */
export const tintOf = (e: LightEffect): Rgb | null => (e.xy ? lightRgb({ colorMode: 'xy', xy: e.xy, mirek: null }) : e.mirek !== undefined ? lightRgb({ colorMode: 'ct', xy: null, mirek: e.mirek }) : null);

/** An effect with a colour of its own chosen moves between that colour and a deeper one. */
export function tinted(look: MovingLook, tint: Rgb | null): MovingLook {
  return tint ? { ...look, high: tint, low: tint.map((v) => v * v) as unknown as Rgb } : look;
}

const hash = (n: number) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
/** Smooth noise, 0..1, one wish a unit of `x`. */
const noise = (x: number, seed: number) => {
  const i = Math.floor(x), f = x - i, k = f * f * (3 - 2 * f);
  return hash(i + seed * 57.3) * (1 - k) + hash(i + 1 + seed * 57.3) * k;
};

/**
 * How high the light is at `t` seconds, 0 (lowest) .. 1. Every lamp has a `seed`, so no two move alike. The large swings
 * are never faster than three a second, and what is faster is small: nothing here flashes (WCAG 2.3.1).
 */
export function beat(way: MovingLook['way'], t: number, seed: number, speed = 0.5): number {
  const s = t * (0.55 + speed * 0.9) + seed * 13.7;
  if (way === 'flame') {
    // Mostly tall and trembling; now and then a draught takes it down.
    const draught = Math.max(0, noise(s * 0.55, seed + 3) - 0.62) / 0.38;
    return clamp(0.62 + 0.38 * noise(s * 1.9, seed) + 0.1 * (noise(s * 7, seed + 1) - 0.5) - 0.72 * draught);
  }
  if (way === 'embers') return clamp(0.08 + 0.92 * (0.62 * noise(s * 1.5, seed) + 0.38 * noise(s * 2.7, seed + 2)) + 0.12 * (noise(s * 7, seed + 1) - 0.5));
  if (way === 'glint') return clamp(0.3 + 0.25 * noise(s * 0.6, seed) + 0.75 * Math.max(0, noise(s * 1.8, seed + 5) - 0.6) / 0.4);
  return 0.5 - 0.5 * Math.cos(s * 0.9 + 1.2 * noise(s * 0.3, seed));
}
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** Names a lamp may offer that Lumen has a picture for. */
export const canMove = (l: Pick<Light, 'effects'>, known: readonly string[]) => !!l.effects?.some((e) => known.includes(e));

/**
 * The same for a whole room: a lamp that cannot play it does not go on with something else. By a fire it plays a candle
 * when it can; else it stands still. Stopping, or another speed for what plays already, is for lamps that are on: none is
 * switched on by it.
 */
export function moveRoom(all: readonly { light: Light; on: boolean; effect?: LightEffect | null }[], name: string, speed?: number): Record<string, LightTarget> {
  const plays = (l: { on: boolean; effect?: LightEffect | null }) => l.on && !!l.effect && l.effect.name !== 'no_effect';
  const lamps = name === 'no_effect' ? all.filter(plays) : all.some((l) => plays(l) && l.effect!.name === name) ? all.filter((l) => l.on) : all;
  const cannot = name === 'no_effect' ? [] : lamps.filter(({ light }) => light.effects?.length && !light.effects.includes(name));
  const beside = name === 'fire' ? moveTargets(cannot, 'candle', speed) : {};
  const stop = moveTargets(cannot.filter(({ light, effect }) => !beside[light.id] && !!effect && effect.name !== 'no_effect'), 'no_effect');
  return { ...stop, ...beside, ...moveTargets(lamps, name, speed) };
}

/**
 * What to send so these lamps play `name` ('no_effect': stand still), each as far as it can. One that already plays it
 * keeps the colour picked for it.
 */
export function moveTargets(lamps: readonly { light: Light; effect?: LightEffect | null }[], name: string, speed?: number): Record<string, LightTarget> {
  return Object.fromEntries(lamps.filter(({ light }) => (name === 'no_effect' ? !!light.effects?.length : light.effects?.includes(name))).map(({ light, effect }) => {
    const now = effect?.name === name ? effect : undefined;
    const tint = now?.xy ? { xy: now.xy } : now?.mirek !== undefined ? { mirek: now.mirek } : {};
    return [light.id, { on: true, effect: { name, ...tint, ...(speed === undefined || !light.effectColour ? {} : { speed }) } }];
  }));
}
