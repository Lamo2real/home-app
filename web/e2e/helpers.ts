/** Helpers shared by several browser specs. Imports go through './test' (the real-Hue guard). */
import { expect, type Locator, type Page, type TestInfo } from './test';
import { mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import type { HomeLayout, HomeState, Light, MeResponse } from '../../shared/contract';

/** Where specs save screenshots (web/review, gitignored). */
export const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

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

/** Home's keys are there: the shelf of scenes, or on a phone held upright its one bar (docs/LOOK.md "A calm Home"). */
export const homeUp = (page: Page) => expect(page.locator('.scenebar, .calm-bar').first()).toBeVisible();

/** The scenes: on the shelf, or in the sheet a phone's middle key opens. */
export async function scenes(page: Page): Promise<Locator> {
  await homeUp(page);
  const closed = page.locator('.calm-scene[aria-expanded="false"]');
  if (await closed.isVisible()) await closed.click();
  return page.getByRole('navigation', { name: 'Scenes' });
}

/** Closes what a phone's bar opened; nothing where nothing is open. */
export async function closeSheet(page: Page) {
  const x = page.locator('.calm-sheet-head').getByRole('button', { name: 'Close' });
  if (await x.isVisible()) await x.click();
  await expect(page.locator('.calm-sheet')).toHaveCount(0);
}

/** Chooses the time of day in the picture: from the pill's list, or on a phone under More. */
export async function pickTime(page: Page, name: 'Now' | 'Sunrise' | 'Afternoon' | 'Sunset' | 'Blue hour' | 'Night') {
  await homeUp(page);
  const more = page.locator('.calm-more');
  if (await more.isVisible()) {
    await more.click();
    await page.locator('.calm-tod', { hasText: name }).click();
    await closeSheet(page);
  } else {
    await page.getByRole('button', { name: /^Time of day:/ }).click();
    await page.getByRole('option', { name: new RegExp(`^${name}`) }).click();
  }
}

/** Opens Home and waits for its keys and the first 3D frame. */
export async function openHome(page: Page) {
  await page.goto('/');
  await homeUp(page);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
}

/**
 * A key for the view on Home. On a phone held upright the building has a key of its own, and the others are in the list
 * under More (docs/LOOK.md "Home"), which is opened first.
 */
export async function viewKey(page: Page, name: 'Arrange lamps and furniture' | 'Show the whole home' | 'Show the whole building' | 'Take a tour of your home'): Promise<Locator> {
  const key = page.getByRole('button', { name }), more = page.locator('.more-key[aria-expanded="false"]');
  await expect(key.or(more).first()).toBeVisible();
  if (!(await key.isVisible()) && await more.isVisible()) await more.click();
  return key;
}

/** A home with no rooms and no lights, as the API returns it before any are set up. */
export function emptyHome(): HomeState {
  return { source: 'hue', bridge: { id: 'b', name: 'Hue Bridge' }, rooms: [], lights: [], hueScenes: [], fetchedAt: new Date().toISOString() };
}

/**
 * Signed in to a deployed-looking app: `/config.json`, Cognito and `/api/me` stubbed at the network, and a refresh
 * token on disk. `hue` is what `/api/me` says about the bridge (linked by default); Cognito calls are pushed to
 * `cognito` by name. The spec stubs the rest of the API.
 */
export async function signedIn(page: Page, opts: { hue?: MeResponse['hue']; cognito?: string[] } = {}) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('lumen.auth')) localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'ref', email: 'me@example.com' }));
  });
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-amz-target,x-amz-user-agent', 'access-control-allow-methods': 'POST' };
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    opts.cognito?.push(route.request().headers()['x-amz-target']!.split('.').pop()!);
    return route.fulfill({ headers: cors, json: { AuthenticationResult: { AccessToken: 'acc', ExpiresIn: 3600, IdToken: 'x.e30.y', RefreshToken: 'ref' } } });
  });
  const hue = opts.hue ?? { linked: true, clientConfigured: true, bridgeId: 'b' };
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue } }));
  // The plan is asked for with or without a bridge. Nothing saved yet, unless a spec stubs its own after this.
  await page.route('**/api/layout', (r) => r.fulfill({ status: 404, json: { error: { code: 'no_layout', message: 'No layout has been saved yet.' } } }));
}

