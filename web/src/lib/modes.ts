/**
 * Light modes (docs/MODES.md, CONTRACT.md v1.8): the owner's own scenes. Pure logic for the mode editor:
 * a draft the form edits, turned into an AppScene to save, and back again to edit; the suggestions; the
 * "use how my lights are now" capture. The store saves and applies; the page only draws this.
 */
import { bulbsOf } from './bulbs';
import type {
  AppScene, GradientMode, HomeLayout, HomeState, Light, LightEffect, LightTarget, ReadyScene, Room, SceneFolder, XY,
} from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import { clampKelvin, kelvinToContractMirek, kelvinToRgb, mirekToShownKelvin, rgbToHex, whiteWord } from './color';
import { resolveTarget } from './scenes';

/**
 * One lamp's (or one room's) setting in the editor. Kelvin as the owner sees it; `xy` only when captured from a colour
 * lamp. `gradient` (stripes) and `effect` (moving light) are carried as they were, so editing never loses them.
 */
export type DraftTarget = {
  on: boolean; brightness: number; kelvin: number; xy?: XY;
  gradient?: { points: XY[]; mode?: GradientMode }; effect?: LightEffect;
};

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
  /**
   * Room by room: the lamps that are in no room, one more group set like a room. As "Whole room" it is
   * saved as the mode's `default` when nothing else is left alone, so it also reaches lamps put in no
   * room later; otherwise its lamps are named one by one.
   */
  loose: RoomDraft;
};

const DEFAULT_TARGET: DraftTarget = { on: true, brightness: 60, kelvin: 2700 };
const OFF_SWATCH = '#2a2420';

