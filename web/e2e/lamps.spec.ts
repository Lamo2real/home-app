/**
 * Lamps and rooms (docs/LAYOUT-EDITOR.md "A home from your Hue rooms", "Lamps that are not on the plan"): the example
 * home gives way to the Hue rooms in one press, lamps are put on the plan one after the other, and a note says when
 * some have no place. Demo home, no network.
 */
import { isPhone, layout, openPanel, openPlan, SHOTS, storeReady, tool, watchErrors } from './helpers';
import { expect, test, type Page } from './test';

const go = (page: Page, path: string) => page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, path);
const linked = async (page: Page) => (await layout(page)).fixtures.filter((f) => f.hueLightId).length;

test('a new person turns the example home into their Hue rooms, and one Undo takes it back', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto('/?demo=1&new=1');
  await storeReady(page);
  await go(page, '/plan');
  // Not connected: nothing to draw the rooms from, and the card says what to do first.
  const early = page.getByTestId('plan-example');
  await expect(early).toContainText('This is an example home.');
  await expect(early.getByRole('button', { name: 'Connect my lights' })).toBeVisible();
  await expect(early.getByRole('button', { name: 'Use my Hue rooms' })).toHaveCount(0);
  await page.evaluate(async () => {
    const store = window.__lumenStore!;
    (store.provider as unknown as { pretendConnect(): void }).pretendConnect();
    await store.refreshMe();
  });
  const card = page.getByTestId('plan-example');
  await expect(card).toContainText('This is an example home.');
  await expect(card.getByRole('button', { name: 'Use a picture of my floor plan' })).toBeVisible();
  const use = card.getByRole('button', { name: 'Use my Hue rooms' });
  expect((await use.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await page.screenshot({ path: `${SHOTS}/lamps-example-${info.project.name}.png` });
  const before = (await layout(page)).walls.length;

  await use.click();
  await expect(card).toHaveCount(0);
  const made = await layout(page);
  const rooms = await page.evaluate(() => window.__lumenStore!.get().home!.rooms.filter((r) => r.lightIds.length).map((r) => r.name));
  expect(made.rooms.map((r) => r.name)).toEqual(rooms);
  expect(await linked(page)).toBe(await page.evaluate(() => window.__lumenStore!.get().home!.lights.length));
  await expect(page.getByText('These are your Hue rooms.')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/lamps-rooms-${info.project.name}.png` });

  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await layout(page)).walls.length).toBe(before);
  await expect(page.getByTestId('plan-example')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Home says it is the example home, an empty plan offers the Hue rooms, and a lamp off the plan gets a slim bar', async ({ page }, info) => {
  const errors = watchErrors(page);
  if (isPhone(info)) await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/?demo=1&new=1');
  await storeReady(page);
  await page.evaluate(async () => {
    const store = window.__lumenStore!;
    (store.provider as unknown as { pretendConnect(): void }).pretendConnect();
    await store.refreshMe();
  });
  const example = page.getByTestId('home-example');
  await expect(example).toContainText('This is an example home.');
  await expect(example.getByRole('button', { name: 'Not now' })).toBeVisible();
  expect((await example.boundingBox())!.height).toBeLessThan(150);
  await page.screenshot({ path: `${SHOTS}/lamps-home-example-${info.project.name}.png` });

  await go(page, '/plan');
  await page.evaluate(() => window.__lumenStore!.clearLayout());
  await page.getByRole('region', { name: 'Draw your home' }).getByRole('button', { name: 'Use my Hue rooms' }).click();
  await expect.poll(async () => (await layout(page)).rooms.length).toBeGreaterThan(0);

  await go(page, '/');
  await expect(example).toHaveCount(0);
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, fixtures: l.fixtures.slice(1) })));
  const bar = page.getByTestId('home-empty');
  await expect(bar).toContainText('1 lamp is not on your plan');
  for (const name of ['Put it in its room', 'Not now']) {
    expect((await bar.getByRole('button', { name }).boundingBox())!.height, name).toBeGreaterThanOrEqual(48);
  }
  expect((await bar.boundingBox())!.height).toBeLessThan(150);
  await page.screenshot({ path: `${SHOTS}/lamps-home-bar-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test('lamps with no place: the list comes first, one is picked, and placing it picks the next', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openPlan(page);
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, fixtures: [] })));
  const note = page.getByTestId('plan-lamps');
  await expect(note).toContainText(/\d+ lamps are not on your plan/);

  await tool(page, 'Lamp');
  if (isPhone(info)) await openPanel(page);
  const mine = page.getByRole('list', { name: 'Your lamps' }).getByRole('button');
  const count = await mine.count();
  expect(count).toBeGreaterThan(3);
  await expect(mine.first()).toHaveAttribute('aria-pressed', 'true');
  // Your lamps stand above the shapes.
  const list = (await mine.first().boundingBox())!, shapes = (await page.getByRole('group', { name: 'Type of lamp' }).boundingBox())!;
  expect(list.y).toBeLessThan(shapes.y);
  const second = await mine.nth(1).textContent();
  await page.screenshot({ path: `${SHOTS}/lamps-tool-${info.project.name}.png` });

  const room = (await page.locator('.pl-room-label', { hasText: 'Living room' }).boundingBox())!;
  await page.mouse.click(room.x + room.width / 2, room.y - 30);
  await expect.poll(() => linked(page)).toBe(1);
  // The tool stays on, and the next lamp is picked.
  await expect(mine).toHaveCount(count - 1);
  await expect(mine.first()).toHaveText(second!);
  await expect(mine.first()).toHaveAttribute('aria-pressed', 'true');

  // The note puts the rest in their rooms, and one Undo takes them off again.
  await tool(page, 'Select');
  await note.getByRole('button', { name: 'Put them in their rooms' }).click();
  await expect.poll(() => linked(page)).toBe(count);
  await expect(note).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => linked(page)).toBe(1);

  // "Not now" puts it away for these lamps, after a reload too.
  await note.getByRole('button', { name: 'Not now' }).click();
  await expect(note).toHaveCount(0);
  expect(errors).toEqual([]);
});
