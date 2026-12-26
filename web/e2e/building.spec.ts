// My building (docs/BUILDING.md): Lumen opens on the whole building, a tap on your home flies you in, Whole
// building flies out, and Settings → My building chooses and places it. The demo's building is made up; the
// real-home case stubs Overpass and the Esri photo tiles, so no request leaves the test. Made-up places only.

import { readFileSync } from 'node:fs';
import type { HomeLayout } from '../../shared/contract';
import { fromEnu, type P2 } from '../src/lib/building';
import { drawnAtRest, goTo, homeFor, isPhone, openHome, settled, SHOTS, signedIn, TILE, viewKey } from './helpers';
import { expect, test, type Page } from './test';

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

/** A tap on the 3D view itself, on the home's floor: where the Your home button's stem ends (the buttons are let through). */
async function tapHomeOnCanvas(page: Page, phone: boolean) {
  const button = page.getByRole('button', { name: 'Your home', exact: true }), box = (await button.boundingBox())!;
  const stem = await button.evaluate((e) => parseFloat(e.style.getPropertyValue('--lead')));
  expect(stem).toBeGreaterThan(box.height / 2); // it stands over the roof, not on the wall
  await page.addStyleTag({ content: '.overlay, .overlay * { pointer-events: none !important; }' });
  const x = box.x + box.width / 2, y = box.y + box.height / 2 + stem;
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
  expect(await drawnAtRest(page, 600)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/building-whole-${info.project.name}.png` });

  await tapHomeOnCanvas(page, phone);
  await viewIs(page, 'home');
  await settled(page);
  await expect(roomTags(page)).toBeVisible();
  await expect(page.getByText('A made-up building (demo)')).toBeHidden();
  // Every room tag inside is a whole 48 px tap target.
  for (const box of await page.locator('.room-tag:not(.building-home)').evaluateAll((els) => els.filter((e) => getComputedStyle(e).opacity !== '0').map((e) => e.getBoundingClientRect().toJSON() as DOMRect))) {
    expect(box.width).toBeGreaterThanOrEqual(48);
    expect(box.height).toBeGreaterThanOrEqual(48);
  }
  await page.screenshot({ path: `${SHOTS}/building-inside-${info.project.name}.png` });

  await (await viewKey(page, 'Show the whole building')).click();
  await viewIs(page, 'building');
  await settled(page);
  await expect(page.getByRole('button', { name: 'Your home', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Go inside your home' }).click();
  await viewIs(page, 'home');
  await settled(page);
  await expect(await viewKey(page, 'Show the whole home')).toBeVisible();
});

test('zoomed out as far as you may, the ground fades away: never cut off in a hard line', async ({ page }, info) => {
  await startOnBuilding(page);
  await openDemo(page);
  // By day, where a cut-off ground shows most (light photo against the sky).
  await page.getByRole('button', { name: /^Time of day:/ }).click();
  await page.getByText('Afternoon', { exact: true }).first().click();
  await page.keyboard.press('Escape');
  await settled(page);
  // Scroll the view out well past its limit (the wheel, as OrbitControls takes it).
  await page.evaluate(() => {
    const c = document.querySelector('.canvas-host canvas')!;
    const r = c.getBoundingClientRect();
    for (let i = 0; i < 60; i++) c.dispatchEvent(new WheelEvent('wheel', { deltaY: 400, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }));
  });
  await settled(page);
  await page.addStyleTag({ content: 'body * { visibility: hidden !important; } .stage, .canvas-host, .canvas-host canvas { visibility: visible !important; }' });
  const shot = await page.locator('.canvas-host canvas').screenshot({ path: `${SHOTS}/building-zoomed-out-${info.project.name}.png` });
  // The mean brightness of each row of the middle half of the view's top half: no jump between neighbouring rows
  // (a far plane cutting the ground makes one of 40 and more on a 0..255 scale).
  const step = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const x0 = Math.round(img.width / 4), w = Math.round(img.width / 2), h = Math.round(img.height / 2);
    const d = g.getImageData(x0, 0, w, h).data;
    const rows: number[] = [];
    for (let y = 0; y < h; y++) {
      let sum = 0;
      for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!; }
      rows.push(sum / w);
    }
    // Over 3 rows, so a fine photo detail does not count, only an edge across the whole view.
    let most = 0;
    for (let y = 3; y < h; y++) most = Math.max(most, Math.abs(rows[y]! - rows[y - 3]!));
    return most;
  }, shot.toString('base64'));
  expect(step).toBeLessThan(20);
});

test('from the street, held as near as you may come, every way round comes to rest', async ({ page }) => {
  await startOnBuilding(page);
  await openDemo(page);
  // Nearer than the whole house: from street height the camera is held at its least distance, a limit whose rounding
  // once had the view drawn for ever from some ways round (engine/steady-orbit.ts).
  // Which ways round are restless depends on the screen's size, so: every twelfth of the way, and both sides of due north.
  for (const azimuth of [3.1416, -3.1416, ...Array.from({ length: 12 }, (_, i) => -Math.PI + (i * Math.PI) / 6 + 0.00001)]) {
    await page.evaluate((a) => window.__lumen!.house!.orbitForTests({ distance: 24, polar: 1.2, azimuth: a }), azimuth);
    await settled(page);
    expect(await drawnAtRest(page, 300), `azimuth ${azimuth.toFixed(2)}`).toBe(0);
  }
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

test('Settings → My building: find, pick, floors, place, save, and remove with undo', async ({ page }, info) => {
  const phone = isPhone(info);
  await startOnBuilding(page);
  await openDemo(page);
  await goTo(page, 'Settings', phone);
  const row = page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /My building/ });
  await expect(row).toContainText("6 floors · you're 3 floors up");
  await row.click();
  await expect(page.getByRole('heading', { name: 'My building' })).toBeVisible();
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
  await expect(await viewKey(page, 'Show the whole building')).toBeVisible();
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
  const api = {
    layout: { ...structuredClone(SAMPLE), placeholder: false, version: 3, site: { ...FAKE_SITE } } as HomeLayout,
    puts: [] as HomeLayout[], overpass: [] as string[], tiles: 0, zooms: new Set<number>(), identify: [] as string[],
  };
  await signedIn(page);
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
  await page.route('https://server.arcgisonline.com/**', (r) => {
    const url = new URL(r.request().url());
    // Esri's source table: a made-up 10 cm photo here, so the 3D view asks for zoom 19.
    if (url.pathname.endsWith('/identify')) {
      api.identify.push(url.search);
      return r.fulfill({ json: { results: [{ attributes: { 'RESOLUTION (M)': '0.1', MaxMapLevel: '20' } }] }, headers: { 'access-control-allow-origin': '*' } });
    }
    api.tiles++;
    const z = /\/tile\/(\d+)\//.exec(url.pathname);
    if (z) api.zooms.add(Number(z[1]));
    return r.fulfill({ body: TILE, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } });
  });
  return api;
}

test('the real home: the outline from OpenStreetMap is kept in the layout, the photo comes from Esri', async ({ page }, info) => {
  const phone = isPhone(info);
  const api = await linkedHome(page);
  await openHome(page);
  expect(await view(page)).toBe('home');
  await expect(await viewKey(page, 'Show the whole home')).toBeVisible(); // the keys are there, that one is not
  await expect(page.getByRole('button', { name: 'Show the whole building' })).toBeHidden();
  if (phone) await page.keyboard.press('Escape');

  await goTo(page, 'Settings', phone);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /My building/ }).click();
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
  // The photo under the building is drawn from Esri's tiles (the Settings map may have put them in the cache), at zoom
  // 19 where Esri's own photo is that sharp, with a wide layer two zooms coarser under it; Esri's credit as it is today.
  await expect(page.getByText('Photo: Esri, Vantor, Earthstar Geographics, and the GIS User Community · Building outline © OpenStreetMap contributors')).toBeVisible();
  await expect.poll(() => api.identify.length).toBe(1);
  await expect.poll(() => api.zooms.has(17)).toBe(true);
  expect(new URLSearchParams(api.identify[0]).get('geometry')).toBe('8.2500,46.5000');
  expect(api.zooms.has(19)).toBe(true);
  expect(api.zooms.has(17)).toBe(true);
  await expect(page.getByText(/Maxar/)).toHaveCount(0);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/building-real-${info.project.name}.png` });
  expect(api.overpass).toHaveLength(2); // the 3D view never asks the map again
});
