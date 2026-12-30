import { expect, test, type Page, type Route } from './test';
import { closeSheet, goTo, goToSun, homeFor, isPhone, openHome, settled, SHOTS, signedIn, TILE } from './helpers';
import { readFileSync } from 'node:fs';
import type { HomeLayout, Site, SkyResponse } from '../../shared/contract';

/**
 * docs/TIME-AND-LOCATION.md: the time-of-day dropdown on Home, the bridge chip that is never cut off,
 * and the home's location found by its address and a pin on a map. Nominatim and the map tiles are
 * stubbed: no request leaves the test. Only made-up places are used (the repo is public).
 */

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const MIDDAY = new Date('2026-06-21T11:00:00Z');
const OVERCAST: SkyResponse = { cloudCover: 92, directRadiation: 8, diffuseRadiation: 150, isDay: true, condition: 'overcast', fetchedAt: '2026-06-21T10:55:00Z', stale: false };
/** A made-up home somewhere in the Alps. */
const FAKE = { lat: 45.1234567, lon: 7.6543219, address: 'Example Street 12, Sampletown' };
const NOMINATIM_RESULTS = [
  { place_id: 1, lat: String(FAKE.lat), lon: String(FAKE.lon), display_name: '12, Example Street, Sampletown, Exampleland', name: '' },
  { place_id: 2, lat: '45.3', lon: '7.9', display_name: 'Example Street, Othertown, Exampleland', name: '' },
];

test.use({ locale: 'en-GB', timezoneId: 'Europe/Stockholm' });

type Api = { layout: HomeLayout; puts: HomeLayout[]; apiBodies: string[]; nominatim: string[]; tiles: number };


