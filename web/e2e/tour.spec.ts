/**
 * The home tour screen in a real browser, in demo mode (docs/TOUR.md "Controls", "Demo and tests", drawing UI-TOUR-001):
 * it opens from the Tour button and from /tour?demo=1, steps with keys, buttons, the legend and a swipe, leaves with
 * Esc or Close back to Home with the camera as it was and the keyboard on the Tour button, cuts at once with Reduce
 * motion, draws 0 frames while a step is read, keeps every target at least 48 px, and shows the demo's real numbers
 * (worked out here by lib/tour.ts from the store's own layout and lamps). Screenshots go to web/review.
 */
import { expect, test, type Page } from './test';
import { drawnAtRest, isPhone, SHOTS, viewKey } from './helpers';
import type { HomeLayout, HomeState } from '../../shared/contract';
import { tourFacts } from '../src/lib/tour';
import { stepView } from '../src/lib/tour-play';

// No console errors anywhere in the tour (an SVG attribute fed NaN logs one per element).
const errors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const list: string[] = [];
  errors.set(page, list);
  page.on('console', (m) => { if (m.type() === 'error') list.push(m.text()); });
  page.on('pageerror', (e) => list.push(String(e)));
});
test.afterEach(({ page }) => {
  expect(errors.get(page) ?? []).toEqual([]);
});

/** On a phone held upright it is in the list under More. */
const tourButton = (page: Page) => viewKey(page, 'Take a tour of your home');
/** Where the keyboard comes back to after the tour. */
const wayIn = (page: Page) => page.locator('.tour-chip, .more-key');
const hud = (page: Page) => page.locator('.tour-hud');
const counter = (page: Page) => page.locator('.tour-counter');

async function openHome(page: Page) {
  await page.goto('/?demo=1');
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await page.waitForFunction(() => (window.__lumen?.frames() ?? 0) > 0 && !window.__lumen!.house!.drawing);
}

/** The step's words are in and the engine has stopped drawing. */
async function still(page: Page) {
  await expect(hud(page)).toHaveAttribute('data-vis', 'in', { timeout: 30_000 });
  await page.waitForFunction(() => !window.__lumen!.house!.drawing, undefined, { timeout: 30_000 });
}

/**
 * Autoplay stays put while the test reads (Pause), so a slow software-WebGL runner never races the clock. A runner
 * that slow can let the plan's 3.5 s go by before Pause lands (CI's big screens did), so Home then goes back to the
 * plan; already on it, Home changes nothing.
 */
async function pause(page: Page) {
  const b = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(b.or(page.getByRole('button', { name: 'Play', exact: true }))).toBeVisible({ timeout: 30_000 });
  if (await b.isVisible()) await b.click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(counter(page)).toHaveText(/^plan$/i, { timeout: 30_000 });
}

/** The numbers each step should show, from the page's own layout and lamps. */
async function expected(page: Page, n: number) {
  const { layout, home, pending } = await page.evaluate(() => {
    const s = window.__lumenStore!.get();
    return { layout: s.layout as HomeLayout, home: s.home as HomeState | null, pending: s.pending };
  });
  return stepView(tourFacts(layout, home, { now: new Date(), pending }), n)!;
}

async function expectStep(page: Page, n: number) {
  const v = await expected(page, n);
  await expect(hud(page).locator('.tour-title')).toHaveText(v.title, { timeout: 30_000 });
  await expect(hud(page).locator('.numeral')).toHaveText(v.numeral);
  await still(page);
  for (const r of v.rows) await expect(hud(page).locator('.stat', { hasText: r.label }).locator('.stat-value')).toHaveText(r.value);
  if (v.kind === 'room') {
    const card = page.locator('.tour-card');
    await expect(card.locator('.card-title')).toHaveText(v.card.title);
    await expect(card.locator('.metric')).toHaveText(v.card.big.text + v.card.big.unit);
    await expect(card.locator('.tour-caption')).toHaveText(v.card.caption);
  }
  if (v.kind === 'whole') await expect(page.locator('.tour-card .metric')).toHaveText(`${v.home.big.text}/ ${v.home.of}`);
  return v;
}

/** Room tags sit where the camera puts them: the same places mean the same camera. */
const tagPlaces = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.overlay .room-tag')].map((e) => e.style.transform));

