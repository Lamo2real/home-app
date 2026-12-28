/**
 * docs/PLACE.md: the owner adds a place file in Settings → My building, it stays on this device, and it goes on Remove
 * and on sign-out. The API and S3 are stubbed at the network, a copy of the demo home stands in, and every place is made
 * up here. The page runs under the live site's own security header (infra/site.tf), so a blocked request fails a test.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import type { Building, HomeLayout, Place, PlaceData } from '../../shared/contract';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { BUZZ, clearSounds, homeFor, isPhone, recordSounds, SHOTS, signedIn, sounds, storeReady, TAP, TILE, watchErrors } from './helpers';
import { expect, test, type Page, type TestInfo } from './test';

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const BUCKET = 'https://home-app-import-123456789012.s3.eu-north-1.amazonaws.com';
/** The live site's Content-Security-Policy, read from where it is set. */
const CSP = [...readFileSync(new URL('../../infra/site.tf', import.meta.url), 'utf8').match(/csp = join\("; ", \[([\s\S]*?)\n {2}\]\)/)![1]!.matchAll(/^\s*"(.*)",/gm)]
  .map((m) => m[1]).join('; ').replaceAll('${var.region}', 'eu-north-1').replaceAll('${local.import_endpoint}', BUCKET);

const HOUSE = DEMO_HOUSE; // one Lumen can build: any other is refused before it is sent
const STREET = { v: 1, trees: [[4, -7.25]], photos: [{ url: 'above.jpg' }] };
/** The building that house was made for, picked on the map, and a street made for it: its zero is the home's pin, north is up. */
const BLOCK: Building = { footprint: [[-12, -4], [22, -4], [22, 22], [-12, 22]], holes: [[[0, 8], [12, 8], [12, 16], [0, 16]]], levels: 6, levelHeight: 3, floor: 3, roof: 'flat', origin: [0, 0], osmId: 'way/1' };
const AROUND = {
  v: 1, home: { outline: BLOCK.footprint.map(([x, z]) => [x, -z]), top: 22 },
  streets: [{ line: [[-60, 14], [60, 14]], width: 9, pavement: [3, 3], paving: 'asphalt', lanes: true }],
  trees: [{ at: [-8, 9], height: 8, crown: 2.5, kind: 'lime' }], lamps: [{ at: [6, 9], height: 7, kind: 'post', angle: 0 }],
};
/** On `/` the 3D home is drawn first, which holds everything else up on a busy machine. */
const AFTER_3D = { timeout: 30_000 };

function zip(files: Record<string, Buffer | string>): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [file, body] of Object.entries(files)) {
    const raw = Buffer.from(body as string), packed = deflateRawSync(raw), name = Buffer.from(file), about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0); about.writeUInt16LE(0x0800, 2); about.writeUInt16LE(8, 4); about.writeUInt32LE(crc32(raw), 10);
    about.writeUInt32LE(packed.length, 14); about.writeUInt32LE(raw.length, 18); about.writeUInt16LE(name.length, 22);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), about, name, packed);
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), about, rest, name);
    at += 30 + name.length + packed.length;
  }
  const end = Buffer.alloc(22), listed = Buffer.concat(list), n = Object.keys(files).length;
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(listed.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, listed, end]);
}
const zipFile = (files: Record<string, Buffer | string>, name = 'my-place.zip') => ({ name, mimeType: 'application/zip', buffer: zip(files) });

type World = {
  kept: { id: string; data: PlaceData; savedAt: string } | null;
  bucket: Map<string, Buffer>;
  /** What was asked, in order: "PUT /place", "GET bucket place/l_1/a.jpg". */
  asked: string[];
  /** Answers the next call that matches, instead of the cloud. */
  refuse: { call: string; status: number; code: string; message: string }[];
  /** Each file to the bucket waits for this. */
  gate: Promise<void> | null;
  sent: { path: string; type: string | undefined; auth: string | undefined; body: Buffer }[];
};

