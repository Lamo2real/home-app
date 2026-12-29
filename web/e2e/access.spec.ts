/**
 * Lumen for weaker eyes, the keyboard and a screen reader (docs/LOOK.md "Larger letters, high contrast"): letters twice
 * as large lie over nothing, Windows' high contrast mode shows what is chosen, the offline note gets out of the way,
 * every page says its name, and the tour can be read in a low window.
 */
import { expect, test, type Locator, type Page, type TestInfo } from './test';
import { goTo, isPhone, openPlan, settled, signedIn, storeReady } from './helpers';

const box = async (l: Locator) => { const b = (await l.boundingBox())!; return { l: b.x, t: b.y, r: b.x + b.width, b: b.y + b.height }; };
type Box = Awaited<ReturnType<typeof box>>;
const apart = (a: Box, b: Box) => a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.t + 1 || b.b <= a.t + 1;

/** Letters twice the usual size, as set in the browser. */
const twice = (page: Page) => page.addInitScript(() => {
  const put = () => { const s = document.createElement('style'); s.textContent = 'html:root { font-size: 200% !important; }'; document.head.append(s); };
  if (document.head) put(); else document.addEventListener('DOMContentLoaded', put);
});

/** A room with four lamps, open over the home once the home is drawn. */
const living = async (page: Page) => {
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0);
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await expect(page.locator('.room-view .light-row')).toHaveCount(4, { timeout: 30_000 });
};

/** The demo's home, told it is a real one: a real home is what the note is for. No lamp is ever asked. */
const real = (page: Page) => page.evaluate(() => (window.__lumenStore as unknown as { set(p: object): void }).set({ mode: 'hue' }));

