import { expect, test, type Locator, type Page, type Route, type TestInfo } from './test';
import { isPhone, roomPhotoStore, settled, sounds, type StubLastRead } from './helpers';
import { mkdirSync, readFileSync } from 'node:fs';
import type { HomeLayout, HomeState } from '../../shared/contract';

/**
 * docs/ROOM-PHOTOS.md: every room keeps its photos; the owner replaces, deletes and adds them; Lumen asks for the
 * photos it still needs and checks the walls. The API and S3 are stubbed at the network (a copy of the demo home,
 * never the owner's); every picture is generated on a canvas.
 */
const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });
const shot = (page: Page, info: TestInfo, step: string) => page.screenshot({ path: `${SHOTS}/room-photos-${info.project.name}-${step}.png` });

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const BUCKET = 'https://lumen-test-bucket.s3.eu-north-1.amazonaws.com';
const ASK = 'Stand by the door and take a photo of the top of the wardrobe on wall 3, so I can see the gap up to the ceiling.';

const LAST_READ: StubLastRead = {
  jobId: 'j_old', at: '2026-12-12T09:00:00.000Z', status: 'done', confidence: 0.62, photosRead: 3,
  missing: [{ id: 'm1', text: ASK, kind: 'object', wall: 2, corner: null }],
};

/** The read's answer: a bed, Lumen is fairly sure, and it sees the first wall 12 cm longer and corner 2 at 92°. */
const REVIEW_ASK = 'Take a photo of the left side of the window on wall 3, so I can see how deep the sill is.';
/** `n`: which read this is; the first one asks for one more photo. */
const roomResult = (roomId: string, n = 2) => ({
  kind: 'room', units: 'cm', roomId, notes: '', flags: [],
  furniture: [{ id: 'f1', kind: 'bed', sizeCm: [160, 50, 200], position: [-320, 0, 230], rotation: 0, confidence: 0.8 }],
  lamps: [],
  check: {
    confidence: n === 1 ? 0.55 : 0.88,
    missing: n === 1 ? [{ id: 'm1', text: REVIEW_ASK, kind: 'window', wall: 2, corner: null }] : [],
    walls: [
      { wall: 0, planCm: 400, status: 'different', seenCm: 412, suggestCm: 412, confidence: 0.8, reason: 'The door is 90 cm wide.' },
      { wall: 1, planCm: 300, status: 'matches', seenCm: null, suggestCm: null, confidence: 0.9, reason: '' },
      { wall: 2, planCm: 400, status: 'not_seen', seenCm: null, suggestCm: null, confidence: 0, reason: '' },
      { wall: 3, planCm: 300, status: 'matches', seenCm: null, suggestCm: null, confidence: 0.9, reason: '' },
    ],
    corners: [{ corner: 1, planDeg: 90, status: 'different', seenDeg: 92, suggestDeg: 92, confidence: 0.7 }],
    features: [],
  },
});

type World = {
  layout: HomeLayout;
  kept: ReturnType<typeof roomPhotoStore>;
  reads: { room: { id: string; polygon: [number, number][] }; scanId: string | null; slotIds: unknown; openings: unknown[]; ceilingCm?: number }[];
  uploads: number;
  pairings: unknown[];
  image: Buffer | null;
};

function homeFor(): HomeState {
  return { source: 'hue', bridge: { id: 'b', name: 'Hue Bridge' }, rooms: [], lights: [], hueScenes: [], fetchedAt: new Date().toISOString() };
}

