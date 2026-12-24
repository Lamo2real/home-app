/**
 * Home's opening (docs/LOOK.md "The opening", docs/BUILDING.md "The fly-in") and a room on Home (docs/LOOK.md "A room
 * on Home"), in demo mode: the plate beside the room, what its switch, dimmer and lamps do, the next room, and back.
 */
import { expect, test, type Page } from './test';
import { isPhone, openHome, settled, SHOTS, stopsMoving, storeReady, watchErrors } from './helpers';

const view = (page: Page) => page.evaluate(() => window.__lumen?.house?.view ?? null);
const opening = (page: Page) => page.locator('.stage[data-cinema]');
/** What a room's lamps really do: only what the (pretend) Hue has confirmed. */
const lamps = (page: Page, roomId: string) => page.evaluate((id) => {
  const s = window.__lumenStore!.get(), ids = s.home!.rooms.find((r) => r.id === id)!.lightIds;
  return s.home!.lights.filter((l) => ids.includes(l.id)).map((l) => (l.on ? Math.round(l.brightness) : 0)).sort((a, b) => a - b);
}, roomId);

/**
 * The page itself writes down every opening: a slow graphics card can hold it up for longer than the opening lasts, and
 * then nothing outside it sees one. `key`: pressed 0.3 s after the opening shows, as soon as a person could.
 */
const watchOpenings = (page: Page) => page.addInitScript(() => {
  const seen: Opening[] = [];
  Object.assign(window, { __openings: seen });
  new MutationObserver(() => {
    const on = !!document.querySelector('.stage[data-cinema]'), last = seen.at(-1);
    if (on && (!last || last.ms !== null)) {
      const from = performance.now(), key = sessionStorage.getItem('test.key');
      seen.push({ ms: null, from, bar: !!document.querySelector('.topbar')?.checkVisibility({ visibilityProperty: true }), afterKey: null, keyAt: null });
      if (key) setTimeout(() => { seen.at(-1)!.keyAt = performance.now(); window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); }, 300);
    } else if (!on && last && last.ms === null) {
      last.ms = performance.now() - last.from;
      if (last.keyAt !== null) last.afterKey = performance.now() - last.keyAt;
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-cinema'] });
});
type Opening = { ms: number | null; from: number; bar: boolean; keyAt: number | null; afterKey: number | null };
const openings = (page: Page) => page.evaluate(() => (window as unknown as { __openings: Opening[] }).__openings);

test('the opening: the whole building, then the camera flies in; once, and any key ends it at once', async ({ page }) => {
  test.setTimeout(150_000);
  await watchOpenings(page);
  await page.addInitScript(() => { localStorage.setItem('lumen.intro', 'on'); localStorage.setItem('lumen.startView', 'building'); });
  await page.goto('/?demo=1');
  await page.evaluate(() => sessionStorage.setItem('test.key', ' '));
  await page.reload();
  await storeReady(page);
  await expect.poll(async () => (await openings(page)).map((o) => o.ms !== null), { timeout: 45_000 }).toEqual([true]);
  const [first] = await openings(page);
  expect(first!.bar).toBe(false); // nothing but the home
  // The key came as it began and ended it: left alone it lasts longer than that (below).
  expect(first!.afterKey).not.toBeNull();
  expect(first!.afterKey!).toBeLessThan(3000);
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  expect(await view(page)).toBe('home');
  // Once each time the app starts: coming back to Home does not play it again.
  await page.evaluate(() => { history.pushState({}, '', '/rooms?demo=1'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('.page h1')).toBeVisible();
  await page.evaluate(() => { history.pushState({}, '', '/?demo=1'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await expect(opening(page)).toHaveCount(0);
  expect(await openings(page)).toHaveLength(1);

  // Left alone, it ends by itself, inside the home: 2 s outside and 2 s in, so well after a key would have ended it.
  await page.evaluate(() => sessionStorage.removeItem('test.key'));
  await page.reload();
  await storeReady(page);
  await expect.poll(async () => (await openings(page)).map((o) => o.ms !== null), { timeout: 45_000 }).toEqual([true]);
  const [alone] = await openings(page);
  expect(alone!.ms).toBeGreaterThan(3500);
  expect(alone!.bar).toBe(false);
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
  // From far away on a phone a room's name stands for its lamps: this one's panel is opened from the list of lamps.
  const phone = isPhone(info);
  if (phone) await page.evaluate((id) => { const f = window.__lumenStore!.get().layout.fixtures.find((x) => x.id === id)!; window.__lumenStore!.select({ kind: 'light', id: f.hueLightId! }); }, (await first.getAttribute('data-fixture'))!);
  else await first.click();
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
  // (A phone shows the lamps of this one's own room.)
  expect(seen.length).toBeGreaterThanOrEqual((await page.locator(phone ? '.hotspot[aria-label*=", Living room, "]' : '.hotspot').count()) - 1);
  // 48 px apart moves one aside a little, never across a room.
  expect(Math.max(...seen.map((s) => s.off))).toBeLessThan(48);
  await expect(first).toBeInViewport({ ratio: 0.999 }); // whole, but for a rounding in the browser's own sum
  // The pressed lamp's name stands beside it on a blue plate, by day and after dark, and nothing lies over the lamp.
  const plate = (light: string) => first.locator('.hotspot-label').evaluate((e, l) => {
    const root = document.documentElement, was = root.dataset.light;
    root.dataset.light = l;
    const s = getComputedStyle(e), got = { ground: s.backgroundImage, seen: s.visibility, enamel: s.getPropertyValue('--enamel').trim() };
    root.dataset.light = was;
    const probe = document.createElement('i');
    probe.style.color = got.enamel;
    document.body.append(probe);
    const enamel = getComputedStyle(probe).color;
    probe.remove();
    return { ...got, enamel };
  }, light);
  for (const light of ['day', 'night']) {
    const p = await plate(light);
    expect(p.seen).toBe('visible');
    expect(p.ground).toContain(p.enamel);
  }
  const beside = await first.evaluate((e) => { const l = e.querySelector('.hotspot-label')!.getBoundingClientRect(), b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2; return Math.hypot(Math.max(l.left - x, x - l.right, 0), Math.max(l.top - y, y - l.bottom, 0)); });
  expect(beside).toBeGreaterThan(20);
  await page.screenshot({ path: `${SHOTS}/home-lamp-${info.project.name}.png` });

  // Closed again, all of them are back.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await settled(page);
  await expect.poll(() => page.locator('.hotspot').evaluateAll((els) => els.filter((e) => getComputedStyle(e).visibility === 'hidden').length)).toBe(phone ? await page.locator('.hotspot').count() : 0);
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
