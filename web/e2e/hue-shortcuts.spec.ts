/**
 * Home, the room sheet, the owner's buttons and Undo (docs/SHORTCUTS.md), in demo mode, each job in the taps the design
 * gives it: a phone / a computer. Every new control is at least 48 px, nothing scrolls sideways, and nothing draws once
 * the last change is done.
 */
import { expect, test, type Locator, type Page, type TestInfo } from './test';
import { closeSheet, homeUp, drawnAtRest, goTo, isPhone, scenes, settled, SHOTS, stopsMoving, watchErrors } from './helpers';

/** Every lamp of a room (or the home) as the pretend Hue has confirmed it: brightness, 0 when off. */
const lamps = (page: Page, roomId?: string) => page.evaluate((id) => {
  const s = window.__lumenStore!.get(), ids = id ? s.home!.rooms.find((r) => r.id === id)!.lightIds : s.home!.lights.map((l) => l.id);
  return s.home!.lights.filter((l) => ids.includes(l.id)).map((l) => (l.on ? Math.round(l.brightness) : 0));
}, roomId ?? null);
const mireks = (page: Page, roomId: string) => page.evaluate((id) => {
  const s = window.__lumenStore!.get(), ids = s.home!.rooms.find((r) => r.id === id)!.lightIds;
  return [...new Set(s.home!.lights.filter((l) => ids.includes(l.id) && l.supports.ct).map((l) => l.mirek))];
}, roomId);
const anyOn = async (page: Page) => (await lamps(page)).some((b) => b > 0);

/** The demo's home, ready for the job. */
async function start(page: Page) {
  await page.goto('/?demo=1');
  await homeUp(page);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
}

/** The owner's buttons on Home: over the shelf, or on a phone under the scenes, in the sheet the bar's middle key opens. */
async function openButtons(page: Page) {
  await scenes(page);
  await expect(buttons(page)).toBeVisible();
  // The sheet slides up.
  if (await page.locator('.calm-sheet').isVisible()) await stopsMoving(page.locator('.calm-sheet'));
}

/** Counts the presses of a job, and checks every key pressed is at least 48 px. */
function counter() {
  let taps = 0;
  return {
    async tap(key: Locator) {
      await expect(key).toBeVisible();
      await key.scrollIntoViewIfNeeded();
      const box = (await key.boundingBox())!;
      // The room's name over the 3D home is the plan's own, not one of the new keys.
      if (!(await key.evaluate((e) => e.matches('.room-tag')))) expect(Math.min(box.width, box.height), `${await key.textContent()} at least 48 px`).toBeGreaterThanOrEqual(47.5);
      await key.click();
      taps++;
    },
    get taps() { return taps; },
  };
}

const buttons = (page: Page) => page.getByRole('group', { name: 'My buttons' });
const bar = (page: Page) => page.locator('.undo-bar');
const room = (page: Page, name: string) => page.getByRole('region', { name: `${name} lights` });
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: `${SHOTS}/hue-${name}-${info.project.name}.png` });

async function openRoom(page: Page, c: ReturnType<typeof counter>) {
  await c.tap(page.locator('.room-tag', { hasText: 'Living room' }));
  await expect(room(page, 'Living room')).toBeVisible();
  await stopsMoving(room(page, 'Living room'));
}

