/**
 * "Where is your home?": the address search in Settings → Sun and weather (docs/TIME-AND-LOCATION.md).
 *
 * The browser asks OpenStreetMap's Nominatim directly, and only when the owner presses Search: never
 * on each keystroke, never more than once a second (Nominatim's usage policy). The address typed is
 * not stored, not logged and never sent to Lumen's own API. Only the coordinates the owner saves are
 * kept, rounded to 4 decimals (about 10 m).
 */
import { SITE_DECIMALS } from './layout-edit';

export const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
/** Nominatim's usage policy: at most one request per second. */
export const MIN_GAP_MS = 1000;
/** How many places the search lists. */
export const RESULT_LIMIT = 5;
/** How close the map starts on a place picked: about one building. */
export const HOME_ZOOM = 18;

export type Place = {
  /** The first part of the name, like "Example Street 12". */
  title: string;
  /** The rest, like "Sampletown, Exampleland". Empty when there is none. */
  detail: string;
  lat: number;
  lon: number;
};

/** A coordinate as saved: 4 decimals (~10 m), with no -0. */
export function roundCoord(v: number): number {
  const k = 10 ** SITE_DECIMALS;
  const out = Math.round(v * k) / k;
  return Object.is(out, -0) ? 0 : out;
}

/** The search address for `q`: `format=jsonv2&limit=5&q=…&accept-language=…`. */
export function searchUrl(q: string, lang: string): string {
  const p = new URLSearchParams({ format: 'jsonv2', limit: String(RESULT_LIMIT), q: q.trim(), 'accept-language': lang || 'en' });
  return `${NOMINATIM}?${p.toString()}`;
}

const finite = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

/** Nominatim's jsonv2 answer as plain places; anything broken or out of range is left out. */
export function parseResults(body: unknown): Place[] {
  if (!Array.isArray(body)) return [];
  const out: Place[] = [];
  for (const r of body) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const lat = finite(o.lat);
    const lon = finite(o.lon);
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const full = typeof o.display_name === 'string' ? o.display_name.trim() : '';
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    const parts = full.split(',').map((x) => x.trim()).filter(Boolean);
    // "12, Example Street, Sampletown": the house number reads better with its street.
    const numbered = parts.length > 1 && /^\d+[a-z]?$/i.test(parts[0]!);
    let head = numbered ? `${parts[1]} ${parts[0]}` : parts[0] ?? '';
    let rest = parts.slice(numbered ? 2 : 1);
    if (!head) head = name;
    if (!head) head = `${roundCoord(lat)}, ${roundCoord(lon)}`;
    // A named place (a building, a park) leads with its name; the address follows.
    if (name && !head.includes(name)) {
      rest = [head, ...rest];
      head = name;
    }
    out.push({ title: head, detail: rest.join(', '), lat, lon });
    if (out.length >= RESULT_LIMIT) break;
  }
  return out;
}

/**
 * Keeps requests at least `gap` ms apart: `wait()` resolves when the next one may go. One per
 * instance; the app uses one for all searches.
 */
export class Throttle {
  private last = -Infinity;
  constructor(
    private readonly gap = MIN_GAP_MS,
    private readonly now: () => number = () => Date.now(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}
  /** How long (ms) the next request would have to wait. */
  delay(): number { return Math.max(0, this.last + this.gap - this.now()); }
  async wait(): Promise<void> {
    const d = this.delay();
    // Reserve the slot before sleeping, so two quick calls queue a second apart.
    this.last = this.now() + d;
    if (d > 0) await this.sleep(d);
  }
}

export class SearchError extends Error {
  constructor(readonly kind: 'offline' | 'failed') { super(kind === 'offline' ? 'offline' : 'failed'); }
}

const shared = new Throttle();

/**
 * Asks Nominatim for `q`. Throws SearchError when it can't. The address goes only to Nominatim: it is
 * not kept anywhere, and no credentials or cookies are sent with it.
 */
export async function searchAddress(
  q: string,
  opts: { lang?: string; fetch?: typeof fetch; throttle?: Throttle; signal?: AbortSignal } = {},
): Promise<Place[]> {
  const text = q.trim();
  if (!text) return [];
  const f = opts.fetch ?? fetch;
  await (opts.throttle ?? shared).wait();
  let res: Response;
  try {
    res = await f(searchUrl(text, opts.lang ?? uiLang()), {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'strict-origin-when-cross-origin',
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new SearchError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed');
  }
  if (!res.ok) throw new SearchError('failed');
  let body: unknown;
  try { body = await res.json(); } catch { throw new SearchError('failed'); }
  return parseResults(body);
}

/** The language the app is shown in, for the names Nominatim returns. */
export function uiLang(): string {
  if (typeof document !== 'undefined' && document.documentElement.lang) return document.documentElement.lang;
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language;
  return 'en';
}

/** What to tell the owner when the search failed. `hasMap`: a map with a pin is on screen to drag instead. */
export function searchErrorText(e: unknown, hasMap: boolean): string {
  if (e instanceof SearchError && e.kind === 'offline') return 'You seem to be offline. Connect to the internet and search again.';
  const instead = hasMap ? 'drag the pin on the map' : 'type the two numbers below';
  return `The map search isn’t answering right now. Wait a moment and try again, or ${instead}.`;
}
