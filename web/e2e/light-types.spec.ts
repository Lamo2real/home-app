import { expect, test, type Page } from './test';
import { goTo, isPhone, layout, openPanel, openPlan, settled, SHOTS, stopsMoving, tool, watchErrors } from './helpers';
import type { Fixture, HomeLayout } from '../../shared/contract';

// docs/LIGHT-TYPES.md: every light type placed, edited and deleted from the Plan.

const fixture = async (page: Page, id: string): Promise<Fixture | undefined> => (await layout(page)).fixtures.find((f) => f.id === id);
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** The part of the canvas no toolbar or sheet covers, in page pixels. */
async function freeArea(page: Page) {
  const canvas = (await page.locator('.plan-svg').boundingBox())!;
  const bar = (await page.locator('.plan-toolbar').boundingBox())!;
  const panel = (await page.locator('.plan-panel').boundingBox())!;
  // The pill ("Tap the plan to place the …") is not plan either: it stands under the tool bar, or on a phone under the home.
  const pill = page.locator('.plan-drawing');
  const pillBox = (await pill.isVisible()) ? await pill.boundingBox() : null;
  const pillLow = !!pillBox && pillBox.y > canvas.y + canvas.height / 2;
  const top = Math.max(bar.y + bar.height + 16, pillBox && !pillLow ? pillBox.y + pillBox.height + 12 : 0);
  const sheetTop = panel.x < canvas.x + canvas.width - 1 ? panel.y : canvas.y + canvas.height;
  const bottom = Math.min(canvas.y + canvas.height, sheetTop, pillLow ? pillBox.y + 28 : Infinity) - 40;
  return { left: canvas.x + 40, right: canvas.x + canvas.width - 90, top, bottom, cx: canvas.x + canvas.width / 2, cy: (top + bottom) / 2 };
}

/** The free area clipped to the home's outline, so lamps land inside rooms. */
async function homeArea(page: Page) {
  const a = await freeArea(page);
  const boxes = await page.locator('[data-hit="room"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom]));
  const h = { left: Math.min(...boxes.map((b) => b[0])), top: Math.min(...boxes.map((b) => b[1])), right: Math.max(...boxes.map((b) => b[2])), bottom: Math.max(...boxes.map((b) => b[3])) };
  const left = Math.max(a.left, h.left + 30), right = Math.min(a.right, h.right - 30);
  const top = Math.max(a.top, h.top + 24), bottom = Math.min(a.bottom, h.bottom - 24);
  return { left, right, top, bottom, cx: (left + right) / 2, cy: (top + bottom) / 2 };
}

async function pickLamp(page: Page, label: string) {
  await tool(page, 'Lamp');
  // Once a lamp is picked the sheet steps down and a pill says what a tap does; Change brings the list back.
  const change = page.locator('.plan-drawing').getByRole('button', { name: 'Change' });
  if (await change.isVisible()) await change.click();
  await openPanel(page);
  const btn = page.getByRole('group', { name: 'Type of lamp' }).getByRole('button', { name: label, exact: true });
  await btn.click();
  await expect(page.locator('.plan-drawing')).toContainText(`place the ${label.toLowerCase()}`);
  await stopsMoving(page.locator('.plan-panel')); // the sheet settles
}

/** Pixels per metre, read off the scale bar. */
async function pxPerMetre(page: Page) {
  const w = await page.locator('.plan-scale-bar').evaluate((el) => el.getBoundingClientRect().width);
  const label = await page.locator('.plan-scale > span').nth(1).innerText();
  const m = label.endsWith(' cm') ? Number(label.replace(' cm', '')) / 100 : Number(label.replace(' m', ''));
  return w / m;
}

/** Places the picked type with a tap and returns the new lamp. */
async function tapPlace(page: Page, x: number, y: number): Promise<Fixture> {
  const before = new Set((await layout(page)).fixtures.map((f) => f.id));
  await page.mouse.click(x, y);
  await expect.poll(async () => (await layout(page)).fixtures.length).toBe(before.size + 1);
  return (await layout(page)).fixtures.find((f) => !before.has(f.id))!;
}

async function dragPlace(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<Fixture> {
  const before = new Set((await layout(page)).fixtures.map((f) => f.id));
  // Alt drags freely, so the length comes from the drag alone (smart snapping: plan-snap.spec.ts).
  await page.keyboard.down('Alt');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10);
  await expect(page.locator('.pl-ghost-line')).toBeAttached();
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect.poll(async () => (await layout(page)).fixtures.length).toBe(before.size + 1);
  return (await layout(page)).fixtures.find((f) => !before.has(f.id))!;
}

/** Distance from a plan point to the nearest wall's centre line. */
function nearestWall(l: HomeLayout, p: [number, number]) {
  let best = { d: Infinity, thickness: 0.12 };
  for (const w of l.walls) {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
    const len2 = dx * dx + dy * dy;
    const t = Math.max(0, Math.min(1, ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dy) / len2));
    const d = Math.hypot(p[0] - (w.a[0] + dx * t), p[1] - (w.a[1] + dy * t));
    if (d < best.d) best = { d, thickness: w.thickness ?? 0.12 };
  }
  return best;
}

