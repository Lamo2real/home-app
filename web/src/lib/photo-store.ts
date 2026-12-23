/**
 * Photographs of the home (docs/LOOK.md "Photographs"): which ones are asked for by what is on the screen, and which
 * picture each shows now. The cards ask; ui/look/photos.ts makes them.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { forgetKept } from './photo-cache';

/** What a picture shows: a scene or an idea for one (always after dark), or a room as its lamps and the sky are now. */
export type PhotoOf = {
  kind: 'scene' | 'idea' | 'room'; id: string;
  /** A scene or an idea: the room of the layout it is shown in. Null: the whole home's. Left out: the room picked on Home. */
  room?: string | null;
};

const urls = new Map<string, string>();
const asked = new Map<string, number>();
const seeing = new Set<() => void>(), asking = new Set<() => void>(), forgetting = new Set<() => void>();
/** 'scene:movie', in a room 'scene@kitchen:movie', for the whole home 'scene@:movie'. Read by photoSpec in photo-plan.ts. */
export const photoName = (of: PhotoOf) => `${of.kind}${of.room === undefined ? '' : `@${encodeURIComponent(of.room ?? '')}`}:${of.id}`;

export function setPhoto(name: string, url: string | null): void {
  if ((urls.get(name) ?? null) === url) return;
  if (url) urls.set(name, url); else urls.delete(name);
  seeing.forEach((f) => f());
}
export const photoShown = (name: string): string | null => urls.get(name) ?? null;
/** The photographs on the screen now, in the order they were asked for. */
export const askedPhotos = (): string[] => [...asked.keys()];
export function onAsked(f: () => void): () => void { asking.add(f); return () => { asking.delete(f); }; }

/** Asks for a photograph for as long as it is on the screen. Returns how to stop asking. */
export function askPhoto(name: string): () => void {
  asked.set(name, (asked.get(name) ?? 0) + 1);
  asking.forEach((f) => f());
  return () => { const n = (asked.get(name) ?? 1) - 1; if (n > 0) asked.set(name, n); else asked.delete(name); };
}
const subscribe = (f: () => void) => { seeing.add(f); return () => { seeing.delete(f); }; };

/** The picture's address, or null until it is ready. `ask`: the card is on the screen, so its picture may be taken. */
export function useHomePhoto(of: PhotoOf, ask = true): string | null {
  const name = photoName(of);
  useEffect(() => (ask ? askPhoto(name) : undefined), [name, ask]);
  return useSyncExternalStore(subscribe, () => photoShown(name), () => null);
}

/** Every photograph, gone from the screen, the memory and the device: at sign-out and for another account. */
export function forgetPhotos(): void {
  forgetting.forEach((f) => f());
  urls.clear();
  seeing.forEach((f) => f());
  forgetKept();
}
export function onForget(f: () => void): () => void { forgetting.add(f); return () => { forgetting.delete(f); }; }
