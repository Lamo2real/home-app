/**
 * Puts the light on the page (docs/LOOK.md "One light"): ten numbers and one word on <html>, changed only when the sky,
 * the weather or the lamps change. No timer of its own: the store already moves the sun every 30 seconds in Live.
 */
import { useSyncExternalStore } from 'react';
import type { TimeOfDay } from '../../../../shared/contract';
import { clearSkyDirect } from '../../lib/sun';
import { liveView } from '../../state/live';
import { liveActive, readSkyPref, type AppState, type Store } from '../../state/store';
import { FIXED_SKY, HOME_HEADING, lampLevel, lightVars, uiLight, type SkyLight, type UiLight } from './ui-light';

let current: UiLight = uiLight(FIXED_SKY.afternoon);
let heading = HOME_HEADING;
let redo: (() => void) | null = null;
const listeners = new Set<() => void>();

/** The sky as the interface sees it: the fixed mood, or the real sun and how much of it the clouds let through. */
export function skyLight(s: Pick<AppState, 'skyPref' | 'layout' | 'sky' | 'now' | 'timeOfDay'>): SkyLight {
  if (!liveActive(s) || !s.layout.site) return FIXED_SKY[s.timeOfDay] ?? FIXED_SKY.afternoon;
  const v = liveView(s.layout.site, s.sky, new Date(s.now));
  const alt = v.sun.altitudeDeg;
  // A share, not yes or no, so a passing cloud never switches the shadows hard.
  const clear = clearSkyDirect(alt);
  const share = !s.sky ? 1 : clear >= 60 ? s.sky.directRadiation / clear : 1 - s.sky.cloudCover / 100;
  return { altitude: alt, dir: v.engine.direction, direct: v.up ? Math.min(1, Math.max(0, share)) : 0 };
}

/** The wall's colour in light.css (a test keeps the two in step): day, low sun, night. */
export const WALL = { day: '#dcd9d3', low: '#dacbbf', night: '#212122' } as const;
export function wallColour(l: Pick<UiLight, 'finish' | 'warm'>): string {
  if (l.finish === 'night') return WALL.night;
  const at = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(at(WALL.day, i) + (at(WALL.low, i) - at(WALL.day, i)) * l.warm).toString(16).padStart(2, '0')).join('')}`;
}

function put(next: UiLight) {
  const html = document.documentElement;
  const same = JSON.stringify(next) === JSON.stringify(current) && html.dataset.light === next.finish;
  current = next;
  if (same) return;
  html.dataset.light = next.finish;
  for (const [k, v] of Object.entries(lightVars(next))) html.style.setProperty(k, v);
  html.dataset.side = next.lx < 0 ? 'left' : 'right';
  // The phone's own status bar and the browser's frame follow the wall.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', wallColour(next));
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', next.finish === 'night' ? 'dark' : 'light');
  listeners.forEach((f) => f());
}

/** Before the first paint: the sky picked last time on this device, or day and night by the clock. */
export function firstLight(now = new Date()): void {
  const picked = readSkyPref().timeOfDay;
  const h = now.getHours();
  const tod: TimeOfDay = picked ?? (h >= 8 && h < 17 ? 'afternoon' : 'night');
  put(uiLight(FIXED_SKY[tod], 0, heading));
  // Colours fade only from now on: the first screen is simply there.
  requestAnimationFrame(() => requestAnimationFrame(() => { document.documentElement.dataset.lit = ''; }));
}

/** Follows the store for as long as the app runs. */
export function followSky(store: Store): () => void {
  let was: unknown[] = [];
  const on = () => {
    const s = store.get();
    const now = [s.skyPref, s.timeOfDay, s.sky, s.layout.site, liveActive(s) ? s.now : 0, s.home?.lights, heading];
    if (now.every((v, i) => Object.is(v, was[i])) && was.length) return;
    was = now;
    put(uiLight(skyLight(s), lampLevel(s.home?.lights ?? []), heading, current.finish));
  };
  redo = on;
  on();
  const stop = store.subscribe(on);
  return () => { stop(); if (redo === on) redo = null; };
}

/** Home's first camera angle, from the engine: which side of the screen the sun is on. */
export function setHomeHeading(rad: number): void {
  if (!Number.isFinite(rad) || Math.abs(rad - heading) < 1e-3) return;
  heading = rad;
  redo?.();
}

export const getUiLight = (): UiLight => current;
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** The light now, for the few parts that work out a colour from it (a lamp's glow). */
export const useUiLight = (): UiLight => useSyncExternalStore(subscribe, getUiLight, getUiLight);

export function resetUiLightForTests(): void {
  current = uiLight(FIXED_SKY.afternoon); heading = HOME_HEADING; redo = null; listeners.clear();
}
