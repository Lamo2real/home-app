import { expect, test, type Page } from './test';
import { seeRooms } from '../src/lib/room-sight';
import { closeSheet, homeUp, drawnAtRest, goTo, scenes, isPhone, litLamp, settled, SHOTS, stopsMoving, tabs, viewKey, watchErrors } from './helpers';

type Snapshot = { pending: number; failed: number; on: number; total: number };

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const s = window.__lumenStore!.get();
    return {
      pending: Object.keys(s.pending).length,
      failed: Object.keys(s.failed).length,
      on: s.home?.lights.filter((l) => l.on).length ?? 0,
      total: s.home?.lights.length ?? 0,
    };
  });
}

/** Waits until no lamp command is pending (not `settled` from helpers, which waits for the frames to stop). */
async function lampsSettled(page: Page) {
  try {
    await expect.poll(async () => (await snapshot(page)).pending, { timeout: process.env.CI ? 20_000 : 8000 }).toBe(0);
  } catch (e) {
    // Say why: the store's view of the world when lamps never settled.
    const state = await page.evaluate(() => {
      const s = window.__lumenStore!.get();
      return JSON.stringify({
        status: s.status, message: s.message, visibility: document.visibilityState, online: s.online,
        sinceSync: s.lastSync ? Date.now() - s.lastSync : null,
        pending: Object.entries(s.pending).slice(0, 3), failed: s.failed,
        frames: window.__lumen?.frames(),
      });
    });
    throw new Error(`Lamps never settled. Store: ${state}`, { cause: e });
  }
}

/** Presses a scene, and closes the sheet a phone has them in. */
async function pickScene(page: Page, name: string) {
  await (await scenes(page)).getByRole('button', { name }).click();
  await closeSheet(page);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1');
  await homeUp(page);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
});

test('boots the demo home with no errors and no horizontal scroll', async ({ page }, info) => {
  // The first page has all its files: the reload would cut off those still on their way, and they would count as failed.
  // Those it fetches while it is idle (the figure that walks) come after the last picture.
  await page.waitForFunction(() => !window.__lumen!.house!.drawing, undefined, { timeout: 60_000 });
  await page.waitForLoadState('networkidle');
  const errors = watchErrors(page, { failedRequests: true });
  // He may set off right after that wait: only what goes wrong on the new page counts.
  page.once('framenavigated', () => { errors.length = 0; });
  await page.reload();
  await homeUp(page);
  await page.waitForTimeout(1200);
  expect(errors).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-home.png` });
});

test('navigation: tab bar on the phone, sidebar on desktop', async ({ page }, info) => {
  const phone = isPhone(info);
  const tabbar = page.locator('nav.tabbar');
  const sidebar = page.locator('aside.sidebar');
  if (phone) {
    await expect(tabbar).toBeVisible();
    await expect(sidebar).toBeHidden();
    const box = (await tabbar.boundingBox())!;
    const vh = page.viewportSize()!.height;
    expect(box.y + box.height).toBeGreaterThanOrEqual(vh - 1);
  } else {
    await expect(sidebar).toBeVisible();
    await expect(tabbar).toBeHidden();
  }
});

test('every scene lands on every light', async ({ page }, info) => {
  const total = (await snapshot(page)).total;
  expect(total).toBeGreaterThan(10);
  const chips = (await scenes(page)).locator('button.scene-chip');
  const names = await chips.allInnerTexts();
  expect(names.at(-1)).toContain('All off');
  for (const name of names) {
    await chips.filter({ hasText: name }).first().click();
    await lampsSettled(page);
    const s = await snapshot(page);
    expect(s.failed, name).toBe(0);
    await expect(chips.filter({ hasText: name }).first()).toHaveAttribute('aria-pressed', 'true');
  }
  expect((await snapshot(page)).on).toBe(0); // last chip is All off
  if (isPhone(info)) await expect(page.locator('.calm-sheet')).toBeVisible(); // a scene leaves its sheet open
});

test('tap a lamp: card opens, toggle shows pending, then the lamp confirms', async ({ page }, info) => {
  await pickScene(page, 'Evening');
  await lampsSettled(page);
  const lamp = await litLamp(page, isPhone(info));
  await lamp.click();
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  const toggle = card.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-lamp.png` });
  await toggle.click();
  await expect(card.getByText('Waiting for the lamp')).toBeVisible();
  await lampsSettled(page);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(card.locator('.state-line')).toHaveText('Off');
});

