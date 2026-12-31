import { homeUp, isPhone, settled, SHOTS, storeReady, watchErrors } from './helpers';
import { expect, test, type Page } from './test';

/** Candle and fire (docs/LIVE-SUN.md "Moving light"): from a room and as a scene, seen in the 3D home, and gone again. */
const effects = (page: Page) => page.evaluate(() => {
  const h = window.__lumenStore!.get().home!, ids = h.rooms.find((r) => r.name === 'Living room')!.lightIds;
  return [...new Set(h.lights.filter((l) => ids.includes(l.id) && l.on && l.effect && l.effect.name !== 'no_effect').map((l) => l.effect!.name))];
});

test('a room plays a candle and a fire, its name carries a flame, and None stops it', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto('/?demo=1');
  await homeUp(page);
  await storeReady(page);
  await settled(page);
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  const sheet = page.locator('.room-sheet');
  await sheet.getByRole('button', { name: 'Candle, fire and more' }).click();
  const tiles = page.getByRole('group', { name: 'Moving light' });
  for (const name of ['Candle', 'Fireplace', 'None']) {
    const box = (await tiles.getByRole('button', { name, exact: true }).boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
  }
  await tiles.getByRole('button', { name: 'Candle', exact: true }).click();
  await expect.poll(() => effects(page)).toEqual(['candle']);
  await expect(tiles.getByRole('button', { name: 'Candle', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: `${SHOTS}/moving-room-${info.project.name}.png` });
  await tiles.getByRole('button', { name: 'Fireplace', exact: true }).click();
  // Two lamps of the demo's living room can only be a candle: they play one beside it.
  await expect.poll(async () => (await effects(page)).sort()).toEqual(['candle', 'fire']);
  await expect(tiles.getByRole('button', { name: 'Fireplace', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.evaluate(() => window.__lumenStore!.setFocusRoom(null));
  await expect(page.locator('.room-tag', { hasText: 'Living room' }).locator('.tag-fire')).toHaveCount(1);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${SHOTS}/moving-home-${info.project.name}.png` });

  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  // A lamp that is off stays off when the others stop.
  await page.evaluate(() => { const s = window.__lumenStore!, h = s.get().home!; s.toggleLight(h.rooms.find((r) => r.name === 'Living room')!.lightIds[0]!); });
  await expect.poll(() => page.evaluate(() => { const h = window.__lumenStore!.get().home!, ids = h.rooms.find((r) => r.name === 'Living room')!.lightIds; return h.lights.find((l) => l.id === ids[0])!.on; })).toBe(false);
  await sheet.getByRole('button', { name: 'Candle, fire and more' }).click();
  await tiles.getByRole('button', { name: 'None', exact: true }).click();
  await expect.poll(() => effects(page)).toEqual([]);
  expect(await page.evaluate(() => { const h = window.__lumenStore!.get().home!, ids = h.rooms.find((r) => r.name === 'Living room')!.lightIds; return h.lights.find((l) => l.id === ids[0])!.on; })).toBe(false);
  await page.evaluate(() => window.__lumenStore!.setFocusRoom(null));
  await expect(page.locator('.tag-fire')).toHaveCount(0);
  // Nothing plays: the picture stands still again and nothing is drawn.
  await settled(page);
  expect(errors).toEqual([]);
});

test('Fireplace is one of the scenes on Home, and the lamps really move', async ({ page }, info) => {
  await page.goto('/?demo=1');
  await homeUp(page);
  await storeReady(page);
  if (isPhone(info)) await page.locator('.calm-scene').click();
  await page.getByRole('navigation', { name: 'Scenes' }).getByRole('button', { name: /^Fireplace/ }).click();
  await expect.poll(() => effects(page)).toEqual(['fire']);
});
