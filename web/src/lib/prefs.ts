/**
 * Lumen's own data about a home (`HomePrefs`, CONTRACT.md "v1.29"): order, what is hidden, Lumen's zones, folders,
 * shortcuts and changed ready-made scenes. Pure: every change is a function of the document before it, so it can be
 * made again on a newer copy after a 409 (state/prefs.ts).
 */
import type {
  GroupId, HomePrefs, LumenZone, ReadyScene, RoomSection, SceneFolder, Shortcut,
} from '../../../shared/contract';
import { PREFS_LIMITS } from '../../../shared/contract';
import { allShortcuts, isFixed } from './shortcuts';

export type PrefsChange = (p: HomePrefs) => HomePrefs;

export const emptyPrefs = (): HomePrefs => ({
  version: 0, shortcuts: [], groupOrder: [], hiddenGroups: [], allSwitchHidden: false, zones: [],
  sectionOrder: [], lightOrder: {}, sceneOrder: {}, sceneFolders: [], readyScenes: {},
});

const record = (v: unknown) => (!!v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/** A kept document with every part in place (a missing or wrong one is empty), or null when it is not one. */
export function cleanPrefs(v: unknown): HomePrefs | null {
  if (!record(v) || typeof (v as HomePrefs).version !== 'number') return null;
  const out = emptyPrefs() as unknown as Record<string, unknown>;
  for (const [key, empty] of Object.entries(out)) {
    const got = (v as Record<string, unknown>)[key];
    const fits = Array.isArray(empty) ? Array.isArray(got) : typeof empty === 'object' ? !!record(got) : typeof got === typeof empty;
    if (fits) out[key] = got;
  }
  return out as unknown as HomePrefs;
}

/** What the API would refuse, so it is not sent: its own code (CONTRACT "v1.29 Lumen's own data"). */
export function prefsFault(p: HomePrefs): 'prefs_too_large' | 'invalid_request' | null {
  const L = PREFS_LIMITS;
  const lists = [p.groupOrder, p.hiddenGroups, ...Object.values(p.lightOrder), ...Object.values(p.sceneOrder)];
  if (p.shortcuts.length > L.shortcuts || p.zones.length > L.zones || p.sceneFolders.length > L.folders
    || p.zones.some((z) => z.lightIds.length > L.zoneLights) || p.sceneFolders.some((f) => f.sceneIds.length > L.folderScenes)
    || lists.some((x) => x.length > L.entries)
    || [p.lightOrder, p.sceneOrder, p.readyScenes].some((x) => Object.keys(x).length > L.entries)) return 'prefs_too_large';
  const names = [...p.shortcuts, ...p.zones, ...p.sceneFolders].map((x) => x.name);
  if (names.some((n) => !n.trim() || n.length > L.nameMax)) return 'invalid_request';
  const kelvins = p.shortcuts.flatMap((s) => (s.action.type === 'set' && s.action.kelvin !== undefined ? [s.action.kelvin] : []));
  return kelvins.some((k) => !Number.isInteger(k) || k < 2000 || k > 6500) ? 'invalid_request' : null;
}

/** `item` in place of the one with its id, or at the end. */
const upsert = <T extends { id: string }>(list: T[], item: T): T[] =>
  (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);
const without = <T extends { id: string }>(list: T[], id: string) => list.filter((x) => x.id !== id);
function move<T extends { id: string }>(list: T[], id: string, to: number): T[] {
  const item = list.find((x) => x.id === id);
  if (!item) return list;
  const rest = without(list, id);
  return [...rest.slice(0, to), item, ...rest.slice(to)];
}

/** "I'm leaving" or "I'm home" saved for the first time is written with its neighbour, so neither moves among the tiles. */
export const saveShortcut = (s: Shortcut): PrefsChange => (p) => ({
  ...p, shortcuts: upsert(isFixed(s.id) && !p.shortcuts.some((x) => x.id === s.id) ? allShortcuts(p.shortcuts) : p.shortcuts, s),
});
export const removeShortcut = (id: string): PrefsChange => (p) => ({ ...p, shortcuts: without(p.shortcuts, id) });
/** `to`: its place among the saved ones, 0 first. */
export const moveShortcut = (id: string, to: number): PrefsChange => (p) => ({ ...p, shortcuts: move(p.shortcuts, id, to) });

export const setGroupOrder = (order: GroupId[]): PrefsChange => (p) => ({ ...p, groupOrder: order });
export const setGroupHidden = (id: GroupId, hidden: boolean): PrefsChange => (p) => {
  const rest = p.hiddenGroups.filter((x) => x !== id);
  return { ...p, hiddenGroups: hidden ? [...rest, id] : rest };
};
export const setAllSwitchHidden = (hidden: boolean): PrefsChange => (p) => ({ ...p, allSwitchHidden: hidden });

export const newZoneId = (bytes: Uint8Array = crypto.getRandomValues(new Uint8Array(8))) =>
  `z_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
export const saveZone = (zone: LumenZone): PrefsChange => (p) => ({ ...p, zones: upsert(p.zones, zone) });
export const removeZone = (id: string): PrefsChange => (p) => ({ ...p, zones: without(p.zones, id) });

const SECTIONS: readonly RoomSection[] = ['scenes', 'lamps', 'switches', 'automations'];
/** The room screen's sections in the owner's order (A12); those not named follow. */
export const sectionsInOrder = (order: readonly RoomSection[]): RoomSection[] => [...new Set([...order.filter((x) => SECTIONS.includes(x)), ...SECTIONS])];
export const setSectionOrder = (order: RoomSection[]): PrefsChange => (p) => ({ ...p, sectionOrder: order });
export const setLightOrder = (groupId: GroupId, ids: string[]): PrefsChange => (p) => ({ ...p, lightOrder: { ...p.lightOrder, [groupId]: ids } });
export const setSceneOrder = (groupId: GroupId, ids: string[]): PrefsChange => (p) => ({ ...p, sceneOrder: { ...p.sceneOrder, [groupId]: ids } });

export const saveFolder = (folder: SceneFolder): PrefsChange => (p) => ({ ...p, sceneFolders: upsert(p.sceneFolders, folder) });
export const removeFolder = (id: string): PrefsChange => (p) => ({ ...p, sceneFolders: without(p.sceneFolders, id) });

/** A changed ready-made scene (D8); null resets it (D9). */
export const setReadyScene = (id: string, change: ReadyScene | null): PrefsChange => (p) => {
  const { [id]: _was, ...rest } = p.readyScenes;
  return { ...p, readyScenes: change ? { ...rest, [id]: change } : rest };
};
