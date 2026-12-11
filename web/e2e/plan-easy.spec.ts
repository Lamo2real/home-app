import { expect, test, type Page, type TestInfo } from '@playwright/test';

// The owner asked for a Plan that is easy and idiot proof: taps do one thing, sizes fit instead of
// being refused, and every size can be changed by dragging or by typing (docs/LAYOUT-EDITOR.md).

const isPhone = (info: TestInfo) => info.project.name.startsWith('iphone');
const layout = (page: Page) => page.evaluate(() => window.__lumenStore!.get().layout);
const selection = (page: Page) => page.evaluate(() => window.__lumenStore!.get().planSelection);

async function tool(page: Page, name: string) {
  await page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name, exact: true }).click();
}

/** Centre of an element on the page. */
async function centre(page: Page, selector: string) {
  const b = (await page.locator(selector).first().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

test.beforeEach(async ({ page }) => {
  await page.goto('/plan?demo=1');
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
});

test('a tap on the plan picks the thing and nothing else: no field gets the focus, the sheet stays open', async ({ page }, info) => {
  for (const id of ['bedroom-bed', 'office-desk', 'bath-tub']) {
    await page.evaluate(() => window.__lumenStore!.setPlanSelection(null));
    await page.waitForTimeout(400);
    const c = await centre(page, `[data-hit="furniture"][data-id="${id}"]`);
    if (isPhone(info)) await page.touchscreen.tap(c.x, c.y); else await page.mouse.click(c.x, c.y);
    await page.waitForTimeout(500);
    expect(await selection(page)).not.toBeNull();
    const focused = await page.evaluate(() => document.activeElement?.tagName);
    expect(['INPUT', 'SELECT', 'TEXTAREA']).not.toContain(focused);
    await expect(page.locator('.plan-panel')).toHaveAttribute('data-open', 'true');
  }
});

test('a table under its lamp: tapping again picks the table, and "Also here" offers it too', async ({ page }) => {
  const c = await centre(page, '[data-hit="furniture"][data-id="living-coffee"]');
  await page.mouse.click(c.x, c.y);
  await expect.poll(async () => (await selection(page))?.type).toBe('fixture');
  const also = page.getByRole('group', { name: 'Also here' });
  await expect(also.getByRole('button', { name: 'Coffee table' })).toBeVisible();
  await page.waitForTimeout(400);
  const again = await centre(page, '[data-hit="furniture"][data-id="living-coffee"]');
  await page.mouse.click(again.x, again.y);
  await expect.poll(async () => JSON.stringify(await selection(page))).toBe(JSON.stringify({ type: 'furniture', id: 'living-coffee' }));
});

test('the Room tool makes a room with walls, names it Room 1, then goes back to Select', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.clearLayout());
  await tool(page, 'Room');
  const before = (await layout(page)).walls.length;
  const box = (await page.locator('.plan-svg').boundingBox())!;
  const x = box.x + box.width / 2 - 100, y = box.y + box.height / 2 - 120;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 20, y + i * 12);
  await page.mouse.up();
  await expect.poll(async () => (await layout(page)).rooms.length).toBe(1);
  const l = await layout(page);
  expect(l.rooms[0]!.name).toBe('Room 1');
  expect(l.walls.length - before).toBe(4);
  await expect(page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.plan-drawing')).toBeHidden();

  // A side's length shown on the plan is a button: tap it and type the size.
  await page.waitForTimeout(500);
  const tag = await centre(page, '[data-hit="edge"][data-i="0"]');
  await page.mouse.click(tag.x, tag.y);
  const box2 = page.getByRole('dialog', { name: 'Side 1 to 2' });
  await expect(box2).toBeVisible();
  const field = box2.getByLabel('Side 1 to 2', { exact: true });
  await field.fill('400');
  await field.press('Enter');
  await box2.getByRole('button', { name: 'Done' }).click();
  const r = (await layout(page)).rooms[0]!;
  const xs = r.polygon.map((p) => p[0]);
  expect(Math.round((Math.max(...xs) - Math.min(...xs)) * 100)).toBe(400);
  // The room's own Width and Length fields say the same.
  await expect(page.getByLabel('Width', { exact: true })).toHaveValue('400');
});

