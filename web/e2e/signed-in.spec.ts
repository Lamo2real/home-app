/** A signed-in home with a fake API (docs/LOOK.md "Pages"): failures, odd names and empty rooms a customer can meet. */
import type { HomeLayout, HomeState, Light } from '../../shared/contract';
import demo from '../src/engine/demo-layout.json' with { type: 'json' };
import { homeFor, isPhone, signedIn, watchErrors } from './helpers';
import { expect, test, type Page } from './test';

const fail = (status: number, code: string, message = 'Something broke.') => ({ status, json: { error: { code, message } } });
const LONG_WORD = 'Wohnzimmerschrankbeleuchtungsunterstellraum';

/** The API of a linked home with `extra` empty Hue rooms; what is saved is taken. */
async function api(page: Page, change: (h: HomeState) => void = () => {}) {
  await signedIn(page);
  const layout = structuredClone(demo) as unknown as HomeLayout;
  layout.placeholder = false;
  const home = homeFor(layout);
  change(home);
  await page.route('**/api/layout', (r) => r.fulfill({ json: r.request().method() === 'PUT' ? r.request().postDataJSON() : layout }));
  await page.route('**/api/home', (r) => r.fulfill({ json: home }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('.page')).toBeVisible();
}

test('a scene that could not be saved says so on the card itself', async ({ page }) => {
  await api(page);
  await page.route('**/api/scenes/**', (r) => r.fulfill(fail(500, 'internal_error')));
  await open(page, '/scenes');
  await page.getByRole('button', { name: 'New scene' }).click();
  const card = page.getByRole('dialog', { name: 'New scene' });
  await card.getByLabel('Name', { exact: true }).fill('Film night');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card.getByRole('alert')).toHaveText('Lumen isn’t answering right now. Try again in a moment.');
  await expect(card.getByRole('alert')).toBeInViewport();
});

test('when the home can’t be reached, there is still a way to sign out', async ({ page }) => {
  await api(page);
  await page.route('**/api/home', (r) => r.fulfill(fail(502, 'hue_unavailable')));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Can\'t reach your home right now' })).toBeVisible();
  const key = page.getByRole('button', { name: 'Sign out…' });
  expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  await key.click();
  // Signing out gives the session up at Cognito (the page then starts again; this stub signs straight back in).
  const revoked = page.waitForRequest((r) => !!r.headers()['x-amz-target']?.endsWith('.RevokeToken'));
  await page.getByRole('button', { name: 'Yes, sign me out' }).click();
  await revoked;
});

test('a fault on a scene card is gone once that card is, also after Delete', async ({ page }) => {
  await api(page);
  const film = { id: 'c1', name: 'Film night', rooms: {}, default: { on: true, brightness: 40, mirek: 366 } };
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [film] } }));
  await page.route('**/api/scenes/**', (r) => (r.request().method() === 'DELETE' ? r.fulfill({ json: {} }) : r.fulfill(fail(500, 'internal_error'))));
  await open(page, '/scenes');
  await page.getByRole('button', { name: 'More for Film night' }).click();
  await page.getByRole('dialog', { name: 'Film night' }).getByRole('button', { name: 'Change', exact: true }).click();
  const card = page.getByRole('dialog', { name: /Film night|scene/i }).first();
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(card.getByRole('alert')).toBeVisible();
  await card.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'New scene' }).click();
  await expect(page.getByRole('dialog', { name: 'New scene' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'New scene' }).getByRole('alert')).toHaveCount(0);
});

test('while Hue is busy there is still a way to sign out', async ({ page }) => {
  await api(page);
  await page.route('**/api/home', (r) => r.fulfill(fail(429, 'hue_busy')));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Hue is busy' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out…' }).click();
  await expect(page.getByRole('button', { name: 'Yes, sign me out' })).toBeVisible();
});

test('a Hue room with no lamps has no switch that does nothing', async ({ page }) => {
  await api(page, (h) => h.rooms.push({ id: 'attic', name: 'Attic', archetype: 'other', lightIds: [], groupedLightId: 'g-attic' }));
  await open(page, '/rooms');
  const attic = page.locator('.room-panel').filter({ hasText: 'Attic' });
  await expect(attic).toContainText('No lamps yet');
  await expect(attic.getByRole('switch')).toHaveCount(0);
  await expect(attic.getByRole('slider')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Attic' })).toHaveCount(0);
});

test('with many rooms the side list scrolls under its heading, not over it', async ({ page }, info) => {
  test.skip(isPhone(info), 'a phone has no side list');
  await api(page, (h) => { for (let i = 0; i < 20; i++) h.rooms.push({ id: `r${i}`, name: `Room ${i}`, archetype: 'other', lightIds: [], groupedLightId: `g${i}` }); });
  await open(page, '/rooms');
  const list = page.locator('.side-list');
  await list.evaluate((el) => { el.scrollTop = 400; });
  const title = (await page.locator('.side-title').boundingBox())!;
  // Where the list cuts its rows off: under the heading's words.
  expect((await list.boundingBox())!.y).toBeGreaterThanOrEqual(title.y + title.height - 4.5);
});

test('My home says there are no rooms instead of empty choices', async ({ page }) => {
  await api(page, (h) => { h.rooms = []; });
  await open(page, '/settings/home');
  await expect(page.getByText('There are no rooms yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New room' })).toBeVisible();
  await expect(page.getByRole('combobox')).toHaveCount(0);
});

test('a room with one very long word stays on its card in Scenes', async ({ page }) => {
  await api(page, (h) => {
    h.rooms[0]!.name = LONG_WORD;
    h.hueScenes = [{ id: 's1', name: 'Relax', roomId: h.rooms[0]!.id }];
  });
  await open(page, '/scenes');
  const words = page.locator('.hue-card .scene-card-meta');
  await expect(words).toHaveText(LONG_WORD);
  const card = (await page.locator('.hue-card').boundingBox())!;
  const box = (await words.boundingBox())!;
  expect(await words.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
});

test('a window that is gone says so, also before any bridge is connected', async ({ page }) => {
  await api(page);
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue: { linked: false, clientConfigured: true } } }));
  await page.route('**/api/import/windows', (r) => r.fulfill({ json: { windows: [] } }));
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true }).or(page.getByRole('heading', { name: 'Getting started' })).first()).toBeVisible();
  await page.evaluate(() => { history.pushState(null, '', '/plan/window?id=gone'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.getByRole('alert')).toHaveText('Lumen can\'t find that window in your plan. Pick it again in the Plan.');
  expect(errors.filter((e) => !/404/.test(e))).toEqual([]);
});
