import { expect, test, type Page } from './test';
import { isPhone, layout, openPanel, openPlan, SHOTS, stopsMoving } from './helpers';

// Many at once, like draw.io (docs/LAYOUT-EDITOR.md "Many at once"): drag a box round things, or
// Shift-click them, or turn on "Many" (on a phone "Pick more") and tap them; then move, line up, space out, copy,
// duplicate or delete them all, each as one undo step.

const hit = (id: string) => `[data-hit="furniture"][data-id="${id}"]`;
const at = async (page: Page, id: string) => (await layout(page)).furniture.find((f) => f.id === id)?.position;

/** Chairs slide under a table, never into each other (0.46 × 0.48 m, square to the plan). */
const apart = (a: number[], b: number[]) => Math.abs(a[0]! - b[0]!) >= 0.45 || Math.abs(a[2]! - b[2]!) >= 0.47;

async function centre(page: Page, selector: string) {
  await stopsMoving(page.locator(selector).first());
  const b = (await page.locator(selector).first().boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Picks the chairs: Shift-click on a computer; on a phone, tap one, "Pick more", then tap the rest. */
async function pick(page: Page, phone: boolean, ids: string[]) {
  if (phone) {
    for (const [i, id] of ids.entries()) {
      const c = await centre(page, hit(id));
      await page.touchscreen.tap(c.x, c.y);
      // The sheet ignores the browser's late click for a moment after a tap on the plan (Plan.tsx).
      await page.waitForTimeout(500);
      if (i === 0) {
        await openPanel(page);
        await page.getByRole('button', { name: 'Pick more' }).click();
        // The sheet goes down so the next taps land on the plan; its bar still names what is picked.
        await expect(page.locator('.plan-panel')).toHaveAttribute('data-open', 'false');
      }
    }
  } else {
    for (const id of ids) {
      const c = await centre(page, hit(id));
      await page.keyboard.down('Shift');
      await page.mouse.click(c.x, c.y);
      await page.keyboard.up('Shift');
    }
  }
  await expect(page.locator('.plan-panel h2')).toHaveText(`${ids.length} things picked`);
  await openPanel(page);
}

test.beforeEach(async ({ page }) => { await openPlan(page); });

test('pick three chairs, line them up, space them evenly, delete them, and undo each', async ({ page }, info) => {
  const phone = isPhone(info);
  const chairs = ['dining-chair-1', 'dining-chair-2', 'dining-chair-3'];
  // Out to the side first, and the table away: lined up where it stands it would land on chair 1 or back into the table,
  // which the plan refuses (plan-overlap.spec.ts).
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, furniture: l.furniture.filter((f) => f.id !== 'dining-table').map((f) => (f.id === 'dining-chair-3' ? { ...f, position: [0.89, 0, -1.57] } : f)) })));
  await pick(page, phone, chairs);
  if (!phone) await expect(page.locator('.pl-group-item')).toHaveCount(3);
  await page.screenshot({ path: `${SHOTS}/plan-many-${info.project.name}.png` });

  // Line up the top edges: the third chair moves up to the first two.
  const top = (await at(page, 'dining-chair-1'))![2];
  await page.getByRole('button', { name: 'Line up the top edges' }).click();
  await expect.poll(async () => (await at(page, 'dining-chair-3'))![2]).toBeCloseTo(top, 5);
  await page.evaluate(() => window.__lumenStore!.undoLayout());
  await expect.poll(async () => (await at(page, 'dining-chair-3'))![2]).toBe(-1.57);

  // Space them evenly across: needs three, keeps the first and last where they are.
  const spread = page.getByRole('button', { name: 'Space them evenly across' });
  await expect(spread).toBeEnabled();
  await spread.click();
  await expect(page.locator('.plan-panel')).toContainText('3 things picked');

  // Delete them all at once, then one undo brings all three back.
  await page.getByRole('button', { name: 'Delete these 3' }).click();
  await expect.poll(async () => (await layout(page)).furniture.filter((f) => chairs.includes(f.id)).length).toBe(0);
  await page.evaluate(() => window.__lumenStore!.undoLayout());
  await expect.poll(async () => (await layout(page)).furniture.filter((f) => chairs.includes(f.id)).length).toBe(3);
});

