// The 3D street round the home (docs/STREET.md): it stands round the building and outside the windows while you walk, never
// in the tour; the sample home asks nobody for it, a home from the map asks the map once, and only after the button in Settings. Here the processor draws it, so
// every test draws as few pictures as it can: Reduce Motion cuts the flights. Made-up places only.

import { readFileSync } from 'node:fs';
import type { Building, HomeLayout } from '../../shared/contract';
import { fromEnu, planToEnu, type P2 } from '../src/lib/building';
import { drawnAtRest, homeFor, isPhone, settled, SHOTS, signedIn, TILE } from './helpers';
import { expect, test, type Page } from './test';

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
/** A made-up home in the middle of a field. */
const FAKE_SITE = { lat: 46.5, lon: 8.25, northDeg: 180 };
const FOOTPRINT: P2[] = [[-9, -6], [15, -6], [15, 7], [-9, 7]];
/** The map round it, made up too: its own house, a row across the street, a corner, a park, and names nobody should keep. */
function map() {
  let id = 200;
  const ring = (r: P2[]) => [...r, r[0]!].map((p) => fromEnu(p, FAKE_SITE)), box = (e: number, n: number, w: number, d: number): P2[] => [[e, n], [e + w, n], [e + w, n + d], [e, n + d]];
  const way = (geometry: object[], tags: object) => ({ type: 'way', id: id++, tags, geometry }), house = (e: number, n: number, w: number, d: number, tags = {}) => way(ring(box(e, n, w, d)), { building: 'apartments', 'building:levels': '5', name: 'Example House', ...tags });
  const line = (a: P2, b: P2, tags: object) => way([a, b].map((p) => fromEnu(p, FAKE_SITE)), { name: 'Example Street', ...tags });
  return { elements: [
    { type: 'way', id: 101, tags: { building: 'apartments', 'building:levels': '5' }, geometry: ring(FOOTPRINT.map((p) => planToEnu(p, FAKE_SITE.northDeg, [0, 0]))) },
    ...[-70, -48, -26, -4, 18, 40, 62].flatMap((e, i) => [house(e, -44, 21, 13, { 'roof:shape': i % 2 ? 'gabled' : 'hipped' }), house(e, -86, 21, 13)]), house(34, -8, 14, 30), house(-52, -8, 14, 30),
    line([-120, -22], [120, -22], { highway: 'residential' }), line([24, -120], [24, 120], { highway: 'tertiary' }),
    way(ring(box(-40, 30, 60, 40)), { leisure: 'park' }), { type: 'node', id: 900, ...fromEnu([24, -30], FAKE_SITE), tags: { highway: 'crossing' } },
  ] };
}

const street = (page: Page) => page.evaluate(() => window.__lumen!.house!.street);
async function withStreet(page: Page, view: 'building' | 'home') {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript((v) => { localStorage.setItem('lumen.street', 'on'); localStorage.setItem('lumen.startView', v); }, view);
}
/** The street stands, with every picture and model it loads, and nothing is drawn any more. */
async function stands(page: Page) {
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await expect.poll(() => street(page), { timeout: 120_000, intervals: [500] }).toMatchObject({ on: true, shown: true, making: false });
  await settled(page, 1500, 120_000);
}

test.describe.configure({ timeout: 240_000 });
// A quarter of the pixels: a street drawn by the processor at full density takes seconds a picture.
test.use({ deviceScaleFactor: 1 });

