/**
 * Views out of the windows (docs/WINDOW-VIEWS.md "Pure logic"): the six photos of a window (day and night, each
 * to the left, straight out and to the right), the words of the guide, where the window is and which way is out,
 * the phone's shots, how the 3D backdrop blends the three angles and the two times, and a small cache of the last
 * list seen (so the Plan and the 3D view agree without asking the API twice).
 */
import { useSyncExternalStore } from 'react';
import type {
  AllWindowViews, HomeLayout, Opening, TimeOfDay, WindowView, WindowViewAngle, WindowViews, WindowViewTime,
} from '../../../shared/contract';
import { pointOnWall, polygonCentroid, roomAt, wallLength, type Point } from './layout-edit';
import type { ImportApi } from './layoutImport';
import type { Shot } from './shot-planner';

export const TIMES: readonly WindowViewTime[] = ['day', 'night'];
export const ANGLES: readonly WindowViewAngle[] = ['left', 'front', 'right'];
export const VIEWS_PER_WINDOW = TIMES.length * ANGLES.length;

/** The window views page. */
export const windowViewsUrl = (windowId: string) => `/plan/window?id=${encodeURIComponent(windowId)}`;
/** The window from `/plan/window?id=<id>`, or null. */
export const windowViewsId = (search: string): string | null => new URLSearchParams(search).get('id')?.trim() || null;

// ---------- words ----------

export const TIME_WORDS: Record<WindowViewTime, string> = { day: 'Day', night: 'Night' };
export const ANGLE_WORDS: Record<WindowViewAngle, string> = { left: 'To the left', front: 'Straight out', right: 'To the right' };

const POINT: Record<WindowViewAngle, string> = { left: 'to the left', front: 'straight out', right: 'to the right' };
/** One step of the guide. */
export const stepText = (angle: WindowViewAngle) => `Stand at the window. Point the phone ${POINT[angle]} and take a photo.`;
/** What to do before the steps of one time. */
export const TIME_HINT: Record<WindowViewTime, string> = {
  day: 'Take these when it is light outside.',
  night: 'Take these when it is dark outside. Turn the lights in the room off first, so the glass does not shine.',
};

export const findView = (views: readonly WindowView[], time: WindowViewTime, angle: WindowViewAngle) =>
  views.find((v) => v.time === time && v.angle === angle) ?? null;

/** The photos still to take, in guide order. */
export function missingViews(views: readonly WindowView[]): { time: WindowViewTime; angle: WindowViewAngle }[] {
  return TIMES.flatMap((time) => ANGLES.filter((angle) => !findView(views, time, angle)).map((angle) => ({ time, angle })));
}

/** "4 of 6 photos. Still missing: night, to the left and to the right." */
export function viewsLine(views: readonly WindowView[]): string {
  const missing = missingViews(views);
  const have = VIEWS_PER_WINDOW - missing.length;
  if (!have) return 'No photos yet.';
  if (!missing.length) return `All ${VIEWS_PER_WINDOW} photos are in.`;
  const parts = TIMES.map((t) => {
    const mine = missing.filter((m) => m.time === t).map((m) => POINT[m.angle]);
    if (!mine.length) return '';
    const list = mine.length === 1 ? mine[0] : `${mine.slice(0, -1).join(', ')} and ${mine[mine.length - 1]}`;
    return `${t}, ${list}`;
  }).filter(Boolean);
  return `${have} of ${VIEWS_PER_WINDOW} photos. Still missing: ${parts.join('; ')}.`;
}

// ---------- the window on the plan ----------

export type WindowRef = { wall: number; index: number; opening: Opening & { id: string } };

/** The window with this id, or null (gone, or now a door). */
export function findWindow(l: HomeLayout, id: string): WindowRef | null {
  for (let wall = 0; wall < l.walls.length; wall++) {
    const index = l.walls[wall]!.openings?.findIndex((o) => o.kind === 'window' && o.id === id) ?? -1;
    if (index >= 0) return { wall, index, opening: l.walls[wall]!.openings![index] as WindowRef['opening'] };
  }
  return null;
}

