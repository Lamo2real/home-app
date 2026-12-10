import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import type { HomeLayout, HomeState, Light, Site, SkyResponse } from '../../shared/contract';

/** Screenshots of Live, for review (docs/LIVE-SUN.md). */
const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
/** Stockholm, living room windows (plan top) facing south. */
const SITE: Site = { lat: 59.3293, lon: 18.0686, northDeg: 180 };

const CLEAR: SkyResponse = { cloudCover: 4, directRadiation: 655, diffuseRadiation: 105, isDay: true, condition: 'clear', fetchedAt: '2026-06-21T10:55:00Z', stale: false };
const OVERCAST: SkyResponse = { cloudCover: 100, directRadiation: 6, diffuseRadiation: 160, isDay: true, condition: 'overcast', fetchedAt: '2026-06-21T10:55:00Z', stale: false };
const NIGHT: SkyResponse = { cloudCover: 30, directRadiation: 0, diffuseRadiation: 0, isDay: false, condition: 'partly_cloudy', fetchedAt: '2026-12-10T20:55:00Z', stale: false };

const MIDDAY = new Date('2026-06-21T11:00:00Z'); // 13:00 in Stockholm, sun ~53° high in the south
const NIGHT_TIME = new Date('2026-12-10T21:00:00Z'); // 22:00 in Stockholm

test.use({ locale: 'en-GB', timezoneId: 'Europe/Stockholm' });

function homeFor(layout: HomeLayout): HomeState {
  const lights: Light[] = layout.fixtures.filter((f) => f.hueLightId).map((f) => ({
    id: f.hueLightId!, name: f.hueLightId!.replace(/^demo-/, ''), archetype: 'classic_bulb', roomId: f.roomId,
    on: false, brightness: 0, mirek: 366, xy: null, colorMode: 'ct',
    supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 500], reachable: true,
  }));
  return {
    source: 'hue', bridge: { id: 'b', name: 'Hue Bridge' },
    rooms: layout.rooms.map((r) => ({ id: r.id, name: r.name, archetype: r.archetype, lightIds: lights.filter((l) => l.roomId === r.id).map((l) => l.id), groupedLightId: `g-${r.id}` })),
    lights, hueScenes: [], fetchedAt: new Date().toISOString(),
  };
}

type Api = { layout: HomeLayout; puts: HomeLayout[]; skyCalls: number; sky: SkyResponse | 'no_site' | 'down' };

/**
 * A signed-in, linked home: Cognito and the API stubbed at the network. The API keeps the layout it
 * is given, and answers `/api/sky` with `api.sky` (409 without a site, like the real one).
 */
async function linkedHome(page: Page, opts: { site?: Site | null; sky?: Api['sky'] } = {}): Promise<Api> {
  const layout: HomeLayout = { ...structuredClone(SAMPLE), placeholder: false, version: 3 };
  if (opts.site) layout.site = { ...opts.site };
  const api: Api = { layout, puts: [], skyCalls: 0, sky: opts.sky ?? CLEAR };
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
  await page.route('**/api/layout', async (r) => {
    if (r.request().method() === 'PUT') {
      const body = r.request().postDataJSON() as HomeLayout;
      api.puts.push(body);
      api.layout = { ...body, version: body.version + 1 };
    }
    return r.fulfill({ json: api.layout });
  });
  await page.route('**/api/sky', (r) => {
    api.skyCalls++;
    if (!api.layout.site) return r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'Set the home’s location first.' } } });
    if (api.sky === 'down') return r.fulfill({ status: 502, json: { error: { code: 'sky_unavailable', message: 'Weather unavailable.' } } });
    if (api.sky === 'no_site') return r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } });
    return r.fulfill({ json: api.sky });
  });
  return api;
}

const isPhone = (name: string) => name.startsWith('iphone');
/** The time-of-day pill on Home (docs/TIME-AND-LOCATION.md §1). */
const timePill = (page: Page) => page.getByRole('button', { name: /^Time of day:/ });
type Choice = 'Now' | 'Sunrise' | 'Afternoon' | 'Sunset' | 'Blue hour' | 'Night';
/** Opens the time-of-day menu and picks a row. */
async function choose(page: Page, name: Choice) {
  await timePill(page).click();
  await page.getByRole('listbox', { name: 'Time of day in the model' }).getByRole('option', { name: new RegExp(`^${name}`) }).click();
}
/** The pill shows this choice. */
const expectChoice = (page: Page, name: Choice) =>
  expect(timePill(page)).toHaveAccessibleName(name === 'Now' ? 'Time of day: Now, the real sun and weather' : `Time of day: ${name}`);
const readout = (page: Page) => page.locator('.sky-chip .sky-summary');

