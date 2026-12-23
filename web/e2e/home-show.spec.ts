/**
 * Home's opening (docs/LOOK.md "The opening", docs/BUILDING.md "The fly-in") and a room on Home (docs/LOOK.md "A room
 * on Home"), in demo mode: the plate beside the room, what its switch, dimmer and lamps do, the next room, and back.
 */
import { expect, test, type Page } from './test';
import { openHome, settled, SHOTS, stopsMoving, storeReady, watchErrors } from './helpers';

const view = (page: Page) => page.evaluate(() => window.__lumen?.house?.view ?? null);
const opening = (page: Page) => page.locator('.stage[data-cinema]');
/** What a room's lamps really do: only what the (pretend) Hue has confirmed. */
const lamps = (page: Page, roomId: string) => page.evaluate((id) => {
  const s = window.__lumenStore!.get(), ids = s.home!.rooms.find((r) => r.id === id)!.lightIds;
  return s.home!.lights.filter((l) => ids.includes(l.id)).map((l) => (l.on ? Math.round(l.brightness) : 0)).sort((a, b) => a - b);
}, roomId);

test('the opening: the whole building, then the camera flies in; once, and any key ends it at once', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('lumen.intro', 'on'); localStorage.setItem('lumen.startView', 'building'); });
  await page.goto('/?demo=1');
  await storeReady(page);
  await expect(opening(page)).toBeVisible();
  await expect(page.locator('.topbar')).toBeHidden(); // nothing but the home
  await page.keyboard.press('Space');
  await expect(opening(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  expect(await view(page)).toBe('home');
  // Once each time the app starts: coming back to Home does not play it again.
  await page.evaluate(() => { history.pushState({}, '', '/rooms?demo=1'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('.page h1')).toBeVisible();
  await page.evaluate(() => { history.pushState({}, '', '/?demo=1'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await expect(opening(page)).toHaveCount(0);

  // Left alone, it ends by itself, inside the home.
  await page.reload();
  await storeReady(page);
  await expect(opening(page)).toBeVisible();
  await expect(opening(page)).toHaveCount(0, { timeout: 45_000 });
  expect(await view(page)).toBe('home');

  // Reduce motion: no flight at all.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await storeReady(page);
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await expect(opening(page)).toHaveCount(0);
});

test('a room on Home: press its name; the switch, the dimmer and each lamp work; the next room, and back', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openHome(page);
  await settled(page);
  await page.locator('.room-tag', { hasText: 'Living room' }).click();
  const plate = page.getByRole('region', { name: 'Living room lights' });
  await expect(plate).toBeVisible();
  await expect(plate.locator('.insp-sub')).toHaveText('4 of 4 on, 55 % bright');
  await stopsMoving(plate);
  await settled(page);

  // The home makes room: the lamps of this room that the camera sees stand clear of the plate, whole and pressable.
  const own = await page.locator('.hotspot[aria-label*=", Living room, "]:visible').evaluateAll((els) => {
    const p = document.querySelector('.room-view')!.getBoundingClientRect();
    return els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))
      .map((c) => ({ ...c, under: c.x > p.left && c.x < p.right && c.y > p.top && c.y < p.bottom }));
  });
  expect(own.length).toBeGreaterThan(0);
  expect(own.filter((r) => r.under)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/home-room-${info.project.name}.png` });

  // One dimmer for all of them.
  await plate.getByRole('slider', { name: 'Living room brightness' }).fill('80');
  await expect.poll(() => lamps(page, 'living')).toEqual([80, 80, 80, 80]);
  await expect(plate.locator('.insp-sub')).toHaveText('4 of 4 on, 80 % bright');
  // One lamp by its own switch.
  await plate.getByRole('switch', { name: 'Reading lamp' }).click();
  await expect.poll(() => lamps(page, 'living')).toEqual([0, 80, 80, 80]);
  await expect(plate.locator('.insp-sub')).toHaveText('3 of 4 on, 80 % bright');
  // All of them by the room's.
  const all = plate.getByRole('switch', { name: 'All of Living room' });
  await expect(all).toHaveAttribute('aria-checked', 'true');
  await all.click();
  await expect.poll(() => lamps(page, 'living')).toEqual([0, 0, 0, 0]);
  await expect(plate.locator('.insp-sub')).toHaveText('All off');
  await expect(all).toHaveAttribute('aria-checked', 'false');

  // The next room, back again with the arrow key, and out with Esc.
  await plate.getByRole('button', { name: 'Next room' }).click();
  await expect(plate).toHaveCount(0);
  await expect(page.locator('.room-view')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect(plate).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.room-view')).toHaveCount(0);
  expect(await page.evaluate(() => window.__lumenStore!.get().focusRoom)).toBeNull();
  expect(errors).toEqual([]);
});
