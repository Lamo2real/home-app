/** Making an account (docs/SIGNUP.md "What a new person does"): the form, the emailed code, and the kept tick. */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Auth } from '../src/auth/auth';
import { CONSENT_VERSION, CONSENT_WORDING, keepTick, keptTick, sendTick } from '../src/lib/consent';
import { SignIn } from '../src/ui/SignIn';
import { memoryStorage } from './fake-provider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Answer = { status?: number; json: unknown; wait?: Promise<void> };
const no = (__type: string, message = ''): Answer => ({ status: 400, json: { __type, message } });
const idToken = `x.${btoa(JSON.stringify({ email: 'kim@example.com' })).replace(/=+$/, '')}.y`;
const tokens: Answer = { json: { AuthenticationResult: { AccessToken: 'a', ExpiresIn: 3600, IdToken: idToken, RefreshToken: 'r' } } };
const GOOD = 'A-much-better-Passw0rd';

/** Cognito: what each call gets back (the default is a plain yes), and everything that was asked. */
let answers: Record<string, Answer[]>;
let calls: [string, Record<string, unknown>][];
const fetcher = (async (_url: RequestInfo | URL, init?: RequestInit) => {
  const target = String((init!.headers as Record<string, string>)['X-Amz-Target']).split('.').pop()!;
  calls.push([target, JSON.parse(String(init!.body))]);
  const r = answers[target]?.shift() ?? (target === 'InitiateAuth' ? tokens : { json: {} });
  await r.wait;
  return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
}) as typeof fetch;
const asked = () => calls.map(([t]) => t);

let root: Root;
let box: HTMLElement;
const onSignedIn = vi.fn();
const button = (name: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === name)!;
const input = (label: string) => box.querySelector<HTMLInputElement>(`#${CSS.escape([...box.querySelectorAll('label')].find((l) => l.textContent === label)!.htmlFor)}`)!;
const tickBox = () => box.querySelector<HTMLInputElement>('input[type=checkbox]')!;
const press = (name: string) => act(async () => { button(name).click(); });
const alert = () => box.querySelector('[role=alert]')!.textContent;
const heading = () => box.querySelector('h1')!.textContent;
function type(label: string, value: string) {
  const el = input(label);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function open() {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
  await act(async () => root.render(createElement(SignIn, { auth, onSignedIn })));
}
async function close() { await act(async () => root.unmount()); box.remove(); }

/** From the sign-in screen to a filled-in form. */
async function fill(tick = true) {
  await press('Make an account');
  type('Your name', ' Kim  Berg ');
  type('Email', 'Kim@Example.com');
  type('Password', GOOD);
  if (tick) await act(async () => { tickBox().click(); });
}

async function typeCode() {
  type('6-digit code', '123 456');
  await press('Finish');
}

beforeEach(async () => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/[^\w-]/g, '\\$&') });
  onSignedIn.mockReset();
  answers = {};
  calls = [];
  await open();
});
afterEach(async () => { await close(); vi.unstubAllGlobals(); });

