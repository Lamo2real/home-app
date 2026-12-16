/** Helpers shared by several browser specs. Imports go through './test' (the real-Hue guard). */
import { expect, type Page, type TestInfo } from './test';
import { deflateSync } from 'node:zlib';
import type { HomeLayout, HomeState, Light } from '../../shared/contract';

/** A tile that reads as a map: pale blocks and darker streets (256 × 256 PNG, made here). */
function tilePng(): Buffer {
  const size = 256;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const street = x % 64 < 7 || y % 64 < 7;
      const park = x > 140 && x < 200 && y > 150 && y < 220;
      const [r, g, b] = street ? [255, 255, 255] : park ? [205, 228, 196] : [236, 231, 222];
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf: Buffer) => { let c = 0xffffffff; for (const v of buf) c = crcTable[(c ^ v) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** One made-up map tile, for specs that stub a tile server. */
export const TILE = tilePng();

/** True on the phone projects. */
export const isPhone = (info: TestInfo) => info.project.name.startsWith('iphone');

/** What the API's `/api/home` returns for a layout: one off bulb per fixture tied to a Hue light. */
export function homeFor(layout: HomeLayout): HomeState {
  const lights: Light[] = layout.fixtures.filter((f) => f.hueLightId).map((f) => ({
    id: f.hueLightId!, name: f.hueLightId!.replace(/^demo-/, ''), archetype: 'classic_bulb', roomId: f.roomId,
    on: false, brightness: 0, mirek: 366, xy: null, colorMode: 'ct',
    supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 500], reachable: true,
  }));
  return {
    source: 'hue', bridge: { id: 'b', name: 'Hue Bridge' },
    rooms: layout.rooms.map((r) => ({ id: r.id, name: r.name, archetype: r.archetype, lightIds: lights.filter((l) => l.roomId === r.id).map((l) => l.id), groupedLightId: `g-${r.id}` })),
    lights, hueScenes: [], fetchedAt: new Date().toISOString(),
  };
}

/** Opens Home and waits for the time-of-day pill and the first 3D frame. */
export async function openHome(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
}

export async function goTo(page: Page, name: 'Home' | 'Plan' | 'Settings', phone: boolean) {
  await (phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav')).getByRole('button', { name }).click();
}

/** Settings → Sun and weather, where the home's location is set. */
export async function goToSun(page: Page, phone: boolean) {
  await goTo(page, 'Settings', phone);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /Sun and weather/ }).click();
  await expect(page.getByRole('heading', { name: 'Sun and weather' })).toBeVisible();
}

/**
 * Waits until the engine draws nothing more for `quietMs`: rendering is on demand, so a frame count
 * that stops rising means the camera has landed (the phone's fly-in runs longest) and the sky is in.
 */
export async function settled(page: Page, quietMs = 600) {
  let last = -1;
  let since = Date.now();
  await expect.poll(async () => {
    // A slow machine can take longer than `quietMs` to draw one frame: a booked frame is not quiet yet.
    const [f, drawing] = await page.evaluate(() => [window.__lumen!.frames(), !!window.__lumen!.house?.drawing] as const);
    if (f !== last || drawing) { last = f; since = Date.now(); }
    return Date.now() - since;
  }, { timeout: 20_000, intervals: [100] }).toBeGreaterThanOrEqual(quietMs);
}

/** Width and height from a JPEG's SOF segment. */
export function jpegSize(b: Buffer): { w: number; h: number } {
  let i = 2;
  while (i < b.length) {
    const m = b[i + 1]!;
    const len = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xc3) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return { w: 0, h: 0 };
}

/** Frequencies the app's sounds have set so far (recorded by an init script patching AudioParam). */
export const sounds = (page: Page) => page.evaluate(() => (window as unknown as { __sounds: number[] }).__sounds);

// ---------- room photos (docs/ROOM-PHOTOS.md), stubbed: every room's kept set lives in this object ----------

type KeptShot = { kind: string; stand: [number, number] | null; look: [number, number] | null; text: string } | null;
export type KeptPhoto = { id: string; photoId: string; takenAt: string; replacedAt: string | null; source: string; shot: KeptShot; ask: string | null };
export type StubLastRead = { jobId: string; at: string; status: 'done' | 'failed'; confidence: number | null; missing: unknown[]; photosRead: number };
type KeepCall = { method: string; roomId: string; scanId?: string; photoIds?: string[]; slotId?: string; photoId?: string; photos?: { photoId: string; source: string; ask: string | null; shot: KeptShot }[] };

/**
 * The `/api/import/rooms/{id}/photos…` routes of the API, kept in memory. `handle` answers one request (null when
 * the path is not one of them); a room read (`…/read`) is the spec's own. Photo links point at `bucket`.
 */
