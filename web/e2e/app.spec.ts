import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = '../review';
mkdirSync(SHOTS, { recursive: true });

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

async function settled(page: Page) {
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

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('requestfailed', (r) => errors.push(`failed: ${r.url()}`));
  return errors;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
});

test('boots the demo home with no errors and no horizontal scroll', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForTimeout(1200);
  expect(errors).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-home.png` });
});

test('navigation: tab bar on the phone, sidebar on desktop', async ({ page }, info) => {
  const phone = info.project.name.startsWith('iphone');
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

test('every scene lands on every light', async ({ page }) => {
  const total = (await snapshot(page)).total;
  expect(total).toBeGreaterThan(10);
  const chips = page.getByRole('navigation', { name: 'Scenes' }).getByRole('button');
  const names = await chips.allInnerTexts();
  for (const name of names) {
    await chips.filter({ hasText: name }).first().click();
    await settled(page);
    const s = await snapshot(page);
    expect(s.failed, name).toBe(0);
    await expect(chips.filter({ hasText: name }).first()).toHaveAttribute('aria-pressed', 'true');
  }
  expect((await snapshot(page)).on).toBe(0); // last chip is All off
});

test('tap a lamp: card opens, toggle shows pending, then the lamp confirms', async ({ page }, info) => {
  await page.getByRole('button', { name: 'Evening' }).click();
  await settled(page);
  const lamp = page.locator('.hotspot[data-on="true"]').first();
  await lamp.click();
  const card = page.getByRole('dialog');
  await expect(card).toBeVisible();
  const toggle = card.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-lamp.png` });
  await toggle.click();
  await expect(card.getByText('Waiting for the lamp')).toBeVisible();
  await settled(page);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(card.getByText('Off', { exact: true })).toBeVisible();
});

test('idle draws nothing', async ({ page }) => {
  await settled(page);
  // Let the opening camera ease and lamp fades finish (slow on software WebGL): wait for a
  // full second with no new frame, then a quiet page must draw nothing at all.
  let last = -1;
  await expect.poll(async () => {
    const now = await page.evaluate(() => window.__lumen!.frames());
    const still = now === last;
    last = now;
    return still;
  }, { intervals: [1000], timeout: 20_000 }).toBe(true);
  const a = await page.evaluate(() => window.__lumen!.frames());
  await page.waitForTimeout(2000);
  const b = await page.evaluate(() => window.__lumen!.frames());
  expect(b - a).toBe(0);
});

test('room focus scopes scenes to that room', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('iphone'), 'room tags are desktop-only; phones focus from Rooms');
  await page.locator('.room-tag', { hasText: 'Dining' }).click();
  await expect(page.getByText('Scenes change Dining only')).toBeVisible();
  await page.getByRole('button', { name: 'All off' }).click();
  await settled(page);
  const dining = await page.evaluate(() => {
    const s = window.__lumenStore!.get();
    const room = s.home!.rooms.find((r) => r.id === 'dining')!;
    return s.home!.lights.filter((l) => room.lightIds.includes(l.id)).every((l) => !l.on);
  });
  expect(dining).toBe(true);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-room.png` });
});

test('Rooms, Scenes and Settings pages render at this size', async ({ page }, info) => {
  const phone = info.project.name.startsWith('iphone');
  const nav = phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav');
  for (const name of ['Rooms', 'Scenes', 'Settings']) {
    await nav.getByRole('button', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, name).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-${name.toLowerCase()}.png` });
  }
});

