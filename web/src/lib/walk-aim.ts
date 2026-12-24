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
