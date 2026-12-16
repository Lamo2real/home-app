import { afterEach, describe, expect, it } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json';
import { roomHasFill } from '../src/lib/import-merge';
import { createImportApi, importErrorText, type ImportInfo, type RoomLastRead, type RoomPhoto, type RoomPhotos } from '../src/lib/layoutImport';
import {
  askAnswered, cachedRoomPhotos, confidenceWords, forgetRoomPhotos, keepForAsk, keepFromTour, nearestPhoto, newSinceRead, partialReadWords, photosLine, photosRoomId, photosUrl,
  readState, rememberRoomPhotos, resetRoomPhotosForTests, roomPhotoCount, roomPhotosSupported, timeAgo, unreadByLastRead,
} from '../src/lib/room-photos';
import { walkWallShot, WALK_WALL_TEXT, type Shot } from '../src/lib/shot-planner';

const photo = (id: string, over: Partial<RoomPhoto> = {}): RoomPhoto => ({
  id, url: `https://b/${id}.jpg`, thumbUrl: `https://b/${id}.t.jpg`, widthPx: 2048, heightPx: 1536, bytes: 400_000,
  takenAt: '2026-12-10T10:00:00.000Z', replacedAt: null, source: 'tour', shot: null, ask: null, ...over,
});
const lastRead = (over: Partial<RoomLastRead> = {}): RoomLastRead => ({
  jobId: 'j1', at: '2026-12-11T10:00:00.000Z', status: 'done', confidence: 0.7, photosRead: 2,
  missing: [
    { id: 'm1', text: 'Take a photo of the top of the wardrobe on wall 3.', kind: 'object', wall: 2, corner: null },
    { id: 'm2', text: 'Take a photo of the dark corner by the window.', kind: 'corner', wall: null, corner: 1 },
  ],
  ...over,
});
const set = (photos: RoomPhoto[], over: Partial<RoomPhotos> = {}): RoomPhotos => ({
  roomId: 'kitchen', photos, expiresAt: '', lastRead: null, reading: null, readsToday: 0,
  limits: { photosPerRoom: 150, photosPerRead: 150, readsPerRoomPerDay: 6 }, ...over,
});
const info = (over: Partial<ImportInfo> = {}): ImportInfo => ({
  aiConnected: true, aiReadsToday: 3, costHint: '', underlay: null,
  limits: { aiReadsPerDay: 40, planReadsPerScan: 3, roomReadsPerScan: 30, photosPerScan: 1000, plansPerScan: 3, photosPerRoomRead: 150, maxUploadBytes: 5_242_880, photosPerRoom: 150, readsPerRoomPerDay: 6 },
  ...over,
});

afterEach(() => resetRoomPhotosForTests());

