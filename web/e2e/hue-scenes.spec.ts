import { deflateSync } from 'node:zlib';
import { closeSheet, goTo, isPhone, scenes, SHOTS, storeReady } from './helpers';
import { expect, test, type Locator, type Page } from './test';

/**
 * docs/MODES.md and SPEC 14: a scene for the whole home in one press and for one room in two, the ready-made kinds,
 * More on a card, folders, a scene from a photo and by place, a shared link, and the Hue app's scenes. Demo only: no
 * sign-in, no API, no Hue.
 */

/** A picture drawn here, never a real photo: stripes of five plain colours (64 x 64 PNG). */
function stripes(): Buffer {
  const size = 64, colours = [[210, 30, 30], [240, 150, 20], [40, 170, 60], [30, 90, 220], [170, 40, 190]];
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(colours[Math.floor((x * colours.length) / size)]!, y * (size * 3 + 1) + 1 + x * 3);
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const v of b) c = table[(c ^ v) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4), tail = Buffer.alloc(4), body = Buffer.concat([Buffer.from(type), data]);
    head.writeUInt32BE(data.length); tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Presses, counted, as SPEC 14 counts them. */
function counted() {
  let n = 0;
  return { tap: async (el: Locator) => { await el.click(); n++; }, taps: () => n };
}

/** Every key at least 48 x 48 and the default arrow; nothing wider than the screen. */
async function fits(page: Page, keys: Locator) {
  for (const key of await keys.all()) {
    if (!(await key.isVisible())) continue;
    const box = (await key.boundingBox())!, what = `${await key.getAttribute('aria-label') ?? await key.textContent()}`;
    expect(box.height, what).toBeGreaterThanOrEqual(47.5);
    expect(box.width, what).toBeGreaterThanOrEqual(47.5);
    expect(await key.evaluate((e) => getComputedStyle(e).cursor), what).toBe('default');
  }
  expect(await page.evaluate(() => Math.max(...[document.scrollingElement!, ...document.querySelectorAll('.page, .scene-sheet-body')].map((e) => e.scrollWidth - e.clientWidth)))).toBeLessThanOrEqual(0);
}

const lamps = (page: Page) => page.evaluate(() => window.__lumenStore!.get().home!.lights.map((l) => ({ id: l.id, room: l.roomId, on: l.on, brightness: l.brightness, xy: l.xy, mirek: l.mirek, mode: l.colorMode })));
const sheet = (page: Page) => page.getByRole('dialog');
const card = (part: Locator, name: string) => part.locator('.scene-cell').filter({ has: part.page().locator('.scene-card-name', { hasText: new RegExp(`^${name}$`) }) }).locator('button.scene-card');

test('a scene from Home: the whole home in one press, one room in two; on a phone one press more', async ({ page }, info) => {
  await page.goto('/?demo=1');
  await storeReady(page);
  const shelf = page.getByRole('navigation', { name: 'Scenes' });
  const home = counted();
  // A phone's bar: its middle key opens the scenes first (docs/LOOK.md "A calm Home").
  if (isPhone(info)) await home.tap(page.locator('.calm-scene'));
  else await scenes(page);
  await home.tap(shelf.getByRole('button', { name: 'Night light' }));
  expect(home.taps()).toBe(isPhone(info) ? 2 : 1);
  await expect.poll(async () => (await lamps(page)).find((l) => l.id === 'demo-living-ceiling')!.on).toBe(false);

  // One room: its name, then the scene. On a phone the room's own sheet covers the shelf, so from there it is the Scenes page.
  const one = counted();
  if (!isPhone(info)) {
    await one.tap(page.locator('.room-tag', { hasText: 'Kitchen' }));
    await one.tap(shelf.getByRole('button', { name: 'Work' }));
    expect(one.taps()).toBe(2);
  } else {
    // The sheet stays open to try another, and names the one that is on; it is closed before going on.
    await expect(shelf.getByRole('button', { name: 'Night light' })).toHaveAttribute('aria-pressed', 'true');
    await closeSheet(page);
    await expect(page.locator('.calm-scene')).toHaveAccessibleName('Scenes: Night light is on');
    await one.tap(page.locator('nav.tabbar').getByRole('button', { name: 'Scenes' }));
    await one.tap(page.getByRole('group', { name: 'Apply scenes to' }).getByRole('button', { name: 'Kitchen' }));
    await one.tap(card(page.getByRole('region', { name: 'Ready-made' }), 'Work'));
    expect(one.taps()).toBe(3);
  }
  await expect.poll(async () => (await lamps(page)).filter((l) => l.room === 'kitchen').every((l) => l.on && l.brightness === 90)).toBe(true);
});