test('no internet: said in full, then one small word that catches no press; on the Plan below its tools; never in the demo', async ({ page, context }) => {
  await openPlan(page);
  await context.setOffline(true);
  await page.waitForFunction(() => !window.__lumenStore!.get().online);
  const note = page.locator('.toast.offline');
  await expect(note).toHaveCount(0); // the demo's lamps are pretend: they still obey
  await real(page);
  await expect(note).toHaveText("You're offline. Lights will update when you're back.");
  const full = await box(note);
  expect(full.t).toBeGreaterThanOrEqual((await box(page.locator('.plan-toolbar'))).b);
  await expect(note).toHaveText('Offline', { timeout: 20_000 });
  const small = await box(note);
  expect(small.r - small.l).toBeLessThan(140);
  expect(small.b - small.t).toBeLessThan(40);
  expect(await note.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('none');
  // A lamp that could not be asked: the whole sentence again.
  await page.evaluate(() => (window.__lumenStore as unknown as { set(p: object): void }).set({ failed: { a: 'offline' } }));
  await expect(note).toHaveText(/^You're offline/);
  await context.setOffline(false);
  await expect(note).toHaveCount(0);
});

test('every page says its name, and Home has a main heading', async ({ page }, info) => {
  await page.goto('/?demo=1');
  await storeReady(page);
  await expect(page).toHaveTitle('Home, Lumen');
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toHaveCount(1);
  for (const name of ['Rooms', 'Plan', 'Scenes', 'Clock', 'Settings'] as const) {
    await goTo(page, name, isPhone(info));
    await expect(page).toHaveTitle(`${name}, Lumen`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  }
  for (const [path, title] of [['/settings/lights', 'My lights, Lumen'], ['/get-app', 'Get the app, Lumen'], ['/tour', 'Tour of your home, Lumen']] as const) {
    await page.goto(`${path}?demo=1`);
    await expect(page).toHaveTitle(title);
  }
});

test('the keyboard coming to the Plan drawing shows where it is; a press does not', async ({ page, browserName }) => {
  await openPlan(page);
  const svg = page.locator('.plan-svg');
  const ring = () => svg.evaluate((e) => getComputedStyle(e).outlineStyle);
  // Safari's Tab goes to fields only, unless its owner says otherwise.
  if (browserName === 'webkit') await svg.evaluate((e) => (e as SVGSVGElement).focus());
  else for (let i = 0; i < 40 && !(await svg.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(svg).toBeFocused();
  expect(await ring()).toBe('solid');
  const b = await box(svg);
  await page.mouse.click(b.l + 12, (b.t + b.b) / 2);
  await expect(svg).toHaveAttribute('data-kbd', 'false');
  expect(await ring()).toBe('none');
});

test('letters twice as large: no name over another, every switch in the side, five words in the phone’s bar', async ({ page }, info) => {
  await twice(page);
  await page.goto('/?demo=1');
  await storeReady(page);
  expect(await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))).toBeGreaterThanOrEqual(32);
  /** Lines of words, from top to bottom: none starts before the one above it has ended. */
  const lines = (list: string, words: string) => page.locator(list).evaluate((el, sel) => [...el.querySelectorAll(sel)].map((e) => { const r = e.getBoundingClientRect(); return [r.top, r.bottom]; }), words);
  const stacked = (all: number[][]) => { expect(all.length).toBeGreaterThan(3); all.slice(1).forEach(([top], i) => expect(top!, `line ${i + 1}`).toBeGreaterThanOrEqual(all[i]![1]! - 1)); };
  if (isPhone(info)) {
    const words = await page.locator('.tab').evaluateAll((els) => els.map((e) => { const r = document.createRange(); r.selectNodeContents(e); const t = e.getBoundingClientRect(), w = [...r.getClientRects()]; return { over: Math.max(...w.map((x) => x.right)) - t.right, under: t.left - Math.min(...w.map((x) => x.left)), size: parseFloat(getComputedStyle(e).fontSize) }; }));
    for (const w of words) { expect(w.over).toBeLessThanOrEqual(0); expect(w.under).toBeLessThanOrEqual(0); expect(w.size).toBeGreaterThan(13); }
  } else {
    stacked(await lines('.side-list', '.side-room-name, .side-room-meta'));
    const side = await box(page.locator('.sidebar'));
    for (const s of await page.locator('.side-list .switch').all()) expect((await box(s)).r).toBeLessThanOrEqual(side.r);
  }
  // A room with four lamps, open beside or over the home.
  await living(page);
  stacked(await lines('.room-view .light-rows', '.light-row-name, .light-row-meta'));
});

test('high contrast mode: the chosen page, tool and scene stand out, and plates are solid', async ({ page, browserName }, info) => {
  test.skip(browserName === 'webkit', 'Safari has no high contrast mode');
  await page.emulateMedia({ forcedColors: 'active' });
  await openPlan(page);
  /** The system's own colour for a name, and what an element has. */
  const system = (name: string) => page.evaluate((n) => { const e = document.createElement('i'); e.style.cssText = `background: ${n}; forced-color-adjust: none`; document.body.append(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c; }, name);
  const back = (l: Locator) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
  const [chosen, words, plate] = [await system('Highlight'), await system('HighlightText'), await system('Canvas')];
  const page1 = page.locator(isPhone(info) ? '.tab[aria-current]' : '.nav-item[aria-current]');
  expect(await back(page1)).toBe(chosen);
  expect(await page1.evaluate((e) => getComputedStyle(e).color)).toBe(words);
  expect(await back(page.locator('.plan-tool[aria-pressed="true"]').first())).toBe(chosen);
  expect(await back(page.locator('.plan-tools .plan-tool[aria-pressed="false"]').first())).not.toBe(chosen);
  await goTo(page, 'Scenes', isPhone(info));
  expect(await back(page.locator('.chip[aria-pressed="true"]').first())).toBe(chosen);
  await goTo(page, 'Home', isPhone(info));
  await living(page);
  for (const what of ['.scenebar', '.room-view']) expect(await back(page.locator(what).first()), what).toBe(plate);
  expect(await back(page.locator('.tod-pill'))).not.toMatch(/, 0\)$/);
  // The slider keeps its own colours, so that it can draw its line (parts.css).
  expect(await page.locator('.room-view .slider').first().evaluate((e) => getComputedStyle(e).getPropertyValue('forced-color-adjust'))).toBe('none');
});

/** Sizes a test sets itself need one project: the phone's for a phone's size, one computer for the rest. */
const onPhone = (info: TestInfo) => test.skip(!isPhone(info), 'a phone’s size');
const onComputer = (info: TestInfo) => test.skip(info.project.name !== 'macbook-14', 'sets its own sizes');

/** Whether every letter of an element's words is inside it, and inside the window. */
const whole = (l: Locator) => l.evaluate((e) => {
  const b = e.getBoundingClientRect(), r = document.createRange();
  r.selectNodeContents(e);
  return [...r.getClientRects()].every((w) => w.left >= b.left - 0.5 && w.right <= b.right + 0.5 && w.top >= b.top - 1.5 && w.bottom <= b.bottom + 1.5
    && w.right <= innerWidth && w.bottom <= innerHeight) && e.scrollWidth <= e.clientWidth + 1;
});

/** The part of an element that is painted: what a box that scrolls or clips round it lets through. */
const seenBox = (l: Locator): Promise<Box> => l.evaluate((e) => {
  let { left: l, top: t, right: r, bottom: b } = e.getBoundingClientRect();
  for (let p = e.parentElement; p; p = p.parentElement) {
    if (getComputedStyle(p).overflowY === 'visible') continue;
    const c = p.getBoundingClientRect();
    l = Math.max(l, c.left); t = Math.max(t, c.top); r = Math.min(r, c.right); b = Math.min(b, c.bottom);
  }
  return { l, t, r, b };
});

/** What stands past the window's side, or makes the page move sideways. */
const past = (page: Page, sel: string) => page.locator(sel).evaluateAll((els) => els.flatMap((e) => {
  const r = e.getBoundingClientRect();
  return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5) ? [`${e.className} ${Math.round(r.left)}..${Math.round(r.right)}`] : [];
}));

test('letters twice as large on a tablet held upright: Rooms and Settings stay inside the window', async ({ page }, info) => {
  onComputer(info);
  await twice(page);
  for (const [width, height] of [[768, 1024], [820, 1180]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/rooms?demo=1');
    await storeReady(page);
    await expect(page.locator('.room-panel').first()).toBeVisible();
    expect(await past(page, '.room-panel, .room-panel .switch, .room-panel .slider, .light-row-name'), `Rooms at ${width}`).toEqual([]);
    expect(await page.locator('.page').evaluate((e) => e.scrollWidth - e.clientWidth), `Rooms at ${width} moves sideways`).toBeLessThanOrEqual(0);
    // A room's name is whole on its line, not a few letters under one another.
    expect(await page.locator('.room-panel-name').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(e).lineHeight) * e.textContent!.split(' ').length).map((e) => e.textContent)), `names at ${width}`).toEqual([]);
    // One at a time on an upright tablet (docs/LOOK.md "Settings"): the list, then a screen.
    for (const [path, shown] of [['/settings', '.set-list'], ['/settings/lights', '.set-screen']] as const) {
      await page.goto(`${path}?demo=1`);
      await storeReady(page);
      await expect(page.locator(shown)).toBeVisible();
      expect(await past(page, '.set-list, .set-screen, .set-screen *'), `${path} at ${width}`).toEqual([]);
      expect(await page.locator('.page').evaluate((e) => e.scrollWidth - e.clientWidth), `${path} at ${width} moves sideways`).toBeLessThanOrEqual(0);
    }
    expect((await box(page.locator('.set-screen'))).r - (await box(page.locator('.set-screen'))).l, `the screen's column at ${width}`).toBeGreaterThan(280);
  }
});

