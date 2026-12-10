import { describe, expect, it } from 'vitest';
import { AuthError } from '../src/auth/auth';
import { HueApiProvider } from '../src/providers/hue-api';

describe('HueApiProvider token trouble (finding 14)', () => {
  it('offline while refreshing is a network error', async () => {
    const p = new HueApiProvider('https://api.invalid', () => Promise.reject(new AuthError('network', 'x')));
    await expect(p.me()).rejects.toMatchObject({ code: 'network' });
  });

  it('a throttled or failing Cognito keeps the session and says so, not "signed out"', async () => {
    const p = new HueApiProvider('https://api.invalid', () => Promise.reject(new AuthError('TooManyRequestsException', 'x')));
    await expect(p.me()).rejects.toMatchObject({ code: 'auth_unavailable' });
  });

  it('a rejected refresh token signs out', async () => {
    const p = new HueApiProvider('https://api.invalid', () => Promise.resolve(null));
    await expect(p.me()).rejects.toMatchObject({ code: 'signed_out', status: 401 });
  });
});
