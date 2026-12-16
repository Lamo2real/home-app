import { expect, test, type Page } from './test';
import { isPhone, settled, SHOTS } from './helpers';

// Walking inside a room (docs/WALK.md): double-tap a room to stand in it, look and walk like a game,
// switch lamps from where you stand, and leave. Demo home: nothing reaches Hue.

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
});

const spot = (page: Page) => page.evaluate(() => window.__lumen!.house!.walkSpot);

/** The living room's floor on screen: where its name sits (the names are buttons, so they are let through). */
async function livingFloor(page: Page) {
  await page.addStyleTag({ content: '.overlay, .overlay * { pointer-events: none !important; }' });
  const box = (await page.locator('.room-tag', { hasText: 'Living room' }).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** On a phone the two taps go in one go: two separate touchscreen.tap calls can land more than the
 *  400 ms double-tap window apart on a slow CI machine, which a real finger never would. */
async function doubleTap(page: Page, p: { x: number; y: number }, phone: boolean) {
  if (!phone) { await page.mouse.dblclick(p.x, p.y); return; }
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.stage canvas')!;
    const at = { clientX: x, clientY: y, pointerId: 7, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true };
    for (let i = 0; i < 2; i++) {
      canvas.dispatchEvent(new PointerEvent('pointerdown', at));
      canvas.dispatchEvent(new PointerEvent('pointerup', at));
    }
  }, p);
}

/** Turns the view (as a mouse would) to face a point on the plan. */
async function faceTowards(page: Page, to: [number, number]) {
  await page.evaluate(([x, z]) => {
    const h = window.__lumen!.house!;
    const s = h.walkSpot!;
    const want = Math.atan2(-(x - s.pos[0]), -(z - s.pos[1]));
    let d = want - s.yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    h.look(-d / 0.0032, 0);
  }, to);
}

type Spot = { pos: [number, number]; yaw: number; roomId: string | null };
/** Holds a key (W by default) until `done` says you are there; fails after 30 s (CI draws slowly). */
async function walkUntil(page: Page, done: (s: Spot) => boolean, code = 'KeyW') {
  await page.evaluate((c) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: c })), code);
  try {
    await expect.poll(async () => done((await spot(page))!), { timeout: 30_000, intervals: [50] }).toBe(true);
  } finally {
    await page.evaluate((c) => window.dispatchEvent(new KeyboardEvent('keyup', { code: c, key: c })), code);
  }
}

/** One tap or click at a screen point: on a phone a finger, in one go (WebKit has no touch through CDP). */
async function tap(page: Page, p: { x: number; y: number }, phone: boolean) {
  if (!phone) { await page.mouse.click(p.x, p.y); return; }
  await page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('.stage canvas')!;
    const at = { clientX: x, clientY: y, pointerId: 8, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', at));
    canvas.dispatchEvent(new PointerEvent('pointerup', at));
  }, p);
}

async function middle(page: Page) {
  const host = (await page.locator('.canvas-host').boundingBox())!;
  return { x: host.x + host.width / 2, y: host.y + host.height / 2, host };
}

async function hold(page: Page, code: string, ms: number) {
  await page.evaluate(async ([c, t]) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: c, key: c }));
    await new Promise((r) => setTimeout(r, t));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: c, key: c }));
  }, [code, ms] as const);
}

test('double-tap a room to stand in it; the top bar names it, the lamp buttons step aside, nothing draws while you stand still', async ({ page }, info) => {
  const phone = isPhone(info);
  await doubleTap(page, await livingFloor(page), phone);
  await expect(page.locator('.walk-room')).toHaveText('Living room');
  await expect(page.getByRole('button', { name: 'Leave and see the whole room' })).toBeVisible();
  // The hint shows for 6 s; a slow CI machine may get here after it has gone, and "?" brings it back.
  const help = page.getByRole('button', { name: 'How to walk around' });
  await expect(page.locator('.walk-hint').or(help)).toBeVisible();
  if (await help.isVisible()) await help.click();
  await expect(page.locator('.walk-hint')).toContainText(phone ? 'Drag to look around' : 'W A S D to walk');
  await expect(page.locator('.overlay')).toBeHidden();
  await expect(page.locator('.walk-stick')).toHaveCount(phone ? 1 : 0);
  expect((await spot(page))!.roomId).toBe('living');
  // The scene bar stays, and scenes now change the room you stand in.
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  expect(await page.evaluate(() => window.__lumenStore!.get().focusRoom)).toBe('living');
  await settled(page);
  const f = await page.evaluate(() => window.__lumen!.frames());
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__lumen!.frames())).toBe(f);
  await page.screenshot({ path: `${SHOTS}/walk-${info.project.name}.png` });
});

