import { devices, expect, test, type Browser, type Page, type Route, type TestInfo, REAL_HUE } from './test';
import { BUZZ, emptyHome, isPhone, jpegSize, recordSounds, roomPhotoStore, SHOTS, signedIn, sounds, TAP, watchErrors } from './helpers';
import { readFileSync } from 'node:fs';
import type { HomeLayout } from '../../shared/contract';

/**
 * docs/LAYOUT-IMPORT.md "Phone camera": on a computer the photo tour shows a QR code; a phone opens /snap#<code>,
 * takes the photos, and the computer shows them arriving and reads the rooms. On a phone there is no QR code.
 * The API and S3 are stubbed at the network; every picture is generated.
 */
const shot = (page: Page, info: TestInfo, step: string) => page.screenshot({ path: `${SHOTS}/phone-${info.project.name}-${step}.png` });

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const BUCKET = 'https://lumen-test-bucket.s3.eu-north-1.amazonaws.com';
const CODES = ['PhoneCodeNumberOne_AAA', 'PhoneCodeNumberTwo_BBB', 'PhoneCodeNumberThreeCC'];
const GONE = 'This code has run out. On your computer, tap Show a new code and scan it again.';

const PLAN_RESULT = {
  kind: 'plan', units: 'cm', image: { widthPx: 2048, heightPx: 1365 }, cmPerPx: 0.5955,
  walls: [
    { id: 'w1', a: [110, 81], b: [1110, 81], outer: true, thicknessCm: 20 },
    { id: 'w2', a: [1110, 81], b: [1110, 531], outer: true, thicknessCm: 20 },
    { id: 'w3', a: [1110, 531], b: [110, 531], outer: true, thicknessCm: 20 },
    { id: 'w4', a: [110, 531], b: [110, 81], outer: true, thicknessCm: 20 },
    { id: 'w5', a: [710, 81], b: [710, 531], thicknessCm: 10, openings: [{ kind: 'door', atCm: 155, widthCm: 90 }] },
  ],
  rooms: [
    { id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[110, 81], [710, 81], [710, 531], [110, 531]] },
    { id: 'r2', name: 'Bedroom', archetype: 'bedroom', polygon: [[710, 81], [1110, 81], [1110, 531], [710, 531]] },
  ],
  flags: [], notes: '',
  scale: { source: 'dimensions', cmPerPx: 0.5955, confidence: 0.9, agreeing: 3, readings: 3, stated: null, example: { text: '10.00 m', cm: 1000, a: [185, 110], b: [1864, 110] } },
};

const roomResult = (roomId: string) => ({
  kind: 'room', units: 'cm', roomId,
  furniture: [{ id: 'f1', kind: 'sofa', sizeCm: [230, 80, 95], position: [400, 0, 300], rotation: 0, color: '#8a8f99', material: 'fabric', confidence: 0.9 }],
  lamps: [], flags: [], notes: '',
});

type Photo = { room: number; shot: number; photoId: string };
/** Everything the stubs share between the computer's page and the phone's page. */
type World = {
  layout: HomeLayout;
  calls: string[];
  phoneCalls: { route: string; body: Record<string, unknown>; url: string; headers: Record<string, string> }[];
  s3: Map<string, Buffer>;
  pairingBodies: { tour: { roomId: string; shots: unknown[] }[]; plan: Record<string, unknown> }[];
  code: string | null;
  /** "Stop" keeps the pairing (and its photos); it only turns the code off. */
  stopped: boolean;
  expired: boolean;
  /** Making a code fails (429 pairing_limit). */
  createFails: boolean;
  connected: boolean;
  at: { room: number; shot: number };
  done: boolean;
  photos: Photo[];
  /** Room reads, each with the photo ids its room kept when it started (docs/ROOM-PHOTOS.md). */
  roomReads: { room: { id: string }; photoIds: string[] }[];
  kept: ReturnType<typeof roomPhotoStore>;
};

const newWorld = (): World => ({
  layout: { ...structuredClone(SAMPLE), placeholder: false, version: 3 }, calls: [], phoneCalls: [], s3: new Map(), pairingBodies: [],
  code: null, stopped: false, expired: false, createFails: false, connected: false, at: { room: 0, shot: 0 }, done: false, photos: [], roomReads: [], kept: roomPhotoStore(BUCKET),
});

const s3cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT,GET', 'access-control-allow-headers': 'content-type' };

