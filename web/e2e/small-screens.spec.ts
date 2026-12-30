/**
 * Small and short screens (docs/TOUR.md "Controls", docs/WALK.md "The line about scenes", docs/BUILDING.md): on the
 * smallest phones, a phone on its side and a short window, nothing lies on anything else, nothing is cut, and every key
 * can be pressed. Checked by the boxes on the screen, with wide letters (Verdana; on Linux its stand-in is wide too).
 * Demo home: nothing reaches Hue. Screenshots go to web/review.
 */
import { expect, test, type Locator, type Page } from './test';
import { homeUp, isPhone, settled, SHOTS } from './helpers';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const put = () => {
      const s = document.createElement('style');
      s.textContent = ':root { --font: Verdana, \'DejaVu Sans\', sans-serif !important; --font-display: Verdana, \'DejaVu Sans\', sans-serif !important; }';
      document.head.append(s);
    };
    if (document.head) put(); else document.addEventListener('DOMContentLoaded', put);
  });
});

type Box = { name: string; l: number; t: number; r: number; b: number };

/**
 * The boxes of everything these selectors show (a hidden or faded one is not on the screen). A line of words is as wide
 * as its words, not as the row it stands in. `clip`: only what shows inside the areas that scroll it.
 */
const boxes = (page: Page, selectors: readonly string[], clip = false): Promise<Box[]> => page.evaluate(({ all, clip }) => all.flatMap((sel) => [...document.querySelectorAll<HTMLElement>(sel)].flatMap((e, i) => {
  for (let n: Element | null = e; n; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return [];
  }
  let r: { left: number; right: number; top: number; bottom: number; width: number; height: number } = e.getBoundingClientRect();
  if (e.tagName !== 'BUTTON' && [...e.childNodes].every((n) => n.nodeType === 3) && getComputedStyle(e).backgroundColor === 'rgba(0, 0, 0, 0)') {
    const range = document.createRange();
    range.selectNodeContents(e);
    const words = range.getBoundingClientRect();
    r = { left: words.left, right: words.right, top: r.top, bottom: r.bottom, width: words.width, height: r.height };
  }
  const b = { name: `${sel} ${i}`, l: r.left, t: r.top, r: r.right, b: r.bottom };
  for (let n = e.parentElement; clip && n; n = n.parentElement) {
    if (getComputedStyle(n).overflowY === 'visible') continue;
    const in_ = n.getBoundingClientRect();
    b.l = Math.max(b.l, in_.left); b.t = Math.max(b.t, in_.top); b.r = Math.min(b.r, in_.right); b.b = Math.min(b.b, in_.bottom);
  }
  return b.r - b.l > 1 && b.b - b.t > 1 ? [b] : [];
})), { all: [...selectors], clip });

/** Which of these lie on each other (half a pixel of rounding is let by). */
function onEachOther(list: readonly Box[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i]!, b = list[j]!;
    const x = Math.min(a.r, b.r) - Math.max(a.l, b.l), y = Math.min(a.b, b.b) - Math.max(a.t, b.t);
    if (x > 0.5 && y > 0.5) out.push(`${a.name} on ${b.name}: ${x.toFixed(1)} x ${y.toFixed(1)}`);
  }
  return out;
}

/** How far anything in the card ends past the card, or the card past its column: px. */
const spilt = (page: Page) => page.evaluate(() => {
  const card = document.querySelector('.tour-card'), side = document.querySelector('.tour-side')!.getBoundingClientRect();
  if (!card) return 0;
  const c = card.getBoundingClientRect();
  const past = (r: DOMRect, of: DOMRect) => Math.max(0, r.right - of.right, of.left - r.left, r.bottom - of.bottom);
  return Math.round(Math.max(past(c, side), ...[...card.querySelectorAll('.stat, .stat-value, .tour-end .btn, .tour-chart, .card-tag')].map((e) => past(e.getBoundingClientRect(), c))));
});

