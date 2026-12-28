import { expect, test, type Page } from './test';
import { isPhone, layout, openPanel, openPlan, settled, SHOTS, stopsMoving, tabs, tool, watchErrors, viewKey } from './helpers';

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

async function emptyPlan(page: Page) {
  await page.keyboard.press('Escape');
  await openPanel(page);
  await page.getByRole('button', { name: 'Start from an empty plan' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Empty the plan' }).click();
  await expect.poll(async () => (await layout(page)).walls.length).toBe(0);
}

test.beforeEach(async ({ page }) => { await openPlan(page); });

test('the Plan is a tab on a computer and part of Settings on a phone, and shows the sample home', async ({ page }, info) => {
  const errors = watchErrors(page);
  const nav = tabs(page, isPhone(info));
  const names = await nav.getByRole('button').allInnerTexts();
  expect(names.map((n) => n.trim())).toEqual(isPhone(info) ? ['Home', 'Rooms', 'Scenes', 'Clock', 'Settings'] : ['Home', 'Rooms', 'Scenes', 'Clock', 'Plan', 'Settings']);
  await expect(nav.getByRole('button', { name: isPhone(info) ? 'Settings' : 'Plan' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.pl-hit[data-hit="wall"]')).toHaveCount(11);
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('10.4 m');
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
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('3.47 m');
  const w = (await layout(page)).walls[0]!;
  expect(Math.round(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) * 1e6) / 1e6).toBe(3.47);

  // Metres are understood and turned into centimetres; only text that is no number is refused.
  await length.fill('3.5m');
  await length.press('Enter');
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('3.5 m');
  await expect(page.getByText('That is 350 cm.')).toBeVisible();
  await length.fill('long');
  await length.press('Enter');
  await expect(page.getByText('Type a number of centimetres, like 81.')).toBeVisible();
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('3.5 m');

  // Arrow keys step a centimetre (Shift: ten).
  await length.fill('347');
  await length.press('ArrowUp');
  await length.press('Shift+ArrowUp');
  await expect(page.locator('[data-wall-label="0"]')).toHaveText('3.58 m');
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
  // Picking a piece brings the plan back into view (the phone's sheet steps down) and says what a tap does.
  await expect(page.locator('.plan-drawing')).toContainText('place the Bed');
  const a = await freeArea(page);
  // The sample home has no spare floor for a bed, and a bed is refused where something stands: the furniture goes first,
  // and the bed goes down where the coffee table was, in the middle of the living room.
  const mid = (await page.locator('[data-hit="furniture"][data-id="living-coffee"]').first().boundingBox())!;
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, furniture: [], fixtures: [] })));
  await page.mouse.click(mid.x + mid.width / 2, mid.y + mid.height / 2);
  await expect.poll(async () => (await layout(page)).furniture.length).toBe(1);
  const added = (await layout(page)).furniture.at(-1)!;
  expect(added.kind).toBe('bed');

  const width = page.getByLabel('Width', { exact: true });
  await width.fill('160');
  await width.press('Enter');
  const rotation = page.getByLabel('Turned', { exact: true });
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
  await page.keyboard.press(isPhone(info) ? 'Meta+z' : 'ControlOrMeta+z');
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
  await page.getByRole('button', { name: 'Add a door', exact: true }).click();
  const wall = (await layout(page)).walls[1]!;
  const opening = wall.openings!.at(-1)!;
  expect(opening.kind).toBe('door');
  // The new door went to a free stretch of the wall: it never sits on another opening.
  const others = wall.openings!.slice(0, -1);
  for (const x of others) expect(Math.min(opening.at + opening.width / 2, x.at + x.width / 2) - Math.max(opening.at - opening.width / 2, x.at - x.width / 2)).toBeLessThanOrEqual(1e-6);
  const from = page.getByLabel('Gap to the start corner', { exact: true });
  const edge = Math.round((opening.at - opening.width / 2) * 100);
  await from.fill(String(edge + 3));
  await from.press('Enter');
  const width = page.getByLabel('Width', { exact: true });
  await width.fill('82');
  await width.press('Enter');
  await expect.poll(async () => {
    const o = (await layout(page)).walls[1]!.openings!.at(-1)!;
    return [Math.round((o.at - o.width / 2) * 1e6) / 1e6, o.width];
  }).toEqual([(edge + 3) / 100, 0.82]);
  await expect(page.locator('.notice.warn')).toHaveCount(0);
});

