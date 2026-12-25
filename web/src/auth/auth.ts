/**
 * Sign-in inside the app, talking to the Cognito user pool API directly (no hosted page).
 * Public client, no secret. The password goes over TLS to Cognito only, never to our API.
 * The refresh token is kept in localStorage so the installed app stays signed in (30 days);
 * access and ID tokens live in memory only. (CONTRACT.md "v1.2", sign-in inside the app.)
 */
import type { RuntimeConfig } from '../../../shared/contract';
import { noteAccount } from '../lib/account';
import { writeItem } from '../lib/storage';
import { API_TIMEOUT_MS, timed } from '../lib/timeout';
import { NETWORK_TEXT } from '../providers/types';

type Tokens = { accessToken: string; expiresAt: number; refreshToken?: string; email?: string };
type AuthResult = { AccessToken: string; ExpiresIn: number; IdToken?: string; RefreshToken?: string };
type InitiateResponse = { AuthenticationResult?: AuthResult; ChallengeName?: string; Session?: string };

/** What the sign-in screen has to show next. */
export type Step =
  | { kind: 'done' }
  | { kind: 'new_password'; email: string; session: string }
  | { kind: 'mfa'; email: string; session: string };

export class AuthError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

const KEY = 'lumen.auth';

const MESSAGES: Record<string, string> = {
  NotAuthorizedException: 'That email and password don’t match.',
  UserNotFoundException: 'That email and password don’t match.',
  PasswordResetRequiredException: 'You need a new password. Use “Forgot password” to get a code.',
  InvalidPasswordException: 'That password doesn’t meet the rules below.',
  CodeMismatchException: 'That code isn’t right. Check it and try again.',
  ExpiredCodeException: 'That code has expired. Ask for a new one.',
  LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyFailedAttemptsException: 'Too many attempts. Wait a few minutes and try again.',
  UserNotConfirmedException: 'This account isn’t active yet. Ask the owner to invite you again.',
  SessionExpired: 'That took too long. Sign in again.',
  TempPasswordExpired: 'The password in your email has run out.',
  UserDisabled: 'This account is turned off. Ask the person who invited you.',
  InvalidParameterException: 'Check the details and try again.',
  network: NETWORK_TEXT,
};

/** Refresh failures that mean the session is really over (revoked, expired, user gone). */
const SESSION_ENDED = new Set(['NotAuthorizedException', 'UserNotFoundException', 'UserDisabled', 'refresh']);

function readStored(): Pick<Tokens, 'refreshToken' | 'email'> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; }
}

function store(t: Pick<Tokens, 'refreshToken' | 'email'>) {
  writeItem(KEY, JSON.stringify(t));
}

/** Cognito usernames are the lower-case address; codes are typed or pasted with spaces. */
const normEmail = (email: string) => email.trim().toLowerCase();
const normCode = (code: string) => code.replace(/\s/g, '');

function claim(token: string | undefined, name: 'email' | 'sub'): string | undefined {
  if (!token) return undefined;
  try {
    const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload[name] === 'string' ? payload[name] : undefined;
  } catch { return undefined; }
}

export class Auth {
  private tokens: Tokens | null = null;
  private refreshing: Promise<string | null> | null = null;
  private endpoint: string;
  /** Somebody else signed in on this device since last time: the app starts again from nothing. */
  switched = false;

  constructor(private cfg: RuntimeConfig['auth'], region: string, private fetcher: typeof fetch = (...a) => fetch(...a)) {
    this.endpoint = `https://cognito-idp.${region}.amazonaws.com/`;
  }

  get email() { return this.tokens?.email ?? readStored().email; }
  get hasSession() { return !!readStored().refreshToken || !!this.tokens; }

