import { expect, test, type Page } from './test';
import { goTo, isPhone, SHOTS, signedIn } from './helpers';

const idToken = `x.${Buffer.from(JSON.stringify({ email: 'me@example.com' })).toString('base64url')}.y`;

/** A deployed-looking app: real /config.json, Cognito and the API stubbed at the network. */
async function deployed(page: Page, opts: { firstSignIn?: boolean } = {}) {
  const seen: string[] = [];
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,x-amz-target,x-amz-user-agent', 'access-control-allow-methods': 'POST' };
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const r = { request: () => route.request(), fulfill: (o: { status?: number; json: unknown }) => route.fulfill({ ...o, headers: cors }) };
    const target = r.request().headers()['x-amz-target']!.split('.').pop()!;
    const body = r.request().postDataJSON();
    seen.push(target);
    const ok = { AuthenticationResult: { AccessToken: 'acc', ExpiresIn: 3600, IdToken: idToken, RefreshToken: 'ref' } };
    if (target === 'InitiateAuth') {
      if (body.AuthParameters.PASSWORD === 'wrong') return r.fulfill({ status: 400, json: { __type: 'NotAuthorizedException', message: 'Incorrect username or password.' } });
      return r.fulfill({ json: opts.firstSignIn ? { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 's' } : ok });
    }
    if (target === 'RespondToAuthChallenge') return r.fulfill({ json: ok });
    return r.fulfill({ json: {} });
  });
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue: { linked: false, clientConfigured: false } } }));
  await page.route('**/api/layout', (r) => r.fulfill({ status: 404, json: { error: { code: 'no_layout', message: 'No layout has been saved yet.' } } }));
  return seen;
}

test('sign-in screen is Lumen’s own, and works', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const seen = await deployed(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your home, lit.' })).toBeVisible();
  const submit = page.getByRole('button', { name: 'Sign in' });
  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('Enter the email address you sign in with.');
  await page.reload();
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-signin.png` });

  await page.getByLabel('Email').fill('me@example.com');
  await page.getByLabel('Password', { exact: true }).fill('wrong');
  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('That email and password don’t match.');

  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByLabel('Password', { exact: true }).fill('Correct-horse-1');
  await page.getByLabel('Password', { exact: true }).press('Enter');
  // Signed in, no bridge yet: Getting started is the first stop (on a computer it is open beside the Settings list).
  await expect(page.getByRole('heading', { level: 1, name: isPhone(info) ? 'Getting started' : 'Settings' })).toBeVisible();
  expect(seen).toContain('InitiateAuth');
  expect(errors).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('first sign-in: choose a password against live rules', async ({ page }, info) => {
  await deployed(page, { firstSignIn: true });
  await page.goto('/');
  await page.getByLabel('Email').fill('me@example.com');
  await page.getByLabel('Password', { exact: true }).fill('Temporary-1!');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Make your own password' })).toBeVisible();
  const save = page.getByRole('button', { name: 'Save and start' });
  await page.getByLabel('New password').fill('short');
  await save.click();
  await expect(page.getByRole('alert')).toHaveText('Your password needs everything on the list.');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-signin-newpassword.png` });
  await page.getByLabel('New password').fill('A-much-better-Passw0rd');
  await expect(page.locator('.auth-rules li[data-met="true"]')).toHaveCount(5);
  await save.click();
  await expect(page.getByRole('heading', { level: 1, name: isPhone(info) ? 'Getting started' : 'Settings' })).toBeVisible();
});

test('forgot password: code by email, new password, back to sign in', async ({ page }, info) => {
  const seen = await deployed(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
  await page.getByLabel('Email').fill('me@example.com');
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.getByLabel('Code from the email').fill('123456');
  await page.getByLabel('New password').fill('A-much-better-Passw0rd');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-signin-reset.png` });
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByRole('status')).toHaveText('Password changed. Sign in with your new one.');
  await expect(page.getByLabel('Email')).toHaveValue('me@example.com');
  expect(seen).toEqual(['ForgotPassword', 'ConfirmForgotPassword']);
});

/** Everything on the card that is pressed is at least 48 px high, and nothing runs off the side. */
async function easyToPress(page: Page) {
  for (const el of await page.locator('.auth-card').locator('button, a, input:not([type=checkbox], [hidden]), label.consent-tick').all()) {
    expect((await el.boundingBox())!.height, await el.evaluate((e) => e.outerHTML.slice(0, 90))).toBeGreaterThanOrEqual(47.5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

test('make an account: the box, the emailed code, the tick is recorded and they are in', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const seen = await deployed(page);
  const ticks: unknown[] = [];
  await page.route('**/api/consent', (r) => {
    ticks.push([r.request().method(), r.request().postDataJSON()]);
    return r.fulfill({ json: { consent: { subscribed: true, exempt: false, version: '1', at: null, how: 'signup' } } });
  });
  await page.goto('/');
  await easyToPress(page);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-signup-start.png` });
  await page.getByRole('button', { name: 'Make an account' }).click();
  await expect(page.getByRole('heading', { name: 'Make an account' })).toBeVisible();

  const make = page.getByRole('button', { name: 'Make my account' });
  await page.getByLabel('Your name').fill('Kim');
  await page.getByLabel('Email', { exact: true }).fill('me@example.com');
  await page.getByLabel('Password', { exact: true }).fill('A-much-better-Passw0rd');
  const tick = page.getByRole('checkbox', { name: 'Lumen is free. In return, you get emails from Lumen' });
  await expect(tick).not.toBeChecked();
  await make.click();
  await expect(page.getByRole('alert')).toHaveText('Tick the box first.');
  expect(seen).toEqual([]);
  await easyToPress(page);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-signup.png`, fullPage: true });
  await tick.check();
  await make.click();

  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  // A phone may load Lumen again while somebody is in their email: the code screen is still there.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.getByRole('button', { name: 'Send a new code' }).click();
  await expect(page.getByRole('status')).toHaveText('New code sent. Use the newest one.');
  await easyToPress(page);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-signup-code.png` });
  await page.getByLabel('6-digit code').fill('123456');
  await page.getByRole('button', { name: 'Finish' }).click();
  // The reload forgot the password (it is never stored): they type it once.
  await expect(page.getByRole('status')).toHaveText('Your account is ready. Type your password.');
  await page.getByLabel('Password', { exact: true }).fill('A-much-better-Passw0rd');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: isPhone(info) ? 'Getting started' : 'Settings' })).toBeVisible();
  expect(seen).toEqual(['SignUp', 'ResendConfirmationCode', 'ConfirmSignUp', 'InitiateAuth']);
  expect(ticks).toEqual([['PUT', { subscribed: true, version: '1', how: 'signup' }]]);
  expect(errors).toEqual([]);
});