test.beforeEach(async ({ page }) => { await openPlan(page); });

test('the Lamp tool places all 11 light types, grouped, each with its own icon', async ({ page }, info) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  await tool(page, 'Lamp');
  await openPanel(page);
  const picker = page.getByRole('group', { name: 'Type of lamp' });
  await expect(picker.locator('.plan-lamp-group h3')).toHaveText(['Ceiling', 'Wall', 'Standing', 'Accent']);
  await expect(picker.getByRole('button')).toHaveText([
    'Ceiling light', 'Pendant light', 'Chandelier', 'Recessed spotlight / downlight', 'Spotlight', 'Track lighting',
    'Wall light', 'Floor lamp', 'Table lamp', 'LED strip', 'Bulb',
  ]);
  // Eleven different icons.
  const icons = await picker.locator('[data-lamp-icon]').evaluateAll((els) => els.map((e) => e.innerHTML));
  expect(new Set(icons).size).toBe(11);
  if (isPhone(info)) {
    for (const b of await picker.getByRole('button').all()) {
      await b.scrollIntoViewIfNeeded();
      const r = (await b.boundingBox())!;
      expect(r.height).toBeGreaterThanOrEqual(44);
    }
  }
  await picker.getByRole('button', { name: 'Chandelier', exact: true }).click();
  await stopsMoving(page.locator('.plan-panel'));
  await page.screenshot({ path: `${SHOTS}/lights-${info.project.name}-picker.png` });

  const kinds: [string, Fixture['kind']][] = [
    ['Ceiling light', 'ceiling'], ['Pendant light', 'pendant'], ['Chandelier', 'chandelier'], ['Recessed spotlight / downlight', 'recessed'],
    ['Spotlight', 'spot'], ['Floor lamp', 'floor_lamp'], ['Table lamp', 'table_lamp'], ['Bulb', 'bulb'],
  ];
  const a = await homeArea(page);
  const cols = 4;
  for (const [i, [label, kind]] of kinds.entries()) {
    await pickLamp(page, label);
    const f = await tapPlace(page, a.left + ((i % cols) + 0.5) * ((a.right - a.left) / cols), a.top + Math.floor(i / cols) * Math.min(80, (a.bottom - a.top) / 3));
    expect(f.kind).toBe(kind);
    // Placed at the type's own height and selected, ready for exact values.
    await expect(page.locator(`[data-hit="fixture"][data-id="${f.id}"]`)).toBeAttached();
    await expect(page.locator('.plan-panel-title h2')).toHaveText(label);
  }
  expect((await layout(page)).fixtures.filter((f) => f.kind === 'floor_lamp').at(-1)!.position[1]).toBe(0);
  // A table lamp stands on what was tapped: that table's top, or the floor.
  const sample = await layout(page), tl = sample.fixtures.filter((f) => f.kind === 'table_lamp').at(-1)!;
  const under = sample.furniture.find((f) => f.id === tl.standsOn);
  expect(tl.position[1]).toBe(under ? under.position[1] + under.size![1] : 0);

  // A wall light snaps onto the nearest wall face and faces into the room. The furniture goes first: a wall light is
  // refused where something stands against the wall (plan-overlap.spec.ts).
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, furniture: [] }), { trusted: true }));
  await pickLamp(page, 'Wall light');
  const w0 = await homeArea(page);
  const wl = await tapPlace(page, w0.left + 10, w0.cy);
  expect(wl.kind).toBe('wall');
  const near = nearestWall(await layout(page), [wl.position[0], wl.position[2]]);
  expect(Math.abs(near.d - near.thickness / 2)).toBeLessThan(0.002);
  expect(typeof wl.rotation).toBe('number');
  await expect(page.locator(`.pl-fixture[data-id="${wl.id}"] .pl-wall-lamp`)).toBeAttached();

  // An LED strip by click-drag: its length and direction come from the drag.
  await pickLamp(page, 'LED strip');
  const b = await homeArea(page);
  const ppm = await pxPerMetre(page);
  const strip = await dragPlace(page, { x: b.left + 40, y: b.bottom - 6 }, { x: b.left + 40 + 1.6 * ppm, y: b.bottom - 6 });
  expect(strip.kind).toBe('strip');
  expect(strip.rotation).toBe(0);
  expect(Math.abs(strip.length! - 1.6)).toBeLessThan(0.08);

  // Track lighting by a drag to the left: rotation 180, position the centre of the rail.
  await pickLamp(page, 'Track lighting');
  const c = await homeArea(page);
  const track = await dragPlace(page, { x: c.right - 10, y: c.cy }, { x: Math.max(c.left, c.right - 10 - 1.2 * ppm), y: c.cy });
  expect(track.kind).toBe('track');
  expect(track.rotation).toBe(180);
  expect(track.length!).toBeGreaterThanOrEqual(0.3);
  // A plain click places the default length.
  await pickLamp(page, 'LED strip');
  const d = await homeArea(page);
  const tapped = await tapPlace(page, d.cx - 30, d.cy + 20);
  expect(tapped.kind).toBe('strip');
  expect(tapped.length).toBeUndefined(); // absent = the type's default, 100 cm
  await expect(page.locator('.plan-panel').getByLabel('Length', { exact: true })).toHaveValue('100');

  const placed = new Set((await layout(page)).fixtures.map((f) => f.kind));
  for (const k of ['ceiling', 'pendant', 'chandelier', 'recessed', 'spot', 'track', 'wall', 'floor_lamp', 'table_lamp', 'strip', 'bulb']) expect(placed).toContain(k);

  // The 3D view with several types in it.
  await page.keyboard.press('Escape');
  await goTo(page, 'Home', isPhone(info));
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/lights-${info.project.name}-3d.png` });
  expect(errors).toEqual([]);
});

test('a lamp\'s fields, shade and type are edited exactly; undo and delete work', async ({ page }, info) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  await pickLamp(page, 'Pendant light');
  const a = await freeArea(page);
  const f = await tapPlace(page, a.cx, a.cy);
  expect(f.kind).toBe('pendant');
  const panel = page.locator('.plan-panel');
  await openPanel(page);

  // Height in cm, stored in metres.
  const height = panel.getByLabel('Height', { exact: true });
  await height.fill('183');
  await height.press('Enter');
  await expect.poll(async () => (await fixture(page, f.id))!.position[1]).toBe(1.83);

  // The built-in shade shows; size, style and colour are typed exactly.
  const diameter = panel.getByLabel('Diameter', { exact: true });
  await expect(diameter).toHaveValue('35');
  await diameter.fill('48');
  await diameter.press('Enter');
  await expect.poll(async () => (await fixture(page, f.id))!.shade?.diameter).toBe(0.48);
  const shadeH = panel.getByLabel('Shade height', { exact: true });
  await shadeH.fill('26');
  await shadeH.press('Enter');
  await panel.getByLabel('Style', { exact: true }).selectOption('bell');
  await panel.getByLabel('Colour', { exact: true }).fill('#a0c4de');
  await expect.poll(async () => (await fixture(page, f.id))!.shade).toEqual({ style: 'bell', color: '#a0c4de', diameter: 0.48, height: 0.26 });
  // Too big is made to fit, and the field says so; then it is set back. In the middle of the living room, where a shade
  // that wide touches nothing: one that would is refused instead (plan-overlap.spec.ts).
  await page.evaluate((id) => window.__lumenStore!.editLayout((l) => ({ ...l, fixtures: l.fixtures.map((x) => (x.id === id ? { ...x, position: [-2.4, x.position[1], -1.6] } : x)) })), f.id);
  await diameter.fill('400');
  await diameter.press('Enter');
  await expect(panel.locator('.pf-note')).toContainText('Made it 150 cm, the most it can be here.');
  await expect.poll(async () => (await fixture(page, f.id))!.shade!.diameter).toBe(1.5);
  await diameter.fill('48');
  await diameter.press('Enter');
  await expect.poll(async () => (await fixture(page, f.id))!.shade!.diameter).toBe(0.48);
  // The shade's circle is drawn to scale.
  await expect(page.locator(`.pl-fixture[data-id="${f.id}"] .pl-shade`)).toBeAttached();
  await panel.getByText('Shade', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/lights-${info.project.name}-inspector-shade.png` });

  // Remove the shade, then add one back.
  await panel.getByRole('button', { name: 'Remove shade' }).click();
  await expect.poll(async () => (await fixture(page, f.id))!.shade).toBeNull();
  await expect(page.locator(`.pl-fixture[data-id="${f.id}"] .pl-shade`)).toHaveCount(0);
  await panel.getByRole('button', { name: 'Add shade' }).click();
  await expect.poll(async () => (await fixture(page, f.id))!.shade?.style).toBe('dome');
  await panel.getByLabel('Diameter', { exact: true }).fill('40');
  await panel.getByLabel('Diameter', { exact: true }).press('Enter');
  await expect.poll(async () => (await fixture(page, f.id))!.shade?.diameter).toBe(0.4);

  // Change the type: a chandelier keeps the shade and gets arms.
  await panel.getByLabel('Type', { exact: true }).selectOption('chandelier');
  await expect.poll(async () => (await fixture(page, f.id))!.kind).toBe('chandelier');
  expect((await fixture(page, f.id))!.arms).toBe(6);
  expect((await fixture(page, f.id))!.shade?.diameter).toBe(0.4);
  const arms = panel.getByLabel('Arms', { exact: true });
  await arms.fill('8');
  await arms.press('Enter');
  await expect.poll(async () => (await fixture(page, f.id))!.arms).toBe(8);
  await expect(page.locator(`.pl-fixture[data-id="${f.id}"] .pl-arm`)).toHaveCount(8);
  // Too few is made to fit, and the field says so; then it is set back.
  await arms.fill('2');
  await arms.press('Enter');
  await expect(panel.locator('.pf-note')).toContainText('Made it 3, the least it can be.');
  await expect.poll(async () => (await fixture(page, f.id))!.arms).toBe(3);
  await arms.fill('8');
  await arms.press('Enter');
  await expect.poll(async () => (await fixture(page, f.id))!.arms).toBe(8);

  // Track lighting: no shade; length, rotation, tilt and heads.
  await panel.getByLabel('Type', { exact: true }).selectOption('track');
  await expect.poll(async () => (await fixture(page, f.id))!.kind).toBe('track');
  const t0 = (await fixture(page, f.id))!;
  expect(t0.shade).toBeUndefined();
  expect(t0.arms).toBeUndefined();
  expect([t0.length, t0.heads, t0.tilt, t0.rotation]).toEqual([1.5, 3, 90, 0]);
  // A track hangs on the ceiling: it takes a track's height, not the pendant's.
  expect(t0.position[1]).toBe(2.45);
  await expect(panel.getByRole('button', { name: 'Add shade' })).toHaveCount(0);
  const length = panel.getByLabel('Length', { exact: true });
  await length.fill('240');
  await length.press('Enter');
  const rotation = panel.getByLabel('Rotation', { exact: true });
  await rotation.fill('30');
  await rotation.press('Enter');
  const tilt = panel.getByLabel('Tilt', { exact: true });
  await tilt.fill('45');
  await tilt.press('Enter');
  const heads = panel.getByLabel('Heads', { exact: true });
  await heads.fill('5');
  await heads.press('Enter');
  await expect.poll(async () => {
    const x = (await fixture(page, f.id))!;
    return [x.length, x.rotation, x.tilt, x.heads];
  }).toEqual([2.4, 30, 45, 5]);
  // The rail is drawn its real length.
  const ppm = await pxPerMetre(page);
  const drawn = await page.locator(`.pl-fixture[data-id="${f.id}"] .pl-track`).evaluate((el) => {
    const l = el as SVGLineElement;
    return Math.hypot(l.x2.baseVal.value - l.x1.baseVal.value, l.y2.baseVal.value - l.y1.baseVal.value);
  });
  expect(Math.abs(drawn / ppm - 2.4)).toBeLessThan(0.02);
  await expect(page.locator(`.pl-fixture[data-id="${f.id}"] .pl-head`)).toHaveCount(5);
  // Too much tilt is made to fit, and the field says so; Undo takes it back.
  await tilt.fill('95');
  await tilt.press('Enter');
  await expect(panel.locator('.pf-note')).toContainText('Made it 90°, the most it can be.');
  await expect.poll(async () => (await fixture(page, f.id))!.tilt).toBe(90);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await fixture(page, f.id))!.tilt).toBe(45);

  // Undo goes back one edit at a time.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await fixture(page, f.id))!.heads).toBe(3);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(async () => (await fixture(page, f.id))!.heads).toBe(5);
  // Back to a pendant: the track's fields go, the built-in shade comes back.
  await panel.getByLabel('Type', { exact: true }).selectOption('pendant');
  await expect.poll(async () => (await fixture(page, f.id))!.kind).toBe('pendant');
  const p1 = (await fixture(page, f.id))!;
  expect([p1.length, p1.heads, p1.tilt, p1.rotation]).toEqual([undefined, undefined, undefined, undefined]);
  expect(p1.shade?.style).toBe('dome');
  expect(r6(p1.position[1])).toBe(1.7); // a pendant's own drop again, not the ceiling's height

  // Delete, and undo brings it back.
  await page.getByRole('button', { name: 'Delete this lamp' }).click();
  await expect.poll(async () => !!(await fixture(page, f.id))).toBe(false);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => !!(await fixture(page, f.id))).toBe(true);
  expect(errors).toEqual([]);
});

