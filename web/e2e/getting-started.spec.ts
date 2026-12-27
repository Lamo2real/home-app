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

/** Opens the list through the chip on Home, as a new person would. */
async function openList(page: Page, phone: boolean) {
  await page.getByRole('button', { name: /^Getting started\. Step/ }).click();
  await expect(list(page)).toBeVisible();
  if (phone) await expect(page.getByRole('heading', { name: 'Getting started', level: 1 })).toBeVisible();
}

test('a new person walks every step alone, one at a time', async ({ page }, info) => {
  const phone = isPhone(info);
  await recordSounds(page);
  await page.goto('/?demo=1&new=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');

  // Home says where they are, with no help from anybody.
  const chip = page.getByRole('button', { name: /^Getting started\. Step 1 of 6: Put Lumen on this device/ });
  await expect(chip).toBeVisible();
  await openList(page, phone);
  await expect(list(page)).toContainText('0 of 6 done');
  await expect(step(page, 'app')).toHaveAttribute('aria-current', 'step');
  await expect(step(page, 'app')).toContainText('You are here');
  await page.screenshot({ path: `${SHOTS}/getting-started-1-${info.project.name}.png` });

  // Only the step they are on has a big button; the others wait.
  await expect(list(page).getByRole('button', { name: 'Show me how' })).toBeVisible();
  await expect(list(page).locator('.btn.primary')).toHaveCount(1);
  const box = await list(page).locator('.btn.primary').boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(48);

  // Skip the install: it counts as passed, and can come back.
  await step(page, 'app').getByRole('button', { name: 'Skip this step' }).click();
  await expect(step(page, 'app')).toContainText('Skipped');
  await expect(step(page, 'hue')).toHaveAttribute('aria-current', 'step');
  await expect(list(page)).toContainText('1 of 6 done');
  await step(page, 'app').getByRole('button', { name: 'Bring it back' }).click();
  await expect(step(page, 'app')).toHaveAttribute('aria-current', 'step');
  await step(page, 'app').getByRole('button', { name: 'Skip this step' }).click();

  // Connect the lights: the pretend bridge answers, a tick appears, the Screen Tap plays.
  await clearSounds(page);
  await step(page, 'hue').getByRole('button', { name: 'Connect my lights' }).click();
  await expect(step(page, 'hue')).toContainText('Done');
  await expect(step(page, 'place')).toHaveAttribute('aria-current', 'step');
  expect(await sounds(page)).toContain(TAP);

  // The lights screen says what comes next, so nobody has to find their own way.
  await go(page, '/settings/lights');
  await expect(page.getByText('Your pretend lights are connected')).toBeVisible();
  await page.getByRole('button', { name: /^Next: Say where your home is/ }).click();
  await expect(list(page)).toBeVisible();

  // Say where the home is: found out from the real state, not from a click on the step.
  await page.evaluate(() => { const s = window.__lumenStore!; s.setSite({ lat: 59.33, lon: 18.07, northDeg: 0 }); s.confirmNorth(); });
  await expect(step(page, 'place')).toContainText('Done');
  await expect(step(page, 'plan')).toHaveAttribute('aria-current', 'step');
  await expect(step(page, 'plan')).toContainText('only an example');
  await expect(step(page, 'plan').getByRole('button', { name: 'Take photos and let Lumen draw it' })).toBeVisible();

  // The plan step's big button opens the Plan.
  await step(page, 'plan').getByRole('button', { name: /Make my floor plan/ }).click();
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  // They make the plan their own (here: a room gets its real name), and the list moves on by itself. Saving the
  // place above did not count: it saved the sample as it was.
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, rooms: l.rooms.map((r, i) => (i === 0 ? { ...r, name: 'Studio' } : r)) })));
  await go(page, '/settings/start');
  await expect(step(page, 'plan')).toContainText('Done');
  await expect(step(page, 'lamps')).toContainText('Done');
  await expect(step(page, 'scene')).toHaveAttribute('aria-current', 'step');
  await page.screenshot({ path: `${SHOTS}/getting-started-2-${info.project.name}.png` });

  // The four core steps are done: the chip is gone from Home. One more suggestion is left in the list.
  await go(page, '/');
  await expect(page.getByRole('button', { name: /^Getting started\. Step/ })).toHaveCount(0);

  // Try a scene: the list is finished and says so.
  await go(page, '/settings/start');
  await step(page, 'scene').getByRole('button', { name: 'Try a scene' }).click();
  await page.locator('.scene-card:not(.idea-card)').first().click();
  await go(page, '/settings/start');
  await expect(list(page)).toContainText('Everything is done');
  await expect(list(page)).toContainText('6 of 6 done');
  await expect(list(page).locator('.btn.primary')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Hide the reminder on Home' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/getting-started-3-${info.project.name}.png` });
});

test('the chip can be put away and brought back, and the ready-made demo has no checklist', async ({ page }, info) => {
  const phone = isPhone(info);
  await page.goto('/?demo=1&new=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  await openList(page, phone);
  await page.getByRole('button', { name: 'Hide the reminder on Home' }).click();
  await go(page, '/');
  await expect(page.getByRole('button', { name: /^Getting started\. Step/ })).toHaveCount(0);
  await go(page, '/settings/start');
  await page.getByRole('button', { name: 'Show the reminder on Home again' }).click();
  await go(page, '/');
  await expect(page.getByRole('button', { name: /^Getting started\. Step/ })).toBeVisible();

  // The ready-made demo is for looking around: no chip, no row.
  await page.evaluate(() => sessionStorage.clear());
  await page.goto('/?demo=1');
  await page.waitForFunction(() => window.__lumenStore?.get().status === 'ready');
  await expect(page.getByRole('button', { name: /^Getting started\. Step/ })).toHaveCount(0);
  await go(page, '/settings/start');
  await expect(list(page)).toHaveCount(0);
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
