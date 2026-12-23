/** Photographs of the home (docs/LOOK.md "Photographs"): which picture each card shows now. */
import { useSyncExternalStore } from 'react';

/** What a picture shows: a scene or an idea for one (always after dark), or a room as its lamps and the sky are now. */
export type PhotoOf = { kind: 'scene' | 'idea' | 'room'; id: string };

const urls = new Map<string, string>();
const listeners = new Set<() => void>();
export const photoName = (of: PhotoOf) => `${of.kind}:${of.id}`;

export function setPhoto(name: string, url: string | null): void {
  if (url) urls.set(name, url); else urls.delete(name);
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** The picture's address, or null until it is ready. */
export function useHomePhoto(of: PhotoOf): string | null {
  const name = photoName(of);
  return useSyncExternalStore(subscribe, () => urls.get(name) ?? null, () => null);
}
