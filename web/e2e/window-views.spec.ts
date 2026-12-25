import { readFileSync } from 'node:fs';
import type { HomeLayout, WindowView, WindowViewAngle, WindowViewTime } from '../../shared/contract';
import { homeFor, isPhone, openPanel, recordSounds, settled, SHOTS, signedIn, sounds, storeReady, TAP, watchErrors } from './helpers';
import { expect, test, type Page, type TestInfo } from './test';

/**
 * docs/WINDOW-VIEWS.md: the owner takes six photos out of a window (day and night, left, straight out, right),
 * from the Plan or by tapping the glass while walking, and sees them through the glass in 3D. The API and S3 are
 * stubbed at the network (a copy of the demo home, never the owner's); every picture is drawn on a canvas.
 */
const shot = (page: Page, info: TestInfo, step: string) => page.screenshot({ path: `${SHOTS}/window-views-${info.project.name}-${step}.png` });

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const BUCKET = 'https://lumen-test-bucket.s3.eu-north-1.amazonaws.com';
/** The living room's first window: on the top wall (plan y −3.8), 1.6 m from its left end (x −3.6). */
const WINDOW = 'win-1';

type Kept = { time: WindowViewTime; angle: WindowViewAngle; file: string };
type World = { layout: HomeLayout; views: Kept[]; image: Buffer | null; keeps: { path: string; body: unknown }[]; deletes: string[]; gets: number };

const viewOut = (w: World, k: Kept): WindowView => ({
  time: k.time, angle: k.angle, url: `${BUCKET}/windows/${WINDOW}/${k.file}.jpg?X-Amz-Signature=t`,
  thumbUrl: `${BUCKET}/windows/${WINDOW}/${k.file}.t.jpg?X-Amz-Signature=t`, widthPx: 1600, heightPx: 1200, bytes: w.image?.length ?? 1,
  takenAt: '2026-12-16T10:00:00.000Z',
});
const windowOut = (w: World) => ({ windowId: WINDOW, views: w.views.map((k) => viewOut(w, k)) });

/** Signed in, with a copy of the demo home; `seed` views already kept for the window. */
async function deployed(page: Page, seed: Kept[] = []): Promise<World> {
  const w: World = { layout: { ...structuredClone(SAMPLE), placeholder: false, version: 3 }, views: [...seed], image: null, keeps: [], deletes: [], gets: 0 };
  await signedIn(page);
  await recordSounds(page);
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor(w.layout) }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } }));
  await page.route('**/api/daylight**', (r) => r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'No.' } } }));
  await page.route('**/api/layout', async (r) => {
    if (r.request().method() === 'PUT') { const b = r.request().postDataJSON() as HomeLayout; w.layout = { ...b, version: b.version + 1 }; }
    return r.fulfill({ json: w.layout });
  });
  let n = 0;
  await page.route('**/api/import**', async (r) => {
    const req = r.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    const m = req.method();
    if (path === '/import') {
      return r.fulfill({ json: {
        aiConnected: true, aiReadsToday: 0, aiReadsResetAt: '2026-12-17T00:00:00.000Z', costHint: '', underlay: null,
        limits: { aiReadsPerDay: 40, planReadsPerScan: 3, roomReadsPerScan: 30, photosPerScan: 400, plansPerScan: 3, photosPerRoomRead: 60, maxUploadBytes: 5242880, photosPerRoom: 60, readsPerRoomPerDay: 6 },
      } });
    }
    if (path === '/import/scans') return r.fulfill({ status: 201, json: { scan: { id: 's_win', createdAt: '2026-12-16T10:00:00.000Z', planReads: 0, roomReads: 0, photos: 0, plans: 0, usage: { inputTokens: 0, outputTokens: 0, calls: 0 } } } });
    if (path === '/import/scans/s_win/uploads') {
      const { files } = req.postDataJSON() as { files: unknown[] };
      return r.fulfill({ json: { uploads: files.map(() => {
        const id = `p_${String(++n).padStart(16, '0')}`;
        return { photoId: id, kind: 'photo', method: 'PUT', url: `${BUCKET}/scans/s_win/photo/${id}.jpg?X-Amz-Signature=t`, headers: { 'Content-Type': 'image/jpeg' } };
      }) } });
    }
    if (path === '/import/scans/s_win/photos') return r.fulfill({ json: { deleted: 0 } });
    if (path === '/import/windows' && m === 'GET') { w.gets++; return r.fulfill({ json: { windows: w.views.length ? [windowOut(w)] : [], expiresAt: '2026-12-16T10:15:00.000Z' } }); }
    const one = path.match(/^\/import\/windows\/([^/]+)\/views\/(day|night)\/(left|front|right)$/);
    if (one) {
      const [, , time, angle] = one as unknown as [string, string, WindowViewTime, WindowViewAngle];
      w.views = w.views.filter((k) => !(k.time === time && k.angle === angle));
      if (m === 'PUT') {
        const body = req.postDataJSON() as { photoId: string };
        w.keeps.push({ path, body });
        w.views.push({ time, angle, file: body.photoId });
      } else w.deletes.push(path);
      return r.fulfill({ json: windowOut(w) });
    }
    if (path === `/import/windows/${WINDOW}/views` && m === 'DELETE') { const d = w.views.length; w.views = []; w.deletes.push(path); return r.fulfill({ json: { deleted: d } }); }
    return r.fulfill({ status: 404, json: { error: { code: 'not_found', message: path } } });
  });
  const s3cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT,GET', 'access-control-allow-headers': 'content-type' };
  await page.route(`${BUCKET}/**`, async (r) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: s3cors });
    if (req.method() === 'PUT') { w.image ??= req.postDataBuffer(); return r.fulfill({ status: 200, headers: s3cors, body: '' }); }
    return r.fulfill({ status: 200, headers: { ...s3cors, 'content-type': 'image/jpeg' }, body: w.image ?? undefined });
  });
  return w;
}