/** Words cut short by their own box. */
const cut = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));

/** Numbers and words of a stat that broke onto a second line ("Warm / white"); a note under one is meant to be there. */
const broken = (page: Page) => page.locator('.tour-rows .stat-value, .tour-card .tour-stats .stat-value').evaluateAll((els) =>
  els.filter((e) => !e.querySelector('.tour-note') && e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).fontSize) * 1.9).map((e) => e.textContent));

/** Every key shown here is a whole 48 px, inside the window, and nothing lies over its middle. */
const badKeys = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => (els as HTMLButtonElement[]).flatMap((e) => {
  const r = e.getBoundingClientRect();
  if (!r.width || getComputedStyle(e).visibility === 'hidden') return [];
  const name = e.getAttribute('aria-label') ?? e.textContent;
  if (r.width < 47.5 || r.height < 47.5) return [`${name} is ${r.width.toFixed(0)} x ${r.height.toFixed(0)}`];
  if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) return [`${name} ends past the window`];
  const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return e.disabled || e.contains(at) ? [] : [`${name} has something over it`];
}));

// ---------- the home tour ----------

const TOUR = [
  '.tour-numeral > span', '.tour-title', '.tour-caps', '.tour-rows .stat', '.tour-walls', '.tour-counter', '.tour-top .tour-btn',
  '.tour-side', '.tour-marks', '.tour-buttons .tour-btn',
];
const CARD = ['.tour-card .card-head', '.tour-card .tour-big', '.tour-card .tour-chart', '.tour-card .tour-stats .stat', '.tour-card .tour-ring-most', '.tour-card .tour-end .btn'];

async function openTour(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto('/tour?demo=1');
  await page.getByRole('button', { name: 'Pause', exact: true }).click({ timeout: 30_000 });
  await page.keyboard.press('Home');
  await expect(page.locator('.tour-counter')).toHaveText(/^plan$/i, { timeout: 30_000 });
}

/** A step's words are in and the picture is at rest. */
async function step(page: Page, n: number) {
  await page.keyboard.press(String(n));
  await expect(page.locator('.tour-hud .numeral')).toHaveText(`0${n}`, { timeout: 30_000 });
  await expect(page.locator('.tour-hud')).toHaveAttribute('data-vis', 'in', { timeout: 30_000 });
  await page.waitForFunction(() => !window.__lumen!.house!.drawing, undefined, { timeout: 30_000 });
  // The words and the card fade in, and the card's corner marks slide in from just outside it: measured before
  // that ends (a slow machine), the words still count as unseen and the card as a few px too wide.
  await page.waitForFunction(() => !document.querySelector('.tour')!.getAnimations({ subtree: true })
    .some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity), undefined, { timeout: 30_000 });
}

/** Nothing on anything else, inside the window: the words, the card or the list, the keys. */
async function tidy(page: Page, at: string) {
  // Polled: the words and the card fade and settle for a moment after the camera has.
  await expect.poll(async () => onEachOther(await boxes(page, TOUR)), { message: at }).toEqual([]);
  expect(onEachOther(await boxes(page, CARD)), `inside the card, ${at}`).toEqual([]);
  expect(await cut(page, '.tour-legend-name, .tour-legend-area, .tour-stats .stat-value, .tour-rows .stat-value'), at).toEqual([]);
  expect(await broken(page), `one line each, ${at}`).toEqual([]);
  expect(await badKeys(page, '.tour-buttons button, .tour-top button, .tour-end button'), at).toEqual([]);
  expect(await spilt(page), `nothing ends past the card or its column, ${at}`).toBeLessThanOrEqual(1);
  const size = page.viewportSize()!;
  for (const b of await boxes(page, ['.tour-numeral > span', '.tour-title', '.tour-rows', '.tour-walls', '.tour-side', '.tour-controls'])) {
    expect(b.l >= -0.5 && b.t >= -0.5 && b.r <= size.width + 0.5 && b.b <= size.height + 0.5, `${b.name} is inside the window, ${at}: ${JSON.stringify(b)}`).toBe(true);
  }
}

