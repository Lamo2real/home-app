import { describe, expect, it, vi } from 'vitest';
import {
  HOME_ZOOM, MIN_GAP_MS, NOMINATIM, parseResults, RESULT_LIMIT, roundCoord, SearchError, searchAddress, searchErrorText, searchUrl, Throttle,
} from '../src/lib/geocode';

// Made-up places only (the repo is public): nothing here is anyone's home.
const SAMPLE = [
  { place_id: 1, lat: '45.1234567', lon: '7.6543219', display_name: '12, Example Street, Sampletown, Exampleland', name: '', type: 'house' },
  { place_id: 2, lat: '45.2', lon: '7.7', display_name: 'Make-Believe Tower, Fictional Road 3, Sampletown', name: 'Make-Believe Tower' },
  { place_id: 3, lat: 'nope', lon: '7', display_name: 'Broken' },
  { place_id: 4, lat: '95', lon: '7', display_name: 'Off the globe' },
];

describe('rounding', () => {
  it('keeps 4 decimals (~10 m) and no -0', () => {
    expect(roundCoord(45.1234567)).toBe(45.1235);
    expect(roundCoord(-7.65432)).toBe(-7.6543);
    expect(roundCoord(-0.00001)).toBe(0);
    expect(Object.is(roundCoord(-0.00001), -0)).toBe(false);
  });
});

describe('the search address', () => {
  it('asks Nominatim for jsonv2, 5 places, in the UI language', () => {
    const u = new URL(searchUrl('  Example Street 12, Sampletown ', 'sv'));
    expect(`${u.origin}${u.pathname}`).toBe(NOMINATIM);
    expect(u.searchParams.get('format')).toBe('jsonv2');
    expect(u.searchParams.get('limit')).toBe(String(RESULT_LIMIT));
    expect(u.searchParams.get('q')).toBe('Example Street 12, Sampletown');
    expect(u.searchParams.get('accept-language')).toBe('sv');
    expect(HOME_ZOOM).toBe(18);
  });
});

describe('reading the results', () => {
  it('lists places in plain words and drops broken ones', () => {
    expect(parseResults(SAMPLE)).toEqual([
      { title: 'Example Street 12', detail: 'Sampletown, Exampleland', lat: 45.1234567, lon: 7.6543219 },
      { title: 'Make-Believe Tower', detail: 'Fictional Road 3, Sampletown', lat: 45.2, lon: 7.7 },
    ]);
  });
  it('anything that is not a list is no places', () => {
    expect(parseResults(null)).toEqual([]);
    expect(parseResults({ error: 'x' })).toEqual([]);
    expect(parseResults([null, 3, 'x'])).toEqual([]);
  });
  it('never more than 5', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ lat: '1', lon: String(i), display_name: `Place ${i}` }));
    expect(parseResults(many)).toHaveLength(5);
  });
});

describe('at most one request a second', () => {
  it('waits out the rest of the second, and queues quick calls a second apart', async () => {
    let t = 10_000;
    const slept: number[] = [];
    const th = new Throttle(MIN_GAP_MS, () => t, async (ms) => { slept.push(ms); t += ms; });
    await th.wait();
    expect(slept).toEqual([]);
    t += 300;
    await th.wait();
    expect(slept).toEqual([700]);
    t += 5000;
    await th.wait();
    expect(slept).toEqual([700]);
  });
  it('two searches in a row reach Nominatim a full second apart', async () => {
    let t = 0;
    const at: number[] = [];
    const th = new Throttle(MIN_GAP_MS, () => t, async (ms) => { t += ms; });
    const f = vi.fn(async () => { at.push(t); return new Response(JSON.stringify(SAMPLE)); });
    await searchAddress('Example Street 12', { fetch: f as unknown as typeof fetch, throttle: th, lang: 'en' });
    await searchAddress('Example Street 14', { fetch: f as unknown as typeof fetch, throttle: th, lang: 'en' });
    expect(at).toEqual([0, 1000]);
  });
});

describe('searching', () => {
  const quick = () => new Throttle(0);
  it('sends only the address, without cookies, and only to Nominatim', async () => {
    const f = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(SAMPLE)));
    const places = await searchAddress('Example Street 12', { fetch: f as unknown as typeof fetch, throttle: quick(), lang: 'en' });
    expect(places).toHaveLength(2);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url.startsWith(`${NOMINATIM}?`)).toBe(true);
    expect(init?.credentials).toBe('omit');
    expect(init?.method ?? 'GET').toBe('GET');
  });
  it('an empty box asks nothing', async () => {
    const f = vi.fn();
    expect(await searchAddress('   ', { fetch: f as unknown as typeof fetch, throttle: quick() })).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
  it('fails clearly: an error answer, a broken body, no network', async () => {
    const bad = vi.fn(async () => new Response('nope', { status: 503 }));
    await expect(searchAddress('x', { fetch: bad as unknown as typeof fetch, throttle: quick() })).rejects.toBeInstanceOf(SearchError);
    const junk = vi.fn(async () => new Response('<html>'));
    await expect(searchAddress('x', { fetch: junk as unknown as typeof fetch, throttle: quick() })).rejects.toBeInstanceOf(SearchError);
    const down = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await expect(searchAddress('x', { fetch: down as unknown as typeof fetch, throttle: quick() })).rejects.toBeInstanceOf(SearchError);
    expect(searchErrorText(new SearchError('failed'), true)).toBe(
      'The map search isn’t answering right now. Wait a moment and try again, or drag the pin on the map.');
    // No home saved yet, so no map: point at the two numbers instead of a pin that is not there.
    expect(searchErrorText(new SearchError('failed'), false)).toBe(
      'The map search isn’t answering right now. Wait a moment and try again, or type the two numbers below.');
    expect(searchErrorText(new SearchError('offline'), false)).toMatch(/offline/);
  });
  it('never keeps the address: nothing is written to storage', async () => {
    const writes: string[] = [];
    const store = () => ({ getItem: () => null, setItem: (k: string, v: string) => void writes.push(`${k}=${v}`), removeItem: () => {}, clear: () => {}, key: () => null, length: 0 });
    vi.stubGlobal('localStorage', store());
    vi.stubGlobal('sessionStorage', store());
    try {
      const f = vi.fn(async () => new Response(JSON.stringify(SAMPLE)));
      await searchAddress('Example Street 12, Sampletown', { fetch: f as unknown as typeof fetch, throttle: quick() });
      expect(writes).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