test('a wall\'s doors and windows are listed by their whole name, never cut short', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 0 }));
  await openPanel(page);
  const items = page.locator('.plan-group', { has: page.getByRole('heading', { name: 'Doors and windows' }) }).locator('.plan-list-btn');
  await expect(items).toHaveCount(4);
  for (const item of await items.all()) {
    await item.scrollIntoViewIfNeeded();
    const name = item.locator('span').first();
    await expect(name).toHaveText(/^(Door|Window)$/);
    expect(await name.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
});

test('a wider door near the wall\'s end moves back along the wall instead of being refused', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 1 }));
  await page.getByRole('button', { name: 'Add a door', exact: true }).click();
  const len = await page.evaluate(() => { const w = window.__lumenStore!.get().layout.walls[1]!; return Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); });
  const from = page.getByLabel('Gap to the start corner', { exact: true });
  const width = page.getByLabel('Width', { exact: true });
  await width.fill('51');
  await width.press('Enter');
  const nearEnd = Math.floor(len * 100) - 60; // a 51 cm opening fits, an 81 cm one does not
  await from.fill(String(nearEnd));
  await from.press('Enter');
  await width.fill('81');
  await width.press('Enter');
  await expect(page.locator('.pf-error')).toHaveText([]);
  // 81 cm wide, still on the wall, and never on top of another door or window.
  await expect.poll(async () => Math.round((await layout(page)).walls[1]!.openings!.at(-1)!.width * 100)).toBe(81);
  const all = (await layout(page)).walls[1]!.openings!;
  const o = all.at(-1)!;
  expect(o.at + o.width / 2).toBeLessThanOrEqual(len + 1e-6);
  expect(o.at - o.width / 2).toBeGreaterThanOrEqual(-1e-6);
  for (const x of all.slice(0, -1)) expect(Math.min(o.at + o.width / 2, x.at + x.width / 2) - Math.max(o.at - o.width / 2, x.at - x.width / 2)).toBeLessThanOrEqual(1e-6);
});