export type WindowFrame = {
  /** The middle of the window on the wall's centre line, plan metres. */
  center: Point;
  /** Unit vector on the plan from the room out through the glass. */
  out: Point;
  width: number;
  /** The room it looks out of, or null when no room touches it. */
  roomId: string | null;
};

/** How far either side of the wall to look for the room the window belongs to, metres (plus half the wall). */
const PROBE = 0.3;

/**
 * Where a window is and which way is out: the side a room is on is in. With a room on both sides (or none), out is
 * away from the middle of the home.
 */
export function windowFrame(l: HomeLayout, wall: number, index: number): WindowFrame | null {
  const w = l.walls[wall];
  const o = w?.openings?.[index];
  const len = w ? wallLength(w) : 0;
  if (!w || !o || o.kind !== 'window' || len === 0) return null;
  const center = pointOnWall(w, o.at);
  const n: Point = [-(w.b[1] - w.a[1]) / len, (w.b[0] - w.a[0]) / len];
  const d = PROBE + (w.thickness ?? 0) / 2;
  const side = (s: number) => roomAt(l, [center[0] + n[0] * d * s, center[1] + n[1] * d * s]);
  const plus = side(1), minus = side(-1);
  let out: Point;
  if (minus && !plus) out = n;
  else if (plus && !minus) out = [-n[0], -n[1]];
  else {
    const pts = l.walls.flatMap((x) => [x.a, x.b]);
    const mid = polygonCentroid(pts.length ? pts : [center]);
    out = (center[0] - mid[0]) * n[0] + (center[1] - mid[1]) * n[1] >= 0 ? n : [-n[0], -n[1]];
  }
  const inside = roomAt(l, [center[0] - out[0] * d, center[1] - out[1] * d]);
  return { center, out, width: o.width, roomId: inside?.id ?? null };
}

/** Where each photo points, degrees from straight out; positive is to the right as you look out. */
export const ANGLE_DEG: Record<WindowViewAngle, number> = { left: -60, front: 0, right: 60 };

/** A plan direction turned `deg` to the right of `d` (plan x right, y down: as you look along `d`). */
export function turn(d: Point, deg: number): Point {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  // Right of d = (-d.y, d.x) on the plan (y down).
  return [d[0] * c - d[1] * s, d[1] * c + d[0] * s];
}

/** The phone's tour for the photos of one time, in guide order: stand just inside, point out at each angle. */
export function windowShots(frame: WindowFrame, angles: readonly WindowViewAngle[]): Shot[] {
  const stand: Point = [frame.center[0] - frame.out[0] * 0.6, frame.center[1] - frame.out[1] * 0.6];
  return angles.map((angle) => {
    const d = turn(frame.out, ANGLE_DEG[angle]);
    return { kind: 'extra', stand, look: [stand[0] + d[0] * 3, stand[1] + d[1] * 3], text: stepText(angle) };
  });
}

// ---------- the backdrop in 3D ----------

/**
 * The backdrop: a curved wall of photos round the window, BACKDROP.radius metres from it, from BACKDROP.span degrees
 * to the left to as far to the right. That is about the other side of a street; nearer, two windows side by side show
 * the same strip of the view twice, the more so the further back you look from. It hides what is built outside from
 * BACKDROP.hides metres on. Each photo covers BACKDROP.half degrees either side of where it points; where two meet they
 * blend over BACKDROP.blend degrees. The photos' horizon is at eye height.
 */
export const BACKDROP = { radius: 22, hides: 6, span: 95, half: 35, blend: 10 } as const;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How much of the left, front and right photo shows at `deg` from straight out (they add up to 1). */
export function viewWeights(deg: number): [number, number, number] {
  const side = smooth(BACKDROP.half - BACKDROP.blend, BACKDROP.half, Math.abs(deg));
  return deg < 0 ? [side, 1 - side, 0] : [0, 1 - side, side];
}

/** 0 by day, 1 by night: 'day' photos for sunrise, afternoon and sunset; 'night' ones for blue hour and night. */
export const nightOf = (t: TimeOfDay) => (t === 'blue_hour' || t === 'night' ? 1 : 0);