test('letters twice as large in a small computer window: how Lumen is connected lies under no key', async ({ page }, info) => {
  onComputer(info);
  await twice(page);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/?demo=1');
  await storeReady(page);
  const foot = await box(page.locator('.side-foot'));
  expect(foot.b).toBeLessThanOrEqual(768);
  expect(await whole(page.locator('.side-foot'))).toBe(true);
  expect(apart(foot, await box(page.locator('.side-getapp')))).toBe(true);
});

test('a small phone with no internet: the small word lies on no key', async ({ page, context }, info) => {
  onPhone(info);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/?demo=1');
  await storeReady(page);
  await context.setOffline(true);
  await page.waitForFunction(() => !window.__lumenStore!.get().online);
  await real(page);
  const note = page.locator('.toast.offline');
  await expect(note).toHaveText('Offline', { timeout: 20_000 });
  await expect(page.locator('.sky-chip')).toBeVisible();
  const word = await box(note);
  for (const key of await page.locator('.sky-chip, .topbar .chip:visible').all()) expect(apart(word, await box(key))).toBe(true);
  // With letters twice as large the line keeps clear of the word and no more, so it is not squeezed into a column.
  await page.evaluate(() => { document.documentElement.style.setProperty('font-size', '200%', 'important'); });
  const big = await box(note);
  const clear = await page.locator('.sky-row').evaluate((e) => e.getBoundingClientRect().left + parseFloat(getComputedStyle(e).paddingLeft));
  expect(clear - big.r, 'room kept after the word').toBeGreaterThanOrEqual(0);
  expect(clear - big.r, 'room kept after the word').toBeLessThanOrEqual(20);
});