test('phone: the inspector is a bottom sheet inside the screen; desktop: a column beside the plan', async ({ page }, info) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-sofa' }));
  const panel = page.locator('.plan-panel');
  await expect(panel.getByLabel('Width', { exact: true })).toBeVisible();
  const vp = page.viewportSize()!;
  await stopsMoving(panel); // the sheet slides up
  const box = (await panel.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5);
  if (isPhone(info)) {
    const tabbar = (await page.locator('nav.tabbar').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(tabbar.y + 0.5);
    expect(box.height).toBeLessThan(vp.height * 0.6);
    // Touch targets in the tool bar.
    for (const b of await page.locator('.plan-toolbar button:visible').all()) {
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

test('tapping furniture while arranging in 3D opens its sizes there, and Open in Plan takes it to the Plan', async ({ page }) => {
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await (await viewKey(page, 'Arrange lamps and furniture')).click();
  await settled(page);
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
  // A small sheet over the 3D home: its exact sizes, typed right there.
  const sheet = page.locator('.piece-sheet');
  await expect(sheet).toBeVisible();
  const width = sheet.getByLabel('Width', { exact: true });
  await width.fill('81');
  await width.press('Enter');
  await expect.poll(async () => (await layout(page)).furniture.find((f) => f.id === spot!.id)!.size![0]).toBe(0.81);
  await sheet.getByRole('button', { name: 'Open in Plan' }).click();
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
  // Alone on an empty floor, so nothing can stop it: what does stop a piece is plan-overlap.spec.ts.
  await page.evaluate((id) => window.__lumenStore!.editLayout((l) => ({ ...l, walls: [], rooms: [], fixtures: [], furniture: l.furniture.filter((f) => f.id === id) })), pick!.id);
  // The Plan frames an untouched floor anew when a card over it goes, as here, and one lone piece then fills the screen:
  // that may come after the scale is read. So the plan is moved a little first, as by hand (the middle button pans).
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));
  const floor = (await page.locator('.plan-svg').boundingBox())!;
  await page.mouse.move(floor.x + floor.width / 2, floor.y + floor.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(floor.x + floor.width / 2 + 12, floor.y + floor.height / 2, { steps: 3 });
  await page.mouse.up({ button: 'middle' });
  pick!.box = await page.evaluate((id) => document.querySelector(`[data-hit="furniture"][data-id="${id}"]`)!.getBoundingClientRect().toJSON() as DOMRect, pick!.id);
  const scale0 = await page.evaluate(() => {
    const a = document.querySelector('.plan-scale-bar') as HTMLElement;
    return a.getBoundingClientRect().width;
  });
  const before = (await layout(page)).furniture.find((f) => f.id === pick!.id)!.position;
  const start = { x: pick!.box.x + pick!.box.width / 2, y: pick!.box.y + pick!.box.height / 2 };
  // Alt drags freely: nothing near pulls it in (smart snapping has its own spec, plan-snap.spec.ts).
  await page.keyboard.down('Alt');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  // Hold past the moment a selection would pull the view.
  for (let i = 1; i <= 12; i++) { await page.mouse.move(start.x + i * 5, start.y); await page.waitForTimeout(20); }
  await page.waitForTimeout(200);
  await page.mouse.up();
  await page.keyboard.up('Alt');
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
  await stopsMoving(page.locator('[data-hit="room"]').first());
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
  // Done ends the drawing and goes back to Select: one tap out, never a second mode to leave.
  await page.locator('.plan-drawing').getByRole('button', { name: 'Done' }).click();
  await expect(page.locator('.plan-drawing')).toBeHidden();
  await expect(card).toBeVisible();
});

test('a door field never refuses: a width that is too wide slides the door back and says so', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'wall', index: 1 }));
  await page.getByRole('button', { name: 'Add a door', exact: true }).click();
  const wall = (await layout(page)).walls[1]!;
  const len = Math.round(Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]) * 100);
  const from = page.getByLabel('Gap to the start corner', { exact: true });
  await from.fill('99999');
  await from.press('Enter');
  await expect(page.locator('.pf-error')).toHaveCount(0);
  // It went as far as it can: against the next opening or the wall's end, and the box shows where it is now.
  const o = (await layout(page)).walls[1]!.openings!.at(-1)!;
  await expect(from).toHaveValue(String(Math.round((o.at - o.width / 2) * 100)));
  await expect(page.locator('.pf-note').first()).toContainText(/Made it \d+ cm/);
  const width = page.getByLabel('Width', { exact: true });
  await width.fill('81');
  await width.press('Enter');
  await expect.poll(async () => (await layout(page)).walls[1]!.openings!.at(-1)!.width).toBe(0.81);
  await width.fill(String(len + 500));
  await width.press('Enter');
  await expect(page.locator('.pf-error')).toHaveCount(0);
  const wide = (await layout(page)).walls[1]!.openings!.at(-1)!;
  await expect(width).toHaveValue(String(Math.round(wide.width * 100)));
  expect(wide.width).toBeGreaterThan(0.81);
  // Decimals and metres are understood too.
  await width.fill('0.815 m');
  await width.press('Enter');
  await expect.poll(async () => (await layout(page)).walls[1]!.openings!.at(-1)!.width).toBe(0.82);
  await expect(page.locator('.pf-note').first()).toContainText('Rounded to 82 cm');
});

test('a door is made wider by dragging its square end; − and + change it 1 cm at a time', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'opening', wall: 4, index: 0 }));
  const end = page.locator('[data-hit="oend"][data-side="end"]');
  await expect(end).toHaveCount(1);
  await stopsMoving(end); // the phone's sheet opens and the plan settles above it
  const before = (await layout(page)).walls[4]!.openings![0]!;
  const startEdge = before.at - before.width / 2;
  const box = (await end.boundingBox())!;
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const w = (await layout(page)).walls[4]!;
  // Along the wall, outwards, by 30 px.
  const u = [(w.b[0] - w.a[0]), (w.b[1] - w.a[1])];
  const n = Math.hypot(u[0]!, u[1]!);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(c.x + (u[0]! / n) * i * 5, c.y + (u[1]! / n) * i * 5);
  await page.mouse.up();
  const after = (await layout(page)).walls[4]!.openings![0]!;
  expect(after.width).toBeGreaterThan(before.width);
  expect(after.at - after.width / 2).toBeCloseTo(startEdge, 6); // the other end stayed put
  await expect(page.locator('.pl-tag', { hasText: after.width < 1 ? `${Math.round(after.width * 100)} cm wide` : `${Math.round(after.width * 100) / 100} m wide` })).toBeVisible();

  const width = page.getByLabel('Width', { exact: true });
  const shown = Number(await width.inputValue());
  await page.getByRole('button', { name: 'Width: 1 cm less' }).click();
  await expect(width).toHaveValue(String(shown - 1));
  await page.getByRole('button', { name: 'Width: 1 cm more' }).click();
  await page.getByRole('button', { name: 'Width: 1 cm more' }).click();
  await expect(width).toHaveValue(String(shown + 1));
});