test('opens from the Tour button, shows the plan with real numbers, and Esc gives Home back as it was', async ({ page }, info) => {
  await openHome(page);
  await page.waitForTimeout(300);
  const before = await tagPlaces(page);
  await (await tourButton(page)).click();
  await expect(page).toHaveURL(/\/tour$/);
  // The tour fills the window: the sidebar, the tab bar, the top bar and the scene bar step aside.
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.tabbar')).toBeHidden();
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toHaveCount(0);
  await pause(page);
  const plan = await expectStep(page, 0);
  await expect(counter(page)).toHaveText('Plan');
  // The legend: one row per room, each a button to its step; the dimension lines in metres.
  if (plan.kind === 'plan') {
    await expect(page.locator('.tour-legend-row')).toHaveCount(plan.legend.length);
    for (const row of plan.legend) await expect(page.getByRole('button', { name: `Go to ${row.name}, ${row.area}` })).toBeVisible();
  }
  await expect(page.locator('.tour-dim-text')).toHaveText(['10.40 m', '7.60 m']);
  // A true scale line: the ground grid's 1 m squares (no made-up "1 : 100").
  await expect(hud(page).locator('.tour-caps')).toHaveText(/one square · 1 m/i);
  // Room labels sit inside their rooms and never on top of each other (the L-shaped Hallway's is in the Hallway).
  if (!isPhone(info)) await expect(page.locator('.tour-room-label')).toHaveCount(7);
  const labels = await page.locator('.tour-room-label').evaluateAll((els) => els.map((e) => {
    const r = e.getBoundingClientRect();
    // A small room on a phone shows its area alone, so it stays inside its walls (lib/tour.ts placeLabel).
    return { name: (e.querySelector('.tour-room-name') ?? e).textContent, l: r.left, r: r.right, t: r.top, b: r.bottom };
  }));
  expect(labels.length).toBeGreaterThanOrEqual(5);
  for (const a of labels) for (const b of labels) {
    if (a === b) continue;
    expect(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, `${a.name} overlaps ${b.name}`).toBe(true);
  }
  await page.screenshot({ path: `${SHOTS}/tour-plan-${info.project.name}.png` });

  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.tour')).toHaveCount(0);
  await expect(wayIn(page)).toBeFocused();
  await page.waitForFunction(() => !window.__lumen!.house!.drawing);
  await page.waitForTimeout(300);
  expect(await tagPlaces(page)).toEqual(before);
  expect(await page.evaluate(() => window.__lumen!.house!.tour.running)).toBe(false);
});

test('/tour?demo=1 opens straight in; keys step through it and read 0 frames while still', async ({ page }, info) => {
  await page.goto('/tour?demo=1');
  await pause(page);
  await expectStep(page, 0);
  // Next on the plan raises the walls first, in the same step.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.tour-walls .stat-value')).toHaveText('100 %', { timeout: 30_000 });
  await expect(counter(page)).toHaveText('Plan');
  await page.locator('body').focus();
  await page.keyboard.press('ArrowRight');
  await expect(counter(page)).toHaveText('Step 01 / 08');
  const living = await expectStep(page, 1);
  expect(living.title).toBe('Living room');
  await expect(page.locator('.tour-card .bracket, .tour-card.bracket')).toHaveAttribute('data-bracket', 'on');
  // Reading a step costs nothing.
  expect(await drawnAtRest(page, 1500)).toBe(0);
  await page.screenshot({ path: `${SHOTS}/tour-room-${info.project.name}.png` });

  await page.keyboard.press('3');
  await expect(counter(page)).toHaveText('Step 03 / 08');
  await expectStep(page, 3);
  await page.screenshot({ path: `${SHOTS}/tour-room-3-${info.project.name}.png` });
  await page.keyboard.press('ArrowLeft');
  await expectStep(page, 2);
  await page.keyboard.press('End');
  await expect(counter(page)).toHaveText('Step 08 / 08');
  await expectStep(page, 8);
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible();
  // The last step: Next says the tour has ended, and does nothing.
  const end = page.getByRole('button', { name: 'End of the tour' });
  await expect(end).toBeDisabled();
  await expect(end).toHaveAttribute('title', 'End of the tour (→)');
  await page.screenshot({ path: `${SHOTS}/tour-whole-${info.project.name}.png` });
  await page.keyboard.press('Home');
  await expect(counter(page)).toHaveText('Plan');
  await expectStep(page, 0);
  // The screen reader hears one line per step.
  await expect(page.locator('.tour [aria-live="polite"]')).toHaveText(/^Floor plan, 7 rooms, 79\.0 square metres$/);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/$/);
});

