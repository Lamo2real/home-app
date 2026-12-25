/**
 * Photographs of the person's own home on the room and scene cards (docs/LOOK.md "Photographs"), in demo mode and in
 * the small quick size: taken on the device while nothing else goes on, kept there, made again only when something in
 * them changes, and nothing is drawn once they are ready. Other specs leave them out (e2e/test.ts).
 */
import { expect, test, type Page } from './test';
import { drawnAtRest, isPhone, SHOTS, storeReady, watchErrors } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lumen.photos', 'quick'));
});
/** Software WebGL (GitHub's runners) takes them slowly. */
const LONG = process.env.CI ? 150_000 : 60_000;

const shown = (page: Page) => page.locator('.page .photo').evaluateAll((els) => els.map((e) => { const i = e.querySelector<HTMLImageElement>('img:last-of-type'); return i?.complete && i.naturalWidth ? { src: i.src, w: i.naturalWidth, h: i.naturalHeight } : null; }));
/** Waits until every card on the screen has its picture, for as long as new ones keep coming: a slow machine needs half a minute for a room. */
async function all(page: Page) {
  const missing = async () => (await shown(page)).filter((p) => !p).length;
  for (let left = Infinity; left > 0; left = await missing()) {
    const was = left;
    await expect.poll(missing, { timeout: LONG, intervals: [400] }).toBeLessThan(was);
  }
  return (await shown(page)).map((p) => p!);
}
/** The average colour and how much there is to see (the spread of brightness) of the first card's picture. */
const look = (page: Page, sel: string) => page.locator(sel).first().evaluate(async (e) => {
  const i = e.querySelector<HTMLImageElement>('img:last-of-type')!;
  const c = document.createElement('canvas');
  c.width = 48; c.height = 32;
  const g = c.getContext('2d')!;
  g.drawImage(i, 0, 0, 48, 32);
  const d = g.getImageData(0, 0, 48, 32).data;
  let r = 0, gr = 0, b = 0, sq = 0, n = 0;
  for (let k = 0; k < d.length; k += 4) { r += d[k]!; gr += d[k + 1]!; b += d[k + 2]!; const l = (d[k]! + d[k + 1]! + d[k + 2]!) / 3; sq += l * l; n++; }
  const mean = (r + gr + b) / 3 / n;
  return { r: r / n, b: b / n, mean, spread: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
});

test('Scenes: every card shows the home in that light, taken here, and then nothing is drawn', async ({ page }, info) => {
  test.setTimeout(LONG * 3);
  const errors = watchErrors(page), sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET' && !r.url().startsWith('blob:')) sent.push(r.url()); });
  await page.goto('/scenes?demo=1');
  await storeReady(page);
  const pics = await all(page);
  expect(pics.length).toBeGreaterThan(8);
  for (const p of pics) { expect(p.src).toMatch(/^blob:/); expect(p.w / p.h).toBeCloseTo(1.5, 2); }

  // A warm scene is warm, a cool one is not; a dim one is darker; each has something in it.
  const card = (name: string) => `.scene-card:has(.scene-card-name:text-is("${name}")) .photo`;
  const warm = await look(page, card('Dinner')), cool = await look(page, card('Work')), off = await look(page, card('All off'));
  expect(warm.r - warm.b).toBeGreaterThan(cool.r - cool.b + 10);
  expect(off.mean).toBeLessThan(cool.mean * 0.6);
  for (const p of [warm, cool]) expect(p.spread).toBeGreaterThan(12);
  await page.screenshot({ path: `${SHOTS}/photos-scenes-${info.project.name}.png` });

  // Then the home rests: not one frame, on the page and back on Home.
  expect(await drawnAtRest(page, 1500)).toBe(0);
  expect(sent).toEqual([]); // they never leave the device
  expect(errors).toEqual([]);

  // Another room: every card shows that one instead.
  await page.locator('.scope-picker').getByRole('button', { name: 'Kitchen', exact: true }).click();
  await expect.poll(async () => (await shown(page)).every((p) => p && !pics.some((q) => q.src === p.src)), { timeout: LONG, intervals: [400] }).toBe(true);
  await page.screenshot({ path: `${SHOTS}/photos-kitchen-${info.project.name}.png` });
  await page.locator('.scope-picker').getByRole('button', { name: 'Whole home', exact: true }).click();
  await expect.poll(async () => (await shown(page)).every((p) => p && pics.some((q) => q.src === p.src)), { timeout: LONG, intervals: [400] }).toBe(true);

  // The next time they are simply there: kept in this browser, not taken again.
  await page.reload();
  await storeReady(page);
  const t0 = Date.now();
  await expect.poll(async () => (await shown(page)).filter(Boolean).length, { timeout: 20_000, intervals: [100] }).toBe(pics.length);
  expect(Date.now() - t0).toBeLessThan(process.env.CI ? 15_000 : 6000);
});

test('Walking: the shelf shows the room you stand in, in each light, and never the last one', async ({ page }, info) => {
  test.setTimeout(LONG * 3);
  const errors = watchErrors(page);
  await page.goto('/?demo=1');
  await storeReady(page);
  // A scene that leaves this room dark shows the room with its lamps off, the same picture as All off, and says so (docs/LOOK.md).
  const chips = page.locator('.scenebar .scene-chip');
  const strip = () => page.locator('.scenebar .photo:not(.photo-mood)').evaluateAll((els) => els.map((e) => e.querySelector<HTMLImageElement>('img:last-of-type')?.src ?? null));
  const enter = (room: string) => page.evaluate((r) => window.__lumen!.house!.walk(r), room);
  const taken = () => expect.poll(async () => { const s = await strip(), dark = await page.locator('.scenebar .photo-mood .photo-dark').count(); return s.length > 3 && s.length + dark === await chips.count() && s.every(Boolean); }, { timeout: LONG, intervals: [300] }).toBe(true);
  await enter('bath');
  // On a phone held upright the shelf is folded into its button while you walk (docs/WALK.md "On a phone").
  const unfold = async () => { if (isPhone(info)) await page.locator('.walk-scenes[aria-expanded="false"]').click(); };
  await unfold();
  await expect(page.locator('.scene-for')).toHaveText('For Bathroom');
  await taken();
  await page.screenshot({ path: `${SHOTS}/photos-walk-${info.project.name}.png` });
  // The bath is dark already: the two with no lamp for it here say so and lie pressed in; All off has its own sign.
  await expect(page.locator('.scene-chip', { hasText: 'Movie' }).locator('.photo-dark')).toHaveText('No lamp');
  await expect(page.locator('.scene-chip', { hasText: 'Movie' })).toHaveAttribute('aria-disabled', 'true');
  const src = (name: string) => page.locator('.scene-chip', { hasText: name }).locator('img').last().getAttribute('src', { timeout: 1000 });
  await expect.poll(() => src('Movie')).not.toBeNull();
  const own = [await src('Evening'), await src('All off')];
  expect(await src('Movie')).toBe(await src('All off'));
  await expect(page.locator('.scenebar .photo-mood')).toHaveCount(2);
  await expect(page.locator('.scene-chip', { hasText: 'Night light' }).locator('.photo-dark')).toHaveCount(0);
  await expect(page.locator('.scene-chip', { hasText: 'All off' }).locator('.photo-off')).toBeVisible();
  // Standing still, nothing is drawn once they are ready.
  await page.waitForTimeout(600);
  expect(await drawnAtRest(page, 1200)).toBe(0);
  // Another room: the old pictures go at once, its own come.
  await page.evaluate(() => window.__lumen!.house!.leaveWalk());
  await enter('kitchen');
  await unfold();
  await expect(page.locator('.scene-for')).toHaveText('For Kitchen');
  // (A scene that is about nothing in either room, Work in a bathroom, has the whole home's picture in both.)
  await expect.poll(async () => { const now = [await src('Evening').catch(() => null), await src('All off').catch(() => null)]; return now.some((s) => s && own.includes(s)); }, { timeout: 5000 }).toBe(false);
  await taken();
  expect(own).not.toContain(await src('Evening'));
  expect(errors).toEqual([]);
});

test('Rooms: a room’s photograph follows its lamps, and only its own', async ({ page }, info) => {
  test.setTimeout(LONG * 3);
  await page.goto('/rooms?demo=1');
  await storeReady(page);
  await page.evaluate(() => window.__lumenStore!.setTimeOfDay('night'));
  const src = (room: string) => page.getByRole('region', { name: room, exact: true }).locator('.room-print .photo img').last().getAttribute('src', { timeout: 1000 }).catch(() => null);
  const ready = (room: string) => expect.poll(() => src(room), { timeout: LONG, intervals: [400] }).toMatch(/^blob:/);
  await ready('Living room');
  // The page on the screen goes first: Home, out of sight, asked for none of its own.
  expect(await page.locator('.stage .photo img').count()).toBe(0);
  const lit = await look(page, '.room-panel:has(h2:text-is("Living room")) .photo');
  const was = await src('Living room');
  await page.getByRole('switch', { name: 'Living room', exact: true }).last().click();
  await expect.poll(() => src('Living room'), { timeout: LONG, intervals: [400] }).not.toBe(was);
  await expect.poll(async () => (await look(page, '.room-panel:has(h2:text-is("Living room")) .photo')).mean, { timeout: LONG, intervals: [400] }).toBeLessThan(lit.mean * 0.75);
  await page.screenshot({ path: `${SHOTS}/photos-rooms-${info.project.name}.png` });
});
