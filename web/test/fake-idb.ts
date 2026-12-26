/** A small IndexedDB for tests: open, one store, get, put, clear. jsdom has none. */
export function fakeIndexedDB(how: { silent?: boolean } = {}) {
  const dbs = new Map<string, Map<string, Map<string, unknown>>>();
  const later = (f: () => void) => { queueMicrotask(f); };
  return {
    dbs,
    open(name: string) {
      const req: Record<string, unknown> = {}, fresh = !dbs.has(name), stores = dbs.get(name) ?? new Map<string, Map<string, unknown>>();
      if (how.silent) return req;
      dbs.set(name, stores);
      req.result = {
        createObjectStore: (s: string) => stores.set(s, new Map()), close: () => {},
        transaction: () => {
          const t: Record<string, unknown> = {};
          later(() => later(() => (t.oncomplete as (() => void) | undefined)?.()));
          /** A request answers before its transaction is complete, as in the browser. */
          const answer = <R extends object>(r: R) => { later(() => (r as { onsuccess?: () => void }).onsuccess?.()); return r; };
          return Object.assign(t, { objectStore: (s: string) => { const m = stores.get(s)!; return { get: (k: string) => answer({ result: structuredClone(m.get(k)) }), put: (v: unknown, k: string) => { m.set(k, structuredClone(v)); return answer({ result: k }); }, clear: () => { m.clear(); return answer({}); } }; } });
        },
      };
      later(() => { if (fresh) (req.onupgradeneeded as (() => void) | undefined)?.(); (req.onsuccess as (() => void) | undefined)?.(); });
      return req;
    },
    deleteDatabase(name: string) { dbs.delete(name); return {}; },
  };
}
