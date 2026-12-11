import { expect, test } from '@playwright/test';

// The 3D home made plain (docs/LAYOUT-EDITOR.md "Easy editing"): buttons say what they do, a lamp's
// sheet leads to where the lamp is, and nothing sits on top of that sheet.

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1&nudge=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
});

test('the top bar buttons have words, and the home name opens the lights settings', async ({ page }) => {
  await expect(page.getByRole('button', { name: 'Arrange lamps and furniture' })).toContainText('Move');
  await expect(page.getByRole('button', { name: 'Show the whole home' })).toContainText('Whole home');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.locator('.topbar .chip.status').click();
  await expect(page).toHaveURL(/\/settings\/lights$/);
});

test('a lamp’s sheet: the welcome card steps aside, and "Change where it is" opens the lamp on the Plan', async ({ page }) => {
  const card = page.getByTestId('welcome');
  await expect(card).toBeVisible();
  const f = await page.evaluate(() => window.__lumenStore!.get().layout.fixtures.find((x) => x.hueLightId)!);
  await page.evaluate((id) => window.__lumenStore!.select({ kind: 'light', id }), f.hueLightId!);
  const sheet = page.getByRole('dialog', { name: /controls$/ });
  await expect(sheet).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(sheet).toContainText(`${Math.round(f.position[1] * 100)} cm above the floor`);
  await sheet.getByRole('button', { name: 'Change where it is' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  expect(await page.evaluate(() => window.__lumenStore!.get().planSelection)).toEqual({ type: 'fixture', id: f.id });
});

test('with every lamp off, the scene bar shows All off as the one that is on', async ({ page }) => {
  await page.getByRole('button', { name: 'All off' }).click();
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().home!.lights.every((l) => !l.on)), { timeout: 15_000 }).toBe(true);
  await expect(page.getByRole('navigation', { name: 'Scenes' }).getByRole('button', { name: 'All off' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('navigation', { name: 'Scenes' }).locator('[aria-pressed="true"]')).toHaveCount(1);
});