test('the sample home stands in a made-up street: round the building and outside the windows, not in the tour', async ({ page }, info) => {
  const phone = isPhone(info), own = new URL(info.project.use.baseURL ?? 'http://localhost').host, elsewhere: string[] = [], files: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.protocol.startsWith('http') && u.host !== own) elsewhere.push(u.host); if (/^\/assets\/(street|ground)\//.test(u.pathname)) files.push(u.pathname); });
  await withStreet(page, 'building');
  await page.goto('/?demo=1');
  await stands(page);
  const s = await street(page);
  expect(s.triangles).toBeGreaterThan(20_000);
  expect(s.triangles).toBeLessThanOrEqual(phone ? 200_000 : 600_000);
  // The phone's own small set, or the computer's (whose bumps come from the small set too); all from Lumen itself.
  expect(files.some((f) => f.includes(phone ? '/lo/' : '/hi/'))).toBe(true);
  expect(files.filter((f) => f.includes(phone ? '/hi/' : '/lo/') && !(!phone && f.endsWith('-n.webp')))).toEqual([]);
  expect(elsewhere).toEqual([]);
  // Standing still draws nothing.
  expect(await drawnAtRest(page, 1000)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/street-building-${info.project.name}.png` });

  // The tour keeps its navy blueprint.
  await page.goto('/tour?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 2);
  await expect.poll(async () => (await street(page)).shown).toBe(false);
});

test('the street stands round the open home, and you see it out of your windows while you walk', async ({ page }, info) => {
  await withStreet(page, 'home');
  await page.goto('/?demo=1');
  await stands(page);
  await page.evaluate(() => { const h = window.__lumen!.house!; h.setWalkCamera('first'); h.walk('living'); });
  await stands(page);
  await page.evaluate(() => window.__lumen!.house!.placeForTests([-2.6, -3], 0, -0.15));
  await settled(page, 600, 60_000);
  await page.screenshot({ path: `${SHOTS}/street-window-${info.project.name}.png` });
});

test('a picture at night from the window across from the shop fronts: no errors, and nothing flickers', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await withStreet(page, 'home');
  await page.goto('/?demo=1');
  await stands(page);
  await page.evaluate(() => { const h = window.__lumen!.house!; h.setWalkCamera('first'); h.walk('office'); });
  await stands(page);
  // At the office window, looking down and across the back street at the cafe, the book shop and the gym.
  await page.evaluate(() => { window.__lumenStore!.setTimeOfDay('night'); window.__lumen!.house!.placeForTests([0.3, 3.75], Math.PI, -0.8); });
  await settled(page, 1500, 120_000);
  expect(await drawnAtRest(page, 1000)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/street-fronts-night-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test('a home from the map: the map is asked only after a press in Settings, once, thanked, and not again on the next visit', async ({ page }, info) => {
  const asked: string[] = [], layout: HomeLayout = { ...structuredClone(SAMPLE), placeholder: false, version: 3, site: FAKE_SITE, building: { footprint: FOOTPRINT, origin: [0, 0], levels: 5, floor: 2, levelHeight: 3, roof: 'flat', osmId: 'way/101' } as Building };
  await signedIn(page);
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor(layout) }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ json: { cloudCover: 100, directRadiation: 0, diffuseRadiation: 90, isDay: true, condition: 'snow', fetchedAt: new Date().toISOString(), stale: false } }));
  await page.route('**/api/daylight', (r) => r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'None.' } } }));
  await page.route('**/api/layout', (r) => r.fulfill({ json: layout }));
  const open = { 'access-control-allow-origin': '*' };
  await page.route('https://overpass-api.de/api/interpreter', (r) => { asked.push(decodeURIComponent(r.request().postData() ?? '')); return r.fulfill({ json: map(), headers: open }); });
  await page.route('https://server.arcgisonline.com/**', (r) => (r.request().url().includes('/identify') ? r.fulfill({ json: { results: [] }, headers: open }) : r.fulfill({ body: TILE, contentType: 'image/png', headers: open })));
  await withStreet(page, 'building');
  await page.goto('/');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0 && window.__lumenStore?.get().placeStatus !== 'loading');
  await settled(page, 1500, 120_000);
  expect(asked, 'nothing goes out by itself').toHaveLength(0);
  await page.goto('/settings/building');
  const card = page.getByTestId('street-around'), find = card.getByRole('button', { name: 'Find the street around my home' });
  await expect(card).toContainText('Saving your home’s place asks for the street too.');
  await expect(card).toContainText('your home’s place on the map is sent to OpenStreetMap’s free map server');
  expect((await find.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  expect(asked).toHaveLength(0);
  await card.screenshot({ path: `${SHOTS}/street-ask-${info.project.name}.png`, animations: 'disabled' });
  await find.click();
  await expect(card.getByRole('status')).toContainText('Lumen has your street.');
  await card.getByRole('button', { name: 'See it' }).click();
  await stands(page);
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain('around:260,46.50000,8.25000');
  await expect(page.getByText(/Street © OpenStreetMap contributors/)).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/street-map-${info.project.name}.png` });

  await page.reload();
  await stands(page);
  expect(asked, 'the street is kept on this device').toHaveLength(1);

  // The yes can be taken back: the street goes, and the button is there again.
  await page.goto('/settings/building');
  await card.getByRole('button', { name: 'Forget the street' }).click();
  await expect(find).toBeVisible();
  expect(asked).toHaveLength(1);

  // A device that can't draw a street isn't asked whether it wants one.
  await page.addInitScript(() => localStorage.setItem('lumen.street', 'off'));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'My building', exact: true }).first()).toBeVisible();
  await page.waitForFunction(() => window.__lumenStore?.get().placeStatus !== 'loading' && !!window.__lumenStore?.get().layout.building?.osmId);
  await expect(card).toHaveCount(0);
  expect(asked).toHaveLength(1);
});
