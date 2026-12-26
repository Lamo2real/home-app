import { expect, test, type Page } from './test';
import { isPhone, openPlan, SHOTS } from './helpers';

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

/** The room names and front door tags that the tip lies on. */
const under = (page: Page) => page.evaluate(() => {
  const t = document.querySelector('.plan-tip')!.getBoundingClientRect();
  return [...document.querySelectorAll('.pl-room-plate, .pl-front-plate')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.left < t.right && t.left < r.right && r.top < t.bottom && t.top < r.bottom;
  }).map((e) => e.parentElement!.textContent);
});

/** The tip lies on no name, its words are all there to read, Got it can be pressed, and it names no button that is not there. */
async function checkTip(page: Page, id: string, size: string) {
  const tip = page.locator('.plan-tip');
  await expect(tip, size).toHaveAttribute('data-tip', id);
  await expect.poll(() => under(page), { message: `names under the tip at ${size}` }).toEqual([]);
  await expect(tip.locator('span'), size).toBeInViewport({ ratio: 0.99 });
  const got = tip.getByRole('button', { name: 'Got it' });
  await expect(got, size).toBeInViewport({ ratio: 0.99 });
  expect((await got.boundingBox())!.height, `Got it at ${size}`).toBeGreaterThanOrEqual(48);
  await got.click({ trial: true }); // nothing lies on it
  // The words and the buttons settle together.
  await expect(async () => {
    const words = (await tip.locator('span').textContent())!;
    if (!words.includes('buttons next to it')) return;
    for (const [verb, key] of [['turn', 'Turn'], ['name', 'Name'], ['copy', 'Copy'], ['delete', 'Delete'], ['More', 'More']] as const) {
      if (words.includes(verb)) await expect(page.locator('.plan-selbar').getByRole('button', { name: key, exact: true }), `"${verb}" at ${size}`).toBeVisible({ timeout: 500 });
    }
  }).toPass();
}

test('the tip covers no room name or tag and names only what is on screen, at every size, in wide letters', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    localStorage.setItem('lumen.plan.hints', '[]');
    const put = () => {
      const s = document.createElement('style');
      s.textContent = ':root { --font: Verdana, \'DejaVu Sans\', sans-serif !important; --font-display: Verdana, \'DejaVu Sans\', sans-serif !important; }';
      document.head.append(s);
    };
    if (document.head) put(); else document.addEventListener('DOMContentLoaded', put);
  });
  for (const [width, height] of [[390, 844], [375, 667], [320, 568], [844, 390], [667, 375], [568, 320], [1024, 768], [1512, 982]] as const) {
    const size = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    await openPlan(page);
    await checkTip(page, 'plan', size);
    await page.screenshot({ path: `${SHOTS}/plan-tip-${size}.png` });
    await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'room', id: 'bedroom' }));
    await page.waitForTimeout(400); // the sheet comes up and the plan moves under it
    await checkTip(page, 'bar', `${size}, a room picked`);
    await page.screenshot({ path: `${SHOTS}/plan-tip-${size}-picked.png` });
    if (width < 768) {
      // Picking more puts the phone's sheet down again, with its head still saying what is picked.
      await page.getByRole('button', { name: 'Pick more', exact: true }).click();
      await expect(page.locator('.plan-panel'), size).toHaveAttribute('data-open', 'false');
      await checkTip(page, 'bar', `${size}, picking more`);
      await expect(page.locator('.plan-tip'), size).toContainText('here to see all you can do with it.');
      await page.screenshot({ path: `${SHOTS}/plan-tip-${size}-more.png` });
    }
    await page.keyboard.press('Control+a');
    await checkTip(page, 'many', `${size}, everything picked`);
    await page.locator('.plan-tip').getByRole('button', { name: 'Got it' }).click();
    await expect(page.locator('.plan-tip')).toHaveCount(0);
  }
});