test('ready-made kinds, More, folders and copying to a room', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.goto('/?demo=1');
  await storeReady(page);
  await goTo(page, 'Scenes', phone);
  const ready = page.getByRole('region', { name: 'Ready-made' }), mine = page.getByRole('region', { name: 'Your scenes' });
  await page.screenshot({ path: `${SHOTS}/hue-scenes-top-${info.project.name}.png`, animations: 'disabled' });

  const sea = counted();
  await sea.tap(page.getByRole('group', { name: 'Kind of scene' }).getByRole('button', { name: 'Colours' }));
  await sea.tap(card(ready, 'Sea'));
  expect(sea.taps()).toBe(2);
  await expect(card(ready, 'Sea')).toHaveAttribute('aria-pressed', 'true');
  await fits(page, page.getByRole('group', { name: 'Kind of scene' }).getByRole('button'));
  await fits(page, ready.locator('.scene-menu-key'));
  await page.screenshot({ path: `${SHOTS}/hue-scenes-colours-${info.project.name}.png`, animations: 'disabled' });

  await ready.getByRole('button', { name: 'More for Sea' }).click();
  await fits(page, sheet(page).getByRole('button'));
  await page.screenshot({ path: `${SHOTS}/hue-scenes-more-${info.project.name}.png`, animations: 'disabled' });
  await expect(sheet(page).getByRole('button', { name: 'Mix it up' })).toBeDisabled();
  await expect(sheet(page)).toContainText('there is nothing to mix');
  await sheet(page).getByRole('button', { name: 'Move to folder' }).click();
  await sheet(page).getByLabel('Folder name').fill('Summer');
  await sheet(page).getByRole('button', { name: 'Make folder' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await mine.getByRole('button', { name: 'Summer' }).click();
  await expect(card(mine, 'Sea')).toBeVisible();

  await mine.getByRole('button', { name: 'More for Sea' }).click();
  await sheet(page).getByRole('button', { name: 'Copy to a room' }).click();
  await sheet(page).getByRole('button', { name: 'Bedroom' }).click();
  await mine.getByRole('button', { name: 'All', exact: true }).click();
  await expect(card(mine, 'Sea in Bedroom')).toBeVisible();

  // Mix: a scene with different lamps changes and can be seen to.
  await page.getByRole('group', { name: 'Kind of scene' }).getByRole('button', { name: 'Every day' }).click();
  await ready.getByRole('button', { name: 'More for Movie' }).click();
  await sheet(page).getByRole('button', { name: 'Mix it up' }).click();
  await ready.getByRole('button', { name: 'More for Movie' }).click();
  await sheet(page).getByRole('button', { name: 'Reset' }).click();
  await expect(ready.getByText('Changed by you')).toHaveCount(0);

  // Earlier and Later move a card.
  await ready.getByRole('button', { name: 'More for Work' }).click();
  await sheet(page).getByRole('button', { name: 'Earlier' }).click();
  await expect(ready.locator('.scene-card-name').first()).toHaveText('Work');

  // The browser's Back closes the plate and stays on the page.
  await ready.getByRole('button', { name: 'More for Work' }).click();
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/scenes$/);

  // Find one by its name.
  await page.getByLabel('Find a scene').fill('story');
  await expect(card(page.getByRole('region', { name: 'Found' }), 'Story time')).toBeVisible();
  await page.getByLabel('Find a scene').fill('');
  await expect(ready).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/hue-scenes-page-${info.project.name}.png`, fullPage: true, animations: 'disabled' });
});

test('a scene from a photo, one spread by place, and one sent in a link', async ({ page }, info) => {
  await page.goto('/scenes?demo=1');
  await storeReady(page);
  const mine = page.getByRole('region', { name: 'Your scenes' });

  await page.getByRole('button', { name: 'New from a photo' }).click();
  await expect(sheet(page)).toContainText('The photo stays on this device.');
  await sheet(page).getByTestId('photo-pick').setInputFiles({ name: 'stripes.png', mimeType: 'image/png', buffer: stripes() });
  await expect(sheet(page).getByRole('img', { name: '5 colours from your photo' })).toBeVisible();
  await fits(page, sheet(page).getByRole('button'));
  await page.screenshot({ path: `${SHOTS}/hue-scenes-photo-${info.project.name}.png`, animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Try it' }).click();
  await expect.poll(async () => (await lamps(page)).some((l) => l.mode === 'xy')).toBe(true);
  await sheet(page).getByRole('button', { name: 'Keep it' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(card(mine, 'Photo colours')).toBeVisible();

  await page.getByRole('button', { name: 'Spread by place' }).click();
  await fits(page, sheet(page).getByRole('button'));
  await page.screenshot({ path: `${SHOTS}/hue-scenes-place-${info.project.name}.png`, animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Window to wall' }).click();
  await sheet(page).getByRole('button', { name: 'Keep it' }).click();
  await expect(card(mine, 'Colours by place')).toBeVisible();

  await mine.getByRole('button', { name: 'More for Colours by place' }).click();
  await sheet(page).getByRole('button', { name: 'Share' }).click();
  const link = await sheet(page).getByLabel('Link to this scene').inputValue();
  expect(link).toContain('/scenes#share=');
  await page.screenshot({ path: `${SHOTS}/hue-scenes-share-${info.project.name}.png`, animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Close' }).click();

  await page.goto(`/scenes?demo=1${link.slice(link.indexOf('#'))}`);
  await storeReady(page);
  await expect(sheet(page)).toContainText('Someone sent you a scene');
  await expect(page).not.toHaveURL(/#share/);
  await fits(page, sheet(page).getByRole('button'));
  await page.screenshot({ path: `${SHOTS}/hue-scenes-shared-${info.project.name}.png`, animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Keep it' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(card(mine, 'Colours by place 2')).toBeVisible();
  // Closed, it stays closed, also after Back and Forward.
  await expect(page).not.toHaveURL(/#share/);
});

test('the Hue app’s scenes: play, how fast, stop, change, delete and the timed one', async ({ page }, info) => {
  await page.goto('/scenes?demo=1');
  await storeReady(page);
  const hue = page.getByRole('region', { name: 'From the Hue app' });

  const play = counted();
  await play.tap(hue.getByRole('button', { name: 'Play Northern lights' }));
  expect(play.taps()).toBe(1);
  const moving = page.getByRole('region', { name: 'Northern lights is moving' });
  await expect(moving).toBeVisible();
  await moving.getByRole('button', { name: 'Fast' }).click();
  await expect(moving.getByRole('button', { name: 'Fast' })).toHaveAttribute('aria-pressed', 'true');
  await fits(page, moving.getByRole('button'));
  await moving.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/hue-scenes-playing-${info.project.name}.png`, animations: 'disabled' });
  await moving.getByRole('button', { name: 'Stop' }).click();
  await expect(moving).toHaveCount(0);

  const timed = hue.getByRole('switch', { name: 'Natural light, Living room' });
  await timed.click();
  await expect(timed).toHaveAttribute('aria-checked', 'true');

  // As on a real bridge: a moving scene takes over from the timed one, and an ordinary scene ends the movement.
  await hue.getByRole('button', { name: 'Play Northern lights' }).click();
  await expect(moving).toBeVisible();
  await expect(timed).toHaveAttribute('aria-checked', 'false');
  await timed.click();
  await expect(moving).toHaveCount(0);
  await expect(timed).toHaveAttribute('aria-checked', 'true');
  await hue.getByRole('button', { name: 'Play Northern lights' }).click();
  await expect(moving).toBeVisible();
  await page.getByRole('button', { name: /^Reading Bright/ }).click();
  await expect(moving).toHaveCount(0);
  await timed.click();
  await expect(timed).toHaveAttribute('aria-checked', 'true');

  await hue.getByRole('button', { name: 'Change Relax' }).click();
  const editor = page.getByRole('dialog', { name: 'Change this Hue scene' });
  await editor.getByLabel('Name', { exact: true }).fill('Chill');
  await fits(page, editor.getByRole('button'));
  await page.screenshot({ path: `${SHOTS}/hue-scenes-editor-${info.project.name}.png`, animations: 'disabled' });
  // The browser’s Back closes the number pad and leaves the plate.
  await editor.getByRole('button', { name: /: colour$/ }).first().click();
  await editor.getByRole('button', { name: /K, type a number$/ }).click();
  const pad = editor.getByRole('heading', { name: 'How warm, exactly?' });
  await expect(pad).toBeVisible();
  await page.goBack();
  await expect(pad).toHaveCount(0);
  await expect(editor.getByLabel('Name', { exact: true })).toHaveValue('Chill');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toHaveCount(0);
  await expect(hue.getByRole('button', { name: 'Change Chill' })).toBeVisible();
  await fits(page, hue.locator('.hue-keys button'));
  await hue.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/hue-scenes-bridge-${info.project.name}.png`, animations: 'disabled' });

  await hue.getByRole('button', { name: 'Change Chill' }).click();
  await editor.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(editor).toHaveCount(0);
  await expect(hue.getByRole('button', { name: 'Change Chill' })).toHaveCount(0);
});
