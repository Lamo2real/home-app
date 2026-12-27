import type { Locator } from '@playwright/test';
import { goTo, isPhone, recordSounds, SHOTS, sounds } from './helpers';
import { expect, test } from './test';

/**
 * docs/MODES.md "What the owner sees": add an idea with one tap, switch to it, change it (name, Kelvin,
 * brightness, rooms), make a new one from how the lights are now, duplicate and delete. Demo only: no
 * sign-in, no API, no Hue.
 */

async function big(...els: Locator[]) {
  for (const el of els) {
    const box = (await el.boundingBox())!;
    expect(box.height, await el.textContent() ?? '').toBeGreaterThanOrEqual(48);
    expect(await el.evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  }
}

test('make, switch to, change, duplicate and delete light modes', async ({ page }, info) => {
  const phone = isPhone(info);
  await recordSounds(page);
  await page.goto('/');
  await goTo(page, 'Scenes', phone);
  // Nothing of your own yet: that part comes with the first one.
  await expect(page.getByRole('heading', { name: 'Your scenes' })).toHaveCount(0);

  // One tap adds an idea; it moves from Ideas to Your scenes.
  const ideas = page.getByRole('region', { name: 'Ideas' });
  const mine = page.getByRole('region', { name: 'Your scenes' });
  await big(ideas.getByRole('button', { name: 'Add Cinema' }), page.getByRole('button', { name: 'New scene' }));
  const change = async (name: string) => {
    await mine.getByRole('button', { name: `More for ${name}`, exact: true }).click();
    const menu = page.getByRole('dialog', { name, exact: true });
    await big(menu.getByRole('button', { name: 'Change', exact: true }));
    await menu.getByRole('button', { name: 'Change', exact: true }).click();
  };
  const before = (await sounds(page)).length;
  await ideas.getByRole('button', { name: 'Add Cinema' }).click();
  const cinema = mine.getByRole('button', { name: /^Cinema/ });
  await expect(cinema).toBeVisible();
  await expect(cinema).toContainText('Whole home · 10 % · warm white, some lamps different'); // the lamp by the TV is off
  await expect(ideas.getByRole('button', { name: 'Add Cinema' })).toHaveCount(0);
  await expect.poll(async () => (await sounds(page)).length).toBeGreaterThan(before);

  // Tap it: it is the one showing now.
  await cinema.click();
  await expect(cinema).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: 'Showing now: Cinema' })).toBeVisible();

  // Change it (under More): a new name, warmer, brighter.
  await change('Cinema');
  const editor = page.getByRole('dialog', { name: 'Change this scene' });
  await expect(editor).toBeVisible();
  await editor.getByLabel('Name').fill('Film night');
  await editor.getByRole('button', { name: 'Room by room' }).click();
  const living = editor.getByRole('listitem', { name: 'Living room' });
  await expect(living.getByRole('group', { name: 'Living room: how' }).getByRole('button', { name: 'Each lamp' })).toHaveAttribute('aria-pressed', 'true');
  const bedroom = editor.getByRole('listitem', { name: 'Bedroom' });
  await bedroom.getByRole('button', { name: 'Whole room' }).click();
  // A word, between a candle and a snowflake; the exact number is behind Details.
  await expect(bedroom.getByText('Warm white')).toBeVisible();
  await expect(bedroom.getByRole('textbox', { name: 'Warmth' })).toHaveCount(0);
  await bedroom.getByRole('button', { name: 'Bedroom: details' }).click();
  await expect(bedroom.getByRole('textbox', { name: 'Warmth' })).toBeInViewport({ ratio: 1 }); // the key never looks dead: what it opens comes into sight
  await bedroom.getByRole('textbox', { name: 'Warmth' }).fill('2400');
  await bedroom.getByRole('textbox', { name: 'Warmth' }).press('Enter');
  await bedroom.getByRole('textbox', { name: 'Brightness' }).fill('35');
  await bedroom.getByRole('textbox', { name: 'Brightness' }).press('Enter');
  await expect(bedroom.getByRole('slider', { name: 'Bedroom: warmth' })).toHaveValue('2400');
  await expect(bedroom.getByRole('slider', { name: 'Bedroom: brightness' })).toHaveValue('35');
  await big(editor.getByRole('button', { name: 'Save' }), editor.getByRole('button', { name: 'Close' }), bedroom.getByRole('button', { name: 'Leave alone' }));
  await page.screenshot({ path: `${SHOTS}/modes-editor-${info.project.name}.png` });
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toHaveCount(0);
  await expect(mine.getByRole('button', { name: /^Film night/ })).toBeVisible();
  await expect(mine.getByRole('button', { name: /^Cinema/ })).toHaveCount(0);

  // Open it again: the numbers are exactly as typed.
  await change('Film night');
  await editor.getByRole('button', { name: 'Bedroom: details' }).click();
  await expect(editor.getByRole('listitem', { name: 'Bedroom' }).getByRole('textbox', { name: 'Warmth' })).toHaveValue('2400');
  await expect(editor.getByRole('listitem', { name: 'Bedroom' }).getByRole('textbox', { name: 'Brightness' })).toHaveValue('35');

  // Duplicate, then delete the copy (it asks first).
  await editor.getByRole('button', { name: 'Duplicate' }).click();
  await expect(mine.getByRole('button', { name: /^Film night copy/ })).toBeVisible();
  await editor.getByRole('button', { name: 'Delete Film night copy' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Delete the scene “Film night copy”?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Delete' }).click();
  await expect(ask).toHaveCount(0);
  await expect(mine.getByRole('button', { name: /^Film night copy/ })).toHaveCount(0);
  await expect(mine.getByRole('button', { name: /^Film night/ })).toBeVisible();

  // A new mode from how the lights are now.
  await page.getByRole('button', { name: 'New scene' }).click();
  const fresh = page.getByRole('dialog', { name: 'New scene' });
  await expect(fresh.getByRole('button', { name: 'Save' })).toBeDisabled();
  await expect(fresh.getByText('Give your scene a name first.')).toBeVisible();
  await fresh.getByLabel('Name').fill('Work at evening');
  // A slip does not lose it: a press beside the card does nothing, Escape asks.
  await page.mouse.click(4, 4);
  await expect(fresh).toBeVisible();
  await page.keyboard.press('Escape');
  const lose = page.getByRole('alertdialog', { name: 'Throw this scene away?' });
  await expect(lose).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/modes-lose-${info.project.name}.png`, animations: 'disabled' });
  await lose.getByRole('button', { name: 'Go back to my scene' }).click();
  await expect(lose).toHaveCount(0);
  await expect(fresh.getByLabel('Name')).toHaveValue('Work at evening');
  await fresh.getByRole('button', { name: 'Use how my lights are now' }).click();
  await expect(fresh.getByRole('button', { name: 'Room by room' })).toHaveAttribute('aria-pressed', 'true');
  await fresh.getByRole('button', { name: 'Save' }).click();
  const work = mine.getByRole('button', { name: /^Work at evening/ });
  await expect(work).toBeVisible();
  // It is how the lights are now, so it is showing at once.
  await expect(work).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: `${SHOTS}/modes-page-${info.project.name}.png`, fullPage: true });

  // The demo keeps the scenes made in it on this device, until it is started again.
  await page.reload();
  await expect(work).toBeVisible();
  await expect(mine.getByRole('button', { name: /^Film night/ })).toBeVisible();
  await page.goto('/settings/lights');
  await page.getByRole('button', { name: 'Start the demo again' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, start again' }).click();
  await expect(page.getByText('The demo is new again.')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/demo-again-${info.project.name}.png` });
  await page.goto('/scenes');
  await expect(ideas.getByRole('button', { name: 'Add Cinema' })).toBeVisible();
  await expect(mine).toHaveCount(0);
});
