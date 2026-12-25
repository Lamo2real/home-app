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
  /** Shown as small as a stamp: made small too, so a page full of them is there within seconds. */
  small?: boolean;
};

const urls = new Map<string, string>();
const asked = new Map<string, number>();
const seeing = new Set<() => void>(), asking = new Set<() => void>(), forgetting = new Set<() => void>();
/** 'scene:movie', in a room 'scene@kitchen:movie', for the whole home 'scene@:movie'; a small one has '~' before it. Read by photoSpec in photo-plan.ts. */
export const photoName = (of: PhotoOf) => `${of.small ? '~' : ''}${of.kind}${of.room === undefined ? '' : `@${encodeURIComponent(of.room ?? '')}`}:${of.id}`;

export function setPhoto(name: string, url: string | null, none = false): void {
  if (none !== never.has(name)) { if (none) never.add(name); else never.delete(name); seeing.forEach((f) => f()); }
  if ((urls.get(name) ?? null) === url) return;
  if (url) urls.set(name, url); else urls.delete(name);
  seeing.forEach((f) => f());
}
export const photoShown = (name: string): string | null => urls.get(name) ?? null;
/** The photographs on the screen now, in the order they were asked for. */
export const askedPhotos = (): string[] => [...asked.keys()];
export function onAsked(f: () => void): () => void { asking.add(f); return () => { asking.delete(f); }; }

const subscribe = (f: () => void) => { seeing.add(f); return () => { seeing.delete(f); }; };
/** Asked for, but there is nothing to photograph: nobody waits for these. */
const never = new Set<string>();
let making = false, favourite: string | null = null;
/** The photographs are being made on this device: what is asked for will come. Not where the graphics can't. */
export function setMaking(on: boolean): void { if (making === on) return; making = on; seeing.forEach((f) => f()); }
/** This one is made before the others: the chosen scene's. */
export const preferPhoto = (name: string | null): void => { favourite = name; };
export const preferred = (): string | null => favourite;
/** Whether some of these are still on their way: until none is, all of them wait, and then come in together. */
export const photosComing = (names: readonly string[]): boolean => making && names.some((n) => !urls.has(n) && !never.has(n));
export const usePhotosComing = (names: readonly string[]): boolean => useSyncExternalStore(subscribe, () => photosComing(names), () => false);

/** Cards you can see now: theirs are made before those further down the page. */
const sight = new Map<string, number>(), widths = new Map<string, number>();
export const inSight = (name: string): boolean => sight.has(name);
/** How many of the screen's own points its widest mount is wide; 0 when it was not seen yet. */
export const mountWidth = (name: string): number => widths.get(name) ?? 0;
export function measurePhoto(name: string, width: number): void { if (width > mountWidth(name)) widths.set(name, width); }
export function seePhoto(name: string): () => void {
  sight.set(name, (sight.get(name) ?? 0) + 1);
  return () => { const n = (sight.get(name) ?? 1) - 1; if (n > 0) sight.set(name, n); else sight.delete(name); };
}

/** Asks for a photograph for as long as it is on the screen. Returns how to stop asking. */
export function askPhoto(name: string): () => void {
  asked.set(name, (asked.get(name) ?? 0) + 1);
  asking.forEach((f) => f());
  return () => { const n = (asked.get(name) ?? 1) - 1; if (n > 0) asked.set(name, n); else { asked.delete(name); widths.delete(name); } };
}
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
