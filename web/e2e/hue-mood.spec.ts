/**
 * Tell me a mood in the browser (docs/MOOD.md), in demo mode, where the idea is a fixed sample: the taps from Home,
 * the size of every key, and that nothing changes until Try it or Keep it.
 */
import { expect, test, type Page } from './test';
import { goTo, isPhone, settled, SHOTS, storeReady, watchErrors } from './helpers';

const box = (page: Page) => page.getByRole('region', { name: 'Tell me a mood' });
const lamps = (page: Page) => page.evaluate(() => window.__lumenStore!.get().home!.lights.map((l) => [l.id, l.on, l.brightness, l.mirek] as const));

/** Every key and field of the box is at least 48 x 48, and the page does not scroll sideways. */
async function sized(page: Page) {
  for (const el of await box(page).locator('button, input').all()) {
    const b = (await el.boundingBox())!;
    expect(Math.round(b.width), `${await el.textContent()} width`).toBeGreaterThanOrEqual(48);
    expect(Math.round(b.height), `${await el.textContent()} height`).toBeGreaterThanOrEqual(48);
  }
  expect(await page.evaluate(() => [...document.querySelectorAll('.page, .mood, .mood-plate')].every((e) => e.scrollWidth <= e.clientWidth + 1))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('from Home, an idea is on the lamps in three taps', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto('/?demo=1');
  await storeReady(page);

  await goTo(page, 'Scenes', isPhone(info)); // tap 1
  await expect(box(page)).toBeVisible();
  await sized(page);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-mood-ask.png` });
  const before = await lamps(page);

  await box(page).getByRole('button', { name: 'Cosy' }).click(); // tap 2
  await expect(box(page).getByText('Thinking…')).toBeVisible();
  const tryIt = box(page).getByRole('button', { name: 'Try it' });
  await expect(tryIt).toBeVisible({ timeout: 15_000 });
  expect(await lamps(page)).toEqual(before);
  await sized(page);
  await tryIt.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-mood-idea.png` });

  await tryIt.click(); // tap 3
  await expect.poll(async () => (await lamps(page)).every(([, on, brightness]) => on && Math.round(brightness) === 35)).toBe(true);
  await settled(page);
  expect(errors).toEqual([]);
});

test('typed words for one room: Try it changes that room alone, Keep it puts it in Your scenes', async ({ page }, info) => {
  await page.goto('/scenes?demo=1');
  await storeReady(page);
  const room = await page.evaluate(() => window.__lumenStore!.get().home!.rooms[0]!);
  await page.getByRole('group', { name: 'Apply scenes to' }).getByRole('button', { name: room.name }).click();

  const field = box(page).getByRole('textbox', { name: 'Tell me a mood' });
  await field.fill('cosy for a film');
  await field.press('Enter');
  await expect(box(page).getByText(`Warm evening · ${room.name}`)).toBeVisible({ timeout: 15_000 });
  const before = await lamps(page);
  await box(page).getByRole('button', { name: 'Try it' }).click();
  await expect.poll(async () => (await lamps(page)).filter(([id]) => room.lightIds.includes(id)).every(([, on, b]) => on && Math.round(b) === 35)).toBe(true);
  expect((await lamps(page)).filter(([id]) => !room.lightIds.includes(id))).toEqual(before.filter(([id]) => !room.lightIds.includes(id)));

  await box(page).getByRole('button', { name: 'Keep it' }).click();
  await expect(box(page).getByText('Kept. Find it in Your scenes.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your scenes' }).getByText('Warm evening')).toBeVisible();
  await box(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-mood-kept.png` });
});