test('W A S D walks, arrows turn, walls stop you, and you can walk into the next room', async ({ page }, info) => {
  test.skip(isPhone(info), 'keys are the computer’s');
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  const s0 = (await spot(page))!;
  // You start facing the open floor, never straight at the sofa: W walks, the left arrow turns.
  await walkUntil(page, (s) => Math.hypot(s.pos[0] - s0.pos[0], s.pos[1] - s0.pos[1]) > 0.4);
  const s1 = (await spot(page))!;
  await walkUntil(page, (s) => s.yaw > s1.yaw + 0.3, 'ArrowLeft');
  expect((await spot(page))!.pos).toEqual(s1.pos); // turning doesn't walk
  // Walk over into the open-plan dining room: the top bar and the scenes follow. CI's software GPU draws a
  // frame every few seconds, so start a short step from the edge (the whole route is in walk.test.ts).
  await page.evaluate(() => window.__lumen!.house!.placeForTests([0.3, -1.8], -Math.PI / 2, 0)); // facing +x
  await walkUntil(page, (s) => s.roomId === 'dining');
  await expect(page.locator('.walk-room')).toHaveText('Dining');
  expect(await page.evaluate(() => window.__lumenStore!.get().focusRoom)).toBe('dining');
  // Into the north wall: stops short of it, never through.
  await page.evaluate(() => window.__lumen!.house!.placeForTests([-2.445, -3.15], 0, 0)); // due north, −z
  await walkUntil(page, (s) => s.pos[1] < -3.4);
  await hold(page, 'KeyW', 1500); // keep pushing into the wall
  const s2 = (await spot(page))!;
  expect(s2.pos[1]).toBeGreaterThanOrEqual(-3.8 + 0.1 + 0.22 - 0.01); // the wall's inner face, plus your reach
});

test('the dot names the lamp you look at; Enter or a click switches it; Esc leaves and gives the keyboard back', async ({ page }, info) => {
  test.skip(isPhone(info), 'the phone taps');
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await page.getByRole('button', { name: 'Walk around Living room' }).click();
  await settled(page);
  // Stand in the open, past the end of the sofa, and look straight at the reading lamp's shade.
  await page.evaluate(() => {
    const h = window.__lumen!.house!;
    const from: [number, number] = [-3.0, -0.1], lamp: [number, number] = [-0.9, -0.1];
    h.placeForTests(from, Math.atan2(-(lamp[0] - from[0]), -(lamp[1] - from[1])), -0.07);
  });
  await expect(page.locator('.walk-aim-name')).toHaveText('Reading lamp');
  await expect(page.locator('.walk-dot')).toHaveAttribute('data-aim', 'true');
  const asked = () => page.evaluate(() => !!window.__lumenStore!.intended('demo-living-reading')?.on);
  const before = await asked();
  await page.keyboard.press('Enter');
  await expect.poll(asked).toBe(!before);
  const host = (await page.locator('.canvas-host').boundingBox())!;
  await page.mouse.click(host.x + host.width / 2, host.y + host.height / 2);
  await expect.poll(asked).toBe(before);
  await page.keyboard.press('Escape');
  await expect(page.locator('.walk-room')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Walk around Living room' })).toBeFocused();
  expect(await page.evaluate(() => window.__lumen!.house!.walking)).toBe(false);
});

test('a lamp Hue can\'t reach says so under the dot, and Enter leaves it alone', async ({ page }, info) => {
  test.skip(isPhone(info), 'the phone taps');
  await page.evaluate(async () => {
    const s = window.__lumenStore!;
    (s.provider as unknown as { setReachable(id: string, on: boolean): void }).setReachable('demo-living-reading', false);
    await s.refresh();
  });
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await page.getByRole('button', { name: 'Walk around Living room' }).click();
  await settled(page);
  await page.evaluate(() => {
    const h = window.__lumen!.house!;
    const from: [number, number] = [-3.0, -0.1], lamp: [number, number] = [-0.9, -0.1];
    h.placeForTests(from, Math.atan2(-(lamp[0] - from[0]), -(lamp[1] - from[1])), -0.07);
  });
  await expect(page.locator('.walk-aim-name')).toHaveText('Reading lamp');
  await expect(page.locator('.walk-aim-state')).toHaveText('Can’t reach this lamp');
  const asked = () => page.evaluate(() => window.__lumenStore!.intended('demo-living-reading')?.on);
  const before = await asked();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect(await asked()).toBe(before);
  expect(await page.evaluate(() => Object.keys(window.__lumenStore!.get().pending))).toEqual([]);
});

test('in a room no Hue room is linked to, the scene bar stays and says scenes change the whole home', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.linkRoom('living', 'no-such-hue-room'));
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect(page.locator('.walk-room')).toHaveText('Living room');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await expect(page.locator('.scope-note')).toHaveText('Living room isn\'t linked to a Hue room yet, so scenes change the whole home.');
});