/** S3 for both pages: takes presigned PUTs and serves what was put back to <img>. */
async function stubS3(page: Page, w: World) {
  await page.route(`${BUCKET}/**`, async (r) => {
    const req = r.request();
    const key = new URL(req.url()).pathname;
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: s3cors });
    if (req.method() === 'PUT') { w.s3.set(key, req.postDataBuffer()!); return r.fulfill({ status: 200, headers: s3cors, body: '' }); }
    const body = w.s3.get(key);
    return r.fulfill({ status: body ? 200 : 404, headers: { ...s3cors, 'content-type': 'image/jpeg' }, body: body ?? '' });
  });
}

let ticket = 0;
const upload = (scan: string, kind: string, bytes: number) => {
  const photoId = `p_${String(++ticket).padStart(16, '0')}`;
  return { photoId, kind, method: 'PUT', url: `${BUCKET}/scans/${scan}/${kind}/${photoId}.jpg?X-Amz-Signature=test`, headers: { 'Content-Type': 'image/jpeg' }, expiresAt: '2026-12-11T12:10:00.000Z', bytes };
};

const view = (w: World) => ({
  status: w.stopped ? 'stopped' : w.expired ? 'expired' : w.done ? 'done' : w.connected ? 'connected' : 'waiting', expiresAt: '2026-12-11T12:30:00.000Z', at: w.at, done: w.done,
  photos: w.photos.map((p) => ({ ...p, url: `${BUCKET}/scans/s_test/photo/${p.photoId}.jpg?X-Amz-Signature=view` })),
});

/** The computer: signed in, the import API (with the phone code routes) stubbed. */
async function computer(page: Page, w: World) {
  await signedIn(page);
  await recordSounds(page);
  const home = emptyHome();
  await page.route('**/api/home', (r) => r.fulfill({ json: home }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } }));
  await page.route('**/api/layout', async (r) => {
    if (r.request().method() === 'PUT') { const b = r.request().postDataJSON() as HomeLayout; w.layout = { ...b, version: b.version + 1 }; }
    return r.fulfill({ json: w.layout });
  });
  const jobs = new Map<string, { polls: number; result: unknown; type: string }>();
  const job = (id: string, status: string, result: unknown, type: string) => ({
    job: { id, scanId: 's_test', type, status, createdAt: '2026-12-11T12:00:00.000Z', updatedAt: '2026-12-11T12:00:00.000Z', model: 'm', attempts: 1, usage: { inputTokens: 1, outputTokens: 1, calls: 1 }, result, error: null },
  });
  await page.route('**/api/import**', async (r: Route) => {
    const req = r.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    w.calls.push(`${req.method()} ${path}`);
    if (path === '/import') {
      return r.fulfill({ json: {
        aiConnected: true, scansToday: 0, costHint: 'About $2–8 per home scan', underlay: null,
        limits: { scansPerDay: 5, planReadsPerScan: 3, roomReadsPerScan: 30, photosPerScan: 1000, plansPerScan: 3, photosPerRoomRead: 150, maxUploadBytes: 5242880, photosPerRoom: 150, readsPerRoomPerDay: 6 },
      } });
    }
    if (path === '/import/scans') return r.fulfill({ status: 201, json: { scan: { id: 's_test', createdAt: '2026-12-11T12:00:00.000Z', planReads: 0, roomReads: 0, photos: 0, plans: 0, usage: { inputTokens: 0, outputTokens: 0, calls: 0 } } } });
    if (path === '/import/scans/s_test/uploads') {
      const { files } = req.postDataJSON() as { files: { kind: string; bytes: number }[] };
      return r.fulfill({ json: { uploads: files.map((f) => upload('s_test', f.kind, f.bytes)) } });
    }
    if (path === '/import/scans/s_test/plan-read') {
      jobs.set('j_plan', { polls: 0, result: PLAN_RESULT, type: 'plan' });
      return r.fulfill({ status: 202, json: job('j_plan', 'queued', null, 'plan') });
    }
    const kept = w.kept.handle(req.method(), path, req.postData() ? req.postDataJSON() : null);
    if (kept) return r.fulfill(kept);
    const rm = path.match(/^\/import\/rooms\/([^/]+)\/read$/);
    if (rm) {
      const b = req.postDataJSON();
      w.roomReads.push({ ...b, photoIds: w.kept.photoIds(rm[1]!) });
      const id = `j_${b.room.id}`;
      jobs.set(id, { polls: 0, result: roomResult(b.room.id), type: 'room' });
      return r.fulfill({ status: 202, json: job(id, 'queued', null, 'room') });
    }
    const jm = path.match(/^\/import\/jobs\/(.+)$/);
    if (jm) {
      const j = jobs.get(jm[1]!)!;
      j.polls++;
      return r.fulfill({ json: job(jm[1]!, j.polls < 2 ? 'running' : 'done', j.polls < 2 ? null : j.result, j.type) });
    }
    if (path === '/import/underlay') return r.fulfill({ json: { underlay: { url: `${BUCKET}/underlay/plan.jpg`, widthPx: 2048, heightPx: 1365, cmPerPx: 0.5955 } } });
    if (path === '/import/scans/s_test/photos') return r.fulfill({ json: { deleted: 1 } });
    if (path === '/import/scans/s_test/pairing') {
      if (req.method() === 'POST') {
        if (w.createFails) return r.fulfill({ status: 429, json: { error: { code: 'pairing_limit', message: "That is a lot of codes for one scan. Use this computer's camera." } } });
        w.pairingBodies.push(req.postDataJSON());
        w.stopped = false;
        w.expired = false;
        w.code = CODES[w.pairingBodies.length - 1]!;
        w.connected = false;
        return r.fulfill({ status: 201, json: { pairing: { code: w.code, ...view(w) } } });
      }
      if (!w.code && !w.stopped && !w.expired) return r.fulfill({ status: 404, json: { error: { code: 'no_pairing', message: 'There is no phone code for this scan.' } } });
      if (req.method() === 'DELETE') { const was = !!w.code; w.code = null; w.stopped = true; return r.fulfill({ json: { stopped: was } }); }
      return r.fulfill({ json: { pairing: view(w) } });
    }
    return r.fulfill({ status: 404, json: { error: { code: 'not_found', message: path } } });
  });
  await stubS3(page, w);
}

