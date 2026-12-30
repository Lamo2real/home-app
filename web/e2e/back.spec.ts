import { expect, test, type Page } from './test';
import { closeSheet, homeUp, goTo, isPhone, scenes, settled, SHOTS, viewKey } from './helpers';

// Back, the keyboard, Home without 3D (docs/LOOK.md "A room on Home") and high contrast's colour beads. Demo home: nothing reaches Hue.

const room = (page: Page, name = /lights$/) => page.getByRole('region', { name });
const lamp = (page: Page) => page.getByRole('dialog', { name: /controls$/ });
const walking = (page: Page) => page.evaluate(() => window.__lumen!.house!.walking);
const steps = (page: Page) => page.evaluate(() => { const s = history.state?.lumenHome; return s ? Number(!!s.room) + Number(!!s.lamp) + Number(s.walk) : null; });
const openRoom = (page: Page, id: string | null) => page.evaluate((r) => window.__lumenStore!.setFocusRoom(r), id);

async function open(page: Page) {
  await page.goto('/rooms?demo=1');
  await expect(page.getByRole('heading', { name: 'Rooms', level: 1 })).toBeVisible();
  await page.locator('nav.tabbar .tab, aside.sidebar .nav-item').filter({ hasText: 'Home', visible: true }).click();
  await homeUp(page);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
}

