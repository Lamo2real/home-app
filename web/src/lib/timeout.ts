/**
 * Time limits for network calls (docs/LAYOUT-IMPORT.md "Phone camera"; providers/hue-api.ts). A phone that goes to
 * another app can leave a fetch hanging for ever (iOS stops the page in the background); with a limit the
 * call fails, the button comes back and the owner can take the photo again, and the lamps are asked about again.
 */
import { hasCode, ProviderError } from '../providers/types';

/** One call to our API. */
export const API_TIMEOUT_MS = 15_000;
/** Lamp commands: the API works through a batch for up to 10 s and is stopped at 15 s (infra/api.tf), plus the way there and back. */
export const COMMAND_TIMEOUT_MS = 20_000;
/** Anything else that changes something: after 30 s the API's own front door has given up too. */
export const CHANGE_TIMEOUT_MS = 30_000;
/** One photo's bytes to S3. */
export const PUT_TIMEOUT_MS = 30_000;
/** A whole photo: made smaller, link, upload, "it is in". Longer than the calls inside it added up. */
export const PHOTO_TIMEOUT_MS = 90_000;

export const TIMEOUT_TEXT = 'This is taking too long. Try again.';

/**
 * Runs `run` with an AbortSignal that fires after `ms`. Rejects with a `timeout` ProviderError at the limit even
 * when the call does not listen to the signal. The timer is always cleared.
 */
export function timed<T>(ms: number, run: (signal: AbortSignal) => Promise<T>, text = TIMEOUT_TEXT): Promise<T> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const e = new ProviderError('timeout', text);
      reject(e); // first, so the race ends with this and not with the aborted call's own error
      ctl.abort(e);
    }, ms);
  });
  let work: Promise<T>;
  try { work = run(ctl.signal); } catch (e) { work = Promise.reject(e); }
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** True for an error from `timed` (or a fetch it stopped). */
export const isTimeout = (e: unknown) => hasCode(e, 'timeout');