test('all lamps off and on, a button, and Undo: one press each', async ({ page }, info) => {
  const errors = watchErrors(page);
  const phone = isPhone(info);
  await start(page);
  await shot(page, info, 'home');
  const all = buttons(page).getByRole('switch', { name: 'All lamps' });
  const off = counter();
  // On a phone the scene's key comes first; the sheet then stays open for the next ones.
  if (phone) await off.tap(page.locator('.calm-scene'));
  await openButtons(page);
  await expect(all).toHaveAttribute('aria-checked', 'true');

  await off.tap(all);
  await expect.poll(() => anyOn(page)).toBe(false);
  expect(off.taps).toBe(phone ? 2 : 1);
  await expect(bar(page)).toContainText('All lamps are off.');
  await shot(page, info, 'all-off');

  const on = counter();
  await on.tap(all);
  await expect.poll(async () => (await lamps(page)).every((b) => b > 0)).toBe(true);
  expect(on.taps).toBe(1);

  const use = counter();
  const cosy = buttons(page).getByRole('button', { name: /Living room/ });
  await use.tap(cosy);
  await expect.poll(() => lamps(page, 'living')).toEqual([40, 40, 40, 40]);
  expect(use.taps).toBe(1);
  await expect(cosy).toHaveAttribute('aria-pressed', 'true');
  await expect(bar(page)).toContainText('Living room is 40 % bright, 2700 K.');
  await shot(page, info, 'button');

  const undo = counter();
  await undo.tap(bar(page).getByRole('button', { name: 'Undo' }));
  await expect(bar(page)).toContainText('Put back.');
  await expect.poll(async () => (await lamps(page, 'living')).every((b) => b === 40)).toBe(false);
  expect(undo.taps).toBe(1);
  await expect(bar(page)).toHaveCount(0);

  // The row is as wide as the shelf under it, or in a phone's sheet as the scenes over it.
  const wide = async (what: string) => (await page.locator(what).boundingBox())!;
  const row = await wide(phone ? '.calm-buttons' : '.buttons-row'), shelf = await wide(phone ? '.calm-scenes' : '.scenebar');
  expect(Math.abs(row.width - shelf.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(row.x - shelf.x)).toBeLessThanOrEqual(1);

  // A computer's number keys press the first nine, on Home only.
  if (!phone) {
    const before = await lamps(page);
    for (const tab of ['Clock', 'Rooms'] as const) {
      await goTo(page, tab, false);
      await page.keyboard.press('1');
      await page.waitForTimeout(400);
      expect(await lamps(page)).toEqual(before);
    }
    await goTo(page, 'Home', false);
    await settled(page);
    await page.keyboard.press('1');
    await expect.poll(() => lamps(page, 'living')).toEqual([40, 40, 40, 40]);
  }
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  await settled(page);
  expect(await drawnAtRest(page, 1000)).toBe(0);
  expect(errors).toEqual([]);
});

test('a room on and off: two presses on a phone, one on a computer', async ({ page }, info) => {
  await start(page);
  const c = counter();
  if (isPhone(info)) {
    await openRoom(page, c);
    await c.tap(room(page, 'Living room').getByRole('switch', { name: 'All of Living room' }));
  } else {
    await c.tap(page.locator('.side-room').getByRole('switch', { name: 'Living room' }));
  }
  await expect.poll(() => lamps(page, 'living')).toEqual([0, 0, 0, 0]);
  expect(c.taps).toBe(isPhone(info) ? 2 : 1);
  await expect(bar(page)).toBeVisible();
});

test('a room to 40 % and 2700 K: three presses, and it is kept in two more', async ({ page }, info) => {
  const errors = watchErrors(page);
  await start(page);
  const c = counter();
  await openRoom(page, c);
  const plate = room(page, 'Living room');
  await c.tap(plate.getByRole('button', { name: /Low/ }));
  await c.tap(plate.getByRole('button', { name: /Warm/ }));
  await expect.poll(() => lamps(page, 'living')).toEqual([40, 40, 40, 40]);
  await expect.poll(() => mireks(page, 'living')).toEqual([370]);
  expect(c.taps).toBe(3);
  await stopsMoving(plate);
  await shot(page, info, 'room');
  // On a phone the light is all there without scrolling.
  if (isPhone(info)) await expect(plate.getByRole('button', { name: 'Keep this' })).toBeInViewport({ ratio: 0.99 });

  const keep = counter();
  await keep.tap(plate.getByRole('button', { name: 'Keep this' }));
  await expect(plate.getByRole('textbox', { name: 'Name' })).toHaveValue('Living room 40 % 2700 K');
  await shot(page, info, 'keep');
  await keep.tap(plate.getByRole('button', { name: 'Save' }));
  await expect(bar(page)).toContainText('Button saved.');
  expect(keep.taps).toBe(2);
  if (!isPhone(info)) await expect(buttons(page).getByRole('button', { name: /Living room/ })).toHaveCount(2);
  expect(await page.evaluate(() => window.__lumenStore!.get().prefs.shortcuts.at(-1)!.action)).toEqual({ type: 'set', groupId: 'living', on: true, brightness: 40, kelvin: 2700 });
  // And it can be put on the phone: three steps and its own page.
  await plate.getByRole('button', { name: 'Put on my phone' }).click();
  await expect(plate.locator('.phone-steps a')).toHaveAttribute('href', /^\/go\/s-/);
  await shot(page, info, 'phone-steps');
  if (isPhone(info)) {
    await page.evaluate(() => window.__lumenStore!.setFocusRoom(null));
    await openButtons(page);
    await expect(buttons(page).getByRole('button', { name: /Living room/ })).toHaveCount(2);
  }
  expect(errors).toEqual([]);
});

test('a room to exact numbers: typed Kelvin and typed percent', async ({ page }, info) => {
  await start(page);
  const phone = isPhone(info);
  const c = counter();
  await openRoom(page, c);
  const plate = room(page, 'Living room');
  await c.tap(plate.getByRole('button', { name: /K, type a number$/ }));
  if (phone) for (const d of ['3', '1', '5', '0']) await c.tap(plate.getByRole('button', { name: d, exact: true }));
  else await page.keyboard.type('3150');
  await shot(page, info, 'pad');
  if (phone) await c.tap(plate.getByRole('button', { name: 'Done' }));
  else await page.keyboard.press('Enter');
  await expect.poll(() => mireks(page, 'living')).toEqual([317]);
  expect(c.taps).toBeLessThanOrEqual(phone ? 7 : 3);
  await expect(plate.getByRole('button', { name: /3150 K, type a number$/ })).toBeVisible();
  await page.keyboard.press('Escape');

  const b = counter();
  await openRoom(page, b);
  await b.tap(plate.getByRole('button', { name: /%, type a number$/ }));
  if (phone) for (const d of ['3', '5']) await b.tap(plate.getByRole('button', { name: d, exact: true }));
  else await page.keyboard.type('35');
  if (phone) await b.tap(plate.getByRole('button', { name: 'Done' }));
  else await page.keyboard.press('Enter');
  await expect.poll(() => lamps(page, 'living')).toEqual([35, 35, 35, 35]);
  expect(b.taps).toBeLessThanOrEqual(phone ? 5 : 3);
});

test('a room to a colour: three presses', async ({ page }, info) => {
  await start(page);
  const c = counter();
  await openRoom(page, c);
  const plate = room(page, 'Living room');
  await c.tap(plate.getByRole('button', { name: 'Colour', exact: true }));
  await shot(page, info, 'colour');
  await c.tap(plate.getByRole('button', { name: 'Red' }));
  expect(c.taps).toBe(3);
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().home!.lights.filter((l) => l.roomId === 'living' && l.supports.color).every((l) => !!l.xy && l.xy.x > 0.6))).toBe(true);
  await expect(bar(page)).toContainText('Living room is red.');
  await plate.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(plate.getByRole('button', { name: 'Keep this' })).toBeVisible();
});

