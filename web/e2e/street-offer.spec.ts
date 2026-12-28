// The offer on Home (docs/STREET.md "From the map"): a device that has no street yet asks the map only after one press
// there. Made-up places only.

import { readFileSync } from 'node:fs';
import type { Building, HomeLayout } from '../../shared/contract';
import { fromEnu, type P2 } from '../src/lib/building';
import { homeFor, openHome, settled, SHOTS, signedIn, TILE } from './helpers';
import { expect, test } from './test';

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

test('a second device offers the street on Home, asks the map only after the press, and Not now stays', async ({ page }, info) => {
  const asked: string[] = [], open = { 'access-control-allow-origin': '*' };
  await signedIn(page);
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor(layout) }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ json: { cloudCover: 10, directRadiation: 500, diffuseRadiation: 90, isDay: true, condition: 'clear', fetchedAt: new Date().toISOString(), stale: false } }));
  await page.route('**/api/daylight', (r) => r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'None.' } } }));
  await page.route('**/api/layout', (r) => r.fulfill({ json: layout }));
  await page.route('https://overpass-api.de/api/interpreter', (r) => { asked.push(r.request().postData() ?? ''); return r.fulfill({ json: { elements }, headers: open }); });
  await page.route('https://server.arcgisonline.com/**', (r) => (r.request().url().includes('/identify') ? r.fulfill({ json: { results: [] }, headers: open }) : r.fulfill({ body: TILE, contentType: 'image/png', headers: open })));
  await page.addInitScript(() => localStorage.setItem('lumen.street', 'on'));
  await openHome(page);
  const offer = page.getByTestId('street-offer');
  await expect(offer).toBeVisible();
  for (const button of await offer.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await settled(page);
  expect(asked).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/street-offer-${info.project.name}.png` });
  await offer.getByRole('button', { name: 'Show them' }).click();
  await expect(offer).toBeHidden();
  expect(asked).toHaveLength(1);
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