test('a new door never lands on another opening, and can be set to 81 cm before placing', async ({ page }) => {
  await tool(page, 'Door');
  await expect(page.locator('.plan-drawing')).toContainText('door, 90 cm wide');
  await page.locator('.plan-drawing').getByRole('button', { name: 'Width' }).click();
  const w = page.getByLabel('Width of the new door', { exact: true });
  await w.fill('81');
  await w.press('Enter');
  await expect(page.locator('.plan-drawing')).toContainText('door, 81 cm wide');
  // Tap right on the middle of the first window of the top wall.
  const win = (await layout(page)).walls[0]!.openings![0]!;
  const hit = page.locator('[data-hit="opening"][data-wall="0"][data-i="0"]');
  const box = (await hit.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await layout(page)).walls[0]!.openings!.length).toBe(5);
  const door = (await layout(page)).walls[0]!.openings!.at(-1)!;
  expect(door.kind).toBe('door');
  expect(door.width).toBe(0.81);
  const overlap = Math.min(door.at + door.width / 2, win.at + win.width / 2) - Math.max(door.at - door.width / 2, win.at - win.width / 2);
  expect(overlap).toBeLessThanOrEqual(1e-6);
  await expect(page.locator('.plan-panel .notice.warn')).toHaveCount(0);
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

test('a wall inside the home shows its length only under the mouse or when selected, as a thin dimension line', async ({ page }, info) => {
  test.skip(isPhone(info), 'no mouse on a phone');
  await page.goto('/plan?demo=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  await expect(page.locator('[data-wall-label="0"]')).toBeVisible(); // the outer lengths always show
  // An inner wall: one without a length on show, whose middle the mouse can reach.
  const spot = await page.evaluate(() => {
    for (const el of document.querySelectorAll<SVGLineElement>('.pl-hit[data-hit="wall"]')) {
      const i = el.dataset.i!;
      if (document.querySelector(`[data-wall-label="${i}"]`)) continue;
      const r = el.getBoundingClientRect();
      for (const t of [0.5, 0.35, 0.65, 0.25, 0.75]) {
        const x = el.x1.baseVal.value + (el.x2.baseVal.value - el.x1.baseVal.value) * t, y = el.y1.baseVal.value + (el.y2.baseVal.value - el.y1.baseVal.value) * t;
        const svg = el.ownerSVGElement!.getBoundingClientRect();
        if (document.elementFromPoint(svg.x + x, svg.y + y) === el && r.width + r.height > 60) return { i, x: svg.x + x, y: svg.y + y };
      }
    }
    return null;
  });
  expect(spot).not.toBeNull();
  await expect(page.locator('.pl-dim-line')).toHaveCount(0);
  await page.mouse.move(spot!.x, spot!.y);
  await expect(page.locator(`[data-wall-label="${spot!.i}"]`)).toBeVisible();
  await expect(page.locator('.pl-dim-line')).toHaveCount(1);
  await page.mouse.move(5, 5);
  await expect(page.locator(`[data-wall-label="${spot!.i}"]`)).toHaveCount(0);
});

test('a table lamp put on a table stands on it, moves with it, and stays on the floor when the table goes', async ({ page }, info) => {
  const errors = watchErrors(page);
  const table = page.locator('[data-hit="furniture"][data-id="living-coffee"]');
  const before = (await layout(page)).fixtures.length;
  await tool(page, 'Lamp');
  await openPanel(page);
  await page.getByRole('group', { name: 'Type of lamp' }).getByRole('button', { name: 'Table lamp', exact: true }).click();
  await expect(page.locator('.plan-drawing')).toContainText('place the table lamp');
  await stopsMoving(table);
  const box = (await table.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await layout(page)).fixtures.length).toBe(before + 1);
  const lamp = async () => (await layout(page)).fixtures[before]!;
  const coffee = async () => (await layout(page)).furniture.find((f) => f.id === 'living-coffee')!;
  expect(await lamp()).toMatchObject({ kind: 'table_lamp', standsOn: 'living-coffee' });
  expect((await lamp()).position[1]).toBe(0.38);
  await expect(page.getByTestId('stand-note')).toHaveText('On the coffee table. Move the coffee table and the lamp comes too.');
  // Really on screen, with nothing over it (on a phone the lamp's sheet is open by now).
  const seen = () => page.getByTestId('stand-note').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  await stopsMoving(page.locator('.plan-panel'));
  expect(await seen()).toBe(true);
  await openPanel(page);
  await expect(page.locator('.plan-stands')).toHaveText('Stands on: Coffee table');
  await stopsMoving(page.locator('.plan-panel'));
  await page.screenshot({ path: `${SHOTS}/on-the-table-${info.project.name}.png` });

  // The table's X typed: the lamp goes the same way.
  const was = { lamp: (await lamp()).position, table: (await coffee()).position };
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'furniture', id: 'living-coffee' }));
  await openPanel(page);
  await page.locator('.plan-details summary').click();
  const x = page.locator('.plan-panel').getByLabel('X', { exact: true });
  await x.fill(String(Math.round(was.table[0] * 100) - 40));
  await x.press('Enter');
  await expect.poll(async () => (await coffee()).position[0]).toBeCloseTo(was.table[0] - 0.4, 5);
  expect((await lamp()).position[0]).toBeCloseTo(was.lamp[0] - 0.4, 5);
  expect((await lamp()).standsOn).toBe('living-coffee');

  await page.locator('.plan-panel').getByRole('button', { name: /Delete/ }).click();
  await expect.poll(async () => (await coffee()) === undefined).toBe(true);
  expect(await lamp()).toMatchObject({ kind: 'table_lamp' });
  expect((await lamp()).standsOn).toBeUndefined();
  expect((await lamp()).position[1]).toBe(0);
  await expect(page.getByTestId('stand-note')).toHaveText('The coffee table is gone. The lamp is on the floor now.');
  await page.screenshot({ path: `${SHOTS}/on-the-floor-${info.project.name}.png` });

  // One undo brings the table back with the lamp on it.
  await page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => (await lamp()).standsOn).toBe('living-coffee');
  await expect(page.getByTestId('stand-note')).toHaveCount(0); // what is no longer so is not still said
  expect(errors).toEqual([]);
});

