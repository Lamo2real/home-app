/**
 * The Clock (docs/AUTOMATIONS.md, docs/drawings/hue-w5.html), in the demo home: a countdown in two taps, waking up in
 * three, switching one off in two, the other forms, and keys no smaller than a finger. Screenshots in web/review.
 */
import { expect, test, type Locator, type Page } from './test';
import { isPhone, SHOTS, storeReady, tabs, watchErrors } from './helpers';

test.use({ locale: 'en-GB', timezoneId: 'Europe/Stockholm' });

async function openDemo(page: Page) {
  await page.goto('/?demo=1');
  await storeReady(page);
}

/** Presses, counting: the design counts its taps from Home (SPEC 14). */
function counter() {
  let n = 0;
  return { tap: async (target: Locator) => { n++; await target.click(); }, count: () => n };
}

const clockTab = (page: Page, phone: boolean) => tabs(page, phone).getByRole('button', { name: 'Clock' });
const set = (page: Page) => page.getByRole('list', { name: 'Already set' });
const form = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const automations = (page: Page) => page.evaluate(() => window.__lumenStore!.get().automations!.automations);

/** Controls of the Clock under 48 px, either way. */
const small = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.clock-page :is(button, select, input)')].flatMap((e) => {
  if (!e.getClientRects().length) return [];
  return e.offsetWidth >= 48 && e.offsetHeight >= 48 ? [] : [`${e.getAttribute('aria-label') ?? e.textContent}: ${e.offsetWidth} x ${e.offsetHeight}`];
}));
const sideways = (page: Page) => page.evaluate(() => {
  const p = document.querySelector('.clock-page')!;
  return p.scrollWidth - p.clientWidth;
});
const shot = (page: Page, project: string, name: string) => page.screenshot({ path: `${SHOTS}/hue-w5-${project}-${name}.png` });

test('lamps off in 30 minutes: two taps, and it says when', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openDemo(page);
  const t = counter();
  await t.tap(clockTab(page, isPhone(info)));
  await t.tap(page.getByRole('button', { name: '30 minutes' }));
  expect(t.count()).toBe(2);

  const going = page.getByTestId('clock-going');
  await expect(going).toContainText(/Living room off at \d{1,2}:\d{2}/);
  const timer = (await automations(page)).find((a) => a.kind === 'timer');
  expect(timer).toMatchObject({ kind: 'timer', minutes: 30, flash: false, targets: { groupIds: ['living'], lightIds: [] }, look: { kind: 'state', state: { on: false } } });
  // A countdown is not one of the things that are "already set".
  await expect(set(page)).not.toContainText('30 min');
  await shot(page, info.project.name, 'timer');

  await going.getByRole('button', { name: 'Stop' }).click();
  await expect(going).toHaveCount(0);

  // Again, typed: the same room's countdown is used again.
  await page.getByRole('switch', { name: 'One soft blink at the end' }).click();
  await page.getByRole('button', { name: 'Other' }).click();
  await expect(page.getByRole('heading', { name: 'How many minutes?' })).toBeVisible();
  await shot(page, info.project.name, 'minutes');
  await page.getByRole('button', { name: '4', exact: true }).click();
  await page.getByRole('button', { name: '5', exact: true }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(going).toContainText('Living room off at');
  const timers = (await automations(page)).filter((a) => a.kind === 'timer');
  expect(timers).toHaveLength(1);
  expect(timers[0]).toMatchObject({ minutes: 45, flash: true });
  expect(errors).toEqual([]);
});