async function openHome(page: Page) {
  await page.goto('/');
  await expect(timePill(page)).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
}

async function goTo(page: Page, name: 'Home' | 'Plan' | 'Settings', phone: boolean) {
  await (phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav')).getByRole('button', { name }).click();
}

/** Settings → Sun and weather, where the home's location is set. */
async function goToSun(page: Page, phone: boolean) {
  await goTo(page, 'Settings', phone);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /Sun and weather/ }).click();
  await expect(page.getByRole('heading', { name: 'Sun and weather' })).toBeVisible();
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/409|Conflict/.test(m.text())) errors.push(m.text()); });
  return errors;
}

/**
 * Waits until the engine draws nothing more for `quietMs`: rendering is on demand, so a frame count
 * that stops rising means the camera has landed (the phone's fly-in runs longest) and the sky is in.
 */
async function engineSettled(page: Page, quietMs = 600) {
  let last = -1;
  let since = Date.now();
  await expect.poll(async () => {
    const f = await page.evaluate(() => window.__lumen!.frames());
    if (f !== last) { last = f; since = Date.now(); }
    return Date.now() - since;
  }, { timeout: 20_000, intervals: [100] }).toBeGreaterThanOrEqual(quietMs);
}

/** Waits until the engine has drawn the Live sky and the view is still. */
async function liveDrawn(page: Page) {
  await expect.poll(() => page.evaluate(() => window.__lumen?.house?.skyMode)).toBe('live');
  await engineSettled(page);
}

/**
 * Mean brightness (0..255) of a small patch of the 3D view next to a room's tag, from a screenshot
 * (the WebGL canvas cannot be read back). Hotspots and tags are hidden so only the model is measured.
 */
async function floorBrightness(page: Page, room: string): Promise<number> {
  const tag = page.locator('.room-tag', { hasText: room });
  const b = (await tag.boundingBox())!;
  await page.addStyleTag({ content: '.room-tag, .hotspot { visibility: hidden !important; }' });
  const png = await page.screenshot({ clip: { x: b.x + b.width / 2 - 20, y: b.y + b.height + 14, width: 40, height: 40 }, animations: 'disabled' });
  await page.evaluate(() => document.querySelectorAll('style').forEach((el) => { if (el.textContent?.includes('.room-tag, .hotspot')) el.remove(); }));
  return page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, img.width, img.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;
    return sum / (d.length / 4);
  }, png.toString('base64'));
}

/** A review screenshot with CSS animations finished (cards and segments shown as they rest). */
const shot = (page: Page, path: string, fullPage = false) => page.screenshot({ path, fullPage, animations: 'disabled' });

for (const scene of [
  { name: 'midday-clear', at: MIDDAY, sky: CLEAR, text: /^Sunny · sun 5\d° high in the south(-east|-west)? · 655 W\/m²$/, sun: 'direct' },
  { name: 'midday-overcast', at: MIDDAY, sky: OVERCAST, text: /^Overcast · no direct sun$/, sun: 'up' },
  { name: 'night', at: NIGHT_TIME, sky: NIGHT, text: /^Sun below the horizon · set 14:\d\d \/ rises 08:\d\d$/, sun: 'down' },
] as const) {
  test(`Live readout and light: ${scene.name}`, async ({ page }, info) => {
    const errors = watchErrors(page);
    await page.clock.setFixedTime(scene.at);
    const api = await linkedHome(page, { site: SITE, sky: scene.sky });
    await openHome(page);
    await expectChoice(page, 'Now');
    await expect(readout(page)).toHaveText(scene.text);
    await expect(page.locator('.sky-chip')).toHaveAttribute('data-sun', scene.sun);
    expect(api.skyCalls).toBeGreaterThanOrEqual(1);
    await liveDrawn(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, `${SHOTS}/live-${info.project.name}-${scene.name}.png`);
    // (The phone shows no room tags to measure next to.)
    if (scene.name === 'midday-clear' && !isPhone(info.project.name)) {
      // The walls and roof block the sun: the bedroom (windows north and east, sun in the south)
      // stays in shade, clearly darker than under the fixed Afternoon mood, which has no roof and
      // sun on every floor. Without the shadow stand-ins Live lit it like Afternoon (ratio ~1).
      const shaded = await floorBrightness(page, 'Bedroom');
      await choose(page, 'Afternoon');
      await expect.poll(() => page.evaluate(() => window.__lumen?.house?.skyMode)).toBe('preset');
      await engineSettled(page);
      const open = await floorBrightness(page, 'Bedroom');
      expect(shaded, `bedroom floor: live ${shaded.toFixed(1)} vs afternoon ${open.toFixed(1)}`).toBeLessThan(open * 0.9);
      await choose(page, 'Now');
      await liveDrawn(page);
    }

    // The card: sunrise, sunset, cloud, direct and diffuse light, when the weather was updated.
    await page.locator('.sky-chip').click();
    const card = page.getByRole('dialog', { name: 'Live sky' });
    await expect(card).toBeVisible();
    await expect(card.getByText('Cloud cover')).toBeVisible();
    await expect(card).toContainText(`${scene.sky.cloudCover} %`);
    await expect(card).toContainText(`${scene.sky.directRadiation} W/m²`);
    await expect(card).toContainText(`${scene.sky.diffuseRadiation} W/m²`);
    await expect(card).toContainText(/Sunrise\s*0\d:\d\d/);
    await expect(card).toContainText(/Weather updated\s*\d\d:\d\d/);
    if (scene.name === 'midday-clear') await shot(page, `${SHOTS}/live-${info.project.name}-card.png`);
    await page.keyboard.press('Escape');
    await expect(card).toBeHidden();
    expect(errors).toEqual([]);
  });
}