test('a wall light dragged along the plan stays on a wall face', async ({ page }) => {
  await pickLamp(page, 'Wall light');
  const room = (await page.locator('[data-hit="room"]').first().boundingBox())!;
  const f = await tapPlace(page, room.x + room.width / 2, room.y + 16);
  const hit = page.locator(`[data-hit="fixture"][data-id="${f.id}"]`);
  const box = (await hit.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(start.x + i * 6, start.y + i * 2);
  await page.mouse.up();
  const after = (await fixture(page, f.id))!;
  expect(after.position[0]).not.toBe(f.position[0]);
  const near = nearestWall(await layout(page), [after.position[0], after.position[2]]);
  expect(Math.abs(near.d - near.thickness / 2)).toBeLessThan(0.002);
  expect(after.rotation).toBe(f.rotation);
});

test('a lamp turned into a wall light in the Inspector moves onto the nearest wall face, facing the room', async ({ page }) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  await pickLamp(page, 'Pendant light');
  const room = (await page.locator('[data-hit="room"]').first().boundingBox())!;
  const f = await tapPlace(page, room.x + room.width / 2, room.y + Math.min(40, room.height / 4));
  const panel = page.locator('.plan-panel');
  await openPanel(page);
  await panel.getByLabel('Type', { exact: true }).selectOption('wall');
  await expect.poll(async () => (await fixture(page, f.id))!.kind).toBe('wall');
  const w = (await fixture(page, f.id))!;
  const l = await layout(page);
  const at: [number, number] = [w.position[0], w.position[2]];
  const near = nearestWall(l, at);
  expect(Math.abs(near.d - near.thickness / 2)).toBeLessThan(0.002);
  expect(w.position[1]).toBe(1.8); // a wall light's height, not the pendant's drop
  // It faces away from the wall: a step along its facing (sin θ, cos θ) moves further from the wall.
  const t = (w.rotation ?? 0) * Math.PI / 180;
  const ahead = nearestWall(l, [at[0] + Math.sin(t) * 0.1, at[1] + Math.cos(t) * 0.1]);
  expect(ahead.d).toBeGreaterThan(near.d + 0.09);
  await expect(page.locator(`.pl-fixture[data-id="${f.id}"] .pl-wall-lamp`)).toBeAttached();
  // Undo puts the pendant back where it was.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await fixture(page, f.id))!.kind).toBe('pendant');
  expect((await fixture(page, f.id))!.position).toEqual(f.position);
  expect(errors).toEqual([]);
});
