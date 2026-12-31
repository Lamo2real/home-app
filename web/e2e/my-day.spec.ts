import { expect, test, type Page } from './test';
import { isPhone, recordSounds, SHOTS, sounds, TAP } from './helpers';

/** Settings → My day (docs/DAYLIGHT.md "My day"), in the demo: no sign-in, no API, no Hue. */

test.use({ locale: 'en-GB', timezoneId: 'Europe/Stockholm' });

const knob = (page: Page, name: string) => page.getByRole('slider', { name, exact: true });
const cycle = (page: Page) => page.evaluate(async () => (await window.__lumenStore!.provider.getDaylight()).settings.cycle);

async function open(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-13T19:00:00Z'));
  await page.goto('/settings/day?demo=1');
  await expect(page.locator('.day-circle')).toBeVisible();
}

/** Where an hour stands on the ring: midnight at the bottom, round like a clock. */
async function onRing(page: Page, hour: number): Promise<[number, number]> {
  const b = (await page.locator('.day-circle').boundingBox())!, a = (hour / 24) * 2 * Math.PI, r = (158 / 400) * b.width;
  return [b.x + b.width / 2 - r * Math.sin(a), b.y + b.height / 2 + r * Math.cos(a)];
}

test('the circle: a time dragged round is saved when it is let go, and waits at its limit', async ({ page }, info) => {
  await open(page);
  await expect(page.locator('.day-middle')).toHaveText(/^20:00Evening70 %, warm white$/);
  await page.screenshot({ path: `${SHOTS}/my-day-${info.project.name}.png` });
  const night = knob(page, 'Night starts');
  await night.scrollIntoViewIfNeeded();
  await page.mouse.move(...await onRing(page, 22.5));
  await page.mouse.down();
  await page.mouse.move(...await onRing(page, 21), { steps: 6 });
  await expect(night).toHaveAttribute('aria-valuetext', '21:00');
  await expect(page.locator('.day-middle')).toHaveText('21:00Night starts');
  expect(await cycle(page)).toBeFalsy();
  await page.mouse.up();
  await expect.poll(async () => (await cycle(page))?.nightAt).toBe('21:00');

  await page.mouse.move(...await onRing(page, 21));
  await page.mouse.down();
  for (const h of [18, 15, 12, 9]) await page.mouse.move(...await onRing(page, h), { steps: 4 });
  await expect(night).toHaveAttribute('aria-valuetext', '10:30');
  await page.mouse.up();
});

test('strong and warm for a part, one lamp alone, and an off time that goes away again', async ({ page }) => {
  await recordSounds(page);
  await open(page);
  await page.getByRole('group', { name: 'Which part of the day?' }).getByRole('button', { name: /^Night/ }).click();
  await page.waitForTimeout(300);
  expect((await sounds(page)).filter((f) => f === TAP)).toHaveLength(1); // one press, one sound
  const strong = page.getByRole('slider', { name: 'How strong' });
  await strong.focus();
  await page.keyboard.press('ArrowRight');
  await strong.blur();
  await expect.poll(async () => (await cycle(page))?.parts.night.brightness).toBe(11);

  await page.getByRole('button', { name: /^For all lamps/ }).click();
  await page.getByRole('group', { name: 'For which lamp?' }).getByRole('button', { name: 'Arc lamp' }).click();
  await strong.focus();
  await page.keyboard.press('ArrowRight');
  await strong.blur();
  await expect(page.getByText('Own light: Night')).toBeVisible();
  await page.getByRole('button', { name: 'Same as the others' }).click();
  await expect.poll(async () => (await cycle(page))?.lamps).toBeUndefined();

  const off = page.getByRole('switch', { name: /Turn lamps off by themselves/ });
  await expect(off).toHaveAttribute('aria-checked', 'false');
  await off.click();
  await expect(off).toContainText('At 23:00 the lamps go off.');
  await expect(knob(page, 'Lamps go off')).toBeVisible();
  await page.getByRole('button', { name: '23:00, type a time' }).click();
  for (const d of ['2', '2', '4', '5']) await page.keyboard.press(d);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await cycle(page))?.offAt).toBe('22:45');
  await off.click();
  await expect.poll(async () => (await cycle(page))?.offAt).toBeNull();
  await expect(knob(page, 'Lamps go off')).toHaveCount(0);

  await page.getByRole('button', { name: 'Start over with Lumen’s day' }).click();
  await expect.poll(() => cycle(page)).toBeFalsy();
  await page.getByRole('button', { name: 'Get my day back' }).click();
  await expect.poll(async () => (await cycle(page))?.parts.night.brightness).toBe(11);
});

test('fits every window, big targets, one arrow; and the ways there', async ({ page }, info) => {
  await open(page);
  await page.getByRole('switch', { name: /Turn lamps off by themselves/ }).click();
  await page.getByRole('button', { name: /^For all lamps/ }).click();
  const check = () => page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('.my-day :is(button, input, [role="slider"])')].filter((e) => e.offsetWidth > 0);
    return {
      over: document.documentElement.scrollWidth - window.innerWidth,
      circle: document.querySelector('.day-circle')!.getBoundingClientRect().width,
      small: all.filter((e) => e.offsetHeight < 48 || e.offsetWidth < 48).map((e) => e.className),
      arrows: [...new Set(all.map((e) => getComputedStyle(e).cursor))],
    };
  });
  const ok = (r: Awaited<ReturnType<typeof check>>) => { expect(r).toMatchObject({ small: [], arrows: ['default'] }); expect(r.over).toBeLessThanOrEqual(0); expect(r.circle).toBeLessThanOrEqual(421); };
  ok(await check());
  if (isPhone(info)) {
    await page.setViewportSize({ width: 320, height: 640 });
    // The tab bar's highlight glides to its new place first.
    await expect.poll(async () => (await check()).over).toBeLessThanOrEqual(0);
    ok(await check());
  }

  await page.goto('/settings/sun?demo=1');
  await page.getByRole('region', { name: 'Automatic lamps' }).getByRole('button', { name: /^My day/ }).click();
  await expect(page).toHaveURL(/\/settings\/day/);
  await page.getByRole('button', { name: 'Turn on Automatic' }).click();
  await expect(page.locator('.day-say')).toHaveCount(0);
});
