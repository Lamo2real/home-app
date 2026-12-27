/**
 * Getting started (docs/GETTING-STARTED.md): a new person's whole journey in the new-person demo (`?demo=1&new=1`),
 * and the self-service answers when the usual things go wrong. Nothing here reaches real Hue, AWS or email.
 */
import { clearSounds, isPhone, recordSounds, SHOTS, signedIn, sounds, TAP } from './helpers';
import { expect, test, type Page } from './test';

const list = (page: Page) => page.getByTestId('setup');
/** Goes to a page inside the app, without a reload: the demo keeps its state in memory, like the real app keeps it on the server. */
const go = (page: Page, path: string) => page.evaluate((p) => { history.pushState(null, '', p); dispatchEvent(new PopStateEvent('popstate')); }, path);
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`);

const chipOf = (page: Page) => page.getByRole('button', { name: /^Start here:/ });

/** Opens the list through the chip on Home, as a new person would. */
async function openList(page: Page, phone: boolean) {
  await chipOf(page).click();
  await expect(list(page)).toBeVisible();
  if (phone) await expect(page.getByRole('heading', { name: 'Getting started', level: 1 })).toBeVisible();
}

test('a new person connects the lights, and that is all that is needed', async ({ page }, info) => {
  const phone = isPhone(info);
  await recordSounds(page);
  await page.goto('/?demo=1&new=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');

  // Home says the one thing to do, with no help from anybody.
  await expect(chipOf(page)).toHaveAccessibleName('Start here: Connect your lights');
  // The whole of its words, never cut off.
  expect(await chipOf(page).locator('.chip-text').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await openList(page, phone);
  await expect(list(page).locator('[data-step]')).toHaveCount(4);
  await expect(list(page).locator('.setup-title')).toHaveText(['Connect your lights', 'Make your rooms', 'Say where you live', 'Put Lumen on this device']);
  await expect(list(page)).toContainText('Make it look like your home, if you like');
  await expect(list(page)).toContainText('You need the Hue Bridge, the small white box. Sign in with your Hue app account, then press Accept.');
  // Nothing is counted as still to do.
  await expect(list(page)).not.toContainText(' of 4');
  await page.screenshot({ path: `${SHOTS}/getting-started-1-${info.project.name}.png` });

  // One big key, and every row is big enough for a finger.
  await expect(list(page).locator('.btn.primary')).toHaveCount(1);
  expect((await list(page).locator('.btn.primary').boundingBox())!.height).toBeGreaterThanOrEqual(48);
  for (const row of await list(page).locator('.setup-row').all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(48);

  // Skipping the lights puts the reminder away, is never called done, and can come back.
  await step(page, 'hue').getByRole('button', { name: 'Skip this step' }).click();
  await expect(step(page, 'hue')).toContainText('Skipped');
  await expect(step(page, 'hue')).not.toContainText('Done');
  await go(page, '/');
  await expect(chipOf(page)).toHaveCount(0);
  await go(page, '/settings/start');
  await step(page, 'hue').getByRole('button', { name: 'Bring it back' }).click();

  // Connect the lights: the pretend bridge answers, a tick appears, the Screen Tap plays.
  await clearSounds(page);
  await step(page, 'hue').getByRole('button', { name: 'Connect my lights' }).click();
  await expect(step(page, 'hue')).toContainText('Done');
  await expect(list(page)).toContainText('Your lamps work.');
  await expect(list(page).locator('.btn.primary')).toHaveCount(1);
  expect(await sounds(page)).toContain(TAP);
  await page.screenshot({ path: `${SHOTS}/getting-started-2-${info.project.name}.png` });

  // The chip is gone from Home, whatever else is left.
  await go(page, '/');
  await expect(chipOf(page)).toHaveCount(0);

  // The lights screen leads straight to the lamps.
  await go(page, '/settings/lights');
  await expect(page.getByText('Your pretend lights are connected')).toBeVisible();
  await page.getByRole('button', { name: 'Try them' }).click();
  await expect(page).toHaveURL(/\/rooms$/);

  // Where you live: the row opens the page, and saving the place is enough. Found out from the real state.
  await go(page, '/settings/start');
  await step(page, 'place').getByRole('button').click();
  await expect(page).toHaveURL(/\/settings\/sun$/);
  await expect(page.getByRole('button', { name: 'I’m at home now' })).toBeVisible();
  await page.evaluate(() => window.__lumenStore!.setSite({ lat: 59.33, lon: 18.07 }));
  await go(page, '/settings/start');
  await expect(step(page, 'place')).toContainText('Done');

  // The rooms row opens the Plan. They make it their own (here: a room gets its real name), and it is ticked. Saving
  // the place above did not count: it saved the sample as it was.
  await expect(step(page, 'plan')).not.toContainText('Done');
  await step(page, 'plan').getByRole('button').click();
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, rooms: l.rooms.map((r, i) => (i === 0 ? { ...r, name: 'Studio' } : r)) })));
  await go(page, '/settings/start');
  await expect(step(page, 'plan')).toContainText('Done');
  await page.screenshot({ path: `${SHOTS}/getting-started-3-${info.project.name}.png` });
});

test('the whole new setup, by its own keys only: lights, a new lamp, rooms, place and this device', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'macbook-14' && info.project.name !== 'iphone-17', 'one of each is enough');
  const phone = isPhone(info);
  // Nothing outside this computer: the demo needs none of it.
  await page.route((url) => url.protocol.startsWith('http') && url.hostname !== 'localhost', (r) => r.abort('blockedbyclient'));
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 59.33, longitude: 18.07 });
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/easy-walk-${name}-${info.project.name}.png` });
  await page.goto('/?demo=1&new=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');

  await openList(page, phone);
  await list(page).getByRole('button', { name: 'Connect my lights' }).click();
  await list(page).getByRole('button', { name: 'Try them' }).click();
  await expect(page).toHaveURL(/\/rooms$/);

  // A new bulb: found, put in a room, and it is in that room on the plan too.
  await go(page, '/settings/lights');
  await page.getByRole('button', { name: 'Find new lamps' }).click();
  await page.getByRole('group', { name: /^Room for / }).getByRole('button', { name: 'Bedroom' }).click({ timeout: 20_000 });
  await expect(page.getByText('It is in Bedroom.')).toBeVisible();
  const rooms = () => page.evaluate(() => {
    const { layout } = window.__lumenStore!.get();
    return layout.fixtures.filter((f) => f.hueLightId === 'demo-new-lamp').map((f) => layout.rooms.find((r) => r.id === f.roomId)?.name);
  });
  await expect.poll(rooms).toEqual(['Bedroom']);
  await shot('1-found');

  await go(page, '/settings/start');
  await step(page, 'plan').getByRole('button').click();
  const card = page.getByTestId('plan-example');
  await expect(card).toContainText('This is an example home.');
  await expect(card.getByRole('button', { name: 'Use a picture of my floor plan' })).toBeInViewport({ ratio: 1 });
  await shot('2-example');
  // The other way in leads somewhere too.
  await card.getByRole('button', { name: 'Use a picture of my floor plan' }).click();
  await expect(page).toHaveURL(/\/plan\/import$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await shot('2b-picture');
  await go(page, '/plan');
  await card.getByRole('button', { name: 'Use my Hue rooms' }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText('These are your Hue rooms.')).toBeVisible();
  // Every lamp has its place, the new one in the room that was chosen.
  await expect(page.getByTestId('plan-lamps')).toHaveCount(0);
  await expect.poll(rooms).toEqual(['Bedroom']);
  await shot('3-rooms');

  await go(page, '/settings/start');
  await expect(step(page, 'plan')).toContainText('Done');
  await step(page, 'place').getByRole('button').click();
  await page.getByRole('button', { name: 'I’m at home now' }).click();
  await page.waitForFunction(() => !!window.__lumenStore?.get().layout.site);
  await go(page, '/settings/start');
  await expect(step(page, 'place')).toContainText('Done');
  await step(page, 'app').getByRole('button').click();
  await expect(page).toHaveURL(/\/settings\/app$/);
  await expect(page.getByTestId('setup')).toHaveCount(0);
  await shot('4-app');

  await go(page, '/');
  await expect(chipOf(page)).toHaveCount(0);
  await shot('5-home');
});