test('Back closes the walk, then the lamp, then the room, then goes to the page before', async ({ page }) => {
  await open(page);
  await openRoom(page, 'kitchen');
  await expect(room(page, /^Kitchen/)).toBeVisible();
  await room(page).locator('.light-row-btn').first().click();
  await expect(lamp(page)).toBeVisible();
  await page.goBack();
  await expect(lamp(page)).toHaveCount(0);
  await expect(room(page, /^Kitchen/)).toBeVisible();

  await room(page).getByRole('button', { name: /^Walk around/ }).click();
  await expect.poll(() => walking(page)).toBe(true);
  await page.goBack();
  await expect.poll(() => walking(page)).toBe(false);
  await expect(room(page, /^Kitchen/)).toBeVisible();

  await page.goBack();
  await expect(room(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  // Forward opens the room again.
  await page.goForward();
  await expect(room(page, /^Kitchen/)).toBeVisible();
  await page.goBack();
  await expect(room(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms/);
});

test('closed by its own key, the arrow or Escape, nothing is left for Back; room to room is one step', async ({ page }) => {
  await open(page);
  await openRoom(page, 'kitchen');
  await room(page).getByRole('button', { name: 'Next room' }).click();
  await expect(room(page, /^Kitchen/)).toHaveCount(0);
  await expect(room(page)).toBeVisible();
  await expect.poll(() => steps(page)).toBe(1);
  await room(page).locator('.light-row-btn').first().click();
  await expect.poll(() => steps(page)).toBe(2);
  await lamp(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect.poll(() => steps(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(room(page)).toHaveCount(0);
  await expect.poll(() => steps(page)).toBe(0);
  await openRoom(page, 'bath');
  await room(page).getByRole('button', { name: 'Back to the whole home' }).click();
  await expect.poll(() => steps(page)).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms/);
});

test('a reload shows the whole home with no steps left over; the tour and other pages go back to the room', async ({ page }, info) => {
  await open(page);
  await openRoom(page, 'kitchen');
  await expect.poll(() => steps(page)).toBe(1);
  await goTo(page, 'Plan', isPhone(info));
  await expect(page).toHaveURL(/\/plan$/);
  await page.goBack();
  if (isPhone(info)) { // a phone goes to the Plan by way of Settings, which is one more step back
    await expect(page).toHaveURL(/\/settings$/);
    await page.goBack();
  }
  await expect(room(page, /^Kitchen/)).toBeVisible();
  // The tour, and back from it.
  await page.evaluate(() => { history.pushState(null, '', '/tour'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(room(page)).toHaveCount(0);
  await page.goBack();
  await expect(room(page, /^Kitchen/)).toBeVisible();
  await expect.poll(() => steps(page)).toBe(1);
  await page.reload();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await expect.poll(() => steps(page)).toBe(0);
  await expect(room(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms/);
});

test('Outside closes the room and takes its step out, so Back goes to the page before', async ({ page }, info) => {
  await open(page);
  await openRoom(page, 'kitchen');
  await expect.poll(() => steps(page)).toBe(1);
  if (isPhone(info)) {
    // The room's plate takes the place of the bar with its keys on a phone: it is closed first.
    await expect(page.locator('.calm-bar')).toBeHidden();
    await room(page).getByRole('button', { name: 'Back to the whole home' }).click();
  }
  await (await viewKey(page, 'Show the whole building')).click();
  await expect.poll(() => steps(page)).toBe(0);
  await expect(room(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Go inside your home' })).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms/);
});

test('the keyboard goes into a panel it opened, and back to what opened it', async ({ page }, info) => {
  await open(page);
  const name = page.locator('.room-tag', { hasText: 'Kitchen' });
  await expect(name).toBeVisible();
  // A key was used last, as when you come to it with Tab.
  await page.keyboard.press('Shift');
  await name.focus();
  await page.keyboard.press('Enter');
  await expect(room(page, /^Kitchen/)).toBeFocused();
  await page.screenshot({ path: `${SHOTS}/back-room-keys-${info.project.name}.png` });
  const row = room(page).locator('.light-row-btn').first(), says = await row.locator('.light-row-name').textContent();
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(lamp(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(room(page).locator('.light-row-btn', { hasText: says! })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(name).toBeFocused();
  // By a lamp's mark on the home: the mark hides with the room, so the keyboard goes to the room's name.
  await page.keyboard.press('Enter');
  await expect(room(page, /^Kitchen/)).toBeFocused();
  await settled(page);
  const lampOf = await page.evaluate(() => window.__lumenStore!.get().layout.fixtures.find((f) => f.roomId === 'kitchen' && f.hueLightId)!.id);
  const mark = page.locator(`.hotspot[data-fixture="${lampOf}"]`);
  await mark.focus();
  await page.keyboard.press('Enter');
  await expect(lamp(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(mark).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(name).toBeFocused();
  const inside = page.getByRole('button', { name: 'Go inside your home' });
  if (isPhone(info)) {
    // Outside is under More: the keyboard goes into its sheet and comes back to More, outside and in again.
    const more = page.locator('.calm-more');
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'More' })).toBeFocused();
    await (await viewKey(page, 'Show the whole building')).focus();
    await page.keyboard.press('Enter');
    await expect(more).toBeFocused();
    await inside.focus({ timeout: 30_000 });
    await page.keyboard.press('Enter');
    await expect(inside).toHaveCount(0, { timeout: 30_000 });
    await expect(more).toBeFocused();
    return;
  }
  // Outside: on to Go inside, and back.
  await page.locator('.whole-building').focus();
  await page.keyboard.press('Enter');
  await expect(inside).toBeFocused({ timeout: 30_000 });
  await page.keyboard.press('Enter');
  await expect(page.locator('.whole-building')).toBeFocused({ timeout: 30_000 });
});

test('a finger or the mouse moves no keyboard place', async ({ page }) => {
  await open(page);
  await openRoom(page, 'kitchen');
  await room(page).locator('.light-row-btn').first().click();
  await expect(lamp(page)).toBeVisible();
  await expect(lamp(page)).not.toBeFocused();
});

test('a browser with no 3D: one plain sentence and the way to Rooms, and no key that does nothing', async ({ page }, info) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...more: unknown[]) {
      return /webgl/.test(kind) ? null : (real as (...a: unknown[]) => unknown).call(this, kind, ...more);
    } as typeof real;
  });
  await page.goto('/?demo=1');
  const note = page.getByTestId('home-no-3d');
  await expect(note).toContainText('can’t show your home in 3D');
  await expect(page.locator('.hotspot, .room-tag, .tap-hint, .whole-building, .view-switch')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Arrange lamps/ })).toHaveCount(0);
  if (isPhone(info)) {
    // More stays for what needs no 3D, with none of the keys for the view.
    await page.locator('.calm-more').click();
    await expect(page.getByRole('button', { name: 'Settings for automatic lamps' })).toBeVisible();
    await expect(page.getByRole('button', { name: /whole home|whole building|Arrange lamps|tour of your home/ })).toHaveCount(0);
    await closeSheet(page);
  }
  // A room picked in the list beside it still aims the scenes; there is nothing to walk into.
  await openRoom(page, 'kitchen');
  if (isPhone(info)) await scenes(page);
  await expect(page.getByText('Scenes change Kitchen only')).toBeVisible();
  await closeSheet(page);
  await expect(page.getByRole('button', { name: /^Walk/ })).toHaveCount(0);
  await openRoom(page, null);
  const key = note.getByRole('button', { name: 'Open Rooms' }), box = (await key.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(48);
  await page.screenshot({ path: `${SHOTS}/no-3d-${info.project.name}.png` });
  await key.click();
  await expect(page).toHaveURL(/\/rooms$/);
  // "Move my lamps" in Settings has nothing to drag on this Home: it goes on to the Plan, and Back leads to Settings,
  // with a room picked too (as the side wall's room key does).
  await openRoom(page, 'kitchen');
  await goTo(page, 'Settings', isPhone(info));
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /My home/ }).click();
  await page.getByRole('button', { name: 'Move my lamps' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  expect(await page.evaluate(() => window.__lumenStore!.get().editMode)).toBe(false);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/home$/);
  await goTo(page, 'Home', isPhone(info));
  await expect(note).toBeVisible();
  await expect(page.locator('.arrange-note')).toHaveCount(0);
});

test('a new scene is not thrown away by Back: it asks, and an unchanged one just closes', async ({ page }, info) => {
  await page.goto('/rooms?demo=1');
  await goTo(page, 'Scenes', isPhone(info));
  const editor = page.getByRole('dialog', { name: 'New scene' }), question = page.getByRole('alertdialog', { name: 'Throw this scene away?' });
  const fresh = page.getByRole('button', { name: 'New scene' });
  await fresh.click();
  await expect(editor).toBeVisible();
  await page.goBack();
  await expect(editor).toHaveCount(0);
  await expect(page).toHaveURL(/\/scenes$/);
  await fresh.click();
  await editor.getByLabel('Name', { exact: true }).fill('Pirates');
  await page.goBack();
  await expect(question).toBeVisible();
  // Back again is the safe answer: the question goes, the scene stays.
  await page.goBack();
  await expect(question).toHaveCount(0);
  await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('Pirates');
  await expect(page).toHaveURL(/\/scenes$/);
  await editor.getByRole('button', { name: 'Close', exact: true }).click();
  await question.getByRole('button', { name: 'Yes, throw it away' }).click();
  await expect(editor).toHaveCount(0);
  // Loaded again with the card open, its step is left over: it is taken out.
  await fresh.click();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Scenes', level: 1 })).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!history.state?.lumenCard)).toBe(false);
  // Nothing is left over: the next Back is the page before.
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms/);
});

test('Back with the time of day open closes it, and the room stays', async ({ page }, info) => {
  await open(page);
  if (isPhone(info)) {
    // The times are under More, which a room's plate stands in place of: Back closes the sheet and no more.
    await page.locator('.calm-more').click();
    await expect(page.locator('.calm-tod').first()).toBeVisible();
    await page.goBack();
    await expect(page.locator('.calm-sheet')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/rooms/);
    return;
  }
  await openRoom(page, 'kitchen');
  await expect.poll(() => steps(page)).toBe(1);
  const times = page.getByRole('listbox', { name: 'Time of day in the model' });
  await page.getByRole('button', { name: /^Time of day:/ }).click();
  await expect(times).toBeVisible();
  await page.goBack();
  await expect(times).toHaveCount(0);
  await expect(room(page, /^Kitchen/)).toBeVisible();
  await expect.poll(() => steps(page)).toBe(1);
  await page.goBack();
  await expect(room(page)).toHaveCount(0);
});

test('out of the tour, Back goes to the page before Home, not into the tour again', async ({ page }) => {
  await open(page);
  await (await viewKey(page, 'Take a tour of your home')).click();
  await expect(page).toHaveURL(/\/tour$/);
  await expect(page.getByRole('button', { name: 'Leave the tour' })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
  await homeUp(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms/);
});

test('Escape on the window card while walking closes the card, and you walk on', async ({ page }, info) => {
  await open(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  // Facing the living room's window, the glass under the centre dot (as in window-views.spec.ts).
  await page.evaluate((x) => window.__lumen!.house!.placeForTests([x, -2.6], 0, 0.2), isPhone(info) ? -3.6 : -3.82);
  await settled(page);
  const box = (await page.locator('.stage canvas').boundingBox())!;
  if (isPhone(info)) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const card = page.getByRole('dialog', { name: 'This window' });
  await expect(card).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  expect(await walking(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => walking(page)).toBe(false);
});

test('high contrast mode leaves the colour beads their own colours', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari has no high contrast mode');
  await page.emulateMedia({ forcedColors: 'active' });
  await open(page);
  await page.evaluate(() => {
    const s = window.__lumenStore!, id = s.get().home!.lights.find((l) => l.supports.color)!.id;
    s.select({ kind: 'light', id });
  });
  const beads = lamp(page).locator('.colour-bead > .opal');
  await expect(beads).toHaveCount(8);
  const looks = await beads.evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundImage));
  expect(looks.filter((l) => l === 'none')).toEqual([]);
  expect(new Set(looks).size).toBe(8);
});

test('on an upright phone Back closes what the bar opened, and a page opened from it leaves no dead step', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the bar is a phone\u2019s');
  await page.goto('/rooms?demo=1');
  await page.locator('nav.tabbar').getByRole('button', { name: 'Home' }).click();
  await homeUp(page);
  await page.locator('.calm-more').click();
  await expect(page.locator('.calm-sheet')).toBeVisible();
  await page.goBack();
  await expect(page.locator('.calm-sheet')).toHaveCount(0);
  await expect(page.locator('.calm-bar')).toBeVisible();
  // To a page of its own and back: one Back each.
  await page.locator('.calm-more').click();
  await page.getByRole('button', { name: 'Settings for automatic lamps' }).click();
  await expect(page).toHaveURL(/\/settings\/sun/);
  await page.goBack();
  await expect(page.locator('.calm-bar')).toBeVisible();
  await expect(page.locator('.calm-sheet')).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms/);
});