/** Signed in, with a copy of the demo home and the bedroom keeping 3 photos (one read before). */
async function deployed(page: Page, opts: { readsToday?: number } = {}): Promise<World> {
  const w: World = { layout: { ...structuredClone(SAMPLE), placeholder: false, version: 3 }, kept: roomPhotoStore(BUCKET), reads: [], uploads: 0, pairings: [], image: null };
  w.kept.seed('bedroom', [
    { photoId: 'p_0000000000000001', source: 'tour', shot: { kind: 'doorway', stand: [-2.2, 1.2], look: [-5, 3.6], text: 'Stand in the bedroom doorway. Point at the far left corner.' } },
    { photoId: 'p_0000000000000002', source: 'tour', shot: { kind: 'corner', stand: [-4.9, 1.1], look: [-1.4, 3.6], text: 'Stand in the corner with the dot. Point at the far corner.' } },
    { photoId: 'p_0000000000000003', source: 'added', shot: null },
  ], LAST_READ);
  if (opts.readsToday) w.kept.rooms.get('bedroom')!.readsToday = opts.readsToday;
  await page.addInitScript(() => {
    if (!localStorage.getItem('lumen.auth')) localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'ref', email: 'me@example.com' }));
    const g = window as unknown as { __sounds: number[] };
    g.__sounds = [];
    const set = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (v: number, t: number) { g.__sounds.push(v); return set.call(this, v, t); };
  });
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-amz-target,x-amz-user-agent', 'access-control-allow-methods': 'POST,PUT,GET' };
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ headers: cors, json: { AuthenticationResult: { AccessToken: 'acc', ExpiresIn: 3600, IdToken: 'x.e30.y', RefreshToken: 'ref' } } });
  });
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue: { linked: true, clientConfigured: true, bridgeId: 'b' } } }));
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor() }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } }));
  await page.route('**/api/daylight**', (r) => r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'No.' } } }));
  await page.route('**/api/layout', async (r) => {
    if (r.request().method() === 'PUT') { const b = r.request().postDataJSON() as HomeLayout; w.layout = { ...b, version: b.version + 1 }; }
    return r.fulfill({ json: w.layout });
  });
  const jobs = new Map<string, { polls: number; roomId: string; n: number }>();
  const job = (id: string, status: string, result: unknown) => ({
    job: { id, scanId: null, roomId: 'bedroom', type: 'room', status, createdAt: '2026-12-13T10:00:00.000Z', updatedAt: '2026-12-13T10:00:00.000Z', model: 'm', attempts: 1, usage: { inputTokens: 1, outputTokens: 1, calls: 1 }, result, error: null },
  });
  let n = 100;
  await page.route('**/api/import**', async (r: Route) => {
    const req = r.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    // Walking loads the views out of the windows (docs/WINDOW-VIEWS.md): this home has none.
    if (path === '/import/windows') return r.fulfill({ json: { windows: [], expiresAt: '2026-12-13T12:15:00.000Z' } });
    if (path === '/import') {
      return r.fulfill({ json: {
        aiConnected: true, aiReadsToday: 2, aiReadsResetAt: '2026-12-14T00:00:00.000Z', costHint: 'About $2–8 per home scan', roomReadCostHint: 'About $1–5 a room read', underlay: null,
        limits: { aiReadsPerDay: 40, planReadsPerScan: 3, roomReadsPerScan: 30, photosPerScan: 1000, plansPerScan: 3, photosPerRoomRead: 150, maxUploadBytes: 5242880, photosPerRoom: 150, readsPerRoomPerDay: 6 },
      } });
    }
    if (path === '/import/scans') return r.fulfill({ status: 201, json: { scan: { id: 's_room', createdAt: '2026-12-13T10:00:00.000Z', planReads: 0, roomReads: 0, photos: 0, plans: 0, usage: { inputTokens: 0, outputTokens: 0, calls: 0 } } } });
    if (path === '/import/scans/s_room/uploads') {
      const { files } = req.postDataJSON() as { files: { kind: string; bytes: number }[] };
      return r.fulfill({ json: { uploads: files.map(() => {
        const id = `p_${String(++n).padStart(16, '0')}`;
        w.uploads++;
        return { photoId: id, kind: 'photo', method: 'PUT', url: `${BUCKET}/scans/s_room/photo/${id}.jpg?X-Amz-Signature=test`, headers: { 'Content-Type': 'image/jpeg' } };
      }) } });
    }
    if (path === '/import/scans/s_room/photos') return r.fulfill({ json: { deleted: 0 } });
    if (path === '/import/scans/s_room/pairing') {
      if (req.method() === 'DELETE') return r.fulfill({ json: { stopped: true } });
      if (req.method() === 'POST') w.pairings.push(req.postDataJSON());
      return r.fulfill({ status: req.method() === 'POST' ? 201 : 200, json: { pairing: { code: 'AbCdEfGhIjKlMnOpQrSt_-', status: 'waiting', expiresAt: '2026-12-13T10:30:00.000Z', at: { room: 0, shot: 0 }, done: false, photos: [] } } });
    }
    const kept = w.kept.handle(req.method(), path, req.postData() ? req.postDataJSON() : null);
    if (kept) return r.fulfill(kept);
    const rm = path.match(/^\/import\/rooms\/([^/]+)\/read$/);
    if (rm) {
      const body = req.postDataJSON();
      w.reads.push(body);
      const id = `j_read_${w.reads.length}`;
      jobs.set(id, { polls: 0, roomId: rm[1]!, n: w.reads.length });
      return r.fulfill({ status: 202, json: job(id, 'queued', null) });
    }
    const jm = path.match(/^\/import\/jobs\/(.+)$/);
    if (jm) {
      const j = jobs.get(jm[1]!)!;
      j.polls++;
      return r.fulfill({ json: j.polls < 2 ? job(jm[1]!, 'running', null) : job(jm[1]!, 'done', roomResult(j.roomId, j.n)) });
    }
    return r.fulfill({ status: 404, json: { error: { code: 'not_found', message: path } } });
  });
  const s3cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT,GET', 'access-control-allow-headers': 'content-type' };
  await page.route(`${BUCKET}/**`, async (r) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: s3cors });
    if (req.method() === 'PUT') { w.image ??= req.postDataBuffer(); return r.fulfill({ status: 200, headers: s3cors, body: '' }); }
    return r.fulfill({ status: 200, headers: { ...s3cors, 'content-type': w.image ? 'image/jpeg' : 'image/png' }, body: w.image ?? TINY });
  });
  return w;
}

