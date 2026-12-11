import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

const isPhone = (info: TestInfo) => info.project.name.startsWith('iphone');

const layout = (page: Page) => page.evaluate(() => window.__lumenStore!.get().layout);

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** The part of the canvas no toolbar or sheet covers, in page pixels. */
async function freeArea(page: Page) {
  const canvas = (await page.locator('.plan-svg').boundingBox())!;
  const bar = (await page.locator('.plan-toolbar').boundingBox())!;
  const panel = (await page.locator('.plan-panel').boundingBox())!;
  const top = bar.y + bar.height + 12;
  const sheetTop = panel.x < canvas.x + canvas.width - 1 ? panel.y : canvas.y + canvas.height;
  const bottom = Math.min(canvas.y + canvas.height, sheetTop) - 40;
  return { left: canvas.x + 30, right: canvas.x + canvas.width - 30, top, bottom, cx: canvas.x + canvas.width / 2, cy: (top + bottom) / 2 };
}

async function openPanel(page: Page) {
  const expand = page.getByRole('button', { name: 'Expand the inspector' });
  if (await expand.isVisible()) await expand.click();
}

async function tool(page: Page, name: string) {
  await page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name, exact: true }).click();
}

async function emptyPlan(page: Page) {
  await page.keyboard.press('Escape');
  await openPanel(page);
  await page.getByRole('button', { name: 'Start from an empty plan' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Empty the plan' }).click();
  await expect.poll(async () => (await layout(page)).walls.length).toBe(0);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/plan?demo=1');
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
});

test('the Plan tab sits between Rooms and Scenes and shows the sample home', async ({ page }, info) => {
  const errors = watchErrors(page);
  const nav = isPhone(info) ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav');
  const names = await nav.getByRole('button').allInnerTexts();
  expect(names.map((n) => n.trim())).toEqual(['Home', 'Rooms', 'Plan', 'Scenes', 'Settings']);
  await expect(nav.getByRole('button', { name: 'Plan' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-hit="wall"]')).toHaveCount(11);
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('1040');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('draw a wall and type its exact length', async ({ page }) => {
  await emptyPlan(page);
  await tool(page, 'Wall');
  const a = await freeArea(page);
  await page.mouse.click(a.cx - 90, a.cy);
  await page.mouse.click(a.cx + 60, a.cy);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await layout(page)).walls.length).toBe(1);

  const length = page.getByLabel('Length', { exact: true });
  await expect(length).toBeVisible();
  await length.fill('347');
  await length.press('Enter');
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('347');
  const w = (await layout(page)).walls[0]!;
  expect(Math.round(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) * 1e6) / 1e6).toBe(3.47);

  // Bad input says why and changes nothing.
  await length.fill('3.5m');
  await length.press('Enter');
  await expect(page.getByText('Use whole centimetres, like 347.')).toBeVisible();
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('347');

  // Arrow keys step a centimetre (Shift: ten).
  await length.fill('347');
  await length.press('ArrowUp');
  await length.press('Shift+ArrowUp');
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('358');
});

test('add a room by dragging a rectangle and name it', async ({ page }) => {
  await emptyPlan(page);
  await tool(page, 'Room');
  const a = await freeArea(page);
  await page.mouse.move(a.cx - 80, a.cy - 50);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(a.cx - 80 + i * 25, a.cy - 50 + i * 16);
  await page.mouse.up();
  await expect.poll(async () => (await layout(page)).rooms.length).toBe(1);
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('Studio');
  await name.press('Enter');
  await expect.poll(async () => (await layout(page)).rooms[0]!.name).toBe('Studio');
  const room = (await layout(page)).rooms[0]!;
  expect(room.polygon).toHaveLength(4);
});

test('add furniture from the catalogue, set exact size and rotation, drag it, undo and redo', async ({ page }, info) => {
  await tool(page, 'Furniture');
  await openPanel(page);
  await page.getByRole('button', { name: 'Bedroom', exact: true }).click();
  await page.getByRole('button', { name: /^Bed\b/ }).click();
  const before = (await layout(page)).furniture.length;
  const a = await freeArea(page);
  await page.mouse.click(a.cx, a.top + 50);
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(before + 1);
  const added = (await layout(page)).furniture.at(-1)!;
  expect(added.kind).toBe('bed');

  const width = page.getByLabel('Width', { exact: true });
  await width.fill('160');
  await width.press('Enter');
  const rotation = page.getByLabel('Rotation', { exact: true });
  await rotation.fill('90');
  await rotation.press('Enter');
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === added.id)!.size![0]).toBe(1.6);
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === added.id)!.rotation).toBe(90);

  // Drag it: the whole drag is one undo step.
  const piece = page.locator(`[data-hit="furniture"][data-id="${added.id}"]`);
  const box = (await piece.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const placed = (await layout(page)).furniture.find((f) => f.id === added.id)!.position;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(start.x + i * 8, start.y + i * 2);
  await expect(page.locator('.pl-guide').first()).toBeVisible();
  await page.mouse.up();
  const moved = (await layout(page)).furniture.find((f) => f.id === added.id)!.position;
  expect(Math.hypot(moved[0] - placed[0], moved[2] - placed[2])).toBeGreaterThan(0.3);
  expect(moved[1]).toBe(placed[1]);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === added.id)!.position).toEqual(placed);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === added.id)!.position).toEqual(moved);

  // Delete, then bring it back with the keyboard.
  await page.getByRole('button', { name: 'Delete this piece' }).click();
  await expect.poll(async () => (await layout(page)).furniture.some((f) => f.id === added.id)).toBe(false);
  await page.locator('.plan-svg').focus();
  await page.keyboard.press(info.project.name.startsWith('iphone') ? 'Meta+z' : 'ControlOrMeta+z');
  await expect.poll(async () => (await layout(page)).furniture.some((f) => f.id === added.id)).toBe(true);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await layout(page)).furniture.some((f) => f.id === added.id)).toBe(false);
});