describe('room photos (docs/ROOM-PHOTOS.md)', () => {
  it('only room ids the API accepts can keep photos', () => {
    expect(roomPhotosSupported('living')).toBe(true);
    expect(roomPhotosSupported('room_ab12-CD')).toBe(true);
    expect(roomPhotosSupported('a b')).toBe(false);
    expect(roomPhotosSupported('x'.repeat(65))).toBe(false);
    expect(roomPhotosSupported('')).toBe(false);
    expect(roomPhotosSupported(null)).toBe(false);
    expect(photosUrl('a b')).toBe('/plan/photos?room=a%20b');
    expect(photosRoomId('?room=kitchen')).toBe('kitchen');
    expect(photosRoomId('?room=')).toBeNull();
  });

  it('a tour becomes the kept set in shot order: planned shots are "tour", the owner\'s extra ones "added"', () => {
    const shots: Shot[] = [
      { kind: 'doorway', stand: [1.23456, 2], look: [3, 4], text: 'Stand in the doorway.' },
      { kind: 'corner', stand: [0, 0], look: [1, 1], text: 'Stand in the corner.' },
      { kind: 'extra', stand: [2, 2], look: [2, 2], text: 'Take a photo of something the other photos missed.' },
    ];
    expect(keepFromTour(shots, ['p_a', undefined, 'p_c'], 2)).toEqual([
      { photoId: 'p_a', shot: { kind: 'doorway', stand: [1.235, 2], look: [3, 4], text: 'Stand in the doorway.' }, source: 'tour', ask: null },
      { photoId: 'p_c', shot: { kind: 'extra', stand: [2, 2], look: [2, 2], text: 'Take a photo of something the other photos missed.' }, source: 'added', ask: null },
    ]);
    expect(keepForAsk('p_x', 'a'.repeat(200), null).ask!.length).toBeLessThanOrEqual(160);
    expect(keepForAsk('p_x', 'Take it.', null)).toEqual({ photoId: 'p_x', shot: null, source: 'missing', ask: 'Take it.' });
  });

  it('knows which asks were answered since the last read, and how many photos are new', () => {
    const lr = lastRead();
    const photos = [
      photo('k1'),
      photo('k2', { source: 'missing', ask: 'Take a photo of the top of the wardrobe on wall 3.', takenAt: '2026-12-12T09:00:00.000Z' }),
      // Taken for m2, but before that read: it does not count.
      photo('k3', { source: 'missing', ask: 'Take a photo of the dark corner by the window.', takenAt: '2026-12-10T09:00:00.000Z' }),
      photo('k4', { replacedAt: '2026-12-12T11:00:00.000Z' }),
    ];
    expect([...askAnswered(lr, photos)]).toEqual(['m1']);
    expect(askAnswered(null, photos).size).toBe(0);
    expect(newSinceRead(lr, photos)).toBe(2);
    expect(newSinceRead(null, photos)).toBe(4);
  });

  it('says when the last read could not look at every photo (a later pass failed)', () => {
    const old = (n: number) => Array.from({ length: n }, (_, i) => photo(`k${i}`));
    expect(unreadByLastRead(lastRead({ photosRead: 3 }), old(3))).toBe(0);
    expect(unreadByLastRead(lastRead({ photosRead: 51 }), old(101))).toBe(50);
    // Photos added since are "new", not missed; photos deleted since never make a false alarm.
    const fresh = photo('new', { takenAt: '2026-12-12T10:00:00.000Z' });
    expect(unreadByLastRead(lastRead({ photosRead: 3 }), [...old(3), fresh])).toBe(0);
    expect(unreadByLastRead(lastRead({ photosRead: 5 }), old(3))).toBe(0);
    expect(unreadByLastRead(lastRead({ photosRead: 1, status: 'failed' }), old(3))).toBe(0);
    expect(unreadByLastRead(null, old(3))).toBe(0);
    expect(partialReadWords(lastRead({ photosRead: 75 }), old(150))).toBe('Last time Lumen could only look at 75 of these photos. Read the room again so it sees them all.');
    expect(partialReadWords(lastRead({ photosRead: 150 }), old(150))).toBeNull();
  });

  it('says when a read cannot start, and why', () => {
    const two = [photo('k1'), photo('k2')];
    expect(readState(set(two), info())).toEqual({ can: true, why: null, left: 37 });
    expect(readState(set([]), info()).why).toBe('This room has no photos yet. Take some first.');
    expect(readState(set(two, { reading: { jobId: 'j' } }), info()).why).toBe('Lumen is reading this room now. Wait for it to finish.');
    expect(readState(set(two), info({ aiConnected: false })).why).toBe("The AI isn't switched on in AWS yet.");
    expect(readState(set(two), info({ aiReadsToday: 40 })).why).toMatch(/^You've used today's AI reads\. More at \d\d:\d\d\.$/);
    expect(readState(set(two, { readsToday: 6 }), info()).why).toBe('Lumen has read this room 6 times today. Try again tomorrow.');
    expect(readState(set(two), null).can).toBe(false);
  });

  it('plain words for how sure Lumen is and when things happened', () => {
    expect(confidenceWords(0.9)).toBe('Lumen is sure about this room.');
    expect(confidenceWords(0.85)).toBe('Lumen is sure about this room.');
    expect(confidenceWords(0.7)).toBe('Lumen is fairly sure.');
    expect(confidenceWords(0.2)).toBe('Lumen is not sure yet.');
    expect(confidenceWords(null)).toBe('');
    const now = Date.parse('2026-12-13T12:00:00.000Z');
    expect(timeAgo('2026-12-13T11:59:30.000Z', now)).toBe('just now');
    expect(timeAgo('2026-12-13T11:55:00.000Z', now)).toBe('5 minutes ago');
    expect(timeAgo('2026-12-13T09:00:00.000Z', now)).toBe('3 hours ago');
    expect(timeAgo('2026-12-12T10:00:00.000Z', now)).toBe('yesterday');
    expect(timeAgo('2026-12-10T12:00:00.000Z', now)).toBe('3 days ago');
    expect(timeAgo('2026-11-22T12:00:00.000Z', now)).toBe('3 weeks ago');
    expect(photosLine(set([photo('k1'), photo('k2')], { lastRead: lastRead({ at: '2026-12-10T12:00:00.000Z' }) }), now)).toBe('2 photos of 150. Last read 3 days ago.');
    expect(photosLine(set([photo('k1')]), now)).toBe('1 photo of 150. Not read yet.');
  });

  it('remembers how many photos each room has', () => {
    expect(roomPhotoCount('kitchen')).toBe(0);
    rememberRoomPhotos(set([photo('k1'), photo('k2')]));
    expect(roomPhotoCount('kitchen')).toBe(2);
    expect(cachedRoomPhotos('kitchen')!.photos).toHaveLength(2);
    forgetRoomPhotos('kitchen');
    expect(roomPhotoCount('kitchen')).toBe(0);
  });

  it('a room has things a read would replace: furniture, or lamps not linked to a light', () => {
    const l = structuredClone(demo) as unknown as HomeLayout;
    expect(roomHasFill(l, 'living')).toBe(true);
    const bare: HomeLayout = { ...l, furniture: [], fixtures: l.fixtures.map((f) => ({ ...f, hueLightId: f.hueLightId ?? 'x' })) };
    expect(roomHasFill(bare, 'living')).toBe(false);
  });

  it('the client calls the room routes with the right bodies', async () => {
    const calls: [string, string, unknown][] = [];
    const api = createImportApi({ request: async <T,>(method: string, path: string, body?: unknown) => { calls.push([method, path, body]); return (path.endsWith('/read') ? { job: { id: 'j' } } : path.endsWith('/photos') && method === 'DELETE' ? { deleted: 3 } : set([])) as T; } });
    await api.roomPhotos('a b');
    await api.setRoomPhotos('k', 's_1', []);
    await api.addRoomPhotos('k', 's_1', [{ photoId: 'p_1', shot: null, source: 'added', ask: null }]);
    await api.replaceRoomPhoto('k', 'k_1', 's_1', 'p_2');
    await api.deleteRoomPhoto('k', 'k_1');
    expect(await api.deleteAllRoomPhotos('k')).toBe(3);
    expect((await api.readRoom('k', { room: { id: 'k', name: 'K', archetype: 'kitchen', polygon: [] }, openings: [], scanId: null, slotIds: null })).id).toBe('j');
    expect(calls.map(([m, p]) => `${m} ${p}`)).toEqual([
      'GET /import/rooms/a%20b/photos', 'PUT /import/rooms/k/photos', 'POST /import/rooms/k/photos', 'PUT /import/rooms/k/photos/k_1',
      'DELETE /import/rooms/k/photos/k_1', 'DELETE /import/rooms/k/photos', 'POST /import/rooms/k/read',
    ]);
    expect(calls[1]![2]).toEqual({ scanId: 's_1', photos: [] });
    expect(calls[3]![2]).toEqual({ scanId: 's_1', photoId: 'p_2' });
    expect(importErrorText({ code: 'room_daily_limit' })).toBe('Lumen has read this room 6 times today. Try again tomorrow.');
    expect(importErrorText({ code: 'room_photo_limit' })).toBe('This room has 150 photos. Delete some first.');
    expect(importErrorText({ code: 'room_busy' })).toBe('Lumen is reading this room now. Wait for it to finish.');
    expect(importErrorText({ code: 'room_busy', message: 'Someone else is changing these photos. Try again.' }))
      .toBe('Someone else is changing these photos. Try again.');
    expect(importErrorText({ code: 'no_photos' })).toBe('This room has no photos yet. Take some first.');
    expect(importErrorText({ code: 'not_jpeg' })).toBe('That photo could not be used. Take it again.');
  });
});