test('idle draws nothing', async ({ page }) => {
  await lampsSettled(page);
  // Let the opening camera ease and lamp fades finish (slow on software WebGL): wait for a
  // full second with no new frame, then a quiet page must draw nothing at all.
  await settled(page, 1000);
  expect(await drawnAtRest(page, 2000)).toBe(0);
});

// A page other than Home takes the home out of sight while its first picture is still to come (docs/LIVE-SUN.md "A first visit").
// Where the machine's speed decides how far it had got, both ends are set here.
for (const late of ['first frame', 'shaders'] as const) {
  test(`a home put out of sight before its first picture rests, and draws when it shows (late ${late})`, async ({ page }, info) => {
    await page.addInitScript((late) => {
      const w = window as unknown as { asked: number; goes: boolean };
      w.asked = 0;
      const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window);
      // The first frame: until the test says so every one comes a moment late, after the page has put the home away. (Below nought: a late one's number.)
      if (late === 'first frame') {
        window.requestAnimationFrame = (f) => { w.asked++; return w.goes ? raf(f) : -window.setTimeout(() => raf(f), 300); };
        window.cancelAnimationFrame = (id) => { if (id < 0) window.clearTimeout(-id); else caf(id); };
        return;
      }
      // The shaders: not done until the test says so.
      window.requestAnimationFrame = (f) => { w.asked++; return raf(f); };
      const get = WebGL2RenderingContext.prototype.getProgramParameter;
      WebGL2RenderingContext.prototype.getProgramParameter = function (p, n) { return n === 0x91b1 && !w.goes ? false : get.call(this, p, n); };
    }, late);
    await page.goto('/scenes?demo=1');
    await page.waitForFunction(() => !!window.__lumen?.house);
    await page.waitForTimeout(500); // the home is out of sight by now, and what it waited for still to come
    await page.evaluate(() => { (window as unknown as { goes: boolean }).goes = true; });
    await settled(page);
    const asked = () => page.evaluate(() => (window as unknown as { asked: number }).asked);
    const before = await asked();
    await page.waitForTimeout(500);
    expect(await asked()).toBe(before); // nothing waits from one frame to the next
    await goTo(page, 'Home', isPhone(info));
    await page.waitForFunction(() => window.__lumen!.frames() > 0 && !window.__lumen!.house!.drawing, undefined, { timeout: 60_000 });
  });
}

test('room focus scopes scenes to that room', async ({ page }, info) => {
  test.skip(isPhone(info), 'room tags are desktop-only; phones focus from Rooms');
  await page.locator('.room-tag', { hasText: 'Dining' }).click();
  await expect(page.getByText('Scenes change Dining only')).toBeVisible();
  await page.getByRole('button', { name: 'All off' }).click();
  await lampsSettled(page);
  const dining = await page.evaluate(() => {
    const s = window.__lumenStore!.get();
    const room = s.home!.rooms.find((r) => r.id === 'dining')!;
    return s.home!.lights.filter((l) => room.lightIds.includes(l.id)).every((l) => !l.on);
  });
  expect(dining).toBe(true);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-room.png` });
});

test('Rooms, Scenes and Settings pages render at this size', async ({ page }, info) => {
  const phone = isPhone(info);
  const nav = tabs(page, phone);
  for (const name of ['Rooms', 'Scenes', 'Settings']) {
    await nav.getByRole('button', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, name).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-${name.toLowerCase()}.png` });
  }
});

test('room switch on the Rooms page turns the room off and back on', async ({ page }, info) => {
  const phone = isPhone(info);
  await pickScene(page, 'Evening');
  await lampsSettled(page);
  await goTo(page, 'Rooms', phone);
  const sw = page.locator('main').getByRole('switch', { name: 'Kitchen', exact: true });
  await sw.click();
  await lampsSettled(page);
  await expect(page.locator('main').getByRole('switch', { name: 'Kitchen', exact: true })).toHaveAttribute('aria-checked', 'false');
});