test('room switch on the Rooms page turns the room off and back on', async ({ page }, info) => {
  const phone = info.project.name.startsWith('iphone');
  await page.getByRole('button', { name: 'Evening' }).click();
  await settled(page);
  await (phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav')).getByRole('button', { name: 'Rooms' }).click();
  const sw = page.locator('main').getByRole('switch', { name: 'Kitchen', exact: true });
  await sw.click();
  await settled(page);
  await expect(page.locator('main').getByRole('switch', { name: 'Kitchen', exact: true })).toHaveAttribute('aria-checked', 'false');
});

test('Arrange: a lamp follows the finger, and a tap saves nothing', async ({ page }) => {
  await settled(page);
  await page.getByRole('button', { name: 'Arrange lamps' }).click();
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
  await page.waitForTimeout(300);
  const p1 = await centre(id);
  expect(Math.abs(p1.x - (p0.x + 32))).toBeLessThan(4);
  expect(Math.abs(p1.y - (p0.y + 16))).toBeLessThan(4);
  const after = await position(id);
  const moved = Math.hypot(after[0] - before[0], after[2] - before[2]);
  expect(moved).toBeGreaterThan(0.01);
  expect(moved).toBeLessThan(2.5); // the old floor projection jumped a ceiling lamp ~3.5 m
  expect(after[1]).toBe(before[1]);
});

test('room labels sit centred on their room', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('iphone'), 'room tags are desktop-only');
  await settled(page);
  await page.waitForTimeout(1000);
  const { anchor, canvas } = await page.evaluate(() => new Promise<{ anchor: { x: number; y: number }; canvas: { x: number; y: number } }>((res) => {
    const h = window.__lumen!.house!;
    const off = h.on('anchors', (a) => {
      off();
      const r = document.querySelector('.canvas-host canvas')!.getBoundingClientRect();
      res({ anchor: a['room:kitchen']!, canvas: { x: r.left, y: r.top } });
    });
    h.setActive(true);
  }));
  await page.waitForTimeout(100);
  const b = (await page.locator('.room-tag', { hasText: 'Kitchen' }).boundingBox())!;
  expect(Math.abs(b.x + b.width / 2 - (canvas.x + anchor.x))).toBeLessThan(2);
  expect(Math.abs(b.y + b.height / 2 - (canvas.y + anchor.y))).toBeLessThan(2);
});

test('the model redraws after the GPU context is lost and restored', async ({ page }) => {
  await settled(page);
  await page.waitForTimeout(800);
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

test('a model room with no Hue room does not send scenes to the whole home', async ({ page }) => {
  await settled(page);
  await page.evaluate(() => {
    const s = window.__lumenStore!;
    const layout = structuredClone(s.get().layout);
    const office = layout.rooms.find((r) => r.id === 'office')!;
    layout.rooms.push({ ...office, id: 'studio', name: 'Studio', hueRoomId: undefined });
    (s as unknown as { set(p: object): void }).set({ layout });
    s.setFocusRoom('studio');
  });
  const note = page.getByText("Studio isn't linked to a Hue room yet");
  await expect(note).toBeVisible();
  await expect(page.getByText('Scenes change Studio only')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toHaveCount(0);
  await page.getByRole('button', { name: 'use the whole home' }).click();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  expect(await page.evaluate(() => window.__lumenStore!.get().focusRoom)).toBeNull();
});

test('topbar buttons keep a full tap target with a room focused', async ({ page }) => {
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await expect(page.getByRole('button', { name: 'Leave Living room' })).toBeVisible();
  const vw = page.viewportSize()!.width;
  for (const name of ['Arrange lamps', 'Show the whole home']) {
    const b = (await page.getByRole('button', { name }).boundingBox())!;
    expect(b.width, name).toBeGreaterThanOrEqual(35.5);
    expect(b.x + b.width, name).toBeLessThanOrEqual(vw);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('room tags on the 3D home are full 48 px tap targets', async ({ page }, info) => {
  test.skip(info.project.name.startsWith('iphone'), 'room tags are hidden on the phone');
  const tags = page.locator('.room-tag');
  await expect(tags.first()).toBeVisible();
  for (const b of await tags.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent, h: r.height, w: r.width }; }))) {
    expect(b.h, `${b.t}`).toBeGreaterThanOrEqual(47.5);
    expect(b.w, `${b.t}`).toBeGreaterThanOrEqual(47.5);
  }
});