async function linkedHome(page: Page, opts: { site?: Site | null } = {}): Promise<Api> {
  const layout: HomeLayout = { ...structuredClone(SAMPLE), placeholder: false, version: 3 };
  if (opts.site) layout.site = { ...opts.site };
  const api: Api = { layout, puts: [], apiBodies: [], nominatim: [], tiles: 0 };
  await signedIn(page);
  // Every call to Lumen's own API is recorded: the address must never be in one.
  await page.route('**/api/**', (r) => { api.apiBodies.push(`${r.request().url()} ${r.request().postData() ?? ''}`); return r.fallback(); });
  await page.route('**/api/home', (r) => r.fulfill({ json: homeFor(api.layout) }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/layout', async (r) => {
    if (r.request().method() === 'PUT') {
      const body = r.request().postDataJSON() as HomeLayout;
      api.puts.push(body);
      api.layout = { ...body, version: body.version + 1 };
    }
    return r.fulfill({ json: api.layout });
  });
  await page.route('**/api/sky', (r) => {
    if (!api.layout.site) return r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } });
    return r.fulfill({ json: OVERCAST });
  });
  await page.route('https://nominatim.openstreetmap.org/**', (r: Route) => {
    api.nominatim.push(r.request().url());
    return r.fulfill({ json: NOMINATIM_RESULTS, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.route('https://tile.openstreetmap.org/**', (r) => { api.tiles++; return r.fulfill({ body: TILE, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' } }); });
  return api;
}

const pill = (page: Page) => page.getByRole('button', { name: /^Time of day:/ });
const menu = (page: Page) => page.getByRole('listbox', { name: 'Time of day in the model' });

const cursorOf = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).cursor);

test('a phone’s time of day is six keys under More: Now first, one pressed, 48 px, and what the sky does', async ({ page }, info) => {
  test.skip(!isPhone(info), 'a phone held upright (docs/LOOK.md "A calm Home")');
  await page.clock.setFixedTime(MIDDAY);
  await linkedHome(page, { site: { lat: 45.1235, lon: 7.6543, northDeg: 180 } });
  await openHome(page);
  // Home itself has neither the pill nor the sky's key.
  await expect(pill(page)).toHaveCount(0);
  await expect(page.locator('.sky-chip')).toHaveCount(0);
  const more = page.locator('.calm-more'), sheet = page.getByRole('dialog', { name: 'More' }), keys = page.locator('.calm-tod');
  const tod = (name: string) => keys.filter({ hasText: name }), pressed = page.locator('.calm-tod[aria-pressed="true"]');
  await expect(more).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet.getByRole('group', { name: 'Time of day in the picture' })).toBeVisible();
  await expect(keys).toHaveText(['Now', 'Sunrise', 'Afternoon', 'Sunset', 'Blue hour', 'Night']);
  // Live (Now) is the default with a home location.
  await expect(pressed).toHaveText('Now');
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  for (const k of await keys.all()) {
    await k.scrollIntoViewIfNeeded();
    const b = (await k.boundingBox())!;
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(47.5);
    expect(b.x >= 0 && b.x + b.width <= page.viewportSize()!.width).toBe(true);
  }
  expect(await cursorOf(page, '.calm-tod')).toBe('default');
  await expect(sheet.locator('.sky-summary')).toHaveText('Overcast · no direct sun');
  await page.screenshot({ path: `${SHOTS}/timeofday-${info.project.name}-open.png`, animations: 'disabled' });

  // A pick takes, and the sheet stays for another; the keyboard picks too, Escape closes and goes back to More.
  await tod('Sunset').click();
  await expect(pressed).toHaveText('Sunset');
  await expect.poll(() => page.evaluate(() => window.__lumen?.house?.skyMode)).toBe('preset');
  await tod('Blue hour').focus();
  await page.keyboard.press('Enter');
  await expect(pressed).toHaveText('Blue hour');
  await expect(tod('Blue hour')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(more).toBeFocused();

  // A tap beside it closes it, and only closes it.
  await more.click();
  await expect(pressed).toHaveText('Blue hour');
  const top = (await sheet.boundingBox())!.y;
  expect(top).toBeGreaterThan(40);
  await page.mouse.click(page.viewportSize()!.width / 2, top / 2);
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: /controls$/ })).toHaveCount(0);
  expect(await page.evaluate(() => window.__lumenStore!.get().selection)).toBeNull();

  // Back to Now: Live again, and the sky's key opens the sky card.
  await more.click();
  await tod('Now').click();
  await expect(pressed).toHaveText('Now');
  await sheet.locator('.sky-chip').click();
  const card = page.getByRole('dialog', { name: 'Live sky' });
  await expect(card).toBeVisible();
  // The card's own cross closes the card alone; then the sheet's.
  await card.getByRole('button', { name: 'Close' }).click();
  await expect(card).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await closeSheet(page);
});

test('the time of day is one pill and a menu: Now first, a check on the choice, 48 px rows', async ({ page }, info) => {
  test.skip(isPhone(info), 'a phone has keys under More instead (above)');
  await page.clock.setFixedTime(MIDDAY);
  await linkedHome(page, { site: { lat: 45.1235, lon: 7.6543, northDeg: 180 } });
  await openHome(page);
  // Live (Now) is the default with a home location; the pill shows it, with the weather.
  await expect(pill(page)).toHaveAccessibleName('Time of day: Now, the real sun and weather');
  await expect(pill(page)).toHaveText('Now');
  await expect(pill(page)).toHaveAttribute('aria-haspopup', 'listbox');
  await expect(pill(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(pill(page).locator('.tod-weather')).toBeVisible();
  const box = (await pill(page).boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(47.5);
  expect(await cursorOf(page, '.tod-pill')).toBe('default');
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/timeofday-${info.project.name}-closed.png`, animations: 'disabled' });

  await pill(page).click();
  await expect(pill(page)).toHaveAttribute('aria-expanded', 'true');
  const options = menu(page).getByRole('option');
  await expect(options).toHaveCount(6);
  // Measured at rest, after the menu's short rise.
  await menu(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(options.nth(0)).toContainText(/\d\d:\d\d · cloudy · at home/);
  // Nothing shows through the menu: the sky chip under it is hidden while it is open, and the menu is solid.
  await expect(page.locator('.sky-chip')).toBeHidden();
  const ground = await menu(page).evaluate((el) => { const cs = getComputedStyle(el); return { image: cs.backgroundImage, opacity: cs.opacity, blur: cs.backdropFilter || 'none' }; });
  expect(ground).toMatchObject({ opacity: '1', blur: 'none' });
  expect(ground.image).toMatch(/^linear-gradient\(/); // a plate (docs/LOOK.md "The parts"), and no colour in it is see-through
  expect(ground.image).not.toMatch(/rgba\([^)]*, 0?\.\d+\)|\/ 0?\.\d/);
  for (const b of await options.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(b).toBeGreaterThanOrEqual(47.5);
  expect(await cursorOf(page, '.tod-row')).toBe('default');
  // The menu fits on the screen.
  const m = (await menu(page).boundingBox())!;
  expect(m.x).toBeGreaterThanOrEqual(0);
  expect(m.x + m.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: `${SHOTS}/timeofday-${info.project.name}-open.png`, animations: 'disabled' });

  // Picking a row closes it and the pill shows the choice; focus is back on the pill.
  await options.filter({ hasText: 'Sunset' }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(pill(page)).toHaveAccessibleName('Time of day: Sunset');
  await expect(pill(page)).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.__lumen?.house?.skyMode)).toBe('preset');

  // Keyboard: Enter opens on the chosen row, arrows move, Enter picks, Escape closes.
  await page.keyboard.press('Enter');
  await expect(menu(page).getByRole('option', { name: 'Sunset' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu(page).getByRole('option', { name: 'Blue hour' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(pill(page)).toHaveAccessibleName('Time of day: Blue hour');
  await expect(pill(page)).toBeFocused();
  await page.keyboard.press('Space');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Home');
  await expect(menu(page).getByRole('option', { name: /^Now/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(pill(page)).toBeFocused();
  await expect(pill(page)).toHaveAccessibleName('Time of day: Blue hour');

  // A tap outside closes it.
  await pill(page).click();
  await expect(menu(page)).toBeVisible();
  const vp = page.viewportSize()!;
  const under = (await menu(page).boundingBox())!, at = { x: vp.width / 2, y: vp.height * 0.62 }; // on the home, clear of the menu
  expect(at.y).toBeGreaterThan(under.y + under.height);
  await page.mouse.click(at.x, at.y);
  await expect(menu(page)).toHaveCount(0);
  // ...and only closes it: the lamp or room under the tap is not pressed.
  await expect(page.getByRole('dialog', { name: /controls$/ })).toHaveCount(0);
  expect(await page.evaluate(() => window.__lumenStore!.get().selection)).toBeNull();

  // Back to Now: Live again, and the readout chip under the bar still opens the sky card.
  await pill(page).click();
  await menu(page).getByRole('option', { name: /^Now/ }).click();
  await expect(pill(page)).toHaveAccessibleName('Time of day: Now, the real sun and weather');
  await page.locator('.sky-chip').click();
  await expect(page.getByRole('dialog', { name: 'Live sky' })).toBeVisible();
  // The sky chip sits under the bar, never under the pill or the chips.
  const bar = (await page.locator('.topbar').boundingBox())!;
  const sky = (await page.locator('.sky-chip').boundingBox())!;
  expect(sky.y).toBeGreaterThanOrEqual(bar.y + bar.height);
});

test('where is your home: search the address, pick, drag the pin, save; Live uses it', async ({ page, context }, info) => {
  const phone = isPhone(info);
  await page.clock.setFixedTime(MIDDAY);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 10.5, longitude: 20.5, accuracy: 20 });
  const api = await linkedHome(page, { site: null });
  await page.addInitScript(() => {
    const g = navigator.geolocation;
    const w = window as unknown as { __geoAsks: number };
    w.__geoAsks = 0;
    const get = g.getCurrentPosition.bind(g);
    g.getCurrentPosition = (...a: Parameters<Geolocation['getCurrentPosition']>) => { w.__geoAsks++; return get(...a); };
    const watch = g.watchPosition.bind(g);
    g.watchPosition = (...a: Parameters<Geolocation['watchPosition']>) => { w.__geoAsks++; return watch(...a); };
  });
  await openHome(page);
  await goToSun(page, phone);
  const section = page.getByRole('region', { name: 'Where is your home?' });
  await expect(section).toContainText('Not set yet');

  // Typing asks nothing; Search does, once.
  const box = section.getByLabel('Type your home’s address');
  await box.fill(FAKE.address);
  await page.waitForTimeout(300);
  expect(api.nominatim).toEqual([]);
  await expect(section.getByText('Search by OpenStreetMap')).toBeVisible();
  await box.press('Enter');
  await expect(section.getByRole('group', { name: 'Places found' })).toBeVisible();
  expect(api.nominatim).toHaveLength(1);
  const asked = new URL(api.nominatim[0]!);
  expect(asked.searchParams.get('q')).toBe(FAKE.address);
  expect(asked.searchParams.get('format')).toBe('jsonv2');
  expect(asked.searchParams.get('limit')).toBe('5');
  expect(asked.searchParams.get('accept-language')).toBeTruthy();

  // Pick the first place: the map opens at the building with the pin on it.
  await section.getByRole('button', { name: /Example Street 12/ }).click();
  const map = section.locator('.home-map');
  await expect(map).toBeVisible();
  await expect(section.getByText('© OpenStreetMap contributors')).toBeVisible();
  const pin = map.locator('.home-pin');
  await expect(pin).toBeVisible();
  await expect.poll(() => api.tiles).toBeGreaterThan(0);
  expect(await map.evaluate((el) => (el as unknown as { _leaflet_id?: number })._leaflet_id !== undefined)).toBe(true);
  for (const sel of ['.home-pin', '.leaflet-control-zoom-in']) expect(await cursorOf(page, sel), sel).toBe('default');
  const zoom = (await map.locator('.leaflet-control-zoom-in').boundingBox())!;
  expect(zoom.height).toBeGreaterThanOrEqual(47.5);
  const pb = (await pin.boundingBox())!;
  expect(pb.width).toBeGreaterThanOrEqual(47.5);
  // The page scrolls past the map: the wheel never zooms it, and on a phone one finger scrolls the page
  // (the map moves with two fingers). A mouse still drags the map.
  const touch = !!info.project.use.hasTouch;
  const mapState = () => map.evaluate((el) => ({
    drag: el.classList.contains('leaflet-grab'), touchAction: getComputedStyle(el).touchAction,
    zoom: Number(/\/(\d+)\/\d+\/\d+\.png/.exec(el.querySelector<HTMLImageElement>('img.leaflet-tile')?.src ?? '')?.[1]),
  }));
  const ms = await mapState();
  expect(ms.drag).toBe(!touch);
  if (touch) {
    expect(ms.touchAction).toBe('pan-x pan-y');
    await expect(section.getByText('Use two fingers to move the map.')).toBeVisible();
  } else {
    await expect(section.getByText('Use two fingers to move the map.')).toHaveCount(0);
    await map.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.evaluate(() => {
      const w = window as unknown as { __wheel?: boolean[] };
      w.__wheel = [];
      window.addEventListener('wheel', (e) => w.__wheel!.push(e.defaultPrevented), { passive: true });
    });
    const mb = (await map.boundingBox())!;
    await page.mouse.move(mb.x + mb.width / 2, mb.y + mb.height / 2);
    await page.mouse.wheel(0, 200);
    // The wheel over the map was left to scroll the page, and the map kept its zoom.
    await expect.poll(() => page.evaluate(() => (window as unknown as { __wheel: boolean[] }).__wheel)).toEqual([false]);
    await page.waitForTimeout(300);
    expect((await mapState()).zoom).toBe(ms.zoom);
  }
  // The whole map in view, its tiles drawn.
  await map.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect.poll(() => map.locator('img.leaflet-tile-loaded').count()).toBeGreaterThan(0);
  expect(await map.locator('img.leaflet-tile-loaded').first().evaluate((i) => getComputedStyle(i.parentElement!).opacity)).toBe('1');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/location-${info.project.name}.png`, fullPage: false, animations: 'disabled' });

  // Drag the pin a little, onto the exact building.
  const p0 = (await pin.boundingBox())!;
  const sx = p0.x + p0.width / 2;
  const sy = p0.y + p0.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 20, sy + 10, { steps: 4 });
  await page.mouse.move(sx + 40, sy + 30, { steps: 4 });
  await page.mouse.up();

  await section.getByRole('button', { name: 'This is my home' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Saved. The sun now follows your home.' })).toBeVisible();
  await expect.poll(() => api.puts.at(-1)?.site).toBeTruthy();
  const site = api.puts.at(-1)!.site!;
  // 4 decimals, moved from the search result by the drag (east and south), north as it was.
  expect(site.northDeg).toBe(0);
  for (const v of [site.lat, site.lon]) expect(Math.round(v * 1e4) / 1e4).toBe(v);
  expect(site.lon).toBeGreaterThan(Math.round(FAKE.lon * 1e4) / 1e4);
  expect(site.lat).toBeLessThan(Math.round(FAKE.lat * 1e4) / 1e4);
  expect(Math.abs(site.lat - FAKE.lat)).toBeLessThan(0.002);
  expect(Math.abs(site.lon - FAKE.lon)).toBeLessThan(0.002);
  await expect(section).toContainText(`${site.lat}, ${site.lon}`);

  // The address never went to Lumen's API, and the device's location was never asked for.
  expect(api.apiBodies.join('\n')).not.toContain('Example Street');
  expect(api.apiBodies.join('\n')).not.toContain('Sampletown');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain('Example Street');
  expect(await page.evaluate(() => (window as unknown as { __geoAsks: number }).__geoAsks)).toBe(0);

  // Home: Live is on, over the saved home.
  await goTo(page, 'Home', phone);
  if (phone) {
    await page.locator('.calm-more').click();
    await expect(page.locator('.calm-tod[aria-pressed="true"]')).toHaveText('Now');
  } else await expect(pill(page)).toHaveAccessibleName('Time of day: Now, the real sun and weather');
  await expect.poll(() => page.evaluate(() => window.__lumen?.house?.skyMode)).toBe('live');
  expect(await page.evaluate(() => window.__lumenStore!.get().layout.site)).toEqual(site);
  await expect(page.locator('.sky-chip .sky-summary')).toHaveText(/^Overcast · no direct sun$/);
  expect(await page.evaluate(() => (window as unknown as { __geoAsks: number }).__geoAsks)).toBe(0);
});

test('this device’s location asks first when a home is saved, and never runs by itself', async ({ page, context }, info) => {
  const phone = isPhone(info);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 10.5, longitude: 20.5, accuracy: 20 });
  const api = await linkedHome(page, { site: { lat: 45.1235, lon: 7.6543, northDeg: 90 } });
  await page.addInitScript(() => {
    const g = navigator.geolocation;
    const w = window as unknown as { __geoAsks: number };
    w.__geoAsks = 0;
    const get = g.getCurrentPosition.bind(g);
    g.getCurrentPosition = (...a: Parameters<Geolocation['getCurrentPosition']>) => { w.__geoAsks++; return get(...a); };
  });
  await openHome(page);
  await goToSun(page, phone);
  const section = page.getByRole('region', { name: 'Where is your home?' });
  const device = section.getByRole('button', { name: 'I’m at home now' });
  await expect(section.getByText(`Uses this ${phone ? 'phone' : 'computer'}’s location`)).toBeVisible();
  await expect(device).toBeVisible();
  expect((await device.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  expect(await page.evaluate(() => (window as unknown as { __geoAsks: number }).__geoAsks)).toBe(0);

  await device.click();
  const dialog = page.getByRole('alertdialog', { name: 'Move your home to where you are now?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep it where it is' }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { __geoAsks: number }).__geoAsks)).toBe(0);
  expect(api.puts).toEqual([]);

  await device.click();
  await page.getByRole('button', { name: 'Yes, my home is here' }).click();
  await expect.poll(() => api.puts.at(-1)?.site).toEqual({ lat: 10.5, lon: 20.5, northDeg: 90 });
  expect(await page.evaluate(() => (window as unknown as { __geoAsks: number }).__geoAsks)).toBe(1);
});

test('a failed address search says so clearly', async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'one screen is enough');
  await linkedHome(page, { site: null });
  await page.route('https://nominatim.openstreetmap.org/**', (r) => r.fulfill({ status: 503, body: 'busy', headers: { 'access-control-allow-origin': '*' } }));
  await openHome(page);
  await goToSun(page, false);
  const section = page.getByRole('region', { name: 'Where is your home?' });
  await section.getByLabel('Type your home’s address').fill('Nowhere Lane 1');
  await section.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(section.getByRole('alert')).toContainText('isn’t answering right now');
});

test('a saved home stands there in words: the map server is asked only after Show the map', async ({ page }, info) => {
  const api = await linkedHome(page, { site: { lat: 45.1235, lon: 7.6543, northDeg: 90 } });
  await openHome(page);
  await goToSun(page, isPhone(info));
  const section = page.getByRole('region', { name: 'Where is your home?' });
  const show = section.getByRole('button', { name: 'Show the map' });
  await expect(show).toBeVisible();
  expect((await show.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  await expect(section.getByText('The map comes from OpenStreetMap.')).toBeVisible();
  await expect(section.locator('.home-map')).toHaveCount(0);
  expect(api.tiles).toBe(0);
  await section.screenshot({ path: `${SHOTS}/location-${info.project.name}-asks.png`, animations: 'disabled' });
  await show.click();
  await expect(section.locator('.home-pin')).toBeVisible();
  await expect.poll(() => api.tiles).toBeGreaterThan(0);
  await expect(show).toHaveCount(0);
});