test('a longer outer wall keeps the house square: the top wall stays level and the floors follow', async ({ page }) => {
  // Wall 3 is the left outer wall; the top wall (0) meets it at the top.
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 3 }));
  const l0 = await layout(page);
  const w = l0.walls[3]!;
  const len = Math.round(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) * 100);
  await expect(page.locator('.pl-pin')).toHaveCount(1);
  const length = page.getByLabel('Length', { exact: true });
  await length.fill(String(len + 40));
  await length.press('Enter');
  await expect.poll(async () => {
    const x = (await layout(page)).walls[3]!;
    return Math.round(Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]) * 100);
  }).toBe(len + 40);
  const top = (await layout(page)).walls[0]!;
  expect(Math.abs(top.a[1] - top.b[1])).toBeLessThan(1e-6);
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('1040');
  // Keep the end instead: the other end moves.
  await page.getByRole('button', { name: 'End', exact: true }).click();
  await length.fill(String(len));
  await length.press('Enter');
  const back = (await layout(page)).walls[3]!;
  expect(Math.round(Math.hypot(back.b[0] - back.a[0], back.b[1] - back.a[1]) * 100)).toBe(len);
});

test('a piece of furniture is stretched by dragging the square on its side', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-sofa' }));
  await page.waitForTimeout(500);
  const f0 = (await layout(page)).furniture.find((f) => f.id === 'living-sofa')!;
  const handles = page.locator('[data-hit="fside"]');
  expect(await handles.count()).toBeGreaterThanOrEqual(4);
  // Its Size comes first in the sheet.
  await expect(page.locator('.plan-panel-body .plan-group-title').first()).toHaveText('Size');
  const h = page.locator('[data-hit="fside"][data-sx="1"][data-sy="0"]');
  const c = (await h.boundingBox())!;
  const p = { x: c.x + c.width / 2, y: c.y + c.height / 2 };
  const rot = ((f0.rotation ?? 0) * Math.PI) / 180;
  const dir = { x: Math.cos(rot), y: -Math.sin(rot) };
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(p.x + dir.x * i * 6, p.y + dir.y * i * 6);
  await page.mouse.up();
  const f1 = (await layout(page)).furniture.find((f) => f.id === 'living-sofa')!;
  expect(f1.size![0]).toBeGreaterThan((f0.size ?? [0])[0]! + 0.05);
  expect(f1.size![2]).toBeCloseTo((f0.size ?? [0, 0, 0])[2]!, 6);
});

test('phone: drawing walls keeps the sheet down, so every tap lands on the plan', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the sheet is a phone thing');
  await tool(page, 'Wall');
  const box = (await page.locator('.plan-svg').boundingBox())!;
  const n0 = (await layout(page)).walls.length;
  for (const [x, y] of [[0.2, 0.75], [0.8, 0.75], [0.8, 0.85]] as const) {
    await page.touchscreen.tap(box.x + box.width * x, box.y + box.height * y);
    await page.waitForTimeout(300);
    await expect(page.locator('.plan-panel')).toHaveAttribute('data-open', 'false');
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('INPUT');
  }
  await expect.poll(async () => (await layout(page)).walls.length).toBe(n0 + 2);
  await page.locator('.plan-drawing').getByRole('button', { name: 'Done' }).tap();
  // Done: back to Select, the last wall chosen and its sheet open to type its length.
  await expect(page.locator('.plan-panel')).toHaveAttribute('data-open', 'true');
  await expect(page.getByLabel('Length', { exact: true })).toBeVisible();
});

test('a selection near the top is brought out from under the tool bar, whatever its height', async ({ page }) => {
  const l = await layout(page);
  const top = l.walls.map((w, i) => ({ i, y: Math.min(w.a[1], w.b[1]) })).sort((a, b) => a.y - b.y)[0]!.i;
  const line = page.locator(`line.pl-hit[data-hit="wall"][data-i="${top}"]`);
  const barBottom = async () => (await page.getByRole('toolbar', { name: 'Plan tools' }).boundingBox())!.y + (await page.getByRole('toolbar', { name: 'Plan tools' }).boundingBox())!.height;
  // Pan the plan (a trackpad scroll) so that wall sits under the bar, then pick it.
  const y0 = (await line.boundingBox())!.y;
  const target = (await page.getByRole('toolbar', { name: 'Plan tools' }).boundingBox())!.y + 20;
  await page.evaluate((dy) => document.querySelector('.plan-svg')!.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaX: 0.5, clientX: 200, clientY: 300, bubbles: true, cancelable: true })), y0 - target);
  await page.waitForTimeout(200);
  expect((await line.boundingBox())!.y).toBeLessThan(await barBottom());
  await page.evaluate((index) => window.__lumenStore!.setPlanSelection({ type: 'wall', index }), top);
  await expect.poll(async () => (await page.locator(`line.pl-hit[data-hit="wall"][data-i="${top}"]`).first().boundingBox())!.y, { timeout: 3000 }).toBeGreaterThanOrEqual(await barBottom());
});