test('Arrange: a lamp follows the finger, and a tap saves nothing', async ({ page }) => {
  await lampsSettled(page);
  await (await viewKey(page, 'Arrange lamps and furniture')).click();
  const position = (id: string) => page.evaluate((id) => window.__lumenStore!.get().layout.fixtures.find((f) => f.id === id)!.position, id);
  const centre = async (id: string) => {
    const b = (await page.locator(`.hotspot[data-fixture="${id}"]`).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  // A tap with a little jitter is not a drag.
  const id = 'f-living-ceiling';
  const before = await position(id);
  const p0 = await centre(id);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p0.x + 2, p0.y + 1);
  await page.mouse.up();
  await page.waitForTimeout(1000); // longer than the layout save debounce
  expect(await position(id)).toEqual(before);

  // A ceiling lamp hangs 2.4 m up: dragging it must keep the dot under the pointer, not jump.
  for (let i = 1; i <= 6; i++) await page.mouse.move(p0.x, p0.y); // settle hover
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(p0.x + i * 4, p0.y + i * 2);
  await page.mouse.up();
  await settled(page);
  const p1 = await centre(id);
  expect(Math.abs(p1.x - (p0.x + 32))).toBeLessThan(4);
  expect(Math.abs(p1.y - (p0.y + 16))).toBeLessThan(4);
  const after = await position(id);
  const moved = Math.hypot(after[0] - before[0], after[2] - before[2]);
  expect(moved).toBeGreaterThan(0.01);
  expect(moved).toBeLessThan(2.5); // the old floor projection jumped a ceiling lamp ~3.5 m
  expect(after[1]).toBe(before[1]);
});

test('room names stand on their own room, or beside the home with a line to it, never on a lamp or on each other', async ({ page }) => {
  await lampsSettled(page);
  await settled(page);
  await stopsMoving(page.locator('.room-tag', { hasText: 'Kitchen' }));
  const { layout, sight, canvas } = await page.evaluate(() => {
    const r = document.querySelector('.canvas-host canvas')!.getBoundingClientRect();
    return { layout: window.__lumenStore!.get().layout, sight: window.__lumen!.house!.ui.sight()!, canvas: { x: r.left, y: r.top, w: r.width, h: r.height } };
  });
  const map = seeRooms(layout, sight, canvas.w, canvas.h)!;
  const names = await page.evaluate(() => {
    const ids = window.__lumenStore!.get().layout.rooms;
    return [...document.querySelectorAll<HTMLElement>('.overlay .room-tag:not(.building-home)')].filter((e) => e.style.visibility !== 'hidden').map((e) => {
      const r = e.querySelector('.room-tag-pill')!.getBoundingClientRect();
      return { id: ids.find((x) => x.name === e.textContent)!.id, lead: e.hasAttribute('data-lead'), l: r.left, r: r.right, t: r.top, b: r.bottom };
    });
  });
  expect(names.length).toBeGreaterThanOrEqual(3);
  const lamps = await page.locator('.hotspot').evaluateAll((els) => els.filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, on: (e as HTMLElement).dataset.on === 'true', name: e.getAttribute('aria-label') }; }));
  for (const n of names) {
    // What the eye sees under the middle: its own room. Under each corner: that, or the top of an outer wall and what lies past it, never another room.
    for (const [x, y] of [[n.l + 2, n.t + 2], [n.r - 2, n.t + 2], [n.l + 2, n.b - 2], [n.r - 2, n.b - 2], [(n.l + n.r) / 2, (n.t + n.b) / 2]] as const) {
      const i = Math.floor((x - canvas.x - map.l) / map.cell), j = Math.floor((y - canvas.y - map.t) / map.cell);
      const seen = i < 0 || j < 0 || i >= map.cols || j >= map.rows ? undefined : map.ids[map.at[j * map.cols + i]!];
      const middle = x === (n.l + n.r) / 2;
      expect(n.lead ? [undefined] : middle ? [n.id] : [n.id, undefined], `${n.id} at ${x}, ${y}`).toContain(seen);
    }
    // A lamp's ball stays whole (14 px), and so does the dot of one that is off (7 px).
    for (const p of lamps) expect(Math.hypot(Math.max(n.l - p.x, p.x - n.r, 0), Math.max(n.t - p.y, p.y - n.b, 0)), `${n.id} covers ${p.name}`).toBeGreaterThanOrEqual(p.on ? 14 : 7);
    for (const o of names) if (o !== n) expect(o.l >= n.r || o.r <= n.l || o.t >= n.b || o.b <= n.t, `${n.id} covers ${o.id}`).toBe(true);
  }
});