/** A made-up view out of a window: sky, a tree line, a road. */
async function viewPhoto(page: Page) {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1600; c.height = 1200;
    const g = c.getContext('2d')!;
    g.fillStyle = '#8fb6dc'; g.fillRect(0, 0, 1600, 640);
    g.fillStyle = '#3f6b3a'; g.fillRect(0, 560, 1600, 200);
    g.fillStyle = '#7a7a72'; g.fillRect(0, 760, 1600, 440);
    return c.toDataURL('image/jpeg', 0.85);
  });
  return { name: 'view.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(dataUrl.split(',')[1]!, 'base64') };
}

/** A real JPEG for the stubbed bucket to serve from the start (a seeded view). */
async function seedImage(page: Page, w: World) {
  w.image = (await viewPhoto(page)).buffer;
}

const windowRef = (l: HomeLayout) => {
  for (let wall = 0; wall < l.walls.length; wall++) {
    const index = l.walls[wall]!.openings?.findIndex((o) => o.id === WINDOW) ?? -1;
    if (index >= 0) return { type: 'opening' as const, wall, index };
  }
  throw new Error('no window');
};

test('from the Plan: the guide says what is missing, a photo is kept in its place, and deleted after a question', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  const w = await deployed(page);
  await page.goto('/plan');
  await storeReady(page);
  if (isPhone(info)) {
    await openPanel(page);
  }
  await page.evaluate((ref) => window.__lumenStore!.setPlanSelection(ref), windowRef(w.layout));
  const open = page.getByRole('button', { name: /^Photos of the view/ });
  await open.scrollIntoViewIfNeeded();
  await expect.poll(async () => (await open.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await open.click();
  await expect(page).toHaveURL(new RegExp(`/plan/window\\?id=${WINDOW}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Views · Living room window' })).toBeVisible();
  await expect(page.getByTestId('views-line')).toHaveText('No photos yet.');
  const steps = page.getByTestId('window-view');
  await expect(steps).toHaveCount(6);
  await expect(steps.nth(0)).toContainText('1. To the left Stand at the window. Point the phone to the left and take a photo.');
  await expect(steps.nth(4)).toContainText('Still missing');
  await expect(page.getByText('Turn the lights in the room off first')).toBeVisible();
  // A computer picks a file and may hand the photos to the phone; a phone opens its camera.
  const take = page.getByLabel('Take: day, straight out');
  await expect(take).toContainText(isPhone(info) ? 'Take photo' : 'Pick a file');
  expect(await take.locator('input').getAttribute('capture')).toBe(isPhone(info) ? 'environment' : null);
  await expect(page.getByRole('button', { name: 'Use my phone for the day photos' })).toHaveCount(isPhone(info) ? 0 : 1);
  expect(await take.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
  expect((await take.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await shot(page, info, '1-empty');

  await take.locator('input[type=file]').setInputFiles(await viewPhoto(page));
  await expect(page.getByTestId('views-line')).toHaveText('1 of 6 photos. Still missing: day, to the left and to the right; night, to the left, straight out and to the right.');
  expect(w.keeps).toEqual([{ path: `/import/windows/${WINDOW}/views/day/front`, body: { scanId: 's_win', photoId: 'p_0000000000000001' } }]);
  await expect(steps.nth(1)).toContainText('Taken');
  await expect(steps.nth(1).getByRole('img')).toBeVisible();
  await expect.poll(() => sounds(page)).toContain(TAP);
  await shot(page, info, '2-one');

  // Delete: asked first, Keep changes nothing.
  const del = page.getByRole('button', { name: 'Delete: day, straight out' });
  await del.click();
  const ask = page.getByRole('alertdialog', { name: 'Delete this photo?' });
  await ask.getByRole('button', { name: 'Keep' }).click();
  expect(w.deletes).toEqual([]);
  await del.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page.getByTestId('views-line')).toHaveText('No photos yet.');
  expect(w.deletes).toEqual([`/import/windows/${WINDOW}/views/day/front`]);
  expect(errors).toEqual([]);
});

test('walking: the view shows through the glass, by day and by night, a tap on the glass opens the guide, and nothing draws while you stand still', async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors = watchErrors(page);
  const w = await deployed(page, (['day', 'night'] as const).flatMap((time) => (['left', 'front', 'right'] as const).map((angle) => ({ time, angle, file: `${time}-${angle}` }))));
  await seedImage(page, w);
  // Something tall and wide built 10 m outside the window: it may not stand in front of the real view.
  w.layout.furniture.push({ id: 'outside', kind: 'bookshelf', roomId: 'living', position: [-3.6, 0, -13.8], size: [6, 7, 1] });
  await page.goto('/');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0 && window.__lumenStore?.get().status === 'ready');
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('afternoon'));
  // From the dollhouse no photo is fetched and none is drawn.
  await settled(page);
  expect(await page.evaluate(() => window.__lumen!.house!.windowViews.loaded)).toBe(0);

  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect.poll(() => w.gets).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.windowViews), { timeout: 20_000 })
    .toMatchObject({ windows: 1, drawn: 1, loaded: 3, night: 0 });
  // Stand facing the window, the glass under the centre dot; looking up a little, for the camera behind you looks down on
  // you (docs/WALK.md) and the sky would be far above the dot. On a wide screen it looks further past you (lib/third-person.ts `aside`): you stand that
  // much along, or the dot is on the frame.
  await page.evaluate((x) => window.__lumen!.house!.placeForTests([x, -2.6], 0, 0.2), isPhone(info) ? -3.6 : -3.82);
  await settled(page);
  await shot(page, info, '3-day');
  // A little over the dot, through the glass and under its frame: the photo's sky.
  const view = (await page.locator('.stage canvas').boundingBox())!;
  const sky = await page.screenshot({ clip: { x: view.x + view.width / 2 - 6, y: view.y + view.height * 0.45 - 6, width: 12, height: 12 } });
  const colour = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const g = new OffscreenCanvas(1, 1).getContext('2d')!;
    g.drawImage(img, 0, 0, 1, 1);
    return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }, sky.toString('base64'));
  [0x8f, 0xb6, 0xdc].forEach((c, i) => expect(Math.abs(colour[i]! - c), `the colour over the dot: ${colour}`).toBeLessThan(12));

  // Night: the night photos load, then fade in.
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('night'));
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.windowViews), { timeout: 20_000 }).toMatchObject({ loaded: 6, night: 1 });
  await settled(page);
  const f0 = await page.evaluate(() => window.__lumen!.frames());
  await page.waitForTimeout(800); // idle on purpose: nothing may draw
  expect(await page.evaluate(() => window.__lumen!.frames())).toBe(f0);
  await shot(page, info, '4-night');

  // A tap on the glass: the card, and the way to the guide.
  const box = (await page.locator('.stage canvas').boundingBox())!;
  if (isPhone(info)) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const card = page.getByRole('dialog', { name: 'This window' });
  await expect(card).toContainText('All 6 photos are in.');
  const see = card.getByRole('button', { name: 'See the photos of the view' });
  expect((await see.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await shot(page, info, '5-card');
  await see.click();
  await expect(page).toHaveURL(new RegExp(`/plan/window\\?id=${WINDOW}$`));
  await expect(page.getByTestId('views-line')).toHaveText('All 6 photos are in.');
  // Leaving the 3D view ends the walk: every photo is freed.
  await expect.poll(() => page.evaluate(() => window.__lumen?.house?.windowViews.loaded ?? 0)).toBe(0);
  expect(errors).toEqual([]);
});

test('in the demo: windows look as before, and the page says photos cannot be kept', async ({ page }) => {
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  expect(await page.evaluate(() => window.__lumen!.house!.windowViews)).toMatchObject({ windows: 0, loaded: 0 });
  await page.goto(`/plan/window?id=${WINDOW}&demo=1`);
  await expect(page.getByText("In the demo Lumen can't keep photos.")).toBeVisible();
});