test('wake up with the answers filled in: three taps', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openDemo(page);
  const t = counter();
  await t.tap(clockTab(page, isPhone(info)));
  await t.tap(page.getByRole('button', { name: 'Wake up', exact: true }));
  const wake = form(page, 'Wake up');
  await expect(wake.getByRole('button', { name: 'Bedroom' })).toHaveAttribute('aria-pressed', 'true');
  await expect(wake.getByRole('button', { name: '7:00, type a time' })).toBeVisible();
  await expect(wake.getByRole('button', { name: 'School days' })).toHaveAttribute('aria-pressed', 'true');
  await expect(wake.getByRole('button', { name: '20 minutes' })).toHaveAttribute('aria-pressed', 'true');
  await expect(wake).toContainText('It starts to get light at 6:40. At 7:00 it is bright.');
  await shot(page, info.project.name, 'wake');
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await t.tap(wake.getByRole('button', { name: 'Save' }));
  expect(t.count()).toBe(3);

  await expect(page.getByText('Saved: Wake up at 7:00, Bedroom · school days.')).toBeVisible();
  const made = (await automations(page)).filter((a) => a.kind === 'wake' && a.enabled);
  expect(made).toHaveLength(1);
  expect(made[0]).toMatchObject({
    name: 'Wake up in Bedroom', time: { at: 'clock', time: '07:00' }, days: ['mon', 'tue', 'wed', 'thu', 'fri'], fadeMin: 20,
    brightness: 100, mirek: 250, targets: { groupIds: ['bedroom'], lightIds: [] }, timeZone: 'Europe/Stockholm',
  });
  await expect(set(page).getByRole('switch', { name: 'Wake up at 7:00, Bedroom · school days' })).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('switching one off: two taps', async ({ page }, info) => {
  await openDemo(page);
  const t = counter();
  await t.tap(clockTab(page, isPhone(info)));
  const one = set(page).getByRole('switch', { name: 'Light on 15 min before sunset, Living room · every day' });
  await expect(one).toHaveAttribute('aria-checked', 'true');
  await t.tap(one);
  expect(t.count()).toBe(2);
  await expect(one).toHaveAttribute('aria-checked', 'false');
  expect((await automations(page)).find((a) => a.id === 'demo-sunset')!.enabled).toBe(false);
});

test('a row opens filled in: Play now, the number pad, Delete asks first', async ({ page }, info) => {
  await openDemo(page);
  await clockTab(page, isPhone(info)).click();
  await set(page).getByRole('button', { name: /^Change Wake up at 7:00/ }).click();
  const wake = form(page, 'Wake up');
  await wake.getByRole('button', { name: '5 minutes later' }).click();
  await wake.getByRole('button', { name: '7:05, type a time' }).click();
  for (const d of ['0', '6', '3', '0']) await page.getByRole('button', { name: d, exact: true }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(wake.getByRole('button', { name: '6:30, type a time' })).toBeVisible();
  await wake.getByRole('button', { name: 'More' }).click();
  await expect(wake.getByRole('button', { name: '80 %, type a number' })).toBeVisible();
  await wake.getByRole('button', { name: '1 hour' }).click();
  await shot(page, info.project.name, 'wake-more');
  await wake.getByRole('button', { name: 'Save' }).click();
  await expect(set(page).getByRole('button', { name: /^Change Wake up at 6:30/ })).toBeVisible();
  // A name somebody gave stays.
  expect((await automations(page)).find((a) => a.id === 'demo-wake')).toMatchObject({ name: 'School mornings', offAfterMin: 60 });

  await set(page).getByRole('button', { name: /^Change Wake up at 6:30/ }).click();
  await wake.getByRole('button', { name: 'Play now' }).click();
  await wake.getByRole('button', { name: 'Stop' }).click();
  await wake.getByRole('button', { name: 'Delete' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Delete “Wake up at 6:30”?');
  await ask.getByRole('button', { name: 'Keep it' }).click();
  await expect(wake).toBeVisible();
  await wake.getByRole('button', { name: 'Delete' }).click();
  await ask.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(wake).toHaveCount(0);
  expect((await automations(page)).some((a) => a.id === 'demo-wake')).toBe(false);
});

test('go to sleep, every day and through the day', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openDemo(page);
  await clockTab(page, isPhone(info)).click();
  await expect(set(page)).toBeVisible();
  await shot(page, info.project.name, 'clock');
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Go to sleep', exact: true }).click();
  const sleep = form(page, 'Go to sleep');
  await expect(sleep).toContainText('It starts to get darker at 20:30. At 20:50 it is off.');
  await sleep.getByRole('button', { name: 'Night light' }).click();
  await shot(page, info.project.name, 'sleep');
  await sleep.getByRole('button', { name: 'Try it' }).click();
  await expect(sleep).toContainText('Look: the lamps in Bedroom changed.');
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().home!.lights.filter((l) => l.roomId === 'bedroom' && l.on).map((l) => l.brightness))).toContain(1);
  await sleep.getByRole('button', { name: 'Save' }).click();
  await expect(set(page).getByRole('button', { name: /^Change Go to sleep at 20:30, Bedroom · every day/ })).toBeVisible();

  await page.getByRole('button', { name: 'Every day', exact: true }).first().click();
  const every = form(page, 'Every day');
  await expect(every.getByRole('button', { name: 'Evening' })).toHaveAttribute('aria-pressed', 'true');
  await every.getByRole('group', { name: 'When?' }).getByRole('button', { name: 'Sunset', exact: true }).click(); // a scene is called Sunset too
  await every.getByRole('button', { name: '15 minutes later' }).click();
  await expect(every).toContainText('15 min after sunset');
  await every.getByRole('button', { name: 'Off', exact: true }).click();
  await every.getByRole('button', { name: 'Kitchen' }).click();
  await every.getByRole('switch', { name: 'Turn off later' }).click();
  await shot(page, info.project.name, 'every-day');
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await every.getByRole('button', { name: 'Change through the day' }).click();
  const day = form(page, 'Change through the day');
  await expect(day.getByTestId('clock-slot')).toHaveCount(4);
  await expect(day).toContainText('Only lamps that are on change.');
  await expect(day.getByRole('combobox', { name: 'Light at 7:00' })).toHaveValue('morning');
  await expect(day.getByRole('combobox', { name: 'Light at 22:00' })).toHaveValue('sleepy');
  await day.getByRole('button', { name: 'Add a time' }).click();
  await expect(day.getByTestId('clock-slot')).toHaveCount(5);
  await day.getByRole('button', { name: 'Remove the time at 0:00' }).click();
  await shot(page, info.project.name, 'day');
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await day.getByRole('button', { name: 'Save' }).click();
  await expect(set(page).getByRole('button', { name: /^Change Change through the day, Kitchen · every day/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('leaving, the daylight row and the Hue app’s own', async ({ page }, info) => {
  await openDemo(page);
  await clockTab(page, isPhone(info)).click();
  await page.getByRole('button', { name: 'I’m leaving' }).click();
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().home!.lights.filter((l) => l.on).length)).toBe(0);
  await page.getByRole('button', { name: 'I’m home' }).click();
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().home!.lights.filter((l) => l.on).length)).toBeGreaterThan(0);

  const hue = page.getByRole('list', { name: 'Made in the Hue app' });
  const night = hue.getByRole('switch', { name: 'Hall night light' });
  await night.click();
  await expect(night).toHaveAttribute('aria-checked', 'false');
  await night.scrollIntoViewIfNeeded();
  await shot(page, info.project.name, 'hue-app');
  await hue.getByRole('button', { name: 'Delete Hall night light' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(hue).toHaveCount(0);

  await page.getByRole('button', { name: /^Follow the daylight/ }).click();
  await expect(page).toHaveURL(/\/settings\/sun$/);
});

test('Back closes a form and stays where you are; the Rooms list keeps its place', async ({ page }, info) => {
  const errors = watchErrors(page);
  await openDemo(page);
  await clockTab(page, isPhone(info)).click();
  await page.getByRole('button', { name: 'Wake up', exact: true }).click();
  const wake = form(page, 'Wake up');
  await wake.getByRole('button', { name: '7:00, type a time' }).click();
  await page.getByRole('button', { name: '7', exact: true }).click();
  await expect(page.locator('.number-big')).toHaveText('07:00');
  await page.goBack();
  await expect(wake.getByRole('button', { name: '7:00, type a time' })).toBeVisible();
  await page.goBack();
  await expect(wake).toHaveCount(0);
  await expect(page).toHaveURL(/\/clock$/);

  // The Hue app's own scenes of the room can be picked.
  await page.getByRole('button', { name: 'Every day', exact: true }).first().click();
  const every = form(page, 'Every day');
  const own = every.getByRole('group', { name: 'Scenes from the Hue app' });
  await own.getByRole('button', { name: 'Northern lights' }).click();
  await own.scrollIntoViewIfNeeded();
  await shot(page, info.project.name, 'hue-scenes');
  expect(await small(page)).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await every.getByRole('button', { name: 'Back' }).click();

  await tabs(page, isPhone(info)).getByRole('button', { name: 'Rooms' }).click();
  const list = page.locator('.rooms-page');
  // The last room, not a group of lamps.
  const open = page.locator('.room-panel:not(:has(.rooms-group-mark))').getByRole('button', { name: /^Open: colour and warmth/ }).last();
  await open.scrollIntoViewIfNeeded();
  const was = await list.evaluate((e) => e.scrollTop);
  expect(was).toBeGreaterThan(0);
  await open.click();
  await page.getByRole('button', { name: 'Change room' }).click();
  await expect(page.getByRole('heading', { name: 'Which lamps?' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Change room' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/rooms$/);
  await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBeGreaterThan(was - 40);
  expect(errors).toEqual([]);
});

test('on a small phone a countdown shows where it was started, the “Saved” words go, and Back closes only the number pad', async ({ page }, info) => {
  test.skip(!isPhone(info), 'a phone screen');
  await page.setViewportSize({ width: 375, height: 667 });
  await openDemo(page);
  await clockTab(page, true).click();
  await page.getByRole('button', { name: 'Wake up', exact: true }).click();
  await form(page, 'Wake up').getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.clock-done')).toBeVisible();

  await page.getByRole('button', { name: 'Other' }).click();
  await expect(page.getByRole('heading', { name: 'How many minutes?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Done' })).toBeInViewport({ ratio: 0.99 });
  await shot(page, info.project.name, 'small-pad');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'How many minutes?' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '30 minutes' })).toBeVisible();

  await page.getByRole('button', { name: '30 minutes' }).click();
  await expect(page.getByTestId('clock-going')).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('.clock-done')).toHaveCount(0);
  await shot(page, info.project.name, 'small-timer');
});
