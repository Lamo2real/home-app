/**
 * A scene in a link (docs/MODES.md "Share", CONTRACT.md v1.29 D17): `/scenes#share=<base64url of SharedScene>`. It
 * carries colours, never an id or a name of a lamp or room, and the part after `#` is never sent to a server. A link
 * from anywhere is only data: everything in it is checked before it is used. Pure.
 */
import type { AppScene, LightTarget, SharedScene, XY } from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import { dealOut, palette } from './modes';

export const SHARE_PREFIX = '#share=';
const MAX_TARGETS = 20;
const MAX_LINK = 8000;

export function sharedScene(scene: AppScene, targets: LightTarget[]): SharedScene {
  const all = palette(targets);
  const lit = all.filter((t) => t.on);
  return { v: 1, name: scene.name.slice(0, MODE_LIMITS.nameMax), swatch: scene.swatch, targets: (lit.length ? lit : [{ on: false }]).slice(0, MAX_TARGETS) };
}

export function shareLink(shared: SharedScene, origin: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify(shared));
  const code = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${origin}/scenes${SHARE_PREFIX}${code}`;
}

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;
const xyOf = (v: unknown): XY | null => {
  const p = v as XY | null;
  return !!p && num(p.x, 0, 1) && num(p.y, 0, 1) ? { x: p.x, y: p.y } : null;
};
const MODES = ['interpolated_palette', 'interpolated_palette_mirrored', 'random_pixelated', 'segmented_palette'] as const;

/** One setting from a link, with only the fields Lumen knows; null when any of them is wrong. */
function targetOf(v: unknown): LightTarget | null {
  const t = v as LightTarget | null;
  if (!t || typeof t.on !== 'boolean') return null;
  if (!t.on) return { on: false };
  const out: LightTarget = { on: true };
  if (t.brightness !== undefined) { if (!num(t.brightness, 0, 100)) return null; out.brightness = t.brightness; }
  if (t.mirek !== undefined) { if (!num(t.mirek, 153, 500)) return null; out.mirek = Math.round(t.mirek); }
  if (t.xy !== undefined) { const xy = xyOf(t.xy); if (!xy) return null; out.xy = xy; }
  if (t.gradient !== undefined) {
    const points = Array.isArray(t.gradient?.points) ? t.gradient.points.map(xyOf) : [];
    if (points.length < 2 || points.length > 5 || points.some((p) => !p)) return null;
    out.gradient = { points: points as XY[], ...(MODES.includes(t.gradient.mode!) ? { mode: t.gradient.mode } : {}) };
  }
  // An effect this home's lamps don't offer is left out when the scene is applied (lib/scenes.ts `fitTarget`).
  if (t.effect !== undefined && typeof t.effect?.name === 'string' && /^[a-z_]{1,32}$/.test(t.effect.name)) out.effect = { name: t.effect.name };
  return out;
}

/** The scene a `location.hash` carries, or null when it is not a good one. */
export function readShare(hash: string): SharedScene | null {
  if (!hash.startsWith(SHARE_PREFIX) || hash.length > MAX_LINK) return null;
  try {
    const raw = atob(hash.slice(SHARE_PREFIX.length).replace(/-/g, '+').replace(/_/g, '/'));
    const v = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)))) as SharedScene;
    if (v?.v !== 1 || typeof v.name !== 'string' || !v.name.trim() || !Array.isArray(v.targets)) return null;
    if (!v.targets.length || v.targets.length > MAX_TARGETS) return null;
    const targets = v.targets.map(targetOf);
    if (targets.some((t) => !t)) return null;
    const swatch = typeof v.swatch === 'string' && /^#[0-9a-f]{6}$/i.test(v.swatch) ? v.swatch : '#ffc98a';
    return { v: 1, name: v.name.trim().slice(0, MODE_LIMITS.nameMax), swatch, targets: targets as LightTarget[] };
  } catch {
    return null;
  }
}

/** A shared scene on these lamps: its colours handed round them. */
export function fromShared(shared: SharedScene, lampIds: string[], id: string, name = shared.name): AppScene {
  return { id, name, builtIn: false, swatch: shared.swatch, lights: dealOut(shared.targets, lampIds) };
}
