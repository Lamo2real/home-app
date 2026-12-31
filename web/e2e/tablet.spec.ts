import { expect, test, type Locator, type Page } from './test';
import { settled, SHOTS } from './helpers';

// Home on a tablet, and the lamp you are changing in sight (docs/LOOK.md "The home makes room"). Every other spec runs on a
// phone or a computer; this one sets the size of the window itself, so one computer is enough.

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'sets its own sizes');
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' }); // every move is one cut, so few pictures are drawn
});

async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
}
const room = (page: Page, id: string | null) => page.evaluate((r) => { window.__lumenStore!.select(null); window.__lumenStore!.setFocusRoom(r); }, id);

test('tablet: in a room every scene is a whole key under the plate, and one press changes the room', async ({ page }) => {
  for (const [w, h] of [[768, 1024], [1024, 768]] as const) {
    await open(page, w, h);
    await room(page, 'living'); // the room with the most lamps: the longest plate
    const plate = page.getByRole('region', { name: 'Living room lights' }), shelf = page.getByRole('navigation', { name: 'Scenes' });
    await expect(plate).toBeVisible();
    await settled(page);
    // Whole scenes only, wide enough for a finger and their names.
    await expect.poll(() => shelf.locator('.scene-row').evaluate((el) => {
      const r = el.getBoundingClientRect(), seen = [...el.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.right > r.left + 2 && b.left < r.right - 2);
      return seen.length >= 2 && seen.every((b) => b.width >= 76 && b.height >= 48 && b.left >= r.left - 1 && b.right <= r.right + 1);
    }), { message: `whole scenes at ${w}` }).toBe(true);
    // The plate ends over the line that says whose scenes these are, which is one line.
    await expect.poll(() => page.evaluate(() => {
      const p = document.querySelector('.room-view')!.getBoundingClientRect(), n = document.querySelector('.scope-note')!.getBoundingClientRect();
      return { over: p.bottom <= n.top + 1, oneLine: n.height < 60 };
    }), { message: `the plate at ${w}` }).toEqual({ over: true, oneLine: true });
    await page.screenshot({ path: `${SHOTS}/tablet-room-${w}.png` });
  }
  await page.getByRole('navigation', { name: 'Scenes' }).getByRole('button', { name: 'Reading' }).click();
  await expect(page.getByRole('navigation', { name: 'Scenes' }).getByRole('button', { name: 'Reading' })).toHaveAttribute('aria-pressed', 'true');
});

test('the lamp whose panel is open is in sight, on a tablet and a computer, from its room and from the whole home', async ({ page }) => {
  /** Where the mark of the lamp stands: 'ok' when it shows, inside the picture and clear of the panel. */
  const mark = (id: string) => page.evaluate((f) => {
    const e = document.querySelector<HTMLElement>(`[data-fixture="${f}"]`), i = document.querySelector('.inspector')?.getBoundingClientRect(), c = document.querySelector('.canvas-host')!.getBoundingClientRect(), t = document.querySelector('.topbar')!.getBoundingClientRect();
    if (!e || !i) return 'no lamp or no panel';
    const d = e.getBoundingClientRect(), x = d.x + d.width / 2, y = d.y + d.height / 2;
    if (getComputedStyle(e).visibility === 'hidden') return 'hidden';
    if (x > i.left && x < i.right && y > i.top && y < i.bottom) return 'under the panel';
    return x > c.left && x < c.right && y > t.bottom && y < c.bottom ? 'ok' : 'outside the picture';
  }, id);
  for (const [w, h, lamps] of [[768, 1024, ['f-kitchen-strip', 'f-bedroom-left', 'f-office-desk']], [1512, 982, ['f-hall-entry', 'f-dining-pendant']]] as const) {
    await open(page, w, h);
    for (const id of lamps) for (const near of [true, false]) {
      const f = await page.evaluate((x) => { const l = window.__lumenStore!.get().layout.fixtures.find((q) => q.id === x)!; return { hue: l.hueLightId!, room: l.roomId! }; }, id);
      await room(page, near ? f.room : null);
      await settled(page);
      await page.evaluate((hue) => window.__lumenStore!.select({ kind: 'light', id: hue }), f.hue);
      await expect(page.getByRole('dialog', { name: /controls$/ })).toBeVisible();
      await settled(page);
      await expect.poll(() => mark(id), { message: `${id} at ${w}, ${near ? 'from its room' : 'from the whole home'}` }).toBe('ok');
    }
    await page.screenshot({ path: `${SHOTS}/tablet-lamp-${w}.png` });
  }
});