test('the model redraws after the GPU context is lost and restored', async ({ page }) => {
  await lampsSettled(page);
  await settled(page);
  const hasExt = await page.evaluate(() => {
    const canvas = document.querySelector('.canvas-host canvas') as HTMLCanvasElement;
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    const ext = gl?.getExtension('WEBGL_lose_context');
    if (!ext) return false;
    const w = window as unknown as { __gl: string[]; __ext: WEBGL_lose_context };
    w.__gl = [];
    w.__ext = ext;
    canvas.addEventListener('webglcontextlost', () => w.__gl.push('lost'));
    canvas.addEventListener('webglcontextrestored', () => w.__gl.push('restored'));
    ext.loseContext();
    return true;
  });
  test.skip(!hasExt, 'WEBGL_lose_context is not available in this browser');
  await page.waitForFunction(() => (window as unknown as { __gl: string[] }).__gl.includes('lost'));
  await page.waitForTimeout(300);
  const before = await page.evaluate(() => window.__lumen!.frames());
  await page.evaluate(() => (window as unknown as { __ext: WEBGL_lose_context }).__ext.restoreContext());
  await page.waitForFunction(() => (window as unknown as { __gl: string[] }).__gl.includes('restored'));
  // Idle page, nobody touching it: only the restore handler can have drawn.
  await expect.poll(() => page.evaluate(() => window.__lumen!.frames())).toBeGreaterThan(before);
});

test('the canvas follows the screen pixel density when the window changes screens', async ({ page }) => {
  // Browsers can't move a test window between screens, so stand in for it: record the
  // resolution media queries the engine watches, then change devicePixelRatio and fire them.
  // A small window: a big one at twice its points takes a machine without a graphics card over ten seconds.
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.addInitScript(() => {
    // Keep the engine on its high-quality pixel cap whatever the test machine's core count.
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8, configurable: true });
    const queries: MediaQueryList[] = [];
    (window as unknown as { __dprQueries: MediaQueryList[] }).__dprQueries = queries;
    const mm = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => { const m = mm(q); if (q.includes('resolution')) queries.push(m); return m; };
  });
  await page.reload();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  // ... and at full speed whatever draws its pictures: a slow machine draws fewer points (docs/LIVE-SUN.md "A slow device").
  await page.evaluate(() => window.__lumen!.house!.paceForTests(0));
  const ratio = () => page.evaluate(() => {
    const c = document.querySelector('.canvas-host canvas') as HTMLCanvasElement;
    return c.width / c.clientWidth;
  });
  const start = await page.evaluate(() => window.devicePixelRatio);
  await expect.poll(ratio).toBeCloseTo(Math.min(start, 2), 1);
  const next = start >= 2 ? 1 : 2;
  await page.evaluate((next) => {
    Object.defineProperty(window, 'devicePixelRatio', { value: next, configurable: true });
    for (const q of [...(window as unknown as { __dprQueries: MediaQueryList[] }).__dprQueries]) q.dispatchEvent(new Event('change'));
  }, next);
  await expect.poll(ratio).toBeCloseTo(next, 1);
});

test('every key keeps a full tap target with a room picked', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  const plate = page.getByRole('region', { name: 'Living room lights' });
  await expect(plate).toBeVisible();
  await expect(plate.getByRole('button', { name: 'Back to the whole home' })).toBeVisible();
  await stopsMoving(plate);
  const vw = page.viewportSize()!.width;
  const keys = page.locator('.topbar button:visible, .room-view button:not([role="switch"]):visible');
  expect(await keys.count()).toBeGreaterThanOrEqual(6);
  for (const b of await keys.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { name: e.getAttribute('aria-label') ?? e.textContent, w: r.width, h: r.height, l: r.left, r: r.right }; }))) {
    expect(Math.min(b.w, b.h), `${b.name}`).toBeGreaterThanOrEqual(47.5);
    expect(b.l, `${b.name}`).toBeGreaterThanOrEqual(0);
    expect(b.r, `${b.name}`).toBeLessThanOrEqual(vw);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('room tags on the 3D home are full 48 px tap targets', async ({ page }, info) => {
  test.skip(isPhone(info), 'room tags are hidden on the phone');
  const tags = page.locator('.room-tag');
  await expect(tags.first()).toBeVisible();
  for (const b of await tags.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent, h: r.height, w: r.width }; }))) {
    expect(b.h, `${b.t}`).toBeGreaterThanOrEqual(47.5);
    expect(b.w, `${b.t}`).toBeGreaterThanOrEqual(47.5);
  }
});