test('start from an empty plan, then restore the sample home (both undoable)', async ({ page }) => {
  await emptyPlan(page);
  const empty = await layout(page);
  expect([empty.rooms.length, empty.furniture.length, empty.fixtures.length]).toEqual([0, 0, 0]);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await layout(page)).walls.length).toBe(11);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(async () => (await layout(page)).walls.length).toBe(0);

  await openPanel(page);
  await page.getByRole('button', { name: 'Restore the sample home' }).click();
  // Cancel keeps the empty plan.
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  expect((await layout(page)).walls.length).toBe(0);
  await page.getByRole('button', { name: 'Restore the sample home' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Restore the sample' }).click();
  await expect.poll(async () => (await layout(page)).walls.length).toBe(11);
  await expect.poll(async () => (await layout(page)).rooms.length).toBe(7);
});

test('a door slides along its wall and keeps its exact width', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 1 }));
  await page.getByRole('button', { name: 'Door', exact: true }).last().click();
  const wall = (await layout(page)).walls[1]!;
  const opening = wall.openings!.at(-1)!;
  expect(opening.kind).toBe('door');
  const from = page.getByLabel('From wall start', { exact: true });
  await from.fill('50');
  await from.press('Enter');
  const width = page.getByLabel('Width', { exact: true });
  await width.fill('82');
  await width.press('Enter');
  await expect.poll(async () => {
    const o = (await layout(page)).walls[1]!.openings!.at(-1)!;
    return [Math.round((o.at - o.width / 2) * 1e6) / 1e6, o.width];
  }).toEqual([0.5, 0.82]);
});

test('a wider door near the wall\'s end moves back along the wall instead of being refused', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 1 }));
  await page.getByRole('button', { name: 'Door', exact: true }).last().click();
  const len = await page.evaluate(() => { const w = window.__lumenStore!.get().layout.walls[1]!; return Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); });
  const from = page.getByLabel('From wall start', { exact: true });
  const width = page.getByLabel('Width', { exact: true });
  await width.fill('51');
  await width.press('Enter');
  const nearEnd = Math.floor(len * 100) - 60; // a 51 cm opening fits, an 81 cm one does not
  await from.fill(String(nearEnd));
  await from.press('Enter');
  await width.fill('81');
  await width.press('Enter');
  await expect(page.locator('.pf-error')).toHaveText([]);
  await expect.poll(async () => {
    const o = (await layout(page)).walls[1]!.openings!.at(-1)!;
    return [Math.round(o.width * 100), Math.round((o.at + o.width / 2) * 100)];
  }).toEqual([81, Math.round(len * 100)]); // 81 cm wide, ending at the wall's end
});

