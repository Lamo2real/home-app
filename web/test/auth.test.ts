import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Auth, AuthError, PASSWORD_RULES, passwordProblem } from '../src/auth/auth';
import { memoryStorage } from './fake-provider';

type Call = { target: string; body: Record<string, any> };

function fakeCognito(handler: (target: string, body: Record<string, any>) => { status?: number; json: unknown } | 'offline') {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const target = String((init!.headers as Record<string, string>)['X-Amz-Target']).split('.').pop()!;
    const body = JSON.parse(String(init!.body));
    calls.push({ target, body });
    const r = handler(target, body);
    if (r === 'offline') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200 });
  });
  return { calls, fetcher: fetcher as unknown as typeof fetch };
}

const idToken = (email: string) => `x.${btoa(JSON.stringify({ email })).replace(/=+$/, '')}.y`;
const tokens = (extra: Record<string, unknown> = {}) => ({
  AuthenticationResult: { AccessToken: 'access-1', ExpiresIn: 3600, IdToken: idToken('me@example.com'), RefreshToken: 'refresh-1', ...extra },
});

describe('in-app sign-in', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('location', { assign: vi.fn() });
  });

  it('signs in with email and password, keeps only the refresh token on disk', async () => {
    const { calls, fetcher } = fakeCognito(() => ({ json: tokens() }));
    const auth = new Auth({ clientId: 'client' }, 'eu-north-1', fetcher);
    expect(await auth.signIn('  Me@Example.com ', 'pw')).toEqual({ kind: 'done' });
    expect(calls[0]).toEqual({ target: 'InitiateAuth', body: { ClientId: 'client', AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: 'me@example.com', PASSWORD: 'pw' } } });
    expect(await auth.accessToken()).toBe('access-1');
    expect(auth.email).toBe('me@example.com');
    const disk = localStorage.getItem('lumen.auth')!;
    expect(JSON.parse(disk)).toEqual({ refreshToken: 'refresh-1', email: 'me@example.com' });
    expect(disk).not.toContain('access-1');
  });

  it('a sign-in check that never answers gives up, and the next one asks again', async () => {
    vi.useFakeTimers();
    try {
      localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'r' }));
      const fetcher = vi.fn(() => new Promise<Response>(() => {}));
      const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher as unknown as typeof fetch);
      const first = expect(auth.accessToken()).rejects.toMatchObject({ code: 'network' });
      await vi.advanceTimersByTimeAsync(15_000);
      await first;
      void auth.accessToken().catch(() => undefined);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(auth.hasSession).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('first sign-in with a temporary password asks for a new one', async () => {
    const { calls, fetcher } = fakeCognito((t) => t === 'InitiateAuth'
      ? { json: { ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 's1' } }
      : { json: tokens() });
    const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    const step = await auth.signIn('me@example.com', 'Temp!');
    expect(step).toEqual({ kind: 'new_password', email: 'me@example.com', session: 's1' });
    expect(await auth.setNewPassword(step as never, 'A-good-Passw0rd')).toEqual({ kind: 'done' });
    expect(calls[1]!.body).toMatchObject({ ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 's1', ChallengeResponses: { USERNAME: 'me@example.com', NEW_PASSWORD: 'A-good-Passw0rd' } });
  });

  it('asks for an authenticator code when MFA is on', async () => {
    const { calls, fetcher } = fakeCognito((t) => t === 'InitiateAuth'
      ? { json: { ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: 's2' } } : { json: tokens() });
    const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    const step = await auth.signIn('me@example.com', 'pw');
    expect(step.kind).toBe('mfa');
    await auth.confirmMfa(step as never, '123 456');
    expect(calls[1]!.body.ChallengeResponses.SOFTWARE_TOKEN_MFA_CODE).toBe('123456');
  });

  it('signs up with the name only as an attribute, confirms with the code and can send a new one', async () => {
    const { calls, fetcher } = fakeCognito(() => ({ json: {} }));
    const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    await auth.signUp('Kim', ' Kim@Example.com ', 'pw');
    await auth.confirmSignUp('Kim@Example.com', '123 456');
    await auth.resendCode('Kim@Example.com');
    expect(calls).toEqual([
      // `email` must not be sent: the app client may not write it (infra/auth.tf). Cognito takes it from the username.
      { target: 'SignUp', body: { ClientId: 'c', Username: 'kim@example.com', Password: 'pw', UserAttributes: [{ Name: 'name', Value: 'Kim' }] } },
      { target: 'ConfirmSignUp', body: { ClientId: 'c', Username: 'kim@example.com', ConfirmationCode: '123456' } },
      { target: 'ResendConfirmationCode', body: { ClientId: 'c', Username: 'kim@example.com' } },
    ]);
    expect(auth.hasSession).toBe(false);
  });

  it('the password list takes the symbols Cognito takes, and no space at the ends', () => {
    expect(passwordProblem('Solrosenärfin12')).toBe('Your password needs everything on the list.'); // ä is no symbol to Cognito
    for (const good of ['Abcdefghij1!', 'Abcdefghij1-', 'Abcdefghij1\\', 'Abcdefghij1]', 'Abcde fghij1']) expect(passwordProblem(good), good).toBeNull();
    expect(passwordProblem(' Abcdefghij1!')).toBe('Take out the space at the start or end of your password.');
  });

  it('a code typed for an account that is already confirmed counts as done', async () => {
    const done = fakeCognito(() => ({ status: 400, json: { __type: 'NotAuthorizedException', message: 'User cannot be confirmed. Current status is CONFIRMED' } }));
    await expect(new Auth({ clientId: 'c' }, 'eu-north-1', done.fetcher).confirmSignUp('a@b.co', '123456')).resolves.toBeUndefined();
  });

  it('turns Cognito errors into plain words, without revealing whether an account exists', async () => {
    const { fetcher } = fakeCognito(() => ({ status: 400, json: { __type: 'NotAuthorizedException', message: 'Incorrect username or password.' } }));
    const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    await expect(auth.signIn('a@b.co', 'x')).rejects.toMatchObject({ code: 'NotAuthorizedException', message: 'That email and password don’t match.' });
    const locked = fakeCognito(() => ({ status: 400, json: { __type: 'NotAuthorizedException', message: 'Password attempts exceeded' } }));
    await expect(new Auth({ clientId: 'c' }, 'eu-north-1', locked.fetcher).signIn('a@b.co', 'x')).rejects.toMatchObject({ code: 'LimitExceededException' });
    const offline = fakeCognito(() => 'offline');
    await expect(new Auth({ clientId: 'c' }, 'eu-north-1', offline.fetcher).signIn('a@b.co', 'x')).rejects.toBeInstanceOf(AuthError);
  });

  it('refreshes silently; offline keeps the session, a revoked token ends it', async () => {
    localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'r', email: 'me@example.com' }));
    let mode: 'offline' | 'revoked' | 'ok' = 'offline';
    const { calls, fetcher } = fakeCognito(() => mode === 'offline' ? 'offline'
      : mode === 'revoked' ? { status: 400, json: { __type: 'NotAuthorizedException' } } : { json: tokens({ RefreshToken: undefined }) });
    const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    await expect(auth.accessToken()).rejects.toMatchObject({ code: 'network' });
    expect(auth.hasSession).toBe(true);
    mode = 'ok';
    expect(await auth.accessToken()).toBe('access-1');
    expect(calls.at(-1)!.body).toMatchObject({ AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: 'r' } });
    expect(JSON.parse(localStorage.getItem('lumen.auth')!).refreshToken).toBe('r');
    const again = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    mode = 'revoked';
    expect(await again.accessToken()).toBeNull();
    expect(again.hasSession).toBe(false);
    expect(again.email).toBe('me@example.com'); // kept for the sign-in field
  });

  it('a throttled, failing or unreadable refresh keeps the session; only a definite no ends it', async () => {
    const replies: ({ status?: number; json: unknown } | 'offline')[] = [
      { status: 400, json: { __type: 'TooManyRequestsException' } },
      { status: 400, json: { __type: 'LimitExceededException' } },
      { status: 500, json: { __type: 'InternalErrorException' } },
      { status: 502, json: 'not json at all' },
      { status: 400, json: { __type: 'NotAuthorizedException', message: 'Password attempts exceeded' } },
    ];
    for (const reply of replies) {
      localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'r', email: 'me@example.com' }));
      const { fetcher } = fakeCognito(() => reply);
      const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
      await expect(auth.accessToken(), JSON.stringify(reply)).rejects.toBeInstanceOf(AuthError);
      expect(JSON.parse(localStorage.getItem('lumen.auth')!).refreshToken, JSON.stringify(reply)).toBe('r');
      expect(auth.hasSession).toBe(true);
    }
    for (const type of ['NotAuthorizedException', 'UserNotFoundException']) {
      localStorage.setItem('lumen.auth', JSON.stringify({ refreshToken: 'r', email: 'me@example.com' }));
      const { fetcher } = fakeCognito(() => ({ status: 400, json: { __type: type, message: 'Refresh Token has been revoked' } }));
      const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
      expect(await auth.accessToken()).toBeNull();
      expect(auth.hasSession).toBe(false);
    }
  });

  it('an expired challenge step says so instead of blaming the password', async () => {
    const { fetcher } = fakeCognito(() => ({ status: 400, json: { __type: 'NotAuthorizedException', message: 'Invalid session for the user, session is expired.' } }));
    const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    await expect(auth.confirmMfa({ kind: 'mfa', email: 'a@b.co', session: 's' }, '123456')).rejects.toMatchObject({ code: 'SessionExpired' });
  });

  it('forgot password looks the same whether or not the account exists or is active', async () => {
    for (const type of ['NotAuthorizedException', 'UserNotFoundException', 'InvalidParameterException']) {
      const { fetcher } = fakeCognito(() => ({ status: 400, json: { __type: type, message: 'User password cannot be reset in the current state.' } }));
      await expect(new Auth({ clientId: 'c' }, 'eu-north-1', fetcher).forgotPassword('a@b.co')).resolves.toBeUndefined();
    }
    const limited = fakeCognito(() => ({ status: 400, json: { __type: 'LimitExceededException' } }));
    await expect(new Auth({ clientId: 'c' }, 'eu-north-1', limited.fetcher).forgotPassword('a@b.co')).rejects.toMatchObject({ code: 'LimitExceededException' });
  });

  it('sign out revokes the refresh token and forgets it', async () => {
    const { calls, fetcher } = fakeCognito((t) => t === 'InitiateAuth' ? { json: tokens() } : { json: {} });
    const auth = new Auth({ clientId: 'c' }, 'eu-north-1', fetcher);
    await auth.signIn('me@example.com', 'pw');
    auth.signOut();
    expect(calls.at(-1)).toEqual({ target: 'RevokeToken', body: { ClientId: 'c', Token: 'refresh-1' } });
    expect((fetcher as unknown as { mock: { calls: [unknown, RequestInit][] } }).mock.calls.at(-1)![1].keepalive).toBe(true);
    expect(localStorage.getItem('lumen.auth')).toBeNull();
    expect(await auth.accessToken()).toBeNull();
  });

  it('password rules match the user pool policy', () => {
    const ok = (p: string) => PASSWORD_RULES.every((r) => r.test(p));
    expect(ok('Short1!')).toBe(false);
    expect(ok('alllowercase12!')).toBe(false);
    expect(ok('Long-enough-Passw0rd')).toBe(true);
  });
});
