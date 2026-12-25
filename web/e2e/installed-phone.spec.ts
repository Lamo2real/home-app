// Installed on an iPhone (docs/LOOK.md "Installed on an iPhone"): the bar of five keys goes down to the screen's edge, also when
// iOS says the page is shorter than the screen, and its keys stay over the line you swipe up from.
import { openHome, SHOTS } from './helpers';
import { expect, test, type Page } from './test';

const SCREEN = { width: 402, height: 874 }, INSETS = { top: 62, bottom: 34 };

/** The colours of a strip across the bottom of the screen: the lightest and the darkest of each channel. */
async function bottomStrip(page: Page, height: number) {
  const png = await page.screenshot({ clip: { x: 0, y: SCREEN.height - height, width: SCREEN.width, height }, animations: 'disabled' });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, lo = [255, 255, 255], hi = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, d[i + k]!); hi[k] = Math.max(hi[k]!, d[i + k]!); }
    return { lo, hi, spread: Math.max(...hi.map((v, k) => v - lo[k]!)) };
  }, png.toString('base64'));
}

for (const mood of ['afternoon', 'night'] as const) test(`the tab bar reaches the bottom edge, ${mood}`, async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14', 'Chromium can act as a phone with a clock and a swipe line; once is enough');
  test.setTimeout(180_000);
  await page.setViewportSize(SCREEN);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: INSETS } as never);
  await page.addInitScript((m) => localStorage.setItem('lumen.sky', m), mood);
  await openHome(page);
  await expect(page.locator('html')).toHaveAttribute('data-light', mood === 'night' ? 'night' : 'day');
  await page.waitForTimeout(800); // the change of light fades
  const bar = page.locator('nav.tabbar'), keys = bar.locator('.tab');
  const edge = async (of: typeof bar) => { const b = (await of.boundingBox())!; return b.y + b.height; };
  const inset = await bar.evaluate((e) => parseFloat(getComputedStyle(e).paddingBottom));
  expect(inset, 'the insets are really there').toBeGreaterThanOrEqual(INSETS.bottom);

  // The page as tall as the screen: the bar ends at the edge, its keys over the swipe line.
  expect(await edge(bar)).toBeCloseTo(SCREEN.height, 0);
  expect(await edge(keys.first())).toBeLessThanOrEqual(SCREEN.height - INSETS.bottom);
  expect((await bottomStrip(page, INSETS.bottom)).spread, 'one colour under the keys').toBeLessThanOrEqual(3);

  // iOS leaves the clock's height out of the page: what is under it is the bar's own colour, and nothing is cut off.
  await page.addStyleTag({ content: `html, body, #root { height: ${SCREEN.height - INSETS.top}px !important; }` });
  await expect.poll(() => edge(bar), { timeout: 60_000 }).toBeCloseTo(SCREEN.height - INSETS.top, 0);
  await page.screenshot({ path: `${SHOTS}/installed-phone-${mood}.png` });
  // From 16 px under the keys, past the soft shadow of the chosen one.
  expect((await bottomStrip(page, INSETS.top + INSETS.bottom - 10)).spread, 'no strip of another colour').toBeLessThanOrEqual(3);
  // Chromium paints it with the root's colour, iOS 27 with the body's: both are the bar's.
  const paint = (of: string) => page.locator(of).evaluate((e) => getComputedStyle(e).backgroundColor);
  const shell = await paint('nav.tabbar');
  expect([await paint('html'), await paint('body')]).toEqual([shell, shell]);
  for (const k of await keys.all()) await expect(k).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
});
