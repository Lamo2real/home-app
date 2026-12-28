import { expect, test, type Page } from './test';
import { layout, openPlan, SHOTS } from './helpers';

// Nothing stands inside a wall or inside another thing (docs/LAYOUT-EDITOR.md "Nothing overlaps"): what would is refused
// and says why in red, and what already does is shown with one button that moves it out.

test.beforeEach(async ({ page }) => { await openPlan(page); });

const at = async (page: Page, id: string) => (await layout(page)).furniture.find((f) => f.id === id)!.position;

/** Puts a piece somewhere without anyone being asked, as an older saved plan would have it. */
const slip = (page: Page, id: string, x: number, z: number) => page.evaluate(([id, x, z]) => {
  const store = window.__lumenStore!;
  store.editLayout((l) => ({ ...l, furniture: l.furniture.map((f) => (f.id === id ? { ...f, position: [x, 0, z] as [number, number, number] } : f)) }), { trusted: true });
}, [id, x, z] as const);

test('the sample home starts with nothing inside anything', async ({ page }) => {
  await expect(page.getByTestId('overlap-note')).toHaveCount(0);
  await expect(page.locator('.pl-clash')).toHaveCount(0);
});

test('a chair cannot be put on another chair, or into a wall: it stays, and says why in red', async ({ page }) => {
  const was = await at(page, 'dining-chair-3');
  for (const [x, z, words] of [[1.35, -2.83, 'another chair'], [0.6, -5, 'outside your home']] as const) {
    await page.evaluate(([x, z]) => window.__lumenStore!.editLayout((l) => ({ ...l, furniture: l.furniture.map((f) => (f.id === 'dining-chair-3' ? { ...f, position: [x, 0, z] as [number, number, number] } : f)) })), [x, z] as const);
    expect(await at(page, 'dining-chair-3')).toEqual(was);
    await expect(page.locator('.plan-why[data-bad]')).toContainText(words);
  }
});

test('what already overlaps is red, and one button moves it out', async ({ page }, info) => {
  await slip(page, 'dining-chair-3', 1.35, -2.83);
  const note = page.getByTestId('overlap-note');
  await expect(note).toBeVisible();
  await expect(page.locator('.pl-clash').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/plan-overlap-${info.project.name}.png` });
  const button = note.getByRole('button');
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(note).toHaveCount(0);
  await expect(page.locator('.pl-clash')).toHaveCount(0);
  const [a, b] = [await at(page, 'dining-chair-1'), await at(page, 'dining-chair-3')];
  expect(Math.abs(a[0] - b[0]) >= 0.45 || Math.abs(a[2] - b[2]) >= 0.47).toBe(true);
});