  private async call<T>(action: string, body: Record<string, unknown>, keepalive = false): Promise<T> {
    let res: Response;
    try {
      res = await this.fetcher(this.endpoint, {
        method: 'POST',
        keepalive,
        headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${action}` },
        body: JSON.stringify({ ClientId: this.cfg.clientId, ...body }),
      });
    } catch {
      throw new AuthError('network', MESSAGES.network!);
    }
    const json = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok) {
      const code = String(json.__type ?? 'Unknown').split('#').pop()!;
      const raw = typeof json.message === 'string' ? json.message : '';
      // Cognito reports lockout and expired challenge sessions as NotAuthorized with specific messages.
      const mapped = code !== 'NotAuthorizedException' ? code
        : /attempts exceeded/i.test(raw) ? 'LimitExceededException'
        : /temporary password has expired/i.test(raw) ? 'TempPasswordExpired'
        : /user is disabled/i.test(raw) ? 'UserDisabled'
        : /session/i.test(raw) ? 'SessionExpired' : code;
      throw new AuthError(mapped, MESSAGES[mapped] ?? 'Something went wrong. Try again.');
    }
    return json as T;
  }

  private accept(r: AuthResult, email?: string) {
    const prev = readStored();
    this.tokens = {
      accessToken: r.AccessToken,
      expiresAt: Date.now() + (r.ExpiresIn - 60) * 1000,
      refreshToken: r.RefreshToken ?? prev.refreshToken,
      email: claim(r.IdToken, 'email') ?? email ?? prev.email,
    };
    store({ refreshToken: this.tokens.refreshToken, email: this.tokens.email });
    const sub = claim(r.AccessToken, 'sub');
    if (sub && noteAccount(sub)) this.switched = true;
  }

  private next(r: InitiateResponse, email: string): Step {
    if (r.AuthenticationResult) { this.accept(r.AuthenticationResult, email); return { kind: 'done' }; }
    if (r.ChallengeName === 'NEW_PASSWORD_REQUIRED' && r.Session) return { kind: 'new_password', email, session: r.Session };
    if (r.ChallengeName === 'SOFTWARE_TOKEN_MFA' && r.Session) return { kind: 'mfa', email, session: r.Session };
    throw new AuthError('unsupported', 'This account needs a sign-in step Lumen doesn’t support yet.');
  }

  async signIn(email: string, password: string): Promise<Step> {
    const e = normEmail(email);
    const r = await this.call<InitiateResponse>('InitiateAuth', {
      AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: e, PASSWORD: password },
    });
    return this.next(r, e);
  }

  async setNewPassword(step: Extract<Step, { kind: 'new_password' }>, password: string): Promise<Step> {
    const r = await this.call<InitiateResponse>('RespondToAuthChallenge', {
      ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: step.session,
      ChallengeResponses: { USERNAME: step.email, NEW_PASSWORD: password },
    });
    return this.next(r, step.email);
  }

  async confirmMfa(step: Extract<Step, { kind: 'mfa' }>, code: string): Promise<Step> {
    const r = await this.call<InitiateResponse>('RespondToAuthChallenge', {
      ChallengeName: 'SOFTWARE_TOKEN_MFA', Session: step.session,
      ChallengeResponses: { USERNAME: step.email, SOFTWARE_TOKEN_MFA_CODE: normCode(code) },
    });
    return this.next(r, step.email);
  }

  /**
   * Sends a reset code by email. Every outcome that could reveal whether (or in what state) an
   * account exists looks like success; only rate limits and lost connections are reported.
   */
  async forgotPassword(email: string): Promise<void> {
    try {
      await this.call('ForgotPassword', { Username: normEmail(email) });
    } catch (e) {
      const neutral = ['NotAuthorizedException', 'UserNotFoundException', 'InvalidParameterException', 'SessionExpired', 'UserNotConfirmedException'];
      if (e instanceof AuthError && neutral.includes(e.code)) return;
      throw e;
    }
  }

  async confirmForgotPassword(email: string, code: string, password: string): Promise<void> {
    await this.call('ConfirmForgotPassword', {
      Username: normEmail(email), ConfirmationCode: normCode(code), Password: password,
    });
  }

  /**
   * A valid access token, refreshing silently when needed. Null when signed out (no session, or
   * Cognito rejected the refresh token). Throws AuthError when the refresh couldn't be checked
   * (offline, throttled, Cognito down): the session is still good and is kept for the next try.
   */
  async accessToken(): Promise<string | null> {
    if (this.tokens && this.tokens.expiresAt > Date.now()) return this.tokens.accessToken;
    const refreshToken = this.tokens?.refreshToken ?? readStored().refreshToken;
    if (!refreshToken) return null;
    // With a time limit: every call to the API waits for this one, so one that never answers would stop them all.
    this.refreshing ??= timed(API_TIMEOUT_MS, () => this.call<InitiateResponse>('InitiateAuth', {
      AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: refreshToken },
    }))
      .then((r) => {
        if (!r.AuthenticationResult) throw new AuthError('refresh', 'Session ended.');
        this.accept(r.AuthenticationResult);
        return this.tokens!.accessToken;
      })
      .catch((e: unknown) => {
        // Only a definite "no" from Cognito ends the session. Throttling, Cognito 5xx and
        // unreadable replies are passing trouble: keep the refresh token for the next try.
        if (!(e instanceof AuthError && SESSION_ENDED.has(e.code))) {
          throw e instanceof AuthError ? e : new AuthError('network', MESSAGES.network!);
        }
        this.clear({ keepEmail: true });
        return null;
      })
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** Forgets the session. keepEmail leaves the address for the sign-in field (session expired). */
  clear(opts: { keepEmail?: boolean } = {}) {
    const email = this.email;
    this.tokens = null;
    writeItem(KEY, opts.keepEmail && email ? JSON.stringify({ email }) : null);
  }

  /** Revokes the refresh token at Cognito (keepalive, so it survives the reload) and starts over. */
  signOut() {
    const refreshToken = this.tokens?.refreshToken ?? readStored().refreshToken;
    this.clear();
    if (refreshToken) void this.call('RevokeToken', { Token: refreshToken }, true).catch(() => undefined);
    location.assign('/');
  }
}

/** Mirrors the user pool's password policy (infra/auth.tf) so the screen can show it live. */
export const PASSWORD_RULES: { label: string; test: (p: string) => boolean }[] = [
  { label: '12 or more characters', test: (p) => p.length >= 12 },
  { label: 'An uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'A lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'A number', test: (p) => /[0-9]/.test(p) },
  { label: 'A symbol', test: (p) => /[^A-Za-z0-9\s]/.test(p) },
];