test('keys walk only when they are meant to: not in the time-of-day menu, and Cmd lets go of them', async ({ page }, info) => {
  test.skip(isPhone(info), 'keys are the computer’s');
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  const s0 = (await spot(page))!;
  await page.getByRole('button', { name: /^Time of day:/ }).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape'); // closes the menu, not the walk
  expect((await spot(page))!.pos).toEqual(s0.pos);
  expect((await spot(page))!.yaw).toBe(s0.yaw);
  await expect(page.locator('.walk-room')).toBeVisible();
  // Hold W, press Cmd, let go of W while Cmd is down (the Mac sends no keyup): you stop anyway.
  await page.evaluate(() => {
    document.body.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', key: 'w' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'MetaLeft', key: 'Meta', metaKey: true }));
  });
  await settled(page, 400);
  const s1 = (await spot(page))!;
  await page.waitForTimeout(300);
  expect((await spot(page))!.pos).toEqual(s1.pos);
});

test('the Walk in button, Leave, and no walking while arranging', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('bedroom'));
  await page.getByRole('button', { name: 'Walk around Bedroom' }).click();
  await expect(page.locator('.walk-room')).toHaveText('Bedroom');
  await page.getByRole('button', { name: 'Leave and see the whole room' }).click();
  await expect(page.locator('.walk-room')).toHaveCount(0);
  await page.getByRole('button', { name: 'Arrange lamps and furniture' }).click();
  await expect(page.getByRole('button', { name: /^Walk around/ })).toHaveCount(0);
  expect(await page.evaluate(() => window.__lumen!.house!.walk('living'))).toBe(false);
});

test('phone: drag to look, push the stick to walk', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the stick is the phone’s');
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  const s0 = (await spot(page))!;
  const stick = (await page.locator('.walk-stick').boundingBox())!;
  const cx = stick.x + stick.width / 2, cy = stick.y + stick.height / 2;
  // Touch events through CDP aren't available on WebKit: drive the stick with pointer events.
  await page.locator('.walk-stick').dispatchEvent('pointerdown', { pointerId: 7, clientX: cx, clientY: cy, pointerType: 'touch', isPrimary: true });
  await page.locator('.walk-stick').dispatchEvent('pointermove', { pointerId: 7, clientX: cx, clientY: cy - stick.height * 0.4, pointerType: 'touch', isPrimary: true });
  await page.waitForTimeout(800);
  await page.locator('.walk-stick').dispatchEvent('pointerup', { pointerId: 7, clientX: cx, clientY: cy - stick.height * 0.4, pointerType: 'touch', isPrimary: true });
  const s1 = (await spot(page))!;
  expect(Math.hypot(s1.pos[0] - s0.pos[0], s1.pos[1] - s0.pos[1])).toBeGreaterThan(0.3);
  // Let go: you stop.
  await settled(page, 400);
  const s2 = (await spot(page))!;
  await page.waitForTimeout(300);
  expect((await spot(page))!.pos).toEqual(s2.pos);
});

