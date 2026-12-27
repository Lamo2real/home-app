import { createContext, useContext, useEffect, useRef } from 'react';
import type { Light, GradientTarget, LightEffect, LightTarget, Room } from '../../../shared/contract';
import { lightRgb, rgbToHex, xyToRgb, mirekToRgb } from '../lib/color';
import { afterStepOut } from '../lib/home-history';
import { useStore, type AppState, type Store } from '../state/store';
import { lightWord } from './look/words';

export const StoreContext = createContext<Store | null>(null);

export function useAppStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error('StoreContext missing');
  return s;
}

export function useApp<T>(select: (s: AppState) => T): T {
  return useStore(useAppStore(), select);
}

/** Escape anywhere calls `onClose`. Bound once: the latest `onClose` is kept in a ref, so an inline arrow is fine. */
export function useEscape(onClose: () => void): void {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') latest.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export type LightView = {
  light: Light;
  room: Room | undefined;
  /** What to show in controls: the pending target if any, else the bulb's report. */
  shown: {
    on: boolean; brightness: number; mirek: number | null; xy: { x: number; y: number } | null;
    /** v1.29, only on a lamp that shows one. */
    gradient?: GradientTarget; effect?: LightEffect;
  };
  state: 'ok' | 'pending' | 'failed';
  reason: string | null;
  color: string;           // CSS colour of the light as shown
};

export function viewLight(s: Pick<AppState, 'home' | 'pending' | 'failed'>, id: string): LightView | null {
  const light = s.home?.lights.find((l) => l.id === id);
  if (!light) return null;
  const p: LightTarget | undefined = s.pending[id]?.target;
  // A colour asked for takes a gradient's place; an effect stays until it is ended.
  const gradient = p?.gradient ?? (p?.xy || p?.mirek !== undefined || !light.gradient?.points.length ? undefined : { points: light.gradient.points, mode: light.gradient.mode });
  const effect = p?.effect ?? light.effect;
  const shown: LightView['shown'] = {
    on: p ? p.on : light.on,
    brightness: p?.brightness ?? light.brightness,
    mirek: p ? (p.xy ? null : p.mirek ?? light.mirek) : light.mirek,
    xy: p ? (p.mirek !== undefined ? null : p.xy ?? light.xy) : light.xy,
    ...(gradient ? { gradient } : {}),
    ...(effect && effect.name !== 'no_effect' ? { effect } : {}),
  };
  const rgb = shown.xy ? xyToRgb(shown.xy) : shown.mirek ? mirekToRgb(shown.mirek) : lightRgb(light);
  return {
    light,
    room: s.home?.rooms.find((r) => r.id === light.roomId),
    shown,
    state: s.pending[id] ? 'pending' : s.failed[id] ? 'failed' : 'ok',
    reason: s.failed[id] ?? null,
    color: rgbToHex(rgb),
  };
}

/** "55 %, warm white", or "Off" (docs/LOOK.md "Words"). The exact kelvin is in the lamp's own panel. */
export function describeShown(v: LightView): string {
  if (!v.shown.on) return 'Off';
  return [`${Math.round(v.shown.brightness)} %`, lightWord(v.shown)].filter(Boolean).join(', ');
}

/** A lamp's line in a list: what it does now, or what is wrong with it. */
export function describeLamp(v: LightView): string {
  if (v.state === 'pending') return 'Waiting for the lamp';
  if (!v.light.reachable) return 'Not responding';
  if (v.state === 'failed') return 'Not confirmed';
  return describeShown(v);
}

export const REASONS: Record<string, string> = {
  unreachable: 'Not responding. Check that the lamp has power.',
  timeout: "Didn't confirm in time. It may still change.",
  rejected: 'The bridge refused the change.',
  not_found: 'This light is no longer on the bridge.',
  rate_limited: 'Hue is busy. Try again in a moment.',
  busy: 'Hue is busy. Try again in a moment.',
  unavailable: "Hue isn't answering right now. Try again.",
  unauthorized: 'Hue needs to be connected again in Settings.',
  offline: "You're offline. The change wasn't sent.",
};

export function navigate(path: string) {
  if (afterStepOut(() => navigate(path))) return; // a panel on Home was closed this moment (lib/home-history.ts)
  if (location.pathname === path) return;
  history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
