import { expect, test, type Locator, type Page } from './test';
import { homeUp, emptyHome, goToSun, isPhone, recordSounds, settled, SHOTS, signedIn, sounds } from './helpers';

/**
 * docs/DAYLIGHT.md "What the owner sees": the Automatic key on Home and Settings → Sun and weather → Automatic lamps,
 * in the demo (no sign-in, no API, no Hue). The demo home stands at a rounded city location, so the times are real.
 */

test.use({ locale: 'en-GB', timezoneId: 'Europe/Stockholm' });

/** A winter afternoon: the sun low, the lamps wanted. */
const AFTERNOON = new Date('2026-12-13T12:00:00Z');

const key = (page: Page) => page.getByRole('switch', { name: 'Automatic lamps' });
const line = (page: Page) => page.locator('.auto-say');
/** On a phone held upright the key is in the bar, and its words come in the top row for five seconds (docs/LOOK.md "A calm Home"). */
const said = (page: Page) => page.locator('.calm-say');
/** What a phone's key is doing, read aloud for as long as it holds. */
const heard = (page: Page) => page.locator('.topbar > .sr-only[role="status"]');

/** The long way to the card: its sentence, or on a phone the row under More. */
async function openCard(page: Page, phone: boolean) {
  if (!phone) return line(page).click();
  await page.locator('.calm-more').click();
  const row = page.getByRole('button', { name: 'Settings for automatic lamps' });
  expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await row.click();
}

async function openHome(page: Page) {
  await page.clock.setFixedTime(AFTERNOON);
  await page.goto('/?demo=1');
  await homeUp(page);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
}