describe('the form', () => {
  it('asks for each thing in turn and sends nothing until the box is ticked', async () => {
    await press('Make an account');
    expect(tickBox().checked).toBe(false);
    expect(tickBox().closest('label')!.textContent).toBe(CONSENT_WORDING);
    await press('Make my account');
    expect(alert()).toBe('Type your name.');
    type('Your name', 'Kim');
    await press('Make my account');
    expect(alert()).toBe('Type your email, like name@example.com.');
    type('Email', 'kim@example.com');
    type('Password', 'short');
    await press('Make my account');
    expect(alert()).toBe('Your password needs everything on the list.');
    type('Password', GOOD);
    await press('Make my account');
    expect(alert()).toBe('Tick the box first.');
    expect(calls).toEqual([]);
  });

  it('makes the account, takes the code and signs the person in, with the tick kept for the API', async () => {
    await fill();
    await press('Make my account');
    expect(calls[0]).toEqual(['SignUp', {
      ClientId: 'c', Username: 'kim@example.com', Password: GOOD, UserAttributes: [{ Name: 'name', Value: 'Kim Berg' }],
    }]);
    expect(heading()).toBe('Check your email');
    expect(box.textContent).toContain('kim@example.com');
    expect(keptTick()).toEqual({ email: 'kim@example.com', version: CONSENT_VERSION, code: true });
    expect(sessionStorage.getItem('lumen.signup')).not.toContain(GOOD);
    await typeCode();
    expect(calls[1]).toEqual(['ConfirmSignUp', { ClientId: 'c', Username: 'kim@example.com', ConfirmationCode: '123456' }]);
    expect(asked()).toEqual(['SignUp', 'ConfirmSignUp', 'InitiateAuth']);
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it('a wrong code says so and can be typed again; a new one can be sent', async () => {
    answers.ConfirmSignUp = [no('CodeMismatchException')];
    await fill();
    await press('Make my account');
    await typeCode();
    expect(alert()).toBe('That code isn’t right. Check it and try again.');
    await press('Send a new code');
    expect(asked().at(-1)).toBe('ResendConfirmationCode');
    expect(box.querySelector('[role=status]')!.textContent).toBe('New code sent. Use the newest one.');
    expect(input('6-digit code').value).toBe('');
    await typeCode();
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it('an address that has an account says to sign in, and keeps no tick', async () => {
    answers.SignUp = [no('UsernameExistsException', 'An account with the given email already exists.')];
    answers.InitiateAuth = [no('NotAuthorizedException', 'Incorrect username or password.')];
    answers.ResendConfirmationCode = [no('InvalidParameterException', 'User is already confirmed.')];
    await fill();
    await press('Make my account');
    expect(alert()).toBe('You already have an account. Sign in.');
    expect(keptTick()).toBeNull();
    await press('Sign in');
    expect(heading()).toBe('Your home, lit.');
    expect(input('Email').value).toBe('Kim@Example.com');
  });

  it('somebody who started before and never typed the code gets a new one', async () => {
    answers.SignUp = [no('UsernameExistsException')];
    answers.InitiateAuth = [no('UserNotConfirmedException')];
    await fill();
    await press('Make my account');
    expect(asked()).toEqual(['SignUp', 'InitiateAuth', 'ResendConfirmationCode']);
    expect(heading()).toBe('Check your email');
    expect(keptTick()?.code).toBe(true);
  });

  it('somebody who started with another password, never finished, is not stuck', async () => {
    answers.SignUp = [no('UsernameExistsException')];
    answers.InitiateAuth = [no('NotAuthorizedException', 'Incorrect username or password.'), no('NotAuthorizedException')];
    await fill();
    await press('Make my account');
    expect(heading()).toBe('Check your email');
    // The account keeps its first password: the new one does not open it, and the screen says what to do.
    await typeCode();
    expect(box.querySelector('[role=status]')!.textContent).toContain('press Forgot password');
  });

  it('a refused new code still shows the code screen: an earlier code works', async () => {
    answers.InitiateAuth = [no('UserNotConfirmedException')];
    answers.ResendConfirmationCode = [no('LimitExceededException', 'Attempt limit exceeded, please try after some time.')];
    type('Email', 'kim@example.com');
    type('Password', GOOD);
    await press('Sign in');
    expect(heading()).toBe('Check your email');
    expect(alert()).toBe('Too many attempts. Wait a few minutes and try again.');
    await typeCode();
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it('Back waits while something is on its way', async () => {
    let answer!: () => void;
    answers.SignUp = [{ json: {}, wait: new Promise<void>((ok) => { answer = ok; }) }];
    await fill();
    await press('Make my account');
    expect(button(' Back').disabled).toBe(true);
    await act(async () => { answer(); });
    expect(heading()).toBe('Check your email');
    expect(button(' Back').disabled).toBe(false);
  });

  it('the daily email limit and closed sign-up say what to do', async () => {
    answers.SignUp = [no('LimitExceededException', 'Exceeded daily email limit for the operation.'), no('NotAuthorizedException', 'SignUp is not permitted for this user pool')];
    await fill();
    await press('Make my account');
    expect(alert()).toBe('Lumen can’t send more emails today. Try again tomorrow.');
    await press('Make my account');
    expect(alert()).toBe('New accounts are closed right now. Try again later.');
  });
});

describe('coming back', () => {
  it('signing in before typing the code sends a new one and asks for it', async () => {
    answers.InitiateAuth = [no('UserNotConfirmedException', 'User is not confirmed.')];
    type('Email', 'kim@example.com');
    type('Password', GOOD);
    await press('Sign in');
    expect(asked()).toEqual(['InitiateAuth', 'ResendConfirmationCode']);
    expect(heading()).toBe('Check your email');
    await typeCode();
    expect(onSignedIn).toHaveBeenCalledTimes(1);
  });

  it('a reload on the code screen comes back to it, then asks for the password once', async () => {
    await fill();
    await press('Make my account');
    await close();
    await open();
    expect(heading()).toBe('Check your email');
    await typeCode();
    expect(heading()).toBe('Your home, lit.');
    expect(box.querySelector('[role=status]')!.textContent).toBe('Your account is ready. Type your password.');
    expect(input('Email').value).toBe('kim@example.com');
    expect(keptTick()).toEqual({ email: 'kim@example.com', version: CONSENT_VERSION, code: false });
  });

  it('a code already used: a new one is not sent, they sign in', async () => {
    answers.ResendConfirmationCode = [no('InvalidParameterException', 'User is already confirmed.')];
    await fill();
    await press('Make my account');
    await press('Send a new code');
    expect(box.querySelector('[role=status]')!.textContent).toBe('Your account is ready. Sign in.');
  });
});

describe('the kept tick', () => {
  const request = vi.fn();
  // Braces: a function handed back from beforeEach is run as the clean-up, and this mock is one.
  beforeEach(() => { request.mockReset().mockResolvedValue({}); });

  it('is recorded once, as the sign-up tick, for the person who ticked', async () => {
    keepTick('Kim@Example.com', false);
    await sendTick({ request }, 'someone@else.com');
    expect(request).not.toHaveBeenCalled();
    await sendTick({ request }, 'kim@example.com');
    expect(request).toHaveBeenCalledWith('PUT', '/consent', { subscribed: true, version: CONSENT_VERSION, how: 'signup' }, expect.anything());
    await sendTick({ request }, 'kim@example.com');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('a failure does not stop the sign-in: the gate asks', async () => {
    request.mockRejectedValue(new Error('offline'));
    keepTick('kim@example.com', false);
    await expect(sendTick({ request }, 'kim@example.com')).resolves.toBeUndefined();
    expect(keptTick()).toBeNull();
  });
});
