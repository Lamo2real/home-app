import { expect, test } from './test';
import { isPhone, openPlan } from './helpers';

// First-use tips (docs/LAYOUT-EDITOR.md "First-use tips"): one sentence the first time, then never again.

test('a new owner gets one tip at a time, in plain words, and never the same one twice', async ({ page }, info) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('tips-reset')) { localStorage.setItem('lumen.plan.hints', '[]'); sessionStorage.setItem('tips-reset', '1'); } });
  await openPlan(page);
  const tip = page.locator('.plan-tip');
  await expect(tip).toHaveAttribute('data-tip', 'plan');
  await expect(tip).toContainText(isPhone(info) ? 'Tap a thing' : 'Click a thing');

  // Picking something means they found out: the next tip is about the bar.
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-sofa' }));
  await expect(tip).toHaveAttribute('data-tip', 'bar');
  const got = tip.getByRole('button', { name: 'Got it' });
  expect((await got.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await got.click();
  await expect(tip).toHaveCount(0);

  // Seen stays seen on this device.
  await page.reload();
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-sofa' }));
  await page.waitForTimeout(300);
  await expect(tip).toHaveCount(0);
});
