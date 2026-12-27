/**
 * My lights (docs/HUE.md "Finding new lamps", "When connecting fails"): finding a new lamp with the demo's pretend
 * bridge, what a not yet connected home sees, and each error from Philips. Nothing here reaches real Hue or AWS.
 */
import { isPhone, SHOTS, signedIn } from './helpers';
import { expect, test, type Page } from './test';

/** Every visible control of the screen shorter than a finger needs. */
const small = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.set-screen :is(button, input, summary)')]
  .filter((e) => e.offsetHeight > 0 && e.offsetHeight < 48 && getComputedStyle(e).visibility !== 'hidden')
  .map((e) => `${e.tagName} "${e.textContent!.trim() || e.getAttribute('aria-label')}" ${e.offsetHeight}px`));
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
/** Phones are looked at 390 by 844, the size the screens were drawn for. */
const sized = async (page: Page, phone: boolean) => { if (phone) await page.setViewportSize({ width: 390, height: 844 }); };

test('find new lamps: one press, a wait, the lamp, and its room', async ({ page }, info) => {
  const phone = isPhone(info);
  await sized(page, phone);
  await page.goto('/settings/lights?demo=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  // The lamps are there by name, on a phone too.
  if (phone) await expect(page.locator('.lamps-now-room li .light-row-name').filter({ hasText: 'Arc lamp' })).toBeVisible();
  const find = page.getByRole('button', { name: 'Find new lamps' });
  await expect(find).toBeInViewport({ ratio: 1 });
  expect(await small(page)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/find-lamps-1-${info.project.name}.png` });

  await find.click();
  await expect(page.getByText('Searching…')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/find-lamps-2-${info.project.name}.png` });
  const found = page.locator('.find-found');
  await expect(found).toContainText('Which room is it in?', { timeout: 30_000 });
  await expect(find).toBeVisible({ timeout: 30_000 });
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await found.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/find-lamps-3-${info.project.name}.png` });

  await found.getByRole('button', { name: 'Office' }).click();
  await expect(found).toContainText('It is in Office.');
  await page.screenshot({ path: `${SHOTS}/find-lamps-4-${info.project.name}.png` });

  // A second search turns up nothing more: the lamp stays listed, once.
  await find.click();
  await expect(page.getByText('Searching…')).toBeVisible();
  await expect(find).toBeVisible({ timeout: 30_000 });
  await expect(found.locator('li')).toHaveCount(1);
});

test('nothing found: what to try, and the code on the lamp', async ({ page }, info) => {
  await sized(page, isPhone(info));
  await signedIn(page, { hue: { linked: true, clientConfigured: true } });
  const asked: string[] = [];
  const home = { source: 'hue', bridge: { id: 'b', name: 'Hue Bridge' }, rooms: [], lights: [], hueScenes: [], fetchedAt: new Date().toISOString(), stale: false };
  await page.route('**/api/home', (r) => r.fulfill({ json: home }));
  await page.route('**/api/layout', (r) => (r.request().method() === 'PUT'
    ? r.fulfill({ json: { ...JSON.parse(r.request().postData()!), version: 1 } })
    : r.fulfill({ status: 404, json: { error: { code: 'no_layout', message: 'x' } } })));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/hue/search', (r) => {
    if (r.request().method() === 'POST') asked.push(r.request().postData() ?? '');
    return r.fulfill({ json: r.request().method() === 'POST' ? { ok: true } : { active: false } });
  });
  await page.goto('/settings/lights');
  const find = page.getByRole('button', { name: 'Find new lamps' });
  await find.click();
  await expect(page.getByText('No new lamp yet.')).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Still nothing? Type the 6-letter code on the lamp.').fill('1a2bo4');
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/find-lamps-nothing-${info.project.name}.png`, fullPage: true });
  await page.locator('.settings-page').evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await page.screenshot({ path: `${SHOTS}/find-lamps-code-${info.project.name}.png` });
  await page.getByRole('button', { name: 'Search with this code' }).click();
  await expect(page.getByText('Searching…')).toBeVisible();
  await expect.poll(() => asked).toEqual(['{}', '{"code":"1A2B04"}']);
});

test('not connected: one question and one button, and each error on the screen without scrolling', async ({ page }, info) => {
  await sized(page, isPhone(info));
  await signedIn(page, { hue: { linked: false, clientConfigured: true } });
  await page.route('**/api/**', (r) => (r.request().url().includes('/api/me') ? r.fallback() : r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'x' } } })));
  await page.goto('/settings/lights');
  await expect(page.getByText('Do you have the Hue Bridge, the small white box?')).toBeVisible();
  const connect = page.locator('.set-screen').getByRole('button', { name: 'Connect my lights' });
  await expect(connect).toBeInViewport({ ratio: 1 });
  expect(await small(page)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/find-lamps-unlinked-${info.project.name}.png` });
  await page.getByText('Help me', { exact: true }).click();
  await expect(page.locator('.set-screen .steps li')).toHaveCount(4);
  await page.screenshot({ path: `${SHOTS}/find-lamps-help-${info.project.name}.png` });

  for (const reason of ['link_button_failed', 'access_denied', 'invalid_state', 'token_exchange_failed', 'client_not_configured', 'authorization_failed']) {
    await page.goto(`/settings?hue=error&reason=${reason}`);
    const alert = page.locator('.set-screen [role="alert"]');
    await expect(alert, reason).toBeInViewport({ ratio: 1 });
    await expect(connect, reason).toBeInViewport({ ratio: 1 });
    expect(await small(page), reason).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/find-lamps-error-${reason}-${info.project.name}.png` });
  }
});