/** A 1 × 1 picture, until a generated photo has been uploaded. */
const TINY = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** A generated "room photo": a floor, a wall, a window. */
async function roomPhoto(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1600; c.height = 1200;
    const g = c.getContext('2d')!;
    g.fillStyle = '#d8cbb8'; g.fillRect(0, 0, 1600, 1200);
    g.fillStyle = '#b89a78'; g.fillRect(0, 780, 1600, 420);
    g.fillStyle = '#9fc2db'; g.fillRect(960, 180, 400, 360);
    g.fillStyle = '#6e7480'; g.fillRect(160, 600, 640, 240);
    return c.toDataURL('image/jpeg', 0.85);
  });
  return { name: 'room.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(dataUrl.split(',')[1]!, 'base64') };
}

/**
 * Takes a photo with `button`: on a phone its own camera input; on a computer the small choice, then Pick a file.
 */
async function takeWith(page: Page, info: TestInfo, button: Locator) {
  const file = await roomPhoto(page);
  if (isPhone(info)) {
    await button.locator('input[type=file]').setInputFiles(file);
    return;
  }
  await button.click();
  const sheet = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Use my phone' }) });
  await expect(sheet.getByRole('button', { name: 'Use my phone' })).toBeVisible();
  await sheet.locator('input[type=file]').setInputFiles(file);
}

const layoutOf = (page: Page) => page.evaluate(() => window.__lumenStore!.get().layout);
const edge = (l: HomeLayout, roomId: string, i: number) => {
  const p = l.rooms.find((r) => r.id === roomId)!.polygon;
  const a = p[i]!, b = p[(i + 1) % p.length]!;
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
};
const clearSounds = (page: Page) => page.evaluate(() => { (window as unknown as { __sounds: number[] }).__sounds.length = 0; });

