import { mkdirSync } from 'node:fs';
import type { Locator } from '@playwright/test';
import { isPhone, sounds } from './helpers';
import { expect, test } from './test';

/**
 * docs/MODES.md "What the owner sees": add an idea with one tap, switch to it, change it (name, Kelvin,
 * brightness, rooms), make a new one from how the lights are now, duplicate and delete. Demo only: no
 * sign-in, no API, no Hue.
 */
const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

async function big(...els: Locator[]) {
  for (const el of els) {
    const box = (await el.boundingBox())!;
    expect(box.height, await el.textContent() ?? '').toBeGreaterThanOrEqual(48);
    expect(await el.evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  }
}

test('make, switch to, change, duplicate and delete light modes', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.addInitScript(() => {
    const w = window as unknown as { __sounds: number[] };
    w.__sounds = [];
    const set = AudioParam.prototype.setValueAtTime;
    AudioParam.prototype.setValueAtTime = function (v: number, t: number) { w.__sounds.push(v); return set.call(this, v, t); };
  });
  await page.goto('/');
  await (phone ? page.locator('nav.tabbar') : page.locator('aside.sidebar nav')).getByRole('button', { name: 'Scenes' }).click();
  await expect(page.getByRole('heading', { name: 'Your modes' })).toBeVisible();

  // One tap adds an idea; it moves from Ideas to Your modes.
  const ideas = page.getByRole('region', { name: 'Ideas' });
  const mine = page.getByRole('region', { name: 'Your modes' });
  await big(ideas.getByRole('button', { name: 'Add Cinema' }), page.getByRole('button', { name: 'New mode' }));
  const before = (await sounds(page)).length;
  await ideas.getByRole('button', { name: 'Add Cinema' }).click();
  const cinema = mine.getByRole('button', { name: /^Cinema/ });
  await expect(cinema).toBeVisible();
  await expect(cinema).toContainText('Whole home · 10% · 2200 K, some lamps different'); // the lamp by the TV is off
  await expect(ideas.getByRole('button', { name: 'Add Cinema' })).toHaveCount(0);
  await expect.poll(async () => (await sounds(page)).length).toBeGreaterThan(before);

  // Tap it: it is the one showing now.
  await cinema.click();
  await expect(cinema).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: 'Showing now: Cinema' })).toBeVisible();

  // Change it: a new name, warmer, brighter.
  await mine.getByRole('button', { name: 'Change Cinema' }).click();
  const editor = page.getByRole('dialog', { name: 'Change this mode' });
  await expect(editor).toBeVisible();
  await editor.getByLabel('Name').fill('Film night');
  await editor.getByRole('button', { name: 'Room by room' }).click();
  const living = editor.getByRole('listitem', { name: 'Living room' });
  await expect(living.getByRole('group', { name: 'Living room: how' }).getByRole('button', { name: 'Each lamp' })).toHaveAttribute('aria-pressed', 'true');
  const bedroom = editor.getByRole('listitem', { name: 'Bedroom' });
  await bedroom.getByRole('button', { name: 'Whole room' }).click();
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
  await mine.getByRole('button', { name: 'Change Film night' }).click();
  await expect(editor.getByRole('listitem', { name: 'Bedroom' }).getByRole('textbox', { name: 'Warmth' })).toHaveValue('2400');
  await expect(editor.getByRole('listitem', { name: 'Bedroom' }).getByRole('textbox', { name: 'Brightness' })).toHaveValue('35');

  // Duplicate, then delete the copy (it asks first).
  await editor.getByRole('button', { name: 'Duplicate' }).click();
  await expect(mine.getByRole('button', { name: /^Film night copy/ })).toBeVisible();
  await editor.getByRole('button', { name: 'Delete Film night copy' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Delete the mode “Film night copy”?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Delete' }).click();
  await expect(ask).toHaveCount(0);
  await expect(mine.getByRole('button', { name: /^Film night copy/ })).toHaveCount(0);
  await expect(mine.getByRole('button', { name: /^Film night/ })).toBeVisible();

  // A new mode from how the lights are now.
  await page.getByRole('button', { name: 'New mode' }).click();
  const fresh = page.getByRole('dialog', { name: 'New mode' });
  await expect(fresh.getByRole('button', { name: 'Save' })).toBeDisabled();
  await expect(fresh.getByText('Give your mode a name first.')).toBeVisible();
  await fresh.getByLabel('Name').fill('Work at evening');
  await fresh.getByRole('button', { name: 'Use how my lights are now' }).click();
  await expect(fresh.getByRole('button', { name: 'Room by room' })).toHaveAttribute('aria-pressed', 'true');
  await fresh.getByRole('button', { name: 'Save' }).click();
  const work = mine.getByRole('button', { name: /^Work at evening/ });
  await expect(work).toBeVisible();
  // It is how the lights are now, so it is showing at once.
  await expect(work).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: `${SHOTS}/modes-page-${info.project.name}.png`, fullPage: true });
});