test('phone: the inspector is a bottom sheet inside the screen; desktop: a column beside the plan', async ({ page }, info) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-sofa' }));
  const panel = page.locator('.plan-panel');
  await expect(panel.getByLabel('Width', { exact: true })).toBeVisible();
  const vp = page.viewportSize()!;
  await page.waitForTimeout(450); // the sheet slides up
  const box = (await panel.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5);
  if (isPhone(info)) {
    const tabbar = (await page.locator('nav.tabbar').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(tabbar.y + 0.5);
    expect(box.height).toBeLessThan(vp.height * 0.6);
    // Touch targets in the tool bar.
    for (const b of await page.locator('.plan-toolbar button').all()) {
      const r = (await b.boundingBox())!;
      expect(r.height).toBeGreaterThanOrEqual(40);
      expect(r.width).toBeGreaterThanOrEqual(40);
    }
    await page.screenshot({ path: `${SHOTS}/plan-${info.project.name}.png` });
    await page.getByRole('button', { name: 'Clear the selection' }).click();
    await expect(page.getByRole('button', { name: 'Expand the inspector' })).toBeVisible();
  } else {
    const canvas = (await page.locator('.plan-svg').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(canvas.x + canvas.width - 0.5);
    expect(box.width).toBeGreaterThanOrEqual(300);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 0.5);
  }
  if (!isPhone(info)) await page.screenshot({ path: `${SHOTS}/plan-${info.project.name}.png` });
});

test('tapping furniture while arranging in 3D opens it in the Plan', async ({ page }) => {
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await page.getByRole('button', { name: 'Arrange lamps and furniture' }).click();
  await page.waitForTimeout(600);
  // Find a spot on the canvas where the engine has a piece of furniture and nothing covers it.
  const spot = await page.evaluate(() => {
    const canvas = document.querySelector('.canvas-host canvas')!;
    const r = canvas.getBoundingClientRect();
    const h = window.__lumen!.house!;
    for (let y = r.top + r.height * 0.3; y < r.bottom - 120; y += 14) {
      for (let x = r.left + 40; x < r.right - 40; x += 14) {
        const ref = h.pick(x, y);
        if (ref?.kind === 'furniture' && document.elementFromPoint(x, y) === canvas) return { x, y, id: ref.id };
      }
    }
    return null;
  });
  expect(spot).not.toBeNull();
  await page.mouse.click(spot!.x, spot!.y);
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.locator(`[data-hit="furniture"][data-id="${spot!.id}"]`)).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('.plan-panel').getByLabel('Width', { exact: true })).toBeVisible();
});

test('pressing an unselected piece and dragging it moves it exactly as far as the pointer', async ({ page }) => {
  // The lowest piece on screen: on the phone the sheet opens over it as the press selects it.
  const pick = await page.evaluate(() => {
    const els = [...document.querySelectorAll<SVGGraphicsElement>('[data-hit="furniture"]')];
    const r = els.map((el) => ({ id: el.dataset.id!, box: el.getBoundingClientRect() })).sort((a, b) => b.box.y - a.box.y);
    const canvas = document.querySelector('.plan-svg')!.getBoundingClientRect();
    const free = (x: (typeof r)[number]) => {
      const el = document.elementFromPoint(x.box.x + x.box.width / 2, x.box.y + x.box.height / 2) as SVGElement | null;
      return el?.dataset.hit === 'furniture' && el.dataset.id === x.id;
    };
    return r.find((x) => x.box.bottom < canvas.bottom - 90 && x.box.width > 14 && x.box.height > 14 && free(x)) ?? null;
  });
  expect(pick).not.toBeNull();
  const scale0 = await page.evaluate(() => {
    const a = document.querySelector('.plan-scale-bar') as HTMLElement;
    return a.getBoundingClientRect().width;
  });
  const before = (await layout(page)).furniture.find((f) => f.id === pick!.id)!.position;
  const start = { x: pick!.box.x + pick!.box.width / 2, y: pick!.box.y + pick!.box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // Hold past the moment a selection would pull the view.
  for (let i = 1; i <= 12; i++) { await page.mouse.move(start.x + i * 5, start.y); await page.waitForTimeout(20); }
  await page.waitForTimeout(200);
  await page.mouse.up();
  const after = (await layout(page)).furniture.find((f) => f.id === pick!.id)!.position;
  // The scale bar shows a known length: px per metre.
  const label = await page.locator('.plan-scale > span').nth(1).innerText();
  const metres = label.endsWith(' cm') ? Number(label.replace(' cm', '')) / 100 : Number(label.replace(' m', ''));
  const pxPerM = scale0 / metres;
  expect(Math.abs((after[0] - before[0]) - 60 / pxPerM)).toBeLessThan(0.06);
  expect(Math.abs(after[2] - before[2])).toBeLessThan(0.06);
  await expect(page.locator(`[data-hit="furniture"][data-id="${pick!.id}"]`)).toHaveAttribute('data-selected', 'true');
});

test('selecting an element already in view keeps the plan still', async ({ page }) => {
  const plan = async () => page.locator('[data-hit="room"]').first().boundingBox();
  const before = (await plan())!;
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 1 }));
  await expect(page.getByLabel('Length', { exact: true })).toBeVisible();
  await page.waitForTimeout(250);
  const after = (await plan())!;
  // Desktop: nothing moves. Phone: at most what the sheet covers.
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
});