test('My lights on a tablet on its side: every room’s switch is inside the window', async ({ page }, info) => {
  onComputer(info);
  // 844×390 is a phone on its side, wide enough for the list and the screen side by side.
  for (const [width, height] of [[1024, 768], [844, 390]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/settings/lights?demo=1');
    await storeReady(page);
    await expect(page.locator('.lamps-now .switch').first()).toBeVisible();
    expect(await past(page, '.lamps-now .switch, .lamps-now-key, .lamps-now-head .btn'), `at ${width}`).toEqual([]);
    expect(await page.locator('.page').evaluate((e) => e.scrollWidth - e.clientWidth), `at ${width} moves sideways`).toBeLessThanOrEqual(0);
  }
});

test('a phone 375 wide: the key says Connect, the whole word', async ({ page }, info) => {
  onPhone(info);
  await signedIn(page, { hue: { linked: false, clientConfigured: true } });
  // 393 is the newer phones' width, where the key was cut too.
  for (const width of [375, 393]) {
    await page.setViewportSize({ width, height: 667 });
    await page.goto('/');
    await goTo(page, 'Home', true); // a new person is taken to Getting started first
    const word = page.locator('.topbar .status').getByText('Connect', { exact: true });
    await expect(word).toBeVisible();
    expect(await whole(word), `at ${width}`).toBe(true);
    const key = await box(page.locator('.topbar .status')), w = await box(word);
    expect(w.l >= key.l && w.r <= key.r, `in its key at ${width}`).toBe(true);
  }
  // Once the reminder is put away, the key at its full width still leaves one row, with the longest time of day too.
  await goTo(page, 'Settings', true);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: /Getting started/ }).click();
  await page.getByRole('button', { name: 'Hide the reminder on Home' }).click();
  await goTo(page, 'Home', true);
  await page.getByRole('button', { name: /^Time of day:/ }).click();
  await page.getByRole('option', { name: /^Afternoon/ }).click();
  for (const width of [375, 393]) {
    await page.setViewportSize({ width, height: 667 });
    // The Automatic key has a line of its own under this row (docs/DAYLIGHT.md).
    const tops = await page.locator('.topbar .chip:not(.auto-line .chip):visible').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
    expect(tops.length).toBe(3);
    expect(Math.max(...tops) - Math.min(...tops), `one row at ${width}`).toBeLessThan(8);
    expect(await whole(page.locator('.topbar .status').getByText('Connect', { exact: true })), `at ${width}`).toBe(true);
  }
});

