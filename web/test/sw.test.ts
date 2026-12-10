// @vitest-environment node
import { describe, expect, it } from 'vitest';
import SOURCE from '../public/sw.js?raw';
import { buildVersion, stampServiceWorker, SW_VERSION_PLACEHOLDER } from '../sw-stamp';

const ORIGIN = 'https://lumen.test';
/** Path of a fetch input: a URL string, or a request object as the worker passes it on. */
const pathOf = (input: unknown) =>
  new URL(typeof input === 'string' ? input : String((input as { url: string }).url ?? input), ORIGIN).pathname;

/** In-memory CacheStorage, enough for sw.js. */
function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>();
  const key = pathOf;
  const open = async (name: string) => {
    await new Promise((r) => setTimeout(r, 0)); // real cache I/O: the page reads the body meanwhile
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      match: async (r: RequestInfo) => m.get(key(r))?.clone(),
      put: async (r: RequestInfo, res: Response) => { m.set(key(r), res); },
      addAll: async (urls: string[]) => { for (const u of urls) m.set(key(u), new Response(`body of ${u}`)); },
    };
  };
  return {
    stores,
    api: {
      open,
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
      match: async (r: RequestInfo) => {
        for (const m of stores.values()) { const hit = m.get(key(r)); if (hit) return hit.clone(); }
        return undefined;
      },
    },
  };
}

type Handler = (e: any) => void;

