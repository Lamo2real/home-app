import { expect, test, type Page } from './test';
import { isPhone, SHOTS } from './helpers';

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
