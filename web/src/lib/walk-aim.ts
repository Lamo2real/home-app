/**
 * Which lamp you mean while you walk (docs/WALK.md "Lamps"), when the dot in the middle is not right on one: a lamp beside
 * you that your hand can reach, or one very near the dot when you aim with a thumb. Pure, so vitest covers it; the engine
 * asks what it can see.
 */
import { canTouch, REACH } from './gait';
import type { Point } from './layout-edit';
import { turnBetween, type Vec3 } from './third-person';

const DEG = Math.PI / 180;

/** A lamp and where its light comes from. */
export type Lamp = { id: string; at: Vec3 };

/** A lamp within reach counts up to this far to the side of where you look; the one you mean already a little further, so it doesn't come and go. */
export const BESIDE = { angle: 55 * DEG, kept: 12 * DEG, over: 0.12 } as const;
/** Aiming with a thumb, a lamp this near the dot is meant (radians), up to this far away (m). */
export const CLOSE_TO_DOT = { angle: 5 * DEG, far: 9 } as const;

/** The lamp your hand would go for: within reach, and nearest to where you look. `was`: the one it was until now. */
export function lampBeside(lamps: readonly Lamp[], me: Point, yaw: number, was: string | null = null): string | null {
  let best: string | null = null, least = Infinity;
  for (const { id, at } of lamps) {
    const kept = id === was, away = Math.hypot(at[0] - me[0], at[2] - me[1]);
    if (kept ? away > REACH.within + BESIDE.over || at[1] < REACH.low || at[1] > REACH.high : !canTouch(me, at)) continue;
    const off = Math.abs(turnBetween(yaw, Math.atan2(me[0] - at[0], me[1] - at[2]))) - (kept ? BESIDE.kept : 0);
    if (off < BESIDE.angle && off < least) { best = id; least = off; }
  }
  return best;
}

/** The lamps near the dot, nearest first, seen from the camera. */
export function lampsByDot(lamps: readonly Lamp[], from: Vec3, yaw: number, pitch: number): Lamp[] {
  const look: Vec3 = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  return lamps.map((l) => {
    const d = l.at.map((v, i) => v - from[i]!) as Vec3, far = Math.hypot(...d);
    return { l, far, off: Math.acos(Math.max(-1, Math.min(1, (d[0] * look[0] + d[1] * look[1] + d[2] * look[2]) / (far || 1)))) };
  }).filter((x) => x.far < CLOSE_TO_DOT.far && x.off < CLOSE_TO_DOT.angle).sort((a, b) => a.off - b.off).map((x) => x.l);
}

/** A box on the screen, px. */
export type Box = { x0: number; y0: number; x1: number; y1: number };
export type Side = 'left' | 'right' | 'over' | 'under';
/** How far the words stand from the lamp, px, and how much more another side must be worth to go there. */
const CARD = { gap: 14, stay: 900 } as const;
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * Where a lamp's words go: beside the lamp, never on it, and as little as can be on you and on what else shows. `area` is
 * the view, `was` the side they are on now: they keep it while it is about as good. On a screen so full that no side is
 * free, they slide along over the lamp, to the edge of the view.
 */
export function wordsBeside([w, h]: readonly [number, number], lamp: Box, you: Box | null, area: Box, taken: readonly Box[], was: Side | null = null): { x: number; y: number; side: Side } {
  const mid = (lamp.x0 + lamp.x1) / 2, clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));
  const level = clamp(lamp.y0 + Math.min((lamp.y1 - lamp.y0) / 2, 40) - h / 2, area.y0, area.y1 - h), middle = clamp(mid - w / 2, area.x0, area.x1 - w);
  const away: Side[] = you && (you.x0 + you.x1) / 2 < mid ? ['right', 'left'] : ['left', 'right'];
  let best = { x: middle, y: level, side: 'over' as Side }, least = Infinity;
  const spots: [Side, number?][] = [[away[0]!], [away[1]!], ['over'], ['under'], ['over', area.x1 - w], ['over', area.x0]];
  for (const [i, [side, slid]] of spots.entries()) {
    const x = slid ?? (side === 'left' ? lamp.x0 - CARD.gap - w : side === 'right' ? lamp.x1 + CARD.gap : middle);
    const y = side === 'over' ? lamp.y0 - CARD.gap - h : side === 'under' ? lamp.y1 + CARD.gap : level;
    const at = { x: clamp(x, area.x0, area.x1 - w), y: clamp(y, area.y0, area.y1 - h) }, box = { x0: at.x, y0: at.y, x1: at.x + w, y1: at.y + h };
    const bad = shared(box, lamp) * 3 + (you ? shared(box, you) : 0) + taken.reduce((n, b) => n + shared(box, b) * 2, 0) + i - (side === was ? CARD.stay : 0);
    if (bad < least) { least = bad; best = { ...at, side }; }
  }
  return best;
}