async function bigAndArrow(el: Locator) {
  const box = (await el.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(48);
  expect(box.width).toBeGreaterThanOrEqual(48);
  expect(await el.evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
}

/** It has a line of its own: under the first key at the top, and wholly on the screen. */
async function ownLine(page: Page) {
  return page.evaluate(() => {
    const first = document.querySelector('.topbar > *')!.getBoundingClientRect();
    return [...document.querySelectorAll('.auto-line > *')].map((e) => e.getBoundingClientRect())
      .every((r) => r.top >= first.bottom - 1 && r.left >= 0 && r.right <= window.innerWidth);
  });
}

/** A phone's words after a press: on the screen, over the home's picture only in the row kept free for them. */
async function sayInPlace(page: Page) {
  return page.evaluate(() => {
    const r = document.querySelector('.calm-say')!.getBoundingClientRect();
    const others = [...document.querySelectorAll<HTMLElement>('.room-tag-pill, .hotspot-dot, .calm-bar, .undo-bar')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    return r.top >= 0 && r.left >= 0 && r.right <= window.innerWidth
      && !others.some((b) => r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1);
  });
}

/** Everything the keys for the day must not lie on, and does not. */
async function covered(page: Page) {
  return page.evaluate(() => {
    const boxes = (what: string) => [...document.querySelectorAll<HTMLElement>(what)].map((e) => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ e, r }) => r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('[hidden]'));
    const mine = boxes('.auto-line > *, .calm-bar');
    const others = boxes('.topbar > :not(.auto-line):not(.spacer):not(.views):not(.calm-say):not(.sr-only), .undo-bar, .views > *, .room-tag-pill, .hotspot-dot, .sky-row > *, .scenebar-wrap > *, .walk-map-box, .walk-aim, .walk-hint, .walk-stick');
    return mine.flatMap((a) => others.filter((b) => b.e !== a.e && a.r.left < b.r.right - 1 && a.r.right > b.r.left + 1 && a.r.top < b.r.bottom - 1 && a.r.bottom > b.r.top + 1)
      .map((b) => `${a.e.className} on ${b.e.className}`));
  });
}

test('one press on, one press off, from Home', async ({ page }, info) => {
  const phone = isPhone(info), words = phone ? said(page) : line(page);
  await recordSounds(page);
  await openHome(page);
  await expect(key(page)).toHaveAttribute('aria-checked', 'false');
  await expect(key(page)).toHaveText(phone ? 'Auto' : 'Automatic');
  await expect(words).toHaveCount(0);
  await bigAndArrow(key(page));

  await key(page).click();
  await expect(key(page)).toHaveAttribute('aria-checked', 'true');
  await expect(words).toHaveText(/^Lamps follow the day: \d+ %, (warm|soft|cool) white\. .+, dark at about \d\d:\d\d\.$/);
  if (phone) {
    expect(await sayInPlace(page)).toBe(true);
    await expect(heard(page)).toHaveText(/^\d+ %, (warm|soft|cool) white$/);
    await page.screenshot({ path: `${SHOTS}/auto-say-${info.project.name}.png` });
  } else await bigAndArrow(line(page));
  await expect.poll(() => sounds(page).then((s) => s.length)).toBeGreaterThan(0);
  // The lamps that are on took the day's brightness.
  await expect.poll(() => page.evaluate(() => {
    const on = window.__lumenStore!.get().home!.lights.filter((l) => l.on && l.supports.dimming);
    return new Set(on.map((l) => l.brightness)).size;
  })).toBe(1);
  await expect.poll(() => covered(page)).toEqual([]);
  if (phone) await expect(words).toHaveCount(0); // and go again by themselves
  else expect(await ownLine(page)).toBe(true);
  await page.screenshot({ path: `${SHOTS}/auto-home-${info.project.name}.png` });
  // After dark: the same key over a home lit by its own lamps.
  await page.clock.setFixedTime(new Date('2026-12-13T19:00:00Z'));
  await page.reload();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await key(page).click();
  await expect(words).toBeVisible();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/auto-home-dark-${info.project.name}.png` });

  await key(page).click();
  await expect(key(page)).toHaveAttribute('aria-checked', 'false');
  await expect(words).toHaveCount(0);

  // The sentence opens the card; a phone has a row for it under More.
  await key(page).click();
  await openCard(page, phone);
  await expect(page).toHaveURL(/\/settings\/sun$/);
  await expect(page.getByRole('region', { name: 'Automatic lamps' })).toBeVisible();
});

test('the key is there while walking and outside, and covers nothing', async ({ page }, info) => {
  const phone = isPhone(info);
  await openHome(page);
  await key(page).click();
  await expect(phone ? said(page) : line(page)).toBeVisible();

  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect(page.getByRole('button', { name: 'Leave and see the whole room' })).toBeVisible();
  await settled(page);
  await expect(key(page)).toBeVisible();
  await expect.poll(() => covered(page), { timeout: 20_000 }).toEqual([]);
  expect(await ownLine(page)).toBe(true);
  await page.screenshot({ path: `${SHOTS}/auto-walk-${info.project.name}.png` });
  await key(page).click();
  await expect(key(page)).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Leave and see the whole room' }).click();

  await page.evaluate(() => window.__lumen!.house!.showBuilding());
  await expect(page.locator('.stage')).toHaveAttribute('data-view', 'building');
  await settled(page);
  await expect(key(page)).toBeVisible();
  await bigAndArrow(key(page));
  await expect.poll(() => covered(page), { timeout: 20_000 }).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/auto-outside-${info.project.name}.png` });
});

test('with no place set, a press saves nothing and goes to set it', async ({ page }, info) => {
  let saved = 0;
  await signedIn(page);
  await page.route('**/api/home', (r) => r.fulfill({ json: emptyHome() }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/daylight', (r) => {
    if (r.request().method() === 'PUT') saved++;
    return r.fulfill({ json: {
      settings: { enabled: false, roomIds: null, brightness: 70, auto: false },
      status: { phase: 'no_site', level: 0, startsAt: null, darkAt: null, weather: 'clear_sky', handsOff: [], lastRunAt: null, auto: null },
    } });
  });
  await page.goto('/');
  await expect(isPhone(info) ? heard(page) : line(page)).toHaveText('Set where your home is first.');
  await bigAndArrow(key(page));
  await key(page).click();
  await expect(page).toHaveURL(/\/settings\/sun$/);
  expect(saved).toBe(0);
});