/** Collects page errors and console errors from now on. `ignore`: console errors the spec expects; `failedRequests`: count requests that fail too. */
export function watchErrors(page: Page, opts: { ignore?: RegExp; failedRequests?: boolean } = {}) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !opts.ignore?.test(m.text())) errors.push(m.text()); });
  if (opts.failedRequests) page.on('requestfailed', (r) => errors.push(`failed: ${r.url()}`));
  return errors;
}

/** What `sounds` holds for a click (Screen Tap's tone, once) and for a failure (Double Buzz's, twice). */
export const TAP = 1200, BUZZ = 150;

/** Records the frequencies the app's sounds set; read with `sounds`. */
export async function recordSounds(page: Page) {
  await page.addInitScript(() => {
    window.__sounds = [];
    const set = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (v: number, t: number) { window.__sounds.push(v); return set.call(this, v, t); };
  });
}

/** Frequencies the app's sounds have set so far (see `recordSounds`). */
export const sounds = (page: Page) => page.evaluate(() => window.__sounds);

/**
 * Forgets the sounds recorded so far, once the last one's quiet time is over: the app plays the same sound at most once every
 * 60 ms (docs/SOUNDS-AND-CURSOR.md), and a fast machine clicks the next button before that.
 */
export const clearSounds = (page: Page) => page.evaluate(async () => { await new Promise((ok) => setTimeout(ok, 80)); window.__sounds.length = 0; });

declare global {
  interface Window { __sounds: number[] }
}

/** The app's main navigation: the tab bar on a phone, the sidebar elsewhere. */
export const tabs = (page: Page, phone: boolean) => (phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav'));

/** A phone's bar has no Plan: it opens from the first row of Settings, "Draw my home". */
export async function goTo(page: Page, name: 'Home' | 'Rooms' | 'Plan' | 'Scenes' | 'Clock' | 'Settings', phone: boolean) {
  const viaSettings = phone && name === 'Plan';
  await tabs(page, phone).getByRole('button', { name: viaSettings ? 'Settings' : name }).click();
  if (viaSettings) await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /^Draw my home/ }).click();
}

/** Waits until the store has loaded the home. */
export async function storeReady(page: Page) {
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
}

/** Opens the demo home's Plan and waits for the canvas and the store. */
export async function openPlan(page: Page) {
  await page.goto('/plan?demo=1');
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  await storeReady(page);
}

/** The layout the store holds now. */
export const layout = (page: Page): Promise<HomeLayout> => page.evaluate(() => window.__lumenStore!.get().layout);

/** Picks a Plan tool from the tool bar. */
export async function tool(page: Page, name: string) {
  await page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name, exact: true }).click();
}