function newModeId(now = Date.now(), rand = Math.random()): string {
  return `mode-${now.toString(36)}${Math.floor(rand * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** Keep a target inside what the contract stores: brightness whole 0..100, Kelvin 2000..6500. */
export function cleanTarget(t: DraftTarget): DraftTarget {
  const b = Number.isFinite(t.brightness) ? t.brightness : DEFAULT_TARGET.brightness;
  const out: DraftTarget = { on: t.on, brightness: Math.round(Math.min(100, Math.max(0, b))), kelvin: clampKelvin(t.kelvin) };
  if (t.xy) out.xy = t.xy;
  if (t.gradient) out.gradient = t.gradient;
  if (t.effect) out.effect = t.effect;
  return out;
}

function toLightTarget(t: DraftTarget): LightTarget {
  if (!t.on) return { on: false };
  const c = cleanTarget(t);
  const colour = c.gradient ? { gradient: c.gradient } : c.xy ? { xy: c.xy } : { mirek: kelvinToContractMirek(c.kelvin) };
  return { on: true, brightness: c.brightness, ...colour, ...(c.effect ? { effect: c.effect } : {}) };
}

function fromLightTarget(t: LightTarget, fallback: DraftTarget = DEFAULT_TARGET): DraftTarget {
  const out: DraftTarget = {
    on: t.on,
    brightness: t.brightness ?? fallback.brightness,
    kelvin: t.mirek !== undefined ? mirekToShownKelvin(t.mirek) : fallback.kelvin,
  };
  if (t.xy) out.xy = t.xy;
  if (t.gradient) out.gradient = t.gradient;
  if (t.effect) out.effect = t.effect;
  return cleanTarget(out);
}

/** The lamp as it is right now, as an editor setting. */
function fromLight(l: Light): DraftTarget {
  const out: DraftTarget = { on: l.on, brightness: Math.round(l.brightness), kelvin: l.mirek ? mirekToShownKelvin(l.mirek) : DEFAULT_TARGET.kelvin };
  if (l.gradient?.points.length) out.gradient = { points: l.gradient.points, mode: l.gradient.mode };
  else if (l.colorMode === 'xy' && l.xy) out.xy = l.xy;
  if (l.effect && l.effect.name !== 'no_effect') out.effect = l.effect;
  return cleanTarget(out);
}

const sameDraft = (a: DraftTarget, b: DraftTarget) =>
  a.on === b.on && (!a.on || (a.brightness === b.brightness && a.kelvin === b.kelvin && a.xy?.x === b.xy?.x && a.xy?.y === b.xy?.y
    && JSON.stringify([a.gradient, a.effect]) === JSON.stringify([b.gradient, b.effect])));

const lampsOf = (room: Room, home: HomeState) =>
  room.lightIds.map((id) => home.lights.find((l) => l.id === id)).filter((l): l is Light => !!l);

const looseLamps = (home: HomeState) => {
  const inRoom = new Set(home.rooms.flatMap((r) => r.lightIds));
  return home.lights.filter((l) => !inRoom.has(l.id));
};

const groupDraft = (ids: string[], t: DraftTarget = DEFAULT_TARGET): RoomDraft =>
  ({ use: 'room', room: { ...t }, lamps: Object.fromEntries(ids.map((id) => [id, { ...t }])) });

/** A fresh mode: the whole home at a warm 60 %. */
export function newDraft(home: HomeState, name = ''): ModeDraft {
  const rooms: Record<string, RoomDraft> = {};
  for (const r of home.rooms) rooms[r.id] = groupDraft(r.lightIds);
  const loose = groupDraft(looseLamps(home).map((l) => l.id));
  return { id: newModeId(), name, everywhere: true, all: { ...DEFAULT_TARGET }, rooms, loose };
}

/**
 * How a group of lamps (a room, or the lamps in no room) takes part in a saved scene: `own` is the
 * group's one setting in the scene (the room's, or the `default`), used when no lamp has its own.
 */
function groupFromScene(scene: AppScene, lamps: Light[], room: Room | undefined, own: LightTarget | undefined): RoomDraft {
  const ids = lamps.map((l) => l.id);
  if (own && !lamps.some((l) => scene.lights?.[l.id])) return groupDraft(ids, fromLightTarget(own));
  const drafts = lamps.map((l) => resolveTarget(scene, l, room)).map((t) => (t ? fromLightTarget(t) : null));
  if (drafts.every((d) => !d)) return { ...groupDraft(ids), use: 'skip' };
  const first = drafts[0];
  if (first && drafts.every((d) => d && sameDraft(d, first))) return groupDraft(ids, first);
  return {
    use: 'lamps',
    room: drafts.find((d): d is DraftTarget => !!d) ?? { ...DEFAULT_TARGET },
    lamps: Object.fromEntries(ids.map((id, i) => [id, drafts[i] ?? null])),
  };
}

/** Open a saved mode (or a suggestion) in the editor. Rooms and lamps the home no longer has are dropped. */
export function draftFromScene(scene: AppScene, home: HomeState): ModeDraft {
  const draft = newDraft(home, scene.name);
  draft.id = scene.id;
  const onlyDefault = !!scene.default && !Object.keys(scene.rooms ?? {}).length
    && !Object.keys(scene.lights ?? {}).length && !Object.keys(scene.archetypes ?? {}).length;
  if (onlyDefault) {
    draft.all = fromLightTarget(scene.default!);
    for (const room of home.rooms) draft.rooms[room.id] = groupDraft(room.lightIds, draft.all);
    draft.loose = groupDraft(Object.keys(draft.loose.lamps), draft.all);
    return draft;
  }
  draft.everywhere = false;
  if (scene.default) draft.all = fromLightTarget(scene.default);
  for (const room of home.rooms) draft.rooms[room.id] = groupFromScene(scene, lampsOf(room, home), room, scene.rooms?.[room.id]);
  draft.loose = groupFromScene(scene, looseLamps(home), undefined, scene.default);
  return draft;
}

/** A group of lamps as they are right now: one setting when they all match, else each lamp its own. */
function groupFromLights(lamps: Light[]): RoomDraft {
  const now = lamps.map(fromLight);
  const first = now[0];
  const uniform = !!first && now.every((d) => sameDraft(d, first));
  return {
    use: lamps.length ? (uniform ? 'room' : 'lamps') : 'skip',
    room: first ? { ...first } : { ...DEFAULT_TARGET },
    lamps: Object.fromEntries(lamps.map((l, i) => [l.id, now[i]!])),
  };
}

/** "Use how my lights are now": every room and lamp as it is, keeping the name. */
export function captureDraft(home: HomeState, base: ModeDraft): ModeDraft {
  const rooms = Object.fromEntries(home.rooms.map((room) => [room.id, groupFromLights(lampsOf(room, home))]));
  const loose = looseLamps(home);
  // With no lamp in no room there is nothing to capture: keep the group, and so the mode's reach of lamps added later.
  return { ...base, everywhere: false, rooms, loose: loose.length ? groupFromLights(loose) : base.loose };
}

/** Does any lamp take part? A mode that changes nothing can't be saved. */
export function draftHasTargets(d: ModeDraft): boolean {
  if (d.everywhere) return true;
  const takesPart = (r: RoomDraft) => r.use === 'room' || (r.use === 'lamps' && Object.values(r.lamps).some((t) => !!t));
  return Object.values(d.rooms).some(takesPart) || (Object.keys(d.loose.lamps).length > 0 && takesPart(d.loose));
}

/** The colour of the card: the warmth of the brightest lit setting, or dark when everything is off. */
function swatchFor(targets: DraftTarget[]): string {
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
  const eachLamp = (r: RoomDraft) => {
    for (const [lid, t] of Object.entries(r.lamps)) {
      if (t) { lights[lid] = toLightTarget(t); used.push(t); } else leftAlone = true;
    }
  };
  for (const [id, r] of Object.entries(d.rooms)) {
    if (r.use === 'skip') leftAlone = true;
    if (r.use === 'room') { rooms[id] = toLightTarget(r.room); used.push(r.room); }
    if (r.use === 'lamps') eachLamp(r);
  }
  const scene: AppScene = { id: d.id, name, builtIn: false, swatch: '' };
  if (d.loose.use === 'lamps') eachLamp(d.loose);
  else if (d.loose.use === 'room') {
    // A `default` reaches every lamp not named, so it is only safe when no room or lamp is left alone;
    // otherwise the lamps in no room are named one by one.
    if (Object.keys(d.loose.lamps).length) used.push(d.loose.room);
    if (!leftAlone) scene.default = toLightTarget(d.loose.room);
    else for (const id of Object.keys(d.loose.lamps)) lights[id] = toLightTarget(d.loose.room);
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
const TV_SIDE_METRES = 2;

/** Hue light ids of the lamps standing near a TV in the layout. */
export function tvSideLights(layout: HomeLayout | null): string[] {
  if (!layout) return [];
  const tvs = layout.furniture.filter((f) => f.kind === 'tv');
  const out = new Set<string>();
  for (const fx of layout.fixtures) {
    if (!fx.hueLightId) continue;
    const near = tvs.some((tv) => Math.hypot(tv.position[0] - fx.position[0], tv.position[2] - fx.position[2]) <= TV_SIDE_METRES);
    if (near) for (const id of bulbsOf(fx)) out.add(id);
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

/** Words for a mode card: "Whole home · 10 % · warm white", or "3 rooms" when it varies. */
export function describeMode(scene: AppScene, home: HomeState | null): string {
  const one = (t: LightTarget) => (t.on ? `${Math.round(t.brightness ?? 100)} %${t.xy || t.gradient ? '' : t.mirek ? ` · ${whiteWord(t.mirek)}` : ''}` : 'Off');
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

// ---- A scene's lights as a set of colours: copy to a room, mix it up (docs/MODES.md "More") -------------

/** A new name that no scene has yet: "Sea", then "Sea 2". */
export function freeName(name: string, taken: string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  for (let i = 1; ; i++) {
    const tail = i === 1 ? '' : ` ${i}`;
    const candidate = name.trim().slice(0, MODE_LIMITS.nameMax - tail.length).trim() + tail;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** Every different setting in a list, the lit ones first, brightest first. */
export function palette(targets: LightTarget[]): LightTarget[] {
  const seen = new Map(targets.map((t) => [JSON.stringify(t), t]));
  return [...seen.values()].sort((a, b) => Number(b.on) - Number(a.on) || (b.brightness ?? 100) - (a.brightness ?? 100));
}

/** The palette handed round these lamps in turn. A palette with light in it gives every lamp a lit setting. */
export function dealOut(targets: LightTarget[], lampIds: string[]): Record<string, LightTarget> {
  const all = palette(targets);
  const lit = all.filter((t) => t.on);
  const from = lit.length ? lit : all;
  return Object.fromEntries(from.length ? lampIds.map((id, i) => [id, from[i % from.length]!]) : []);
}

/**
 * "Copy to a room" (D16): a new scene with the same look for the lamps of another room or group. A setting the scene
 * has for that room, that kind of room or that very lamp is kept; the others get the scene's colours in turn.
 * `source`: what each lamp of the scene shows where it was made.
 */
export function copyToGroup(
  scene: AppScene, source: LightTarget[], group: { id: string; kind: string; name: string; lightIds: string[]; archetype: Room['archetype'] },
  taken: string[], id = newModeId(),
): AppScene {
  const dealt = dealOut(source, group.lightIds);
  const own = group.kind === 'room' ? scene.rooms?.[group.id] ?? scene.archetypes?.[group.archetype] : undefined;
  const lights = Object.fromEntries(group.lightIds.map((lid) => [lid, scene.lights?.[lid] ?? own ?? dealt[lid] ?? { on: false }]));
  return {
    id, name: freeName(`${scene.name} in ${group.name}`, taken), builtIn: false, swatch: scene.swatch, lights,
    ...(group.kind === 'room' ? {} : { groupId: group.id }),
  };
}

/** Whether the lamps of a scene have at least two different lit settings, so that mixing them changes something. */
export const canMix = (targets: Record<string, LightTarget>): boolean =>
  new Set(Object.values(targets).filter((t) => t.on).map((t) => JSON.stringify(t))).size > 1;

/**
 * "Mix it up" (D10): the lit settings move to other lamps; lamps that are off stay off. Every time it really changes
 * something: a shuffle that lands where it started is turned one place on.
 */
export function mixTargets(targets: Record<string, LightTarget>, rand: () => number = Math.random): Record<string, LightTarget> {
  const ids = Object.keys(targets).filter((id) => targets[id]!.on);
  const was = ids.map((id) => JSON.stringify(targets[id]));
  let mixed = ids.map((id) => targets[id]!);
  for (let i = mixed.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [mixed[i], mixed[j]] = [mixed[j]!, mixed[i]!];
  }
  for (let turn = 0; turn < ids.length && canMix(targets) && mixed.every((t, i) => JSON.stringify(t) === was[i]); turn++) {
    mixed = [...mixed.slice(1), mixed[0]!];
  }
  return { ...targets, ...Object.fromEntries(ids.map((id, i) => [id, mixed[i]!])) };
}

/** A ready-made scene as the editor saved it (D8): what `HomePrefs.readyScenes` keeps. */
export function readyChange(scene: AppScene): ReadyScene {
  const { swatch, default: all, rooms, lights } = scene;
  return { swatch, ...(all ? { default: all } : {}), ...(rooms ? { rooms } : {}), ...(lights ? { lights } : {}) };
}

// ---- Folders and order (D14, D15) -------------------------------------------------------------------------

export const newFolderId = (now = Date.now(), rand = Math.random()) =>
  `f-${now.toString(36)}${Math.floor(rand * 36 ** 4).toString(36).padStart(4, '0')}`;

export const folderOf = (folders: SceneFolder[], sceneId: string): SceneFolder | undefined => folders.find((f) => f.sceneIds.includes(sceneId));

/** A scene is in one folder at most; null takes it out of every folder. */
export function moveToFolder(folders: SceneFolder[], sceneId: string, folderId: string | null): SceneFolder[] {
  return folders.map((f) => {
    const rest = f.sceneIds.filter((x) => x !== sceneId);
    return { ...f, sceneIds: f.id === folderId ? [...rest, sceneId] : rest };
  });
}

/**
 * "Earlier" and "Later": the new order list of a group after one scene of a shelf (`shown`, as it stands now) moves one
 * place. Ids of other shelves keep their places in `order`. Null when it is at that end already.
 */
export function reorder(order: string[], shown: string[], id: string, by: -1 | 1): string[] | null {
  const at = shown.indexOf(id), to = at + by;
  if (at < 0 || to < 0 || to >= shown.length) return null;
  const next = [...shown];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return [...next, ...order.filter((x) => !shown.includes(x))];
}