test('buttons, the legend and a swipe; Pause and Play; Done leaves', async ({ page }) => {
  await page.goto('/tour?demo=1');
  await pause(page);
  await still(page);
  // On the flat plan, Next raises the walls, and says so.
  await expect(page.getByRole('button', { name: 'Raise the walls' })).toHaveAttribute('title', 'Raise the walls (→)');
  await page.getByRole('button', { name: /^Go to Kitchen,/ }).click();
  await expect(counter(page)).toHaveText('Step 03 / 08');
  await expectStep(page, 3);
  await page.getByRole('button', { name: 'Next room' }).click();
  await expectStep(page, 4);
  await page.getByRole('button', { name: 'Previous room' }).click();
  await expectStep(page, 3);
  // A swipe on the view, more than 40 px and mostly sideways: left is next, right is previous.
  const box = (await page.locator('.tour').boundingBox())!;
  const y = box.y + box.height * 0.45;
  const swipe = async (from: number, to: number) => {
    await page.mouse.move(from, y);
    await page.mouse.down();
    await page.mouse.move((from + to) / 2, y + 4);
    await page.mouse.move(to, y + 6);
    await page.mouse.up();
  };
  const mid = box.x + box.width / 2;
  await swipe(mid + 60, mid - 60);
  await expect(counter(page)).toHaveText('Step 04 / 08');
  await expectStep(page, 4);
  await swipe(mid - 60, mid + 60);
  await expect(counter(page)).toHaveText('Step 03 / 08');
  await swipe(mid, mid + 30); // too short: nothing
  await page.waitForTimeout(300);
  await expect(counter(page)).toHaveText('Step 03 / 08');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.keyboard.press('End');
  await expectStep(page, 8);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(wayIn(page)).toBeFocused();
});

test('every target in the tour is at least 48 px', async ({ page }) => {
  await openHome(page);
  const chip = (await (await tourButton(page)).boundingBox())!;
  expect(chip.width).toBeGreaterThanOrEqual(48);
  expect(chip.height).toBeGreaterThanOrEqual(48);
  await (await tourButton(page)).click();
  await pause(page);
  for (const n of ['0', '1', '8']) {
    await page.keyboard.press(n);
    await still(page);
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.tour button')]
      .map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent, r: b.getBoundingClientRect() }))
      .filter((b) => b.r.width > 0 && (b.r.width < 48 || b.r.height < 48))
      .map((b) => `${b.name} ${b.r.width}×${b.r.height}`));
    expect(small).toEqual([]);
  }
});

test('Reduce motion: every step is an instant cut, nothing counts, no wash', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/tour?demo=1');
  await pause(page);
  await expectStep(page, 0);
  await page.waitForFunction(() => !window.__lumen!.house!.drawing);
  // Without Reduce motion, Next on the plan raises the walls; with it the next room comes at once.
  const f0 = await page.evaluate(() => window.__lumen!.frames());
  await page.locator('body').focus();
  await page.keyboard.press('ArrowRight');
  await expect(counter(page)).toHaveText('Step 01 / 08');
  const v = await expectStep(page, 1);
  expect(await page.evaluate(() => window.__lumen!.frames()) - f0).toBeLessThanOrEqual(3);
  await expect(page.locator('.tour-flight')).toHaveCount(0);
  if (v.kind === 'room') await expect(page.locator('.tour-card .metric')).toHaveText(v.card.big.text + v.card.big.unit);
  const f1 = await page.evaluate(() => window.__lumen!.frames());
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => window.__lumen!.frames())).toBe(f1);
});

test('round the blueprint drawing there is only the navy: the building stays away, without a graphics card too', async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'one computer is enough; headless Chromium has no graphics card');
  await page.goto('/tour?demo=1');
  await pause(page);
  await still(page);
  // A strip under the words, where nothing but the backdrop is drawn: the building's walls and ground are light.
  const light = async () => {
    const shot = (await page.screenshot({ clip: { x: 0, y: 760, width: 260, height: 180 } })).toString('base64');
    return page.evaluate(async (data) => {
      const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const g = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
      return sum / (px.length / 4);
    }, shot);
  };
  // The photo from above is made after the first picture: give it its time, then look.
  await page.waitForTimeout(3_000);
  await still(page);
  expect(await light(), 'how light the backdrop is, of 255').toBeLessThan(50);
});
