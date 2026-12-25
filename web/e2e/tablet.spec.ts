import { expect, test, type Page } from './test';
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

test('the narrowest phones: the key that says how you are connected has its word under its dot, in one row with the others', async ({ page }) => {
  await open(page, 360, 640);
  const key = page.locator('.topbar .status'), k = (await key.boundingBox())!, word = key.getByText('Demo', { exact: true });
  await expect(word).toBeVisible();
  const b = (await word.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(k.x);
  expect(b.x + b.width).toBeLessThanOrEqual(k.x + k.width);
  expect(b.y + b.height).toBeLessThanOrEqual(k.y + k.height);
  expect(await word.evaluate((e) => e.scrollWidth <= e.clientWidth), 'the whole word').toBe(true);
  expect(Math.min(k.width, k.height)).toBeGreaterThanOrEqual(48);
  const row = await page.locator('.topbar .chip:visible').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ top: r.top, right: r.right })));
  expect(row.length).toBeGreaterThanOrEqual(3);
  for (const r of row) { expect(Math.abs(r.top - k.y)).toBeLessThan(8); expect(r.right).toBeLessThanOrEqual(360); }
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