test('duplicate many: the copies are picked and sit a little to the side', async ({ page }, info) => {
  const before = (await layout(page)).furniture.length;
  await pick(page, isPhone(info), ['dining-chair-1', 'dining-chair-2']);
  await page.locator('.plan-panel').getByRole('button', { name: isPhone(info) ? 'Duplicate these' : 'Duplicate', exact: true }).click();
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(before + 2);
  const added = (await layout(page)).furniture.slice(-2);
  expect(added.map((f) => f.kind)).toEqual(['chair', 'chair']);
  const all = (await layout(page)).furniture.filter((f) => f.kind === 'chair' && f.roomId === 'dining');
  for (const a of added) {
    for (const b of all) if (b.id !== a.id) expect(apart(a.position, b.position), `${a.id} is clear of ${b.id}`).toBe(true);
    expect(Math.hypot(a.position[0] - 1.8, a.position[2] + 2.83)).toBeLessThan(1.6);
  }
  await expect(page.locator('.plan-panel')).toContainText('2 things picked');
  await page.evaluate(() => window.__lumenStore!.undoLayout());
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(before);
});

test('a box dragged round the dining table picks the table and its four chairs', async ({ page }, info) => {
  test.skip(isPhone(info), 'a box is drawn with a mouse; a phone uses "Pick more" and taps');
  const table = await centre(page, hit('dining-table'));
  // A box round all five, from their drawn outlines, so it holds them wholly at any screen size.
  const boxes = await Promise.all(['dining-table', 'dining-chair-1', 'dining-chair-2', 'dining-chair-3', 'dining-chair-4']
    .map(async (id) => (await page.locator(hit(id)).first().boundingBox())!));
  const pad = 12;
  const from = { x: Math.min(...boxes.map((r) => r.x)) - pad, y: Math.min(...boxes.map((r) => r.y)) - pad };
  const to = { x: Math.max(...boxes.map((r) => r.x + r.width)) + pad, y: Math.max(...boxes.map((r) => r.y + r.height)) + pad };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
  await expect(page.locator('.pl-pick-box')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('.pl-pick-box')).toHaveCount(0);
  const chips = page.getByRole('group', { name: 'Picked' });
  for (const name of ['Dining table', 'Chair']) await expect(chips.getByRole('button', { name }).first()).toBeVisible();
  await expect(page.locator('.plan-panel')).toContainText(/\d+ things picked/);

  // Drag one of them: all of them move together, as one undo step.
  const t0 = (await at(page, 'dining-table'))!;
  const c0 = (await at(page, 'dining-chair-4'))!;
  await page.keyboard.down('Alt'); // whole centimetres, no grid
  await page.mouse.move(table.x, table.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(table.x + i * 3, table.y);
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await at(page, 'dining-table'))![0]).toBeGreaterThan(t0[0]);
  const t1 = (await at(page, 'dining-table'))!;
  const c1 = (await at(page, 'dining-chair-4'))!;
  expect(c1[0] - c0[0]).toBeCloseTo(t1[0] - t0[0], 5);
  await page.evaluate(() => window.__lumenStore!.undoLayout());
  await expect.poll(async () => (await at(page, 'dining-chair-4'))![0]).toBe(c0[0]);
  expect((await at(page, 'dining-table'))![0]).toBe(t0[0]);
});

test('Cmd+A picks everything; copy and paste puts copies beside them; Esc lets go', async ({ page }, info) => {
  test.skip(isPhone(info), 'keyboard shortcuts');
  const before = await layout(page);
  await page.getByRole('application', { name: /Floor plan/ }).focus(); // the plan has the keys
  const mod = 'ControlOrMeta';
  await page.keyboard.press(`${mod}+a`);
  await expect(page.locator('.plan-panel')).toContainText(/\d+ things picked/);
  await page.keyboard.press('Escape');
  await expect(page.locator('.plan-panel')).not.toContainText('things picked');

  await pick(page, false, ['dining-chair-1', 'dining-chair-2']);
  await page.keyboard.press(`${mod}+c`);
  await page.keyboard.press(`${mod}+v`);
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(before.furniture.length + 2);
  await page.keyboard.press(`${mod}+v`); // a second paste lands further along, not on the first
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(before.furniture.length + 4);
  const chairs = (await layout(page)).furniture.filter((f) => f.kind === 'chair');
  for (const a of chairs.slice(-4)) for (const b of chairs) if (b.id !== a.id) expect(apart(a.position, b.position), `${a.id} is clear of ${b.id}`).toBe(true);
});