test('a low tablet window: the plate’s keys are whole and lie on no lamp, and the shelf says No lamp for it', async ({ page }) => {
  for (const [w, h] of [[768, 501], [768, 520], [1024, 520], [1024, 552], [1024, 600], [768, 640], [1024, 640]] as const) {
    await open(page, w, h);
    await room(page, 'kitchen');
    const plate = page.getByRole('region', { name: 'Kitchen lights' });
    await expect(plate).toBeVisible();
    await settled(page);
    const at = await plate.evaluate((e) => {
      const p = e.getBoundingClientRect(), list = e.querySelector('.light-rows')!.getBoundingClientRect();
      const keys = [...e.querySelectorAll('.room-view-foot button')].map((b) => b.getBoundingClientRect());
      return {
        whole: keys.every((k) => k.height >= 44 && k.bottom <= p.bottom + 0.5 && k.bottom <= innerHeight),
        clear: keys.every((k) => k.top >= list.bottom - 0.5), lamp: list.height >= 48, keys: keys.length,
      };
    });
    expect(at.keys).toBeGreaterThan(0);
    expect(at, `the plate at ${w}x${h}`).toMatchObject({ whole: true, clear: true, lamp: true });
    await page.screenshot({ path: `${SHOTS}/tablet-low-${w}x${h}.png` });
  }
  // A scene with no lamp in this room, on the shelf's wide key: a space stands between the two halves of its words.
  await open(page, 1024, 768);
  await room(page, 'kitchen');
  await settled(page);
  const words = page.locator('.scene-chip .photo-none').first();
  await expect(words).toBeVisible();
  const gap = await words.evaluate((e) => {
    const first = document.createRange(), rest = document.createRange();
    first.selectNodeContents(e.firstChild!);
    const span = e.querySelector('.photo-none-more')!.firstChild!, f = span.textContent!.indexOf('f');
    rest.setStart(span, f); rest.setEnd(span, f + 1);
    const a = first.getBoundingClientRect(), b = rest.getBoundingClientRect();
    return { sameLine: Math.abs(a.top - b.top) < 4, space: b.left - a.right };
  });
  expect(gap.sameLine).toBe(true);
  expect(gap.space).toBeGreaterThan(2);
});

test('the narrowest phones: the key that says how you are connected has its word under its dot, the other keys in one low bar', async ({ page }) => {
  await open(page, 360, 640);
  const key = page.locator('.topbar .status'), k = (await key.boundingBox())!, word = key.getByText('Demo', { exact: true });
  await expect(word).toBeVisible();
  const b = (await word.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(k.x);
  expect(b.x + b.width).toBeLessThanOrEqual(k.x + k.width);
  expect(b.y + b.height).toBeLessThanOrEqual(k.y + k.height);
  expect(await word.evaluate((e) => e.scrollWidth <= e.clientWidth), 'the whole word').toBe(true);
  expect(Math.min(k.width, k.height)).toBeGreaterThanOrEqual(48);
  // Whatever else stands up here is in its row; a phone's own keys are the three in the low bar (docs/LOOK.md "A calm Home").
  const row = await page.locator('.topbar .chip:visible').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ top: r.top, right: r.right })));
  for (const r of row) { expect(Math.abs(r.top - k.y)).toBeLessThan(8); expect(r.right).toBeLessThanOrEqual(360); }
  const bar = page.getByRole('group', { name: 'Your home' }), keys = await bar.getByRole('button').or(bar.getByRole('switch')).all();
  expect(keys).toHaveLength(3);
  const boxes = await Promise.all(keys.map(async (e) => (await e.boundingBox())!));
  for (const b of boxes) {
    expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(48);
    expect(Math.abs(b.y - boxes[0]!.y)).toBeLessThan(2);
    expect(b.x >= 0 && b.x + b.width <= 360 && b.y > k.y + k.height).toBe(true);
  }
  await expect(page.getByRole('switch', { name: 'Automatic lamps' })).toBeVisible();
});

test('a small phone, upright and on its side: Details scrolls to what it opens', async ({ page }) => {
  for (const [w, h] of [[360, 640], [874, 402]] as const) {
    await open(page, w, h);
    await page.evaluate(() => window.__lumenStore!.select({ kind: 'light', id: window.__lumenStore!.get().layout.fixtures.find((f) => f.id === 'f-office-desk')!.hueLightId! }));
    const panel = page.getByRole('dialog', { name: /controls$/ });
    await settled(page);
    await panel.getByRole('button', { name: /Details/ }).click();
    await expect(panel.locator('.insp-details > div').last()).toBeInViewport({ ratio: 0.99 }); // what the panel cuts off does not count
    await page.screenshot({ path: `${SHOTS}/tablet-details-${w}.png` });
  }
});