/** On a phone, opens the Plan's bottom sheet if it is closed. */
export async function openPanel(page: Page) {
  const expand = page.getByRole('button', { name: 'Expand the inspector' });
  if (await expand.isVisible()) {
    // The sheet may open by itself between the check and the click; it must be open after either way.
    await expand.click({ timeout: 5000 }).catch(() => {});
    await expect(page.locator('.plan-panel')).toHaveAttribute('data-open', 'true');
  }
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
 * On CI a walk's first 15 to 20 frames took 1 to 4 s each on a slow runner, so the wait is longer there.
 * `timeout`: on CI's software GL one frame of a lamp fading in can take 7 s at macbook-16's size, so a step
 * that lit or dimmed lamps waits longer.
 */
export async function settled(page: Page, quietMs = 600, timeout = process.env.CI ? 60_000 : 20_000) {
  let last = -1;
  let since = Date.now();
  await expect.poll(async () => {
    // A slow machine can take longer than `quietMs` to draw one frame: a booked frame is not quiet yet.
    const [f, drawing] = await page.evaluate(() => [window.__lumen!.frames(), !!window.__lumen!.house?.drawing] as const);
    if (f !== last || drawing) { last = f; since = Date.now(); }
    return Date.now() - since;
  }, { timeout, intervals: [100] }).toBeGreaterThanOrEqual(quietMs);
}

/**
 * How many pictures are drawn in `ms` while nothing happens: none, but for Live's sun, a step every 30 s of one frame each
 * (docs/LIVE-SUN.md). When a step falls in that time, look again: the next is 30 s away.
 */
export async function drawnAtRest(page: Page, ms = 500): Promise<number> {
  const look = async () => {
    const at = () => page.evaluate(() => ({ frames: window.__lumen!.frames(), sun: window.__lumenStore!.get().now }));
    const from = await at();
    await page.waitForTimeout(ms);
    const to = await at();
    return { drawn: to.frames - from.frames, stepped: to.sun !== from.sun };
  };
  const first = await look();
  if (!first.stepped) return first.drawn;
  await settled(page);
  return (await look()).drawn;
}

/**
 * Waits until an element stops moving: a sheet sliding up, or the plan panning above it. On CI's software GL a look
 * can take seconds while the page draws, so there is time for two looks there.
 */
export async function stopsMoving(target: Locator) {
  let last = '';
  await expect.poll(async () => {
    const now = JSON.stringify(await target.boundingBox());
    const still = now === last && now !== 'null'; // an element not drawn yet is not still
    last = now;
    return still;
  }, { timeout: process.env.CI ? 60_000 : 10_000, intervals: [100] }).toBe(true);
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

/**
 * Stands in for the browser's mouse lock (docs/WALK.md "Moving") on the next page load; the `noPointerLock` fixture
 * (test.ts) removes the real one, so a spec that tests the lock calls this first, then opens the page.
 * - 'grant': requestPointerLock locks at once, exitPointerLock frees, and `__browserFrees()` lets go the way the
 *   browser does on Esc or another window.
 * - 'refuse': every ask is refused (a rejected promise, as for no user gesture).
 * - 'silent': an ask neither grants nor refuses.
 * `window.__asked` counts the asks.
 */
export async function stubPointerLock(page: Page, how: 'grant' | 'refuse' | 'silent') {
  await page.addInitScript((mode) => {
    const w = window as unknown as { __lumenLockStub: boolean; __asked: number; __browserFrees: () => void };
    w.__lumenLockStub = true;
    w.__asked = 0;
    let locked: Element | null = null;
    const changed = () => setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 0);
    Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => locked });
    Element.prototype.requestPointerLock = function (this: Element) {
      w.__asked++;
      if (mode === 'refuse') return Promise.reject(new DOMException('No user gesture.', 'NotAllowedError'));
      if (mode === 'silent') return undefined as never;
      locked = this;
      changed();
      return Promise.resolve();
    };
    Document.prototype.exitPointerLock = function () { if (!locked) return; locked = null; changed(); };
    w.__browserFrees = () => {
      locked = null;
      document.dispatchEvent(new Event('pointerlockchange'));
    };
  }, how);
}

/** The first lamp of the living room that is on, on the 3D home. On a phone its room is gone to first: from far away a room's name stands for its lamps. */
export async function litLamp(page: Page, phone: boolean): Promise<Locator> {
  if (phone) {
    await page.locator('.room-tag', { hasText: 'Living room' }).click();
    await stopsMoving(page.getByRole('region', { name: 'Living room lights' }));
    await settled(page);
  }
  return page.locator('.hotspot[data-on="true"]').filter({ visible: true }).first();
}

/** What `GET /api/daylight` answers for a home where nothing follows the day. Home reads it for the Automatic key. */
export const DAYLIGHT_OFF = { settings: { enabled: false, roomIds: null, brightness: 70 }, status: { phase: 'off', level: 0, startsAt: null, darkAt: null, weather: 'live', handsOff: [], lastRunAt: null } };

/** The living room becomes one that no Hue room shows: another name and no type (a link to a Hue room that is gone counts as none). */
export const unlinkLiving = (page: Page) => page.evaluate(() => window.__lumenStore!.editLayout((l) => ({
  ...l, rooms: l.rooms.map(({ hueRoomId: _gone, ...r }) => (r.id === 'living' ? { ...r, name: 'Living room 2', archetype: 'other' as const } : r)),
}), { trusted: true }));