test('a drag on a table moves it, the lamp on it too, also when the drag starts on the lamp', async ({ page }, info) => {
  const errors = watchErrors(page);
  const table = page.locator('[data-hit="furniture"][data-id="living-coffee"]');
  const before = (await layout(page)).fixtures.length;
  await tool(page, 'Lamp');
  await openPanel(page);
  await page.getByRole('group', { name: 'Type of lamp' }).getByRole('button', { name: 'Table lamp', exact: true }).click();
  await stopsMoving(table);
  const middle = async () => {
    await stopsMoving(page.locator('.plan-panel'));
    await stopsMoving(table);
    const box = (await table.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const at = await middle();
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await layout(page)).fixtures.length).toBe(before + 1);
  const lamp = async () => (await layout(page)).fixtures[before]!;
  const coffee = async () => (await layout(page)).furniture.find((f) => f.id === 'living-coffee')!;
  const picked = () => page.evaluate(() => window.__lumenStore!.get().planSelection);
  const drag = async (way: -1 | 1) => {
    const from = await middle();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 5; i++) await page.mouse.move(from.x + way * i * 8, from.y);
    await page.mouse.up();
  };
  /** The table went, at the size it was, and the lamp went the same way with it. */
  const together = async (way: -1 | 1) => {
    const was = { table: await coffee(), lamp: await lamp() };
    await drag(way);
    const now = { table: await coffee(), lamp: await lamp() };
    expect((now.table.position[0] - was.table.position[0]) * way).toBeGreaterThan(0.1);
    expect(now.table.size).toEqual(was.table.size);
    expect(now.lamp.standsOn).toBe('living-coffee');
    expect(now.lamp.position[0] - was.lamp.position[0]).toBeCloseTo(now.table.position[0] - was.table.position[0], 5);
  };

  // Right after placing, the lamp is picked and lies over the middle of its table: the drag still moves the table.
  await together(-1);
  expect(await picked()).toEqual({ type: 'furniture', id: 'living-coffee' });
  // With the table picked, the lamp is still seen on it, and a drag in its middle moves, never stretches.
  await expect(page.locator('.pl-lifted-lamp')).toHaveCount(1);
  await together(1); // back again: further the same way would take it out of the home, which is refused
  await middle();
  await page.screenshot({ path: `${SHOTS}/table-picked-${info.project.name}.png` });

  // A press picks the lamp itself; then a drag moves it alone.
  const spot = await middle();
  await page.mouse.click(spot.x, spot.y);
  await expect.poll(async () => (await picked())?.type).toBe('fixture');
  const was = { table: (await coffee()).position, lamp: (await lamp()).position };
  await drag(-1);
  expect((await coffee()).position).toEqual(was.table);
  expect((await lamp()).position[0]).toBeLessThan(was.lamp[0] - 0.1);
  expect(errors).toEqual([]);
});