/** The phone: no sign-in at all; only the four /api/snap routes, which need the current code in the body. */
async function phone(page: Page, w: World) {
  await recordSounds(page);
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/**', (r) => { w.calls.push('PHONE cognito'); return r.abort(); });
  await page.route('**/api/**', async (r) => {
    const req = r.request();
    const url = new URL(req.url());
    const route = url.pathname.replace(/^\/api\/snap\//, '');
    if (!url.pathname.startsWith('/api/snap/')) { w.calls.push(`PHONE ${req.method()} ${url.pathname}`); return r.fulfill({ status: 401, json: { error: { code: 'unauthorized', message: 'Sign in first.' } } }); }
    const body = req.postDataJSON() as Record<string, unknown>;
    w.phoneCalls.push({ route, body, url: req.url(), headers: req.headers() });
    if (!w.code || body.code !== w.code) return r.fulfill({ status: 404, json: { error: { code: 'no_pairing', message: 'This code does not work any more. Scan the new code on your computer.' } } });
    if (w.expired) return r.fulfill({ status: 410, json: { error: { code: 'pairing_expired', message: 'This code is too old. Scan the new code on your computer.' } } });
    const pb = w.pairingBodies.at(-1)!;
    if (route === 'session') {
      w.connected = true;
      return r.fulfill({ json: { tour: pb.tour, plan: pb.plan, at: w.at, done: w.done, taken: w.photos.map(({ room, shot: s }) => ({ room, shot: s })), expiresAt: '2026-12-11T12:30:00.000Z', limits: { maxUploadBytes: 5242880, maxSide: 2048, maxPhotosPerRoom: 150 } } });
    }
    if (route === 'uploads') return r.fulfill({ json: { upload: upload('s_test', 'photo', body.bytes as number) } });
    // As the API: a room on the tour, and one of its planned shots or one added after them (20 a room in all).
    const offTour = () => typeof body.room !== 'number' || !pb.tour[body.room] || (body.shot as number) >= Math.max(20, pb.tour[body.room]!.shots.length);
    if ((route === 'photos' || route === 'progress') && offTour()) return r.fulfill({ status: 400, json: { error: { code: 'invalid_request', message: 'That photo is not on the tour.' } } });
    if (route === 'photos') {
      const p = { room: body.room as number, shot: body.shot as number, photoId: body.photoId as string };
      w.photos = [...w.photos.filter((x) => x.room !== p.room || x.shot !== p.shot), p];
      return r.fulfill({ json: { ok: true } });
    }
    if (route === 'progress') { w.at = { room: body.room as number, shot: body.shot as number }; w.done = !!body.done; return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ status: 404, json: { error: { code: 'not_found', message: route } } });
  });
  await stubS3(page, w);
}

async function newPhone(browser: Browser, w: World): Promise<Page> {
  const { defaultBrowserType: _ignored, ...iphone } = devices['iPhone 15 Pro'];
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 402, height: 874 }, serviceWorkers: 'block' });
  await ctx.route((url) => REAL_HUE.test(url.hostname), (route) => route.abort('blockedbyclient'));
  const page = await ctx.newPage();
  await phone(page, w);
  return page;
}

/** A generated JPEG: a "floor plan" or a "room photo" (portrait, bigger than 2048 px, with a fake EXIF block). */
async function picture(page: Page, kind: 'plan' | 'photo'): Promise<Buffer> {
  const dataUrl = await page.evaluate((k) => {
    const c = document.createElement('canvas');
    c.width = k === 'plan' ? 2400 : 3024; c.height = k === 'plan' ? 1600 : 4032;
    const g = c.getContext('2d')!;
    g.fillStyle = k === 'plan' ? '#fff' : '#d8cbb8'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = k === 'plan' ? '#111' : '#9fc2db'; g.fillRect(c.width * 0.2, c.height * 0.2, c.width * 0.3, c.height * 0.3);
    return c.toDataURL('image/jpeg', 0.85);
  }, kind);
  const jpeg = Buffer.from(dataUrl.split(',')[1]!, 'base64');
  const exif = Buffer.from('Exif\0\0MM\0*GPSLatitude 59.3293N GPSLongitude 18.0686E', 'latin1');
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff]), exif, jpeg.subarray(2)]);
}