test('an empty plan says where to start, and the Wall tool says what a tap does', async ({ page }, info) => {
  await emptyPlan(page);
  const card = page.getByRole('region', { name: 'Draw your home' });
  await expect(card).toBeVisible();
  // The owner's own floor plan comes first: it is the quickest way to the real home.
  await expect(card.getByRole('button').first()).toHaveText('Use my own floor plan');
  await card.getByRole('button', { name: 'Draw walls' }).click();
  await expect(card).toBeHidden();
  const verb = isPhone(info) ? 'Tap' : 'Click';
  await expect(page.locator('.plan-drawing')).toContainText(`${verb} where the wall starts`);
  const a = await freeArea(page);
  await page.mouse.click(a.cx - 60, a.cy);
  await expect(page.locator('.plan-drawing')).toContainText(`${verb} where this wall ends`);
  await page.locator('.plan-drawing').getByRole('button', { name: 'Done' }).click();
  await page.locator('.plan-drawing').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('.plan-drawing')).toBeHidden();
  await expect(card).toBeVisible();
});

test('a door field refuses a value that does not fit instead of changing it', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 1 }));
  await page.getByRole('button', { name: 'Door', exact: true }).last().click();
  const from = page.getByLabel('From wall start', { exact: true });
  const before = (await layout(page)).walls[1]!.openings!.at(-1)!;
  await from.fill('99999');
  await from.press('Enter');
  await expect(page.locator('.pf-error')).toContainText(/Use 0 to \d+ cm\./);
  expect((await layout(page)).walls[1]!.openings!.at(-1)).toEqual(before);
});

/** Every box's layout height and width (not mid-animation transforms), for the 48 px touch rule. */
async function sizes(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((els) =>
    els.filter((e) => (e as HTMLElement).offsetParent !== null)
      .map((e) => { const h = e as HTMLElement; return { text: (h.textContent ?? '').trim(), w: h.offsetWidth, h: h.offsetHeight }; }));
}
function expectTall(found: { text: string; w: number; h: number }[], min = 48) {
  expect(found.length).toBeGreaterThan(0);
  for (const f of found) expect.soft(f.h, `"${f.text}" is ${f.h} px tall`).toBeGreaterThanOrEqual(min - 0.5);
}

test('every Plan button is a full 48 px touch target, start-over to the drawing pill', async ({ page }, info) => {
  await openPanel(page);
  // The Furniture and Lamps lists open from their titles.
  expectTall(await sizes(page, '.plan-details > summary'));
  expectTall(await sizes(page, '.plan-start .btn'));

  await page.getByRole('button', { name: 'Start from an empty plan' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  expectTall(await sizes(page, '.plan-dialog-actions .btn'));
  await page.screenshot({ path: `${SHOTS}/plan-dialog-${info.project.name}.png` });
  await dialog.getByRole('button', { name: 'Empty the plan' }).click();
  await expect.poll(async () => (await layout(page)).walls.length).toBe(0);

  await page.keyboard.press('Escape');
  const card = page.getByRole('region', { name: 'Draw your home' });
  await expect(card).toBeVisible();
  expectTall(await sizes(page, '.plan-empty-actions .btn'));
  await page.screenshot({ path: `${SHOTS}/plan-empty-${info.project.name}.png` });

  await card.getByRole('button', { name: 'Draw walls' }).click();
  const cancel = page.locator('.plan-drawing').getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeVisible();
  expectTall(await sizes(page, '.plan-drawing .btn'));
  await page.screenshot({ path: `${SHOTS}/plan-drawing-${info.project.name}.png` });
  await cancel.click();
  await expect(page.locator('.plan-drawing')).toBeHidden();
});

test('the toolbar never ends a row with a lone divider', async ({ page }) => {
  // Every visible divider has a control after it on the same row.
  const dangling = await page.locator('.plan-toolbar').evaluate((bar) => {
    const kids = [...bar.children].filter((e) => getComputedStyle(e).display !== 'none');
    return kids.flatMap((e, i) => {
      if (!e.classList.contains('plan-sep')) return [];
      const next = kids[i + 1];
      if (!next) return ['last'];
      const a = e.getBoundingClientRect(), b = next.getBoundingClientRect();
      return Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2) > 4 ? [`sep ${i}`] : [];
    });
  });
  expect(dangling).toEqual([]);
});
