/**
 * Switches and sensors (docs/DEVICES.md), in the demo: two taps from Home, the rows, one's sheet, a software update and
 * adding a switch. Every key is 48 px or more, nothing is wider than the screen, and nothing is drawn at rest.
 */
import { drawnAtRest, isPhone, openHome, settled, SHOTS, tabs, watchErrors } from './helpers';
import { expect, test, type Page } from './test';

/** Every visible control of the screen or of the sheet that is smaller than a finger needs. */
const small = (page: Page, box: string) => page.evaluate((within) => [...document.querySelectorAll<HTMLElement>(`${within} :is(button, input, summary)`)]
  .filter((e) => e.offsetHeight > 0 && (e.offsetHeight < 48 || e.offsetWidth < 48) && getComputedStyle(e).visibility !== 'hidden')
  .map((e) => `${e.tagName} "${e.textContent!.trim() || e.getAttribute('aria-label')}" ${e.offsetWidth}x${e.offsetHeight}px`), box);
const sideways = (page: Page, box = 'html') => page.evaluate((within) => {
  const e = document.querySelector(within)!;
  return e.scrollWidth - e.clientWidth;
}, box);

test('switches and sensors: two taps from Home, and everything about one', async ({ page }, info) => {
  const phone = isPhone(info);
  const errors = watchErrors(page);
  await openHome(page);

  // Tap 1 and tap 2.
  await tabs(page, phone).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /^Switches and sensors/ }).click();
  const screen = page.locator('.set-screen');
  const rows = screen.locator('.device-row');
  await expect(rows.first()).toBeVisible();
  await expect(rows.filter({ hasText: 'Hall dimmer' })).toContainText('Battery is fine');
  await expect(rows.filter({ hasText: 'Bathroom sensor' })).toContainText('Not answering');
  expect(await small(page, '.set-screen')).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/hue-devices-1-${info.project.name}.png` });

  // Each row says it can be pressed, with the sign the Settings rows have.
  await expect(rows.locator('.device-open .set-row-go')).toHaveCount(await rows.count());

  await screen.getByRole('button', { name: 'Sensors', exact: true }).click();
  await expect(rows).toHaveCount(2);
  const hall = screen.getByRole('switch', { name: 'Hall sensor on' });
  await expect(hall).toBeChecked();
  await hall.click();
  await expect(hall).not.toBeChecked();
  await expect(hall).toBeEnabled();
  await screen.getByRole('button', { name: 'All', exact: true }).click();

  const sheet = page.locator('.device-sheet');
  await rows.filter({ hasText: 'Hall sensor' }).locator('.device-open').click();
  await expect(sheet).toContainText('How easily it notices?');
  await expect(sheet).toContainText('Which lamps it switches, and when, is set in the Hue app.');
  await sheet.getByRole('button', { name: 'A lot' }).click();
  await expect(sheet.getByRole('button', { name: 'A lot' })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByLabel('Name').fill('Stairs sensor');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('heading', { name: 'Stairs sensor' })).toBeVisible();
  await sheet.getByText('About it').click();
  expect(await small(page, '.device-sheet')).toEqual([]);
  expect(await sideways(page, '.device-sheet')).toBeLessThanOrEqual(0);
  // A tall sheet starts on the screen, not above it.
  expect((await sheet.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/hue-devices-2-sensor-${info.project.name}.png`, animations: 'disabled' });

  await sheet.getByRole('button', { name: 'Remove' }).click();
  const asking = page.getByRole('alertdialog');
  await expect(asking).toContainText('Remove Stairs sensor?');
  await page.screenshot({ path: `${SHOTS}/hue-devices-3-remove-${info.project.name}.png`, animations: 'disabled' });
  await asking.getByRole('button', { name: 'Keep it' }).click();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);

  await rows.filter({ hasText: 'Sofa dial' }).locator('.device-open').click();
  await expect(sheet).toContainText('4 buttons. Choose what they do in the Hue app.');
  await expect(sheet).toContainText('Battery is low');
  await page.screenshot({ path: `${SHOTS}/hue-devices-4-switch-${info.project.name}.png`, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);

  await rows.filter({ hasText: 'Demo bridge' }).locator('.device-open').click();
  await sheet.getByRole('button', { name: 'Update' }).click();
  await asking.getByRole('button', { name: 'Yes, update it' }).click();
  await expect(sheet).toContainText('Updating now. Keep it switched on.');
  await page.screenshot({ path: `${SHOTS}/hue-devices-5-updating-${info.project.name}.png`, animations: 'disabled' });
  await expect(sheet).toContainText('Up to date.', { timeout: 30_000 });
  await sheet.getByRole('button', { name: 'Close' }).click();

  await screen.getByRole('button', { name: 'Add a switch or sensor' }).click();
  await expect(screen.getByText('Searching…')).toBeVisible();
  const found = screen.locator('.find-found');
  await expect(found).toContainText('New dimmer switch', { timeout: 30_000 });
  await expect(screen.getByRole('button', { name: 'Add a switch or sensor' })).toBeVisible({ timeout: 30_000 });
  expect(await small(page, '.set-screen')).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await found.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/hue-devices-6-found-${info.project.name}.png` });
  await found.getByRole('button', { name: 'Name it' }).click();
  await expect(sheet.getByLabel('Name')).toHaveValue('New dimmer switch');
  await sheet.getByRole('button', { name: 'Close' }).click();

  await settled(page);
  expect(await drawnAtRest(page, 1000)).toBe(0);
  expect(errors).toEqual([]);
});

for (const [sky, light] of [['afternoon', 'day'], ['night', 'night']] as const) {
  test(`with less motion the sheet does not move, and it reads by ${light}`, async ({ page }, info) => {
    await page.addInitScript((pref) => localStorage.setItem('lumen.sky', pref), sky);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/settings/devices?demo=1');
    await expect(page.locator('html')).toHaveAttribute('data-light', light);
    await page.locator('.device-row').filter({ hasText: 'Bathroom sensor' }).locator('.device-open').click();
    const sheet = page.locator('.device-sheet');
    await expect(sheet).toContainText('Not answering. Check its battery, and keep it near the Hue Bridge.');
    expect(await sheet.evaluate((e) => [getComputedStyle(e).animationName, getComputedStyle(e.parentElement!).animationName])).toEqual(['none', 'none']);
    await page.screenshot({ path: `${SHOTS}/hue-devices-7-${light}-${info.project.name}.png` });
  });
}