/** Signed in, with a copy of the demo home, under the live security header. */
async function deployed(page: Page, seed?: { data: PlaceData; files: Record<string, Buffer> }, building?: Building): Promise<World> {
  const w: World = { kept: null, bucket: new Map(), asked: [], refuse: [], gate: null, sent: [] };
  let n = 0;
  const keep = (data: PlaceData, files: (name: string) => Buffer) => {
    const id = `l_${++n}`;
    w.kept = { id, data, savedAt: '2026-12-23T10:00:00.000Z' };
    w.bucket.set(`place/${id}/data.json`, Buffer.from(JSON.stringify(data)));
    for (const f of data.files) w.bucket.set(`place/${id}/${f}`, files(f));
  };
  if (seed) keep(seed.data, (f) => seed.files[f]!);
  const link = (path: string) => `${BUCKET}/${path}?X-Amz-Signature=t`;
  const answer = () => ({
    place: w.kept && ({
      id: w.kept.id, savedAt: w.kept.savedAt, dataUrl: link(`place/${w.kept.id}/data.json`), dataBytes: 1,
      bytes: [...w.bucket].filter(([k]) => k.startsWith(`place/${w.kept!.id}/`)).reduce((sum, [, b]) => sum + b.length, 0),
      files: w.kept.data.files.map((name) => ({ name, url: link(`place/${w.kept!.id}/${name}`), bytes: 1, widthPx: 640, heightPx: 480 })),
    } satisfies Place),
    expiresAt: '2026-12-23T10:15:00.000Z',
  });

  await signedIn(page);
  await recordSounds(page);
  await page.route((url) => url.hostname === 'localhost' && !url.pathname.startsWith('/api/'), async (r) => {
    if (r.request().resourceType() !== 'document') return r.fallback();
    const res = await r.fetch();
    return r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': CSP } });
  });
  // In the middle of a field.
  const layout: HomeLayout = { ...structuredClone(SAMPLE), placeholder: false, version: 3, site: { lat: 46.5, lon: 8.25, northDeg: 0 }, ...(building && { building }) };
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor(layout) }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/layout', (r) => r.fulfill({ json: layout }));
  await page.route('**/api/sky', (r) => r.fulfill({ json: { cloudCover: 10, directRadiation: 500, diffuseRadiation: 90, isDay: true, condition: 'clear', fetchedAt: new Date().toISOString(), stale: false } }));
  await page.route('**/api/daylight', (r) => r.fulfill({ json: { settings: { enabled: false, roomIds: null, brightness: 70 }, status: { phase: 'off', level: 0, startsAt: null, darkAt: null, weather: 'live', handsOff: [], lastRunAt: null } } }));
  await page.route('https://server.arcgisonline.com/**', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'image/png', body: TILE }));
  await page.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'image/png', body: TILE }));
  await page.route(/\/api\/place(\/uploads)?$/, (r) => {
    const req = r.request(), call = `${req.method()} ${new URL(req.url()).pathname.replace('/api', '')}`;
    w.asked.push(call);
    const no = w.refuse.findIndex((x) => x.call === call);
    if (no >= 0) { const { status, code, message } = w.refuse.splice(no, 1)[0]!; return r.fulfill({ status, json: { error: { code, message } } }); }
    if (call === 'POST /place/uploads') {
      const { files } = req.postDataJSON() as { files: { name: string }[] };
      return r.fulfill({ status: 201, json: { id: 'u_1', dataUrl: link('up/data.json'), files: files.map(({ name }) => ({ name, url: link(`up/${name}`) })), expiresAt: '2026-12-23T10:30:00.000Z' } });
    }
    if (call === 'PUT /place') keep(JSON.parse(w.bucket.get('up/data.json')!.toString()) as PlaceData, (f) => w.bucket.get(`up/${f}`)!);
    if (call === 'DELETE /place') { w.kept = null; return r.fulfill({ json: { deleted: 3 } }); }
    return r.fulfill({ json: answer() });
  });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT,GET', 'access-control-allow-headers': 'content-type' };
  await page.route(`${BUCKET}/**`, async (r) => {
    const req = r.request(), path = new URL(req.url()).pathname.slice(1);
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
    w.asked.push(`${req.method()} bucket ${path}`);
    if (req.method() === 'PUT') {
      await w.gate;
      w.sent.push({ path, type: req.headers()['content-type'], auth: req.headers().authorization, body: req.postDataBuffer()! });
      w.bucket.set(path, req.postDataBuffer()!);
      return r.fulfill({ status: 200, headers: cors, body: '' });
    }
    const body = w.bucket.get(path);
    return body ? r.fulfill({ headers: cors, contentType: /\.json$/.test(path) ? 'application/json' : 'image/jpeg', body }) : r.fulfill({ status: 403, headers: cors });
  });
  return w;
}

