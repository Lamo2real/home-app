// Saving your place does the rest (docs/BUILDING.md "Saving your place"): the press finds the building, asks which part
// of it is yours, the floors and the colour, saves it and gets the street. Every map is stubbed: no request leaves the
// test. The place and its buildings are made up (the repo is public).

import { readFileSync } from 'node:fs';
import type { HomeLayout } from '../../shared/contract';
import { fromEnu, type P2 } from '../src/lib/building';
import { goTo, goToSun, homeFor, isPhone, openHome, settled, SHOTS, signedIn, TILE } from './helpers';
import { expect, test, type Page } from './test';

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
/** A made-up home in the middle of a field. */
const SPOT = { lat: 46.5, lon: 8.25 };
const box = (e0: number, n0: number, e1: number, n1: number): P2[] => [[e0, n0], [e1, n0], [e1, n1], [e0, n1]];
const way = (id: number, ring: P2[], tags: object = { building: 'apartments', 'building:levels': '5' }) =>
  ({ type: 'way', id, tags, geometry: [...ring, ring[0]!].map((p) => fromEnu(p, SPOT)) });
/** One house the map holds as two parts, a row across the street, and the street itself. */
const HOUSE = [way(201, box(-9, -10, 9, 8)), way(202, box(-9, 8, 9, 28))];
const ACROSS = way(203, box(24, -10, 38, 28), { building: 'yes' });
const STREET = { type: 'way', id: 301, tags: { highway: 'residential' }, geometry: [fromEnu([16, -90], SPOT), fromEnu([16, 90], SPOT)] };

async function linkedHome(page: Page, buildings: object[] = [...HOUSE, ACROSS]) {
  const api = { layout: { ...structuredClone(SAMPLE), placeholder: false, version: 3 } as HomeLayout, puts: [] as HomeLayout[], overpass: [] as string[] };
  delete api.layout.site;
  delete api.layout.building;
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
  const cors = { 'access-control-allow-origin': '*' };
  await page.route('https://nominatim.openstreetmap.org/**', (r) => r.fulfill({ headers: cors, json: [{ place_id: 1, lat: String(SPOT.lat), lon: String(SPOT.lon), display_name: '12, Example Street, Sampletown, Exampleland', name: '' }] }));
  await page.route('https://tile.openstreetmap.org/**', (r) => r.fulfill({ body: TILE, contentType: 'image/png', headers: cors }));
  await page.route('https://overpass-api.de/api/interpreter', (r) => {
    const asked = decodeURIComponent(r.request().postData() ?? '');
    api.overpass.push(asked);
    return r.fulfill({ headers: cors, json: { elements: asked.includes('highway') ? [...buildings, STREET] : buildings } });
  });
  await page.route('https://server.arcgisonline.com/**', (r) => r.request().url().includes('/identify')
    ? r.fulfill({ headers: cors, json: { results: [] } })
    : r.fulfill({ headers: cors, body: TILE, contentType: 'image/png' }));
  return api;
}

const card = (page: Page) => page.getByTestId('place-finding');
/** The home's place, found by its made-up address and saved. */
async function saveThePlace(page: Page, phone: boolean) {
  await openHome(page);
  await goToSun(page, phone);
  const section = page.getByRole('region', { name: 'Where is your home?' });
  await section.getByLabel('Type your home’s address').fill('Example Street 12, Sampletown');
  await section.getByRole('button', { name: 'Search', exact: true }).click();
  await section.getByRole('button', { name: /Example Street 12/ }).click();
  await section.getByRole('button', { name: 'This is my home' }).click();
}

test.describe.configure({ timeout: 240_000 });

