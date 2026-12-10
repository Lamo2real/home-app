import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import type { HomeLayout, HomeState, Light } from '../../shared/contract';

/** Settings for everyone (docs/INSTALL-AND-SETTINGS.md §2). Screenshots for review in web/review. */
const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const ROWS = [
  { id: 'lights', name: 'My lights' },
  { id: 'home', name: 'My home' },
  { id: 'sun', name: 'Sun and weather' },
  { id: 'app', name: 'Get the app' },
  { id: 'me', name: 'Me' },
  { id: 'help', name: 'Help' },
] as const;

const isPhone = (name: string) => name.startsWith('iphone');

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

type Api = { unlinks: number; cognito: string[] };

/** A signed-in home, Cognito and the API stubbed at the network; linked to a bridge unless told otherwise. */
async function signedIn(page: Page, opts: { linked?: boolean } = {}): Promise<Api> {
  const linked = opts.linked ?? true;
  const layout: HomeLayout = { ...structuredClone(SAMPLE), placeholder: false, version: 3, site: { lat: 59.3293, lon: 18.0686, northDeg: 180 } };
  const api: Api = { unlinks: 0, cognito: [] };
  await page.addInitScript(() => {
    if (!localStorage.getItem('lumen.auth')) localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'ref', email: 'me@example.com' }));
  });
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-amz-target,x-amz-user-agent', 'access-control-allow-methods': 'POST' };
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    api.cognito.push(route.request().headers()['x-amz-target']!.split('.').pop()!);
    return route.fulfill({ headers: cors, json: { AuthenticationResult: { AccessToken: 'acc', ExpiresIn: 3600, IdToken: 'x.e30.y', RefreshToken: 'ref' } } });
  });
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue: { linked, clientConfigured: true, ...(linked ? { bridgeId: 'b', linkedAt: '2026-11-02T10:00:00Z' } : {}) } } }));
  await page.route('**/api/home', (r) => (linked
    ? r.fulfill({ json: homeFor(layout) })
    : r.fulfill({ status: 409, json: { error: { code: 'hue_not_linked', message: 'Connect your Hue Bridge first.' } } })));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/layout', (r) => r.fulfill({ json: layout }));
  await page.route('**/api/sky', (r) => r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } }));
  await page.route('**/api/hue/link', (r) => { api.unlinks++; return r.fulfill({ status: 204, body: '' }); });
  return api;
}

const list = (page: Page) => page.getByRole('navigation', { name: 'Settings' });
const row = (page: Page, name: string) => list(page).getByRole('button', { name: new RegExp(`^${name}`) });
const back = (page: Page) => page.getByRole('button', { name: 'Back to Settings' });
const title = (page: Page, name: string) => page.locator('#set-screen-h', { hasText: new RegExp(`^${name}$`) });
const dialog = (page: Page) => page.getByRole('alertdialog');

/** Every visible control in Settings (and an open dialog) shorter than it should be. */
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const els = [
      ...document.querySelectorAll('.settings-page :is(button, select, input, summary, a[href], textarea)'),
      ...document.querySelectorAll('.confirm :is(button, a[href])'),
    ];
    return els.flatMap((e) => {
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return [];
      const need = e.classList.contains('set-row-btn') ? 56 : 48;
      // Layout height, so an opening animation's scale doesn't count.
      const h = (e as HTMLElement).offsetHeight;
      return h + 0.5 < need ? [`${e.tagName.toLowerCase()} "${(e.textContent ?? '').trim() || e.getAttribute('aria-label')}" ${h}px < ${need}`] : [];
    });
  });
}

async function noOverflow(page: Page, what: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, what).toBeLessThanOrEqual(0);
}

