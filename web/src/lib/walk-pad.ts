/**
 * A game controller while you walk (docs/WALK.md "A game controller"): what its sticks and buttons ask for. Only pads the
 * browser knows the layout of ("standard"), so a button is always where it says. Pure; ui/walk-pad.ts asks the browser.
 */
import type { WalkInput } from './walk';

const DEG = Math.PI / 180;
export const PAD = {
  /** A stick at rest is never quite in the middle: this much of its way does nothing. */
  dead: 0.15,
  /** A little push turns the view slowly, a full one this fast, radians a second. */
  curve: 1.8, yaw: 180 * DEG, pitch: 100 * DEG,
  /** Nothing pressed: looked at this often, ms. Nothing is drawn for it. */
  every: 62,
} as const;

/** What a press does, once: use the lamp with the line round it, measure the wall in front, change eyes, look straight ahead, the scene before or after, the small map, leave. */
export type PadPress = 'use' | 'measure' | 'eyes' | 'level' | 'before' | 'after' | 'map' | 'leave';
const PRESSES: Record<number, PadPress> = { 0: 'use', 2: 'measure', 3: 'eyes', 4: 'before', 5: 'after', 8: 'map', 9: 'leave', 11: 'level' };
/** Pressing the left stick makes you run until you let it go; so does holding a trigger. */
const RUN_ON = 10, RUN_HELD = [6, 7] as const;

export type PadLike = Pick<Gamepad, 'mapping' | 'connected' | 'axes'> & { buttons: readonly Pick<GamepadButton, 'pressed' | 'value'>[] };
/** What was held down at the last look, and whether you run. */
export type PadWas = { down: readonly number[]; run: boolean };
export const PAD_AT_REST: PadWas = { down: [], run: false };

/** A stick's push, 0 to 1 the way it points: round, so a slanting push is no faster than a straight one. */
export function stickOf(x: number, y: number, curve = 1): [x: number, y: number] {
  const m = Math.hypot(x, y);
  if (!(m > PAD.dead)) return [0, 0];
  const k = Math.min(1, (m - PAD.dead) / (1 - PAD.dead)) ** curve / m;
  return [x * k, y * k];
}

/** `idle`: nothing is touched, and you stand still for all it knows. */
export function readPad(p: PadLike, was: PadWas): { input: WalkInput; presses: PadPress[]; idle: boolean; was: PadWas } {
  const axis = (i: number) => { const v = p.axes[i]; return typeof v === 'number' && Number.isFinite(v) ? v : 0; };
  const [right, back] = stickOf(axis(0), axis(1)), [turn, tip] = stickOf(axis(2), axis(3), PAD.curve);
  const down = p.buttons.flatMap((b, i) => (b.pressed || b.value > 0.5 ? [i] : [])), fresh = down.filter((i) => !was.down.includes(i));
  const walks = !!(right || back), run = walks && (was.run || fresh.includes(RUN_ON)), look = [-turn * PAD.yaw, -tip * PAD.pitch] as const;
  return {
    input: { forward: -back || 0, right, run: run || (walks && RUN_HELD.some((i) => down.includes(i))), look: [look[0] || 0, look[1] || 0] },
    presses: fresh.flatMap((i) => PRESSES[i] ?? []), idle: !walks && !turn && !tip && !down.length, was: { down, run },
  };
}

/** The first pad that can be used. */
export const padIn = <P extends PadLike>(pads: readonly (P | null)[]): P | null => pads.find((p) => !!p && p.connected && p.mapping === 'standard') ?? null;