async function big(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  // Measured once a dialog's opening animation has finished.
  await expect.poll(async () => Math.min((await target.boundingBox())!.height, (await target.boundingBox())!.width)).toBeGreaterThanOrEqual(48);
  expect(await target.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
  return errors;
}

test('from the Plan: see the room\'s photos, replace one (it keeps its place), and delete one after a question', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  const w = await deployed(page);
  await page.goto('/plan');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  if (isPhone(info)) {
    const expand = page.getByRole('button', { name: 'Expand the inspector' });
    if (await expand.isVisible()) await expand.click({ timeout: 5000 }).catch(() => {});
  }
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'room', id: 'bedroom' }));
  const see = page.getByRole('button', { name: /^See this room's photos/ });
  await big(see);
  await expect(page.getByRole('button', { name: 'Take all photos again' })).toBeVisible();
  await see.click();
  await expect(page).toHaveURL(/\/plan\/photos\?room=bedroom$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Photos · Bedroom' })).toBeVisible();
  await expect(page.getByTestId('photos-line')).toHaveText(/^3 photos of 150\. Last read .+\.$/);
  await expect(page.getByTestId('room-sure')).toHaveText('Lumen is fairly sure.');
  const tiles = page.getByTestId('room-photo');
  await expect(tiles).toHaveCount(3);
  await expect(tiles.nth(0)).toContainText('Stand in the bedroom doorway.');
  await shot(page, info, '1-grid');
  // Nothing in a tile sticks out over the next one (a phone's two columns are narrow).
  const spill = await tiles.evaluateAll((els) => els.flatMap((t) => {
    const r = t.getBoundingClientRect();
    return [...t.querySelectorAll('*')].filter((c) => {
      const b = c.getBoundingClientRect();
      return b.width > 0 && (b.left < r.left - 0.5 || b.right > r.right + 0.5);
    }).map((c) => c.className || c.tagName);
  }));
  expect(spill).toEqual([]);

  // Replace photo 2: the same slot, in the same place, with the new picture.
  const before = w.kept.rooms.get('bedroom')!.photos.map((p) => p.id);
  const replace = tiles.nth(1).locator('[aria-label="Replace photo 2"]');
  await big(replace);
  await clearSounds(page);
  await takeWith(page, info, replace);
  await expect(tiles.nth(1).getByText(/^Changed /)).toBeVisible();
  const put = w.kept.calls.find((c) => c.method === 'PUT' && c.slotId)!;
  expect(put.slotId).toBe(before[1]);
  expect(put.scanId).toBe('s_room');
  expect(w.kept.rooms.get('bedroom')!.photos.map((p) => p.id)).toEqual(before);
  expect(w.kept.rooms.get('bedroom')!.photos[1]!.photoId).toBe(put.photoId);
  await expect.poll(() => sounds(page)).toContain(900); // the sound plays a moment after the screen changes

  // Delete photo 1: asked first, "Keep" changes nothing.
  const del = tiles.nth(0).getByRole('button', { name: 'Delete photo 1' });
  await big(del);
  await del.click();
  const ask = page.getByRole('alertdialog', { name: 'Delete this photo?' });
  await expect(ask).toContainText('It is gone for good.');
  await shot(page, info, '2-delete');
  await ask.getByRole('button', { name: 'Keep' }).click();
  await expect(tiles).toHaveCount(3);
  await del.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(tiles).toHaveCount(2);
  expect(w.kept.calls.filter((c) => c.method === 'DELETE').map((c) => c.slotId)).toEqual([before[0]]);
  await expect(page.getByTestId('photos-line')).toHaveText(/^2 photos of 150\./);

  // Back in the Plan, the button knows the count now.
  await page.getByRole('button', { name: 'Plan', exact: true }).first().click();
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'room', id: 'bedroom' }));
  await expect(page.getByRole('button', { name: "See this room's photos (2)" })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a room keeps up to 150 photos, and one read takes every one of them', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  const w = await deployed(page);
  const many = (count: number) => Array.from({ length: count }, (_, i) => ({ photoId: `p_${String(5000 + i).padStart(16, '0')}` }));
  w.kept.seed('bedroom', many(120), LAST_READ);
  await page.goto('/plan/photos?room=bedroom');
  await expect(page.getByTestId('photos-line')).toHaveText(/^120 photos of 150\. Last read .+\.$/, { timeout: 30_000 });
  await expect(page.getByTestId('room-photo')).toHaveCount(120);
  await expect(page.getByText('Delete some to add more.')).toHaveCount(0);
  await expect(page.getByTestId('read-partial')).toHaveCount(0);
  const read = page.getByRole('button', { name: 'Read the room again' });
  await big(read);
  await expect(page.getByTestId('read-cost')).toHaveText("Uses 1 of today's AI reads (38 left). About $1–5 a room read.");
  await shot(page, info, '1b-many');
  await read.click();
  await expect(page).toHaveURL(/\/plan\/import\?room=bedroom&job=j_read_1$/);
  // No subset: the API reads all 120 (in two passes, docs/ROOM-PHOTOS.md "Reads in passes").
  expect(w.reads).toHaveLength(1);
  expect(w.reads[0]!.slotIds).toBeNull();

  // A read whose second pass failed kept the answer of the first: the page says so and asks for a new read.
  w.kept.seed('bedroom', many(101), { ...LAST_READ, at: '2026-12-14T09:00:00.000Z', photosRead: 51 });
  await page.goto('/plan/photos?room=bedroom');
  await expect(page.getByTestId('read-partial')).toHaveText('Last time Lumen could only look at 51 of these photos. Read the room again so it sees them all.', { timeout: 30_000 });
  await expect(read).toHaveClass(/primary/);

  // At 150 the room is full: it says so in plain words.
  w.kept.seed('bedroom', many(150), LAST_READ);
  await page.goto('/plan/photos?room=bedroom');
  await expect(page.getByTestId('photos-line')).toHaveText(/^150 photos of 150\./, { timeout: 30_000 });
  await expect(page.getByText('This room has 150 photos. Delete some to add more.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('photo links that are about to stop working are loaded again, so no picture breaks', async ({ page }) => {
  const errors = watchErrors(page);
  const w = await deployed(page);
  w.kept.links.seconds = 30; // less than the minute's notice: the page asks for fresh links at once
  await page.goto('/plan/photos?room=bedroom');
  await expect(page.getByTestId('room-photo')).toHaveCount(3);
  await expect.poll(() => w.kept.links.gets).toBe(2);
  // Fresh links still this short: the page waits a minute before it asks again, it does not ask over and over.
  await page.waitForTimeout(1500);
  expect(w.kept.links.gets).toBe(2);
  // Coming back to the page after the links stopped working asks only when it is due.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(500);
  expect(w.kept.links.gets).toBe(2);
  // The cost words are the API's own (`roomReadCostHint`), not a copy in the page.
  await expect(page.getByTestId('read-cost')).toHaveText("Uses 1 of today's AI reads (38 left). About $1–5 a room read.");
  expect(errors).toEqual([]);
});

test('Lumen asks for a photo: take it, read the room again, use its wall length, and undo it', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const w = await deployed(page);
  await page.goto('/plan/photos?room=bedroom');
  const asks = page.getByTestId('missing-photos');
  await expect(asks.getByRole('heading', { name: 'To make this exact, take these photos:' })).toBeVisible();
  await expect(asks).toContainText(ASK);
  await expect(asks.getByRole('img', { name: 'Plan of the Bedroom. Wall 3 is marked.' })).toBeVisible();
  const takeIt = asks.locator('button, label').filter({ hasText: 'Take this photo' });
  await big(takeIt);
  await shot(page, info, '3-asks');
  await takeWith(page, info, takeIt);
  await expect(asks.getByText('You took this one')).toBeVisible();
  const added = w.kept.calls.find((c) => c.method === 'POST')!;
  expect(added.photos).toHaveLength(1);
  expect(added.photos![0]).toMatchObject({ source: 'missing', ask: ASK });
  expect(added.photos![0]!.shot!.text).toBe(ASK);
  await expect(page.getByTestId('room-photo')).toHaveCount(4);

  // Read the room again: now the main button, with what it costs.
  const read = page.getByRole('button', { name: 'Read the room again' });
  await big(read);
  await expect(read).toHaveClass(/primary/);
  await expect(page.getByTestId('read-cost')).toHaveText("Uses 1 of today's AI reads (38 left). About $1–5 a room read.");
  await clearSounds(page);
  await read.click();
  await expect(page).toHaveURL(/\/plan\/import\?room=bedroom&job=j_read_1$/);
  expect(w.reads).toHaveLength(1);
  expect(w.reads[0]!.scanId).toBeNull();
  expect(w.reads[0]!.slotIds).toBeNull();
  expect(w.reads[0]!.room.polygon).toEqual([[-520, 80], [-120, 80], [-120, 380], [-520, 380]]);
  expect(w.reads[0]!.openings).toEqual([
    { wall: 0, kind: 'door', centerCm: 300, widthCm: 90 },
    { wall: 2, kind: 'window', centerCm: 200, widthCm: 180 },
    { wall: 3, kind: 'window', centerCm: 150, widthCm: 120 },
  ]);

  // The review: how sure Lumen is, then its wall checks, then the furniture.
  await expect(page.getByTestId('room-sure')).toHaveText('Lumen is not sure yet.', { timeout: 30_000 });
  const checks = page.getByTestId('wall-check');
  await expect(checks).toHaveCount(2);
  await expect(checks.nth(0)).toContainText('Lumen thinks the wall between corner 1 and corner 2 is 4.12 m. Your plan says 4.00 m.');
  await expect(checks.nth(1)).toContainText('Lumen thinks corner 2 is 92°. Your plan says 90°.');
  await shot(page, info, '4-checks');
  // Keep hides one and changes nothing.
  const keep = checks.nth(1).getByRole('button', { name: 'Keep 90°' });
  await big(keep);
  const l0 = await layoutOf(page);
  await keep.click();
  await expect(checks).toHaveCount(1);
  expect(await layoutOf(page)).toEqual(l0);

  // Use 4.12 m: exactly that, the office next door follows, one undo step.
  const use = checks.nth(0).getByRole('button', { name: 'Use 4.12 m' });
  await big(use);
  await clearSounds(page);
  await use.click();
  await expect(page.getByText('The wall is now 4.12 m.')).toBeVisible();
  await expect.poll(() => sounds(page)).toContain(900); // the sound plays a moment after the screen changes
  const l1 = await layoutOf(page);
  expect(edge(l1, 'bedroom', 0)).toBeCloseTo(4.12, 9);
  expect(edge(l1, 'office', 0)).toBeCloseTo(2.88, 9);
  expect(l1.walls[6]!.a).toEqual([-1.08, 0.8]);
  // Undo puts it back exactly.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => edge(await layoutOf(page), 'bedroom', 0)).toBeCloseTo(4, 9);
  expect((await layoutOf(page)).walls).toEqual(l0.walls);
  await expect(checks).toHaveCount(1);

  // Use it again and keep it: the Plan's own length field says 412 cm.
  await checks.nth(0).getByRole('button', { name: 'Use 4.12 m' }).click();
  await expect(page.getByText('The wall is now 4.12 m.')).toBeVisible();
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.getByRole('alertdialog', { name: 'Replace the furniture in Bedroom?' }).getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(page.getByRole('heading', { name: 'Bedroom is done' })).toBeVisible();
  await page.getByRole('button', { name: 'Open the Plan' }).click();
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  if (isPhone(info)) {
    const expand = page.getByRole('button', { name: 'Expand the inspector' });
    if (await expand.isVisible()) await expand.click({ timeout: 5000 }).catch(() => {});
  }
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'room', id: 'bedroom' }));
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('412');
  await expect.poll(() => edge(w.layout, 'bedroom', 0)).toBeCloseTo(4.12, 9);
  await shot(page, info, '5-plan');
  expect(errors).toEqual([]);
});