test('a new button from nothing: six presses, and on a phone one to the buttons', async ({ page }, info) => {
  const errors = watchErrors(page);
  await start(page);
  const c = counter();
  if (isPhone(info)) await c.tap(page.locator('.calm-scene'));
  await openButtons(page);
  await c.tap(buttons(page).getByRole('button', { name: 'New button' }));
  const sheet = page.getByRole('dialog', { name: 'New button' });
  await expect(sheet.getByRole('heading', { name: 'Which room?' })).toBeVisible();
  await stopsMoving(sheet);
  await expect.poll(() => sheet.locator('.photo[data-empty]').count(), { timeout: 30_000 }).toBeLessThan(3).catch(() => {});
  await shot(page, info, 'which-room');
  await c.tap(sheet.getByRole('button', { name: 'Kitchen' }));
  await expect(sheet.getByText('Set the light, then press Keep this.')).toBeVisible();
  await c.tap(sheet.getByRole('button', { name: /Bright/ }));
  await c.tap(sheet.getByRole('button', { name: /Candle/ }));
  await expect.poll(async () => [...new Set(await lamps(page, 'kitchen'))]).toEqual([70]);
  await expect.poll(async () => (await mireks(page, 'kitchen')).every((m) => m! >= 454)).toBe(true);
  await shot(page, info, 'new-light');
  await c.tap(sheet.getByRole('button', { name: 'Keep this' }));
  await c.tap(sheet.getByRole('button', { name: 'Save' }));
  await expect(sheet).toHaveCount(0);
  expect(c.taps).toBe(isPhone(info) ? 7 : 6);
  await expect(bar(page)).toContainText('Button saved.');
  await expect(buttons(page).getByRole('button', { name: /Kitchen/ })).toBeVisible();
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  // Undo takes the new button away again.
  await bar(page).getByRole('button', { name: 'Undo' }).click();
  await expect(buttons(page).getByRole('button', { name: /Kitchen/ })).toHaveCount(0);
  if (isPhone(info)) await closeSheet(page);
  expect(errors).toEqual([]);
});