test('the card: Automatic, turning lamps on, rooms and brightness', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.clock.setFixedTime(new Date('2026-12-13T10:00:00Z'));
  await recordSounds(page);
  await page.goto('/');
  await goToSun(page, phone);

  const card = page.getByRole('region', { name: 'Automatic lamps' });
  await card.scrollIntoViewIfNeeded();
  const auto = card.getByRole('switch', { name: /^Automatic/ });
  const main = card.getByRole('switch', { name: /Turn lamps on when it gets dark/ });
  await expect(auto).toHaveAttribute('aria-checked', 'false');
  await expect(main).toHaveAttribute('aria-checked', 'false');
  await expect(card).toContainText('This changes your real lamps. The Now menu only changes the picture.');
  await expect(card.getByRole('status')).toHaveText(/Off\. Your lights stay just as you leave them\./);
  await expect(card.getByText('Which lamps?')).toHaveCount(0);

  await main.click();
  await expect(main).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByRole('status')).toHaveText(/Today your lights start at about \d\d:\d\d and are all the way on by \d\d:\d\d\./);
  await expect.poll(() => sounds(page).then((s) => s.length)).toBeGreaterThan(0);
  await expect(card).toContainText('Lumen never turns a light off.');
  await main.click();

  await auto.click();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByRole('status')).toContainText(/Lamps follow the day: \d+ %/);
  await expect(card).toContainText('until 4 in the morning.');
  await expect(card).toContainText(/North is (at|on) the [a-z ]+ of your plan\./);

  // The sample home begins with every lamp picked: none, then just one.
  const every = card.getByRole('switch', { name: 'Every room' });
  await expect(every).toHaveAttribute('aria-checked', 'true');
  await every.click();
  await expect(every).toHaveAttribute('aria-checked', 'false');
  await expect(card).toContainText('No lamp is picked, so Automatic changes nothing.');
  const lampSwitches = card.getByRole('list').getByRole('switch');
  expect(await lampSwitches.count()).toBeGreaterThan(2);
  expect(await lampSwitches.evaluateAll((all) => all.filter((e) => e.getAttribute('aria-checked') === 'true').length)).toBe(0);
  const first = card.getByRole('list').first().getByRole('switch').last();
  await first.click();
  await expect(first).toHaveAttribute('aria-checked', 'true');
  await expect(card).not.toContainText('No lamp is picked');

  // How bright.
  const bright = card.getByRole('button', { name: 'Bright' });
  await expect(card.getByRole('button', { name: 'Medium' })).toHaveAttribute('aria-pressed', 'true');
  await bright.click();
  await expect(bright).toHaveAttribute('aria-pressed', 'true');

  // Every control is a big target, with the default arrow cursor.
  for (const el of [auto, main, every, first, bright, card.getByRole('button', { name: 'See where your home is' })]) await bigAndArrow(el);
  await auto.evaluate((e) => e.closest('section')!.scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: `${SHOTS}/daylight-${info.project.name}.png` });
});