/** What the running store says: the demo home must never stand in for somebody's own. */
const mode = (page: Page) => page.evaluate(() => window.__lumenStore!.get().mode);

test('opened with no internet: their own Lumen that can’t be reached, never the demo, and it goes on by itself', async ({ page }, info) => {
  const settings = page.getByRole('heading', { level: 1, name: isPhone(info) ? 'Getting started' : 'Settings' });
  await signedIn(page, { hue: { linked: false, clientConfigured: true } });
  await page.goto('/');
  await expect(settings).toBeVisible();
  let online = false;
  // Asked before the stubs under it: the page itself still loads, as from the service worker.
  for (const url of ['**/config.json', '**/api/**', 'https://cognito-idp.eu-north-1.amazonaws.com/']) {
    await page.route(url, (r) => (online ? r.fallback() : r.abort('internetdisconnected')));
  }
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Can\'t reach your home right now' })).toBeVisible();
  expect(await mode(page)).toBe('hue');
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(settings).toBeVisible();
});

test('the very first start with no internet says so, and starts when it is back', async ({ page }) => {
  let online = false;
  await deployed(page);
  await page.route('**/config.json', (r) => (online ? r.fallback() : r.abort('internetdisconnected')));
  await page.goto('/?invite=1#email=me@example.com');
  await expect(page.getByRole('heading', { name: 'Can\'t reach Lumen right now' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  online = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  // The invite is not lost on the way.
  await expect(page.getByRole('heading', { name: 'Welcome to Lumen' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue('me@example.com');
  await expect(page).toHaveURL(/\/$/);
});

test('somebody invited ticks the emails box once, by hand, and is in', async ({ page }, info) => {
  await signedIn(page);
  let subscribed = false;
  const sent: unknown[] = [];
  const consent = () => ({ subscribed, exempt: false, version: subscribed ? '1' : null, at: null, how: subscribed ? 'retick' : null });
  await page.route('**/api/me', (r) => r.fulfill({ json: { user: { sub: 'u', email: 'me@example.com' }, hue: { linked: false, clientConfigured: true }, consent: consent() } }));
  await page.route('**/api/consent', (r) => {
    sent.push([r.request().method(), r.request().postDataJSON()]);
    subscribed = true;
    return r.fulfill({ json: { consent: consent() } });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Tick the box to start' })).toBeVisible();
  const tick = page.getByRole('checkbox', { name: 'Lumen is free. In return, you get emails from Lumen' });
  await expect(tick).not.toBeChecked();
  await expect(page.getByRole('navigation')).toHaveCount(0); // nothing of a home to press yet
  // The browser has drawn it: right after a page with the 3D home, Chromium takes no picture before the first frame.
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-consent.png` });
  for (const el of await page.locator('.auth-card').locator('button, label').all()) {
    expect((await el.boundingBox())!.height, await el.textContent() ?? '').toBeGreaterThanOrEqual(47.5);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Tick the box first. Then press Start.');
  expect(sent).toEqual([]);

  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByRole('alertdialog')).toContainText('gone for good');
  // It rises into place first: a picture before that shows no question.
  await page.locator('.confirm-backdrop').evaluate((e) => Promise.all(e.getAnimations({ subtree: true }).map((x) => x.finished)));
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-consent-delete.png` });
  await page.getByRole('button', { name: 'Keep my account' }).click();

  await tick.check();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: isPhone(info) ? 'Getting started' : 'Settings' })).toBeVisible();
  expect(sent).toEqual([['PUT', { subscribed: true, version: '1', how: 'retick' }]]);
});

test('with no bridge, Getting started comes first once: a try-again on the Plan stays on the Plan', async ({ page }, info) => {
  await signedIn(page, { hue: { linked: false, clientConfigured: true } });
  await page.goto('/');
  await expect(page).toHaveURL(/\/settings\/start$/);
  await goTo(page, 'Plan', isPhone(info));
  await expect(page).toHaveURL(/\/plan$/);
  await page.evaluate(() => window.__lumenStore!.retry());
  await expect(page.locator('.splash')).toHaveCount(0);
  await expect(page).toHaveURL(/\/plan$/);
});
