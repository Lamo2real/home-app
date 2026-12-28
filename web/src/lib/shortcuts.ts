/**
 * One-tap shortcuts (CONTRACT.md "v1.29 Shortcuts and links", docs/SHORTCUTS.md): what a tap does, what a tile
 * says, the two that are always there, and the `/go/<id>` link. Pure; the store sends.
 */
import type {
  AppScene, HomeState, LightTarget, LumenZone, Shortcut, ShortcutAction, XY,
} from '../../../shared/contract';
import { FIXED_SHORTCUTS, PREFS_LIMITS } from '../../../shared/contract';
import { mirekToShownKelvin } from './color';
import { groupById, HOME_GROUP, HOME_GROUP_NAME } from './groups';
import { planLook, type Planned } from './looks';
import { planScene } from './scenes';

/** The "How bright?" keys: word, percent. */
export const BRIGHT_KEYS = [['Tiny', 10], ['Low', 40], ['Bright', 70], ['Full', 100]] as const;
/** The "How warm?" keys: word, Kelvin. */
export const WARM_KEYS = [['Candle', 2200], ['Warm', 2700], ['Soft', 4000], ['Cool', 5500]] as const;

/** "I'm leaving" and "I'm home" stand in for location automations, which a web app cannot run. */
export const DEFAULT_SHORTCUTS: readonly Shortcut[] = [
  { id: FIXED_SHORTCUTS.leaving, name: 'I’m leaving', pinned: false, action: { type: 'set', groupId: HOME_GROUP, on: false } },
  { id: FIXED_SHORTCUTS.home, name: 'I’m home', pinned: false, action: { type: 'scene', sceneId: 'evening' } },
];

/** The owner's shortcuts in their order (O5), then the two fixed ones where none of theirs has that id. */
export function allShortcuts(saved: readonly Shortcut[]): Shortcut[] {
  return [...saved, ...DEFAULT_SHORTCUTS.filter((d) => !saved.some((s) => s.id === d.id))];
}

export const isFixed = (id: string) => id === FIXED_SHORTCUTS.leaving || id === FIXED_SHORTCUTS.home;

export const shortcutById = (saved: readonly Shortcut[], id: string): Shortcut | undefined => allShortcuts(saved).find((s) => s.id === id);

export const newShortcutId = (now = Date.now(), rand = Math.random()) =>
  `s-${now.toString(36)}${Math.floor(rand * 36 ** 4).toString(36).padStart(4, '0')}`;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const shortcutPath = (id: string) => `/go/${id}`;
/** The shortcut a path opens, or null when it is not `/go/<id>`. */
export function goId(path: string): string | null {
  const id = /^\/go\/([^/]+)\/?$/.exec(path)?.[1];
  return id && ID.test(id) ? id : null;
}

export type ShortcutContext = { home: HomeState; zones: LumenZone[]; scenes: AppScene[] };
/** What a tap does: commands, or one of the Hue app's own scenes. Null: what it names is not there any more. */
export type ShortcutPlan = Planned | { hueSceneId: string } | null;

/** `shown`: the home as it will be once pending commands land, so a scene skips the lamps already there. */
export function shortcutPlan(action: ShortcutAction, { home, zones, scenes }: ShortcutContext, shown?: HomeState): ShortcutPlan {
  if (action.type === 'hueScene') return home.hueScenes.some((s) => s.id === action.sceneId) ? { hueSceneId: action.sceneId } : null;
  const groupId = action.groupId ?? HOME_GROUP;
  const group = groupById(home, { zones }, groupId);
  if (!group?.lightIds.length) return null;
  if (action.type === 'scene') {
    const scene = scenes.find((s) => s.id === action.sceneId);
    return scene ? planScene(scene, home, groupId, shown, zones) : null;
  }
  const { on, brightness, kelvin, xy } = action;
  return planLook(home, group, { on, brightness, kelvin, xy }, 400);
}

/** What a tile shows. `kelvin` is the number that was typed, whatever each lamp can reach. */
export type ShortcutFacts = { where: string; on: boolean; brightness?: number; kelvin?: number; xy?: XY; swatch?: string };

export function shortcutFacts(action: ShortcutAction, { home, zones, scenes }: ShortcutContext): ShortcutFacts {
  if (action.type === 'hueScene') {
    const s = home.hueScenes.find((x) => x.id === action.sceneId);
    const id = s?.roomId ?? s?.zoneId;
    return { where: (id && groupById(home, { zones }, id)?.name) || HOME_GROUP_NAME, on: true };
  }
  const where = groupById(home, { zones }, action.groupId ?? HOME_GROUP)?.name ?? HOME_GROUP_NAME;
  if (action.type === 'scene') {
    const s = scenes.find((x) => x.id === action.sceneId);
    return { where, on: s?.id !== 'off', swatch: s?.swatch };
  }
  const { on, brightness, kelvin, xy } = action;
  return { where, on, brightness, kelvin, xy };
}

/** The name filled in for a new shortcut: "Living room 40 % 2700 K", "Evening in Kitchen", "Living room off". */
export function shortcutName(action: ShortcutAction, context: ShortcutContext): string {
  const f = shortcutFacts(action, context);
  let name: string;
  if (action.type === 'set') {
    name = !f.on ? `${f.where} off`
      : [f.where, f.brightness !== undefined ? `${Math.round(f.brightness)} %` : '', f.kelvin !== undefined ? `${f.kelvin} K` : '', f.xy ? 'colour' : '']
        .filter(Boolean).join(' ');
  } else {
    const list = action.type === 'scene' ? context.scenes : context.home.hueScenes;
    const scene = list.find((s) => s.id === action.sceneId)?.name ?? 'Scene';
    name = f.where === HOME_GROUP_NAME ? scene : `${scene} in ${f.where}`;
  }
  return name.slice(0, PREFS_LIMITS.nameMax).trim();
}

/**
 * A group as it is now, as a shortcut's action ("Keep this"): the mean of the lamps that are on, and the colour or warmth
 * of the first of them that has one (a plug or a dim-only lamp has none). Null when the group has no lamps.
 */
export function actionFromGroup(home: HomeState, zones: LumenZone[], groupId: string, shown: Record<string, LightTarget> = {}): ShortcutAction | null {
  const group = groupById(home, { zones }, groupId);
  const lamps = (group?.lightIds ?? []).map((id) => home.lights.find((l) => l.id === id)!).map((l) => ({ l, t: shown[l.id] }));
  if (!lamps.length) return null;
  const lit = lamps.filter(({ l, t }) => t?.on ?? l.on);
  if (!lit.length) return { type: 'set', groupId, on: false };
  const dim = lit.filter(({ l }) => l.supports.dimming).map(({ l, t }) => t?.brightness ?? l.brightness);
  const brightness = dim.length ? Math.round(dim.reduce((a, b) => a + b, 0) / dim.length) : undefined;
  const { l, t } = lit.find(({ l, t }) => !!t?.xy || t?.mirek !== undefined || (l.supports.color && l.colorMode === 'xy' && !!l.xy) || !!l.mirek) ?? lit[0]!;
  const xy = t?.xy ?? (t?.mirek === undefined && l.colorMode === 'xy' ? l.xy ?? undefined : undefined);
  const mirek = t?.mirek ?? l.mirek;
  return {
    type: 'set', groupId, on: true, ...(brightness !== undefined ? { brightness } : {}),
    ...(xy ? { xy } : mirek ? { kelvin: mirekToShownKelvin(mirek) } : {}),
  };
}
