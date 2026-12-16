/**
 * Light modes (docs/MODES.md, CONTRACT.md v1.8): the owner's own scenes. Pure logic for the mode editor:
 * a draft the form edits, turned into an AppScene to save, and back again to edit; the suggestions; the
 * "use how my lights are now" capture. The store saves and applies; the page only draws this.
 */
import type { AppScene, HomeLayout, HomeState, Light, LightTarget, Room, XY } from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import { clampKelvin, kelvinToContractMirek, kelvinToRgb, mirekToShownKelvin, rgbToHex } from './color';
import { resolveTarget } from './scenes';

/** One lamp's (or one room's) setting in the editor. Kelvin as the owner sees it; `xy` only when captured from a colour lamp. */
export type DraftTarget = { on: boolean; brightness: number; kelvin: number; xy?: XY };

/** How a room takes part: left alone, one setting for the whole room, or each lamp on its own. */
export type RoomUse = 'skip' | 'room' | 'lamps';

/** A lamp in "each lamp" mode: a setting, or `null` to leave that lamp alone. */
export type RoomDraft = { use: RoomUse; room: DraftTarget; lamps: Record<string, DraftTarget | null> };

export type ModeDraft = {
  id: string;
  name: string;
  /** True: "Whole home, all the same" (`all` for every lamp). False: room by room. */
  everywhere: boolean;
  all: DraftTarget;
  rooms: Record<string, RoomDraft>;
  /** Hue light ids of the lamps that are in no room. */
  loose: string[];
  /**
   * Room by room: the setting for the lamps in no room, or `null` to leave them alone. Saved as the
   * mode's `default` when nothing else is left alone, so it also reaches lamps put in no room later.
   */
  elsewhere: DraftTarget | null;
};

export const DEFAULT_TARGET: DraftTarget = { on: true, brightness: 60, kelvin: 2700 };
const OFF_SWATCH = '#2a2420';

