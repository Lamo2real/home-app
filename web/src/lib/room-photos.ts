/**
 * Room photos (docs/ROOM-PHOTOS.md "Pure logic"): every room keeps its photos, the owner can replace, delete and
 * add them, and have Lumen read the room again. Pure helpers for the screens, plus a tiny cache of the last
 * photo list seen for each room (so the Plan can say "See this room's photos (24)").
 */
import { useSyncExternalStore } from 'react';
import type { ImportInfo, KeepPhoto, RoomLastRead, RoomPhoto, RoomPhotos, RoomShotInfo } from './layoutImport';
import { outOfReadsText } from './layoutImport';
import type { Wall } from '../../../shared/contract';
import { distanceToWall, WALL_DEFAULTS, type Point } from './layout-edit';
import { cutText, type Shot } from './shot-planner';

/** Room ids that can keep photos (the API's rule): every id `newId` makes, and the demo's. */
export const ROOM_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const roomPhotosSupported = (id: string | null | undefined): id is string => !!id && ROOM_ID.test(id);

/** The room photos page. */
export const photosUrl = (roomId: string) => `/plan/photos?room=${encodeURIComponent(roomId)}`;
/** The room from `/plan/photos?room=<id>`, or null. */
export function photosRoomId(search: string): string | null {
  return new URLSearchParams(search).get('room')?.trim() || null;
}

/** The most kept photos of one room, and in one read, when the API has not said. */
export const PHOTOS_PER_ROOM = 150;
/** The most reads of one room a day, when the API has not said. */
export const READS_PER_ROOM_PER_DAY = 6;
/** The longest "take this photo" text the API keeps with a photo. */
export const ASK_CHARS = 160;
/** At or above this Lumen is sure (the review's "sure" line, docs/ROOM-PHOTOS.md). */
export const EXACT_CONFIDENCE = 0.85;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt = (p: readonly number[]): [number, number] => [r3(p[0]!), r3(p[1]!)];

/** A tour shot as the API keeps it (metres on the plan). */
export function shotInfo(s: Shot): RoomShotInfo {
  return { kind: s.kind, stand: pt(s.stand), look: pt(s.look), text: cutText(s.text) };
}

/**
 * The photos of one room's tour as a kept set, in shot order. `photoIds[i]` is the photo of shot `i` (or nothing,
 * a skipped shot). Shots before `planned` are the tour's own (`tour`); the rest were added by the owner (`added`).
 */
export function keepFromTour(shots: readonly Shot[], photoIds: readonly (string | undefined)[], planned: number): KeepPhoto[] {
  const out: KeepPhoto[] = [];
  photoIds.forEach((photoId, i) => {
    if (!photoId) return;
    const s = shots[i];
    out.push({ photoId, shot: s ? shotInfo(s) : null, source: i < planned ? 'tour' : 'added', ask: null });
  });
  return out;
}

/** A photo taken for one of Lumen's asks. */
export function keepForAsk(photoId: string, ask: string, shot: Shot | null): KeepPhoto {
  return { photoId, shot: shot ? shotInfo(shot) : null, source: 'missing', ask: cutText(ask, ASK_CHARS) };
}

const time = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : 0;
};
/** When the photo in a slot last changed. */
export const changedAt = (p: Pick<RoomPhoto, 'takenAt' | 'replacedAt'>) => Math.max(time(p.takenAt), time(p.replacedAt));

/** The asks of the last read that have a photo taken for them since (by its text): "You took this one". */
export function askAnswered(lastRead: RoomLastRead | null, photos: readonly RoomPhoto[], asks = lastRead?.missing ?? []): Set<string> {
  const since = time(lastRead?.at);
  const norm = (s: string) => cutText(s, ASK_CHARS).toLowerCase();
  const done = new Set<string>();
  for (const m of asks) {
    if (photos.some((p) => p.source === 'missing' && p.ask && norm(p.ask) === norm(m.text) && changedAt(p) > since)) done.add(m.id);
  }
  return done;
}

/** Photos taken or replaced after the last read (all of them when the room was never read). */
export function newSinceRead(lastRead: RoomLastRead | null, photos: readonly RoomPhoto[]): number {
  if (!lastRead) return photos.length;
  const since = time(lastRead.at);
  return photos.filter((p) => changedAt(p) > since).length;
}

/**
 * Photos that were here at the last finished read but its answer has not seen: a read in passes whose later pass
 * failed keeps the answer so far (docs/ROOM-PHOTOS.md "Reads in passes"). The page always reads the whole set, so
 * the photos older than the read, less what the answer saw, are the ones it missed.
 */
export function unreadByLastRead(lastRead: RoomLastRead | null, photos: readonly RoomPhoto[]): number {
  if (!lastRead || lastRead.status !== 'done') return 0;
  return Math.max(0, photos.length - newSinceRead(lastRead, photos) - lastRead.photosRead);
}

/** "Last time Lumen could only look at 75 of these photos. …", or null when it saw them all. */
export function partialReadWords(lastRead: RoomLastRead | null, photos: readonly RoomPhoto[]): string | null {
  if (!lastRead || unreadByLastRead(lastRead, photos) === 0) return null;
  return `Last time Lumen could only look at ${lastRead.photosRead} of these photos. Read the room again so it sees them all.`;
}

/** Today's AI reads left (from the overview), 0 when unknown. */
export const readsLeft = (info: ImportInfo | null) => (info ? Math.max(0, info.limits.aiReadsPerDay - info.aiReadsToday) : 0);