test('a button’s own page: Turn on, Undo, and a button that is gone', async ({ page }, info) => {
  const errors = watchErrors(page);
  // The gone one first: leaving Home for another address cancels its pictures, which WebKit reports as errors.
  await page.goto('/go/not-there?demo=1');
  await expect(page.getByRole('heading', { name: 'This button is gone.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Lumen' })).toBeVisible();

  await page.goto('/go/demo-cosy?demo=1');
  const key = page.getByRole('button', { name: 'Turn on' });
  await expect(key).toBeVisible();
  expect((await key.boundingBox())!.height).toBeGreaterThanOrEqual(63.5);
  await expect(page.getByRole('heading', { name: 'Living room 40 % 2700 K' })).toHaveCount(1);
  await shot(page, info, 'go');
  await key.click();
  await expect(page.getByRole('status').filter({ hasText: 'Done' })).toBeVisible();
  await expect.poll(() => lamps(page, 'living')).toEqual([40, 40, 40, 40]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Put back.' })).toBeVisible();
  await page.getByRole('link', { name: 'Open Lumen' }).click();
  await openButtons(page);
  expect(errors).toEqual([]);
});

test('in the installed app, “Put on my phone” switches nothing and has no link to press', async ({ page }, info) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { configurable: true, value: true }));
  await start(page);
  await goTo(page, 'Scenes', isPhone(info));
  const before = await lamps(page);
  const mine = page.getByRole('region', { name: 'My buttons' });
  await mine.getByRole('button', { name: 'Change', exact: true }).click();
  await mine.getByRole('group', { name: 'Living room 40 % 2700 K' }).getByRole('button', { name: 'Change' }).click();
  const sheet = page.getByRole('dialog', { name: 'Change this button' });
  await sheet.getByRole('button', { name: 'Put on my phone' }).click();
  await expect(sheet.getByRole('textbox', { name: 'Link to this button' })).toHaveValue(/\/go\/demo-cosy$/);
  await expect(sheet.locator('.phone-steps a')).toHaveCount(0);
  if (!isPhone(info)) await expect(sheet.getByRole('img', { name: /QR code/ })).toBeVisible();
  await sheet.locator('.phone-steps').scrollIntoViewIfNeeded();
  await shot(page, info, 'phone-steps-installed');
  // What the button does can be changed there, with the lamps left as they are.
  await sheet.locator('.keep-does').click();
  const low = sheet.getByRole('button', { name: /Full/ });
  await low.scrollIntoViewIfNeeded();
  await low.click();
  await sheet.locator('.button-does').scrollIntoViewIfNeeded();
  await shot(page, info, 'change-does');
  expect(await noSideScroll(page)).toBeLessThanOrEqual(0);
  const small = await sheet.locator('button, input').evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    return { name: e.getAttribute('aria-label') ?? e.textContent, type: (e as HTMLInputElement).type, size: Math.min(r.width, r.height) };
  }).filter((x) => x.size > 0 && x.size < 47.5 && x.type !== 'range'));
  expect(small).toEqual([]);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);
  expect(await lamps(page)).toEqual(before);
});

