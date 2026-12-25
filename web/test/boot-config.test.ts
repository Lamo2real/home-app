/** `/config.json` at start (CONTRACT.md §8): the demo home never stands in for somebody's own. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_KEY, CONFIG_WAIT_MS, readConfig } from '../src/lib/boot-config';
import { memoryStorage } from './fake-provider';

const CONFIG = { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'c' } };
const json = (body: unknown, status = 200) => async () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const offline = async () => { throw new TypeError('Failed to fetch'); };

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the config at start', () => {
  it.each([
    ['no internet', offline],
    ['a server in trouble (503)', json({}, 503)],
    ['too many requests (429)', json({}, 429)],
    ['an answer cut off half way', json('{"apiBase":')],
  ])('with %s, uses the last config that worked, not the demo', async (_, trouble) => {
    expect(await readConfig(json(CONFIG))).toEqual({ kind: 'config', config: CONFIG });
    expect(await readConfig(trouble)).toEqual({ kind: 'config', config: CONFIG });
  });

  it('with no internet and nothing kept, says it can’t be reached: never the demo', async () => {
    expect(await readConfig(offline)).toEqual({ kind: 'unreachable' });
    localStorage.setItem(CONFIG_KEY, '{"apiBase":1}'); // not a config
    expect(await readConfig(offline)).toEqual({ kind: 'unreachable' });
    localStorage.setItem(CONFIG_KEY, '{oops');
    expect(await readConfig(offline)).toEqual({ kind: 'unreachable' });
  });

  it('a line that never answers does not hold the start up for ever', async () => {
    await readConfig(json(CONFIG));
    vi.useFakeTimers();
    const slow = readConfig(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(CONFIG_WAIT_MS);
    expect(await slow).toEqual({ kind: 'config', config: CONFIG });
  });

  it('a site with no config is the demo, and an old config is forgotten', async () => {
    await readConfig(json(CONFIG));
    const page = async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
    expect(await readConfig(page)).toEqual({ kind: 'none' });
    expect(localStorage.getItem(CONFIG_KEY)).toBeNull();
    expect(await readConfig(json({}, 404))).toEqual({ kind: 'none' });
    expect(await readConfig(json({}, 403))).toEqual({ kind: 'none' });
  });
});