/** A real 640 × 480 JPEG, with where it was taken written into it as a phone does. `turned`: the phone was held upright. */
async function photo(page: Page, colour: string, turned = false): Promise<Buffer> {
  const url = await page.evaluate((fill) => {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 480;
    const g = c.getContext('2d')!;
    g.fillStyle = fill; g.fillRect(0, 0, 640, 480);
    return c.toDataURL('image/jpeg', 0.8);
  }, colour);
  const plain = Buffer.from(url.split(',')[1]!, 'base64'), note = Buffer.from('TAKEN-AT-A-SECRET-SPOT');
  // One tag, Orientation: 6 is a quarter turn to the right.
  const tags = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turned ? 6 : 1, 0, 0, 0, 0, 0, 0]);
  const exif = Buffer.concat([Buffer.from('Exif\0\0'), tags, note]);
  return Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, plain.subarray(2)]);
}

const card = (page: Page) => page.getByTestId('place-file');
const pick = (page: Page) => card(page).locator('input[accept*="zip"]');
const place = (page: Page) => page.evaluate(() => window.__lumenStore!.get().place);
const openCard = async (page: Page) => {
  await page.goto('/settings/building');
  await storeReady(page);
  await card(page).scrollIntoViewIfNeeded();
  await card(page).getByRole('heading').click(); // browsers let a page make sounds after the first tap
};
/** Who and what this device keeps of a place. */
const onDevice = (page: Page) => page.evaluate(() => new Promise<string[]>((resolve) => {
  const open = indexedDB.open('lumen-place', 1);
  open.onupgradeneeded = () => { open.result.createObjectStore('files'); };
  open.onsuccess = () => {
    const keys = open.result.transaction('files').objectStore('files').getAllKeys();
    keys.onsuccess = () => { open.result.close(); resolve(keys.result as string[]); };
  };
}));
/** A picture of the place, opened by the page as the 3D view does: its size, or null. */
const opened = (page: Page, name: string) => page.evaluate(async (file) => {
  const src = await window.__lumenStore!.placePicture(file);
  if (!src) return null;
  const img = new Image();
  img.src = src;
  await img.decode();
  return [img.naturalWidth, img.naturalHeight];
}, name);
const shot = (page: Page, info: TestInfo, step: string) => card(page).screenshot({ path: `${SHOTS}/place-${info.project.name}-${step}.png`, animations: 'disabled' });

