/**
 * Sign-in and sign-up (docs/SIGNUP.md) inside the app, talking to the Cognito user pool API directly (no hosted page).
 * Public client, no secret. The password goes over TLS to Cognito only, never to our API.
 * The refresh token is kept in localStorage so the installed app stays signed in (30 days);
 * access and ID tokens live in memory only. (CONTRACT.md "v1.2", sign-in inside the app.)
 * Several windows share that storage (docs/PEOPLE.md "On a shared device"): each keeps the session it started with,
 * and stops when the device is signed out or somebody else signs in.
 */
import type { RuntimeConfig } from '../../../shared/contract';
import { ACCOUNT_KEY, forgetHome, noteAccount } from '../lib/account';
import { readItem, writeItem } from '../lib/storage';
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
  InvalidPasswordException: 'Pick a password with everything on the list.',
  CodeMismatchException: 'That code isn’t right. Check it and try again.',
  ExpiredCodeException: 'That code has expired. Ask for a new one.',
  LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyFailedAttemptsException: 'Too many attempts. Wait a few minutes and try again.',
  UserNotConfirmedException: 'Type the code from your email first.',
  UsernameExistsException: 'You already have an account. Sign in.',
  CodeDeliveryFailureException: 'We couldn’t send the email. Check your email address and try again.',
  AlreadyConfirmed: 'Your account is ready. Sign in.',
  EmailLimit: 'Lumen can’t send more emails today. Try again tomorrow.',
  SignUpClosed: 'New accounts are closed right now. Try again later.',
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
  /** Called once when the device is no longer signed in as this window is (another window did that). */
  onMoved: () => void = () => undefined;
  /** The session this window uses. Its own: another window's is never taken for it without a look at whose it is. */
  private session = readStored();
  /** Whose it is (lib/account.ts). */
  private account = readItem(ACCOUNT_KEY);
  /** The device keeps the session: false where storage is off, and then there is nothing to compare with. */
  private kept = !!this.session.refreshToken;
  private moved = false;

  constructor(private cfg: RuntimeConfig['auth'], region: string, private fetcher: typeof fetch = (...a) => fetch(...a)) {
    this.endpoint = `https://cognito-idp.${region}.amazonaws.com/`;
  }

  get email() { return this.tokens?.email ?? this.session.email ?? readStored().email; }
  get hasSession() { return !!this.session.refreshToken || !!this.tokens; }

  /**
   * False when the device was signed out, or somebody else signed in: this window then has no session any more.
   * A session that only ran out (another window's renewal was refused, the address is left) is neither: this window
   * finds out from its own renewal, and keeps what it has not saved.
   */
  follow(): boolean {
    if (this.moved) return false;
    if (!this.kept || !this.session.refreshToken) return true;
    const stored = readStored();
    if (stored.refreshToken === this.session.refreshToken) return true;
    this.tokens = null;
    if (!stored.refreshToken && stored.email && readItem(ACCOUNT_KEY) === this.account) return true;
    if (stored.refreshToken && this.account !== null && readItem(ACCOUNT_KEY) === this.account) {
      this.session = stored; // the same person signed in again in another window: that session is the one now
      return true;
    }
    this.moved = true;
    this.session = {};
    this.onMoved();
    return false;
  }

  /** Looks as soon as another window changes what the device keeps. Returns how to stop. */
  watch(): () => void {
    const heard = () => { this.follow(); };
    window.addEventListener('storage', heard);
    return () => window.removeEventListener('storage', heard);
  }

  private async call<T>(action: string, body: Record<string, unknown>, keepalive = false): Promise<T> {
    let res: Response;
    try {
      // With a time limit: a button waits for this, and so does Back.
      res = await timed(API_TIMEOUT_MS, (signal) => this.fetcher(this.endpoint, {
        method: 'POST',
        keepalive,
        signal,
        headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${action}` },
        body: JSON.stringify({ ClientId: this.cfg.clientId, ...body }),
      }));
    } catch {
      throw new AuthError('network', MESSAGES.network!);
    }
    const json = await res.json().catch(() => ({})) as Record<string, unknown>;
    if (!res.ok) {
      const code = String(json.__type ?? 'Unknown').split('#').pop()!;
      const raw = typeof json.message === 'string' ? json.message : '';
      // Cognito reports lockout and expired challenge sessions as NotAuthorized with specific messages.
      const mapped = /already confirmed|current status is confirmed/i.test(raw) ? 'AlreadyConfirmed'
        : /daily email limit/i.test(raw) ? 'EmailLimit'
        : code !== 'NotAuthorizedException' ? code
        : /attempts exceeded/i.test(raw) ? 'LimitExceededException'
        : /temporary password has expired/i.test(raw) ? 'TempPasswordExpired'
        : /user is disabled/i.test(raw) ? 'UserDisabled'
        : /signup is not permitted/i.test(raw) ? 'SignUpClosed'
        : /session/i.test(raw) ? 'SessionExpired' : code;
      throw new AuthError(mapped, MESSAGES[mapped] ?? 'Something went wrong. Try again.');
    }
    return json as T;
  }

  /** `renewed`: the refresh token a renewal was made with. Without it this is a real sign-in. */
  private accept(r: AuthResult, email?: string, renewed?: string) {
    const sub = claim(r.AccessToken, 'sub');
    // Only a sign-in says who the device is for now. (A session from before Lumen noted that is noted by its renewal.)
    if (sub && (!renewed || readItem(ACCOUNT_KEY) === null) && noteAccount(sub)) this.switched = true;
    // This window may still show the last person's home, even when another window has noted the new one already.
    if (sub && !renewed && this.account !== null && this.account !== sub) this.switched = true;
    this.tokens = {
      accessToken: r.AccessToken,
      expiresAt: Date.now() + (r.ExpiresIn - 60) * 1000,
      refreshToken: r.RefreshToken ?? renewed,
      email: claim(r.IdToken, 'email') ?? email ?? this.session.email,
    };
    this.session = { refreshToken: this.tokens.refreshToken, email: this.tokens.email };
    this.account = sub ?? readItem(ACCOUNT_KEY);
    this.moved = false;
    store(this.session);
    this.kept = readStored().refreshToken === this.session.refreshToken;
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
   * Makes an account and has Cognito email a 6-digit code. Nothing works until `confirmSignUp`. Only `name` is sent
   * as an attribute: the app may not write `email` (infra/auth.tf), Cognito fills it in from the username.
   */
  async signUp(name: string, email: string, password: string): Promise<void> {
    await this.call('SignUp', { Username: normEmail(email), Password: password, UserAttributes: [{ Name: 'name', Value: name }] });
  }

  async confirmSignUp(email: string, code: string): Promise<void> {
    try {
      await this.call('ConfirmSignUp', { Username: normEmail(email), ConfirmationCode: normCode(code) });
    } catch (e) {
      if (!(e instanceof AuthError && e.code === 'AlreadyConfirmed')) throw e; // the first answer was lost on its way
    }
  }

  async resendCode(email: string): Promise<void> {
    await this.call('ResendConfirmationCode', { Username: normEmail(email) });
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
    if (!this.follow()) return null;
    if (this.tokens && this.tokens.expiresAt > Date.now()) return this.tokens.accessToken;
    const sent = this.session.refreshToken;
    if (!sent) return null;
    // With a time limit: every call to the API waits for this one, so one that never answers would stop them all.
    this.refreshing ??= timed(API_TIMEOUT_MS, () => this.call<InitiateResponse>('InitiateAuth', {
      AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: sent },
    }))
      .then((r) => {
        if (!r.AuthenticationResult) throw new AuthError('refresh', 'Session ended.');
        // Signed out, or somebody else signed in, while this was on its way: nothing of it is written.
        if (!this.follow()) return null;
        if (this.session.refreshToken !== sent) return this.session.refreshToken ? r.AuthenticationResult.AccessToken : null;
        this.accept(r.AuthenticationResult, undefined, sent);
        return this.tokens!.accessToken;
      })
      .catch((e: unknown) => {
        // Only a definite "no" from Cognito ends the session. Throttling, Cognito 5xx and
        // unreadable replies are passing trouble: keep the refresh token for the next try.
        if (!(e instanceof AuthError && SESSION_ENDED.has(e.code))) {
          throw e instanceof AuthError ? e : new AuthError('network', MESSAGES.network!);
        }
        // Only the session that was refused ends: this window may hold a newer one of the same person by now.
        if (!this.follow()) return null;
        if (this.session.refreshToken && this.session.refreshToken !== sent) throw new AuthError('network', MESSAGES.network!);
        this.clear({ keepEmail: true });
        return null;
      })
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** Forgets the session. keepEmail leaves the address for the sign-in field (session expired). */
  clear(opts: { keepEmail?: boolean } = {}) {
    const email = this.email;
    const mine = this.session.refreshToken;
    const stored = readStored().refreshToken;
    this.tokens = null;
    this.session = opts.keepEmail && email ? { email } : {};
    // Only this window's own session goes from the device: somebody else may have signed in since.
    if (stored && stored !== mine) return;
    writeItem(KEY, opts.keepEmail && email ? JSON.stringify({ email }) : null);
  }

  /** Revokes this window's refresh token at Cognito (keepalive, so it survives a reload) and forgets it. */
  end() {
    const refreshToken = this.session.refreshToken;
    this.clear();
    if (refreshToken) void this.call('RevokeToken', { Token: refreshToken }, true).catch(() => undefined);
  }

  /** Signs the device out: the session ends, nothing of the home stays here, and the app starts over. */
  signOut() {
    const ours = this.follow();
    this.end();
    this.moved = true; // nothing more is kept from here, not even by the save the browser asks for as the page goes
    if (ours) forgetHome();
    location.assign('/');
  }
}

/** Mirrors the user pool's password policy (infra/auth.tf) so the screen can show it live. */
// Cognito's own list of symbols; a space counts only in the middle.
const SYMBOL = /[\^$*.[\]{}()?\-"!@#%&/\\,><':;|_~`+=]|\S \S/;

export const PASSWORD_RULES: { label: string; test: (p: string) => boolean }[] = [
  { label: '12 or more characters', test: (p) => p.length >= 12 },
  { label: 'An uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'A lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'A number', test: (p) => /[0-9]/.test(p) },
  { label: 'A symbol, like ! or ?', test: (p) => SYMBOL.test(p) },
];

/** What is wrong with a new password, in words that say what to do, or null. Cognito refuses a space at either end. */
export const passwordProblem = (p: string): string | null =>
  !PASSWORD_RULES.every((r) => r.test(p)) ? 'Your password needs everything on the list.'
    : p !== p.trim() ? 'Take out the space at the start or end of your password.' : null;