test('a lamp you set says so in its panel, and can be given back; the card opens from Home', async ({ page }, info) => {
  const phone = isPhone(info);
  await openHome(page);
  await key(page).click();
  await expect(phone ? said(page) : line(page)).toBeVisible();
  const id = await page.evaluate(() => {
    const s = window.__lumenStore!;
    const l = s.get().home!.lights.find((x) => x.on && x.supports.dimming)!;
    s.adjustLight(l.id, { brightness: 12 });
    s.select({ kind: 'light', id: l.id });
    return l.id;
  });
  const note = page.getByText('You set this lamp. Automatic leaves it alone.');
  await expect(note).toBeVisible();
  const back = page.getByRole('button', { name: 'Give it back to Automatic' });
  await back.scrollIntoViewIfNeeded();
  await bigAndArrow(back);
  await back.click();
  await expect(note).toHaveCount(0);
  await expect.poll(() => page.evaluate((x) => window.__lumenStore!.get().home!.lights.find((l) => l.id === x)!.brightness, id)).not.toBe(12);

  await page.evaluate(() => window.__lumenStore!.select(null));
  await openCard(page, phone);
  const card = page.getByRole('region', { name: 'Automatic lamps' });
  await expect(card).toBeFocused();
  await expect(card.getByRole('heading', { name: 'Automatic lamps' })).toBeInViewport();
  await page.screenshot({ path: `${SHOTS}/auto-card-${info.project.name}.png` });
});

test('a press keeps what another device saved, and a failed one says so', async ({ page }, info) => {
  const settings = { enabled: false, roomIds: null as string[] | null, brightness: 70, auto: false, lightIds: ['lamp-1'] };
  const status = { phase: 'off', level: 0, startsAt: null, darkAt: null, weather: 'live', handsOff: [], lastRunAt: null, auto: null };
  let put: Record<string, unknown> | null = null;
  let fail = false;
  await signedIn(page);
  await page.route('**/api/home', (r) => r.fulfill({ json: emptyHome() }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/daylight', (r) => {
    if (r.request().method() !== 'PUT') return r.fulfill({ json: { settings, status } });
    if (fail) return r.fulfill({ status: 500, json: { error: { code: 'internal', message: 'No.' } } });
    put = r.request().postDataJSON() as Record<string, unknown>;
    Object.assign(settings, put);
    return r.fulfill({ json: { settings, status } });
  });
  await page.goto('/');
  await expect(key(page)).toHaveAttribute('aria-checked', 'false');
  settings.brightness = 40; // saved on another device after this screen looked
  await key(page).click();
  await expect(key(page)).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => put).toMatchObject({ auto: true, brightness: 40 });
  fail = true;
  await key(page).click();
  await expect(isPhone(info) ? said(page) : line(page)).toHaveText('Couldn’t save that. Try again.');
  if (isPhone(info)) await expect(heard(page)).toHaveText('Couldn’t save that. Try again.');
  await expect(key(page)).toHaveAttribute('aria-checked', 'true');
});

test('nothing starts until a lamp is picked, and then only that one', async ({ page }) => {
  await openHome(page);
  await expect(key(page)).toHaveAttribute('aria-checked', 'false');
  // No lamp is picked any more, and Home has not heard yet (the sample home begins with every lamp picked).
  await page.evaluate(async () => {
    const p = window.__lumenStore!.provider;
    const { settings } = await p.getDaylight();
    await p.saveDaylight({ ...settings, lightIds: null });
  });
  await key(page).click();
  const card = page.getByRole('region', { name: 'Automatic lamps' });
  await expect(card).toContainText('Pick the lamps that may change by themselves.');
  await expect(card.getByRole('switch', { name: /^Automatic/ })).toHaveAttribute('aria-checked', 'false');
  const lamps = card.getByRole('list').getByRole('switch');
  expect(await lamps.evaluateAll((all) => all.filter((e) => e.getAttribute('aria-checked') === 'true').length)).toBe(0);
  const one = card.getByRole('list').first().getByRole('switch').last();
  await one.click();
  await expect(one).toHaveAttribute('aria-checked', 'true');
  const start = card.getByRole('button', { name: 'Start with this lamp' });
  await bigAndArrow(start);
  await start.click();
  await expect(card.getByRole('switch', { name: /^Automatic/ })).toHaveAttribute('aria-checked', 'true');
  await expect(start).toHaveCount(0);
  const saved = await page.evaluate(async () => (await window.__lumenStore!.provider.getDaylight()).settings);
  expect(saved.auto).toBe(true);
  expect(saved.lightIds).toHaveLength(1);
});