test('add photos: on a computer the phone\'s QR code or a file; a read Lumen cannot start says why with Step down', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  const w = await deployed(page, { readsToday: 6 });
  await page.goto('/plan/photos?room=bedroom');
  await expect(page.getByTestId('room-photo')).toHaveCount(3);
  const add = page.locator('.rp-main').locator('button, label').filter({ hasText: 'Add photos' });
  await big(add);
  if (!isPhone(info)) {
    await add.click();
    const sheet = page.getByRole('dialog', { name: 'Add photos' });
    const phone = sheet.getByRole('button', { name: 'Use my phone' });
    await big(phone);
    await phone.click();
    const dialog = page.getByRole('dialog', { name: 'Take it with your phone' });
    await expect(dialog.getByRole('img', { name: "QR code. Scan it with your phone's camera." })).toBeVisible();
    await expect.poll(() => w.pairings.length).toBe(1);
    const tour = (w.pairings[0] as { tour: { roomId: string; shots: { kind: string }[] }[] }).tour;
    expect(tour).toHaveLength(1);
    expect(tour[0]!.roomId).toBe('bedroom');
    expect(tour[0]!.shots.map((s) => s.kind)).toEqual(['extra']);
    await shot(page, info, '6-phone');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);
  }
  await takeWith(page, info, add);
  await expect(page.getByTestId('room-photo')).toHaveCount(4);
  expect(w.kept.calls.at(-1)).toMatchObject({ method: 'POST', roomId: 'bedroom', scanId: 's_room' });
  expect(w.kept.calls.at(-1)!.photos![0]).toMatchObject({ source: 'added', ask: null });

  // Six reads of this room today: the reason in plain words, and Step down.
  await expect(page.getByTestId('read-cost')).toHaveText('Lumen has read this room 6 times today. Try again tomorrow.');
  await clearSounds(page);
  await page.getByRole('button', { name: 'Read the room again' }).click();
  await expect(page.getByRole('alert')).toHaveText('Lumen has read this room 6 times today. Try again tomorrow.');
  await expect.poll(() => sounds(page)).toContain(440); // the sound plays a moment after the screen changes
  expect(w.reads).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('the review asks for a photo: take it there, read the room again, and the new result comes in', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  const w = await deployed(page);
  await page.goto('/plan/photos?room=bedroom');
  await page.getByRole('button', { name: 'Read the room again' }).click();
  await expect(page).toHaveURL(/job=j_read_1$/);
  const asks = page.getByTestId('missing-photos');
  await expect(asks.getByRole('heading', { name: 'To make this exact, take these photos:' })).toBeVisible({ timeout: 30_000 });
  await expect(asks).toContainText(REVIEW_ASK);
  await expect(page.getByTestId('room-sure')).toHaveText('Lumen is not sure yet.');
  const again = asks.getByRole('button', { name: 'Read the room again' });
  await expect(again).not.toHaveClass(/primary/);
  const takeIt = asks.locator('button, label').filter({ hasText: 'Take this photo' });
  await big(takeIt);
  await clearSounds(page);
  await takeWith(page, info, takeIt);
  await expect(asks.getByText('You took this one')).toBeVisible();
  await expect.poll(() => sounds(page)).toContain(900); // the sound plays a moment after the screen changes
  expect(w.kept.calls.at(-1)!.photos![0]).toMatchObject({ source: 'missing', ask: REVIEW_ASK });
  await shot(page, info, '7-review-ask');
  // The main button now: a second read of the kept photos (the new one too), outside a scan.
  await expect(again).toHaveClass(/primary/);
  await big(again);
  await again.click();
  await expect(page.getByTestId('room-sure')).toHaveText('Lumen is sure about this room.', { timeout: 30_000 });
  expect(w.reads).toHaveLength(2);
  expect(w.reads[1]!.scanId).toBeNull();
  expect(w.kept.photoIds('bedroom')).toHaveLength(4);
  await expect(page.getByTestId('missing-photos')).toHaveCount(0);
  await expect(page.getByTestId('wall-check')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('walking: tap a wall, replace the photo nearest to your view, add one of this wall, and read the room again', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page);
  const w = await deployed(page);
  await page.goto('/');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready' && (window.__lumen?.frames() ?? 0) > 0);
  expect(await page.evaluate(() => window.__lumen!.house!.walk('bedroom'))).toBe(true);
  await settled(page);
  // In the bedroom, facing its east wall (the wardrobe stands against the west one).
  await page.evaluate(() => window.__lumen!.house!.placeForTests([-2.5, 1.4], -Math.PI / 2, 0));
  await settled(page);
  const host = (await page.locator('.canvas-host').boundingBox())!;
  const p = { x: host.x + host.width / 2, y: host.y + host.height / 2 };
  if (isPhone(info)) {
    await page.evaluate(({ x, y }) => {
      const canvas = document.querySelector('.stage canvas')!;
      const at = { clientX: x, clientY: y, pointerId: 8, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true };
      canvas.dispatchEvent(new PointerEvent('pointerdown', at));
      canvas.dispatchEvent(new PointerEvent('pointerup', at));
    }, p);
  } else await page.mouse.click(p.x, p.y);
  const sheet = page.getByTestId('wall-sheet');
  await expect(sheet.getByRole('heading', { name: 'This wall · Bedroom' })).toBeVisible();
  // Photo 2 (from the far corner, aimed at the corner of this wall) is the nearest to where you look.
  const replace = sheet.locator('[aria-label="Replace photo 2"]');
  await expect(replace).toBeVisible();
  await expect(sheet.getByTestId('wall-read-cost')).toHaveText("Uses 1 of today's AI reads (38 left). About $1–5 a room read.");
  await shot(page, info, 'walk-wall');
  const before = w.kept.rooms.get('bedroom')!.photos.map((x) => x.id);
  await takeWith(page, info, replace);
  await expect.poll(() => w.kept.calls.find((c) => c.method === 'PUT' && c.slotId)?.slotId).toBe(before[1]);
  // Add one of this wall: kept with where you stood and the spot you tapped.
  await takeWith(page, info, sheet.locator(':is(button, label)', { hasText: /^\s*Add photo$/ }));
  await expect.poll(() => w.kept.calls.filter((c) => c.method === 'POST').length).toBe(1);
  const added = w.kept.calls.find((c) => c.method === 'POST')!.photos![0]!;
  expect(added.source).toBe('added');
  expect(added.shot).toMatchObject({ kind: 'wall', stand: [-2.5, 1.4] });
  expect(added.shot!.look![0]).toBeCloseTo(-1.26, 2);
  expect(w.kept.rooms.get('bedroom')!.photos).toHaveLength(4);
  await sheet.getByRole('button', { name: 'Read the room again' }).click();
  await expect(page).toHaveURL(/\/plan\/import\?room=bedroom&job=j_read_1$/);
  expect(w.reads).toHaveLength(1);
  expect(errors).toEqual([]);
});