test('with reduced motion nothing here moves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await start(page);
  await openButtons(page);
  await buttons(page).getByRole('switch', { name: 'All lamps' }).click();
  await expect(bar(page)).toBeVisible();
  const moving = await page.locator('.buttons-row, .buttons-row *, .calm-bar, .calm-bar *, .calm-sheet, .calm-sheet *, .undo-bar, .undo-bar *').evaluateAll((els) => els.filter((e) => {
    const s = getComputedStyle(e), after = getComputedStyle(e, '::after');
    const long = (d: string) => d.split(',').some((x) => parseFloat(x) > 0.02);
    return long(s.transitionDuration) || long(after.transitionDuration) || s.animationName !== 'none';
  }).map((e) => e.className));
  expect(moving).toEqual([]);
});

/** Wholly on the screen, with nothing lying over it: its middle and near its edges are its own. */
const inReach = (key: Locator) => key.evaluate((e) => {
  const r = e.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= innerHeight && [[0.5, 0.5], [0.5, 0.12], [0.5, 0.88], [0.12, 0.5], [0.88, 0.5]].every(([x, y]) => {
    const at = document.elementFromPoint(r.left + r.width * x!, r.top + r.height * y!);
    return !!at && (at === e || e.contains(at));
  });
});

test('on a small phone the room’s keys, the lamp’s Colour key and Put on my phone are all in reach', async ({ page }, info) => {
  test.skip(!isPhone(info), 'a phone screen');
  await page.setViewportSize({ width: 375, height: 667 });
  await start(page);
  for (const key of ['.calm-auto', '.calm-scene', '.calm-more']) await expect.poll(() => inReach(page.locator(key)), { message: key }).toBe(true);
  await shot(page, info, 'small-home');
  await openButtons(page);
  const fresh = buttons(page).getByRole('button', { name: 'New button' });
  await fresh.scrollIntoViewIfNeeded();
  await expect.poll(() => inReach(fresh)).toBe(true);
  await shot(page, info, 'small-sheet');
  await closeSheet(page);
  const c = counter();
  await openRoom(page, c);
  const plate = room(page, 'Living room');
  for (const name of ['Colour', 'Keep this']) {
    await expect.poll(() => inReach(plate.getByRole('button', { name, exact: true })), { message: name }).toBe(true);
  }
  await shot(page, info, 'small-room');
  await c.tap(plate.getByRole('button', { name: /Low/ }));
  await c.tap(plate.getByRole('button', { name: 'Colour', exact: true }));
  // The page starts at its top: its first key is under its title, not scrolled away.
  await expect.poll(() => plate.locator('.room-body').evaluateAll((els) => els.map((e) => e.scrollTop).reduce((a, b) => a + b, 0))).toBe(0);
  await plate.getByRole('button', { name: 'Back', exact: true }).click();
  await c.tap(plate.getByRole('button', { name: 'Keep this' }));
  await plate.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => inReach(plate.getByRole('button', { name: 'Put on my phone' }))).toBe(true);
  await shot(page, info, 'small-kept');

  // A lamp of the room, from its row.
  await plate.locator('.light-row-btn', { hasText: 'Arc lamp' }).click();
  const lampPanel = page.getByRole('dialog', { name: /controls$/ });
  await stopsMoving(lampPanel);
  await expect.poll(() => inReach(lampPanel.getByRole('button', { name: 'Colour', exact: true }))).toBe(true);
  await shot(page, info, 'small-lamp');
});
