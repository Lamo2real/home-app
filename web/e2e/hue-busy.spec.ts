import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { HomeLayout, HomeState, Light } from '../../shared/contract';

/** Hue busy (Hue's cloud answered 429): never a dead end (CONTRACT.md §2 `stale`, §7 hue_rate_limited). */
const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const LAYOUT: HomeLayout = { ...structuredClone(SAMPLE), placeholder: false, version: 3 };

function home(extra: Partial<HomeState> = {}): HomeState {
  const lights: Light[] = LAYOUT.fixtures.filter((f) => f.hueLightId).map((f) => ({
    id: f.hueLightId!, name: f.hueLightId!.replace(/^demo-/, ''), archetype: 'classic_bulb', roomId: f.roomId,
    on: false, brightness: 0, mirek: 366, xy: null, colorMode: 'ct',
    supports: { dimming: true, ct: true, color: false }, mirekRange: [153, 500], reachable: true,
  }));
  return {
    source: 'hue', bridge: { id: 'b', name: 'Hue Bridge' },
    rooms: LAYOUT.rooms.map((r) => ({ id: r.id, name: r.name, archetype: r.archetype, lightIds: lights.filter((l) => l.roomId === r.id).map((l) => l.id), groupedLightId: `g-${r.id}` })),
    lights, hueScenes: [], fetchedAt: new Date().toISOString(), ...extra,
  };
}

/** Signed in and linked; `/api/home` answers what `onHome` says (its call number counts from 1). */
async function signedIn(page: Page, onHome: (n: number) => { status: number; json: unknown }) {
  const calls: number[] = [];
  await page.addInitScript(() => {
    if (!localStorage.getItem('lumen.auth')) localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'ref', email: 'me@example.com' }));
  });
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-amz-target,x-amz-user-agent', 'access-control-allow-methods': 'POST' };
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ headers: cors, json: { AuthenticationResult: { AccessToken: 'acc', ExpiresIn: 3600, IdToken: 'x.e30.y', RefreshToken: 'ref' } } });
  });
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue: { linked: true, clientConfigured: true, bridgeId: 'b', linkedAt: '2026-11-02T10:00:00Z' } } }));
  await page.route('**/api/home', (r) => { calls.push(Date.now()); return r.fulfill(onHome(calls.length)); });
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/layout', (r) => r.fulfill({ json: LAYOUT }));
  await page.route('**/api/sky', (r) => r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } }));
  return calls;
}

/** The home loaded: the app is past every splash screen. */
const ready = (page: Page) => expect.poll(() => page.evaluate(() => window.__lumenStore?.get().status), { timeout: 10_000 }).toBe('ready');

const BUSY = { status: 503, json: { error: { code: 'hue_rate_limited', message: 'Hue is busy. Try again in a moment.' } } };

test('Hue busy on the first load: a calm wait that gets into the home by itself', async ({ page }) => {
  const calls = await signedIn(page, (n) => (n === 1 ? BUSY : { status: 200, json: home() }));
  await page.goto('/settings/lights');
  await expect(page.getByRole('heading', { name: 'Hue is busy' })).toBeVisible();
  await expect(page.getByText('Trying again by itself…')).toBeVisible();
  const again = page.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  const box = (await again.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(48);
  await expect(page.getByText("Can't reach your home right now")).toHaveCount(0);
  // No button pressed: about 3 s later it tries again and goes straight into the home.
  await ready(page);
  await expect(page.getByRole('heading', { name: 'Hue is busy' })).toHaveCount(0);
  expect(calls.length).toBeGreaterThanOrEqual(2);
  expect(calls[1]! - calls[0]!).toBeGreaterThanOrEqual(2500);
});

test('a stale snapshot keeps the home on screen with a quiet note', async ({ page }) => {
  await signedIn(page, () => ({ status: 200, json: home({ stale: true, staleSince: new Date().toISOString(), retryInSeconds: 30 }) }));
  await page.goto('/settings/lights');
  await ready(page);
  const note = page.getByRole('status').filter({ hasText: 'Hue is busy. Lights may be a few seconds behind.' });
  await expect(note).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0); // not an alarm
});

test('a busy poll after load keeps the home and shows the note, which goes once Hue answers', async ({ page }) => {
  let busy = false;
  await signedIn(page, () => (busy ? BUSY : { status: 200, json: home() }));
  await page.goto('/settings/lights');
  await ready(page);
  busy = true;
  await page.evaluate(() => window.__lumenStore!.refresh());
  const note = page.getByText('Hue is busy. Lights may be a few seconds behind.');
  await expect(note).toBeVisible();
  await ready(page);
  busy = false;
  await page.evaluate(() => window.__lumenStore!.refresh());
  await expect(note).toHaveCount(0);
});