test('tablet: no key of any Settings screen ends past the window or its plate, upright and on its side', async ({ page }) => {
  for (const [w, h] of [[768, 1024], [820, 1180], [1024, 768]] as const) {
    await page.setViewportSize({ width: w, height: h });
    for (const screen of ['lights', 'home', 'sun', 'day', 'building', 'app', 'people', 'me', 'help', 'credits']) {
      await page.goto(`/settings/${screen}?demo=1`);
      await expect(page.locator(`.set-screen[data-screen="${screen}"]`)).toBeVisible();
      await expect.poll(() => page.evaluate(() => {
        const plate = document.querySelector('.set-screen')!.getBoundingClientRect(), box = document.querySelector('.settings-page')!;
        const past = [...document.querySelectorAll<HTMLElement>('.set-screen :is(button, a[href], input, select)')]
          .filter((e) => !e.closest('.leaflet-container') && e.getClientRects().length)
          .filter((e) => e.getBoundingClientRect().right > Math.min(innerWidth, plate.right) + 1)
          .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40));
        return { past, pans: box.scrollWidth - box.clientWidth, wide: plate.width >= 320 };
      }), { message: `${screen} at ${w}` }).toEqual({ past: [], pans: 0, wide: true });
    }
    // Upright there is room for one at a time: the list, then the screen with its way back. On its side both show.
    await expect(page.getByRole('navigation', { name: 'Settings' })).toBeVisible({ visible: w >= 1024 });
    await page.screenshot({ path: `${SHOTS}/tablet-settings-${w}.png` });
  }
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.getByRole('button', { name: 'Back to Settings' }).click();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /My lights/ }).click();
  await expect(page.locator('.set-screen[data-screen="lights"]')).toBeVisible();
});

const box = async (l: Locator) => { const b = (await l.boundingBox())!; return { l: b.x, t: b.y, r: b.x + b.width, b: b.y + b.height }; };
/** Letters twice the usual size, as set in the browser. */
const twice = (page: Page) => page.addInitScript(() => {
  const put = () => { const s = document.createElement('style'); s.textContent = 'html:root { font-size: 200% !important; }'; document.head.append(s); };
  if (document.head) put(); else document.addEventListener('DOMContentLoaded', put);
});
/** The tour's flat plan, at rest. */
async function plan(page: Page, width: number, height: number) {
  await page.emulateMedia({ reducedMotion: 'no-preference' }); // the tour as it is opened
  await page.setViewportSize({ width, height });
  await page.goto('/tour?demo=1');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.tour-dim-text')).toHaveCount(2, { timeout: 60_000 });
}

test('a tablet on its side: the tour’s plan is large enough to name the Kitchen and the Hallway', async ({ page }) => {
  await plan(page, 1024, 768);
  await expect.poll(() => page.locator('.tour-room-name').allTextContents()).toEqual(expect.arrayContaining(['Living room', 'Dining', 'Kitchen', 'Hallway', 'Bedroom', 'Office']));
  await page.screenshot({ path: `${SHOTS}/tablet-tour-1024.png` });
});

test('a small phone on its side: the tour’s keys lie off the room list, and the home keeps a third of the width', async ({ page }) => {
  for (const [w, h] of [[640, 360], [667, 375]] as const) {
    await plan(page, w, h);
    const words = await box(page.locator('.tour-hud')), list = await box(page.locator('.tour-side'));
    expect(list.l - words.r, `between the words and the list at ${w}`).toBeGreaterThanOrEqual(w / 3);
    for (const key of [...await page.locator('.tour-buttons button').all(), page.locator('.tour-marks')]) {
      const k = await box(key);
      expect(k.r, `a key at ${w}`).toBeLessThanOrEqual(list.l);
      expect(k.l, `a key at ${w}`).toBeGreaterThanOrEqual(words.r);
    }
    await page.screenshot({ path: `${SHOTS}/tablet-tour-${w}.png` });
  }
});

