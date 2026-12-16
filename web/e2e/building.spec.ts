// Your building (docs/BUILDING.md): Lumen opens on the whole building, a tap on your home flies you in, Whole
// building flies out, and Settings → Your building chooses and places it. The demo's building is made up; the
// real-home case stubs Overpass and the Esri photo tiles, so no request leaves the test. Made-up places only.

import { mkdirSync, readFileSync } from 'node:fs';
import type { HomeLayout } from '../../shared/contract';
import { fromEnu, type P2 } from '../src/lib/building';
import { goTo, homeFor, isPhone, openHome, settled, TILE } from './helpers';
import { expect, test, type Page } from './test';


const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
/** A made-up home in the middle of a field. */
const FAKE_SITE = { lat: 46.5, lon: 8.25, northDeg: 0 };

/** The rooms' name tags of the home view (the phone shows fewer of them). */
const roomTags = (page: Page) => page.locator('.room-tag:not(.building-home)').filter({ visible: true }).first();
const view = (page: Page) => page.evaluate(() => window.__lumen!.house!.view);
/** Waits for the view. A flight's first frames draw the whole home at once: software WebGL can take many seconds. */
const viewIs = (page: Page, want: 'building' | 'home') => expect.poll(() => view(page), { timeout: 60_000 }).toBe(want);

/** This page opens on the whole building once (the shared fixture opens specs inside the home). */
async function startOnBuilding(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('building-spec')) return;
    sessionStorage.setItem('building-spec', '1');
    localStorage.setItem('lumen.startView', 'building');
  });
}

async function openDemo(page: Page) {
  await page.goto('/?demo=1');
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
}

/** A tap on the 3D view itself where the Your home button sits (the buttons are let through). */
async function tapHomeOnCanvas(page: Page, phone: boolean) {
  const box = (await page.getByRole('button', { name: 'Your home', exact: true }).boundingBox())!;
  await page.addStyleTag({ content: '.overlay, .overlay * { pointer-events: none !important; }' });
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
}

