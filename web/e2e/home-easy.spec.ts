import { expect, test } from './test';
import { isPhone, settled, SHOTS } from './helpers';
import { ROOM_ACCENTS } from '../src/lib/tour';

// The 3D home made plain (docs/LAYOUT-EDITOR.md "Easy editing"): buttons say what they do, a lamp's
// sheet leads to where the lamp is, and nothing sits on top of that sheet.

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1&nudge=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
});

test('the top bar buttons have words, and the home name opens the lights settings', async ({ page }) => {
  await expect(page.getByRole('button', { name: 'Arrange lamps and furniture' })).toContainText('Move');
  await expect(page.getByRole('button', { name: 'Show the whole home' })).toContainText('Whole home');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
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
  await expect(sheet).toContainText(`${Math.round(f.position[1] * 100)} cm above the floor`);
  await sheet.getByRole('button', { name: 'Change where it is' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  expect(await page.evaluate(() => window.__lumenStore!.get().planSelection)).toEqual({ type: 'fixture', id: f.id });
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
  await page.getByRole('button', { name: 'Arrange lamps and furniture' }).click();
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

// Home takes on the tour's look (docs/TOUR.md "How the pages take it on"): the ground grid under the 3D home, room
// tags with the room's accent dot on a 1 px glass chip, the building on navy, and still 0 frames while nothing moves.
test('Home: the grid, accent room tags and the Tour chip, on navy, with no frames while idle', async ({ page }, info) => {
  const phone = isPhone(info);
  await settled(page);
  expect(await page.evaluate(() => window.__lumen!.house!.view)).toBe('home');
  expect(await page.evaluate(() => window.__lumen!.house!.groundGrid)).toEqual({ shown: true, opacity: 1 });

  // The Tour chip is in the top bar at every size, with its word "Tour" on a phone too (plain words, not a bare icon).
  const tour = page.getByRole('button', { name: 'Take a tour of your home' });
  await expect(tour).toBeVisible();
  await expect(tour.locator('.chip-text')).toBeVisible();
  await expect(tour).toContainText('Tour');
  const tb = (await tour.boundingBox())!;
  expect(Math.min(tb.width, tb.height)).toBeGreaterThanOrEqual(48);

  // Room tags: a dot in the room's accent, then the name, on a glass chip with a 1 px line.
  const rooms = await page.evaluate(() => window.__lumenStore!.get().layout.rooms.map((r) => r.name));
  const tags = page.locator('.overlay .room-tag:not(.building-home)');
  await expect(tags).toHaveCount(rooms.length);
  const seen = await tags.evaluateAll((els) => els.map((el) => {
    const pill = el.querySelector('.room-tag-pill') as HTMLElement;
    const dot = el.querySelector('.room-tag-dot') as HTMLElement;
    const p = getComputedStyle(pill), d = getComputedStyle(dot);
    const box = el.getBoundingClientRect();
    return {
      name: pill.textContent, dot: d.backgroundColor, dotW: dot.getBoundingClientRect().width, size: p.fontSize, weight: p.fontWeight,
      border: p.borderTopWidth, bg: p.backgroundColor, w: box.width, h: box.height, shown: el.style.visibility !== 'hidden',
      root: parseFloat(getComputedStyle(document.documentElement).fontSize),
    };
  }));
  const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  expect(seen.map((t) => t.name)).toEqual(rooms);
  seen.forEach((t, i) => {
    expect(t.dot).toBe(rgb(ROOM_ACCENTS[i % ROOM_ACCENTS.length]!));
    expect(t.dotW).toBeGreaterThanOrEqual(5);
    // --fs-xs and --fs-s are rem: 12 and 13 px at the usual 16 px root, more on a big screen (17 px from 2200 px wide).
    expect(parseFloat(t.size)).toBeCloseTo((phone ? 0.75 : 0.8125) * t.root, 3);
    expect(t.weight).toBe('600');
    expect(t.border).toBe('1px');
    expect(t.bg).toBe('rgba(8, 14, 28, 0.76)');
    expect(Math.min(t.w, t.h)).toBeGreaterThanOrEqual(48);
  });
  expect(seen.filter((t) => t.shown).length).toBeGreaterThanOrEqual(phone ? 2 : rooms.length);

  // The cursor is the plain arrow over a tag.
  expect(await tags.first().evaluate((el) => getComputedStyle(el).cursor)).toBe('default');

  // Idle: nothing is drawn.
  const f0 = await page.evaluate(() => window.__lumen!.frames());
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => window.__lumen!.frames())).toBe(f0);
  await page.screenshot({ path: `${SHOTS}/home-look-${info.project.name}.png` });

  // The whole building: it stands on the navy plate, and the home's own grid fades out with the fly-out.
  await page.getByRole('button', { name: /whole building/i }).click();
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.view)).toBe('building');
  await settled(page);
  expect(await page.evaluate(() => window.__lumen!.house!.groundGrid.shown)).toBe(false);
  await page.screenshot({ path: `${SHOTS}/home-look-building-${info.project.name}.png` });
});