/** The same for the real sun (Live): night once the sun is down, fading over the 3 degrees round the horizon. */
export const nightAt = (altitudeDeg: number) => 1 - smooth(-1.5, 1.5, altitudeDeg);

/** How long the views take to fade from day to night, ms (docs/MOTION.md: light takes a moment). */
export const FADE_MS = 900;

/** A photo, its size in pixels, and a dim factor 0..1 (a day photo standing in at night is dimmed). */
export type ViewSlot = { key: string; url: string; size: [number, number]; dim: number };
export type ViewSlots = Record<WindowViewTime, Record<WindowViewAngle, ViewSlot>>;

/** One photo's file, the same whichever link points at it (links change every time the list is read). */
export const viewKey = (v: Pick<WindowView, 'url'>) => v.url.split('?')[0]!;

/** How dark a day photo is shown at night when the window has no night photos. */
export const DAY_AT_NIGHT = 0.3;

/**
 * The photo shown for each time and angle; null when the window has no views (its backdrop is not drawn). A
 * missing one takes the same time's straight-out photo, then any of the same time, then the other time's (a day
 * photo at night dimmed to DAY_AT_NIGHT).
 */
export function viewSlots(views: readonly WindowView[]): ViewSlots | null {
  if (!views.length) return null;
  const slot = (v: WindowView, dim: number): ViewSlot => ({ key: viewKey(v), url: v.url, size: [v.widthPx, v.heightPx], dim });
  const pick = (time: WindowViewTime, angle: WindowViewAngle): ViewSlot => {
    const other: WindowViewTime = time === 'day' ? 'night' : 'day';
    const dim = time === 'night' ? DAY_AT_NIGHT : 1;
    for (const [t, d] of [[time, 1], [other, dim]] as const) {
      const v = findView(views, t, angle) ?? findView(views, t, 'front') ?? views.find((x) => x.time === t);
      if (v) return slot(v, d);
    }
    throw new Error('unreachable: views is not empty');
  };
  const forTime = (time: WindowViewTime) => ({ left: pick(time, 'left'), front: pick(time, 'front'), right: pick(time, 'right') });
  return { day: forTime('day'), night: forTime('night') };
}

// ---------- the cache ----------

/** Links in the list work this long after it was read (the API's 15 minutes, less a margin), ms. */
export const LIST_FRESH_MS = 10 * 60_000;

let list: { windows: WindowViews[]; at: number } | null = null;
const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());

/** Remembers the whole list, as read now. */
export function rememberAllWindowViews(all: AllWindowViews, at: number = Date.now()) {
  list = { windows: all.windows, at };
  changed();
}
/** Remembers one window's views (after a photo was kept or deleted). */
export function rememberWindowViews(wv: WindowViews) {
  const rest = (list?.windows ?? []).filter((w) => w.windowId !== wv.windowId);
  list = { windows: wv.views.length ? [...rest, wv] : rest, at: list?.at ?? 0 };
  changed();
}
/** Every window's views, or null before the list was read. */
export const cachedWindowViews = () => list?.windows ?? null;
/** True when the list was never read, or its links may have run out. */
export const windowViewsStale = (now: number = Date.now()) => !list || now - list.at > LIST_FRESH_MS;
let reading: Promise<void> | null = null;
/** Reads the list from the API when it is stale (or always, `force`), one read at a time; rejects when it failed. */
export function refreshWindowViews(api: Pick<ImportApi, 'windowViews'>, force = false): Promise<void> {
  if (!force && !windowViewsStale()) return Promise.resolve();
  reading ??= api.windowViews().then((all) => rememberAllWindowViews(all)).finally(() => { reading = null; });
  return reading;
}
export function subscribeWindowViews(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
/** One window's views, kept up to date (empty when none, or not read yet). */
export function useWindowViews(windowId: string | null): readonly WindowView[] {
  return useSyncExternalStore(subscribeWindowViews, () => (windowId && list?.windows.find((w) => w.windowId === windowId)?.views) || NONE, () => NONE);
}
const NONE: readonly WindowView[] = [];
export function resetWindowViewsForTests() { list = null; reading = null; subs.clear(); }
