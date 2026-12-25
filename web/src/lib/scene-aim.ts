/**
 * Which part of a scene's photograph a low key shows (docs/LOOK.md "Home", the row outside): on so small a picture a whole room
 * tells nothing, so it comes close to the one thing the scene is about: the chair you read in, the television, the lamp over the
 * dinner table. Found in the picture from the plan, so it holds in every home. Pure.
 */
import type { HomeLayout } from '../../../shared/contract';
import { furnitureSize } from './catalog';
import { roomView, sceneShot, viewKnown } from './photo-plan';
import { lampPoint, type P3 } from './photo-rays';
import { inPicture, subjectPieces } from './photo-spot';

/** The middle of the part, 0..1 from the left and the top of the picture, and how many times larger it is drawn. */
export type Aim = { x: number; y: number; zoom: number };

/** How much less a picture of the thing itself is enlarged than one of the whole room. */
const NEARER = 0.65;
/** The lamps to read by, the best first. */
const READ_BY = ['floor_lamp', 'table_lamp'] as const;

export function sceneAim(l: HomeLayout, scene: string, picked: string | null = null): Aim | null {
  const shot = sceneShot(l, `scene:${scene}`, picked);
  // Choosing where the camera stands takes a while: a picture that is there has it worked out already.
  if (!shot || scene === 'night' || scene === 'off' || !viewKnown(l, shot)) return null;
  const view = roomView(l, shot.roomId, shot.of);
  if (!view) return null;
  const { spot, world } = view, roomId = shot.roomId;
  // A picture taken of that one thing shows it large already.
  const nearer = shot.of === 'room' ? 1 : NEARER;
  /** The spots of these that are in the picture, the nearest to the camera first. */
  const near = (points: P3[]) => points
    .map((p) => ({ q: inPicture(spot, p), d: Math.hypot(p[0] - spot.pos[0], p[1] - spot.pos[1], p[2] - spot.pos[2]) }))
    .filter((p) => p.q && Math.abs(p.q.u) < 0.98 && Math.abs(p.q.v) < 0.98).sort((a, b) => a.d - b.d).map((p) => p.q!);
  const lamps = (kinds: readonly string[]) => near(l.fixtures.filter((f) => f.roomId === roomId && kinds.includes(f.kind)).map((f) => lampPoint(f, world.top)));
  const things = (kinds: readonly string[]) => near(l.furniture.filter((f) => f.roomId === roomId && kinds.includes(f.kind)).map((f) => [f.position[0], f.position[1] + furnitureSize(f)[1] * 0.6, f.position[2]]));
  const at = (q: { u: number; v: number } | undefined, zoom: number): Aim | null => (q ? { x: (q.u + 1) / 2, y: (1 - q.v) / 2, zoom: Math.max(1, zoom * nearer) } : null);
  // Another piece of the room: that one.
  if (shot.of === 'other') return at(near([...subjectPieces(l, roomId, 'other')].map((i) => l.furniture[i]!).map((f) => [f.position[0], f.position[1] + furnitureSize(f)[1] * 0.6, f.position[2]]))[0], 2.2);
  // A picture of the chair you read in is wide enough for its lamp too; without one, the lamp alone.
  const seat = scene === 'reading' && shot.of === 'seat' ? things(['armchair'])[0] ?? things(['bed'])[0] : undefined;
  if (seat) return at(seat, 1.7);
  if (scene === 'reading') return at(READ_BY.flatMap((k) => lamps([k]))[0], 2.2);
  if (scene === 'movie') return at(things(['tv'])[0] ?? things(['tv_console'])[0], 2);
  if (scene === 'work') return at(things(['desk'])[0], 1.3);
  if (scene === 'dinner') {
    const lamp = lamps(['pendant'])[0], table = things(['dining_table'])[0];
    return at(lamp && table ? { u: (lamp.u + table.u) / 2, v: (lamp.v + table.v) / 2 } : table ?? lamp, 1.3);
  }
  return null;
}

/** How high the mount is next to a whole picture as wide as it, about. */
const LOW = 0.66;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const pc = (v: number) => `${(clamp(v) * 100).toFixed(1)}%`;
/** The part as the style of its mount (home.css, the row outside): `--ay` slides the picture up and down in it, then it grows from `--ox`, `--oy`. */
export function aimStyle({ x, y, zoom }: Aim): Record<string, string> {
  const slide = clamp((y - LOW / 2) / (1 - LOW)), inMount = clamp((y - slide * (1 - LOW)) / LOW), from = (v: number) => (zoom > 1 ? (zoom * v - 0.5) / (zoom - 1) : 0.5);
  return { '--ay': pc(slide), '--from': `${pc(from(x))} ${pc(from(inMount))}`, '--zoom': String(zoom) };
}
