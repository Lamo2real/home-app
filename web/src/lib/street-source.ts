/**
 * Which street stands round the home (docs/STREET.md "Where it comes from"), best first: the one in the owner's place
 * pack; in the sample home its made-up one; for a building found on the map, what OpenStreetMap knows round it, but
 * only after the owner said yes (lib/street-yes.ts). What the map said is kept on this device, so it is not asked
 * again on every visit. Nothing waits for a street, and no street is never an error: the building then stands on
 * its own ground.
 */
import type { Building, Site } from '../../../shared/contract';
import { buildingHeights, planToEnu, type P2 } from './building';
import { readItem, writeItem } from './storage';
import { fitStreet, moveStreet, readStreet, type StreetSpec } from './street-spec';

/** The street of the owner's place pack as it was sent, and how to open one of the pack's pictures by its name. */
export type PlaceStreet = { data: unknown; picture: (name: string) => Promise<string | null> };
export type StreetWish = { demo: boolean; /** The owner said yes to asking the map. Without it nothing goes out. */ mayAsk: boolean; building: Building; site: Pick<Site, 'lat' | 'lon' | 'northDeg'>; place?: PlaceStreet | null };
type Ways = { fetch?: typeof fetch; signal?: AbortSignal; now?: () => number };

/** Checked, and moved to where the home's building stands; null when it belongs to another building. */
function fittedTo(raw: unknown, outline: P2[]): StreetSpec | null {
  const { spec } = readStreet(raw), by = fitStreet(spec, outline);
  return by && (by[0] || by[1] ? moveStreet(spec, by) : spec);
}

/** Whether the place file's street is one for this building. One that isn't is passed over, and the map may be asked. */
export function packStreetFits(data: unknown, building: Building, site: StreetWish['site']): boolean {
  try { return !!fittedTo(data, building.footprint.map((p) => planToEnu([p[0], p[1]], site.northDeg, building.origin))); } catch { return false; }
}

export async function findStreet(w: StreetWish, ways: Ways = {}): Promise<StreetSpec | null> {
  const enu = (p: readonly [number, number]): P2 => planToEnu([p[0], p[1]], w.site.northDeg, w.building.origin);
  const outline = w.building.footprint.map(enu), h = buildingHeights(w.building);
  const fitted = (raw: unknown) => fittedTo(raw, outline);
  if (w.place?.data) {
    try { const s = fitted(await withPictures(w.place.data, w.place.picture)); if (s) return s; } catch (e) { console.warn('Lumen: the street in the place file cannot be used', e); }
  }
  if (w.demo) return fitted((await import('../engine/street/demo')).demoStreet());
  if (!w.building.osmId || !w.mayAsk) return null;
  const home = { outline, holes: (w.building.holes ?? []).map((r) => r.map(enu)), top: h.top - h.ground, osmId: w.building.osmId };
  const raw = await fromMap(w.building.osmId, w.site, home, ways);
  return raw ? readStreet(raw).spec : null;
}

/** Photos are named in the pack; the engine needs links. One that can't be opened is left out. */
async function withPictures(raw: unknown, open: PlaceStreet['picture']): Promise<unknown> {
  const photos = (raw as { photos?: unknown } | null)?.photos;
  if (!Array.isArray(photos)) return raw;
  const opened = await Promise.all((photos as { url?: unknown }[]).map(async (p) => { const url = typeof p?.url === 'string' ? await open(p.url).catch(() => null) : null; return url ? { ...p, url } : null; }));
  return { ...(raw as object), photos: opened.filter((p) => p) };
}

// ---------- the map, once ----------

/** Raise it when lib/street-osm.ts reads the map differently: kept streets are then made anew. */
export const RULES = 2;
const KEEP_MS = 90 * 24 * 3600_000;
/** After a "no" the map is left alone this long. */
export const AGAIN_MS = 10 * 60_000;
/** When the map last did not answer: kept on the device too, so a reload does not ask at once. */
const FAILED_KEY = 'lumen.streetFailed';
let failedAt = -Infinity;
const lastFailed = () => Math.max(failedAt, Number(readItem(FAILED_KEY)) || -Infinity);
const noteFailed = (at: number) => { failedAt = at; writeItem(FAILED_KEY, String(at)); };

