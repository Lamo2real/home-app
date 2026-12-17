/** Settings → People (docs/PEOPLE.md) in the demo: made-up people, nobody is emailed. */
import { isPhone, SHOTS } from './helpers';
import { expect, test, type Page } from './test';

const row = (page: Page, id: string) => page.locator(`[data-person="${id}"]`);

async function openPeople(page: Page) {
  await page.goto('/?demo=1');
  await page.goto('/settings/people');
  await expect(row(page, 'demo-sam')).toBeVisible();
}

test('the owner sees people, adds one, turns one off and deletes one', async ({ page }, info) => {
  await openPeople(page);
  await expect(row(page, 'demo-sam')).toContainText('Invited');
  await page.screenshot({ path: `${SHOTS}/people-${info.project.name}.png`, fullPage: true });

  await page.getByRole('button', { name: 'Add a person' }).click();
  const form = page.getByRole('form', { name: 'Add a person' });
  await form.getByLabel('Name').fill('Kim');
  await form.getByLabel('Email').fill('kim@example.com');
  await page.screenshot({ path: `${SHOTS}/people-add-${info.project.name}.png`, fullPage: true });
  await form.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Kim is added.' })).toBeVisible();

  await row(page, 'demo-alex').getByRole('button', { name: /Alex/ }).click();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(row(page, 'demo-alex')).toHaveAttribute('data-status', 'off');
  await page.screenshot({ path: `${SHOTS}/people-open-${info.project.name}.png`, fullPage: true });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'demo-alex')).toHaveAttribute('data-status', 'active');

  await row(page, 'demo-sam').getByRole('button', { name: /Sam/ }).click();
  await page.getByRole('button', { name: 'Delete…' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('Their home, their photos');
  await page.screenshot({ path: `${SHOTS}/people-delete-${info.project.name}.png` });
  await dialog.getByRole('button', { name: 'Yes, delete them' }).click();
  await expect(row(page, 'demo-sam')).toHaveCount(0);
});

test('every control is big enough to tap and nothing scrolls sideways', async ({ page }, info) => {
  await openPeople(page);
  await row(page, 'demo-sam').getByRole('button', { name: /Sam/ }).click();
  for (const el of await page.locator('.people').locator('button, input').all()) {
    const box = (await el.boundingBox())!;
    expect(box.height, await el.textContent() ?? '').toBeGreaterThanOrEqual(47.5);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  if (!isPhone(info)) await expect(page.getByRole('navigation', { name: 'Settings' })).toBeVisible();
});
