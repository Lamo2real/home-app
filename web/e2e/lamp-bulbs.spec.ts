/** One lamp with several bulbs (docs/HUE.md "One lamp, several bulbs"): put together, changed as one, taken apart. Demo home only. */
import { settled, storeReady, watchErrors } from './helpers';
import { expect, test, type Page } from './test';

const panel = (page: Page) => page.getByRole('dialog', { name: /controls$/ });
const key = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true });
const bright = (page: Page) => page.evaluate(() => {
  const lights = window.__lumenStore!.get().home!.lights;
  return ['demo-living-arc', 'demo-living-reading'].map((id) => lights.find((l) => l.id === id)!.brightness);
});
/** The bulbs beside the first one, in the lamp the arc lamp's light sits in. */
const beside = (page: Page) => page.evaluate(() => window.__lumenStore!.get().layout.fixtures.find((f) => f.hueLightId === 'demo-living-arc')!.bulbs ?? []);

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('two bulbs in one lamp change together, and come apart again', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/?demo=1');
  await storeReady(page);
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await expect(page.getByRole('region', { name: 'Living room lights' })).toBeVisible();
  await settled(page);
  await page.locator('.hotspot[aria-label^="Arc lamp,"]').click();

  await key(page, 'Bulbs in this lamp').click();
  const others = panel(page).getByRole('group', { name: 'Is another bulb in the same lamp?' });
  await others.getByRole('button', { name: 'Reading lamp' }).click();
  await expect.poll(() => beside(page)).toEqual(['demo-living-reading']);
  await key(page, 'Back').click();
  await expect(panel(page).getByText('2 bulbs in this lamp. They change together.')).toBeVisible();

  await key(page, 'Bright 70 %').click();
  await expect.poll(() => bright(page)).toEqual([70, 70]);

  await key(page, 'Bulbs in this lamp').click();
  await key(page, 'Take Reading lamp out').click();
  await expect.poll(() => beside(page)).toEqual([]);
  await key(page, 'Back').click();
  await expect(panel(page).getByText('They change together.')).toHaveCount(0);
  expect(errors).toEqual([]);
});
