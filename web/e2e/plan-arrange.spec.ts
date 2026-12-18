import { expect, test, type Page } from './test';
import { isPhone, layout, openPanel, openPlan } from './helpers';

// Lock, groups, to the front and back, and the layer switches (docs/LAYOUT-EDITOR.md "Layers, lock and groups").

const bar = (page: Page) => page.getByRole('toolbar', { name: 'What to do with it' });
const piece = (page: Page, id: string) => page.locator(`[data-hit="furniture"][data-id="${id}"]`).first();
const at = async (page: Page, id: string) => (await layout(page)).furniture.find((f) => f.id === id)!.position;
const centre = async (page: Page, id: string) => { const b = (await piece(page, id).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };

async function dragBy(page: Page, from: readonly [number, number], dx: number, dy: number) {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(from[0] + (dx * i) / 6, from[1] + (dy * i) / 6);
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => { await openPlan(page); });

test('a locked sofa cannot be dragged, deleted or changed; L unlocks it', async ({ page }, info) => {
  test.skip(isPhone(info), 'the phone has its own test');
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-sofa' }));
  await page.getByRole('button', { name: 'Lock it' }).click();
  await expect(bar(page).getByRole('button')).toHaveText(['Unlock', 'More']);
  await expect(page.locator('.pl-lock')).toHaveCount(1);
  await expect(page.getByText('Locked, so it cannot be moved')).toBeVisible();
  await expect(page.locator('.plan-lockable')).toHaveAttribute('disabled', '');
  await expect(page.locator('.plan-lockable input').first()).toBeDisabled();

  const before = await at(page, 'living-sofa');
  await dragBy(page, await centre(page, 'living-sofa'), 60, 40);
  expect(await at(page, 'living-sofa')).toEqual(before);
  await page.locator('.plan-svg').focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Delete');
  expect(await at(page, 'living-sofa')).toEqual(before);
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-sofa' }));

  await page.keyboard.press('l');
  await expect(bar(page).getByRole('button')).toHaveText(['Turn', 'Copy', 'Delete', 'More']);
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === 'living-sofa')!.locked).toBeUndefined();
});

test('two chairs grouped: a click on one picks both, a drag moves both; Ungroup takes them apart', async ({ page }, info) => {
  test.skip(isPhone(info), 'Shift-click');
  for (const id of ['dining-chair-1', 'dining-chair-2']) {
    const c = await centre(page, id);
    await page.keyboard.down('Shift');
    await page.mouse.click(c[0], c[1]);
    await page.keyboard.up('Shift');
  }
  await expect(page.locator('.plan-panel h2')).toHaveText('2 things picked');
  await page.getByRole('button', { name: 'Group these' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.plan-panel h2')).not.toHaveText('2 things picked');

  const c1 = await centre(page, 'dining-chair-1');
  await page.mouse.click(c1[0], c1[1]);
  await expect(page.locator('.plan-panel h2')).toHaveText('2 things picked');

  const [a, b] = [await at(page, 'dining-chair-1'), await at(page, 'dining-chair-2')];
  await page.keyboard.press('Escape');
  await dragBy(page, await centre(page, 'dining-chair-2'), 40, 0);
  const [a2, b2] = [await at(page, 'dining-chair-1'), await at(page, 'dining-chair-2')];
  expect(a2[0] - a[0]).toBeGreaterThan(0.1);
  expect(b2[0] - b[0]).toBeCloseTo(a2[0] - a[0], 5);

  await page.getByRole('button', { name: 'Ungroup' }).click();
  await page.keyboard.press('Escape');
  await page.mouse.click(...(await centre(page, 'dining-chair-1')));
  await expect(page.locator('.plan-panel h2')).toHaveText('Chair');
});

test('the layer switches hide lamps (kept after a reload) and lock furniture so a click goes past it', async ({ page }, info) => {
  await openPanel(page);
  const hide = page.getByRole('button', { name: 'Hide lamps' });
  await hide.scrollIntoViewIfNeeded();
  expect((await hide.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await hide.click();
  await expect(page.locator('[data-hit="fixture"]')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  await expect(page.locator('[data-hit="fixture"]')).toHaveCount(0);
  await openPanel(page);
  await page.getByRole('button', { name: 'Show lamps' }).click();
  await expect(page.locator('[data-hit="fixture"]').first()).toBeAttached();

  test.skip(isPhone(info), 'the click past furniture is checked with a mouse');
  await page.getByRole('button', { name: 'Lock furniture' }).click();
  const c = await centre(page, 'living-sofa');
  await page.mouse.click(c[0], c[1]);
  expect(await page.evaluate(() => window.__lumenStore!.get().planSelection?.type)).not.toBe('furniture');
  await page.getByRole('button', { name: 'Clear the selection' }).click().catch(() => {});
  await openPanel(page);
  await page.getByRole('button', { name: 'Unlock furniture' }).click();
});

test('phone: lock the bed from its sheet; the sheet says it is locked and has no Delete', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone');
  const c = await centre(page, 'bedroom-bed');
  await page.touchscreen.tap(c[0], c[1]);
  await expect(page.locator('.plan-panel')).toHaveAttribute('data-open', 'true');
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Lock it' }).click();
  await expect(page.getByText('Locked, so it cannot be moved')).toBeVisible();
  await expect(page.getByRole('button', { name: /Delete this/ })).toHaveCount(0);
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === 'bedroom-bed')!.locked).toBe(true);
  await page.getByRole('button', { name: 'Unlock' }).first().click();
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === 'bedroom-bed')!.locked).toBeUndefined();
});
