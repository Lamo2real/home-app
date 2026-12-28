import { expect, test, type Page } from './test';
import { isPhone, layout, openPanel, openPlan, SHOTS, stopsMoving } from './helpers';

// The small bar next to what is picked, the menu behind its More (and a right-click), and the keys
// sheet (docs/LAYOUT-EDITOR.md "The bar, the menu and the keys").

const bar = (page: Page) => page.getByRole('toolbar', { name: 'What to do with it' });
const rotation = async (page: Page, id: string) => (await layout(page)).furniture.find((f) => f.id === id)?.rotation ?? 0;

async function pick(page: Page, id: string) {
  await page.evaluate((x) => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: x }), id);
}

test.beforeEach(async ({ page }) => { await openPlan(page); });

test('the bar next to a sofa: four big buttons with words; Turn, More and Make a copy work', async ({ page }, info) => {
  test.skip(isPhone(info), 'the phone has its own test');
  await pick(page, 'living-sofa');
  await expect(bar(page)).toBeVisible();
  await stopsMoving(bar(page));
  await expect(bar(page).getByRole('button')).toHaveText(['Turn', 'Copy', 'Delete', 'More']);
  for (const b of await bar(page).getByRole('button').all()) {
    const r = (await b.boundingBox())!;
    expect(r.width).toBeGreaterThanOrEqual(48);
    expect(r.height).toBeGreaterThanOrEqual(48);
    expect(await b.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
  }
  // It sits next to the sofa, not over it.
  const sofa = (await page.locator('[data-hit="furniture"][data-id="living-sofa"]').first().boundingBox())!;
  const b = (await bar(page).boundingBox())!;
  expect(b.y + b.height <= sofa.y || b.y >= sofa.y + sofa.height).toBe(true);
  await page.screenshot({ path: `${SHOTS}/plan-bar-${info.project.name}.png` });

  const before = await rotation(page, 'living-sofa');
  await bar(page).getByRole('button', { name: 'Turn' }).click();
  await expect.poll(() => rotation(page, 'living-sofa')).not.toBe(before);
  await page.evaluate(() => window.__lumenStore!.undoLayout());
  await expect.poll(() => rotation(page, 'living-sofa')).toBe(before);

  const count = (await layout(page)).furniture.length;
  await bar(page).getByRole('button', { name: 'More' }).click();
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Paste/ })).toBeDisabled(); // nothing copied yet
  await menu.getByRole('menuitem', { name: /Make a copy/ }).click();
  await expect(menu).toHaveCount(0);
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(count + 1);
});

test('a right-click on open floor offers Pick everything; many picked, the bar lines them up', async ({ page }, info) => {
  test.skip(isPhone(info), 'a phone has no right-click');
  const svg = (await page.getByRole('application', { name: /Floor plan/ }).boundingBox())!;
  const room = (await page.locator('[data-hit="room"]').first().boundingBox())!;
  // Left of the home, halfway down: open floor.
  await page.mouse.click(Math.max(svg.x + 12, room.x - 30), room.y + room.height / 2, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu.getByRole('menuitem', { name: /Pick everything/ })).toBeVisible();
  await menu.getByRole('menuitem', { name: /Pick everything/ }).click();
  await expect(page.locator('.plan-panel h2')).toHaveText(/\d+ things picked/);
  await expect(bar(page).getByRole('button')).toHaveText(['Line up', 'Copy', 'Delete', 'More']);
  await page.keyboard.press('Escape');

  // Two chairs, then the bar's Line up → Top edges. The second goes out to the side first, and the table away: lined up
  // where it stands it would land on the first or back into the table, which the plan refuses (plan-overlap.spec.ts).
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, furniture: l.furniture.filter((f) => f.id !== 'dining-table').map((f) => (f.id === 'dining-chair-3' ? { ...f, position: [0.89, 0, -1.57] } : f)) })));
  for (const id of ['dining-chair-1', 'dining-chair-3']) {
    const c = (await page.locator(`[data-hit="furniture"][data-id="${id}"]`).first().boundingBox())!;
    await page.keyboard.down('Shift');
    await page.mouse.click(c.x + c.width / 2, c.y + c.height / 2);
    await page.keyboard.up('Shift');
  }
  await expect(page.locator('.plan-panel h2')).toHaveText('2 things picked');
  await bar(page).getByRole('button', { name: 'Line up' }).click();
  const arrange = page.getByRole('menu', { name: 'Line up' });
  await expect(arrange.getByRole('menuitem', { name: 'Across' })).toBeDisabled(); // three or more
  await arrange.getByRole('menuitem', { name: 'Top edges' }).click();
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === 'dining-chair-3')!.position[2]).toBeCloseTo(-2.83, 5);
});

