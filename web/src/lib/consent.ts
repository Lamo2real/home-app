/**
 * The deal (docs/SIGNUP.md): Lumen is free; in return the person gets the owner's emails. These words are shown at
 * sign-up and on the gate, and the API records which version was ticked. `api/tests/test_signup.py` keeps them equal
 * to `api/src/home_api/consent.py`. A new wording is a new version, and everyone is asked again.
 */
import type { ApiError, Consent, MeResponse } from '../../../shared/contract';
import { hasCode, networkError, ProviderError } from '../providers/types';
import { readItem, writeItem } from './storage';
import { API_TIMEOUT_MS, timed } from './timeout';

export const CONSENT_VERSION = '1';
export const CONSENT_WORDING = 'Lumen is free. In return, you get emails from Lumen (news and offers). You can stop them any time, but then Lumen stops working for you.';

/** Settings → Stop emails: the API closes the home until they tick again (docs/SIGNUP.md "Stop emails"). */
export const stopEmails = (api: Caller) => timed(API_TIMEOUT_MS, (signal) =>
  api.request<{ consent: Consent }>('PUT', '/consent', { subscribed: false, version: CONSENT_VERSION, how: 'stop' }, { signal }));

/**
 * The stop link of an email (`/unsubscribe#t=<token>`): no sign-in, the signed token is the proof. `bad_token` (400):
 * this link can never work.
 */
export const unsubscribe = (apiBase: string, token: string) => timed(API_TIMEOUT_MS, async (signal) => {
  let res: Response;
  try {
    res = await fetch(`${apiBase}/unsubscribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }), signal });
  } catch { throw networkError(); }
  const json = (await res.json().catch(() => null)) as { ok?: boolean } & Partial<ApiError> | null;
  // Only our API's own "ok" counts: a hotel's Wi-Fi sign-in page answers 200 too.
  if (res.ok && json?.ok) return;
  throw new ProviderError(json?.error?.code ?? `http_${res.status}`, json?.error?.message ?? 'That did not work. Try again in a moment.', res.status);
});

/** The question before an account goes, on the tick screen and in Settings → Me. */
export const DELETE_WORDS = 'Your home, your photos and your floor plan in Lumen are gone for good. Your real lamps stay as they are.';

/** Every photo and file of the home goes too, so it may take a while. */
const DELETE_TIMEOUT_MS = 30_000;

type Caller = { request<T>(method: string, path: string, body?: unknown, opts?: { signal?: AbortSignal }): Promise<T> };

/** True while the API waits for this person's tick. An API that says nothing about it (or a demo) never asks. */
export const needsTick = (me: MeResponse | null): boolean => me?.consent?.subscribed === false;

/**
 * A tick for `version` of the words: `retick` on the gate screen, `signup` for the one made with the account.
 * `consent_version` (409): the words have changed since.
 */
export const agree = (api: Caller, how: 'retick' | 'signup' = 'retick', version = CONSENT_VERSION) => timed(API_TIMEOUT_MS, (signal) =>
  api.request<{ consent: Consent }>('PUT', '/consent', { subscribed: true, version, how }, { signal }));

/**
 * The box ticked on the sign-up screen, kept in this tab until the first sign-in can record it (docs/SIGNUP.md "The
 * consent record"). `code`: the emailed code is still to be typed, so a reload comes back to that screen (a phone may
 * reload Lumen while somebody reads their email). Never the password.
 */
export type KeptTick = { email: string; version: string; code: boolean };
const TICK_KEY = 'lumen.signup';

export function keptTick(): KeptTick | null {
  try {
    const t = JSON.parse(readItem(TICK_KEY, 'session') ?? 'null') as KeptTick | null;
    return t && typeof t.email === 'string' && typeof t.version === 'string' ? t : null;
  } catch { return null; }
}

export function keepTick(email: string, code: boolean, version = CONSENT_VERSION): void {
  writeItem(TICK_KEY, JSON.stringify({ email: email.trim().toLowerCase(), version, code }), 'session');
}

/** The code screen was left: a reload starts at sign-in again, and the tick is still kept. */
export function leaveCode(): void {
  const t = keptTick();
  if (t) keepTick(t.email, false, t.version);
}

/** Records the kept tick once, right after this person signed in. If that fails, the gate asks them to tick. */
export async function sendTick(api: Caller, email: string | undefined): Promise<void> {
  const t = keptTick();
  if (!t || t.email !== email?.toLowerCase()) return;
  writeItem(TICK_KEY, null, 'session');
  try { await agree(api, 'signup', t.version); } catch { /* the gate screen */ }
}

const DELETE_UNSURE = 'Lumen could not check that your account is deleted. Ask the person who runs Lumen.';

/**
 * Deletes this person's account with their home, photos and Hue link (docs/SIGNUP.md "Deleting my account").
 * "Signed out" is never "deleted": the API turns the account off before it erases, so after a try that broke half
 * way, the next one is refused like this with things still there.
 */
export const deleteAccount = (api: Caller) => timed(DELETE_TIMEOUT_MS, async (signal) => {
  try { return await api.request('DELETE', '/account', undefined, { signal }); }
  catch (e) { throw hasCode(e, 'signed_out') ? new ProviderError('delete_unsure', DELETE_UNSURE) : e; }
});
