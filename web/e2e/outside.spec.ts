// Walking outside (docs/WALK.md "Outside"): from the Outside view, on the sample home's made-up street, and back. Here
// the processor draws the street, so it draws as few pictures as it can: Reduce Motion cuts the flights.

import { drawnAtRest, isPhone, settled, SHOTS } from './helpers';
import { expect, test, type Page } from './test';

test.describe.configure({ timeout: 240_000 });
// A quarter of the pixels: a street drawn by the processor at full density takes seconds a picture.
test.use({ deviceScaleFactor: 1 });

const spot = (page: Page) => page.evaluate(() => window.__lumen!.house!.walkSpot);
const rest = (page: Page) => settled(page, 1500, 120_000);

/** What else lies on the view that the box of `selector` covers or is covered by; empty when nothing does. */
const under = (page: Page, selector: string) => page.evaluate((sel) => {
  const key = document.querySelector(sel)!, k = key.getBoundingClientRect(), hits: string[] = [];
  for (const e of document.querySelectorAll('.stage button, .stage .chip, .stage .building-credit, .stage .sky-row, .stage .scenebar-wrap, .tabbar, .sidebar')) {
    if (e === key || key.contains(e) || e.contains(key)) continue;
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    if (!r.width || !r.height || s.visibility === 'hidden' || s.opacity === '0') continue;
    if (r.left < k.right - 0.5 && r.right > k.left + 0.5 && r.top < k.bottom - 0.5 && r.bottom > k.top + 0.5) hits.push(`${e.className}: ${e.textContent?.slice(0, 40)}`);
  }
  if (k.left < 0 || k.top < 0 || k.right > innerWidth || k.bottom > innerHeight) hits.push('off the screen');
  return hits;
}, selector);

test('walk outside: the key, out on the pavement, a few steps, still, and back', async ({ page }, info) => {
  const phone = isPhone(info), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => { localStorage.setItem('lumen.street', 'on'); localStorage.setItem('lumen.startView', 'building'); });
  await page.goto('/?demo=1');

  const out = page.getByRole('button', { name: 'Walk outside', exact: true });
  await expect(out).toBeVisible({ timeout: 120_000 });
  await rest(page);
  expect((await out.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  expect(await under(page, '.walk-out')).toEqual([]);
  expect(await out.evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  await page.screenshot({ path: `${SHOTS}/outside-key-${info.project.name}.png` });

  await out.click();
  await expect(page.locator('.walk-room')).toContainText('Outside');
  await expect.poll(async () => (await spot(page))?.outside).toBe(true);
  await rest(page);
  // No room's things out here.
  for (const gone of ['.walk-out', '.scenebar', '.walk-map', '.walk-mini']) await expect(page.locator(gone)).toHaveCount(0);
  await expect(page.locator('.building-credit')).toBeVisible();
  for (const key of ['.walk-leave', '.walk-set', ...(phone ? ['.walk-stick'] : [])]) expect(await under(page, key), key).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/outside-start-${info.project.name}.png` });

  // A few steps back from the door.
  const from = (await spot(page))!.pos;
  const gone = async () => { const to = (await spot(page))!.pos; return Math.hypot(to[0] - from[0], to[1] - from[1]); };
  if (phone) {
    const stick = page.locator('.walk-stick'), box = (await stick.boundingBox())!;
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2, at = { pointerId: 7, pointerType: 'touch', isPrimary: true };
    await stick.dispatchEvent('pointerdown', { ...at, clientX: cx, clientY: cy });
    await stick.dispatchEvent('pointermove', { ...at, clientX: cx, clientY: cy + box.height * 0.4 });
    await expect.poll(gone, { timeout: 60_000 }).toBeGreaterThan(0.5);
    await stick.dispatchEvent('pointerup', { ...at, clientX: cx, clientY: cy + box.height * 0.4 });
  } else {
    await page.keyboard.down('KeyS');
    await expect.poll(gone, { timeout: 60_000 }).toBeGreaterThan(0.5);
    await page.keyboard.up('KeyS');
  }
  await rest(page);
  expect(await drawnAtRest(page, 1000)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/outside-walked-${info.project.name}.png` });

  // By night, under the street lamps.
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('night'));
  await rest(page);
  await page.screenshot({ path: `${SHOTS}/outside-night-${info.project.name}.png` });

  await page.getByRole('button', { name: 'Leave and go back to the outside view' }).click();
  await expect.poll(() => spot(page)).toBeNull();
  expect(await page.evaluate(() => window.__lumen!.house!.view)).toBe('building');
  await expect(out).toBeFocused();
  await rest(page);
  await page.screenshot({ path: `${SHOTS}/outside-back-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test('walk outside: the install card stands over the key, not on it', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => { localStorage.setItem('lumen.street', 'on'); localStorage.setItem('lumen.startView', 'building'); });
  await page.goto('/?demo=1&nudge=1');
  const out = page.getByRole('button', { name: 'Walk outside', exact: true }), card = page.getByTestId('welcome');
  await expect(out).toBeVisible({ timeout: 120_000 });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => { const c = (await card.boundingBox())!, k = (await out.boundingBox())!; return c.y + c.height <= k.y + 0.5 || c.x >= k.x + k.width || c.x + c.width <= k.x; }).toBe(true);
  await page.screenshot({ path: `${SHOTS}/outside-card-${info.project.name}.png` });

  if (!isPhone(info)) return;

  // A short phone: no room for both, so the card keeps its own place and the key waits for it.
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(out).toBeHidden();
  const key = page.locator('.walk-out');
  await expect.poll(async () => { const c = (await card.boundingBox())!, k = (await key.boundingBox())!; return c.y + c.height > k.y; }).toBe(true);
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(out).toBeVisible();
});