test('opens on the whole building; a tap on your home flies in, Whole building flies out', async ({ page }, info) => {
  const phone = isPhone(info);
  await startOnBuilding(page);
  await openDemo(page);
  expect(await view(page)).toBe('building');
  await expect(page.getByRole('button', { name: 'Your home', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Go inside your home' })).toBeVisible();
  await expect(roomTags(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Arrange lamps and furniture' })).toBeHidden();
  await expect(page.getByText('A made-up building (demo)')).toBeVisible();
  // Standing still draws nothing.
  const still = await page.evaluate(() => window.__lumen!.frames());
  await settled(page);
  expect(await page.evaluate(() => window.__lumen!.frames())).toBe(still);
  await page.screenshot({ path: `${SHOTS}/building-whole-${info.project.name}.png` });

  await tapHomeOnCanvas(page, phone);
  await viewIs(page, 'home');
  await settled(page);
  await expect(roomTags(page)).toBeVisible();
  await expect(page.getByText('A made-up building (demo)')).toBeHidden();
  await page.screenshot({ path: `${SHOTS}/building-inside-${info.project.name}.png` });

  await page.getByRole('button', { name: 'Show the whole building' }).click();
  await viewIs(page, 'building');
  await settled(page);
  await expect(page.getByRole('button', { name: 'Your home', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Go inside your home' }).click();
  await viewIs(page, 'home');
  await settled(page);
  await expect(page.getByRole('button', { name: 'Show the whole home' })).toBeVisible();
});

test('reduce motion: no flight, a cut straight in', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startOnBuilding(page);
  await openDemo(page);
  const before = await page.evaluate(() => window.__lumen!.frames());
  await page.getByRole('button', { name: 'Your home', exact: true }).click();
  await viewIs(page, 'home');
  await settled(page);
  // A cut draws a frame or two, never a 1.2 s flight's worth.
  expect(await page.evaluate(() => window.__lumen!.frames()) - before).toBeLessThan(10);
  await expect(roomTags(page)).toBeVisible();
});

test('Settings → Your building: find, pick, floors, place, save, and remove with undo', async ({ page }, info) => {
  const phone = isPhone(info);
  await startOnBuilding(page);
  await openDemo(page);
  await goTo(page, 'Settings', phone);
  const row = page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /Your building/ });
  await expect(row).toContainText("6 floors · you're 3 floors up");
  await row.click();
  await expect(page.getByRole('heading', { name: 'Your building' })).toBeVisible();
  await expect(page.getByRole('application', { name: /Map of the buildings/ })).toBeVisible();

  await page.getByRole('button', { name: 'Find my building again' }).click();
  const found = page.getByRole('list', { name: 'Buildings found' });
  await expect(found.getByRole('button')).toHaveCount(2);
  await expect(found.getByRole('button', { name: /Demo block · 6 floors · about 34 × 26 m/ })).toHaveAttribute('aria-pressed', 'true');
  await found.getByRole('button', { name: /Demo neighbour/ }).click();
  await expect(page.getByText('The map doesn’t say. Count the floors and set it here.')).toBeVisible();

  const floors = page.getByRole('group', { name: 'How many floors does the building have?' });
  await expect(floors.locator('output')).toHaveText('4');
  await floors.getByRole('button', { name: /one more/ }).click();
  await expect(floors.locator('output')).toHaveText('5');
  const mine = page.getByRole('group', { name: 'Which floor is your home on?' });
  await expect(mine.locator('output')).toHaveText('3 floors up');
  await mine.getByRole('button', { name: /one less/ }).click();
  await mine.getByRole('button', { name: /one less/ }).click();
  await expect(mine.locator('output')).toHaveText('1 floor up');
  await page.getByRole('button', { name: 'Move my home north' }).click();
  await page.getByRole('button', { name: 'Turn right' }).click();
  await page.screenshot({ path: `${SHOTS}/building-settings-${info.project.name}.png`, fullPage: true });
  await page.getByRole('button', { name: 'Save my building' }).click();
  await expect(page.getByText('Saved. Your home now opens on the whole building.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save my building' })).toBeDisabled();

  await page.getByRole('button', { name: 'Just my home' }).click();
  await expect(page.getByRole('button', { name: 'Just my home' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('lumen.startView'))).toBe('home');

  await page.getByRole('button', { name: /Remove the building/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(page.getByText('Lumen forgot your building.')).toBeVisible();
  if (!phone) await expect(row).toContainText('Not chosen yet');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('group', { name: 'Which floor is your home on?' }).locator('output')).toHaveText('1 floor up');
  if (phone) await page.getByRole('button', { name: 'Back to Settings' }).click();
  await expect(row).toContainText("5 floors · you're 1 floor up");

  // Just my home: the next start opens inside.
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  expect(await view(page)).toBe('home');
  await expect(page.getByRole('button', { name: 'Show the whole building' })).toBeVisible();
});

// ---------- the real home, with OpenStreetMap and Esri stubbed ----------

const square = (x0: number, z0: number, x1: number, z1: number): P2[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
/** What Overpass would answer around the made-up home: its building, a neighbour and a name that must not be kept. */
const OVERPASS = {
  elements: [
    { type: 'way', id: 101, tags: { building: 'apartments', 'building:levels': '5', name: 'Example House' }, geometry: square(-9, -6, 15, 7).map((p) => fromEnu(p, FAKE_SITE)) },
    { type: 'way', id: 102, tags: { building: 'yes' }, geometry: square(30, -6, 44, 8).map((p) => fromEnu(p, FAKE_SITE)) },
  ],
};

async function linkedHome(page: Page) {
  const api = { layout: { ...structuredClone(SAMPLE), placeholder: false, version: 3, site: { ...FAKE_SITE } } as HomeLayout, puts: [] as HomeLayout[], overpass: [] as string[], tiles: 0 };
  await page.addInitScript(() => {
    if (!localStorage.getItem('lumen.auth')) localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'ref', email: 'me@example.com' }));
  });
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-amz-target,x-amz-user-agent', 'access-control-allow-methods': 'POST' };
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ headers: cors, json: { AuthenticationResult: { AccessToken: 'acc', ExpiresIn: 3600, IdToken: 'x.e30.y', RefreshToken: 'ref' } } });
  });
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue: { linked: true, clientConfigured: true, bridgeId: 'b' } } }));
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor(api.layout) }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ json: { cloudCover: 10, directRadiation: 500, diffuseRadiation: 90, isDay: true, condition: 'clear', fetchedAt: new Date().toISOString(), stale: false } }));
  await page.route('**/api/daylight', (r) => r.fulfill({ json: { settings: { enabled: false, roomIds: null, brightness: 70 }, status: { phase: 'off', level: 0, startsAt: null, darkAt: null, weather: 'live', handsOff: [], lastRunAt: null } } }));
  await page.route('**/api/layout', async (r) => {
    if (r.request().method() === 'PUT') {
      const body = r.request().postDataJSON() as HomeLayout;
      api.puts.push(body);
      api.layout = { ...body, version: body.version + 1 };
    }
    return r.fulfill({ json: api.layout });
  });
  await page.route('https://overpass-api.de/api/interpreter', (r) => {
    api.overpass.push(r.request().postData() ?? '');
    return r.fulfill({ json: OVERPASS, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route('https://server.arcgisonline.com/**', (r) => { api.tiles++; return r.fulfill({ body: TILE, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }); });
  return api;
}

test('the real home: the outline from OpenStreetMap is kept in the layout, the photo comes from Esri', async ({ page }, info) => {
  const phone = isPhone(info);
  const api = await linkedHome(page);
  await openHome(page);
  expect(await view(page)).toBe('home');
  await expect(page.getByRole('button', { name: 'Show the whole building' })).toBeHidden();

  await goTo(page, 'Settings', phone);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /Your building/ }).click();
  await page.getByRole('button', { name: 'Find my building', exact: true }).click();
  const found = page.getByRole('list', { name: 'Buildings found' });
  await expect(found.getByRole('button', { name: /^Example House · 5 floors · about 24 × 13 m/ })).toHaveAttribute('aria-pressed', 'true');
  expect(api.overpass).toHaveLength(1);
  expect(decodeURIComponent(api.overpass[0]!)).toContain('around:60,46.5,8.25');
  await expect.poll(() => api.tiles).toBeGreaterThan(0); // the Settings map
  await page.getByRole('button', { name: 'Save my building' }).click();
  await expect.poll(() => api.puts.some((l) => l.building)).toBe(true);
  const saved = api.puts.findLast((l) => l.building)!.building!;
  expect(saved).toMatchObject({ levels: 5, floor: 0, roof: 'flat', osmId: 'way/101' });
  expect(JSON.stringify(saved)).not.toContain('Example House');
  // Asking again keeps the saved placement: nothing new to save.
  await page.getByRole('button', { name: 'Find my building again' }).click();
  await expect.poll(() => api.overpass.length).toBe(2);
  await expect(found.getByRole('button', { name: /^Example House/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Save my building' })).toBeDisabled();

  await goTo(page, 'Home', phone);
  await viewIs(page, 'building');
  // The photo under the building is drawn from Esri's tiles (the Settings map may have put them in the cache).
  await expect(page.getByText(/Photo: Esri, Maxar, Earthstar Geographics · Building outline © OpenStreetMap contributors/)).toBeVisible();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/building-real-${info.project.name}.png` });
  expect(api.overpass).toHaveLength(2); // the 3D view never asks the map again
});
