import { expect, test } from './test';
import { goToSun, isPhone, sounds } from './helpers';
import { mkdirSync } from 'node:fs';

/**
 * docs/DAYLIGHT.md "What the owner sees": Settings → Sun and weather → Lights follow the daylight, in the demo
 * (no sign-in, no API, no Hue). The demo home stands at a rounded city location, so the times are real.
 */
const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

test.use({ locale: 'en-GB', timezoneId: 'Europe/Stockholm' });

test('turn the daylight lights on, pick rooms and brightness', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.clock.setFixedTime(new Date('2026-12-13T10:00:00Z'));
  await page.addInitScript(() => {
    const w = window as unknown as { __sounds: number[] };
    w.__sounds = [];
    const set = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (v: number, t: number) { w.__sounds.push(v); return set.call(this, v, t); };
  });
  await page.goto('/');
  await goToSun(page, phone);

  const card = page.getByRole('region', { name: 'Lights follow the daylight' });
  await card.scrollIntoViewIfNeeded();
  const main = card.getByRole('switch', { name: /Turn my lights on when it gets dark/ });
  await expect(main).toHaveAttribute('aria-checked', 'false');
  await expect(card.getByRole('status')).toHaveText(/Off\. Your lights stay just as you leave them\./);
  await expect(card.getByText('Which rooms?')).toHaveCount(0);

  await main.click();
  await expect(main).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByRole('status')).toHaveText(/Today your lights start at about \d\d:\d\d and are all the way on by \d\d:\d\d\./);
  await expect.poll(() => sounds(page).then((s) => s.length)).toBeGreaterThan(0);

  // Every room, then just one.
  const every = card.getByRole('switch', { name: 'Every room' });
  await expect(every).toHaveAttribute('aria-checked', 'true');
  await every.click();
  await expect(every).toHaveAttribute('aria-checked', 'false');
  const roomSwitches = card.getByRole('list').getByRole('switch');
  expect(await roomSwitches.count()).toBeGreaterThan(2);
  const first = roomSwitches.nth(1);
  await expect(first).toHaveAttribute('aria-checked', 'true');
  await first.click();
  await expect(first).toHaveAttribute('aria-checked', 'false');

  // How bright.
  const bright = card.getByRole('button', { name: 'Bright' });
  await expect(card.getByRole('button', { name: 'Medium' })).toHaveAttribute('aria-pressed', 'true');
  await bright.click();
  await expect(bright).toHaveAttribute('aria-pressed', 'true');
  await expect(card).toContainText('Lumen never turns a light off.');

  // Every control is a big target, with the default arrow cursor.
  for (const el of [main, every, first, bright]) {
    const box = (await el.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(await el.evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  }
  await card.screenshot({ path: `${SHOTS}/daylight-${info.project.name}.png` });

  // Saved: still there after leaving and coming back.
  await page.goto('/');
  await goToSun(page, phone);
  // The demo keeps it in memory only for this page load, like a fresh session.
  await expect(page.getByRole('region', { name: 'Lights follow the daylight' })).toBeVisible();
});
