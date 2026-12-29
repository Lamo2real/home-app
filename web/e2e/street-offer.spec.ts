// The offer on Home (docs/STREET.md "From the map"): a device that has no street yet asks the map only after one press
// there. Made-up places only.

import { readFileSync } from 'node:fs';
import type { Building, HomeLayout } from '../../shared/contract';
import { fromEnu, type P2 } from '../src/lib/building';
import { homeFor, openHome, settled, SHOTS, signedIn, TILE } from './helpers';
import { expect, test, type Page } from './test';

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const SITE = { lat: 46.5, lon: 8.25, northDeg: 180 };
const FOOTPRINT: P2[] = [[-9, -6], [15, -6], [15, 7], [-9, 7]];
const way = (id: number, ring: P2[], tags: object) => ({ type: 'way', id, tags, geometry: ring.map((p) => fromEnu(p, SITE)) });
/** The home's own house, one across the street, and the street. */
const elements = [
  way(101, [...FOOTPRINT, FOOTPRINT[0]!], { building: 'apartments', 'building:levels': '5' }),
  way(102, [[-20, -44], [20, -44], [20, -30], [-20, -30], [-20, -44]], { building: 'apartments', 'building:levels': '5' }),
  way(103, [[-90, -22], [90, -22]], { highway: 'residential' }),
];
const layout: HomeLayout = { ...structuredClone(SAMPLE), placeholder: false, version: 3, site: SITE, fixtures: SAMPLE.fixtures.slice(1), building: { footprint: FOOTPRINT, origin: [0, 0], levels: 5, floor: 2, levelHeight: 3, roof: 'flat', osmId: 'way/101' } as Building };

test.use({ deviceScaleFactor: 1 });

/** A linked home with a saved building, on a device that was never asked about the street. */
async function stub(page: Page) {
  const open = { 'access-control-allow-origin': '*' };
  await signedIn(page);
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor(layout) }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ json: { cloudCover: 10, directRadiation: 500, diffuseRadiation: 90, isDay: true, condition: 'clear', fetchedAt: new Date().toISOString(), stale: false } }));
  await page.route('**/api/daylight', (r) => r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'None.' } } }));
  await page.route('**/api/layout', (r) => r.fulfill({ json: layout }));
  await page.route('https://server.arcgisonline.com/**', (r) => (r.request().url().includes('/identify') ? r.fulfill({ json: { results: [] }, headers: open }) : r.fulfill({ body: TILE, contentType: 'image/png', headers: open })));
  await page.addInitScript(() => localStorage.setItem('lumen.street', 'on'));
}

test('a second device offers the street on Home, asks the map only after the press, and Not now stays', async ({ page }, info) => {
  const asked: string[] = [], open = { 'access-control-allow-origin': '*' };
  await stub(page);
  await page.route('https://overpass-api.de/api/interpreter', (r) => { asked.push(r.request().postData() ?? ''); return r.fulfill({ json: { elements }, headers: open }); });
  await openHome(page);
  const offer = page.getByTestId('street-offer');
  await expect(offer).toBeVisible();
  for (const button of await offer.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await settled(page);
  expect(asked).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/street-offer-${info.project.name}.png` });
  // The yes is saved with the home: left before that, the device would keep it and bring it back.
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/layout') && r.request().method() === 'PUT');
  await offer.getByRole('button', { name: 'Show them' }).click();
  await expect(offer).toBeHidden();
  expect(asked).toHaveLength(1);
  await saved;
  await page.reload();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await expect(offer).toBeHidden();
  expect(asked).toHaveLength(1);

  // Taken back, it offers again; "Not now" then stays put away.
  await page.evaluate(() => localStorage.removeItem('lumen.streetYes'));
  await page.reload();
  await offer.getByRole('button', { name: 'Not now' }).click();
  await page.reload();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await expect(offer).toBeHidden();
});

test('the press goes on when an opened room takes the note away, and the welcome card waits for the note', async ({ page }) => {
  let asked = 0, answer = () => {};
  const open = { 'access-control-allow-origin': '*' }, held = new Promise<void>((done) => { answer = done; });
  await stub(page);
  await page.route('https://overpass-api.de/api/interpreter', async (r) => { asked++; await held; await r.fulfill({ json: { elements }, headers: open }); });
  await page.goto('/?nudge=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  const offer = page.getByTestId('street-offer');
  await expect(offer).toBeVisible();
  await settled(page);
  await expect(page.getByTestId('welcome')).toHaveCount(0);
  await offer.getByRole('button', { name: 'Show them' }).click();
  // A room opened takes the note away, on a phone and on a computer alike.
  await page.getByRole('button', { name: 'Living room', exact: true }).first().click();
  await expect(offer).toBeHidden();
  answer();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('lumen.streetYes'))).toBe('way/101');
  expect(asked).toBe(1);
  await page.keyboard.press('Escape');
  await expect(offer).toHaveCount(0);
});

test('a fresh browser on a home that has the yes shows the street with no question', async ({ page }, info) => {
  test.setTimeout(240_000);
  const asked: string[] = [], open = { 'access-control-allow-origin': '*' };
  await stub(page);
  await page.route('**/api/layout', (r) => r.fulfill({ json: { ...layout, building: { ...layout.building, streetOk: true } } }));
  await page.route('https://overpass-api.de/api/interpreter', (r) => { asked.push(r.request().postData() ?? ''); return r.fulfill({ json: { elements }, headers: open }); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Home opens on the building, so the street is in the picture.
  await page.addInitScript(() => localStorage.setItem('lumen.startView', 'building'));
  await page.goto('/');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await expect(page.getByText(/Street © OpenStreetMap contributors/)).toBeVisible({ timeout: 120_000 });
  await settled(page, 1500, 120_000);
  await expect(page.getByTestId('street-offer')).toHaveCount(0);
  expect(asked).toHaveLength(1);
  expect(await page.evaluate(() => localStorage.getItem('lumen.streetYes'))).toBeNull();
  await page.screenshot({ path: `${SHOTS}/street-second-device-${info.project.name}.png` });
});

test('a map that does not answer is told in one line', async ({ page }) => {
  const open = { 'access-control-allow-origin': '*' };
  await stub(page);
  await page.route('**/api/layout', (r) => r.fulfill({ json: { ...layout, building: { ...layout.building, streetOk: true } } }));
  await page.route('https://overpass-api.de/api/interpreter', (r) => r.fulfill({ status: 504, body: 'busy', headers: open }));
  await openHome(page);
  const note = page.getByTestId('street-missed');
  await expect(note).toContainText('Lumen will try again by itself.');
  expect((await note.getByRole('button').boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await note.getByRole('button', { name: 'OK' }).click();
  await expect(note).toBeHidden();
});