describe('the photo nearest to where you look (docs/WALK.md "Fix a wall from inside")', () => {
  const wall = { a: [0, 0] as [number, number], b: [4, 0] as [number, number], thickness: 0.12 }; // the north wall of a 4 × 3 room
  const aimed = (id: string, stand: [number, number], look: [number, number]) =>
    photo(id, { shot: { kind: 'wall', stand, look, text: 'A photo.' } });
  const across = aimed('across', [2, 2.6], [2, 0.05]); // from the far wall, straight at it
  const corner = aimed('corner', [3.6, 2.6], [0.3, 0.1]); // at the north-west corner, on this wall
  const south = aimed('south', [2, 0.5], [2, 2.9]); // the other way, at the south wall

  it('picks the photo of this wall that turns least from your view', () => {
    expect(nearestPhoto([south, corner, across], wall, [2, 1.5], [2, 0])?.id).toBe('across');
    expect(nearestPhoto([south, corner, across], wall, [3, 2], [0.5, 0])?.id).toBe('corner');
  });
  it('takes a photo of another wall only when none shows this one, and never one it cannot place', () => {
    const added = photo('added', { source: 'added' });
    const middle = photo('middle', { shot: { kind: 'extra', stand: [2, 1.5], look: [2, 1.5], text: 'A photo.' } });
    expect(nearestPhoto([added, middle, south], wall, [2, 1.5], [2, 0])?.id).toBe('south');
    expect(nearestPhoto([added, middle], wall, [2, 1.5], [2, 0])).toBeNull();
    expect(nearestPhoto([across], wall, [2, 0], [2, 0])).toBeNull();
  });
  it('a photo added from the walk is aimed at the spot you tapped, from where you stood', () => {
    expect(walkWallShot([2, 1.5], [2, 0.06])).toEqual({ kind: 'wall', stand: [2, 1.5], look: [2, 0.06], text: WALK_WALL_TEXT });
    expect(WALK_WALL_TEXT.length).toBeLessThanOrEqual(200);
  });
});