test('? shows every key in plain words; Esc closes it; the panel links to it', async ({ page }, info) => {
  test.skip(isPhone(info), 'keys');
  await page.getByRole('application', { name: /Floor plan/ }).focus();
  await page.keyboard.press('Shift+Slash');
  const sheet = page.getByRole('dialog', { name: 'Keys' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Pick everything.');
  await expect(sheet).toContainText('Turn it a quarter.');
  await page.screenshot({ path: `${SHOTS}/plan-keys-${info.project.name}.png` });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /All the keys/ }).click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Close the keys' }).click();
  await expect(sheet).toHaveCount(0);

  // R turns what is picked.
  await pick(page, 'living-sofa');
  const before = await rotation(page, 'living-sofa');
  await page.getByRole('application', { name: /Floor plan/ }).focus();
  await page.keyboard.press('r');
  await expect.poll(() => rotation(page, 'living-sofa')).not.toBe(before);
});

test('phone: the open sheet has its own buttons; with the sheet down, the bar shows next to the bed', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone');
  const bed = page.locator('[data-hit="furniture"][data-id="bedroom-bed"]').first();
  await stopsMoving(bed);
  const c = (await bed.boundingBox())!;
  await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2);
  await openPanel(page);
  await expect(bar(page)).toHaveCount(0);
  await page.waitForTimeout(500); // the sheet ignores the browser's late click after a tap
  await page.getByRole('button', { name: 'Collapse the inspector' }).click();
  await expect(bar(page)).toBeVisible();
  await stopsMoving(bar(page));
  await page.screenshot({ path: `${SHOTS}/plan-bar-${info.project.name}.png` });
  const before = await rotation(page, 'bedroom-bed');
  await bar(page).getByRole('button', { name: 'Turn' }).click();
  await expect.poll(() => rotation(page, 'bedroom-bed')).not.toBe(before);
  // The bedroom has no floor for a second double bed, which would be refused: this one is made narrow and left alone.
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, furniture: l.furniture.filter((f) => f.id === 'bedroom-bed').map((f) => ({ ...f, size: [0.9, 0.55, 2] as [number, number, number] })) }), { trusted: true }));
  const count = (await layout(page)).furniture.length;
  await bar(page).getByRole('button', { name: 'More' }).click();
  await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: /Make a copy/ }).click();
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(count + 1);
});

test('a room name is typed on the plan: Name on the bar opens a box right there', async ({ page }, info) => {
  test.skip(isPhone(info), 'double-click; the phone names rooms in the sheet');
  const named = async () => (await layout(page)).rooms.find((r) => r.id === 'office')?.name;
  const office = (await layout(page)).rooms.find((r) => r.id === 'office');
  test.skip(!office, 'the demo home has an office');
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'room', id: 'office' }));
  await expect(bar(page).getByRole('button')).toHaveText(['Name', 'Copy', 'Delete', 'More']);
  await bar(page).getByRole('button', { name: 'Name' }).click();
  const box = page.getByRole('dialog', { name: 'Room name' });
  const field = box.getByLabel('Room name');
  await expect(field).toBeFocused();
  await field.fill('Study');
  await field.press('Enter');
  await expect(box).toHaveCount(0);
  await expect.poll(named).toBe('Study');
  await page.evaluate(() => window.__lumenStore!.undoLayout());
  await expect.poll(named).toBe(office!.name);
});

test('the bar never covers the length tags of the picked room: they are buttons', async ({ page }, info) => {
  test.skip(isPhone(info), 'on the phone the sheet is open and the bar is not shown');
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'room', id: 'office' }));
  await expect(bar(page)).toBeVisible();
  await stopsMoving(bar(page));
  const b = (await bar(page).boundingBox())!;
  const tags = await page.locator('[data-hit="edge"]').all();
  expect(tags.length).toBeGreaterThan(0);
  for (const t of tags) {
    const r = (await t.boundingBox())!;
    expect(b.x + b.width <= r.x || b.x >= r.x + r.width || b.y + b.height <= r.y || b.y >= r.y + r.height).toBe(true);
  }
});