function loadWorker(
  source: string,
  fetcher: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  caches = fakeCaches(),
) {
  const handlers: Record<string, Handler> = {};
  const skips: number[] = [];
  const self = {
    addEventListener: (type: string, fn: Handler) => { handlers[type] = fn; },
    skipWaiting: async () => { skips.push(Date.now()); },
    clients: { claim: async () => {} },
  };
  new Function('self', 'caches', 'fetch', 'location', source)(self, caches.api, fetcher, new URL(ORIGIN));

  const lifecycle = async (type: string) => {
    const waits: Promise<unknown>[] = [];
    handlers[type]!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  /** Dispatch a fetch; the page reads the body as soon as the response arrives, as a browser does. */
  const request = async (path: string, mode: RequestMode = 'navigate') => {
    const waits: Promise<unknown>[] = [];
    let responded: Promise<Response> | undefined;
    const req = { url: `${ORIGIN}${path}`, method: 'GET', mode };
    handlers.fetch!({ request: req, respondWith: (p: Promise<Response>) => { responded = p; }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    if (!responded) return undefined;
    const body = await (await responded).text();
    await Promise.all(waits);
    return body;
  };
  /** A message from the page, as postMessage delivers it. */
  const message = (data: unknown, ports: { postMessage: (m: unknown) => void }[] = []) => handlers.message?.({ data, ports });
  return { caches, lifecycle, request, message, skips };
}

const page = (html: string) => async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });

describe('service worker', () => {
  it('refreshes the cached shell on every online navigation', async () => {
    let html = '<script src="/assets/index-old.js"></script>';
    const sw = loadWorker(stampServiceWorker(SOURCE, 'v1'), async (input) => {
      const path = pathOf(input);
      return path === '/' || path === '/rooms' ? page(html)() : new Response(`asset ${path}`);
    });
    await sw.lifecycle('install');

    html = '<script src="/assets/index-new.js"></script>';
    expect(await sw.request('/rooms')).toBe(html);

    const shell = await (await sw.caches.api.open('lumen-shell-v1')).match('/');
    expect(await shell!.text()).toBe(html);
  });

  it('serves the cached shell when offline', async () => {
    let online = true;
    const sw = loadWorker(stampServiceWorker(SOURCE, 'v1'), async () => {
      if (!online) throw new TypeError('Failed to fetch');
      return page('<p>shell</p>')();
    });
    await sw.lifecycle('install');
    online = false;
    expect(await sw.request('/')).toBe('<p>shell</p>');
  });

  it('caches hashed assets after the page has read them', async () => {
    const sw = loadWorker(stampServiceWorker(SOURCE, 'v1'), async (input) =>
      new Response(`asset ${pathOf(input)}`));
    expect(await sw.request('/assets/chunk-abc.js', 'no-cors')).toBe('asset /assets/chunk-abc.js');
    const hit = await (await sw.caches.api.open('lumen-assets-v1')).match('/assets/chunk-abc.js');
    expect(await hit!.text()).toBe('asset /assets/chunk-abc.js');
  });

  it('precaches the bundles index.html loads, and a new build drops the old caches', async () => {
    const html = '<script type="module" src="/assets/index-a1.js"></script><link rel="modulepreload" href="/assets/three-b2.js"><link rel="stylesheet" href="/assets/index-c3.css">';
    const v1 = loadWorker(stampServiceWorker(SOURCE, 'v1'), page(html));
    await v1.lifecycle('install');
    expect([...v1.caches.stores.get('lumen-assets-v1')!.keys()].sort())
      .toEqual(['/assets/index-a1.js', '/assets/index-c3.css', '/assets/three-b2.js']);

    // The next deploy's worker, same origin, same CacheStorage.
    const v2 = loadWorker(stampServiceWorker(SOURCE, 'v2'), page(html.replace('a1', 'z9')), v1.caches);
    await v2.lifecycle('install');
    await v2.lifecycle('activate');
    expect([...v1.caches.stores.keys()].sort()).toEqual(['lumen-assets-v2', 'lumen-shell-v2']);
  });

  it('leaves the API and config.json to the network', async () => {
    const sw = loadWorker(stampServiceWorker(SOURCE, 'v1'), page('x'));
    expect(await sw.request('/api/home', 'cors')).toBeUndefined();
    expect(await sw.request('/config.json', 'cors')).toBeUndefined();
  });
});

describe('waiting for Update now (docs/UPDATES.md)', () => {
  it('install does not call skipWaiting: a new build waits', async () => {
    const sw = loadWorker(stampServiceWorker(SOURCE, 'v1'), page('x'));
    await sw.lifecycle('install');
    expect(sw.skips).toHaveLength(0);
    // Not even mentioned in the install handler's code.
    const install = SOURCE.slice(SOURCE.indexOf("addEventListener('install'"), SOURCE.indexOf("addEventListener('message'"));
    expect(install).not.toMatch(/skipWaiting\(/);
  });

  it('SKIP_WAITING from the page makes it take over', async () => {
    const sw = loadWorker(stampServiceWorker(SOURCE, 'v1'), page('x'));
    sw.message({ type: 'SOMETHING_ELSE' });
    sw.message(null);
    expect(sw.skips).toHaveLength(0);
    sw.message({ type: 'SKIP_WAITING' });
    expect(sw.skips).toHaveLength(1);
  });

  it('GET_VERSION answers with the build version on the given port', () => {
    const sw = loadWorker(stampServiceWorker(SOURCE, 'build-42'), page('x'));
    const got: unknown[] = [];
    sw.message({ type: 'GET_VERSION' }, [{ postMessage: (m) => got.push(m) }]);
    expect(got).toEqual([{ version: 'build-42' }]);
    sw.message({ type: 'GET_VERSION' }); // no port: nothing to answer, no crash
  });
});

describe('build stamp', () => {
  it('names the caches after the build so each deploy changes sw.js', () => {
    expect(SOURCE).toContain(SW_VERSION_PLACEHOLDER);
    const a = stampServiceWorker(SOURCE, buildVersion(['assets/index-a1.js', 'index.html'], '<html>a</html>'));
    const b = stampServiceWorker(SOURCE, buildVersion(['assets/index-z9.js', 'index.html'], '<html>b</html>'));
    expect(a).not.toContain(SW_VERSION_PLACEHOLDER);
    expect(a).not.toBe(b);
  });

  it('is stable for the same build and refuses a worker without the placeholder', () => {
    expect(buildVersion(['b', 'a'], 'x')).toBe(buildVersion(['a', 'b'], 'x'));
    expect(() => stampServiceWorker('const VERSION = "fixed";', 'v1')).toThrow(/placeholder/);
  });
});