test('every row opens its screen, and the back button returns to the list', async ({ page }, info) => {
  const phone = isPhone(info.project.name);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/settings?demo=1');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(list(page).getByRole('button')).toHaveCount(6);
  expect(await smallTargets(page)).toEqual([]);

  for (const { id, name } of ROWS) {
    await row(page, name).click();
    await expect(page).toHaveURL(new RegExp(`/settings/${id}$`));
    await expect(title(page, name)).toBeVisible();
    await expect(title(page, name)).toHaveJSProperty('tagName', phone ? 'H1' : 'H2');
    await expect(back(page)).toBeVisible();
    if (phone) {
      // Phone: list → screen. The list is gone; the Settings tab stays lit.
      await expect(list(page)).toHaveCount(0);
      await expect(page.locator('nav.tabbar .tab[aria-current="page"]')).toHaveText(/Settings/);
    } else {
      // Desktop: the list stays on the left, this row marked.
      await expect(list(page)).toBeVisible();
      await expect(row(page, name)).toHaveAttribute('aria-current', 'page');
      const l = (await list(page).boundingBox())!;
      const s = (await page.locator('.set-screen').boundingBox())!;
      expect(s.x).toBeGreaterThan(l.x + l.width - 1);
      await expect(page.locator('aside.sidebar .nav-item[aria-current="page"]')).toHaveText(/Settings/);
    }
    expect(await smallTargets(page), name).toEqual([]);
    await noOverflow(page, name);
    await back(page).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(list(page)).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('screenshots and target sizes with a connected home', async ({ page }, info) => {
  await signedIn(page);
  await page.goto('/settings');
  await expect(row(page, 'My lights')).toContainText('Connected · ');
  await expect(row(page, 'Sun and weather')).toContainText('Stockholm area · north set');
  await expect(row(page, 'Me')).toContainText('me@example.com');
  await page.screenshot({ path: `${SHOTS}/settings-${info.project.name}-home.png` });

  for (const { id, name } of ROWS) {
    await row(page, name).click();
    await expect(title(page, name)).toBeVisible();
    if (id === 'lights') {
      await expect(page.locator('.set-screen')).toContainText('Your lights are connected');
      await page.locator('.set-more > summary').click();
    }
    if (id === 'home') await expect(page.getByRole('combobox').first()).toBeVisible();
    expect(await smallTargets(page), name).toEqual([]);
    await noOverflow(page, name);
    if (id === 'lights' || id === 'sun' || id === 'help') {
      await page.locator('.settings-page').evaluate((el) => el.scrollTo(0, 0));
      await page.screenshot({ path: `${SHOTS}/settings-${info.project.name}-${id}.png` });
    }
    await back(page).click();
  }
});

test('disconnecting asks first; Cancel is the default and Escape or the backdrop cancel', async ({ page }) => {
  const api = await signedIn(page);
  await page.goto('/settings/lights');
  await expect(page.locator('.set-screen')).toContainText('Your lights are connected');
  await page.getByText('More', { exact: true }).click();
  const ask = page.getByRole('button', { name: 'Disconnect my lights…' });

  // Escape. Opened from the keyboard, so focus has somewhere to go back to (Safari doesn't focus a tapped button).
  await ask.focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText('Disconnect your lights?');
  await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  const yes = dialog(page).getByRole('button', { name: 'Yes, disconnect my lights' });
  // The pointer is still where "More" was clicked, which can be over this button: move it off, so the
  // colour read is the resting red, not the hover red mid-transition.
  await page.mouse.move(1, 1);
  await expect(yes).toHaveCSS('background-color', 'rgb(184, 67, 44)');
  expect(await smallTargets(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(ask).toBeFocused();

  // Enter on the default button is Cancel.
  await ask.click();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toHaveCount(0);

  // Tapping outside.
  await ask.click();
  await page.mouse.click(5, 5);
  await expect(dialog(page)).toHaveCount(0);
  expect(api.unlinks).toBe(0);

  // Only the red button disconnects.
  await ask.click();
  await dialog(page).getByRole('button', { name: 'Yes, disconnect my lights' }).click();
  await expect.poll(() => api.unlinks).toBe(1);
});

test('signing out asks first, and Cancel is the default', async ({ page }) => {
  const api = await signedIn(page);
  await page.goto('/settings/me');
  await expect(page.locator('.set-screen')).toContainText('me@example.com');
  await page.getByRole('button', { name: 'Sign out…' }).click();
  await expect(dialog(page)).toContainText('Sign out of Lumen?');
  await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/me$/);
  expect(api.cognito).not.toContain('RevokeToken');

  await page.getByRole('button', { name: 'Sign out…' }).click();
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(api.cognito).not.toContain('RevokeToken');

  await page.getByRole('button', { name: 'Sign out…' }).click();
  await dialog(page).getByRole('button', { name: 'Yes, sign me out' }).click();
  await expect.poll(() => api.cognito).toContain('RevokeToken');
  await expect(page).toHaveURL(/\/$/);
});

test('deep links open the right screen, with the Settings tab lit', async ({ page }, info) => {
  for (const { id, name } of ROWS) {
    await page.goto(`/settings/${id}?demo=1`);
    await expect(title(page, name)).toBeVisible();
    const tab = isPhone(info.project.name) ? page.locator('nav.tabbar .tab[aria-current="page"]') : page.locator('aside.sidebar .nav-item[aria-current="page"]');
    await expect(tab).toHaveText(/Settings/);
  }
  // A mistyped screen shows the list rather than nothing.
  await page.goto('/settings/nope?demo=1');
  await expect(list(page)).toBeVisible();
});

test('back from Philips lands on My lights', async ({ page }) => {
  await signedIn(page);
  await page.goto('/settings?hue=linked');
  await expect(title(page, 'My lights')).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/lights$/);
  await expect(page.locator('.set-screen')).toContainText('Your lights are connected');
});

test('a failed return from Philips says what to do next', async ({ page }) => {
  await signedIn(page, { linked: false });
  await page.goto('/settings?hue=error&reason=invalid_state');
  await expect(page).toHaveURL(/\/settings\/lights\?hue=error&reason=invalid_state$/);
  await expect(page.getByRole('alert')).toContainText('That took too long. Press Connect my lights again.');
  await expect(page.getByRole('alert')).not.toContainText('unplug');
  await expect(page.getByRole('button', { name: 'Connect my lights' })).toBeEnabled();
});

test('the browser’s back and forward move between the list and a screen', async ({ page }, info) => {
  await page.goto('/settings?demo=1');
  await row(page, 'Sun and weather').click();
  await expect(title(page, 'Sun and weather')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\?demo=1$|\/settings$/);
  await expect(list(page)).toBeVisible();
  // The phone shows the list alone; a computer opens the first row (My lights) beside it.
  if (isPhone(info.project.name)) await expect(page.locator('#set-screen-h')).toHaveCount(0);
  else await expect(page.locator('#set-screen-h')).toHaveText('My lights');
  await page.goForward();
  await expect(page).toHaveURL(/\/settings\/sun$/);
  await expect(title(page, 'Sun and weather')).toBeVisible();
});

test('keyboard only: into each screen, back, and on to the next row', async ({ page, browserName }) => {
  // WebKit skips buttons on Tab unless asked (as Safari does): Alt+Tab is its "every control" Tab.
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  const shiftTab = browserName === 'webkit' ? 'Alt+Shift+Tab' : 'Shift+Tab';
  await page.goto('/settings?demo=1');
  await expect(list(page)).toBeVisible();
  const first = row(page, 'My lights');
  for (let i = 0; i < 80 && !(await first.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press(tab);
  await expect(first).toBeFocused();
  // Focus is plain to see.
  expect(await first.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');

  for (const [i, { id, name }] of ROWS.entries()) {
    await expect(row(page, name)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/settings/${id}$`));
    await expect(title(page, name)).toBeFocused();
    await page.keyboard.press(shiftTab);
    await expect(back(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/settings$/);
    await expect(row(page, name)).toBeFocused();
    if (i < ROWS.length - 1) await page.keyboard.press(tab);
  }
});