/** Whether "Read the room again" can start now, and why not in plain words. */
export function readState(rp: Pick<RoomPhotos, 'photos' | 'reading' | 'readsToday' | 'limits'> | null, info: ImportInfo | null): { can: boolean; why: string | null; left: number } {
  const left = readsLeft(info);
  const no = (why: string) => ({ can: false, why, left });
  if (!rp || !rp.photos.length) return no('This room has no photos yet. Take some first.');
  if (rp.reading) return no('Lumen is reading this room now. Wait for it to finish.');
  if (!info) return no('Checking…');
  if (!info.aiConnected) return no("The AI isn't switched on in AWS yet.");
  if (left <= 0) return no(outOfReadsText(info.aiReadsResetAt));
  const max = rp.limits?.readsPerRoomPerDay ?? info.limits.readsPerRoomPerDay ?? READS_PER_ROOM_PER_DAY;
  if (rp.readsToday >= max) return no(`Lumen has read this room ${max} times today. Try again tomorrow.`);
  return { can: true, why: null, left };
}

/** "Lumen is sure about this room." and so on, from 0..1; nothing when not known. */
export function confidenceWords(c: number | null | undefined): string {
  if (c === null || c === undefined || !Number.isFinite(c)) return '';
  if (c >= EXACT_CONFIDENCE) return 'Lumen is sure about this room.';
  if (c >= 0.6) return 'Lumen is fairly sure.';
  return 'Lumen is not sure yet.';
}

/** "just now", "5 minutes ago", "today", "yesterday", "3 days ago", "2 weeks ago". */
export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  const t = time(iso);
  if (!t) return '';
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) { const m = Math.floor(s / 60); return `${m} ${m === 1 ? 'minute' : 'minutes'} ago`; }
  if (s < 86_400) { const h = Math.floor(s / 3600); return `${h} ${h === 1 ? 'hour' : 'hours'} ago`; }
  const d = Math.floor(s / 86_400);
  if (d === 1) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  const w = Math.floor(d / 7);
  if (d < 60) return `${w} weeks ago`;
  const mo = Math.floor(d / 30);
  return `${mo} months ago`;
}

/** "24 photos of 150. Last read 3 days ago." */
export function photosLine(rp: Pick<RoomPhotos, 'photos' | 'lastRead' | 'limits'>, now?: number): string {
  const n = rp.photos.length;
  const max = rp.limits?.photosPerRoom ?? PHOTOS_PER_ROOM;
  const count = `${n} ${n === 1 ? 'photo' : 'photos'} of ${max}.`;
  const read = rp.lastRead ? `Last read ${timeAgo(rp.lastRead.at, now)}.` : 'Not read yet.';
  return `${count} ${read}`;
}

/** A photo shows a wall when the point its camera aimed at is this close to the wall's face, m. */
const ON_WALL = 0.4;

/**
 * The kept photo nearest to what you see looking from `from` to `to` (plan metres) on `wall` (docs/WALK.md "Fix a
 * wall from inside"): of the photos aimed at this wall, the one whose view turns least from yours; when none was,
 * the one turning least of all. A photo with no shot or no direction (most added ones) can't be placed. Null: none.
 */
export function nearestPhoto(photos: readonly RoomPhoto[], wall: Pick<Wall, 'a' | 'b' | 'thickness'>, from: Point, to: Point): RoomPhoto | null {
  const heading = (a: readonly number[], b: readonly number[]) => (Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) > 0.05 ? Math.atan2(b[1]! - a[1]!, b[0]! - a[0]!) : null);
  const mine = heading(from, to);
  if (mine === null) return null;
  const reach = (wall.thickness ?? WALL_DEFAULTS.thickness) / 2 + ON_WALL;
  let best: { photo: RoomPhoto; onWall: boolean; turn: number } | null = null;
  for (const photo of photos) {
    const s = photo.shot;
    const h = s?.stand && s.look ? heading(s.stand, s.look) : null;
    if (h === null) continue;
    const onWall = distanceToWall(wall as Wall, s!.look as Point) <= reach;
    const turn = Math.abs(Math.atan2(Math.sin(h - mine), Math.cos(h - mine)));
    if (!best || (onWall && !best.onWall) || (onWall === best.onWall && turn < best.turn)) best = { photo, onWall, turn };
  }
  return best?.photo ?? null;
}

/** The words under a photo: what the tour or Lumen asked for, else nothing. */
export const photoWords = (p: Pick<RoomPhoto, 'shot' | 'ask'>) => p.ask || p.shot?.text || '';

// ---------- the cache ----------

const cache = new Map<string, RoomPhotos>();
const subs = new Set<() => void>();
let all: RoomPhotos[] | null = null;

/** Remembers the last photo list seen for a room. */
export function rememberRoomPhotos(rp: RoomPhotos) {
  cache.set(rp.roomId, rp);
  all = null;
  subs.forEach((f) => f());
}
/** Forgets a room (all its photos were deleted). */
export function forgetRoomPhotos(roomId: string) {
  if (cache.delete(roomId)) { all = null; subs.forEach((f) => f()); }
}
export const cachedRoomPhotos = (roomId: string) => cache.get(roomId) ?? null;
/** Every room's cached photo list; the same array until one changes (for useSyncExternalStore). */
export const allCachedRoomPhotos = (): readonly RoomPhotos[] => (all ??= [...cache.values()]);
/** How many photos a room keeps, 0 when not known yet. */
export const roomPhotoCount = (roomId: string) => cache.get(roomId)?.photos.length ?? 0;
export function subscribeRoomPhotos(f: () => void) { subs.add(f); return () => { subs.delete(f); }; }
/** The cached photo count of a room, kept up to date (0 when not known). */
export function useRoomPhotoCount(roomId: string): number {
  return useSyncExternalStore(subscribeRoomPhotos, () => roomPhotoCount(roomId), () => 0);
}
export function resetRoomPhotosForTests() { cache.clear(); subs.clear(); all = null; }
