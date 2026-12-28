/**
 * One lamp's panel (docs/LOOK.md "The lamp panel"): how bright, how warm, colour, blink, moving light, stripes, after a
 * power cut and help for a lamp that does not answer, each in as few presses as promised. Demo home only.
 */
import { drawnAtRest, isPhone, SHOTS, settled, stopsMoving, storeReady, watchErrors } from './helpers';
import { expect, test, type Locator, type Page } from './test';

const panel = (page: Page) => page.getByRole('dialog', { name: /controls$/ });
const key = (page: Page, name: string | RegExp) => panel(page).getByRole('button', { name, exact: typeof name === 'string' });
/** What the demo's pretend lamp says now. */
const lamp = (page: Page, id: string) => page.evaluate((x) => {
  const s = window.__lumenStore!.get();
  return { ...s.home!.lights.find((l) => l.id === x)!, waiting: !!s.pending[x] };
}, id);

/** Home with the living room open, its lamps' marks on the screen. Counting starts after this. */
async function living(page: Page) {
  await page.goto('/?demo=1');
  await storeReady(page);
  await expect(page.getByRole('button', { name: /^Time of day:/ })).toBeVisible();
  await page.evaluate(() => window.__lumenStore!.setFocusRoom('living'));
  await expect(page.getByRole('region', { name: 'Living room lights' })).toBeVisible();
  await settled(page);
}
const mark = (page: Page, name: string) => page.locator(`.hotspot[aria-label^="${name},"]`);

/** Presses, counted. */
function counter() {
  const at = { taps: 0, tap: async (l: Locator) => { at.taps++; await l.click(); } };
  return at;
}

/** Every key of the panel is at least 48 px, and nothing runs off the side. */
async function sizes(page: Page, what: string) {
  const small = await panel(page).evaluate((el) => [...el.querySelectorAll<HTMLElement>('button:not(.switch), input, [role="slider"]')]
    .filter((b) => b.checkVisibility())
    .map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent?.trim(), r: b.getBoundingClientRect() }))
    .filter((x) => x.r.height < 47.5 || x.r.width < 47.5).map((x) => `${x.name} ${x.r.width.toFixed(0)}×${x.r.height.toFixed(0)}`));
  expect(small, what).toEqual([]);
  expect(await panel(page).evaluate((el) => el.scrollWidth - el.clientWidth), `${what}: side scroll`).toBeLessThanOrEqual(0);
}

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'reduce' }); });

test('how bright is two presses from a lamp’s mark, and its colour two', async ({ page }, info) => {
  const errors = watchErrors(page);
  await living(page);
  const bright = counter();
  await bright.tap(mark(page, 'Arc lamp'));
  await bright.tap(key(page, 'Bright 70 %'));
  expect(bright.taps).toBe(2);
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).brightness).toBe(70);
  await expect(key(page, 'Bright 70 %')).toHaveAttribute('aria-pressed', 'true');
  await stopsMoving(panel(page));
  if (isPhone(info)) expect((await panel(page).boundingBox())!.height).toBeLessThan(page.viewportSize()!.height / 2);
  await sizes(page, 'the panel');
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/hue-lamp-${info.project.name}.png` });

  await key(page, 'Red').click();
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).xy).toEqual({ x: 0.68, y: 0.31 });
  await expect(key(page, 'Red')).toHaveAttribute('aria-pressed', 'true');
  await panel(page).getByRole('button', { name: 'Back to white' }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/hue-lamp-colour-${info.project.name}.png` });

  // Any colour: the wheel, by finger or arrow keys; the colour can be had again above the named ones.
  await key(page, 'Any colour').click();
  const wheel = panel(page).getByRole('slider', { name: 'Colour wheel' });
  await expect(wheel).toBeVisible();
  const box = (await wheel.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.7);
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).xy?.x).not.toBe(0.68);
  await page.screenshot({ path: `${SHOTS}/hue-lamp-wheel-${info.project.name}.png` });
  await sizes(page, 'the wheel');

  // The number window opens the number pad; a typed warmth is sent.
  await panel(page).locator('.light-value').nth(1).click();
  await expect(panel(page).getByText('How warm, exactly?')).toBeVisible();
  for (const d of '3150') await key(page, d).click();
  await stopsMoving(panel(page));
  await expect(key(page, 'Done')).toBeInViewport();
  await sizes(page, 'the number pad');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-pad-${info.project.name}.png` });
  await key(page, 'Done').click();
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).mirek).toBe(317);
  await expect(panel(page).locator('.light-value').nth(1)).toContainText('3150 K');
  // Back on the panel, the colour picked on the wheel can be had again above the named ones.
  const used = panel(page).getByRole('group', { name: 'Colours used before' });
  await expect(used.getByRole('button')).toHaveCount(1);
  await used.scrollIntoViewIfNeeded();
  await stopsMoving(panel(page));
  await sizes(page, 'used before');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-used-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test('on a phone’s Home a Colour key says the colours are there; the name and Close stay put', async ({ page }, info) => {
  const errors = watchErrors(page);
  await living(page);
  await mark(page, 'Arc lamp').click();
  await stopsMoving(panel(page));
  const colour = key(page, 'Colour');
  if (!isPhone(info)) {
    await expect(colour).toHaveCount(0); // the whole panel is on the screen: the colours speak for themselves
    return;
  }
  await expect(colour).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `${SHOTS}/hue-lamp-colour-key-${info.project.name}.png` });
  // Scrolled to the end of the panel, the name, the switch and Close are still there.
  await panel(page).evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(key(page, 'Close')).toBeInViewport({ ratio: 1 });
  await expect(panel(page).getByRole('switch', { name: 'Arc lamp' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `${SHOTS}/hue-lamp-head-stays-${info.project.name}.png` });
  await panel(page).evaluate((el) => { el.scrollTop = 0; });

  await colour.click();
  await stopsMoving(panel(page));
  await expect(key(page, 'Blue')).toBeInViewport({ ratio: 1 });
  await sizes(page, 'the colour page');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-colour-page-${info.project.name}.png` });
  await key(page, 'Red').click();
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).xy).toEqual({ x: 0.68, y: 0.31 });
  await key(page, 'Back').click();
  await expect(colour).toBeVisible();
  expect(errors).toEqual([]);
});

