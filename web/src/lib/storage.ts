/**
 * Browser storage that never throws (docs/INSTALL-AND-SETTINGS.md): private mode, a full quota or storage turned
 * off in the browser make reading `localStorage` itself, or writing to it, throw. Then a value lives for this
 * visit only, which is what every caller wants.
 */

type Where = 'local' | 'session';

/** localStorage, or null when the browser refuses it. */
export function localStore(): Storage | null {
  try { return localStorage; } catch { return null; }
}

/** sessionStorage (this tab only), or null when the browser refuses it. */
export function sessionStore(): Storage | null {
  try { return sessionStorage; } catch { return null; }
}

const store = (where: Where) => (where === 'local' ? localStore() : sessionStore());

/** The kept string, or null when there is none or storage is off. */
export function readItem(key: string, where: Where = 'local'): string | null {
  try { return store(where)?.getItem(key) ?? null; } catch { return null; }
}

/** Keeps `value`, or forgets the key when it is null. Does nothing when storage is off or full. */
export function writeItem(key: string, value: string | null, where: Where = 'local'): void {
  try {
    const s = store(where);
    if (value === null) s?.removeItem(key); else s?.setItem(key, value);
  } catch { /* private mode or full: kept for this visit only */ }
}