test('the welcome card steps aside while you walk, and comes back when you leave', async ({ page }) => {
  await page.goto('/?demo=1&nudge=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  const card = page.getByTestId('welcome');
  await expect(card).toBeVisible();
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('bedroom'));
  await page.getByRole('button', { name: 'Walk around Bedroom' }).click();
  await expect(page.locator('.walk-room')).toHaveText('Bedroom');
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'Leave and see the whole room' }).click();
  await expect(card).toBeVisible();
});

test('a computer looks round by just moving the mouse; near an edge it keeps turning; off the view it stops', async ({ page }, info) => {
  test.skip(isPhone(info), 'the mouse is the computer’s');
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  const { x, y, host } = await middle(page);
  const s0 = (await spot(page))!;
  await page.mouse.move(x, y); // the first move over the view only says where the mouse is
  expect((await spot(page))!.yaw).toBe(s0.yaw);
  await page.mouse.move(x + 100, y - 50); // no button held: right turns right, up looks up
  const s1 = (await spot(page))!;
  expect(s1.yaw).toBeCloseTo(s0.yaw - 100 * 0.0016, 5);
  expect(s1.pitch).toBeCloseTo(s0.pitch + 50 * 0.0016, 5);
  // Resting by the right edge: it turns on and on, a whole turn if you wait.
  await page.mouse.move(host.x + host.width - 6, y - 50);
  const s2 = (await spot(page))!;
  await expect.poll(async () => (await spot(page))!.yaw, { timeout: 30_000, intervals: [100] }).toBeLessThan(s2.yaw - 0.3);
  // Out of the view, onto the top bar: it stops, and nothing more is drawn.
  await page.getByRole('button', { name: 'Leave and see the whole room' }).hover();
  await settled(page); // quiet: no frame booked, so nothing turns
  expect(await page.evaluate(() => window.__lumen!.house!.drawing)).toBe(false);
  // The arrow stays the arrow: no pointer lock, no cursor of its own.
  expect(await page.evaluate(() => document.pointerLockElement)).toBeNull();
  expect(await page.locator('.stage canvas').evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
});

test('tap a wall from inside: type the length you measured corner to corner, and undo it; photos say they need sign-in', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  // Stand in the living room's north-east part, facing the solid stretch of the west wall (no window there).
  await page.evaluate(() => window.__lumen!.house!.placeForTests([-3, -3], Math.PI / 2, 0));
  await settled(page);
  await tap(page, await middle(page), phone);
  const sheet = page.getByTestId('wall-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'This wall · Living room' })).toBeVisible();
  if (!phone) {
    // The sheet has the mouse: reaching for it across the view (and its edge) turns nothing.
    const yaw = (await spot(page))!.yaw;
    const box = (await sheet.boundingBox())!;
    const { x, y } = await middle(page);
    await page.mouse.move(x, y);
    await page.mouse.move(box.x - 4, y, { steps: 8 });
    await page.mouse.move(box.x + 20, box.y + 20);
    expect((await spot(page))!.yaw).toBe(yaw);
  }
  // 7.6 m between centre lines, less the 20 cm north wall's half and the 12 cm bedroom wall's half.
  const length = sheet.getByRole('textbox', { name: 'Inside length' });
  await expect(length).toHaveValue('444');
  await expect(sheet.getByTestId('wall-photos-demo')).toHaveText('Photos need you to sign in. Here in the demo you can still measure the wall.');
  await page.screenshot({ path: `${SHOTS}/walk-wall-${info.project.name}.png` });
  // 450 cm: the far corner moves (the bedroom wall, 6 cm south); the near corner stays.
  await length.fill('450');
  await length.press('Enter');
  await expect(length).toHaveValue('450');
  const wall4 = () => page.evaluate(() => window.__lumenStore!.get().layout.walls[4]!.a[1]);
  expect(await wall4()).toBeCloseTo(0.86, 6);
  expect(await page.evaluate(() => window.__lumenStore!.get().layout.walls[0]!.a)).toEqual([-5.2, -3.8]);
  await sheet.getByRole('button', { name: 'Undo' }).click();
  await expect(length).toHaveValue('444');
  expect(await wall4()).toBeCloseTo(0.8, 6);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.walk-room')).toBeVisible(); // still walking
});