export function roomPhotoStore(bucket: string) {
  const rooms = new Map<string, { photos: KeptPhoto[]; lastRead: StubLastRead | null; readsToday: number; reading: { jobId: string } | null }>();
  const calls: KeepCall[] = [];
  let n = 0;
  /** How long the photo links last (the API's 900 s); `gets` counts the photo list loads. */
  const links = { seconds: 900, gets: 0 };
  let clock = Date.parse('2026-12-13T09:00:00.000Z');
  const now = () => new Date((clock += 60_000)).toISOString();
  const get = (id: string) => {
    let r = rooms.get(id);
    if (!r) { r = { photos: [], lastRead: null, readsToday: 0, reading: null }; rooms.set(id, r); }
    return r;
  };
  const view = (roomId: string) => {
    const r = get(roomId);
    return {
      roomId, expiresAt: new Date(Date.now() + links.seconds * 1000).toISOString(), lastRead: r.lastRead, reading: r.reading, readsToday: r.readsToday,
      limits: { photosPerRoom: 150, photosPerRead: 150, readsPerRoomPerDay: 6 },
      photos: r.photos.map((p) => ({
        id: p.id, url: `${bucket}/rooms/${roomId}/${p.photoId}.jpg?X-Amz-Signature=test`, thumbUrl: `${bucket}/rooms/${roomId}/${p.photoId}.t.jpg?X-Amz-Signature=test`,
        widthPx: 1600, heightPx: 1200, bytes: 100_000, takenAt: p.takenAt, replacedAt: p.replacedAt, source: p.source, shot: p.shot, ask: p.ask,
      })),
    };
  };
  const slot = (photo: { photoId: string; source?: string; ask?: string | null; shot?: KeptShot }): KeptPhoto =>
    ({ id: `k_${String(++n).padStart(16, '0')}`, photoId: photo.photoId, takenAt: now(), replacedAt: null, source: photo.source ?? 'added', shot: photo.shot ?? null, ask: photo.ask ?? null });
  const missing = (status: number, code: string, message: string) => ({ status, json: { error: { code, message } } });

  function handle(method: string, path: string, body: unknown): { status: number; json: unknown } | null {
    const m = path.match(/^\/import\/rooms\/([^/]+)\/photos(?:\/([^/]+))?$/);
    if (!m) return null;
    const roomId = decodeURIComponent(m[1]!), slotId = m[2] ? decodeURIComponent(m[2]) : null;
    const r = get(roomId);
    const b = (body ?? {}) as { scanId?: string; photos?: KeepCall['photos']; photoId?: string };
    if (!slotId && method === 'GET') { links.gets++; return { status: 200, json: view(roomId) }; }
    if (!slotId && (method === 'PUT' || method === 'POST')) {
      calls.push({ method, roomId, scanId: b.scanId!, photos: b.photos!, photoIds: b.photos!.map((p) => p.photoId) });
      const fresh = (b.photos ?? []).filter((p) => method === 'PUT' || !r.photos.some((x) => x.photoId === p.photoId)).map(slot);
      if (method === 'POST' && r.photos.length + fresh.length > 150) return missing(429, 'room_photo_limit', 'This room has 150 photos. Delete some first.');
      r.photos = method === 'PUT' ? fresh : [...r.photos, ...fresh];
      return { status: 200, json: view(roomId) };
    }
    if (!slotId && method === 'DELETE') {
      calls.push({ method, roomId });
      const deleted = r.photos.length;
      rooms.delete(roomId);
      return { status: 200, json: { deleted } };
    }
    const at = r.photos.findIndex((p) => p.id === slotId);
    if (at < 0) return missing(404, 'no_photo', 'That photo is not there any more.');
    if (method === 'PUT') {
      calls.push({ method, roomId, slotId: slotId!, scanId: b.scanId!, photoId: b.photoId! });
      r.photos[at] = { ...r.photos[at]!, photoId: b.photoId!, replacedAt: now() };
      return { status: 200, json: view(roomId) };
    }
    if (method === 'DELETE') {
      calls.push({ method, roomId, slotId: slotId! });
      r.photos.splice(at, 1);
      return { status: 200, json: view(roomId) };
    }
    return null;
  }

  return {
    rooms, calls, view, handle, now, links,
    /** The photo ids a room keeps, in order. */
    photoIds: (roomId: string) => get(roomId).photos.map((p) => p.photoId),
    /** Seeds a room with photos and a last read. */
    seed(roomId: string, photos: { photoId: string; source?: string; ask?: string | null; shot?: KeptShot }[], lastRead: StubLastRead | null = null) {
      const r = get(roomId);
      r.photos = photos.map(slot);
      r.lastRead = lastRead;
    },
  };
}
