import { expect, test, type Page } from './test';
import { isPhone, settled, SHOTS, stubPointerLock } from './helpers';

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

/** Opens the demo again (after a `stubPointerLock` or an init script of the test's own, which run first). */
async function reopen(page: Page) {
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
}

/**
 * A browser that locks the mouse, stood in for (helpers.ts): no spec leans on the real lock, which headless browsers
 * grant or refuse as they like (test.ts). Moves are sent with movementX and movementY (`lockedMove`).
 */
async function withLock(page: Page) {
  await stubPointerLock(page, 'grant');
  await reopen(page);
}
const locked = (page: Page) => page.evaluate(() => document.pointerLockElement === document.querySelector('.stage canvas'));
async function lockedMove(page: Page, dx: number, dy: number, buttons = 0) {
  await page.evaluate(([x, y, b]) => {
    document.querySelector('.stage canvas')!.dispatchEvent(new PointerEvent('pointermove', {
      movementX: x, movementY: y, buttons: b, clientX: 10, clientY: 10, pointerId: 1, pointerType: 'mouse', isPrimary: true, bubbles: true,
    }));
  }, [dx, dy, buttons] as const);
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
  // The keyboard goes back once the camera has glided out (a few frames).
  await expect(page.getByRole('button', { name: 'Walk around Living room' })).toBeFocused({ timeout: 30_000 });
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

test('where the mouse can\'t be locked, a computer looks round by just moving it; near an edge it keeps turning; off the view it stops', async ({ page }, info) => {
  test.skip(isPhone(info), 'the mouse is the computer’s');
  // Every spec starts without a lock (test.ts), as such a browser.
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  expect(await page.evaluate(() => window.__lumen!.house!.walkMouse.supported)).toBe(false);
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
  if (!phone) await withLock(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  // Stand in the living room's north-east part, facing the solid stretch of the west wall (no window there).
  await page.evaluate(() => window.__lumen!.house!.placeForTests([-3, -3], Math.PI / 2, 0));
  await settled(page);
  const sheet = page.getByTestId('wall-sheet');
  if (phone) await tap(page, await middle(page), phone);
  else {
    await page.evaluate(() => {
      const w = window as unknown as { __walls: [number, number][] };
      w.__walls = [];
      window.__lumen!.house!.on('wall', (e) => w.__walls.push(e.at));
    });
    // Walked in locked; Esc frees the mouse (moving it then turns nothing), and the first click on the view only locks it.
    await expect.poll(() => locked(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('.walk-free')).toHaveText('Click the view to look around.');
    const { x, y, host } = await middle(page);
    const aside = { x: host.x + host.width * 0.25, y: host.y + host.height * 0.7 };
    await page.mouse.move(aside.x, aside.y, { steps: 4 });
    expect((await spot(page))!.yaw).toBeCloseTo(Math.PI / 2, 9);
    await page.mouse.click(aside.x, aside.y);
    await expect.poll(() => locked(page)).toBe(true);
    await expect(page.locator('.walk-free')).toHaveCount(0);
    await page.waitForTimeout(200);
    await expect(sheet).toHaveCount(0);
    // Locked: a click (the mouse not moved) acts on what is under the dot, not the arrow: the wall dead ahead, not
    // the low part of it down to the left where the hidden arrow is.
    await page.mouse.click(aside.x, aside.y);
    await expect(sheet).toBeVisible();
    const at = await page.evaluate(() => (window as unknown as { __walls: [number, number][] }).__walls);
    expect(at).toHaveLength(1);
    expect(at[0]![1]).toBeCloseTo((await spot(page))!.pos[1], 3); // dead ahead of where you stand
    // The sheet wants the arrow: the mouse is let go, and reaching for the sheet turns nothing.
    await expect.poll(() => locked(page)).toBe(false);
    await expect(page.locator('.walk-free')).toHaveCount(0); // no "click the view" while the sheet is open
    const yaw = (await spot(page))!.yaw;
    const box = (await sheet.boundingBox())!;
    await page.mouse.move(x, y);
    await page.mouse.move(box.x - 4, y, { steps: 8 });
    await page.mouse.move(box.x + 20, box.y + 20);
    expect((await spot(page))!.yaw).toBe(yaw);
  }
  await expect(sheet.getByRole('heading', { name: 'This wall · Living room' })).toBeVisible();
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

test('a computer walking in where the mouse can\'t be locked falls back cleanly: the hover look, today\'s words, no note', async ({ page }, info) => {
  test.skip(isPhone(info), 'the mouse is the computer’s');
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await page.getByRole('button', { name: 'Walk around Living room' }).click();
  await settled(page);
  const mouse = await page.evaluate(() => window.__lumen!.house!.walkMouse);
  expect(mouse).toEqual({ locked: false, supported: false, asking: false });
  expect(await locked(page)).toBe(false);
  await expect(page.locator('.walk-free')).toHaveCount(0);
  const help = page.getByRole('button', { name: 'How to walk around' });
  if (await help.isVisible()) await help.click();
  await expect(page.locator('.walk-hint')).toContainText('Keep it near an edge to turn round.');
  const { x, y } = await middle(page);
  await page.mouse.move(x, y);
  const s0 = (await spot(page))!;
  await page.mouse.move(x + 100, y);
  expect((await spot(page))!.yaw).toBeCloseTo(s0.yaw - 100 * 0.0016, 5);
});

test('with the mouse locked every move turns, a click switches the lamp under the dot, Esc frees the mouse and Esc again leaves', async ({ page }, info) => {
  test.skip(isPhone(info), 'the mouse is the computer’s');
  // Two lamps fade in and out here, and on CI's software GL a frame of that at macbook-16's size takes up to 7 s,
  // with every key and poll waiting behind it: the steps below wait for the view to settle, and need the time.
  test.slow(!!process.env.CI);
  await withLock(page);
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await page.getByRole('button', { name: 'Walk around Living room' }).click();
  await expect.poll(() => locked(page)).toBe(true); // walking in from the click locks it at once
  // A browser may say the lock changed while the view still holds it: that is no new grant, and the mouse stays.
  await page.evaluate(() => document.dispatchEvent(new Event('pointerlockchange')));
  await page.waitForTimeout(100);
  expect(await locked(page)).toBe(true);
  expect(await page.evaluate(() => window.__lumen!.house!.walkMouse)).toEqual({ locked: true, supported: true, asking: false });
  await settled(page);
  const help = page.getByRole('button', { name: 'How to walk around' });
  if (await help.isVisible()) await help.click();
  await expect(page.locator('.walk-hint')).toHaveText('Move the mouse to look around. W A S D to walk. Click a lamp under the dot, or press Enter, to turn it on or off. Click a wall to measure it. Esc frees the mouse; Esc again to leave.');
  // Every move turns by a drag's rate, on and on: no arrow to run out of room.
  const s0 = (await spot(page))!;
  for (let i = 0; i < 10; i++) await lockedMove(page, 200, 0);
  const s1 = (await spot(page))!;
  expect(s1.yaw).toBeCloseTo(s0.yaw - 2000 * 0.0032, 5);
  await lockedMove(page, 0, -50);
  expect((await spot(page))!.pitch).toBeCloseTo(s1.pitch + 50 * 0.0032, 5);
  await lockedMove(page, 0, 40, 1); // holding the button just looks too
  expect((await spot(page))!.pitch).toBeCloseTo(s1.pitch + 10 * 0.0032, 5);
  // One huge jump (as a browser may send right after locking) is dropped.
  const s2 = (await spot(page))!;
  await lockedMove(page, 900, 0);
  expect((await spot(page))!.yaw).toBe(s2.yaw);
  // The edge bands do nothing while locked: the hidden arrow resting by an edge keeps nothing turning.
  const host = (await middle(page)).host;
  const aside = { x: host.x + host.width * 0.2, y: host.y + host.height * 0.3 };
  await page.mouse.move(host.x + host.width - 6, host.y + host.height / 2);
  await settled(page);
  const s2b = (await spot(page))!;
  await page.waitForTimeout(400);
  expect((await spot(page))!.yaw).toBe(s2b.yaw);
  expect(await page.evaluate(() => window.__lumen!.house!.drawing)).toBe(false);
  // A click anywhere (the mouse already there, so nothing turns) switches the lamp under the dot.
  await page.mouse.move(aside.x, aside.y);
  await page.evaluate(() => {
    const h = window.__lumen!.house!;
    const from: [number, number] = [-3.0, -0.1], lamp: [number, number] = [-0.9, -0.1];
    h.placeForTests(from, Math.atan2(-(lamp[0] - from[0]), -(lamp[1] - from[1])), -0.07);
  });
  await expect(page.locator('.walk-aim-name')).toHaveText('Reading lamp', { timeout: 30_000 }); // a frame names it
  const asked = () => page.evaluate(() => !!window.__lumenStore!.intended('demo-living-reading')?.on);
  const before = await asked();
  await page.locator('.walk-leave').focus(); // a button on top had the keyboard: the click on the view takes it back, so Enter works below
  await page.mouse.click(aside.x, aside.y);
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await expect.poll(asked).toBe(!before);
  expect(await locked(page)).toBe(true); // a lamp keeps the mouse
  await page.keyboard.press('Enter'); // and Enter switches it too
  await expect.poll(asked).toBe(before);
  // Let both switches land (the demo answers within half a second) and their lamps fade in, before checking that
  // other buttons do nothing. On CI's software GL one frame of that fade takes about 7 s at this size, and every
  // key, poll and the lock's change event waits behind it: so wait for the view to stop drawing, not for a time.
  await expect.poll(asked).toBe(before);
  await settled(page, 600, 90_000);
  // Only the left button clicks: a right or middle click under the dot switches nothing.
  await page.mouse.click(aside.x, aside.y, { button: 'right' });
  await page.mouse.click(aside.x, aside.y, { button: 'middle' });
  await page.waitForTimeout(200);
  expect(await asked()).toBe(before);
  expect(await locked(page)).toBe(true);
  await settled(page, 600, 90_000);
  // Esc: the first only frees the mouse; moving it then turns nothing, and the note asks for a click.
  await page.keyboard.press('Escape');
  await expect.poll(() => locked(page)).toBe(false);
  await expect(page.locator('.walk-room')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.walkMouse)).toEqual({ locked: false, supported: true, asking: false });
  await expect(page.getByRole('dialog')).toHaveCount(0); // no wall sheet or window card took the mouse
  await expect(page.locator('.walk-free')).toHaveText('Click the view to look around.');
  const s3 = (await spot(page))!;
  const { x, y } = await middle(page);
  await page.mouse.move(x, y);
  await page.mouse.move(x + 150, y + 40, { steps: 5 });
  await lockedMove(page, 120, 0);
  expect((await spot(page))!.yaw).toBe(s3.yaw);
  // A click on the view only locks it again: the lamp under the arrow and the dot stays as it is.
  await page.mouse.click(x, y);
  await expect.poll(() => locked(page)).toBe(true);
  await page.waitForTimeout(200);
  expect(await asked()).toBe(before);
  // The browser lets go on Esc itself, and the same Esc may still arrive: it does not leave.
  await page.evaluate(() => {
    (window as unknown as { __browserFrees: () => void }).__browserFrees();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }));
  });
  expect(await locked(page)).toBe(false);
  await expect(page.locator('.walk-room')).toBeVisible();
  // Esc again, with the mouse free: you leave, and the keyboard goes back to Walk in.
  await page.waitForTimeout(250);
  await settled(page, 600, 90_000);
  await page.keyboard.press('Escape');
  await expect(page.locator('.walk-room')).toHaveCount(0);
  // The keyboard goes back once the camera has glided out (a few frames).
  await expect(page.getByRole('button', { name: 'Walk around Living room' })).toBeFocused({ timeout: 30_000 });
  expect(await locked(page)).toBe(false);
});

/** The hover look works: one move over the view says where the mouse is, the next turns at the hover rate. */
async function hoverTurns(page: Page) {
  const { x, y } = await middle(page);
  await page.mouse.move(x, y);
  const s0 = (await spot(page))!;
  await page.mouse.move(x + 100, y);
  expect((await spot(page))!.yaw).toBeCloseTo(s0.yaw - 100 * 0.0016, 5);
}

test('a browser that never answers the lock (neither grants nor refuses it) falls back to the hover look', async ({ page }, info) => {
  test.skip(isPhone(info), 'the mouse is the computer’s');
  await stubPointerLock(page, 'silent');
  await reopen(page);
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await page.getByRole('button', { name: 'Walk around Living room' }).click();
  expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.walkMouse.supported), { timeout: 5000 }).toBe(false);
  expect(await page.evaluate(() => window.__lumen!.house!.walkMouse.asking)).toBe(false);
  await expect(page.locator('.walk-free')).toHaveCount(0);
  await hoverTurns(page);
});

