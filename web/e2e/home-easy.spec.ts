import { expect, test } from './test';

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

test('a tapped scene chip lights up at once, not when the lamps confirm', async ({ page }) => {
  const bar = page.getByRole('navigation', { name: 'Scenes' });
  for (const name of ['Reading', 'Work', 'All off']) {
    await bar.getByRole('button', { name }).click();
    // Well before the demo bridge confirms: the chip already shows, and it is the only one.
    await expect(bar.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true', { timeout: 300 });
    await expect(bar.locator('[aria-pressed="true"]')).toHaveCount(1);
  }
});

test('Move: the Done button in the note at the bottom keeps its full size and label', async ({ page }) => {
  await page.getByRole('button', { name: 'Arrange lamps and furniture' }).click();
  const done = page.getByRole('button', { name: 'Stop arranging' });
  await expect(done).toBeVisible();
  const m = await done.evaluate((b) => ({ w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height, sw: b.scrollWidth, cw: b.clientWidth }));
  expect(m.w).toBeGreaterThanOrEqual(48);
  expect(m.h).toBeGreaterThanOrEqual(44);
  expect(m.sw).toBeLessThanOrEqual(m.cw);
  await done.click();
  expect(await page.evaluate(() => window.__lumenStore!.get().editMode)).toBe(false);
});

test('Scenes page: the subtitle keeps a readable width, the save button wraps below it on a phone', async ({ page }) => {
  await page.goto('/scenes?demo=1');
  const sub = page.locator('.page-head .page-sub:not(.mode-now)');
  await expect(sub).toBeVisible();
  const b = (await sub.boundingBox())!;
  expect(b.width).toBeGreaterThanOrEqual(200);
  expect(b.height).toBeLessThan(60);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('/snap with no code asks for one instead of saying the code does not work', async ({ page }) => {
  await page.goto('/snap');
  await expect(page.getByRole('heading', { name: 'No code yet' })).toBeVisible();
  await expect(page.getByText('This code does not work')).toHaveCount(0);
});
