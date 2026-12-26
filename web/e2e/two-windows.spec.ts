/**
 * Several windows, one sign-in (docs/PEOPLE.md "On a shared device"), in a real browser: the other window hears of a
 * sign-out by itself and goes to the sign-in page, and the demo never offers a signed-in home's old layout.
 */
import { goTo, isPhone, signedIn } from './helpers';
import { expect, test } from './test';

test('signing out in one window sends the other one to the sign-in page', async ({ context, page }, info) => {
  const other = await context.newPage();
  for (const p of [page, other]) {
    await signedIn(p, { hue: { linked: false, clientConfigured: true } });
    // `signedIn` writes its session on every load that finds none: once signed out, it is taken away again.
    await p.addInitScript(() => { if (localStorage.getItem('test.out')) localStorage.removeItem('lumen.auth'); });
    await p.goto('/');
    await expect(p.getByRole('button', { name: 'Settings' }).first()).toBeVisible();
  }
  await page.evaluate(() => {
    localStorage.setItem('lumen.import.backup', JSON.stringify({ layout: { walls: [] }, savedAt: 1 }));
    localStorage.setItem('test.out', '1');
  });
  await goTo(page, 'Settings', isPhone(info));
  await page.getByRole('button', { name: /^Me\b/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, sign me out' }).click();
  await expect(other.getByRole('textbox', { name: 'Password' })).toBeVisible();
  // It starts again, so a look at it may come while the page is being loaded.
  await expect.poll(() => other.evaluate(() => localStorage.getItem('lumen.import.backup')).catch(() => 'loading')).toBeNull();
});

test('the demo offers no old layout of a signed-in home', async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem('lumen.import.backup', JSON.stringify({ layout: { walls: [] }, savedAt: 1 })));
  await page.goto('/?demo=1');
  await goTo(page, 'Plan', isPhone(info));
  await goTo(page, 'Settings', isPhone(info));
  await page.getByRole('button', { name: /^My home\b/ }).click();
  await expect(page.getByRole('button', { name: 'Use my own floor plan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo / go back to my old layout' })).toHaveCount(0);
});