test('the chip can be put away and brought back, and the ready-made demo has no checklist', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.goto('/?demo=1&new=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  await openList(page, phone);
  await page.getByRole('button', { name: 'Hide the reminder on Home' }).click();
  await go(page, '/');
  await expect(chipOf(page)).toHaveCount(0);
  await go(page, '/settings/start');
  await page.getByRole('button', { name: 'Show the reminder on Home again' }).click();
  await go(page, '/');
  await expect(chipOf(page)).toBeVisible();

  // The ready-made demo is for looking around: no chip, no row.
  await page.evaluate(() => sessionStorage.clear());
  await page.goto('/?demo=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  await expect(chipOf(page)).toHaveCount(0);
  await go(page, '/settings/start');
  await expect(list(page)).toHaveCount(0);
});

test('Connect my lights in the list goes straight to Philips; without an address, to My lights', async ({ page }, info) => {
  test.skip(info.project.name !== 'macbook-14' && info.project.name !== 'iphone-17', 'one of each is enough');
  await signedIn(page, { hue: { linked: false, clientConfigured: true } });
  const asked: string[] = [];
  let fail = false;
  await page.route('**/api/**', (r) => {
    const url = r.request().url();
    if (url.includes('/api/me')) return r.fallback();
    if (url.includes('/api/hue/authorize')) {
      asked.push(url);
      // Never the real Philips: a page of this app stands in for theirs.
      return fail ? r.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }) : r.fulfill({ json: { url: '/settings/help?philips=stub' } });
    }
    return r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'x' } } });
  });
  await page.goto('/settings/start');
  await step(page, 'hue').getByRole('button', { name: 'Connect my lights' }).click();
  await expect(page).toHaveURL(/philips=stub/);
  expect(asked).toHaveLength(1);

  fail = true;
  await page.goto('/settings/start');
  await step(page, 'hue').getByRole('button', { name: 'Connect my lights' }).click();
  await expect(page).toHaveURL(/\/settings\/lights$/);
});

