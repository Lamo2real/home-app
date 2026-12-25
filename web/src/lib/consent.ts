/**
 * The deal (docs/SIGNUP.md): Lumen is free; in return the person gets the owner's emails. These words are shown at
 * sign-up and on the gate, and the API records which version was ticked. `api/tests/test_signup.py` keeps them equal
 * to `api/src/home_api/consent.py`. A new wording is a new version, and everyone is asked again.
 */
import type { Consent, MeResponse } from '../../../shared/contract';
import { API_TIMEOUT_MS, timed } from './timeout';

export const CONSENT_VERSION = '1';
export const CONSENT_WORDING = 'Lumen is free. In return, you get emails from Lumen (news and offers). You can stop them any time, but then Lumen stops working for you.';

/** Every photo and file of the home goes too, so it may take a while. */
const DELETE_TIMEOUT_MS = 30_000;

type Caller = { request<T>(method: string, path: string, body?: unknown, opts?: { signal?: AbortSignal }): Promise<T> };

/** True while the API waits for this person's tick. An API that says nothing about it (or a demo) never asks. */
export const needsTick = (me: MeResponse | null): boolean => me?.consent?.subscribed === false;

/** The tick on the gate screen, for the words this build shows. `consent_version` (409): the words have changed since. */
export const agree = (api: Caller) => timed(API_TIMEOUT_MS, (signal) =>
  api.request<{ consent: Consent }>('PUT', '/consent', { subscribed: true, version: CONSENT_VERSION, how: 'retick' }, { signal }));

/** Deletes this person's account with their home, photos and Hue link (docs/SIGNUP.md "Deleting my account"). */
export const deleteAccount = (api: Caller) => timed(DELETE_TIMEOUT_MS, (signal) => api.request('DELETE', '/account', undefined, { signal }));