/** Every room of the list is on the screen at once: no row is cut off or waits to be scrolled to. */
async function allRooms(page: Page, at: string) {
  const [list, ...rows] = await boxes(page, ['.tour-side', '.tour-legend-row']);
  expect(rows, at).toHaveLength(7);
  for (const row of rows) expect(row.t >= list!.t - 0.5 && row.b <= list!.b + 0.5, `${row.name} shows whole, ${at}`).toBe(true);
  expect(await badKeys(page, '.tour-legend-row'), at).toEqual([]);
}

test('the tour on phones held upright (320 x 568 to 402 x 874): the plan, a room, the whole home', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-17', 'a phone’s own sizes');
  test.setTimeout(180_000);
  for (const [w, h] of [[320, 568], [360, 640], [375, 667], [402, 874]] as const) {
    await openTour(page, w, h);
    await step(page, 0);
    await expect(page.locator('.tour-dim-text')).toHaveCount(2, { timeout: 60_000 });
    await tidy(page, `the plan at ${w}`);
    await allRooms(page, `the plan at ${w}`);
    // The plan's room names lie on the plan, under the words and over the list.
    expect(onEachOther(await boxes(page, ['.tour-hud-slot', '.tour-room-label', '.tour-side'])).filter((s) => s.includes('room-label') && /hud-slot|tour-side/.test(s)), `names at ${w}`).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/small-tour-plan-${w}.png` });
    for (const n of [1, 3, 8]) {
      await step(page, n);
      await tidy(page, `step ${n} at ${w}`);
      await page.screenshot({ path: `${SHOTS}/small-tour-${n}-${w}.png` });
    }
  }
});

test('the tour on a small phone on its side (568 x 320, 844 x 390): words, home and card side by side', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-17', 'a phone’s own sizes');
  test.setTimeout(180_000);
  for (const [w, h] of [[568, 320], [844, 390]] as const) {
    await openTour(page, w, h);
    await step(page, 0);
    await tidy(page, `the plan at ${w}`);
    await allRooms(page, `the plan at ${w}`);
    await page.screenshot({ path: `${SHOTS}/small-tour-plan-${w}.png` });
    for (const n of [1, 8]) {
      await step(page, n);
      const [words] = await boxes(page, ['.tour-hud']), [card] = await boxes(page, ['.tour-side']);
      expect(card!.l - words!.r, `the home between the words and the card at ${w}`).toBeGreaterThanOrEqual(w / 4);
      expect(onEachOther(await boxes(page, ['.tour-hud', '.tour-side', '.tour-marks', '.tour-buttons .tour-btn', '.tour-top .tour-btn'])), `step ${n} at ${w}`).toEqual([]);
      expect(await badKeys(page, '.tour-buttons button, .tour-top button, .tour-end button'), `step ${n} at ${w}`).toEqual([]);
      expect(await spilt(page), `nothing ends past the card or its column, step ${n} at ${w}`).toBeLessThanOrEqual(1);
      expect(await page.locator('.tour-side').evaluate((e) => e.scrollHeight - e.clientHeight), `the whole card shows, step ${n} at ${w}`).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `${SHOTS}/small-tour-${n}-${w}.png` });
    }
  }
});

test('the tour on a phone on its side with letters twice as large: no words over words, and all of it can be reached', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-17', 'a phone’s own sizes');
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    const put = () => { const s = document.createElement('style'); s.textContent = ':root { font-size: 32px !important; }'; document.head.append(s); };
    if (document.head) put(); else document.addEventListener('DOMContentLoaded', put);
  });
  for (const [w, h] of [[568, 320], [844, 390]] as const) {
    await openTour(page, w, h);
    for (const n of [0, 1, 6, 8]) {
      await step(page, n);
      const at = `step ${n} at ${w} x ${h}`;
      // The plan's own labels count too: they would lie under the words.
      const all = [...TOUR.filter((s) => s !== '.tour-side'), '.tour-eyebrow', '.tour-side', '.tour-room-label', '.tour-dim-text'];
      await expect.poll(async () => onEachOther(await boxes(page, all, true)), { message: at }).toEqual([]);
      expect(onEachOther(await boxes(page, CARD, true)), `inside the card, ${at}`).toEqual([]);
      const wrapped = (els: Element[]) => els.filter((e) => e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).fontSize) * 1.9).map((e) => e.textContent);
      expect(await page.locator('.tour-walls-head > span').evaluateAll(wrapped), `“Walls up” and its number keep their lines, ${at}`).toEqual([]);
      expect(await page.locator('.tour-hud-slot, .tour-side').evaluateAll((els) => els.map((e) => e.scrollWidth - e.clientWidth)), `neither half is cut at its side, ${at}`).toEqual([0, 0]);
      await page.screenshot({ path: `${SHOTS}/small-tour-large-${n}-${w}.png` });
      // What does not fit is a scroll away, in each half on its own.
      for (const part of await page.locator('.tour-hud .stat, .tour-card .tour-stats .stat, .tour-legend-row, .tour-end .btn').all()) {
        // Its own half is scrolled, as a finger would: nothing round it moves. Again if the card still grows.
        await expect(async () => {
          await part.evaluate((e) => {
            let by = e.parentElement!;
            while (!/auto|scroll/.test(getComputedStyle(by).overflowY)) by = by.parentElement!;
            const own = e.getBoundingClientRect(), all = by.getBoundingClientRect();
            by.scrollTop += own.top < all.top ? own.top - all.top - 1 : Math.max(0, own.bottom - all.bottom + 1);
          });
          await expect(part).toBeInViewport({ ratio: 0.99, timeout: 500 });
        }, `${await part.textContent()}, ${at}`).toPass({ timeout: 15_000 });
      }
      expect(await badKeys(page, '.tour-buttons button, .tour-top button'), at).toEqual([]);
    }
    expect(await badKeys(page, '.tour-end button'), `the last two keys, at ${w} x ${h}`).toEqual([]);
  }
});

test('the tour in a short wide window (1280 x 600): the card stands beside the home, not on it', async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'sets its own size');
  await openTour(page, 1280, 600);
  for (const n of [0, 1, 8]) {
    await step(page, n);
    await tidy(page, `step ${n}`);
    const [words] = await boxes(page, ['.tour-hud']), [card] = await boxes(page, ['.tour-side']);
    expect(card!.l - words!.r, 'the home between the words and the card').toBeGreaterThanOrEqual(1280 / 3);
    await page.screenshot({ path: `${SHOTS}/small-tour-${n}-1280.png` });
  }
});

// ---------- walking: the line about scenes, the settings card ----------

/** Stands in the living room, linked to no Hue room, with the dot on the reading lamp, so the lamp's key shows. */
async function walkUnlinked(page: Page) {
  await page.goto('/?demo=1');
  await homeUp(page);
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
  await page.evaluate(() => window.__lumenStore!.linkRoom('living', 'no-such-hue-room'));
  await page.evaluate(() => window.__lumen!.house!.walk('living', undefined, 'touch'));
  await expect(page.locator('.walk-room')).toContainText('Living room');
  await page.evaluate(() => {
    const h = window.__lumen!.house!, p: [number, number] = [-3, -0.1], q = [-0.9, -0.1];
    let yaw = Math.atan2(p[0] - q[0]!, p[1] - q[1]!);
    for (let i = 0; i < 12; i++) {
      h.placeForTests(p, yaw, -0.07);
      const { eye, toe } = h.walkFigure!;
      yaw = Math.atan2(eye[0] - q[0]!, eye[2] - q[1]!) - toe;
    }
    h.placeForTests(p, yaw, -0.07);
  });
  await expect(page.locator('.walk-hand')).toBeVisible({ timeout: 30_000 });
}

const WALK = ['.scenebar-wrap > .scope-note', '.walk-stick', '.walk-stick-say', '.walk-aim', '.walk-hand', '.scenebar', '.topbar > :not(.spacer):not(.views)', '.walk-set', '.walk-scenes'];

test('walking on a short window: the line about scenes lies on no control', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the stick and the lamp’s key are a touch screen’s');
  test.setTimeout(180_000);
  for (const [w, h] of [[844, 390], [568, 320], [320, 568], [768, 1024]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await walkUnlinked(page);
    const note = page.locator('.scenebar-wrap > .scope-note');
    // It waits for the walking tip to go. The scenes are opened after that, with the picture at rest: the stick goes up
    // over the line, and the lamp's name has to make way for it though nothing else moves.
    await expect(page.locator('.walk-hint')).toHaveCount(0, { timeout: 30_000 });
    if (w < 480) await page.locator('.walk-scenes[aria-expanded="false"]').click();
    await expect(note).toBeVisible();
    if (w < 480) {
      await expect(page.locator('.stage')).toHaveAttribute('style', /--note-h/); // the stick has gone up
      await page.waitForTimeout(500);
      // Looked at once, not polled: the lamp's name must not lie under the stick until something else redraws it.
      expect(onEachOther(await boxes(page, ['.walk-aim', '.walk-stick', '.walk-stick-say', '.walk-hand'])), `at once, ${w} x ${h}`).toEqual([]);
    }
    await expect.poll(async () => onEachOther(await boxes(page, WALK)), { message: `at ${w} x ${h}` }).toEqual([]);
    expect(await badKeys(page, '.walk-hand, .topbar button'), `at ${w} x ${h}`).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/small-walk-note-${w}.png` });
  }
});

