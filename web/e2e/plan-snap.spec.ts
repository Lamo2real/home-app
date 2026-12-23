import type { Fixture } from '../../shared/contract';
import { expect, test, type Page } from './test';
import { isPhone, layout, openPlan, SHOTS, stopsMoving } from './helpers';

// The owner's words: a strip's end can be dragged to make it longer or shorter, and a drag "should
// jump into a point if it's a corner, if it's a wall ... like draw.io" (docs/LAYOUT-EDITOR.md "Line
// lamps" and "Smart snapping"). The demo kitchen's under-cabinet strip is put 1 m right from (4.1, -3.45), clear of
// the worktops; the kitchen's inside corner, where the top and right walls meet, is at (5.1, -3.7).

const STRIP = 'f-kitchen-strip';
const CORNER: [number, number] = [5.1, -3.7];

const strip = async (page: Page) => (await layout(page)).fixtures.find((f) => f.id === STRIP)!;

/** The far end of a strip from its stored start, rotation and length. */
function endOf(f: Fixture): [number, number] {
  const r = ((f.rotation ?? 0) * Math.PI) / 180;
  const len = f.length ?? 1;
  return [f.position[0] + Math.cos(r) * len, f.position[2] - Math.sin(r) * len];
}

async function handles(page: Page) {
  await page.evaluate((id) => window.__lumenStore!.setPlanSelection({ type: 'fixture', id }), STRIP);
  const b = page.locator('[data-fend="b"] .pl-handle');
  await expect(b).toBeVisible();
  await stopsMoving(b);
  const box = async (sel: string) => { const r = (await page.locator(sel).boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
  const A = await box('[data-fend="a"] .pl-handle');
  const B = await box('[data-fend="b"] .pl-handle');
  return { A, B, ppm: B.x - A.x }; // the strip is 1 m long and runs to the right
}

async function dragFrom(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, during?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
  if (during) await during();
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await openPlan(page);
  await page.evaluate((id) => window.__lumenStore!.editLayout((l) => ({ ...l, fixtures: l.fixtures.map((f) => (f.id === id ? { ...f, position: [4.1, f.position[1], -3.45], length: undefined } : f)) })), STRIP);
});

test('dragging a strip end makes it longer or shorter and snaps it into the wall corner', async ({ page }, info) => {
  const { A, B, ppm } = await handles(page);
  expect(ppm).toBeGreaterThan(10);

  // Each end has a target at least 48 px across, and the cursor stays the arrow.
  for (const end of ['a', 'b']) {
    const hit = page.locator(`[data-hit="fend"][data-end="${end}"]`);
    expect((await hit.boundingBox())!.width).toBeGreaterThanOrEqual(48);
    expect(await hit.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
  }

  // Drop a few pixels off the corner: it jumps into it.
  const target = { x: B.x + 2, y: B.y - 0.25 * ppm + 2 };
  await dragFrom(page, B, target, async () => {
    await expect(page.locator('.pl-snap-mark[data-kind="corner"]')).toBeVisible();
    await expect(page.locator('.pl-tag', { hasText: '14°' })).toBeVisible(); // not 0/90/180/270: the angle shows
    await page.screenshot({ path: `${SHOTS}/plan-snap-strip-end-${info.project.name}.png` });
  });
  await expect(page.locator('.pl-snap-mark')).toHaveCount(0);

  const f = await strip(page);
  expect([f.position[0], f.position[2]]).toEqual([4.1, -3.45]); // the start stays put
  const [x, y] = endOf(f);
  expect(Math.abs(x - CORNER[0])).toBeLessThan(1e-5);
  expect(Math.abs(y - CORNER[1])).toBeLessThan(1e-5);
  expect(f.length).toBe(1.030776); // √(1² + 0.25²), stored in metres with no float noise
  expect(f.rotation).toBe(14.036243);
  if (!isPhone(info)) await expect(page.locator('.plan-panel').getByLabel('Length', { exact: true })).toHaveValue('103');

  // One drag is one undo step.
  await page.evaluate(() => window.__lumenStore!.undoLayout());
  await expect.poll(async () => (await strip(page)).length).toBeUndefined();

  // Shorter, by its start along its own line: the far end stays. (Alt, so nothing else near the
  // start on a small phone plan pulls it in.)
  const again = await handles(page);
  await page.keyboard.down('Alt');
  await dragFrom(page, again.A, { x: again.A.x + 0.41 * again.ppm, y: again.A.y });
  await page.keyboard.up('Alt');
  const g = await strip(page);
  expect(g.rotation ?? 0).toBe(0);
  expect(g.length!).toBeLessThan(0.8);
  expect(Math.abs(endOf(g)[0] - 5.1)).toBeLessThan(1e-6);
});

test('Alt drags freely, and with jumping to walls off only the grid is used', async ({ page }) => {
  const { B, ppm } = await handles(page);
  const near = { x: B.x + 2, y: B.y - 0.25 * ppm + 2 };
  await page.keyboard.down('Alt');
  await dragFrom(page, B, near);
  await page.keyboard.up('Alt');
  let f = await strip(page);
  expect(Math.abs(endOf(f)[1] - CORNER[1])).toBeGreaterThan(0.005); // not pulled into the corner
  expect(Number.isInteger(Math.round(f.length! * 1e6) / 1e4)).toBe(true); // whole centimetres
  await page.evaluate(() => window.__lumenStore!.undoLayout());

  const magnet = page.getByRole('button', { name: /^Magnet:/ }), stick = page.getByRole('switch', { name: 'Jump to walls and corners' });
  await magnet.click();
  await expect(stick).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('dialog', { name: 'Magnet' }).getByRole('button')).toHaveText(['None', '1 cm', '5 cm', '10 cm']);
  await stick.click();
  await expect(stick).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(stick).toHaveCount(0);
  const h = await handles(page);
  await dragFrom(page, h.B, { x: h.B.x + 2, y: h.B.y - 0.25 * h.ppm + 2 }, async () => {
    await expect(page.locator('.pl-snap-mark')).toHaveCount(0);
  });
  f = await strip(page);
  expect(Math.round(f.length! * 1e4) % 500).toBe(0); // a 5 cm step
  expect(Math.round(f.rotation! * 10)).toBe(f.rotation! * 10); // one decimal
  await magnet.click();
  await stick.click();
});
