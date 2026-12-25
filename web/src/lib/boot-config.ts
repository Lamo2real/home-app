/**
 * `/config.json` at start (CONTRACT.md §8). The demo home is only for a site that has no config. A phone with no
 * internet, or a server that has trouble, is not that: pretend lamps must never stand in for somebody's own. Then the
 * last config that worked on this device is used, and with none kept the app says it can't be reached.
 */
import type { RuntimeConfig } from '../../../shared/contract';
import { readItem, writeItem } from './storage';
import { timed } from './timeout';

/** The last config that worked. It holds public ids only: no sign-in, nothing about a home. */
export const CONFIG_KEY = 'lumen.config';
/** A start on a line that never answers goes on with the kept config after this long. */
export const CONFIG_WAIT_MS = 5000;

/** `none`: this site has no config, so it is the demo. `unreachable`: nobody knows, and nothing is kept. */
export type BootConfig = { kind: 'config'; config: RuntimeConfig } | { kind: 'none' } | { kind: 'unreachable' };

function asConfig(x: unknown): RuntimeConfig | null {
  const c = x as Partial<RuntimeConfig> | null;
  return c && typeof c.apiBase === 'string' && typeof c.region === 'string' && typeof c.auth?.clientId === 'string' ? c as RuntimeConfig : null;
}

function kept(): RuntimeConfig | null {
  try { return asConfig(JSON.parse(readItem(CONFIG_KEY) ?? 'null')); } catch { return null; }
}

/** Passing trouble on the server's side, not an answer about the file. */
const trouble = (status: number) => status >= 500 || status === 429 || status === 408;

export async function readConfig(fetcher: typeof fetch = (...a) => fetch(...a)): Promise<BootConfig> {
  try {
    return await timed(CONFIG_WAIT_MS, async (signal) => {
      const res = await fetcher('/config.json', { cache: 'no-store', signal });
      if (trouble(res.status)) throw new Error(`config ${res.status}`);
      const json = res.ok && (res.headers.get('content-type') ?? '').includes('json');
      const config = json ? asConfig(await res.json()) : null;
      writeItem(CONFIG_KEY, config && JSON.stringify(config));
      return config ? { kind: 'config', config } : { kind: 'none' };
    });
  } catch {
    const config = kept();
    return config ? { kind: 'config', config } : { kind: 'unreachable' };
  }
}
