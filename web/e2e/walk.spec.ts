import { expect, test, type Page } from './test';
import { homeUp, drawnAtRest, isPhone, settled, SHOTS, stubPointerLock, viewKey } from './helpers';

// Walking inside a room (docs/WALK.md): double-tap a room to stand in it, look and walk like a game, seen from behind
// (as every walk starts) or through your own eyes, switch lamps from where you stand, and leave. Demo home: nothing
// reaches Hue.

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1');
  await homeUp(page);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
});

const spot = (page: Page) => page.evaluate(() => window.__lumen!.house!.walkSpot);
/** You and the camera now: whose eyes, how far behind you and beside you it is, how much of you is drawn. */
const figure = (page: Page) => page.evaluate(() => window.__lumen!.house!.walkFigure!);
const frames = (page: Page) => page.evaluate(() => window.__lumen!.frames());

/** The reading lamp in the living room, and an open spot to look at it from, past the end of the sofa. */
const READING: [number, number] = [-0.9, -0.1];
const BY_THE_SOFA: [number, number] = [-3, -0.1];
/**
 * Stand at `from` with the dot on a place in the plan, as you would put it there with the mouse. Seen from behind the
 * camera looks past your shoulder, so that is a little further round than straight at it; with your own eyes it is not.
 */
async function aimFrom(page: Page, from: [number, number], to: [number, number], pitch: number) {
  await page.evaluate(([p, q, up]) => {
    const h = window.__lumen!.house!;
    let yaw = Math.atan2(p[0] - q[0], p[1] - q[1]);
    // The camera may be turned away from you a little (docs/WALK.md "Seen from behind"): what counts is where it looks.
    for (let i = 0; i < 12; i++) {
      h.placeForTests(p, yaw, up);
      const { eye, toe } = h.walkFigure!;
      yaw = Math.atan2(eye[0] - q[0], eye[2] - q[1]) - toe;
    }
    h.placeForTests(p, yaw, up);
  }, [from, to, pitch] as const);
}

/** The living room's floor on screen, as the engine gives it: its name may stand beside it (docs/LOOK.md "Names never cover a lamp"). Buttons are let through. */
async function livingFloor(page: Page) {
  await page.addStyleTag({ content: '.overlay, .overlay * { pointer-events: none !important; }' });
  return page.evaluate(() => new Promise<{ x: number; y: number }>((res) => {
    const h = window.__lumen!.house!, r = document.querySelector('.canvas-host')!.getBoundingClientRect();
    const off = h.on('anchors', (a) => { off(); res({ x: r.left + a['room:living']!.x, y: r.top + a['room:living']!.y }); });
    h.setActive(true);
  }));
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

/** Your eyes, the help and the settings are behind one key; on a phone held upright the scenes are too (docs/WALK.md "On a phone"). */
const openScenes = async (page: Page, phone: boolean) => { if (phone) await page.locator('.walk-scenes[aria-expanded="false"]').click(); };
const openMore = (page: Page) => page.getByRole('button', { name: 'More: walk settings' }).click();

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
  await openMore(page);
  await help.click();
  await expect(page.locator('.walk-hint')).toContainText(phone ? 'Drag to look around' : 'W A S D to walk');
  await expect(page.locator('.overlay')).toBeHidden();
  await expect(page.locator('.walk-stick')).toHaveCount(phone ? 1 : 0);
  expect((await spot(page))!.roomId).toBe('living');
  expect((await figure(page)).camera).toBe('third'); // you see yourself
  // The scene bar stays, and scenes now change the room you stand in.
  await openScenes(page, phone);
  await homeUp(page);
  expect(await page.evaluate(() => window.__lumenStore!.get().focusRoom)).toBe('living');
  await settled(page);
  const f = await page.evaluate(() => window.__lumen!.frames());
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__lumen!.frames())).toBe(f);
  await page.screenshot({ path: `${SHOTS}/walk-${info.project.name}.png` });
});