test('the weather service down: the last reading stays, and the readout says so', async ({ page }) => {
  await page.clock.setFixedTime(MIDDAY);
  await linkedHome(page, { site: SITE, sky: { ...CLEAR, stale: true } });
  await openHome(page);
  await expect(readout(page)).toHaveText(/^Sunny · sun/);
  await page.locator('.sky-chip').click();
  await expect(page.getByRole('dialog', { name: 'Live sky' })).toContainText('isn’t answering');
});

test('Live is the default once the home has a location, and the choice is remembered', async ({ page }, info) => {
  const phone = isPhone(info.project.name);
  await page.clock.setFixedTime(MIDDAY);
  const api = await linkedHome(page, { site: null });
  await openHome(page);
  // No location: a fixed mood shows, Live is not on.
  await expect(timePill(page)).not.toHaveAccessibleName(/Now/);
  expect(await page.evaluate(() => window.__lumen?.house?.skyMode)).toBe('preset');

  // Now without a location: its row says so, and picking it goes to where the home is set.
  await timePill(page).click();
  await expect(page.getByRole('option', { name: /^Now/ })).toContainText('Set where your home is');
  await page.getByRole('option', { name: /^Now/ }).click();
  await expect(page).toHaveURL(/\/settings\/sun$/);
  await expect(page.getByRole('heading', { name: 'Sun and weather' })).toBeVisible();

  // Back on Home: one line pointing to Settings.
  await goTo(page, 'Home', phone);
  const prompt = page.getByRole('status').filter({ hasText: 'Live needs to know where the home is.' });
  await expect(prompt).toBeVisible();
  await expectChoice(page, 'Now');
  await engineSettled(page);
  await shot(page, `${SHOTS}/live-${info.project.name}-no-location.png`);

  // A location arrives (another device): Live runs.
  api.layout = { ...api.layout, site: { ...SITE }, version: api.layout.version + 1 };
  await page.evaluate(() => localStorage.removeItem('lumen.sky'));
  await openHome(page);
  await expectChoice(page, 'Now');
  await expect(readout(page)).toHaveText(/^Sunny · sun/);

  // A fixed mood picked is remembered on this device...
  await choose(page, 'Night');
  await expect(readout(page)).toHaveCount(0);
  await openHome(page);
  await expectChoice(page, 'Night');
  // ...and so is Live.
  await choose(page, 'Now');
  await expect(readout(page)).toBeVisible();
  await openHome(page);
  await expectChoice(page, 'Now');
  expect(await page.evaluate(() => localStorage.getItem('lumen.sky'))).toBe('live');
});