/** Questions on their way, by what they ask: two who want the same street share one, and it stops when both leave. */
type Flight = { answer: Promise<unknown>; stop: AbortController; waiting: number };
const flying = new Map<string, Flight>();
function askOnce(key: string, ask: (signal: AbortSignal) => Promise<unknown>, signal?: AbortSignal): Promise<unknown> {
  const gone = () => new DOMException('Aborted', 'AbortError');
  if (signal?.aborted) return Promise.reject(gone());
  let found = flying.get(key);
  if (!found) {
    const stop = new AbortController();
    const made: Flight = found = { stop, waiting: 0, answer: ask(stop.signal).finally(() => { if (flying.get(key) === made) flying.delete(key); }) };
    flying.set(key, made);
  }
  const flight = found;
  flight.waiting++;
  return new Promise((done, fail) => {
    const leave = () => { fail(gone()); if (--flight.waiting === 0) { flying.delete(key); flight.stop.abort(); } };
    signal?.addEventListener('abort', leave, { once: true });
    void flight.answer.then(done, fail).finally(() => signal?.removeEventListener('abort', leave));
  });
}

async function fromMap(osmId: string, site: StreetWish['site'], home: { outline: P2[]; holes: P2[][]; top: number; osmId: string }, { fetch, signal, now = Date.now }: Ways): Promise<unknown> {
  const key = [RULES, osmId, site.lat.toFixed(5), site.lon.toFixed(5), home.top.toFixed(1)].join('|'), kept = await keptStreet(key);
  if (kept && now() - kept.at < KEEP_MS) return kept.street;
  // The map is a free service for everybody: after a "no" it is left alone for a while.
  if (now() - lastFailed() < AGAIN_MS) return kept?.street ?? null;
  return askOnce(key, async (stop) => {
    try {
      const { askMap, streetFromMap } = await import('./street-osm'), street = streetFromMap(await askMap(site, { fetch, signal: stop }), site, home);
      void keepStreet(key, { at: now(), street });
      return street;
    } catch (e) {
      if (stop.aborted || (e as Error)?.name === 'AbortError') throw e;
      noteFailed(now());
      return kept?.street ?? null;
    }
  }, signal);
}

/** Forgotten when somebody else signs in (lib/account.ts). */
export const STREET_DB = 'lumen-street';
const STORE = 'street';
type Kept = { at: number; street: unknown };
/** One go at this device's copy. Null when there is none, or the browser keeps nothing. */
function device<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest): Promise<T | null> {
  return new Promise((done) => {
    const nothing = () => done(null);
    // Some browsers never answer. Counted in turns of the page, not in seconds alone: while a slow device draws, an answer
    // that has long come waits for its turn, and the map would be asked again for nothing.
    let turns = 8;
    const wait = () => { if (turns-- > 0) setTimeout(wait, 250); else nothing(); };
    wait();
    try {
      const open = indexedDB.open(STREET_DB, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
      open.onerror = open.onblocked = nothing;
      open.onsuccess = () => {
        const db = open.result;
        try {
          const t = db.transaction(STORE, mode), req = run(t.objectStore(STORE));
          t.oncomplete = () => done((req.result as T | undefined) ?? null);
          t.onabort = t.onerror = nothing;
        } catch { nothing(); }
        db.close();
      };
    } catch { nothing(); }
  });
}
const keptStreet = (key: string) => device<Kept>('readonly', (s) => s.get(key));
/** One home, one street: the one before goes. */
const keepStreet = (key: string, v: Kept) => device('readwrite', (s) => { s.clear(); return s.put(v, key); });

/** The owner took the yes back: what the map said goes too. */
export const forgetStreet = () => device('readwrite', (s) => s.clear());

/** Whether the last question to the map got no answer (a place with no street is an answer). */
export const mapIsSilent = (now = Date.now()): boolean => now - lastFailed() < AGAIN_MS;

export function resetStreetForTests(): void { failedAt = -Infinity; writeItem(FAILED_KEY, null); flying.clear(); }