test('saving your place finds your building: which part, floors and colour, then the street', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(new Date('2026-06-21T11:00:00Z')); // a summer midday: the pictures show the colour
  // This browser may have no graphics card: it is told to draw the street, and to open on the building afterwards.
  await page.addInitScript(() => { localStorage.setItem('lumen.street', 'on'); localStorage.setItem('lumen.startView', 'building'); });
  const api = await linkedHome(page);
  await openHome(page);
  await goToSun(page, phone);
  // Said in plain words before anything is pressed, and nothing has gone to the map.
  await expect(page.getByTestId('place-sends')).toContainText('sent to OpenStreetMap’s free map server');
  await expect(page.getByTestId('place-sends')).toContainText('Your name and address are not sent');
  await expect(card(page)).toHaveCount(0);
  const section = page.getByRole('region', { name: 'Where is your home?' });
  await section.getByLabel('Type your home’s address').fill('Example Street 12, Sampletown');
  await section.getByRole('button', { name: 'Search', exact: true }).click();
  await section.getByRole('button', { name: /Example Street 12/ }).click();
  expect(api.overpass).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/place-auto-0-before-${info.project.name}.png` });
  await section.getByRole('button', { name: 'This is my home' }).click();

  // The map holds the house as two parts: one tap.
  await expect(card(page)).toContainText('Which part is yours?');
  await expect(card(page)).toContainText('The map has 2 parts built against each other here.');
  await expect(card(page).locator('.place-choice')).toHaveCount(2);
  await expect(card(page).locator('.place-other')).toHaveCount(1);
  const south = card(page).getByRole('button', { name: /The southern part.*the dot is on it/ });
  expect((await south.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  expect(api.puts.at(-1)?.building).toBeUndefined();
  await card(page).screenshot({ path: `${SHOTS}/place-auto-1-which-${info.project.name}.png`, animations: 'disabled' });
  await south.click();

  // Only the floors and the colour; never a colour nobody said.
  const done = card(page).getByRole('button', { name: 'That’s my building' });
  await expect(card(page).getByRole('group', { name: 'How many floors does the building have?' }).locator('output')).toHaveText('5');
  await expect(done).toBeDisabled();
  const floor = card(page).getByRole('group', { name: 'Which floor is your home on?' });
  await floor.getByRole('button', { name: /one more/ }).click();
  await floor.getByRole('button', { name: /one more/ }).click();
  await expect(floor.locator('output')).toHaveText('2 floors up');
  const red = card(page).getByRole('button', { name: 'Red brick' });
  await red.click();
  await expect(red).toHaveAttribute('aria-pressed', 'true');
  for (const b of await card(page).locator('.bset-swatch').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON() as DOMRect))) {
    expect(b.width).toBeGreaterThanOrEqual(47.5);
    expect(b.height).toBeGreaterThanOrEqual(47.5);
  }
  await card(page).screenshot({ path: `${SHOTS}/place-auto-2-ask-${info.project.name}.png`, animations: 'disabled' });
  await done.click();

  await expect(card(page)).toHaveAttribute('data-step', 'done', { timeout: 60_000 });
  await expect(card(page)).toContainText('Your home now opens on your building.');
  await expect(card(page)).toContainText('doesn’t know yet which way they face');
  await card(page).screenshot({ path: `${SHOTS}/place-auto-3-done-${info.project.name}.png`, animations: 'disabled' });
  await expect.poll(() => api.puts.at(-1)?.building).toMatchObject({ osmId: 'way/201', levels: 5, floor: 2, colour: '#8c4a38' });
  // North is as it was: nobody turned anything.
  expect(api.puts.at(-1)!.site).toEqual({ ...SPOT, northDeg: 0 });
  expect(api.overpass).toHaveLength(2);
  expect(api.overpass[0]).not.toContain('highway');
  expect(api.overpass[1]).toContain('highway');
  expect(api.overpass.join()).not.toContain('Example');
  expect(await page.evaluate(() => localStorage.getItem('lumen.streetYes'))).toBe('way/201');

  // Home: the building in the colour said, with the street round it.
  await card(page).getByRole('button', { name: 'See it' }).click();
  await expect.poll(() => page.evaluate(() => window.__lumen?.house?.view), { timeout: 60_000 }).toBe('building');
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.street), { timeout: 120_000, intervals: [500] }).toMatchObject({ on: true, shown: true, making: false });
  await settled(page, 1500, 120_000);
  await page.screenshot({ path: `${SHOTS}/place-auto-4-home-${info.project.name}.png` });
  // Kept on this device: Home asked the map nothing more.
  expect(api.overpass).toHaveLength(2);

  // The manual buttons are still there, and know the colour.
  await goTo(page, 'Settings', phone);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /My building/ }).click();
  await expect(page.getByRole('button', { name: 'Find my building again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Red brick' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'The street around your home' })).toBeVisible();
});

test('no building at the spot: it says so, keeps the place, and can try again', async ({ page }, info) => {
  const api = await linkedHome(page, []);
  await saveThePlace(page, isPhone(info));
  await expect(card(page).getByRole('alert')).toContainText('No buildings were found right here.');
  await expect.poll(() => api.puts.at(-1)?.site).toEqual({ ...SPOT, northDeg: 0 });
  expect(api.overpass).toHaveLength(1);
  await card(page).getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => api.overpass.length).toBe(2);
  await card(page).getByRole('button', { name: 'Not now' }).click();
  await expect(card(page)).toHaveCount(0);
});
