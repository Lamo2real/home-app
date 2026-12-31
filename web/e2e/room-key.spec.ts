import type { HomeLayout } from '../../shared/contract';
import { isPhone, settled, SHOTS, stopsMoving, storeReady, watchErrors } from './helpers';
import { expect, test, type Page } from './test';

/** A room's light key on the 3D home (docs/LOOK.md "A room's light key"), and a lamp in the wrong room (docs/LAYOUT-EDITOR.md). */
const key = (page: Page, name: string) => page.locator('.room-key').and(page.getByRole('switch', { name: `${name} lights`, exact: true }));
const lit = (page: Page, room: string) => page.evaluate((r) => {
  const { home, pending } = window.__lumenStore!.get(), ids = home!.rooms.find((x) => x.name === r)!.lightIds;
  return ids.filter((id) => pending[id]?.target.on ?? home!.lights.find((l) => l.id === id)!.on).length;
}, room);

test('one press on the key at a room’s name turns the room off, and again on; the name still opens the room', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto('/?demo=1');
  await storeReady(page);
  await settled(page);
  const living = key(page, 'Living room');
  await expect(living).toHaveAttribute('aria-checked', 'true');
  await stopsMoving(living);

  // Every room with lamps has one, 48 px, on no other key, no other name and no lamp's button, and what is pressed there is the key.
  const got = await page.evaluate(() => {
    const box = (e: Element) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, of: e.getAttribute('aria-label') ?? e.textContent }; };
    const seen = (q: string) => [...document.querySelectorAll<HTMLElement>(q)].filter((e) => getComputedStyle(e).visibility !== 'hidden');
    return {
      keys: seen('.room-key').map((e) => ({ ...box(e), hit: document.elementFromPoint((box(e).l + box(e).r) / 2, (box(e).t + box(e).b) / 2)?.closest('.room-key') === e, cursor: getComputedStyle(e).cursor })),
      names: seen('.overlay .room-tag:not(.building-home) .room-tag-pill').map(box), lamps: seen('.hotspot').map(box),
      rooms: window.__lumenStore!.get().layout.rooms.length,
    };
  });
  expect(got.keys).toHaveLength(got.rooms);
  type Box = (typeof got.names)[number];
  const over = (a: Box, b: Box) => a.l < b.r - 1 && a.r > b.l + 1 && a.t < b.b - 1 && a.b > b.t + 1;
  for (const k of got.keys) {
    expect(Math.min(k.r - k.l, k.b - k.t)).toBeGreaterThanOrEqual(47.9);
    expect(k.hit, `${k.of} can be pressed`).toBe(true);
    expect(k.cursor).toBe('default');
    for (const o of [...got.keys.filter((x) => x !== k), ...got.names.filter((n) => `${n.of} lights` !== k.of), ...got.lamps]) expect(over(k, o), `${k.of} on ${o.of}`).toBe(false);
  }
  await page.screenshot({ path: `${SHOTS}/room-key-${info.project.name}.png` });

  // Held down it stays under the finger.
  const box = (await living.boundingBox())!;
  await page.mouse.move(box.x + 24, box.y + 24);
  await page.mouse.down();
  const held = (await living.boundingBox())!;
  expect(Math.hypot(held.x - box.x, held.y - box.y)).toBeLessThan(2);
  await page.mouse.up();
  await expect(living).toHaveAttribute('aria-checked', 'false');
  expect(await lit(page, 'Living room')).toBe(0);
  expect(await lit(page, 'Dining')).toBe(1); // no other room
  await expect(page.locator('.room-view')).toHaveCount(0); // the room did not open
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect(living).toHaveAttribute('aria-checked', 'true');

  await page.locator('.room-tag', { hasText: 'Living room' }).click();
  const plate = page.getByRole('region', { name: 'Living room lights' }), all = plate.getByRole('switch', { name: 'All of Living room' });
  await stopsMoving(plate);
  await expect(key(page, 'Living room')).toBeHidden();
  await expect(all).toBeInViewport({ ratio: 1 });
  await expect(all).toHaveText('On');
  await all.click();
  await expect(all).toHaveText('Off');
  expect(await lit(page, 'Living room')).toBe(0);
  expect(errors).toEqual([]);
});

test('the keys are gone outside and while you walk', async ({ page }) => {
  await page.goto('/?demo=1');
  await storeReady(page);
  await settled(page);
  await expect(key(page, 'Living room')).toBeVisible();
  await page.evaluate(() => window.__lumen!.house!.showBuilding());
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.view)).toBe('building');
  await expect(page.locator('.room-key').filter({ visible: true })).toHaveCount(0);
  await page.evaluate(() => window.__lumen!.house!.goInside());
  await expect(key(page, 'Living room')).toBeVisible();
  await page.evaluate(() => { void window.__lumen!.house!.walk('living'); });
  await expect(page.locator('.walk-leave')).toBeVisible();
  await expect(page.locator('.room-key').filter({ visible: true })).toHaveCount(0);
});

test('a lamp drawn in the bathroom that Hue has in the living room: Home says so once, and one press moves it', async ({ page }, info) => {
  const errors = watchErrors(page);
  if (isPhone(info)) await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/?demo=1');
  await storeReady(page);
  const put = () => page.evaluate(() => window.__lumenStore!.editLayout((l: HomeLayout) => {
    const bath = l.fixtures.find((f) => f.roomId === 'bath')!;
    return { ...l, placeholder: false, fixtures: l.fixtures.map((f) => (f.id === 'f-living-reading' ? { ...f, kind: 'ceiling' as const, standsOn: undefined, roomId: 'bath', position: [bath.position[0] + 0.5, 2.4, bath.position[2]] as [number, number, number] } : f)) };
  }, { trusted: true }));
  await put();
  const note = page.getByTestId('wrong-room');
  await expect(note).toContainText('Reading lamp is in the Bathroom here, but Hue has it in the Living room.');
  for (const name of ['Move it to the Living room', 'It is right here']) expect((await note.getByRole('button', { name }).boundingBox())!.height, name).toBeGreaterThanOrEqual(48);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/wrong-room-home-${info.project.name}.png` });

  // In the lamp's own panel too.
  await page.evaluate(() => window.__lumenStore!.select({ kind: 'light', id: window.__lumenStore!.get().layout.fixtures.find((f) => f.id === 'f-living-reading')!.hueLightId! }));
  const panel = page.locator('.lamp-panel');
  await expect(panel).toContainText('This lamp is in the Bathroom here, but Hue has it in the Living room.');
  await stopsMoving(panel);
  await page.screenshot({ path: `${SHOTS}/wrong-room-panel-${info.project.name}.png` });
  await panel.getByRole('button', { name: 'Move it to the Living room' }).click();
  await expect(note).toHaveCount(0);
  const roomOf = () => page.evaluate(() => window.__lumenStore!.get().layout.fixtures.find((f) => f.id === 'f-living-reading')!.roomId);
  expect(await roomOf()).toBe('living');

  // Undo asks again; "It is right here" ends it.
  await page.evaluate(() => { window.__lumenStore!.select(null); window.__lumenStore!.undoLayout(); });
  expect(await roomOf()).toBe('bath');
  await note.getByRole('button', { name: 'It is right here' }).click();
  await expect(note).toHaveCount(0);
  expect(await roomOf()).toBe('bath');
  expect(errors).toEqual([]);
});