test('Settings: the location from this device, only when asked for', async ({ page, context }, info) => {
  const phone = isPhone(info.project.name);
  await page.clock.setFixedTime(MIDDAY);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 59.329323, longitude: 18.068581, accuracy: 25 });
  const api = await linkedHome(page, { site: null });
  await page.addInitScript(() => {
    // Count every request for the position: none may happen before the owner taps.
    const g = navigator.geolocation;
    const w = window as unknown as { __geoAsks: number };
    w.__geoAsks = 0;
    const get = g.getCurrentPosition.bind(g);
    g.getCurrentPosition = (...a: Parameters<Geolocation['getCurrentPosition']>) => { w.__geoAsks++; return get(...a); };
  });
  await openHome(page);
  await goToSun(page, phone);
  const section = page.getByRole('region', { name: 'Where is your home?' });
  await expect(section).toContainText('Not set yet');
  expect(await page.evaluate(() => (window as unknown as { __geoAsks: number }).__geoAsks)).toBe(0);

  await section.getByRole('button', { name: /I’m at home right now — use this (phone|computer)’s location/ }).click();
  await section.getByText('Or type the two numbers').click();
  await expect(section.getByLabel('Latitude')).toHaveValue('59.3293');
  await expect(section.getByLabel('Longitude')).toHaveValue('18.0686');
  // The two number fields are as round as the Save location button beside them (R3, 12 px).
  for (const el of [section.getByLabel('Latitude'), section.getByLabel('Longitude'), section.getByRole('button', { name: 'Save location' })]) {
    expect(await el.evaluate((e) => getComputedStyle(e).borderTopLeftRadius)).toBe('12px');
  }
  await expect(section).toContainText('59.3293, 18.0686');
  await expect(section.getByRole('status')).toContainText('Found you');
  await expect.poll(() => api.puts.at(-1)?.site).toEqual({ lat: 59.3293, lon: 18.0686, northDeg: 0 });
  await shot(page, `${SHOTS}/live-${info.project.name}-settings-location.png`, true);

  // Typed by hand: checked, and kept to 4 decimals.
  await section.getByLabel('Latitude').fill('95');
  await section.getByRole('button', { name: 'Save location' }).click();
  await expect(section.getByText('The first number must be between -90 and 90.')).toBeVisible();
  await section.getByLabel('Latitude').fill('57,70887');
  await section.getByLabel('Longitude').fill('11.97456');
  await section.getByRole('button', { name: 'Save location' }).click();
  await expect.poll(() => api.puts.at(-1)?.site).toEqual({ lat: 57.7089, lon: 11.9746, northDeg: 0 });

  // Home: Live is on (never chosen otherwise) and asks the API for the weather there.
  await goTo(page, 'Home', phone);
  await expectChoice(page, 'Now');
  await expect(readout(page)).toHaveText(/^Sunny · sun/);
  await expect.poll(() => api.skyCalls).toBeGreaterThanOrEqual(1);
});

test('Settings: location access refused says what to do instead', async ({ page }, info) => {
  await linkedHome(page, { site: null });
  await page.addInitScript(() => {
    const deny: Geolocation['getCurrentPosition'] = (_ok, fail) => {
      setTimeout(() => fail?.({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError), 10);
    };
    Object.defineProperty(navigator.geolocation, 'getCurrentPosition', { value: deny });
  });
  await openHome(page);
  await goToSun(page, isPhone(info.project.name));
  await page.getByRole('button', { name: /I’m at home right now/ }).click();
  await expect(page.getByRole('alert')).toContainText('Lumen isn’t allowed to see where you are');
});

test('Plan: north typed or dragged on the compass is saved and survives a reload', async ({ page }, info) => {
  const phone = isPhone(info.project.name);
  await page.clock.setFixedTime(MIDDAY);
  const api = await linkedHome(page, { site: { ...SITE, northDeg: 0 } });
  await openHome(page);
  await goTo(page, 'Plan', phone);
  const compass = page.getByRole('slider', { name: 'North' });
  await expect(compass).toHaveAttribute('aria-valuenow', '0');

  if (phone) await page.getByRole('button', { name: 'Expand the inspector' }).click();
  const field = page.getByLabel('North', { exact: true }).and(page.locator('input'));
  await field.fill('200');
  await field.press('Enter');
  await expect.poll(() => api.puts.at(-1)?.site?.northDeg).toBe(200);
  // On the phone the open sheet covers the compass: close it first.
  if (phone) await page.getByRole('button', { name: 'Collapse the inspector' }).click();
  await expect(compass).toHaveAttribute('aria-valuenow', '200');

  // Drag the needle to point right: north is 90° clockwise from the top of the plan.
  const box = (await compass.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + (phone ? 5 + 27 : 6 + 32); // the dial's centre (the readout sits below it)
  await page.mouse.move(cx, cy - 20);
  await page.mouse.down();
  await page.mouse.move(cx + 14, cy - 14, { steps: 3 });
  await page.mouse.move(cx + 24, cy + 1, { steps: 3 });
  await page.mouse.up();
  await expect(compass).toHaveAttribute('aria-valuenow', '90');
  await expect.poll(() => api.puts.at(-1)?.site?.northDeg).toBe(90);
  await shot(page, `${SHOTS}/live-${info.project.name}-plan-north.png`);

  // One drag is one undo step.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(compass).toHaveAttribute('aria-valuenow', '200');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(compass).toHaveAttribute('aria-valuenow', '90');
  await expect.poll(() => api.puts.at(-1)?.site?.northDeg).toBe(90);

  await page.reload();
  await expect(page.getByRole('slider', { name: 'North' })).toHaveAttribute('aria-valuenow', '90');
});
