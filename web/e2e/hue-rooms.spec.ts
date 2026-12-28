/**
 * Rooms, groups of lamps and a room's own screen (CONTRACT.md "v1.29 Groups", docs/LOOK.md "Pages"), in the demo home.
 */
import { expect, test, type Locator, type Page } from './test';
import { goTo, isPhone, settled, SHOTS, storeReady } from './helpers';

/** Presses are counted: the design's tap counts are part of what is checked. */
let taps = 0;
const tap = async (target: Locator) => { taps++; await target.click(); };

test.beforeEach(async ({ page }) => {
  taps = 0;
  await page.goto('/?demo=1');
  await storeReady(page);
});

const main = (page: Page) => page.locator('main');
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: `${SHOTS}/hue-rooms-${name}-${project}.png`, animations: 'disabled' });
const lampsOn = (page: Page, room: string) => page.evaluate((id) => {
  const s = window.__lumenStore!.get();
  return s.home!.rooms.find((r) => r.id === id)!.lightIds.filter((l) => s.pending[l]?.target.on ?? s.home!.lights.find((x) => x.id === l)!.on).length;
}, room);
const noSideScroll = async (page: Page) => expect(await page.locator('main .page').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
/** Every key on this page of its own is at least 48 px both ways. */
const smallKeys = (page: Page, within: string) => page.locator(`${within} :is(button, input.input)`).evaluateAll((els) => els.flatMap((e) => {
  const r = e.getBoundingClientRect();
  return r.width && (r.width < 47.5 || r.height < 47.5) ? [`${e.getAttribute('aria-label') ?? e.textContent?.trim()} ${Math.round(r.width)}x${Math.round(r.height)}`] : [];
}));

test('a room off and on: 2 taps on a phone, 1 on a computer', async ({ page }, info) => {
  const phone = isPhone(info);
  expect(await lampsOn(page, 'living')).toBeGreaterThan(0);
  if (phone) {
    await tap(page.locator('nav.tabbar').getByRole('button', { name: 'Rooms' }));
    await tap(main(page).getByRole('switch', { name: 'Living room', exact: true }));
    expect(taps).toBe(2);
  } else {
    await tap(page.locator('aside.sidebar').getByRole('switch', { name: 'Living room', exact: true }));
    expect(taps).toBe(1);
  }
  await expect.poll(() => lampsOn(page, 'living')).toBe(0);
});

test('the Rooms page: cards, search, sizes and keys', async ({ page }, info) => {
  const phone = isPhone(info);
  await goTo(page, 'Rooms', phone);
  await expect(page.locator('.room-panel-name').filter({ hasText: 'Sofa corner' })).toBeVisible();
  await expect(page.locator('.room-panel-name').filter({ hasText: 'Reading spots' })).toBeVisible();
  await noSideScroll(page);
  await settled(page); // nothing is drawn while the page stands
  await shot(page, 'list', info.project.name);

  // Search: a lamp opens its panel, a room its screen.
  const find = page.getByRole('textbox', { name: 'Find a lamp, room or scene' });
  await find.fill('read');
  await expect(page.locator('.rooms-hit').first()).toBeVisible();
  expect((await page.locator('.rooms-hit').first().boundingBox())!.height).toBeGreaterThanOrEqual(56);
  await shot(page, 'search', info.project.name);
  await page.locator('.rooms-hit', { hasText: 'Reading lamp' }).click();
  await expect(page.locator('.page + .inspector .insp-name')).toHaveText('Reading lamp');
  // The panel stays in its place however far the list is scrolled; on a phone it stands on the tab bar.
  await page.locator('.rooms-page').evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect.poll(async () => {
    const panel = (await page.locator('.page + .inspector').boundingBox())!;
    const floor = phone ? (await page.locator('nav.tabbar').boundingBox())!.y : page.viewportSize()!.height;
    return panel.y >= 0 && (phone ? Math.abs(panel.y + panel.height - floor) <= 1 : panel.y + panel.height <= floor);
  }).toBe(true);
  await page.keyboard.press('Escape');
  await find.fill('kitch');
  await page.locator('.rooms-hit', { hasText: 'Room' }).first().click();
  await expect(page).toHaveURL(/\/rooms\/kitchen/);
  await expect(page.getByRole('heading', { level: 1, name: 'Kitchen' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();

  // The size is kept on the device.
  await page.getByRole('button', { name: 'Small cards' }).click();
  await expect(page.locator('.room-panel')).toHaveCount(0);
  await page.reload();
  await storeReady(page);
  await expect(page.getByRole('button', { name: 'Small cards' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Big cards' }).click();
  await expect(page.locator('.room-panel').first()).toBeVisible();

  expect(await smallKeys(page, '.rooms-tools')).toEqual([]);
  expect(await smallKeys(page, '.rooms-foot')).toEqual([]);
  await page.locator('.rooms-foot').scrollIntoViewIfNeeded();
  await shot(page, 'foot', info.project.name);
});

test("a room's screen: open it, its parts, move them", async ({ page }, info) => {
  const phone = isPhone(info);
  await goTo(page, 'Rooms', phone);
  await main(page).locator('.room-panel', { hasText: 'Living room' }).first().getByRole('button', { name: 'Open: colour and warmth' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Living room' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change room' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Scenes from the Hue app' }).getByRole('button', { name: 'Relax', exact: true })).toBeVisible();
  await noSideScroll(page);
  await shot(page, 'room', info.project.name);
  expect(await smallKeys(page, '.room-head')).toEqual([]);
  expect(await smallKeys(page, '.room-part[data-part="scenes"]')).toEqual([]);

  // One press: the Hue app's scene.
  await page.getByRole('group', { name: 'Scenes from the Hue app' }).getByRole('button', { name: 'Relax', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().home!.lights.find((l) => l.id === 'demo-living-arc')!.brightness)).toBe(45);

  await page.getByRole('button', { name: 'Put lamps in order' }).click();
  await page.getByRole('button', { name: 'Move Arc lamp up' }).click();
  expect(await smallKeys(page, '.room-part[data-part="lamps"]')).toEqual([]);
  await shot(page, 'lamp-order', info.project.name);
  await page.locator('.room-part[data-part="lamps"]').getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.room-part[data-part="lamps"] .light-row-name').first()).toHaveText('Arc lamp');

  await page.getByRole('button', { name: 'Move these parts' }).click();
  await page.getByRole('button', { name: 'Move Lamps up' }).click();
  await shot(page, 'parts', info.project.name);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.room-part[data-part="scenes"], .room-part[data-part="lamps"]').first()).toHaveAttribute('data-part', 'lamps');
  await noSideScroll(page);
  await page.locator('main').getByRole('button', { name: 'Rooms', exact: true }).click();
  await expect(page).toHaveURL(/\/rooms(\?|$)/);
});

test('change a room: name, kind, lamps, delete asks first', async ({ page }, info) => {
  const phone = isPhone(info);
  await goTo(page, 'Rooms', phone);
  await main(page).locator('.room-panel', { hasText: 'Bedroom' }).first().getByRole('button', { name: 'Open: colour and warmth' }).click();
  await page.getByRole('button', { name: 'Change room' }).click();
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Bedroom');
  await name.fill('Sleep room');
  await page.getByRole('button', { name: 'Office', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Desk lamp' }).click();
  await expect(page.getByText('Moves here from Office')).toBeVisible();
  await noSideScroll(page);
  expect(await smallKeys(page, '.rooms-form')).toEqual([]);
  await shot(page, 'change', info.project.name);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sleep room' })).toBeVisible();

  await page.getByRole('button', { name: 'Change room' }).click();
  await page.getByRole('button', { name: 'Delete room' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('Delete Sleep room?');
  await expect(page.getByRole('alertdialog')).toContainText('Its lamps stay.');
  await shot(page, 'delete', info.project.name);
  await page.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();
  await expect(page.locator('.room-panel-name', { hasText: 'Sleep room' })).toHaveCount(0);
});

test('a new group of lamps, put in order, hidden and back', async ({ page }, info) => {
  const phone = isPhone(info);
  await goTo(page, 'Rooms', phone);
  await page.getByRole('button', { name: 'New group of lamps' }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Night lamps');
  await page.getByRole('checkbox', { name: 'Bedside left' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Night lamps' })).toBeVisible();
  // Back does not return to the form that was sent.
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Rooms' })).toBeVisible();

  await page.getByRole('button', { name: 'Put in order' }).click();
  await page.getByRole('button', { name: 'Move Kitchen up' }).click();
  await page.getByRole('button', { name: 'Hide Hallway' }).click();
  await noSideScroll(page);
  expect(await smallKeys(page, '.page-inner')).toEqual([]);
  await shot(page, 'order', info.project.name);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.room-panel-name', { hasText: 'Hallway' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Hidden (1)' }).click();
  await shot(page, 'hidden', info.project.name);
  await page.getByRole('button', { name: 'Show Hallway', exact: true }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.room-panel-name', { hasText: 'Hallway' })).toHaveCount(1);
});

test('a new room on a small phone: Save and why it rests are in sight over the tab bar', async ({ page }, info) => {
  test.skip(!isPhone(info), 'a phone screen');
  await page.setViewportSize({ width: 375, height: 667 });
  await goTo(page, 'Rooms', true);
  await page.getByRole('button', { name: 'New room' }).click();
  const save = page.getByRole('button', { name: 'Save' });
  const clear = () => save.evaluate((e) => {
    const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.bottom - 4);
    return r.top >= 0 && !!at && e.contains(at);
  });
  await expect.poll(clear).toBe(true);
  await expect(page.getByText('Give it a name first.')).toBeInViewport();
  await shot(page, 'new-small', info.project.name);
  await page.getByRole('textbox', { name: 'Name' }).fill('Play room');
  await page.getByRole('checkbox', { name: 'Desk lamp' }).click();
  await expect.poll(clear).toBe(true);
  await noSideScroll(page);
});