test('the owner adds a place file, watches it being sent, and it is here at once next time', async ({ page }, info) => {
  const errors = watchErrors(page);
  const w = await deployed(page);
  await openCard(page);
  await expect(card(page)).toContainText('A place file shows Lumen what your real house and street look like.');
  for (const b of await card(page).locator('.btn').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await shot(page, info, '1-none');

  let open = () => {};
  w.gate = new Promise((r) => { open = r; });
  const pictures = { 'above.jpg': await photo(page, '#6b7f5a'), 'wall.jpg': await photo(page, '#b9b1a2') };
  await clearSounds(page);
  const chooser = page.waitForEvent('filechooser');
  await card(page).getByRole('button', { name: 'Add my place file' }).press('Enter');
  await (await chooser).setFiles(zipFile({ 'house.json': JSON.stringify(HOUSE), 'street.json': JSON.stringify(STREET), ...pictures, 'notes.txt': 'hi' }));
  await expect(card(page).getByRole('status')).toHaveText('Sending 1 of 3. Keep this page open.');
  await expect(card(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
  await expect(card(page).getByRole('button', { name: 'Stop' })).toBeVisible();
  expect(await card(page).evaluate((e) => e.getAnimations({ subtree: true }).length)).toBe(0); // nothing loops (docs/MOTION.md)
  await expect(card(page)).toBeFocused(); // its button went away: the keyboard is still here, not at the top of the page
  await shot(page, info, '2-sending');
  open();
  await expect(card(page).getByText('Your place file is in. Lumen left out notes.txt: it doesn’t need it.')).toBeVisible();
  await expect(card(page)).toContainText(/Lumen has your house, your street and 2 pictures\. Added on \D*(23|2026)/);
  await expect.poll(() => sounds(page)).toContain(TAP);
  await expect(card(page).getByRole('button', { name: 'Add a new place file' })).toBeFocused();
  // No building saved yet: Home would show nothing of it, so the card says what to do.
  await expect(card(page).getByTestId('place-unseen')).toHaveText('To see it on Home, find your building above and press Save my building.');
  await shot(page, info, '3-added');

  // Straight to the bucket with the link alone, and nothing of what the camera wrote.
  expect(w.sent.map((s) => [s.path, s.type, s.auth])).toEqual([
    ['up/data.json', 'application/json', undefined], ['up/above.jpg', 'image/jpeg', undefined], ['up/wall.jpg', 'image/jpeg', undefined],
  ]);
  expect(JSON.parse(w.sent[0]!.body.toString())).toEqual({ v: 1, house: HOUSE, street: STREET, files: ['above.jpg', 'wall.jpg'] });
  for (const s of w.sent.slice(1)) expect(s.body.includes('SECRET')).toBe(false);
  expect(await place(page)).toMatchObject({ id: 'l_1', house: HOUSE, street: STREET, files: ['above.jpg', 'wall.jpg'] });
  expect(await opened(page, 'above.jpg')).toEqual([640, 480]);
  expect(w.asked.filter((a) => a.startsWith('GET bucket'))).toEqual([]);

  // Next time it comes from this device: asked whether it is still the same one, and nothing is fetched.
  w.asked.length = 0;
  await page.goto('/');
  await storeReady(page);
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().placeStatus), AFTER_3D).toBe('ready');
  expect((await place(page))?.street).toEqual(STREET);
  expect(await opened(page, 'wall.jpg')).toEqual([640, 480]);
  expect(w.asked).toEqual(['GET /place']);
  expect(errors).toEqual([]);

  // Also when the API can't be reached.
  await page.route(/\/api\/place$/, (r) => r.abort());
  await page.reload();
  await storeReady(page);
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().placeStatus), AFTER_3D).toBe('failed');
  expect((await place(page))?.house).toEqual(HOUSE);
});

test('another device’s place is fetched once, a picture only when it is needed', async ({ page }) => {
  await page.goto('/?demo=1');
  const above = await photo(page, '#6b7f5a');
  await page.evaluate(() => sessionStorage.clear());
  const w = await deployed(page, { data: { v: 1, street: STREET, files: ['above.jpg'] }, files: { 'above.jpg': above } });
  await page.goto('/');
  await storeReady(page);
  await expect.poll(async () => (await place(page))?.street, AFTER_3D).toEqual(STREET);
  expect(w.asked).toEqual(['GET /place', 'GET bucket place/l_1/data.json']);
  expect(await opened(page, 'above.jpg')).toEqual([640, 480]);
  await page.reload();
  await storeReady(page);
  await expect.poll(async () => (await place(page))?.id, AFTER_3D).toBe('l_1');
  expect(await opened(page, 'above.jpg')).toEqual([640, 480]);
  expect(w.asked.filter((a) => a.includes('above.jpg'))).toHaveLength(1);
});