/** Plan → proposal → "Use this layout" → "Start the photo tour". */
async function toPhotoStep(page: Page) {
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await picture(page, 'plan') });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await page.getByRole('button', { name: 'Start the photo tour' }).click();
}

test('on a computer the photos are taken with the phone: QR code, live photos, then the room reads', async ({ page, browser }, info) => {
  test.skip(isPhone(info), 'a phone takes the photos itself (next test)');
  test.setTimeout(150_000);
  const w = newWorld();
  const errors = watchErrors(page, { ignore: /404|Not Found/ });
  await computer(page, w);
  await toPhotoStep(page);

  // The computer: a big QR code, one sentence, and the computer's own camera as the second choice.
  await expect(page.getByRole('heading', { name: 'Take the photos with your phone' })).toBeVisible();
  await expect(page.getByText('Open the camera on your phone and point it at this code.')).toBeVisible();
  const qr = page.getByRole('img', { name: /QR code/ });
  await expect(qr).toBeVisible();
  const box = (await qr.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(240);
  const url = (await qr.getAttribute('data-url'))!;
  expect(url).toBe(`${new URL(page.url()).origin}/snap#${CODES[0]}`);
  const other = page.getByRole('button', { name: "Use this computer's camera instead" });
  expect((await other.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  expect(await other.evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  expect(await page.locator('input[type=file][capture=environment]').count()).toBe(0);
  // The phone gets the shot list and the small plan, nothing more.
  const sent = w.pairingBodies[0]!;
  expect(sent.tour.map((r) => r.roomId)).toHaveLength(2);
  expect(Object.keys(sent.plan).sort()).toEqual(['rooms', 'walls']);
  expect(JSON.stringify(sent)).not.toMatch(/furniture|fixtures|hueRoomId|north/);
  await shot(page, info, '1-qr');

  // The phone opens the link: no sign-in, the same guided tour, the code gone from the address bar.
  const ph = await newPhone(browser, w);
  const phoneErrors = watchErrors(ph, { ignore: /404|Not Found/ });
  await ph.goto(url);
  await expect(ph.getByRole('heading', { name: 'Photos of your home' })).toBeVisible();
  const count = ph.locator('.imp-tour-count');
  await expect(count).toHaveText('Living room 1 of 2 · photo 1 of 13');
  expect(ph.url()).not.toContain(CODES[0]);
  await expect(ph.getByRole('img', { name: /The dot is where to stand/ })).toBeVisible();
  const camera = ph.locator('input[type=file][capture=environment]');
  await expect(camera).toHaveAttribute('accept', 'image/*');
  const take = ph.locator('label.imp-file', { hasText: 'Take the photo' });
  expect((await take.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await expect(ph.getByRole('button', { name: 'Skip this photo' })).toBeVisible();
  await expect(ph.getByRole('button', { name: 'Skip the living room' })).toBeVisible();

  // The computer sees the phone connect.
  await expect(page.getByRole('heading', { name: 'Your phone is connected' })).toBeVisible();
  await expect(page.getByTestId('phone-progress')).toHaveText('Living room · room 1 of 2 · photo 1 of 13');

  // Photo 1 on the phone: it arrives on the computer.
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') });
  await expect(ph.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await expect.poll(() => sounds(ph)).toContain(TAP); // the sound plays a moment after the screen changes
  await expect(page.getByRole('list', { name: 'Photos from your phone' }).getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await expect(page.getByText('1 photo so far')).toBeVisible();
  await shot(ph, info, '2-phone-tour');
  await shot(page, info, '2-arrived');

  // On to the bedroom: the computer starts the living room's read as soon as the phone moves past it.
  await ph.getByRole('button', { name: 'Next' }).click();
  await expect(count).toHaveText('Living room 1 of 2 · photo 2 of 13');
  await ph.getByRole('button', { name: 'Skip the living room' }).click();
  await expect(count).toHaveText('Bedroom 2 of 2 · photo 1 of 11');
  await expect(page.getByTestId('phone-progress')).toHaveText('Bedroom · room 2 of 2 · photo 1 of 11');
  await expect.poll(() => w.roomReads.length).toBe(1);
  expect(w.roomReads[0]!.room.id).toBe(w.layout.rooms[0]!.id);
  expect(w.roomReads[0]!.photoIds).toEqual([w.photos[0]!.photoId]);
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') });
  await expect(ph.getByRole('img', { name: 'Photo 1 of the Bedroom' })).toBeVisible();
  await expect(page.getByText('2 photos so far')).toBeVisible();

  // "Add another photo of this room" on the phone: one more step on the end, sent after the planned ones and
  // read with the bedroom.
  const add = ph.getByRole('button', { name: 'Add another photo of this room' });
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await add.click();
  await expect(count).toHaveText('Bedroom 2 of 2 · photo 12 of 12');
  await expect(page.getByTestId('phone-progress')).toHaveText('Bedroom · room 2 of 2 · photo 12 of 12');
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') });
  await expect(ph.getByRole('img', { name: 'Photo 12 of the Bedroom' })).toBeVisible();
  await expect(page.getByText('3 photos so far')).toBeVisible();
  expect(w.photos.at(-1)).toMatchObject({ room: 1, shot: 11 });
  await shot(ph, info, '2-phone-added');

  // Done on the phone: "Go back to your computer". The computer carries on by itself.
  await ph.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(ph.getByRole('heading', { name: 'Done' })).toBeVisible();
  await expect(ph.getByText('Go back to your computer.')).toBeVisible();
  await shot(ph, info, '3-phone-done');
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(w.roomReads.map((r) => r.photoIds)).toEqual([[w.photos[0]!.photoId], [w.photos[1]!.photoId, w.photos[2]!.photoId]]);
  expect(w.calls).toContain('DELETE /import/scans/s_test/pairing'); // the code stops once the photos are in

  // Every phone photo went up clean: JPEG, at most 2048 px, no EXIF or GPS. The code only ever in the body.
  const photos = [...w.s3.entries()].filter(([k]) => k.includes('/photo/')).map(([, b]) => b);
  expect(photos).toHaveLength(3);
  for (const b of photos) {
    expect(b.includes(Buffer.from('Exif'))).toBe(false);
    expect(b.includes(Buffer.from('GPS'))).toBe(false);
    expect(jpegSize(b)).toEqual({ w: 1536, h: 2048 });
  }
  for (const c of w.phoneCalls) {
    expect(c.url).not.toContain(c.body.code as string);
    expect(c.headers.authorization).toBeUndefined();
  }
  expect(w.calls.filter((c) => c.startsWith('PHONE'))).toEqual([]); // the phone never touched anything else
  expect(errors).toEqual([]);
  expect(phoneErrors).toEqual([]);
  await ph.context().close();
});

test('Stop turns the code off at once, keeps the photos, and a new code works', async ({ page, browser }, info) => {
  test.skip(isPhone(info), 'computers only');
  test.setTimeout(120_000);
  const w = newWorld();
  await computer(page, w);
  await toPhotoStep(page);
  const qr = page.getByRole('img', { name: /QR code/ });
  const old = (await qr.getAttribute('data-url'))!;
  // The phone already sent the first living-room photo and is on the second one.
  const sent = await picture(page, 'photo');
  w.s3.set('/scans/s_test/photo/p_phone00000000001.jpg', sent);
  w.photos = [{ room: 0, shot: 0, photoId: 'p_phone00000000001' }];
  w.at = { room: 0, shot: 1 };
  w.connected = true;
  await expect(page.getByRole('list', { name: 'Photos from your phone' }).getByRole('img')).toHaveCount(1);
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('heading', { name: 'The code is off' })).toBeVisible();
  expect(w.calls).toContain('DELETE /import/scans/s_test/pairing');
  // The photo that arrived before Stop is still there, and Continue still works.
  await expect(page.getByRole('list', { name: 'Photos from your phone' }).getByRole('img')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();

  const ph = await newPhone(browser, w);
  await ph.goto(old);
  await expect(ph.getByRole('heading', { name: 'This code does not work' })).toBeVisible();
  await expect(ph.getByRole('alert')).toHaveText(GONE);
  await expect.poll(() => sounds(ph)).toContain(BUZZ); // the sound plays a moment after the screen changes
  await shot(ph, info, '4-phone-gone');

  await page.getByRole('button', { name: 'Show a new code' }).click();
  await expect(qr).toHaveAttribute('data-url', /#PhoneCodeNumberTwo_BBB$/);
  // A new code keeps the photos.
  await expect(page.getByRole('list', { name: 'Photos from your phone' }).getByRole('img')).toHaveCount(1);
  await ph.goto((await qr.getAttribute('data-url'))!);
  await expect(ph.locator('.imp-tour-count')).toHaveText('Living room 1 of 2 · photo 2 of 13');
  await expect(page.getByRole('heading', { name: 'Your phone is connected' })).toBeVisible();

  // "Use this computer's camera instead": the code stops, the tour goes on here from where the phone was,
  // and the phone's photo is sent with its room.
  await page.getByRole('button', { name: "Use this computer's camera instead" }).click();
  await expect(page.locator('input[type=file][capture=environment]')).toHaveCount(1);
  await expect(page.locator('.imp-tour-count')).toHaveText('Living room 1 of 2 · photo 2 of 13');
  await expect.poll(() => w.code).toBeNull();
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect.poll(() => w.roomReads.map((r) => r.photoIds)).toEqual([['p_phone00000000001']]);
  await ph.context().close();
});

test('an old code that cannot be renewed stops asking, with one error sound', async ({ page }, info) => {
  test.skip(isPhone(info), 'computers only');
  test.setTimeout(90_000);
  const w = newWorld();
  await computer(page, w);
  await toPhotoStep(page);
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  const before = (await sounds(page)).filter((v) => v === BUZZ).length;
  w.createFails = true;
  w.expired = true;
  await expect(page.getByRole('alert')).toHaveText("That is a lot of codes for one scan. Use this computer's camera.");
  await expect(page.getByRole('heading', { name: 'The code is off' })).toBeVisible();
  const posts = () => w.calls.filter((c) => c === 'POST /import/scans/s_test/pairing').length;
  const tries = posts();
  await page.waitForTimeout(5000); // more than two polls
  expect(posts()).toBe(tries);
  expect((await sounds(page)).filter((v) => v === BUZZ).length - before).toBe(2); // one Double Buzz
  await expect(page.getByRole('button', { name: "Use this computer's camera instead" })).toBeVisible();
});

test('on a phone there is no QR code: the tour opens the camera straight away', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phones only');
  test.setTimeout(120_000);
  const w = newWorld();
  await computer(page, w);
  await toPhotoStep(page);
  await expect(page.locator('.imp-tour-count')).toHaveText('Living room 1 of 2 · photo 1 of 13');
  await expect(page.locator('input[type=file][capture=environment]')).toHaveCount(1);
  await expect(page.getByRole('img', { name: /QR code/ })).toHaveCount(0);
  expect(w.calls.filter((c) => c.includes('/pairing'))).toEqual([]);
  await shot(page, info, '5-phone-own-camera');
});

// ---------- back from another app (the owner went to Slack and came back) ----------

/** A world with a live code and a small two-room tour, without the computer's page. */
function phoneWorld(): World {
  const w = newWorld();
  const shotAt = (text: string) => ({ kind: 'corner', stand: [0.4, 0.4], look: [3.6, 3.6], text });
  w.pairingBodies.push({
    tour: [
      { roomId: 'r1', shots: [shotAt('Stand in the corner with the dot.'), shotAt('Now the other corner.')] },
      { roomId: 'r2', shots: [shotAt('Stand in the corner with the dot.'), shotAt('Now the other corner.')] },
    ],
    plan: {
      rooms: [
        { id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[0, 0], [4, 0], [4, 4], [0, 4]] },
        { id: 'r2', name: 'Bedroom', archetype: 'bedroom', polygon: [[4, 0], [8, 0], [8, 4], [4, 4]] },
      ],
      walls: [{ a: [0, 0], b: [8, 0] }, { a: [8, 0], b: [8, 4] }, { a: [8, 4], b: [0, 4] }, { a: [0, 4], b: [0, 0] }, { a: [4, 0], b: [4, 4] }],
    },
  });
  w.code = CODES[0]!;
  return w;
}

/** The page goes to the background (another app) and comes back. */
async function awayAndBack(page: Page) {
  await page.evaluate(async () => {
    const set = (v: 'hidden' | 'visible') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => v === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    set('hidden');
    await new Promise((r) => setTimeout(r, 50));
    set('visible');
  });
}

/** S3 PUTs that never answer while `hang.on` (iOS stopped the page half way through the upload). */
async function hangingS3(page: Page) {
  const hang = { on: true, held: 0 };
  await page.route(`${BUCKET}/**`, async (r) => {
    if (hang.on && r.request().method() === 'PUT') { hang.held++; return; } // never answered
    return r.fallback();
  });
  return hang;
}

/** A hanging photo, the page away and back: the button works again and the next photo saves. */
async function recoversFromHang(page: Page, take: () => Promise<Buffer>) {
  const hang = await hangingS3(page);
  const camera = page.locator('input[type=file][capture=environment]');
  await camera.evaluate((e) => { e.dataset.old = '1'; });
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await take() });
  await expect(page.locator('label.imp-file', { hasText: 'Saving the photo…' })).toBeVisible();
  await expect(camera).toBeDisabled();
  await expect.poll(() => hang.held).toBe(1);

  await awayAndBack(page);
  await expect(page.getByRole('alert')).toHaveText("That photo didn't save. Take it again.");
  const label = page.locator('label.imp-file', { hasText: 'Take the photo' });
  await expect(label).toBeVisible();
  expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  expect(await label.evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  await expect(camera).toBeEnabled();
  await expect(camera).toHaveCount(1);
  await expect(page.locator('input[data-old]')).toHaveCount(0); // a new input, not the one from before
  // Hidden for the eye only: the input can still be opened by a tap on its label.
  const look = await camera.evaluate((e) => ({ display: getComputedStyle(e).display, visibility: getComputedStyle(e).visibility }));
  expect(look.display).not.toBe('none');
  expect(look.visibility).toBe('visible');
  await expect.poll(() => sounds(page)).toContain(BUZZ); // the sound plays a moment after the screen changes

  hang.on = false;
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await take() });
  await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
}

test('back from another app on /snap, a photo stuck saving is given up and the camera button works again', async ({ browser }, info) => {
  test.setTimeout(90_000);
  const w = phoneWorld();
  const ph = await newPhone(browser, w);
  const errors = watchErrors(ph, { ignore: /404|Not Found/ });
  await ph.goto(`/snap#${CODES[0]}`);
  await expect(ph.locator('.imp-tour-count')).toHaveText('Living room 1 of 2 · photo 1 of 2');
  await recoversFromHang(ph, () => picture(ph, 'photo'));
  await expect(ph.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  expect(w.photos).toHaveLength(1);
  await shot(ph, info, '6-phone-back');
  expect(errors).toEqual([]);
  await ph.context().close();
});

test('a reload of /snap goes on with the code kept for the tab, at the same photo', async ({ browser }) => {
  test.setTimeout(90_000);
  const w = phoneWorld();
  const ph = await newPhone(browser, w);
  await ph.goto(`/snap#${CODES[0]}`);
  const count = ph.locator('.imp-tour-count');
  await expect(count).toHaveText('Living room 1 of 2 · photo 1 of 2');
  expect(new URL(ph.url()).pathname + new URL(ph.url()).hash).toBe('/snap');
  await ph.locator('input[type=file][capture=environment]').setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') });
  await expect(ph.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();

  // The tab is reloaded (or iOS put it away and loads it again): no code in the address bar, still works.
  await ph.reload();
  await expect(count).toHaveText('Living room 1 of 2 · photo 1 of 2');
  await expect(ph.getByText('This photo is saved.')).toBeVisible();
  await ph.getByRole('button', { name: 'Next' }).click();
  await expect(count).toHaveText('Living room 1 of 2 · photo 2 of 2');
  await expect.poll(() => w.at).toEqual({ room: 0, shot: 1 });
  await ph.reload();
  await expect(count).toHaveText('Living room 1 of 2 · photo 2 of 2');
  // The code is never in a URL the page asked for.
  for (const c of w.phoneCalls) expect(c.url).not.toContain(CODES[0]);
  expect(await ph.evaluate(() => location.href)).not.toContain(CODES[0]);
  await ph.context().close();
});

test('back from another app with a code that ran out: plain words to get a new one', async ({ browser }, info) => {
  test.setTimeout(90_000);
  const w = phoneWorld();
  const ph = await newPhone(browser, w);
  await ph.goto(`/snap#${CODES[0]}`);
  await expect(ph.locator('.imp-tour-count')).toHaveText('Living room 1 of 2 · photo 1 of 2');
  // A real phone has been tapped before (it took the photos), which lets the page play sounds; WebKit
  // otherwise may keep the audio locked, and Lumen drops a sound it can't play now (docs/SOUNDS-AND-CURSOR.md).
  await ph.locator('.imp-tour-count').click();
  w.expired = true;
  await awayAndBack(ph);
  await expect(ph.getByRole('heading', { name: 'This code does not work' })).toBeVisible();
  await expect(ph.getByRole('alert')).toHaveText(GONE);
  await expect.poll(() => sounds(ph)).toContain(BUZZ); // the sound plays a moment after the screen changes
  await shot(ph, info, '7-phone-ran-out');
  // A reload still says so (the old code is kept for the tab, and the API still refuses it).
  await ph.reload();
  await expect(ph.getByRole('alert')).toHaveText(GONE);
  await ph.context().close();
});

test("the computer's own camera tour also comes back from a stuck photo", async ({ page }, info) => {
  test.setTimeout(150_000);
  const w = newWorld();
  await computer(page, w);
  await toPhotoStep(page);
  if (!isPhone(info)) await page.getByRole('button', { name: "Use this computer's camera instead" }).click();
  await expect(page.locator('.imp-tour-count')).toHaveText('Living room 1 of 2 · photo 1 of 13');
  await recoversFromHang(page, () => picture(page, 'photo'));
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
});

// ---------- look back, choose, save on the phone page (docs/LAYOUT-IMPORT.md "Look back, choose, save") ----------

test('on /snap: back into the room before, take a photo again there, and choose several; still no sign-in', async ({ browser }, info) => {
  test.setTimeout(90_000);
  const w = phoneWorld();
  const ph = await newPhone(browser, w);
  const errors = watchErrors(ph, { ignore: /404|Not Found/ });
  await ph.goto(`/snap#${CODES[0]}`);
  const count = ph.locator('.imp-tour-count');
  const camera = ph.locator('input[type=file][capture=environment]');
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') });
  await ph.getByRole('button', { name: 'Next' }).click();
  await ph.getByRole('button', { name: 'Skip this photo' }).click();
  await expect(count).toHaveText('Bedroom 2 of 2 · photo 1 of 2');
  // Back at the room's first photo: the last photo of the room before, and the computer is told.
  await ph.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(count).toHaveText('Living room 1 of 2 · photo 2 of 2');
  await expect.poll(() => w.at).toEqual({ room: 0, shot: 1 });
  await ph.getByRole('list', { name: 'Photos of the Living room' }).getByRole('button', { name: 'Photo 1, taken' }).click();
  const old = w.photos.find((p) => p.room === 0 && p.shot === 0)!.photoId;
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') });
  // The new photo takes the place of the old one on the same shot.
  await expect.poll(() => w.photos.find((p) => p.room === 0 && p.shot === 0)?.photoId).not.toBe(old);
  expect(w.photos.filter((p) => p.room === 0)).toHaveLength(1);
  // Several chosen from photo 2: it, then one added photo.
  await ph.getByRole('button', { name: 'Next' }).click();
  await ph.locator('input[type=file][multiple]').setInputFiles([
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: await picture(ph, 'photo') },
  ]);
  await expect(ph.getByTestId('tour-note')).toHaveText('2 photos added.');
  await expect.poll(() => w.photos.filter((p) => p.room === 0).map((p) => p.shot).sort()).toEqual([0, 1, 2]);
  await shot(ph, info, '7-phone-look-back');
  expect(w.calls.filter((c) => c.startsWith('PHONE'))).toEqual([]);
  expect(errors).toEqual([]);
  await ph.context().close();
});
