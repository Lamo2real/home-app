/**
 * The deal (docs/SIGNUP.md): Lumen is free; in return the person gets the owner's emails. These words are shown at
 * sign-up and on the gate, and the API records which version was ticked. `api/tests/test_signup.py` keeps them equal
 * to `api/src/home_api/consent.py`. A new wording is a new version, and everyone is asked again.
 */
import type { Consent, MeResponse } from '../../../shared/contract';
import { readItem, writeItem } from './storage';
import { API_TIMEOUT_MS, timed } from './timeout';

export const CONSENT_VERSION = '1';
export const CONSENT_WORDING = 'Lumen is free. In return, you get emails from Lumen (news and offers). You can stop them any time, but then Lumen stops working for you.';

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

/** Deletes this person's account with their home, photos and Hue link (docs/SIGNUP.md "Deleting my account"). */
export const deleteAccount = (api: Caller) => timed(DELETE_TIMEOUT_MS, (signal) => api.request('DELETE', '/account', undefined, { signal }));
