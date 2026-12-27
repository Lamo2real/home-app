import { expect, test } from './test';
import { drawnAtRest, isPhone, settled, SHOTS, viewKey } from './helpers';
import { placeWord } from '../src/ui/look/words';

// The 3D home made plain (docs/LAYOUT-EDITOR.md "Easy editing"): buttons say what they do, a lamp's
// sheet leads to where the lamp is, and nothing sits on top of that sheet.

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1&nudge=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
});

test('the top bar buttons have words, and the home name opens the lights settings', async ({ page }, info) => {
  await expect(await viewKey(page, 'Arrange lamps and furniture')).toContainText('Move things');
  // On a computer one switch says which view is on; a phone has the one button that leads outside.
  await expect(await viewKey(page, 'Show the whole home')).toContainText(isPhone(info) ? 'All rooms' : 'Inside');
  await expect(await viewKey(page, 'Show the whole building')).toContainText('Outside');
  if (!isPhone(info)) {
    await expect(await viewKey(page, 'Show the whole home')).toHaveAttribute('aria-pressed', 'true');
    await expect(await viewKey(page, 'Show the whole building')).toHaveAttribute('aria-pressed', 'false');
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  if (isPhone(info)) {
    // The list under More is wholly on the screen, each row a full target; Escape closes it.
    const list = (await page.locator('.more-list').boundingBox())!, wide = page.viewportSize()!.width;
    expect(list.x).toBeGreaterThanOrEqual(0);
    expect(list.x + list.width).toBeLessThanOrEqual(wide);
    for (const row of await page.locator('.more-list button').all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await page.keyboard.press('Escape');
  }
  await expect(page.locator('.more-list')).toHaveCount(0);
  await page.locator('.topbar .chip.status').click();
  await expect(page).toHaveURL(/\/settings\/lights$/);
});

test('a lamp’s sheet: the welcome card steps aside, and "Change where it is" opens the lamp on the Plan', async ({ page }) => {
  const card = page.getByTestId('welcome');
  await expect(card).toBeVisible();
  const f = await page.evaluate(() => window.__lumenStore!.get().layout.fixtures.find((x) => x.hueLightId)!);
  await page.evaluate((id) => window.__lumenStore!.select({ kind: 'light', id }), f.hueLightId!);
  const sheet = page.getByRole('dialog', { name: /controls$/ });
  await expect(sheet).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(sheet).toContainText(placeWord(Math.round(f.position[1] * 100)));
  await sheet.getByRole('button', { name: 'Change where it is' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  expect(await page.evaluate(() => window.__lumenStore!.get().planSelection)).toEqual({ type: 'fixture', id: f.id });
});

test('phone: the scene shelf shows whole pictures only, its arrow beside them; the lamp sheet leaves half of the home in sight', async ({ page }, info) => {
  test.skip(!isPhone(info), 'a computer has room for every scene');
  const row = page.locator('.scene-row'), more = page.locator('.scene-more');
  const whole = () => row.evaluate((el) => {
    const r = el.getBoundingClientRect(), seen = [...el.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.right > r.left + 2 && b.left < r.right - 2);
    return { n: seen.length, cut: seen.filter((b) => b.left < r.left - 1 || b.right > r.right + 1).length };
  });
  await expect.poll(whole).toEqual({ n: 3, cut: 0 });
  const r = (await row.boundingBox())!, a = (await more.boundingBox())!;
  expect(a.x).toBeGreaterThanOrEqual(r.x + r.width - 1);
  expect(Math.min(a.width, a.height)).toBeGreaterThanOrEqual(48);
  // All off has a place of its own at the end: in sight whichever scenes are shown, and never wrapped or cut.
  const off = page.getByRole('navigation', { name: 'Scenes' }).getByRole('button', { name: 'All off' }), wide = page.viewportSize()!.width;
  const inSight = async () => { const o = (await off.boundingBox())!; expect(o.x).toBeGreaterThanOrEqual(a.x + a.width - 1); expect(o.x + o.width).toBeLessThanOrEqual(wide); expect(Math.min(o.width, o.height)).toBeGreaterThanOrEqual(48); };
  await inSight();
  await expect(more).toHaveText('Next');
  await more.click();
  await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
  await expect.poll(whole).toEqual({ n: 3, cut: 0 });
  await inSight();
  const id = await page.evaluate(() => window.__lumenStore!.get().layout.fixtures.find((x) => x.hueLightId)!.hueLightId!);
  await page.evaluate((id) => window.__lumenStore!.select({ kind: 'light', id }), id);
  const sheet = page.getByRole('dialog', { name: /controls$/ });
  await expect(sheet).toBeVisible();
  await expect.poll(async () => (await sheet.boundingBox())!.height).toBeLessThan(page.viewportSize()!.height / 2);
  // The lamp's own exact warmth, in words and figures, is there for who wants it, and out of the way until then. (The
  // warmth keys and their number window say their kelvin on the panel.)
  await expect(sheet.locator('.insp-details')).toHaveCount(0);
  await sheet.getByRole('button', { name: /Details/ }).click();
  await expect(sheet.locator('.insp-details').getByText(/\d{4} K/)).toBeVisible();
});

test('computer: a lamp’s mark at rest is a small bulb off its shade; it grows to the key under the pointer, for the keyboard and in the chosen room', async ({ page }, info) => {
  test.skip(isPhone(info), 'a phone has the names of the rooms, and whole keys in a room');
  await settled(page);
  const lamp = page.locator('.hotspot[data-fixture="f-living-arc"]'), mark = lamp.locator('.opal');
  const wide = () => mark.evaluate((e) => (e as HTMLElement).offsetWidth);
  await expect.poll(wide).toBeLessThan(22);
  const target = (await lamp.boundingBox())!;
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(47.9);
  await lamp.hover();
  await expect.poll(wide).toBe(30);
  await page.mouse.move(2, 2);
  await expect.poll(wide).toBeLessThan(22);
  await page.keyboard.press('Tab'); // the keyboard is in use: focus shows
  await lamp.focus();
  await expect.poll(wide).toBe(30);
  await page.locator('.room-tag', { hasText: 'Living room' }).click();
  await expect.poll(() => page.locator('.hotspot[data-near] .opal').evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetWidth))).toEqual([30, 30, 30, 30]);
});

test('with every lamp off, the scene bar shows All off as the one that is on', async ({ page }) => {
  await page.getByRole('button', { name: 'All off' }).click();
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().home!.lights.every((l) => !l.on)), { timeout: 15_000 }).toBe(true);
  await expect(page.getByRole('navigation', { name: 'Scenes' }).getByRole('button', { name: 'All off' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('navigation', { name: 'Scenes' }).locator('[aria-pressed="true"]')).toHaveCount(1);
});

test('a tapped scene chip lights up at once, not when the lamps confirm', async ({ page }) => {
  const bar = page.getByRole('navigation', { name: 'Scenes' });
  for (const name of ['Reading', 'Work', 'All off']) {
    await bar.getByRole('button', { name }).click();
    // Well before the demo bridge confirms: the chip already shows, and it is the only one.
    await expect(bar.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true', { timeout: 300 });
    await expect(bar.locator('[aria-pressed="true"]')).toHaveCount(1);
  }
});

test('Move: the Done button in the note at the bottom keeps its full size and label', async ({ page }) => {
  await (await viewKey(page, 'Arrange lamps and furniture')).click();
  const done = page.getByRole('button', { name: 'Stop arranging' });
  await expect(done).toBeVisible();
  const m = await done.evaluate((b) => ({ w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height, sw: b.scrollWidth, cw: b.clientWidth }));
  expect(m.w).toBeGreaterThanOrEqual(48);
  expect(m.h).toBeGreaterThanOrEqual(44);
  expect(m.sw).toBeLessThanOrEqual(m.cw);
  await done.click();
  expect(await page.evaluate(() => window.__lumenStore!.get().editMode)).toBe(false);
});

test('Scenes page: the subtitle keeps a readable width, the save button wraps below it on a phone', async ({ page }) => {
  await page.goto('/scenes?demo=1');
  const sub = page.locator('.page-head .page-sub:not(.mode-now)');
  await expect(sub).toBeVisible();
  const b = (await sub.boundingBox())!;
  expect(b.width).toBeGreaterThanOrEqual(200);
  expect(b.height).toBeLessThan(60);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('/snap with no code asks for one instead of saying the code does not work', async ({ page }) => {
  await page.goto('/snap');
  await expect(page.getByRole('heading', { name: 'No code yet' })).toBeVisible();
  await expect(page.getByText('This code does not work')).toHaveCount(0);
});

// Home's own look (docs/LOOK.md "Home"): the home is the picture, the keys round it are quiet, each room has its name on
// a small solid plate, nothing is drawn while nothing moves, and the tour's blueprint grid stays in the tour.
test('Home: room names on solid plates, the Tour key with its word, no blueprint grid, no frames while idle', async ({ page }, info) => {
  const phone = isPhone(info);
  await settled(page);
  expect(await page.evaluate(() => window.__lumen!.house!.view)).toBe('home');
  expect(await page.evaluate(() => window.__lumen!.house!.groundGrid.shown)).toBe(false);

  // The Tour key is in the top bar, and on a phone held upright in the list under More, with its word "Tour" (plain words, not a bare icon).
  const tour = await viewKey(page, 'Take a tour of your home');
  await expect(tour).toBeVisible();
  await expect(tour.locator('.chip-text, .tod-row-name')).toBeVisible();
  await expect(tour).toContainText('Tour');
  const tb = (await tour.boundingBox())!;
  expect(Math.min(tb.width, tb.height)).toBeGreaterThanOrEqual(48);
  if (phone) await page.keyboard.press('Escape');

  // Room names: every room's, as it is called, on a plate nothing shines through.
  const rooms = await page.evaluate(() => window.__lumenStore!.get().layout.rooms.map((r) => r.name));
  const tags = page.locator('.overlay .room-tag:not(.building-home)');
  await expect(tags).toHaveCount(rooms.length);
  const seen = await tags.evaluateAll((els) => els.map((el) => {
    const pill = el.querySelector('.room-tag-pill') as HTMLElement, p = getComputedStyle(pill), box = el.getBoundingClientRect();
    return {
      name: pill.textContent, less: el.hasAttribute('data-less'), size: parseFloat(p.fontSize), weight: Number(p.fontWeight), ground: p.backgroundImage, w: box.width, h: box.height,
      shown: el.style.visibility !== 'hidden', root: parseFloat(getComputedStyle(document.documentElement).fontSize),
    };
  }));
  expect(seen.map((t) => t.name)).toEqual(rooms);
  for (const t of seen) {
    // 13 px at the usual size, more on a big screen; 12 on a phone where only that keeps a name inside its room.
    expect(t.size).toBeGreaterThanOrEqual((phone && t.less ? 0.75 : 0.8125) * t.root - 0.01);
    expect(t.weight).toBeGreaterThanOrEqual(560);
    expect(t.ground).toMatch(/^linear-gradient\(/);
    expect(t.ground).not.toMatch(/rgba\([^)]*, 0?\.\d+\)|\/ 0?\.\d/); // solid: no colour in it is see-through
    expect(Math.min(t.w, t.h)).toBeGreaterThanOrEqual(47.9);
  }
  expect(seen.filter((t) => t.shown).length).toBeGreaterThanOrEqual(phone ? 2 : rooms.length);

  // The cursor is the plain arrow over a name.
  expect(await tags.first().evaluate((el) => getComputedStyle(el).cursor)).toBe('default');

  // Idle: nothing is drawn.
  expect(await drawnAtRest(page, 1200)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/home-look-${info.project.name}.png` });

  // The whole building, and back.
  await (await viewKey(page, 'Show the whole building')).click();
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.view)).toBe('building');
  await settled(page);
  expect(await page.evaluate(() => window.__lumen!.house!.groundGrid.shown)).toBe(false);
  await page.screenshot({ path: `${SHOTS}/home-look-building-${info.project.name}.png` });
});