export function newModeId(now = Date.now(), rand = Math.random()): string {
  return `mode-${now.toString(36)}${Math.floor(rand * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** Keep a target inside what the contract stores: brightness whole 0..100, Kelvin 2000..6500. */
export function cleanTarget(t: DraftTarget): DraftTarget {
  const b = Number.isFinite(t.brightness) ? t.brightness : DEFAULT_TARGET.brightness;
  const out: DraftTarget = { on: t.on, brightness: Math.round(Math.min(100, Math.max(0, b))), kelvin: clampKelvin(t.kelvin) };
  if (t.xy) out.xy = t.xy;
  return out;
}

export function toLightTarget(t: DraftTarget): LightTarget {
  if (!t.on) return { on: false };
  const c = cleanTarget(t);
  return c.xy ? { on: true, brightness: c.brightness, xy: c.xy } : { on: true, brightness: c.brightness, mirek: kelvinToContractMirek(c.kelvin) };
}

export function fromLightTarget(t: LightTarget, fallback: DraftTarget = DEFAULT_TARGET): DraftTarget {
  const out: DraftTarget = {
    on: t.on,
    brightness: t.brightness ?? fallback.brightness,
    kelvin: t.mirek !== undefined ? mirekToShownKelvin(t.mirek) : fallback.kelvin,
  };
  if (t.xy) out.xy = t.xy;
  return cleanTarget(out);
}

/** The lamp as it is right now, as an editor setting. */
export function fromLight(l: Light): DraftTarget {
  const out: DraftTarget = { on: l.on, brightness: Math.round(l.brightness), kelvin: l.mirek ? mirekToShownKelvin(l.mirek) : DEFAULT_TARGET.kelvin };
  if (l.colorMode === 'xy' && l.xy) out.xy = l.xy;
  return cleanTarget(out);
}

export const sameDraft = (a: DraftTarget, b: DraftTarget) =>
  a.on === b.on && (!a.on || (a.brightness === b.brightness && a.kelvin === b.kelvin && a.xy?.x === b.xy?.x && a.xy?.y === b.xy?.y));

const lampsOf = (room: Room, home: HomeState) =>
  room.lightIds.map((id) => home.lights.find((l) => l.id === id)).filter((l): l is Light => !!l);

const looseLamps = (home: HomeState) => {
  const inRoom = new Set(home.rooms.flatMap((r) => r.lightIds));
  return home.lights.filter((l) => !inRoom.has(l.id));
};

/** A fresh mode: the whole home at a warm 60 %. */
export function newDraft(home: HomeState, name = ''): ModeDraft {
  const rooms: Record<string, RoomDraft> = {};
  for (const r of home.rooms) {
    rooms[r.id] = { use: 'room', room: { ...DEFAULT_TARGET }, lamps: Object.fromEntries(r.lightIds.map((id) => [id, { ...DEFAULT_TARGET }])) };
  }
  const loose = looseLamps(home).map((l) => l.id);
  return { id: newModeId(), name, everywhere: true, all: { ...DEFAULT_TARGET }, rooms, loose, elsewhere: loose.length ? { ...DEFAULT_TARGET } : null };
}

/** Open a saved mode (or a suggestion) in the editor. Rooms and lamps the home no longer has are dropped. */
export function draftFromScene(scene: AppScene, home: HomeState): ModeDraft {
  const draft = newDraft(home, scene.name);
  draft.id = scene.id;
  const onlyDefault = !!scene.default && !Object.keys(scene.rooms ?? {}).length
    && !Object.keys(scene.lights ?? {}).length && !Object.keys(scene.archetypes ?? {}).length;
  if (onlyDefault) {
    draft.all = fromLightTarget(scene.default!);
    draft.elsewhere = { ...draft.all };
    for (const rd of Object.values(draft.rooms)) {
      rd.room = { ...draft.all };
      for (const id of Object.keys(rd.lamps)) rd.lamps[id] = { ...draft.all };
    }
    return draft;
  }
  draft.everywhere = false;
  if (scene.default) draft.all = fromLightTarget(scene.default);
  const looseTarget = looseLamps(home).map((l) => resolveTarget(scene, l, undefined)).find((t) => !!t);
  draft.elsewhere = scene.default ? fromLightTarget(scene.default) : looseTarget ? fromLightTarget(looseTarget) : null;
  for (const room of home.rooms) {
    const rd = draft.rooms[room.id]!;
    const lamps = lampsOf(room, home);
    const targets = lamps.map((l) => resolveTarget(scene, l, room));
    const own = scene.rooms?.[room.id];
    const overridden = lamps.some((l) => scene.lights?.[l.id]);
    if (own && !overridden) {
      rd.room = fromLightTarget(own);
      for (const id of Object.keys(rd.lamps)) rd.lamps[id] = { ...rd.room };
      continue;
    }
    if (targets.every((t) => !t)) { rd.use = 'skip'; continue; }
    const drafts = targets.map((t) => (t ? fromLightTarget(t) : null));
    const first = drafts[0];
    if (first && drafts.every((d) => d && sameDraft(d, first))) {
      rd.room = first;
      for (const id of Object.keys(rd.lamps)) rd.lamps[id] = { ...first };
      continue;
    }
    rd.use = 'lamps';
    rd.room = drafts.find((d): d is DraftTarget => !!d) ?? { ...DEFAULT_TARGET };
    lamps.forEach((l, i) => { rd.lamps[l.id] = drafts[i] ?? null; });
  }
  return draft;
}

/** "Use how my lights are now": every room and lamp as it is, keeping the name. */
export function captureDraft(home: HomeState, base: ModeDraft): ModeDraft {
  const loose = looseLamps(home).map(fromLight);
  const looseFirst = loose[0];
  const draft: ModeDraft = {
    ...base, everywhere: false, rooms: {},
    elsewhere: looseFirst && loose.every((d) => sameDraft(d, looseFirst)) ? looseFirst : base.elsewhere,
  };
  for (const room of home.rooms) {
    const lamps = lampsOf(room, home);
    const now = lamps.map(fromLight);
    const first = now[0];
    const uniform = !!first && now.every((d) => sameDraft(d, first));
    draft.rooms[room.id] = {
      use: lamps.length ? (uniform ? 'room' : 'lamps') : 'skip',
      room: first ? { ...first } : { ...DEFAULT_TARGET },
      lamps: Object.fromEntries(lamps.map((l, i) => [l.id, now[i]!])),
    };
  }
  return draft;
}

/** Does any lamp take part? A mode that changes nothing can't be saved. */
export function draftHasTargets(d: ModeDraft): boolean {
  if (d.everywhere || (d.elsewhere && d.loose.length)) return true;
  return Object.values(d.rooms).some((r) => r.use === 'room' || (r.use === 'lamps' && Object.values(r.lamps).some((t) => !!t)));
}

/** The colour of the card: the warmth of the brightest lit setting, or dark when everything is off. */
export function swatchFor(targets: DraftTarget[]): string {
  const lit = targets.filter((t) => t.on).sort((a, b) => b.brightness - a.brightness)[0];
  if (!lit) return OFF_SWATCH;
  return rgbToHex(kelvinToRgb(lit.kelvin));
}

export function sceneFromDraft(d: ModeDraft): AppScene {
  const name = d.name.trim().slice(0, MODE_LIMITS.nameMax);
  if (d.everywhere) {
    return { id: d.id, name, builtIn: false, swatch: swatchFor([d.all]), default: toLightTarget(d.all) };
  }
  const rooms: Record<string, LightTarget> = {};
  const lights: Record<string, LightTarget> = {};
  const used: DraftTarget[] = [];
  let leftAlone = false;
  for (const [id, r] of Object.entries(d.rooms)) {
    if (r.use === 'skip') leftAlone = true;
    if (r.use === 'room') { rooms[id] = toLightTarget(r.room); used.push(r.room); }
    if (r.use === 'lamps') {
      for (const [lid, t] of Object.entries(r.lamps)) {
        if (t) { lights[lid] = toLightTarget(t); used.push(t); } else leftAlone = true;
      }
    }
  }
  const scene: AppScene = { id: d.id, name, builtIn: false, swatch: '' };
  if (d.elsewhere) {
    used.push(d.elsewhere);
    // A `default` reaches every lamp not named, so it is only safe when no room or lamp is left alone;
    // otherwise the lamps in no room are named one by one.
    if (!leftAlone) scene.default = toLightTarget(d.elsewhere);
    else for (const lid of d.loose) lights[lid] = toLightTarget(d.elsewhere);
  }
  scene.swatch = swatchFor(used);
  if (Object.keys(rooms).length) scene.rooms = rooms;
  if (Object.keys(lights).length) scene.lights = lights;
  return scene;
}

/** "Cinema" → "Cinema copy", then "Cinema copy 2", never past the name limit. */
export function copyName(name: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  for (let i = 1; ; i++) {
    const tail = i === 1 ? ' copy' : ` copy ${i}`;
    const candidate = name.trim().slice(0, MODE_LIMITS.nameMax - tail.length) + tail;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

export function duplicateScene(scene: AppScene, taken: string[], id = newModeId()): AppScene {
  return { ...structuredClone(scene), id, name: copyName(scene.name, taken), builtIn: false };
}

// ---- Suggestions (docs/MODES.md "Ideas") ---------------------------------------------------------------

export type Suggestion = { key: string; name: string; about: string; target: DraftTarget; tvSideOff?: boolean };

export const SUGGESTIONS: Suggestion[] = [
  { key: 'cinema', name: 'Cinema', about: 'Very low and warm, the lamps by the TV off', target: { on: true, brightness: 10, kelvin: 2200 }, tvSideOff: true },
  { key: 'reading', name: 'Reading', about: 'Bright, soft white to read by', target: { on: true, brightness: 80, kelvin: 3000 } },
  { key: 'deep-work', name: 'Deep work', about: 'Full and cool, to stay sharp', target: { on: true, brightness: 100, kelvin: 5000 } },
  { key: 'evening-work', name: 'Evening work', about: 'Clear light that is not too cold', target: { on: true, brightness: 80, kelvin: 3500 } },
  { key: 'late-night-work', name: 'Late night work', about: 'Enough to work, warm so you can sleep later', target: { on: true, brightness: 50, kelvin: 2700 } },
  { key: 'friends-over', name: 'Friends over', about: 'Warm and cosy, bright enough to talk', target: { on: true, brightness: 60, kelvin: 2700 } },
  { key: 'night', name: 'Night', about: 'Just a glow, very warm', target: { on: true, brightness: 5, kelvin: 2000 } },
  { key: 'daylight', name: 'Daylight', about: 'Bright and cool, like a sunny day', target: { on: true, brightness: 100, kelvin: 5500 } },
];

/** Lamps within this distance (metres, on the plan) of a TV count as "by the TV". */
export const TV_SIDE_METRES = 2;

/** Hue light ids of the lamps standing near a TV in the layout. */
export function tvSideLights(layout: HomeLayout | null): string[] {
  if (!layout) return [];
  const tvs = layout.furniture.filter((f) => f.kind === 'tv');
  const out = new Set<string>();
  for (const fx of layout.fixtures) {
    if (!fx.hueLightId) continue;
    const near = tvs.some((tv) => Math.hypot(tv.position[0] - fx.position[0], tv.position[2] - fx.position[2]) <= TV_SIDE_METRES);
    if (near) out.add(fx.hueLightId);
  }
  return [...out];
}

/** A suggestion as a ready mode: the whole home at its setting, and for Cinema the lamps by the TV off. */
export function suggestionScene(s: Suggestion, home: HomeState, layout: HomeLayout | null, id = newModeId()): AppScene {
  const target = toLightTarget(s.target);
  const scene: AppScene = { id, name: s.name, builtIn: false, swatch: swatchFor([s.target]), default: target };
  if (s.tvSideOff) {
    const known = new Set(home.lights.map((l) => l.id));
    const off = tvSideLights(layout).filter((id) => known.has(id));
    if (off.length) scene.lights = Object.fromEntries(off.map((lid) => [lid, { on: false }]));
  }
  return scene;
}

/** Ideas not yet added: a suggestion goes away once a mode has its name. */
export function openSuggestions(saved: AppScene[]): Suggestion[] {
  const names = new Set(saved.map((s) => s.name.trim().toLowerCase()));
  return SUGGESTIONS.filter((s) => !names.has(s.name.toLowerCase()));
}

/** Words for a mode card: "Whole home · 10 % · 2200 K", or "3 rooms" when it varies. */
export function describeMode(scene: AppScene, home: HomeState | null): string {
  const one = (t: LightTarget) => (t.on ? `${Math.round(t.brightness ?? 100)}%${t.mirek ? ` · ${mirekToShownKelvin(t.mirek)} K` : ''}` : 'Off');
  const rooms = Object.keys(scene.rooms ?? {}).length;
  const lights = Object.keys(scene.lights ?? {}).length;
  if (scene.default && !rooms && !lights) return `Whole home · ${one(scene.default)}`;
  if (scene.default) return `Whole home · ${one(scene.default)}, some lamps different`;
  const roomIds = new Set([...Object.keys(scene.rooms ?? {}),
    ...Object.keys(scene.lights ?? {}).map((id) => home?.lights.find((l) => l.id === id)?.roomId ?? id)]);
  if (roomIds.size === 1 && rooms === 1) {
    const [rid, t] = Object.entries(scene.rooms!)[0]!;
    return `${home?.rooms.find((r) => r.id === rid)?.name ?? 'One room'} · ${one(t)}`;
  }
  return roomIds.size === 1 ? '1 room' : `${roomIds.size} rooms`;
}