test('letters twice as large: the Plan’s compass keeps its words on its plate', async ({ page }, info) => {
  await twice(page);
  await openPlan(page);
  const compass = page.locator('.plan-compass');
  await expect(compass).toBeVisible();
  const plate = await box(compass), words = await box(page.locator('.pc-readout'));
  expect(words.l).toBeGreaterThanOrEqual(plate.l);
  expect(words.r).toBeLessThanOrEqual(plate.r);
  expect(words.b).toBeLessThanOrEqual(plate.b);
  expect(plate.b).toBeLessThanOrEqual(page.viewportSize()!.height);
  expect(await whole(page.locator('.pc-readout')), info.project.name).toBe(true);
});

test.describe('the tour', () => {
  const plan = async (page: Page) => {
    await page.goto('/tour?demo=1');
    await page.getByRole('button', { name: 'Pause', exact: true }).click({ timeout: 30_000 });
    await page.keyboard.press('Home');
    await expect(page.locator('.tour-dim-text')).toHaveCount(2, { timeout: 30_000 });
    await page.waitForFunction(() => !window.__lumen!.house!.drawing, undefined, { timeout: 30_000 });
  };

  test('a room’s size on the plan is white on a dark plate, 13 px or more', async ({ page }) => {
    await plan(page);
    const looks = await page.locator('.tour-room-label').evaluateAll((els) => els.map((e) => ({
      plate: getComputedStyle(e).backgroundColor, words: [...e.children].map((c) => ({ size: parseFloat(getComputedStyle(c).fontSize), color: getComputedStyle(c).color })),
    })));
    expect(looks.length).toBeGreaterThan(3);
    const lum = (c: number[]) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
    for (const { plate, words } of looks) {
      const [r, g, b, a] = plate.match(/[\d.]+/g)!.map(Number);
      // Over the brightest blue the plan has.
      const under = [r!, g!, b!].map((v, i) => v * (a ?? 1) + [43, 117, 243][i]! * (1 - (a ?? 1)));
      for (const w of words) {
        expect(w.size).toBeGreaterThanOrEqual(12.99);
        expect(1.05 / (lum(under) + 0.05)).toBeGreaterThanOrEqual(4.5);
        expect(w.color).toBe('rgb(255, 255, 255)');
      }
    }
  });

  test('in a low window its words, the plan and the room list stand side by side', async ({ page }) => {
    await page.setViewportSize({ width: 756, height: 491 });
    await plan(page);
    const [words, list, keys] = [await box(page.locator('.tour-hud')), await box(page.locator('.tour-legend')), await box(page.locator('.tour-buttons'))];
    expect(apart(words, list)).toBe(true);
    expect(apart(words, keys) && apart(list, keys)).toBe(true);
    const labels = await page.locator('.tour-room-label').all();
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) { const b = await box(l); expect(apart(b, words) && apart(b, list) && apart(b, keys)).toBe(true); }
    // A room's card there: whole, beside the home.
    await page.getByRole('button', { name: /^Go to Kitchen,/ }).click();
    await expect(page.locator('.tour-card')).toHaveAttribute('data-vis', 'in', { timeout: 30_000 });
    const card = await box(page.locator('.tour-card'));
    expect(card.b).toBeLessThanOrEqual(491);
    expect(apart(card, await box(page.locator('.tour-hud')))).toBe(true);
  });

  test('its words grow with the letters, and still lie over nothing', async ({ page }) => {
    await twice(page);
    await plan(page);
    const size = (sel: string) => page.locator(sel).first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    expect(await size('.tour-legend-area')).toBeGreaterThanOrEqual(24);
    expect(await size('.tour .stat-label')).toBeGreaterThanOrEqual(20);
    const [words, list, keys] = [await box(page.locator('.tour-hud')), await box(page.locator('.tour-legend')), await box(page.locator('.tour-buttons'))];
    expect(apart(words, list) && apart(words, keys) && apart(list, keys)).toBe(true);
    for (const d of await page.locator('.tour-dim-text').all()) expect(apart(await box(d), list) && apart(await box(d), words)).toBe(true);
    // A room's card with its larger lines grows up, never down over the keys.
    await page.keyboard.press('3');
    await expect(page.locator('.tour-card')).toHaveAttribute('data-vis', 'in', { timeout: 30_000 });
    const lines = await page.locator('.tour-card, .tour-card .stat').all();
    for (const l of lines) expect(apart(await box(l), keys)).toBe(true);
  });

  test('letters twice as large on a small phone: the card lies over none of the words', async ({ page }, info) => {
    onPhone(info);
    await twice(page);
    await page.setViewportSize({ width: 360, height: 640 });
    await plan(page);
    for (const key of ['1', 'End'] as const) { // a room's card, and the last one with its two keys
      await page.keyboard.press(key);
      const card = page.locator('.tour-card');
      await expect(card).toHaveAttribute('data-vis', 'in', { timeout: 30_000 });
      await expect(page.locator('.tour-hud')).toHaveAttribute('data-vis', 'in');
      const [c, words, keys] = [await seenBox(card), await box(page.locator('.tour-hud')), await box(page.locator('.tour-buttons'))];
      expect(apart(c, words), `card and words, key ${key}`).toBe(true);
      expect(apart(c, keys), `card and keys, key ${key}`).toBe(true);
      for (const top of await page.locator('.tour-top > *:visible').all()) {
        for (const big of await page.locator('.tour-numeral > *').all()) expect(apart(await box(top), await box(big)), `the step and the room's number, key ${key}`).toBe(true);
      }
      // Tall enough to read, and what does not fit is reached by scrolling it.
      expect(c.b - c.t, `the card's height, key ${key}`).toBeGreaterThanOrEqual(120);
      const last = card.locator(key === 'End' ? '.tour-end' : '.tour-stats .stat').last();
      await last.scrollIntoViewIfNeeded();
      const seen = await seenBox(last), all = await box(last);
      expect(seen.b - seen.t, `its last line, key ${key}`).toBeGreaterThanOrEqual(all.b - all.t - 1);
    }
  });

  test('larger letters on a small phone on its side: the card is not cut to a strip', async ({ page }, info) => {
    onPhone(info);
    await twice(page);
    await page.setViewportSize({ width: 667, height: 375 });
    await plan(page);
    for (const key of ['1', 'End'] as const) {
      await page.keyboard.press(key);
      const card = page.locator('.tour-card');
      await expect(card).toHaveAttribute('data-vis', 'in', { timeout: 30_000 });
      const [c, close, keys] = [await seenBox(card), await box(page.locator('.tour-top')), await box(page.locator('.tour-buttons'))];
      expect(c.b - c.t, `the card's height, key ${key}`).toBeGreaterThanOrEqual(120);
      expect(apart(c, close), `card and close key, key ${key}`).toBe(true);
      expect(apart(c, keys), `card and keys, key ${key}`).toBe(true);
      const last = card.locator(key === 'End' ? '.tour-end' : '.tour-stats .stat').last();
      await last.scrollIntoViewIfNeeded();
      const seen = await seenBox(last), all = await box(last);
      expect(seen.b - seen.t, `its last line, key ${key}`).toBeGreaterThanOrEqual(all.b - all.t - 1);
    }
  });

  test('its charts’ words grow with the letters too, on a phone and an upright tablet', async ({ page }, info) => {
    await twice(page);
    if (info.project.name === 'macbook-14') await page.setViewportSize({ width: 820, height: 1180 });
    await plan(page);
    // How high a chart's words are drawn: about 1.2 times their size, so 20 px and more is twice the usual 10.
    for (const [key, words] of [['1', '.tc-bar-label, .tc-label'], ['3', '.tc-bar-label, .tc-label']] as const) {
      await page.keyboard.press(key);
      await expect(page.locator('.tour-card')).toHaveAttribute('data-vis', 'in', { timeout: 30_000 });
      const high = await page.locator(words).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
      for (const h of high) expect(h, `chart words, step ${key}`).toBeGreaterThanOrEqual(20);
      // Grown, the chart is still inside its card.
      const card = await box(page.locator('.tour-card'));
      const chart = await box(page.locator('.tour-chart'));
      expect(chart.l).toBeGreaterThanOrEqual(card.l);
      expect(chart.r).toBeLessThanOrEqual(card.r);
    }
  });
});
