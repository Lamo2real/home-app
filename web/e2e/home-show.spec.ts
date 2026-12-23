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

test('with a lamp panel open every lamp stays by its own lamp; what is behind the panel waits there', async ({ page }, info) => {
  await openHome(page);
  await settled(page);
  const first = page.locator('.hotspot[data-on="true"]').first();
  await first.click();
  const panel = page.getByRole('dialog', { name: /controls$/ });
  await expect(panel).toBeVisible();
  await stopsMoving(panel);
  await settled(page);
  /** How far each lamp button on the screen stands from its lamp, and whether the panel covers it. */
  const spots = () => page.evaluate(() => new Promise<{ off: number; under: boolean }[]>((res) => {
    const h = window.__lumen!.house!, frame = document.querySelector('.canvas-host')!.getBoundingClientRect(), p = document.querySelector('.inspector')!.getBoundingClientRect();
    const stop = h.on('anchors', (a) => {
      stop();
      requestAnimationFrame(() => res([...document.querySelectorAll<HTMLElement>('.hotspot')].filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => {
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, at = a[e.dataset.fixture!]!;
        return { off: Math.hypot(x - frame.left - at.x, y - frame.top - at.y), under: x > p.left + 8 && x < p.right - 8 && y > p.top + 8 && y < p.bottom - 8 };
      })));
    });
    h.setActive(true);
  }));
  await expect.poll(async () => (await spots()).some((s) => s.under)).toBe(false);
  const seen = await spots();
  // The home has moved out from under the panel: nearly all of its lamps can still be seen and pressed, on a phone too.
  expect(seen.length).toBeGreaterThanOrEqual((await page.locator('.hotspot').count()) - 1);
  // 48 px apart moves one aside a little, never across a room.
  expect(Math.max(...seen.map((s) => s.off))).toBeLessThan(48);
  await expect(first).toBeInViewport({ ratio: 1 });
  // The pressed lamp has its blue ring by day and after dark: its own light doesn't put it out.
  const ring = (light: string) => first.locator('.opal').evaluate((e, l) => {
    const root = document.documentElement, was = root.dataset.light;
    root.dataset.light = l;
    const s = getComputedStyle(e).boxShadow;
    root.dataset.light = was;
    return s;
  }, light);
  expect(await ring('day')).toContain('0px 0px 0px 7px');
  expect(await ring('night')).toContain('0px 0px 0px 7px');
  await page.screenshot({ path: `${SHOTS}/home-lamp-${info.project.name}.png` });

  // Closed again, all of them are back.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await settled(page);
  await expect.poll(() => page.locator('.hotspot').evaluateAll((els) => els.filter((e) => getComputedStyle(e).visibility === 'hidden').length)).toBe(0);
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