test('blink is two presses, moving light three, stripes four; then nothing is drawn', async ({ page }, info) => {
  const errors = watchErrors(page);
  await living(page);
  const blink = counter();
  await blink.tap(mark(page, 'Arc lamp'));
  await blink.tap(key(page, 'Blink it'));
  expect(blink.taps).toBe(2);
  await expect(panel(page).getByText('Watch the lamp: it goes bright once.')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Close' }).click();

  const moving = counter();
  await moving.tap(mark(page, 'Arc lamp'));
  await moving.tap(key(page, 'Moving light'));
  await moving.tap(key(page, 'Candle'));
  expect(moving.taps).toBe(3);
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).effect?.name).toBe('candle');
  await expect(key(page, 'Candle')).toHaveAttribute('aria-pressed', 'true');
  await stopsMoving(panel(page));
  await sizes(page, 'moving light');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-moving-${info.project.name}.png` });
  await key(page, 'None').click();
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).effect ?? null).toBeNull();
  await panel(page).getByRole('button', { name: 'Back' }).click();
  await panel(page).getByRole('button', { name: 'Close' }).click();

  const stripes = counter();
  await stripes.tap(mark(page, 'TV backlight'));
  await stripes.tap(key(page, 'Stripes'));
  await stripes.tap(panel(page).getByRole('button', { name: /^Colour 2,/ }));
  await stripes.tap(key(page, 'Green'));
  expect(stripes.taps).toBe(4);
  await expect.poll(async () => (await lamp(page, 'demo-living-tv')).gradient?.points.length).toBe(2);
  await key(page, 'One more').click();
  await expect.poll(async () => (await lamp(page, 'demo-living-tv')).gradient?.points.length).toBe(3);
  await key(page, 'Segmented').click();
  await expect.poll(async () => (await lamp(page, 'demo-living-tv')).gradient?.mode).toBe('segmented_palette');
  await stopsMoving(panel(page));
  await sizes(page, 'stripes');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-stripes-${info.project.name}.png` });
  await expect.poll(async () => (await lamp(page, 'demo-living-tv')).waiting).toBe(false);
  await settled(page, 1000);
  expect(await drawnAtRest(page, 1000)).toBe(0);
  expect(errors).toEqual([]);
});

test('after a power cut is three presses; More holds the rest, and forgetting asks first', async ({ page }, info) => {
  const errors = watchErrors(page);
  await living(page);
  const cut = counter();
  await cut.tap(mark(page, 'Arc lamp'));
  await cut.tap(key(page, 'More'));
  await cut.tap(key(page, 'Like before the cut'));
  expect(cut.taps).toBe(3);
  await expect.poll(async () => (await lamp(page, 'demo-living-arc')).powerUp?.preset).toBe('powerfail');
  await expect(panel(page).getByText('Saved.')).toBeVisible();
  await expect(panel(page).getByText('Software')).toBeVisible();
  await stopsMoving(panel(page));
  await sizes(page, 'More');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-more-${info.project.name}.png` });
  await key(page, 'Like before the cut').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/hue-lamp-power-${info.project.name}.png` });
  await key(page, 'Forget this lamp').click();
  const ask = page.getByRole('alertdialog', { name: 'Forget Arc lamp?' });
  await expect(ask).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/hue-lamp-forget-${info.project.name}.png` });
  await ask.getByRole('button', { name: 'Keep it' }).click();
  await key(page, 'Put a scene on this lamp').click();
  await sizes(page, 'scenes on the lamp');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-scenes-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test('a lamp that does not answer says what to do', async ({ page }, info) => {
  const errors = watchErrors(page);
  await living(page);
  await page.evaluate(async () => {
    const store = window.__lumenStore!;
    (store.provider as unknown as { home: { lights: { id: string; reachable: boolean }[] } }).home.lights.find((l) => l.id === 'demo-living-reading')!.reachable = false;
    await store.refresh();
    store.select({ kind: 'light', id: 'demo-living-reading' });
  });
  await expect(key(page, 'Blink it')).toBeDisabled();
  await stopsMoving(panel(page));
  await page.screenshot({ path: `${SHOTS}/hue-lamp-away-${info.project.name}.png` });
  await key(page, 'What can I do?').click();
  await expect(panel(page).getByText('Turn the wall switch on.')).toBeVisible();
  await stopsMoving(panel(page));
  await sizes(page, 'help');
  await page.screenshot({ path: `${SHOTS}/hue-lamp-help-${info.project.name}.png` });
  expect(errors).toEqual([]);
});
