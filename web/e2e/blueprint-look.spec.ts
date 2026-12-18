/**
 * The blueprint look across the app (docs/TOUR.md "The look of the whole app"), in demo mode: navy and the grid,
 * the 1 px accent outline on the chosen tab, Rooms with accent dots, caps indexes and a thin on count, Scenes with
 * bracket corners on the chosen one, Settings eyebrows, switches that are on in the lamp colour, and 48 px targets.
 * Screenshots go to web/review.
 */
import { expect, test, type Page } from './test';
import { isPhone, SHOTS } from './helpers';

const NAVY = 'rgb(5, 8, 15)';
const ACCENT = 'rgb(77, 155, 255)';
const LAMP = 'rgb(242, 179, 92)';

/** Every visible button or switch on the page is a 48 × 48 target (a switch grows its own with ::before). */
async function smallTargets(page: Page): Promise<string[]> {
  return page.locator('.page').evaluate((root) => {
    const bad: string[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('button, [role=switch], a[href], input[type=range]')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
      let w = r.width;
      let h = r.height;
      if (el.classList.contains('switch')) {
        const b = getComputedStyle(el, '::before');
        w -= 2 * Math.min(0, parseFloat(b.left) || 0);
        h -= 2 * Math.min(0, parseFloat(b.top) || 0);
      }
      if (Math.round(w) < 48 || Math.round(h) < 48) bad.push(`${el.className || el.tagName} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(w)}×${Math.round(h)}`);
    }
    return bad;
  });
}

/** Waits until every CSS entrance and transition on the page has finished, so a screenshot is sharp. */
async function still(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)));
  });
}

const tag = (info: { project: { name: string } }) => info.project.name;

test('Rooms: navy grid page, accent dots and indexes, thin on count, lamp-coloured switches', async ({ page }, info) => {
  await page.goto('/rooms?demo=1');
  const living = page.getByRole('region', { name: 'Living room' });
  await expect(living).toBeVisible();

  await expect(page.locator('body')).toHaveCSS('background-color', NAVY);
  expect(await page.locator('.page').evaluate((e) => getComputedStyle(e).backgroundImage)).toContain('linear-gradient');
  await expect(page.locator('.page-head .eyebrow')).toHaveText('Your home');

  // Living room is the first room on the plan: cyan, 01. Bathroom is the seventh: coral, 07.
  await expect(living.locator('.room-index')).toHaveText('01');
  await expect(living.locator('.room-dot')).toHaveCSS('background-color', 'rgb(56, 214, 255)');
  const bath = page.getByRole('region', { name: 'Bathroom' });
  await expect(bath.locator('.room-index')).toHaveText('07');
  await expect(bath.locator('.room-dot')).toHaveCSS('background-color', 'rgb(255, 138, 122)');

  // The on count: a thin numeral, in the lamp colour while lamps are on.
  await expect(living.locator('.room-count')).toHaveText(/^4\s*of 4 on$/);
  await expect(living.locator('.room-count-n')).toHaveCSS('font-weight', '200');
  await expect(living.locator('.room-count-n')).toHaveCSS('color', LAMP);
  await expect(living.getByRole('switch', { name: 'Living room', exact: true })).toHaveCSS('background-color', LAMP);
  await expect(page.getByRole('region', { name: 'Kitchen' }).locator('.room-count')).toHaveText(/^0\s*of 2 on$/);

  // The card is the 1 px card with near-square corners.
  await expect(living).toHaveCSS('border-top-width', '1px');
  await expect(living).toHaveCSS('border-top-left-radius', '4px');

  // The chosen tab: a 1 px accent outline (sidebar on a computer, tab bar on the phone).
  const ind = page.locator(isPhone(info) ? '.tab-ind' : '.nav-ind');
  await expect(ind).toHaveCSS('box-shadow', `${ACCENT} 0px 0px 0px 1px inset`);

  expect(await smallTargets(page)).toEqual([]);
  await still(page);
  await page.screenshot({ path: `${SHOTS}/blueprint-rooms-${tag(info)}.png` });
});

test('Scenes: the chosen scene gets bracket corners in its own colour', async ({ page }, info) => {
  await page.goto('/scenes?demo=1');
  await expect(page.locator('.page-head .eyebrow')).toHaveText('Your light');
  const cell = (name: string) => page.locator('.scene-cell').filter({ has: page.locator('.scene-card-name', { hasText: new RegExp(`^${name}$`) }) });

  const reading = cell('Reading');
  await reading.locator('.scene-card').click();
  await expect(reading.locator('.scene-card')).toHaveAttribute('aria-pressed', 'true');
  await expect(reading).toHaveAttribute('data-bracket', 'on');
  // The corners are drawn in the scene's swatch colour, fully shown.
  await expect.poll(() => reading.evaluate((e) => getComputedStyle(e, '::before').opacity)).toBe('1');
  const sw = await reading.evaluate((e) => getComputedStyle(e).getPropertyValue('--sw').trim());
  expect(sw).toMatch(/^#/);
  // Every other scene keeps its corners hidden.
  await expect(page.locator('.scene-cell[data-bracket="on"]')).toHaveCount(1);
  expect(await cell('Work').first().evaluate((e) => getComputedStyle(e, '::before').opacity)).toBe('0');
  await expect(page.locator('.scene-card').first()).toHaveCSS('border-top-width', '1px');

  expect(await smallTargets(page)).toEqual([]);
  await still(page);
  await page.screenshot({ path: `${SHOTS}/blueprint-scenes-${tag(info)}.png` });
});

test('Settings: a caps eyebrow over the title', async ({ page }, info) => {
  await page.goto('/settings/lights?demo=1');
  const title = page.locator('#set-screen-h');
  await expect(title).toHaveText('My lights');
  const eyebrow = page.locator('.set-screen .eyebrow');
  await expect(eyebrow).toHaveText('Philips Hue');
  await expect(eyebrow).toHaveCSS('text-transform', 'uppercase');
  await expect(eyebrow).toHaveAttribute('aria-hidden', 'true');
  const [e, t] = [await eyebrow.boundingBox(), await title.boundingBox()];
  expect(e!.y + e!.height).toBeLessThanOrEqual(t!.y + 1); // over the title, not beside it
  expect(await smallTargets(page)).toEqual([]);
  await still(page);
  await page.screenshot({ path: `${SHOTS}/blueprint-settings-${tag(info)}.png` });
});
