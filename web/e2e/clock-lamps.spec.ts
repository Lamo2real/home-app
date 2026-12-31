/**
 * "Which lamps?" in the Clock's forms (docs/AUTOMATIONS.md "Which lamps?"), in the demo home: several rooms, each lamp
 * On, Off or left alone, what is saved, and the same again when it is opened. Screenshots in web/review.
 */
import { expect, test, type Page } from './test';
import { isPhone, SHOTS, storeReady, tabs, watchErrors } from './helpers';

test.use({ locale: 'en-GB', timezoneId: 'Europe/Stockholm' });

async function openClock(page: Page, phone: boolean) {
  await page.goto('/?demo=1');
  await storeReady(page);
  await tabs(page, phone).getByRole('button', { name: 'Clock' }).click();
}
const form = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const targets = (page: Page, kind: string) => page.evaluate((k) => window.__lumenStore!.get().automations!.automations.filter((a) => a.kind === k).pop()!.targets, kind);
const small = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.clock-form :is(button, select, input)')]
  .filter((e) => e.getClientRects().length && (e.offsetWidth < 48 || e.offsetHeight < 48)).map((e) => e.getAttribute('aria-label') ?? e.textContent));
const sideways = (page: Page) => page.evaluate(() => { const p = document.querySelector('.clock-page')!; return p.scrollWidth - p.clientWidth; });

test('each lamp is On, Off or left alone, and opens again as it was saved', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openClock(page, isPhone(info));
  await page.getByRole('button', { name: 'Every day', exact: true }).first().click();
  const every = form(page, 'Every day');
  const room = (name: string) => every.getByRole('group', { name: 'Which lamps?' }).getByRole('button', { name, exact: true });
  const choose = every.getByRole('button', { name: 'Choose lamps' });
  const lamp = (name: string) => every.getByRole('group', { name, exact: true });

  await room('Bedroom').click(); // in place of the guess
  await expect(room('Living room')).toHaveAttribute('aria-pressed', 'false');
  await room('Hallway').click(); // and one more
  await expect(choose).toHaveAccessibleDescription('All 5 lamps in Bedroom and Hallway');
  await choose.click();
  await lamp('Bedside left, Bedroom').getByRole('button', { name: 'Off' }).click();
  await lamp('Bedside right, Bedroom').getByRole('button', { name: 'Leave it' }).click();
  await expect(choose).toHaveAccessibleDescription('3 of 5 lamps, 1 goes off');
  await expect(room('Bedroom')).toHaveAttribute('aria-pressed', 'mixed');
  await page.screenshot({ path: `${SHOTS}/clock-lamps-${info.project.name}-open.png` });
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await every.getByRole('button', { name: 'Save' }).click();

  const row = page.getByRole('list', { name: 'Already set' }).getByRole('button', { name: /^Change Evening at 18:00, Hallway and 1 lamp, 1 lamp off/ });
  await expect(row).toBeVisible();
  expect(await targets(page, 'schedule')).toEqual({ groupIds: ['hall'], lightIds: ['demo-bedroom-ceiling'], offLightIds: ['demo-bedroom-left'] });
  await row.click();
  await choose.click();
  for (const [name, word] of [['Ceiling, Bedroom', 'On'], ['Bedside left, Bedroom', 'Off'], ['Bedside right, Bedroom', 'Leave it'], ['All in Hallway', 'All on']] as const) {
    await expect(lamp(name).getByRole('button', { name: word, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  // All on again: the room itself, so a lamp added to it later takes part.
  await lamp('All in Bedroom').getByRole('button', { name: 'All on' }).click();
  await expect(room('Bedroom')).toHaveAttribute('aria-pressed', 'true');
  await every.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => targets(page, 'schedule')).toEqual({ groupIds: ['hall', 'bedroom'], lightIds: [] });
  expect(errors).toEqual([]);
});

test('Try it switches the chosen lamps off; with nothing chosen it says why not', async ({ page }, info) => {
  await openClock(page, isPhone(info));
  const on = (id: string) => page.evaluate((x) => window.__lumenStore!.get().home!.lights.find((l) => l.id === x)!.on, id);
  await page.getByRole('button', { name: 'Wake up', exact: true }).click();
  const wake = form(page, 'Wake up');
  await wake.getByRole('group', { name: 'Which lamps?' }).getByRole('button', { name: 'Living room' }).click();
  await wake.getByRole('button', { name: 'Choose lamps' }).click();
  await wake.getByRole('group', { name: 'Arc lamp, Living room' }).getByRole('button', { name: 'Off' }).click();
  expect(await on('demo-living-arc')).toBe(true);
  await wake.getByRole('button', { name: 'Try it' }).click();
  await expect.poll(() => on('demo-living-arc')).toBe(false);
  expect(await on('demo-living-ceiling')).toBe(true);

  const all = wake.getByRole('group', { name: 'All in Living room' });
  await all.getByRole('button', { name: 'All off' }).click();
  await expect(wake).toContainText('Set one lamp to On, so it can wake you.');
  await all.getByRole('button', { name: 'Leave all' }).click();
  await expect(wake).toContainText('Pick a room or a lamp first.');
  await expect(wake.getByRole('button', { name: 'Save' })).toBeDisabled();
});