test('a refusal of a lock asked for outside a known click does not give up the lock; a click\'s refusal does', async ({ page }, info) => {
  test.skip(isPhone(info), 'the mouse is the computer’s');
  // No way to tell a click is under way: the walk-in ask is a guess, and its refusal proves nothing.
  await page.addInitScript(() => { delete (Navigator.prototype as Partial<Navigator>).userActivation; });
  await stubPointerLock(page, 'refuse');
  await reopen(page);
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await page.getByRole('button', { name: 'Walk around Living room' }).click();
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.walkMouse.asking)).toBe(false);
  expect(await page.evaluate(() => window.__lumen!.house!.walkMouse.supported)).toBe(true);
  await expect(page.locator('.walk-free')).toHaveText('Click the view to look around.');
  // A click on the view asks again; refused in a real click, the hover look takes over for the visit.
  const { x, y } = await middle(page);
  await page.mouse.click(x, y);
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.walkMouse.supported)).toBe(false);
  expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(2);
  await expect(page.locator('.walk-free')).toHaveCount(0);
  await hoverTurns(page);
});

test('on a computer with a touch screen, a finger never locks the mouse, and a finger drag while it is locked still drags', async ({ page }, info) => {
  test.skip(isPhone(info), 'a laptop with a touch screen');
  await withLock(page);
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'userActivation', { configurable: true, get: () => ({ isActive: true, hasBeenActive: true }) });
  });
  await page.reload();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
  // A finger walking in (even inside a gesture) locks nothing.
  await doubleTap(page, await livingFloor(page), true);
  await expect(page.locator('.walk-room')).toHaveText('Living room');
  await settled(page);
  expect(await locked(page)).toBe(false);
  expect(await page.evaluate(() => window.__lumen!.house!.walkMouse.asking)).toBe(false);
  // The mouse clicks the view: now it is locked.
  const { x, y } = await middle(page);
  await page.mouse.click(x, y);
  await expect.poll(() => locked(page)).toBe(true);
  // A finger drag turns by how far the finger went, not by the mouse's movement, and is not a click.
  const s0 = (await spot(page))!;
  await page.evaluate(([cx, cy]) => {
    const canvas = document.querySelector('.stage canvas')!;
    const at = (dx: number) => ({ clientX: cx + dx, clientY: cy, movementX: 300, movementY: 0, pointerId: 9, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true });
    canvas.dispatchEvent(new PointerEvent('pointerdown', at(0)));
    canvas.dispatchEvent(new PointerEvent('pointermove', at(50)));
    canvas.dispatchEvent(new PointerEvent('pointermove', at(100)));
    canvas.dispatchEvent(new PointerEvent('pointerup', at(100)));
  }, [x, y] as const);
  expect((await spot(page))!.yaw).toBeCloseTo(s0.yaw - 50 * 0.0032, 5);
  expect(await locked(page)).toBe(true);
});
