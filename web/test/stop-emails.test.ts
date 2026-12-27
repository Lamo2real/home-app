/** Settings → Stop emails (docs/SIGNUP.md "Stop emails"): the tick is taken back, and the app goes to the tick screen. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse } from '../../shared/contract';
import { CONSENT_VERSION, deleteAccount, needsTick, stopEmails } from '../src/lib/consent';
import { ProviderError } from '../src/providers/types';
import { FakeHue, memoryStorage } from './fake-provider';
import { bootStore, storedDemo } from './helpers';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));

const me = (subscribed: boolean): MeResponse => ({
  user: { sub: 'u' }, hue: { linked: true, clientConfigured: true }, consent: { subscribed, exempt: false, version: '1', at: null, how: 'signup' },
});

async function signedUp() {
  const p = new FakeHue();
  p.stored = storedDemo(null);
  let subscribed = true;
  p.me = async () => me(subscribed);
  const stop = vi.fn(async () => { subscribed = false; return { consent: me(false).consent! }; });
  return { s: await bootStore(Object.assign(p, { stopEmails: stop })), p, stop };
}

describe('the calls', () => {
  const request = vi.fn(async () => ({}));
  const api = { request: request as never };
  it('stopping sends "not subscribed", as `stop`', async () => {
    await stopEmails(api);
    expect(request).toHaveBeenCalledWith('PUT', '/consent', { subscribed: false, version: CONSENT_VERSION, how: 'stop' }, expect.anything());
  });
  it('deleting is one DELETE', async () => {
    await deleteAccount(api);
    expect(request).toHaveBeenCalledWith('DELETE', '/account', undefined, expect.anything());
  });
  it('a delete refused as "signed out" does not count as deleted', async () => {
    const refused = { request: (async () => { throw new ProviderError('signed_out', 'This account is turned off.', 401); }) as never };
    await expect(deleteAccount(refused)).rejects.toMatchObject({ code: 'delete_unsure', message: expect.stringContaining('could not check') });
  });
});

describe('the store', () => {
  it('after stopping, nothing of the home is left on screen and the tick is asked for', async () => {
    const { s, stop } = await signedUp();
    expect(s.get().status).toBe('ready');
    await s.stopEmails();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(s.get()).toMatchObject({ status: 'unlinked', home: null });
    expect(needsTick(s.get().me)).toBe(true);
  });

  it('does not depend on asking `me` again', async () => {
    const { s, p } = await signedUp();
    p.me = async () => { throw new ProviderError('network', 'No connection.'); };
    await s.stopEmails();
    expect(needsTick(s.get().me)).toBe(true);
  });

  it('while an account is being deleted, "turned off" from a poll does not take the screen away', async () => {
    const { s, p } = await signedUp();
    p.onFetch = async () => { throw new ProviderError('signed_out', 'This account is turned off.', 401); };
    s.setLeaving(true);
    await s.refresh();
    expect(s.get().status).toBe('ready');
    s.setLeaving(false);
    await s.refresh();
    expect(s.get().status).toBe('signed_out');
  });

  it('when it does not work, the home stays and the reason comes back', async () => {
    const { s, stop } = await signedUp();
    stop.mockRejectedValueOnce(new ProviderError('network', 'No connection.'));
    await expect(s.stopEmails()).rejects.toThrow('No connection.');
    expect(s.get().status).toBe('ready');
    expect(needsTick(s.get().me)).toBe(false);
  });
});