test('a phone held upright: one row on top, one at the bottom, each button with its word, and the room between them', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the phone’s own layout');
  // The demo's sky follows the clock: an hour with clouds, when the time of day has a second picture.
  await page.clock.setFixedTime(new Date('2026-12-24T07:00:00Z'));
  await page.reload();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  // The weather is in: Home has no pill on such a phone, so it is the walk's pill that has the second picture.
  await page.waitForFunction(() => !!window.__lumenStore!.get().sky);
  await settled(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  await expect(page.locator('.walk-hint')).toHaveCount(0, { timeout: 30_000 });
  const box = async (s: string) => (await page.locator(s).boundingBox())!, wide = page.viewportSize()!.width;
  for (const row of [['.walk-room', '.topbar .tod-pill', '.walk-leave'], ['.walk-scenes', '.walk-set']]) {
    const b = await Promise.all(row.map(box)), last = b[b.length - 1]!;
    b.forEach((x, i) => {
      expect(x.y).toBeCloseTo(b[0]!.y, 0);
      expect(Math.min(x.width, x.height)).toBeGreaterThanOrEqual(48);
      if (i) expect(x.x).toBeGreaterThanOrEqual(b[i - 1]!.x + b[i - 1]!.width + 4);
    });
    expect(b[0]!.x).toBeCloseTo(12, 0);
    expect(last.x + last.width).toBeCloseTo(wide - 12, 0);
  }
  await expect(page.locator('.walk-room')).toHaveText('Living room');
  // Walking has its own keys: Home's bar is gone. The weather has its picture, put away to leave the name room.
  await expect(page.locator('.calm-bar')).toHaveCount(0);
  await expect(page.locator('.topbar .tod-weather')).toHaveCount(1);
  await expect(page.locator('.topbar .tod-weather')).toBeHidden();
  // Not cut short, whatever the time of day beside it says.
  const cut = () => page.locator('.walk-room .chip-text').evaluate((e) => e.scrollWidth > e.clientWidth);
  expect(await cut(), 'Now').toBe(false);
  for (const [mood, word] of [['afternoon', 'Afternoon'], ['blue_hour', 'Blue hour']] as const) {
    await page.evaluate((m) => window.__lumenStore!.setTimeOfDay(m), mood);
    await expect(page.locator('.topbar .tod-pill')).toHaveText(word);
    expect(await cut(), word).toBe(false);
  }
  // The home in small at the end of that key, the room you are in filled in; the key opens the large map, and shuts it.
  const mini = await box('.walk-mini'), key = await box('.walk-room'), name = await box('.walk-room .chip-text');
  expect(mini.width).toBeGreaterThanOrEqual(28);
  expect(mini.x).toBeGreaterThanOrEqual(name.x + name.width);
  expect(mini.x + mini.width).toBeLessThanOrEqual(key.x + key.width);
  await expect(page.locator('.walk-mini [data-here]')).toHaveCount(1);
  // You are an arrow on it, where you stand, and the sign for bigger says that it can be pressed.
  await expect(page.locator('.walk-mini-you')).toHaveAttribute('transform', /^translate\(.+\) rotate\(/);
  await expect(page.locator('.walk-mini-sign')).toBeVisible();
  await page.getByRole('button', { name: 'Open the map' }).click();
  await expect(page.locator('.walk-map-box')).toHaveAttribute('data-big', 'true');
  const large = await box('.walk-map-box');
  expect(large.y).toBeGreaterThanOrEqual(key.y + key.height);
  expect(large.x + large.width).toBeLessThanOrEqual(wide);
  await page.locator('.walk-map-press').click();
  await expect(page.locator('.walk-map-box')).toHaveCount(0);
  await page.evaluate(() => window.__lumenStore!.setLive());
  await expect(page.locator('.topbar .tod-pill')).toHaveText('Now');
  await expect(page.locator('.walk-set')).toHaveText('More');
  await expect(page.locator('.walk-scenes')).toContainText('Living room');
  // Nothing else lies over the room but the stick, and the scenes only once they are asked for.
  await expect(page.locator('.topbar > .status')).toBeHidden();
  await expect(page.locator('.scenebar')).toHaveCount(0);
  const [top, foot] = [await box('.walk-room'), await box('.walk-scenes')];
  expect((foot.y - top.y - top.height) / page.viewportSize()!.height).toBeGreaterThan(0.7);
  await openScenes(page, true);
  await expect(page.locator('.scenebar')).toBeVisible();
  const [bar, stick] = [await box('.scenebar'), await box('.walk-stick')];
  expect(stick.y + stick.height).toBeLessThanOrEqual(bar.y);
  await page.screenshot({ path: `${SHOTS}/walk-shelf-${info.project.name}.png` });
  await page.locator('.walk-scenes').click();
  await expect(page.locator('.scenebar')).toHaveCount(0);
  await openMore(page);
  await expect(page.getByRole('dialog', { name: 'Walk settings' })).toBeVisible();
  await expect(page.locator('.walk-settings')).toHaveCSS('opacity', '1');
  for (const row of await page.locator('.walk-settings button').all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await page.screenshot({ path: `${SHOTS}/walk-more-${info.project.name}.png` });
  // The camera looks past your left shoulder: you are right of the middle.
  expect((await figure(page)).side).toBeLessThan(0);
});

test('W A S D walks, arrows turn, walls stop you, and you can walk into the next room', async ({ page }, info) => {
  test.skip(isPhone(info), 'keys are the computer’s');
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  const s0 = (await spot(page))!;
  // You start facing the open floor, never straight at the sofa: W walks, the left arrow turns.
  await walkUntil(page, (s) => Math.hypot(s.pos[0] - s0.pos[0], s.pos[1] - s0.pos[1]) > 0.4);
  await settled(page); // you come to a stop like a person, in a tenth of a metre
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

test('you see yourself from behind; V or the button shows it through your own eyes, the dot stays on its lamp, and the device remembers', async ({ page }, info) => {
  test.slow(!!process.env.CI); // two visits, and CI's software GL draws slowly
  const phone = isPhone(info);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  // On a tall screen the camera goes over the shoulder with more room, so there you stand a step further from the bookcase.
  await aimFrom(page, phone ? [BY_THE_SOFA[0], BY_THE_SOFA[1] - 0.4] : BY_THE_SOFA, READING, phone ? 0.07 : -0.07); // (there it is also tipped further down)
  const lamp = page.locator('.walk-aim-name');
  await expect(lamp).toHaveText('Reading lamp');
  await settled(page);
  // The camera is behind you, straight back from the way it looks and past your shoulder; you are drawn.
  const { yaw, pitch } = (await spot(page))!, f = await figure(page);
  expect([f.camera, f.shown, f.still]).toEqual(['third', 1, true]);
  expect(f.arm).toBeGreaterThan(1.5);
  expect(Math.abs(f.side)).toBeGreaterThan(0.2);
  const x = f.eye[0] - f.pos[0], z = f.eye[2] - f.pos[1];
  expect(x * Math.sin(yaw) + z * Math.cos(yaw)).toBeCloseTo(f.arm * Math.cos(pitch), 6);
  expect(x * Math.cos(yaw) - z * Math.sin(yaw)).toBeCloseTo(f.side, 6);
  expect(f.eye[1]).toBeCloseTo(1.6 + f.up - f.arm * Math.sin(pitch), 6);
  expect(f.up).toBeGreaterThan(0.05); // a little over your eyes, more by a door
  expect(f.up).toBeLessThan(0.3);
  await page.screenshot({ path: `${SHOTS}/walk-behind-${info.project.name}.png` });

  const own1 = page.getByRole('button', { name: 'See through my eyes' }), behind = page.getByRole('button', { name: 'See me from behind' });
  await openMore(page);
  await expect(own1).toBeVisible();
  expect((await own1.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  if (phone) { await own1.click(); await openMore(page); } else await page.keyboard.press('v');
  await expect(behind).toBeVisible();
  await page.getByRole('dialog', { name: 'Walk settings' }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'You see through your own eyes.' })).toHaveCount(1); // read out
  await settled(page);
  const own = await figure(page);
  expect([own.camera, own.arm, own.side, own.shown, own.still]).toEqual(['first', 0, 0, 0, true]);
  expect(own.pos).toEqual(f.pos);
  expect(own.eye).toEqual([f.pos[0], 1.6, f.pos[1]]);
  await expect(lamp).toHaveText('Reading lamp'); // still under the dot
  expect(await drawnAtRest(page)).toBe(0); // standing still draws nothing

  // Another visit on this device starts with your own eyes; the button (here with a mouse or a finger) goes back.
  await reopen(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  expect((await figure(page)).camera).toBe('first');
  await settled(page);
  await openMore(page);
  await behind.click();
  await expect(behind).toHaveCount(0); // the card has gone
  await settled(page);
  expect(await figure(page)).toMatchObject({ camera: 'third', shown: 1, still: true });
  expect(await page.evaluate(() => localStorage.getItem('lumen.walkCamera'))).toBe('third');
});

test('through your own eyes you stop the moment you let go, and what is dead ahead of you is under the dot', async ({ page }, info) => {
  test.skip(isPhone(info), 'keys are the computer’s');
  await page.evaluate(() => { const h = window.__lumen!.house!; h.setWalkCamera('first'); h.walk('living'); });
  await settled(page);
  const s0 = (await spot(page))!;
  await walkUntil(page, (s) => Math.hypot(s.pos[0] - s0.pos[0], s.pos[1] - s0.pos[1]) > 0.4);
  const s1 = (await spot(page))!; // at once: no gliding to a stop
  await walkUntil(page, (s) => s.yaw > s1.yaw + 0.3, 'ArrowLeft');
  expect((await spot(page))!.pos).toEqual(s1.pos);
  // The lamp you face, with no turn for a shoulder.
  await page.evaluate(([p, q]) => window.__lumen!.house!.placeForTests(p, Math.atan2(p[0] - q[0], p[1] - q[1]), -0.07), [BY_THE_SOFA, READING] as const);
  await expect(page.locator('.walk-aim-name')).toHaveText('Reading lamp');
  // The wall you face, where you face it.
  await page.evaluate(() => {
    const h = window.__lumen!.house!, w = window as unknown as { __walls: [number, number][] };
    w.__walls = [];
    h.on('wall', (e) => w.__walls.push(e.at));
    h.placeForTests([-3, -3], Math.PI / 2, 0);
  });
  await settled(page);
  const { x, y } = await middle(page);
  await page.mouse.click(x, y);
  await expect(page.getByTestId('wall-sheet')).toBeVisible();
  const at = await page.evaluate(() => (window as unknown as { __walls: [number, number][] }).__walls);
  expect(at).toHaveLength(1);
  expect(at[0]![1]).toBeCloseTo((await spot(page))!.pos[1], 3);
});

test('the camera behind you stays in the home: in a small room, in a doorway, at a wall, and with your back to one', async ({ page }, info) => {
  test.slow(!!process.env.CI); // four places, each with its picture, on CI's software GL
  await page.evaluate(() => window.__lumen!.house!.setWalkWalls('solid')); // walls that stop it: "Walls open for you" is off
  await page.evaluate(() => window.__lumen!.house!.walk('bath'));
  await settled(page);
  // Where you stand, the way you look, and how much room there is behind you.
  const places: [name: string, pos: [number, number], yaw: number, least: number, most: number][] = [
    ['small-room', [2.8, 2.2], 0, 1, 1.5],
    ['doorway', [2.8, 0.7], 0, 1.8, 2.2],
    ['at-a-wall', [-2.445, -3.3], 0, 1.8, 2.2],
    ['back-to-a-wall', [-1.15, 0.4], 0, 0, 0.3], // no room for a camera: your own eyes
  ];
  for (const [name, pos, yaw, least, most] of places) {
    await page.evaluate(([p, y]) => window.__lumen!.house!.placeForTests(p, y, -0.14), [pos, yaw] as const);
    await settled(page);
    const f = await figure(page);
    expect(f.pos, name).toEqual(pos);
    expect(f.arm, name).toBeGreaterThanOrEqual(least);
    expect(f.arm, name).toBeLessThanOrEqual(most);
    expect(f.shown, name).toBe(most > 0.34 ? 1 : 0);
    // Inside the outer walls (the demo home is x -5.2..5.2, z -3.8..3.8, its walls 20 cm), over the floor, under the ceiling.
    expect(Math.abs(f.eye[0]), name).toBeLessThan(5.1);
    expect(Math.abs(f.eye[2]), name).toBeLessThan(3.7);
    expect(f.eye[1], name).toBeGreaterThan(0.7);
    expect(f.eye[1], name).toBeLessThan(2.4);
    await page.screenshot({ path: `${SHOTS}/walk-${name}-${info.project.name}.png` });
  }
});

test('walls open for the camera behind you: with your back to one, in the bathroom, you see yourself from two metres; in a doorway you look into the next room, the wall round the door gone', async ({ page }, info) => {
  test.slow(!!process.env.CI);
  const ready = () => page.evaluate(() => window.__lumen!.house!.walkFigure?.shown === 1);
  await page.evaluate(() => window.__lumen!.house!.walk('bath'));
  await expect.poll(ready, { timeout: 30_000 }).toBe(true);
  await settled(page);
  for (const [name, pos, yaw, walls] of [
    ['small-room', [2.8, 2.6], 180, 1], ['back-to-a-wall', [-1.15, 0.4], 0, 1], ['doorway', [2.8, 0.7], 0, 1], ['bedroom', [-3.9, 1.3], 200, 1],
  ] as const) {
    await page.evaluate(([p, y]) => window.__lumen!.house!.placeForTests([...p], (y * Math.PI) / 180, -0.14), [pos, yaw] as const);
    await settled(page);
    const f = await figure(page);
    // Looking through a doorway it comes a little closer on purpose (docs/WALK.md "In a doorway").
    expect(f.arm, name).toBeGreaterThanOrEqual(name === 'doorway' ? 1.6 : 1.8);
    if (name === 'doorway') { expect(f.door).toBe(1); await expect(page.locator('.walk-room')).toHaveText('Hallway'); } // the room you look into
    expect(f.shown, name).toBe(1);
    expect(f.open.walls.length, name).toBeGreaterThanOrEqual(walls);
    // At most a metre outside the outer walls (x -5.2..5.2, z -3.8..3.8), over the floor and under the ceiling.
    expect(Math.abs(f.eye[0]), name).toBeLessThan(6.31);
    expect(Math.abs(f.eye[2]), name).toBeLessThan(4.91);
    expect(f.eye[1], name).toBeGreaterThan(0.7);
    expect(f.eye[1], name).toBeLessThan(2.4);
    expect(await drawnAtRest(page, 400), name).toBe(0); // standing still draws nothing, open walls or not
    await page.screenshot({ path: `${SHOTS}/walk-open-${name}-${info.project.name}.png` });
  }
  // From nine of ten places anywhere on the floor, looking anywhere (the same ones each time), it is as far away. Whether
  // something still hides you there is walk-walls.test.ts's to say.
  const far = await page.evaluate(() => {
    const h = window.__lumen!.house!;
    let seed = 7, good = 0, all = 0;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let tries = 0; all < 200 && tries < 2000; tries++) {
      const p: [number, number] = [random() * 10 - 5, random() * 7.2 - 3.6];
      h.placeForTests(p, random() * 2 * Math.PI, -0.14);
      const s = h.walkSpot!;
      if (s.pos[0] !== p[0] || s.pos[1] !== p[1]) continue; // furniture stands there: you were moved out of it
      all++;
      const { arm, door } = h.walkFigure!;
      if (arm >= 1.8 - door * 0.8) good++;
    }
    return { good, all };
  });
  expect(far.all).toBe(200);
  expect(far.good).toBeGreaterThanOrEqual(180);
});

test('Reduce Motion: walking in and changing eyes are cuts, not moves', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settled(page);
  // The first walk also fetches the sharp sky out of the windows, drawn once more when it comes: a file, not a move.
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page, 1500);
  await page.evaluate(() => window.__lumen!.house!.leaveWalk());
  await settled(page);
  let n = await frames(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  expect(await figure(page)).toMatchObject({ camera: 'third', shown: 1, still: true });
  expect(await frames(page) - n).toBeLessThanOrEqual(3);
  for (const [camera, shown] of [['first', 0], ['third', 1]] as const) {
    n = await frames(page);
    await page.evaluate((c) => window.__lumen!.house!.setWalkCamera(c), camera);
    await settled(page);
    expect(await figure(page)).toMatchObject({ camera, shown, still: true });
    expect(await frames(page) - n).toBeLessThanOrEqual(2);
  }
});

test('the dot names the lamp you look at; Enter or a click switches it; Esc leaves and gives the keyboard back', async ({ page }, info) => {
  test.skip(isPhone(info), 'the phone taps');
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await page.getByRole('button', { name: 'Walk around Living room' }).click();
  await settled(page);
  // Stand in the open, past the end of the sofa, with the dot on the reading lamp's shade.
  await aimFrom(page, BY_THE_SOFA, READING, -0.07);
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
  await aimFrom(page, BY_THE_SOFA, READING, -0.07);
  await expect(page.locator('.walk-aim-name')).toHaveText('Reading lamp');
  await expect(page.locator('.walk-aim-state')).toHaveText('Can’t reach this lamp');
  const asked = () => page.evaluate(() => window.__lumenStore!.intended('demo-living-reading')?.on);
  const before = await asked();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect(await asked()).toBe(before);
  expect(await page.evaluate(() => Object.keys(window.__lumenStore!.get().pending))).toEqual([]);
});

test('in a room no Hue room is linked to, the scene bar stays and says scenes change the whole home', async ({ page }, info) => {
  await page.evaluate(() => window.__lumenStore!.linkRoom('living', 'no-such-hue-room'));
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect(page.locator('.walk-room')).toHaveText('Living room');
  if (isPhone(info)) await expect(page.locator('.walk-scenes')).toContainText('Whole home');
  await openScenes(page, isPhone(info));
  await homeUp(page);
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
  // You leave to the room's own view on Home; arranging is a button of the whole home.
  await page.getByRole('button', { name: 'Back to the whole home' }).click();
  await (await viewKey(page, 'Arrange lamps and furniture')).click();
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
  // Stand in the living room, facing the solid stretch of the west wall (no window there), the dot between the TV and the
  // arc lamp. On a wide screen the camera looks further past you, on the side the room is on (lib/third-person.ts `aside`, `outlook`),
  // so you stand that much along, and look up a little, over the armchair.
  // The camera is turned away from you a little there (`away`): you turn back by as much, so it looks straight at the wall.
  const facing = await page.evaluate(([z, pitch]) => {
    const h = window.__lumen!.house!, at: [number, number] = [-2.6, z!];
    h.placeForTests(at, Math.PI / 2, pitch!);
    const yaw = Math.PI / 2 - h.walkFigure!.toe;
    h.placeForTests(at, yaw, pitch!);
    return yaw;
  }, phone ? [-2.5, 0] : [-3.42, 0.12]);
  await settled(page);
  const sheet = page.getByTestId('wall-sheet');
  if (phone) {
    // The dot is just under the TV. A finger acts where it is: on the bare wall above the TV, under the ceiling.
    const { x, y, host } = await middle(page);
    await tap(page, { x, y: y - host.height * 0.2 }, phone);
  } else {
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
    expect((await spot(page))!.yaw).toBeCloseTo(facing, 9);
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
    // Dead ahead of the dot, on the wall's inner face: past your shoulder, straight west of the camera.
    const { eye, side } = await figure(page);
    expect(Math.abs(side)).toBeGreaterThan(0.2);
    expect(at[0]![0]).toBeCloseTo(-5.1, 3);
    expect(at[0]![1]).toBeCloseTo(eye[2], 3);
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
  await openMore(page);
  await page.getByRole('button', { name: 'How to walk around' }).click();
  await expect(page.locator('.walk-hint')).toHaveText('Move the mouse to look. Keep it near an edge to turn round. W A S D to walk. Click a lamp, or press E, to turn it on or off. Click a wall to measure it. V to see through your own eyes. Esc to leave.');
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
  // The browser hides its arrow while it holds the mouse: the same one stands in the middle, its tip where a click acts.
  await expect(page.locator('.walk-dot[data-arrow] svg')).toBeVisible();
  await settled(page);
  await openMore(page);
  await page.getByRole('button', { name: 'How to walk around' }).click();
  await expect(page.locator('.walk-hint')).toHaveText('Move the mouse to look around. W A S D to walk. Click a lamp under the arrow, or press E, to turn it on or off. Click a wall to measure it. V to see through your own eyes. Esc frees the mouse; Esc again to leave.');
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
  await aimFrom(page, BY_THE_SOFA, READING, -0.07);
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
  await settled(page); // while you still glide in the view does not turn, by design: a fast computer gets here before that is over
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
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.walkMouse.supported)).toBe(false);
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

test('the hint keeps clear of the buttons and the stick: in a narrow window, and on a phone on its side', async ({ page }, info) => {
  await page.setViewportSize(isPhone(info) ? { width: 667, height: 375 } : { width: 820, height: 800 });
  await settled(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  const hint = page.locator('.walk-hint'), help = page.getByRole('button', { name: 'How to walk around' });
  // The hint goes after 6 s, which a slow machine can use up between two looks: then it is opened again.
  await expect(async () => {
    if (!(await hint.isVisible())) { if (!(await help.isVisible())) await openMore(page); await help.click(); }
    await expect(hint).toBeVisible();
    // All read at one moment: the hint goes after 6 s.
    expect(await page.evaluate(() => {
      const box = (e: Element) => e.getBoundingClientRect();
      const words = document.querySelector('.walk-hint');
      if (!words) return ['the hint has gone'];
      const h = box(words);
      return [...document.querySelectorAll('.stage button, .walk-stick')].filter((e) => {
        const b = box(e);
        return b.width > 0 && Math.min(b.right, h.right) - Math.max(b.left, h.left) > 0.5 && Math.min(b.bottom, h.bottom) - Math.max(b.top, h.top) > 0.5;
      }).map((e) => e.getAttribute('aria-label') ?? e.className);
    })).toEqual([]);
  }).toPass({ timeout: 60_000 });
  // The keys on top stand beside each other, and none is cut off by the edge; both ways to see are behind More.
  expect(await page.evaluate(() => {
    const at = [...document.querySelectorAll('.topbar > .walk-room, .topbar .tod-pill, .walk-leave, .walk-set')].map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left);
    return at.every((b, i) => b.right <= innerWidth - 8 && b.height >= 48 && (!i || b.left >= at[i - 1]!.right + 4));
  })).toBe(true);
  for (const button of ['See through my eyes', 'See me from behind']) { await openMore(page); await page.getByRole('button', { name: button }).click(); }
});

/** The live site's security header, out of infra/site.tf: nothing there but the site's own scripts, and no wasm. */
async function liveHeader(page: Page) {
  const { readFileSync } = await import('node:fs');
  const list = readFileSync('../infra/site.tf', 'utf8').split('csp = join("; ", [')[1]!.split('])')[0]!;
  const csp = [...list.matchAll(/^\s*"([^"]+)"/gm)].map((m) => m[1]!.replace('${var.region}', 'eu-north-1').replace(/\$\{[^}]+\}/g, 'https://example.com')).join('; ');
  expect(csp).toContain("script-src 'self';");
  await page.route((u) => u.pathname === '/', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const r = await route.fetch();
    await route.fulfill({ response: r, headers: { ...r.headers(), 'content-security-policy': csp } });
  });
}

test('a real person walks in front of you, from his own file, under the live site’s security header; he is fetched after the first view', async ({ page }, info) => {
  test.slow();
  await liveHeader(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __refused: string[]; __early: { file: string; pictures: number }[] };
    // How many pictures there were when his file was asked for, noted in that very moment: a slow test hears of it late.
    w.__early = [];
    const get = window.fetch;
    window.fetch = (...a) => {
      const url = a[0] instanceof Request ? a[0].url : String(a[0]);
      if (url.includes('/assets/person/')) w.__early.push({ file: new URL(url, location.href).pathname, pictures: window.__lumen?.frames() ?? 0 });
      return get(...a);
    };
    w.__refused = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__refused.push(`${e.effectiveDirective} ${e.blockedURI}`));
  });
  const refused = () => page.evaluate(() => (window as unknown as { __refused: string[] }).__refused.splice(0));
  const home = await page.goto('/?demo=1');
  expect(home!.headers()['content-security-policy']).toContain("script-src 'self';");
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  // It is in force: a script made from words is refused (asked a moment later: what a test sends itself is let through).
  expect(await page.evaluate(() => new Promise((done) => { setTimeout(() => { try { done(new Function('return "let through"')()); } catch { done('refused'); } }); }))).toBe('refused');
  await refused();
  // This page asks for him while Home is at rest (its own note: an answer to the page before this one may still be on its way).
  const asked = () => page.evaluate(() => (window as unknown as { __early: { file: string; pictures: number }[] }).__early);
  await expect.poll(async () => (await asked()).length, { timeout: 30_000 }).toBeGreaterThan(0);
  // Never before the first picture.
  const early = await asked();
  expect(early.every((e) => e.pictures > 0)).toBe(true);
  // A slow machine may still be busy with him.
  await expect(async () => {
    await page.evaluate(() => window.__lumen!.house!.leaveWalk());
    await settled(page);
    await page.evaluate(() => window.__lumen!.house!.walk('living'));
    await settled(page);
    expect(await figure(page)).toMatchObject({ person: true, shown: 1 });
  }).toPass({ timeout: 60_000 });
  expect(early.map((e) => e.file)).toEqual([isPhone(info) ? '/assets/person/person-11-small.bin' : '/assets/person/person-11.bin']);
  expect(await refused()).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/walk-person-${info.project.name}.png` });
});

test('while his file can’t be had you walk without a figure, never with a cruder one; once it can he comes in by himself', async ({ page }) => {
  await page.route('**/assets/person/**', (r) => r.fulfill({ status: 404, body: '' }));
  await reopen(page);
  const asked = page.waitForResponse((r) => r.url().includes('/assets/person/'));
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await asked;
  await settled(page);
  expect(await figure(page)).toMatchObject({ person: false, shown: 0, camera: 'third' });
  await page.unroute('**/assets/person/**');
  await expect.poll(() => figure(page), { timeout: 60_000 }).toMatchObject({ person: true, shown: 1 });
});

/** Half a metre from the reading lamp, with it in front of you but not under the dot. */
const BY_THE_LAMP: [number, number] = [-1.55, 0.15];
test('walk up to a lamp: it gets a line round it and a few words; E, or the button by your thumb, switches it', async ({ page }, info) => {
  test.slow(); // each picture takes a while in software, and his hand takes a few dozen
  const phone = isPhone(info), words = page.locator('.walk-aim-state'), hand = page.getByRole('button', { name: /^Turn (on|off) Reading lamp$/ });
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  await page.evaluate(([p]) => window.__lumen!.house!.placeForTests(p!, Math.PI / 2, -0.14), [BY_THE_SOFA]);
  await settled(page);
  expect((await figure(page)).outline).toBe(0);
  await page.evaluate(([p]) => window.__lumen!.house!.placeForTests(p!, -1.26, -0.14), [BY_THE_LAMP]);
  await settled(page);
  await expect(page.locator('.walk-aim-name')).toHaveText('Reading lamp');
  await expect(page.locator('.walk-dot')).toHaveAttribute('data-aim', 'false');
  expect((await figure(page)).outline).toBe(1);
  const on = () => page.evaluate(() => !!window.__lumenStore!.intended('demo-living-reading')?.on);
  const before = await on(), yaw = (await spot(page))!.yaw;
  await expect(words).toHaveText(phone ? `${before ? 'On' : 'Off'} · tap to turn ${before ? 'off' : 'on'}` : `${before ? 'On' : 'Off'} · E to turn ${before ? 'off' : 'on'}`);
  if (phone) {
    const b = (await hand.boundingBox())!;
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(48);
    await hand.click();
  } else { await expect(hand).toHaveCount(0); await page.keyboard.press('e'); }
  await expect.poll(on).toBe(!before);
  await expect(words).toHaveText(new RegExp(`^${before ? 'Off' : 'On'} · `), { timeout: 20_000 });
  expect((await spot(page))!.yaw).toBe(yaw);
  await settled(page);
  expect(await drawnAtRest(page, 400)).toBe(0); // his hand is down again and nothing is drawn
  // Its words stand beside it, not on you.
  const card = (await page.locator('.walk-aim').boundingBox())!, stage = (await page.locator('.stage').boundingBox())!;
  const boxes = await page.evaluate(() => window.__lumen!.house!.walkBoxes);
  const x = card.x - stage.x, y = card.y - stage.y;
  for (const b of [boxes.lamp!, boxes.you!]) expect(Math.max(b.x0 - x - card.width, x - b.x1, b.y0 - y - card.height, y - b.y1)).toBeGreaterThan(-6);
  // And on the screen: an upright phone's More key stands at the foot, and once pushed them off it.
  expect(y >= 0 && y + card.height <= stage.height * 0.8, `over the keys at the foot, not under them: ${Math.round(y)} of ${stage.height}`).toBe(true);
  await page.screenshot({ path: `${SHOTS}/walk-lamp-${info.project.name}.png` });
});

test('the small map shows where you are and which rooms are lit; it can be hidden, and stays as you left it', async ({ page }, info) => {
  const phone = isPhone(info), map = page.getByRole('img', { name: /^Map of your home\./ }), toggle = page.getByRole('switch', { name: /^Small map/ });
  const settings = page.getByRole('button', { name: 'Walk settings' });
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  await expect(settings).toBeVisible({ timeout: 15_000 }); // once the hint has gone
  if (phone) { await expect(map).toHaveCount(0); await settings.click(); await toggle.click(); await page.getByRole('dialog', { name: 'Walk settings' }).getByRole('button', { name: 'Close' }).click(); }
  await expect(map).toHaveAccessibleName(/You are in Living room\. Lights are on in .*Living room/);
  const lit = page.locator('.walk-map > svg'); // the map, not the small arrows that say it opens
  await expect(lit).toHaveAttribute('data-lit', /\bliving\b/);
  await openScenes(page, phone);
  await page.locator('.scene-chip', { hasText: 'All off' }).click(); // the room you are in
  await expect(lit).not.toHaveAttribute('data-lit', /\bliving\b/);
  await expect(map).not.toHaveAccessibleName(/on in .*Living room/);
  const you = () => page.locator('.walk-map-you').getAttribute('transform'), was = await you();
  await page.evaluate(() => window.__lumen!.house!.placeForTests([2.8, 2.2], 0, -0.14));
  await expect.poll(you).toBe('translate(2.800 2.200) rotate(0.0)');
  expect(was).not.toBe(await you());
  if (phone) { await settings.click(); await expect(toggle).toHaveAttribute('aria-checked', 'true'); await toggle.click(); } else await page.keyboard.press('m');
  await expect(map).toHaveCount(0);
  await reopen(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect(settings).toBeVisible({ timeout: 15_000 });
  await expect(map).toHaveCount(0);
});

test('a phone on its side: neither the map nor the lamp\'s name lies over you', async ({ page }, info) => {
  test.skip(!isPhone(info), 'a phone');
  await page.setViewportSize({ width: 667, height: 375 });
  await page.evaluate(() => localStorage.setItem('lumen.walkMap', 'on'));
  await reopen(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  await page.evaluate(([p]) => window.__lumen!.house!.placeForTests(p!, -1.26, -0.14), [BY_THE_LAMP]);
  await settled(page);
  await expect(page.locator('.walk-hint')).toHaveCount(0, { timeout: 30_000 }); // it goes by itself
  await expect(page.locator('.walk-aim-name')).toHaveText('Reading lamp');
  const [map, name] = [(await page.locator('.walk-map').boundingBox())!, (await page.locator('.walk-aim').boundingBox())!];
  // You stand a little left of the middle, from 36 % to 47 % of the way across; your head is under the name's row.
  expect((map.x + map.width) / 667).toBeLessThan(0.36);
  expect(name.y + name.height).toBeLessThan(0.36 * 375);
  await page.screenshot({ path: `${SHOTS}/walk-side-${info.project.name}.png` });
});

test('you hear your steps while you walk; a switch in Walk settings turns them off, and they stay off', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => {
    const w = window as unknown as { __steps: number };
    w.__steps = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { w.__steps++; return start.apply(this, a as []); };
  });
  await reopen(page);
  const steps = () => page.evaluate(() => (window as unknown as { __steps: number }).__steps);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  const settings = page.getByRole('button', { name: 'Walk settings' });
  await expect(settings).toBeVisible({ timeout: 15_000 });
  await settings.click(); // a browser plays nothing before the first press
  const toggle = page.getByRole('switch', { name: /^Footsteps/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  /** Two metres through the living room: how many steps were heard. */
  const go = async () => {
    await page.evaluate(() => window.__lumen!.house!.placeForTests([-4, -0.1], -Math.PI / 2, -0.14));
    const n = await steps();
    await walkUntil(page, (s) => s.pos[0] > -2);
    await settled(page);
    return (await steps()) - n;
  };
  expect(await go()).toBeGreaterThanOrEqual(2);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(await go()).toBe(0);
  await reopen(page);
  expect(await page.evaluate(() => localStorage.getItem('lumen.footsteps'))).toBe('off');
});

test('a game controller walks, looks, runs, switches lamps and leaves', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __pad: { axes: number[]; down: number[] } };
    w.__pad = { axes: [0, 0, 0, 0], down: [] };
    navigator.getGamepads = () => [{ id: 'test pad', index: 0, connected: true, mapping: 'standard', timestamp: performance.now(), axes: w.__pad.axes,
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: w.__pad.down.includes(i), touched: false, value: w.__pad.down.includes(i) ? 1 : 0 })) } as unknown as Gamepad, null, null, null];
  });
  await reopen(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  const pad = (axes: number[], ...down: number[]) => page.evaluate(([a, d]) => { Object.assign((window as unknown as { __pad: object }).__pad, { axes: a, down: d }); }, [axes, down] as const);
  const press = async (b: number) => { await pad([0, 0, 0, 0], b); await page.waitForTimeout(200); await pad([0, 0, 0, 0]); await page.waitForTimeout(200); };
  await page.evaluate(([p]) => window.__lumen!.house!.placeForTests(p!, -1.26, -0.14), [BY_THE_LAMP]);
  await settled(page);
  await expect(page.locator('.walk-aim-state')).toContainText('A to turn');
  const on = () => page.evaluate(() => !!window.__lumenStore!.intended('demo-living-reading')?.on), before = await on();
  await press(0);
  await expect.poll(on).toBe(!before);
  await page.evaluate(([p]) => window.__lumen!.house!.placeForTests(p!, Math.PI / 2, -0.14), [BY_THE_SOFA]);
  const from = (await spot(page))!;
  await pad([0, -1, 0, 0]);
  await expect.poll(async () => from.pos[0] - (await spot(page))!.pos[0], { intervals: [50] }).toBeGreaterThan(0.4);
  await pad([0, 0, 1, 0]);
  await expect.poll(async () => from.yaw - (await spot(page))!.yaw, { intervals: [50] }).toBeGreaterThan(0.5);
  await pad([0, 0, 0, 0]);
  await settled(page);
  expect(await drawnAtRest(page)).toBe(0); // looked at now and then, and nothing drawn
  // Held until it is seen: without a graphics card one picture can take longer than a quick press.
  await pad([0, 0, 0, 0], 3);
  await expect.poll(() => page.evaluate(() => window.__lumen!.house!.walkCamera)).toBe('first');
  await pad([0, 0, 0, 0]);
  await settled(page);
  await pad([0, 0, 0, 0], 9);
  await expect(page.locator('.walk-room')).toHaveCount(0);
});

test('Walk settings shut with Escape after a press on a switch, and the walk goes on', async ({ page }, info) => {
  test.skip(isPhone(info), 'keys are the computer’s');
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await openMore(page);
  await page.getByRole('switch', { name: /Footsteps/ }).click();
  // Safari gives a pressed switch no keyboard: the page has it. Said here, so every browser tries that case.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Walk settings' })).toHaveCount(0);
  expect(await spot(page)).not.toBeNull();
});

test('a phone held upright: a window’s card stands over the stick and its words, not on them', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the stick is the phone’s');
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await settled(page);
  // The nearest window's glass: a finger tried over the view, looking round until a card opens.
  const card = page.getByRole('dialog', { name: 'This window' });
  const tried = await page.evaluate(async () => {
    const h = window.__lumen!.house!, c = document.querySelector('.stage canvas')!, r = c.getBoundingClientRect();
    let hit = false;
    const off = h.on('select', (e) => { if (e.kind === 'window') hit = true; });
    for (const yaw of [0, 1.57, 3.14, 4.7, 0.7, 2.3]) {
      h.placeForTests(h.walkSpot!.pos, yaw, 0);
      await new Promise((s) => setTimeout(s, 500));
      for (let fy = 0.3; fy < 0.7 && !hit; fy += 0.08) for (let fx = 0.15; fx < 0.9 && !hit; fx += 0.14) {
        const at = { clientX: r.x + r.width * fx, clientY: r.y + r.height * fy, pointerId: 9, pointerType: 'touch', isPrimary: true, bubbles: true };
        c.dispatchEvent(new PointerEvent('pointerdown', at));
        c.dispatchEvent(new PointerEvent('pointerup', at));
        // A wall's sheet on the way: shut it and try on.
        await new Promise((s) => setTimeout(s, 0));
        document.querySelector<HTMLElement>('.wall-close')?.click();
      }
      if (hit) break;
    }
    off();
    return hit;
  });
  expect(tried).toBe(true);
  await expect(card).toBeVisible();
  await card.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const c = (await card.boundingBox())!, stick = (await page.locator('.walk-stick').boundingBox())!;
  const say = await page.locator('.walk-stick-say').boundingBox();
  expect(c.y + c.height).toBeLessThanOrEqual(say?.y ?? stick.y);
});