test('letters twice as large, a small phone: the room’s plate still shows a lamp’s switch, and Walk in can be reached', async ({ page }) => {
  await twice(page);
  for (const [w, h] of [[360, 640], [640, 360]] as const) {
    await open(page, w, h);
    await room(page, 'living');
    const first = page.locator('.room-view .light-row .switch').first();
    await first.scrollIntoViewIfNeeded();
    await expect(first).toBeInViewport({ ratio: 0.99 }); // what the list and the plate cut off does not count
    const on = await first.getAttribute('aria-checked');
    await first.click();
    await expect(first).toHaveAttribute('aria-checked', on === 'true' ? 'false' : 'true');
    const walk = page.locator('.room-show-walk');
    await walk.scrollIntoViewIfNeeded();
    await expect(walk).toBeInViewport({ ratio: 0.99 });
    await page.screenshot({ path: `${SHOTS}/tablet-letters-${w}.png` });
  }
});

test('letters twice as large, a tablet: Rooms, the Plan’s tip, the foot of the side and the line over the scenes', async ({ page }) => {
  await twice(page);
  await open(page, 768, 1024);
  await room(page, 'living');
  await settled(page);
  await expect.poll(async () => (await box(page.locator('.room-view'))).b - (await box(page.locator('.scope-note'))).t, { message: 'the plate ends over the line' }).toBeLessThanOrEqual(1);

  await page.goto('/rooms?demo=1');
  const name = page.locator('.room-panel-name').first();
  await expect(name).toBeVisible();
  expect(await name.evaluate((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)), 'the name in one line').toBeLessThan(1.5);
  expect(await page.locator('.page').evaluate((el) => el.scrollWidth - el.clientWidth), 'nothing past the edge').toBeLessThanOrEqual(0);

  // The Plan's lamps stand under its drawing here, so the tip has the whole width beside the side keys.
  await page.addInitScript(() => localStorage.setItem('lumen.plan.hints', '[]'));
  await page.goto('/plan?demo=1');
  const tip = page.locator('.plan-tip');
  await expect(tip).toBeVisible();
  const t = await box(tip.locator('span'));
  expect(t.r - t.l).toBeGreaterThanOrEqual(360);

  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/?demo=1');
  const get = page.locator('.side-getapp, .side-installed, .side-downloaded').first(), foot = page.locator('.side-foot');
  await expect(foot).toBeVisible();
  expect((await box(get)).b).toBeLessThanOrEqual((await box(foot)).t + 1);
  expect(await foot.evaluate((e) => e.scrollHeight - e.clientHeight), 'all of the foot').toBeLessThanOrEqual(1);
});

test('letters twice as large, a tablet on its side: the room’s keys show without scrolling, the plate just over the line', async ({ page }) => {
  await twice(page);
  await open(page, 1024, 768);
  await room(page, 'living');
  await settled(page);
  await expect(page.locator('.room-show-walk')).toBeInViewport({ ratio: 0.99 });
  await expect.poll(async () => (await box(page.locator('.scope-note'))).t - (await box(page.locator('.room-view'))).b, { message: 'the line has the room it needs, no more' }).toBeLessThan(16);
  expect((await box(page.locator('.scope-note'))).t).toBeGreaterThanOrEqual((await box(page.locator('.room-view'))).b - 1);
  await page.screenshot({ path: `${SHOTS}/tablet-letters-1024.png` });
});

test('outside on the narrowest phone, the sign “Your home” stands clear of the keys, and the sun’s line is under More', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('lumen.startView', 'building'));
  await open(page, 360, 640);
  const sign = page.locator('.building-home'), inside = page.getByRole('button', { name: /Go inside/ }).first(), bar = page.locator('.calm-bar');
  await expect(sign).toBeVisible();
  await expect.poll(async () => (await box(sign)).t - (await box(inside)).b).toBeGreaterThanOrEqual(0);
  expect((await box(sign)).b).toBeLessThanOrEqual((await box(bar)).t);
  await expect(page.locator('.sky-chip')).toHaveCount(0);
  await page.locator('.calm-more').click();
  await expect(page.getByRole('dialog', { name: 'More' }).locator('.sky-chip')).toBeAttached();
});

test('the keyboard: a room closed after a lamp in it goes back to what opened the room', async ({ page }) => {
  await open(page, 1024, 768);
  const opener = page.getByRole('button', { name: 'Show Kitchen in the model' });
  await opener.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Kitchen lights' })).toBeVisible();
  await settled(page);
  const mark = page.locator('.hotspot[aria-label*="Under-cabinet"]');
  await mark.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: /controls$/ })).toBeVisible();
  await settled(page);
  await page.keyboard.press('Escape');
  await expect(mark).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});
