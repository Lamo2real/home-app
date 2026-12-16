import { afterEach, describe, expect, it, vi } from 'vitest';
import { localStore, readItem, sessionStore, writeItem } from '../src/lib/storage';

const memory = () => {
  const disk = new Map<string, string>();
  return {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => { disk.set(k, String(v)); },
    removeItem: (k: string) => { disk.delete(k); },
  };
};

describe('storage', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reads, writes and forgets in local or session storage', () => {
    const local = memory(), session = memory();
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', session);
    writeItem('k', 'v');
    writeItem('k', 's', 'session');
    expect(readItem('k')).toBe('v');
    expect(readItem('k', 'session')).toBe('s');
    writeItem('k', null);
    expect(readItem('k')).toBeNull();
    expect(session.getItem('k')).toBe('s');
    expect(localStore()).toBe(local);
    expect(sessionStore()).toBe(session);
  });

  it('never throws when the browser refuses storage', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('off'); },
    });
    expect(readItem('k')).toBeNull();
    expect(() => writeItem('k', 'v')).not.toThrow();
    expect(() => writeItem('k', null)).not.toThrow();
  });

  it('gives null when reading the storage itself throws', () => {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => { throw new DOMException('denied', 'SecurityError'); } });
    try {
      expect(sessionStore()).toBeNull();
      expect(readItem('k', 'session')).toBeNull();
      expect(() => writeItem('k', 'v', 'session')).not.toThrow();
    } finally {
      delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    }
  });
});
