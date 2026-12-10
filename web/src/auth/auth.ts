import type { RuntimeConfig } from '../../../shared/contract';

/**
 * Cognito managed login with authorization code + PKCE. No client secret in the browser.
 * The refresh token is kept in localStorage so the installed app stays signed in (30 days);
 * the access token lives in memory only.
 */

type Tokens = { accessToken: string; expiresAt: number; refreshToken?: string; email?: string };

const KEY = 'lumen.auth';
const VERIFIER = 'lumen.pkce';

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function randomString(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64url(a);
}

async function challenge(verifier: string) {
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
}

function readStored(): Pick<Tokens, 'refreshToken' | 'email'> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; }
}

function store(t: Pick<Tokens, 'refreshToken' | 'email'>) {
  try { localStorage.setItem(KEY, JSON.stringify(t)); } catch { /* private mode: session only */ }
}

function decodeEmail(idToken?: string): string | undefined {
  if (!idToken) return undefined;
  try {
    const payload = JSON.parse(atob(idToken.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.email === 'string' ? payload.email : undefined;
  } catch { return undefined; }
}

export class Auth {
  private tokens: Tokens | null = null;
  private refreshing: Promise<string | null> | null = null;

  constructor(private cfg: RuntimeConfig['auth']) {}

  private get redirectUri() { return `${location.origin}${this.cfg.redirectPath}`; }

  get email() { return this.tokens?.email ?? readStored().email; }
  get hasSession() { return !!readStored().refreshToken || !!this.tokens; }

  async signIn() {
    const verifier = randomString(48);
    const state = randomString(16);
    sessionStorage.setItem(VERIFIER, JSON.stringify({ verifier, state, back: location.pathname }));
    const url = new URL(`${this.cfg.domain}/oauth2/authorize`);
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: this.cfg.clientId,
      redirect_uri: this.redirectUri,
      scope: 'openid email profile',
      state,
      code_challenge_method: 'S256',
      code_challenge: await challenge(verifier),
    }).toString();
    location.assign(url.toString());
  }

  /** Call on /auth/callback. Returns the path to go back to. */
  async completeSignIn(params: URLSearchParams): Promise<string> {
    const saved = JSON.parse(sessionStorage.getItem(VERIFIER) ?? 'null') as { verifier: string; state: string; back: string } | null;
    sessionStorage.removeItem(VERIFIER);
    const code = params.get('code');
    if (params.get('error')) throw new Error(params.get('error_description') ?? 'Sign-in was cancelled.');
    if (!saved || !code || params.get('state') !== saved.state) throw new Error('Sign-in expired. Please try again.');
    await this.exchange({
      grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: saved.verifier,
    });
    return saved.back && saved.back !== this.cfg.redirectPath ? saved.back : '/';
  }

  private async exchange(body: Record<string, string>) {
    const res = await fetch(`${this.cfg.domain}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.cfg.clientId, ...body }),
    });
    if (!res.ok) throw new Error('Could not sign in. Please try again.');
    const j = await res.json() as { access_token: string; expires_in: number; refresh_token?: string; id_token?: string };
    const prev = readStored();
    this.tokens = {
      accessToken: j.access_token,
      expiresAt: Date.now() + (j.expires_in - 60) * 1000,
      refreshToken: j.refresh_token ?? prev.refreshToken,
      email: decodeEmail(j.id_token) ?? prev.email,
    };
    store({ refreshToken: this.tokens.refreshToken, email: this.tokens.email });
  }

  /** A valid access token, refreshing silently when needed. Null when signed out. */
  async accessToken(): Promise<string | null> {
    if (this.tokens && this.tokens.expiresAt > Date.now()) return this.tokens.accessToken;
    const refreshToken = this.tokens?.refreshToken ?? readStored().refreshToken;
    if (!refreshToken) return null;
    this.refreshing ??= this.exchange({ grant_type: 'refresh_token', refresh_token: refreshToken })
      .then(() => this.tokens!.accessToken)
      .catch(() => { this.clear(); return null; })
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  clear() {
    this.tokens = null;
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  }

  signOut() {
    this.clear();
    const url = new URL(`${this.cfg.domain}/logout`);
    url.search = new URLSearchParams({ client_id: this.cfg.clientId, logout_uri: `${location.origin}${this.cfg.logoutPath}` }).toString();
    location.assign(url.toString());
  }
}