test('what is wrong with a file is said in plain words, and what was there stays', async ({ page }, info) => {
  const w = await deployed(page, { data: { v: 1, house: HOUSE, files: [] }, files: {} });
  await openCard(page);
  await expect(card(page)).toContainText('Lumen has your house. Added on ');
  const said = async (text: string | RegExp) => {
    await expect(card(page).getByRole('alert')).toHaveText(text);
    await expect(card(page).getByText('Add a new place file')).toBeVisible();
  };
  await clearSounds(page);
  await pick(page).setInputFiles({ name: 'holiday.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await said('This is not a .zip file. Pick the place file you made.');
  await expect.poll(() => sounds(page)).toContain(BUZZ);
  await shot(page, info, '4-wrong');
  await pick(page).setInputFiles(zipFile({ 'house.json': '{}', '../../elsewhere.jpg': 'x' }));
  await said('A file in this .zip points to a place outside it, so Lumen won’t open it.');
  await pick(page).setInputFiles(zipFile({ 'house.json': JSON.stringify(HOUSE), 'wall.jpg': 'not a picture' }));
  await said('Lumen can’t open the picture “wall.jpg”. Save it again as a JPEG or WebP picture.');
  await pick(page).setInputFiles(zipFile({ 'house.json': '{"version":1}' }));
  await said('Lumen can’t build this house. In the house file, frame should be a group of named values.');
  await pick(page).setInputFiles(zipFile({ 'street.json': '{"v":2}' }));
  await said('This street was made for a newer Lumen. Update Lumen, then try again.');
  expect(w.asked.filter((a) => !a.startsWith('GET'))).toEqual([]); // nothing left this device

  w.refuse.push({ call: 'PUT /place', status: 400, code: 'place_data', message: 'Lumen can\'t use this place file. It has too many values.' });
  await pick(page).setInputFiles(zipFile({ 'house.json': JSON.stringify(HOUSE) }));
  await said('Lumen can\'t use this place file. It has too many values.');
  expect((await place(page))?.id).toBe('l_1');

  // Stopped: no error, and nothing changed.
  w.gate = new Promise(() => {});
  await pick(page).setInputFiles(zipFile({ 'house.json': JSON.stringify({ ...HOUSE, frame: { ...HOUSE.frame, turn: 30 } }) }));
  await card(page).getByRole('button', { name: 'Stop' }).click();
  await expect(card(page).getByText('Add a new place file')).toBeVisible();
  await expect(card(page).getByRole('alert')).toHaveCount(0);
  expect((await place(page))?.house).toEqual(HOUSE);
});

test('its house and street stand in the 3D home, and the map is not asked for a street', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?demo=1');
  const above = await photo(page, '#6b7f5a');
  await page.evaluate(() => sessionStorage.clear());
  // The demo page is left first: its pictures still on the way are cut off by the next one, and WebKit calls that an error.
  await page.goto('about:blank');
  const errors = watchErrors(page);
  await page.addInitScript(() => { localStorage.setItem('lumen.street', 'on'); localStorage.setItem('lumen.startView', 'building'); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const street = { ...AROUND, photos: [{ url: 'above.jpg', west: -60, east: 60, south: -60, north: 60 }] };
  const w = await deployed(page, { data: { v: 1, house: HOUSE, street, files: ['above.jpg'] }, files: { 'above.jpg': above } }, BLOCK);
  const asked: string[] = [], warned: string[] = [];
  page.on('request', (r) => { if (r.url().includes('overpass')) asked.push(r.url()); });
  page.on('console', (m) => { if (/place file cannot be used/.test(m.text())) warned.push(m.text()); });
  await page.goto('/');
  await storeReady(page);
  await expect.poll(() => page.evaluate(() => window.__lumen?.house?.street), { timeout: 200_000, intervals: [500] }).toMatchObject({ on: true, shown: true, making: false });
  expect(await page.evaluate(() => window.__lumen!.house!.street.triangles)).toBeGreaterThan(500);
  expect(asked).toEqual([]);
  expect(warned).toEqual([]);
  expect(w.asked).toContain('GET bucket place/l_1/above.jpg');
  expect(errors).toEqual([]); // the live header lets the picture be drawn
});

test('a file made for another building than the saved one says so, and stops saying it once that one is saved', async ({ page }, info) => {
  // A shed, far smaller than the block the house and the street were made for.
  const shed: Building = { ...BLOCK, footprint: [[0, 0], [8, 0], [8, 6], [0, 6]], holes: [], osmId: 'way/2' };
  await deployed(page, { data: { v: 1, house: HOUSE, street: AROUND, files: [] }, files: {} }, shed);
  await openCard(page);
  const unseen = card(page).getByTestId('place-unseen');
  await expect(unseen).toContainText('Home doesn’t show it: the file doesn’t fit the building you saved.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await shot(page, info, '7-other-building');
  await page.evaluate((b) => window.__lumenStore!.setBuilding(b), BLOCK);
  await expect(unseen).toHaveCount(0);
  await expect(card(page)).toContainText('Lumen has your house and your street');
});

test('a photo taken with the phone held upright stays upright', async ({ page }) => {
  const w = await deployed(page);
  await openCard(page);
  await pick(page).setInputFiles(zipFile({ 'house.json': JSON.stringify(HOUSE), 'yard.jpg': await photo(page, '#6b7f5a', true) }));
  await expect(card(page).getByText('Your place file is in.')).toBeVisible();
  expect(await opened(page, 'yard.jpg')).toEqual([480, 640]);
  expect(w.sent.some((s) => s.body.includes('SECRET'))).toBe(false);
});

test('a picture with a very big colour profile is sent so that the API can read it', async ({ page }) => {
  const w = await deployed(page);
  await openCard(page);
  const plain = await photo(page, '#6b7f5a');
  // Two pieces of 40 KB in front of the image, where the API looks for its size in the first 64 KB.
  const piece = (n: number) => Buffer.concat([Buffer.from([0xff, 0xe2, 0x9c, 0x50]), Buffer.from('ICC_PROFILE\0'), Buffer.from([n, 2]), Buffer.alloc(40_000)]);
  const big = Buffer.concat([plain.subarray(0, 2), piece(1), piece(2), plain.subarray(2)]);
  await pick(page).setInputFiles(zipFile({ 'house.json': JSON.stringify(HOUSE), 'yard.jpg': big }));
  await expect(card(page).getByText('Your place file is in.')).toBeVisible();
  expect(await opened(page, 'yard.jpg')).toEqual([640, 480]);
  const sent = w.sent.find((s) => s.path.endsWith('yard.jpg'))!.body;
  expect(sent.length).toBeLessThan(40_000);
  expect(sent.includes('ICC_PROFILE')).toBe(false);
});

test('a folder works like the .zip, on a computer', async ({ page }, info) => {
  const w = await deployed(page);
  await openCard(page);
  await expect(card(page).getByText('Pick a folder')).toHaveCount(isPhone(info) ? 0 : 1);
  if (isPhone(info)) return;
  const dir = mkdtempSync(join(tmpdir(), 'my-place-'));
  writeFileSync(join(dir, 'house.json'), JSON.stringify(HOUSE));
  writeFileSync(join(dir, 'wall.jpg'), await photo(page, '#b9b1a2'));
  const chooser = page.waitForEvent('filechooser');
  await card(page).getByRole('button', { name: 'Pick a folder' }).click();
  await (await chooser).setFiles(dir);
  await expect(card(page).getByText('Your place file is in.')).toBeVisible();
  expect(w.kept?.data).toEqual({ v: 1, house: HOUSE, files: ['wall.jpg'] });
});

test('Remove asks first, says when it did not work, and leaves nothing here', async ({ page }, info) => {
  const w = await deployed(page, { data: { v: 1, house: HOUSE, street: STREET, files: [] }, files: {} });
  await openCard(page);
  await expect(card(page)).toContainText('Lumen has your house and your street');
  await expect.poll(() => onDevice(page)).toEqual(['pack']);
  await card(page).getByRole('button', { name: 'Remove…' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: 'Keep' })).toBeFocused();
  await page.screenshot({ path: `${SHOTS}/place-${info.project.name}-5-remove.png`, animations: 'disabled' });
  w.refuse.push({ call: 'DELETE /place', status: 500, code: 'place_not_removed', message: 'Some of it could not be removed. Try again.' });
  await dialog.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Some of it could not be removed. Try again.');
  expect(await onDevice(page)).toEqual(['pack']);
  await dialog.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(card(page).getByRole('status')).toHaveText('Your place file is gone.');
  await expect(card(page).getByRole('button', { name: 'Add my place file' })).toBeFocused();
  expect(await onDevice(page)).toEqual([]);
  expect(w.kept).toBeNull();
});

test('signing out takes it off this device, and the next person here never sees it', async ({ page }) => {
  await deployed(page, { data: { v: 1, house: HOUSE, files: [] }, files: {} });
  // `signedIn` signs in on every page load; after a sign-out this device stays signed out.
  await page.addInitScript(() => { if (localStorage.getItem('test.out')) localStorage.removeItem('lumen.auth'); });
  await page.goto('/settings/me');
  await storeReady(page);
  await expect.poll(() => onDevice(page)).toEqual(['pack']);
  await page.evaluate(() => localStorage.setItem('test.out', '1'));
  await page.getByRole('button', { name: 'Sign out…' }).click();
  await page.getByRole('button', { name: 'Yes, sign me out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  expect(await onDevice(page)).toEqual([]);

  // Left behind by a browser that was closed too soon: the next person's start clears it, before it shows anything.
  await page.evaluate(() => new Promise<void>((done) => {
    const open = indexedDB.open('lumen-place', 1);
    open.onsuccess = () => {
      const t = open.result.transaction('files', 'readwrite');
      t.objectStore('files').put({ who: 'u', id: 'l_1', savedAt: '', bytes: 1, json: new TextEncoder().encode('{"v":1,"house":{},"files":[]}') }, 'pack');
      t.oncomplete = () => { open.result.close(); localStorage.removeItem('test.out'); done(); };
    };
  }));
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'someone-else' }, hue: { linked: true, clientConfigured: true, bridgeId: 'b' } } }));
  let answer = () => {};
  const asked = new Promise<void>((r) => { answer = r; });
  await page.route(/\/api\/place$/, async (r) => { await asked; return r.fulfill({ status: 403, json: { error: { code: 'not_owner', message: 'Only the owner.' } } }); });
  await page.goto('/settings/building');
  await storeReady(page);
  await expect(page.getByRole('heading', { name: 'Which building is yours?' })).toBeVisible();
  await expect(card(page)).toHaveCount(0); // not even while Lumen is asking
  answer();
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().placeStatus)).toBe('off');
  expect(await place(page)).toBeNull();
  expect(await onDevice(page)).toEqual([]);
  await expect(page.getByRole('heading', { name: 'Which building is yours?' })).toBeVisible();
  await expect(card(page)).toHaveCount(0); // someone else's home: theirs to add

  // Today's API says who shares the home: then the place isn't even asked for, so no start ends in a refusal.
  let refused = 0;
  await page.route(/\/api\/place$/, (r) => { refused++; return r.fulfill({ status: 403, json: { error: { code: 'not_owner', message: 'Only the owner.' } } }); });
  await page.route('**/api/me', (r) => r.fulfill({ json: {
    user: { sub: 'someone-else', owner: false }, hue: { linked: true, clientConfigured: true, bridgeId: 'b' },
    consent: { subscribed: true, exempt: true, version: null, at: null, how: null },
  } }));
  await page.goto('/settings/building');
  await storeReady(page);
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().placeStatus)).toBe('off');
  await expect(page.getByRole('heading', { name: 'Which building is yours?' })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
  expect(refused).toBe(0);
});

test('the demo says what it is for, and has nothing to add', async ({ page }, info) => {
  await page.goto('/settings/building?demo=1');
  await expect(card(page)).toContainText('This is a made-up home. Sign in to add yours.');
  await expect(card(page).locator('.btn')).toHaveCount(0);
  await shot(page, info, '6-demo');
});