test('walking in a narrow window with a mouse: the line about scenes lies on neither the small map nor a key', async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'sets its own size');
  await page.setViewportSize({ width: 420, height: 760 });
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
  await page.evaluate(() => window.__lumenStore!.linkRoom('living', 'no-such-hue-room'));
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect(page.locator('.walk-room')).toContainText('Living room');
  await expect(page.locator('.walk-hint')).toHaveCount(0, { timeout: 30_000 });
  await page.locator('.walk-scenes[aria-expanded="false"]').click();
  await expect(page.locator('.scenebar-wrap > .scope-note')).toBeVisible();
  await expect(page.locator('.walk-map')).toBeVisible();
  await expect.poll(async () => onEachOther(await boxes(page, ['.scenebar-wrap > .scope-note', '.walk-map', '.scenebar', '.walk-scenes', '.walk-set', '.topbar > :not(.spacer):not(.views)']))).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/small-walk-note-mouse.png` });
});

test('walking in a low window with a mouse: every row of the settings card can be reached', async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'sets its own size');
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect(page.locator('.walk-room')).toContainText('Living room');
  await page.getByRole('button', { name: 'More: walk settings' }).click();
  const card = page.getByRole('dialog', { name: 'Walk settings' });
  await expect(card).toBeVisible();
  // The card fades in, and boxes() leaves out what is still fully faded: measured once it is there.
  await expect.poll(async () => (await boxes(page, ['.walk-settings'])).length).toBe(1);
  const [box] = await boxes(page, ['.walk-settings']);
  expect(box!.t, 'the card starts inside the window').toBeGreaterThanOrEqual(0);
  expect(box!.b, 'and ends inside it').toBeLessThanOrEqual(320.5);
  for (const row of await card.locator('.walk-row, .rp-close').all()) {
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport({ ratio: 1 });
  }
});

test('walking in the lowest window with a mouse: the lamp’s name lies on no key, and All off shows whole', async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'sets its own size');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto('/?demo=1');
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await settled(page);
  await page.evaluate(() => window.__lumen!.house!.walk('living'));
  await expect(page.locator('.walk-room')).toContainText('Living room');
  await expect(page.locator('.walk-hint')).toHaveCount(0, { timeout: 30_000 });
  const off = page.locator('.scene-chip', { hasText: 'All off' });
  await expect.poll(async () => {
    const [chip] = await boxes(page, ['.scene-chip:has(.photo-off)'], true);
    return chip ? chip.r - chip.l - (await off.evaluate((e) => e.getBoundingClientRect().width)) : -99;
  }, { message: 'All off is whole before the row is scrolled' }).toBeGreaterThanOrEqual(-0.5);
  // Looking down the room at the strip by the TV: its name used to stand on the time of day.
  for (const pitch of [-0.5, -0.07]) {
    await page.evaluate((pitch) => {
      const h = window.__lumen!.house!, q: [number, number] = [-5.07, -1], p: [number, number] = [q[0], q[1] - 1.2];
      let yaw = Math.atan2(p[0] - q[0], p[1] - q[1]);
      for (let i = 0; i < 8; i++) {
        h.placeForTests(p, yaw, pitch);
        const { eye, toe } = h.walkFigure!;
        yaw = Math.atan2(eye[0] - q[0], eye[2] - q[1]) - toe;
      }
      h.placeForTests(p, yaw, pitch);
    }, pitch);
    await expect(page.locator('.walk-aim[data-beside]')).toContainText('TV', { timeout: 30_000 });
    await expect.poll(async () => onEachOther(await boxes(page, ['.walk-aim', '.walk-set', '.topbar > :not(.spacer):not(.views)', '.scenebar', '.scenebar-wrap > .scene-for'])).filter((s) => s.startsWith('.walk-aim')), { message: `pitch ${pitch}` }).toEqual([]);
    await page.screenshot({ path: `${SHOTS}/small-walk-aim-mouse${pitch}.png` });
  }
  // With no place beside its lamp it stands where the styles put it: over the dot, off the scenes.
  await page.locator('.walk-aim').evaluate((e: HTMLElement) => { delete e.dataset.beside; e.style.translate = ''; });
  expect(onEachOther(await boxes(page, ['.walk-aim', '.walk-dot', '.walk-set', '.topbar > :not(.spacer):not(.views)', '.scenebar', '.scenebar-wrap > .scene-for'])).filter((s) => s.startsWith('.walk-aim'))).toEqual([]);
});

// ---------- outside: the home's sign and the sun's line ----------

async function outside(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto('/?demo=1');
  await expect(page.locator('.building-home')).toBeVisible({ timeout: 60_000 });
  await page.waitForFunction(() => !window.__lumen!.house!.drawing, undefined, { timeout: 30_000 });
}

/** The sign stands clear of the sun's line and of every key over the picture. A phone held upright has the line under More. */
async function signClear(page: Page, width: number, height: number) {
  await outside(page, width, height);
  const calm = width < 480, sign = '.building-home .room-tag-pill';
  if (calm) {
    await expect(page.locator('.calm-bar')).toBeVisible();
    await expect(page.locator('.sky-chip')).toHaveCount(0);
    expect(await badKeys(page, '.calm-bar button, .topbar button'), `at ${width} x ${height}`).toEqual([]);
  } else await expect(page.locator('.sky-chip')).toBeVisible();
  const others = calm ? [sign, '.topbar button', '.calm-bar'] : [sign, '.sky-chip', '.topbar button', '.scenebar'];
  await expect.poll(async () => onEachOther(await boxes(page, others)), { message: `at ${width} x ${height}` }).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/small-outside-${width}x${height}.png` });
}

test('outside on small and short screens, the sign “Your home” never touches the sun’s line or a key', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-17' && info.project.name !== 'macbook-14', 'sets its own sizes');
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem('lumen.startView', 'building'));
  const sizes = isPhone(info) ? [[320, 568], [375, 667], [568, 320], [844, 390]] : [[1280, 600], [1024, 500]];
  for (const [w, h] of sizes) await signClear(page, w!, h!);
});