test('a Hue link that failed says what happened and what to check', async ({ page }, info) => {
  await signedIn(page, { hue: { linked: false, clientConfigured: true } });
  await page.route('**/api/**', (r) => (r.request().url().includes('/api/me') ? r.fallback() : r.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'x' } } })));
  await page.goto('/settings?hue=error&reason=link_button_failed');
  const alert = page.getByRole('alert').filter({ hasText: 'couldn’t find your Hue Bridge' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('same account');
  await expect(alert).not.toContainText('link_button_failed'.toUpperCase());
  // The error, one thing to try and the button: all on the screen without scrolling, on a phone too.
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Connect my lights' }).first()).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `${SHOTS}/getting-started-hue-error-${info.project.name}.png` });
});

test('an invite that ran out says exactly what to ask for, and copies the message', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-amz-target,x-amz-user-agent', 'access-control-allow-methods': 'POST' };
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ status: 400, headers: cors, json: { __type: 'NotAuthorizedException', message: 'Temporary password has expired and must be reset by an administrator.' } });
  });
  await page.goto('/?invite=1#email=kim%40example.com');
  await expect(page.getByRole('heading', { name: 'Welcome to Lumen' })).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill('Tiger-Lamp-River-47');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const help = page.getByTestId('expired-invite');
  await expect(help).toContainText('Send invite again');
  await expect(help).toContainText('Settings, People');
  await expect(help.getByRole('button', { name: 'Copy a message to send them' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/getting-started-expired-${info.project.name}.png` });
});

test('Help is in the order a new person needs it', async ({ page }, info) => {
  await page.goto('/settings/help?demo=1');
  const questions = page.locator('.help-q');
  await expect(questions.first()).toContainText('1. I got an email from Lumen');
  const all = (await questions.allTextContents()).map((q) => q.trim());
  expect(all.slice(0, 3)).toEqual(['1. I got an email from Lumen. What now?', 'The password in my email stopped working', '2. Connect your lights']);
  expect(all).toContain('5. Put Lumen on this device');
  void info;
});
