/**
 * "Find a lamp, room or scene" on the Rooms page (docs/LOOK.md "Pages"): what matches the words typed, the best first,
 * and where each opens. Capitals and accents don't matter. Pure.
 */
import type { AppScene, HomePrefs, HomeState } from '../../../shared/contract';
import { listedGroups } from './groups';

export type HitKind = 'room' | 'group' | 'lamp' | 'scene';
export type Hit = {
  kind: HitKind;
  id: string;
  name: string;
  /** A few words under the name: what it is, or where. */
  sub: string;
  /** A page of its own, or a lamp's panel. */
  open: { path: string } | { lamp: string };
};

export type SearchData = { home: HomeState; prefs: HomePrefs; scenes: readonly AppScene[] };

/** Lower case, no accents, single spaces. */
export const plain = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Smaller is better; null when a word typed is in neither the name nor the words under it. */
function rank(q: string, words: string[], name: string, sub: string): number | null {
  const n = plain(name);
  if (n.startsWith(q)) return 0;
  if (n.includes(q)) return 1;
  if (words.every((w) => n.includes(w))) return 2;
  const all = `${n} ${plain(sub)}`;
  return words.every((w) => all.includes(w)) ? 3 : null;
}

const KINDS: readonly HitKind[] = ['room', 'group', 'lamp', 'scene'];
const roomAt = (id: string) => ({ path: `/rooms/${id}` });
/** The part of the address that names the scene the Scenes page opens on. */
export const SCENE_PREFIX = '#scene=';
const sceneAt = (id: string) => ({ path: `/scenes${SCENE_PREFIX}${encodeURIComponent(id)}` });

export function search(query: string, { home, prefs, scenes }: SearchData, most = 20): Hit[] {
  const q = plain(query);
  if (!q) return [];
  const words = q.split(' ');
  const groups = listedGroups(home, prefs, { hidden: true });
  const nameOf = new Map(groups.map((g) => [g.id, g.name]));
  const all: Hit[] = [
    ...groups.map((g): Hit => {
      const room = g.kind === 'room';
      const hidden = prefs.hiddenGroups.includes(g.id);
      return { kind: room ? 'room' : 'group', id: g.id, name: g.name, sub: `${room ? 'Room' : 'Group of lamps'}${hidden ? ', hidden' : ''}`, open: roomAt(g.id) };
    }),
    ...home.lights.map((l): Hit => {
      const room = home.rooms.find((r) => r.lightIds.includes(l.id));
      return { kind: 'lamp', id: l.id, name: l.name, sub: room ? `Lamp in ${room.name}` : 'Lamp, not in a room', open: { lamp: l.id } };
    }),
    ...scenes.map((s): Hit => ({ kind: 'scene', id: s.id, name: s.name, sub: 'Scene', open: sceneAt(s.id) })),
    // A scene of the Hue app stands on its room's own screen.
    ...home.hueScenes.map((s): Hit => {
      const at = s.roomId ?? s.zoneId ?? null;
      const where = at ? nameOf.get(at) : undefined;
      return { kind: 'scene', id: s.id, name: s.name, sub: where ? `Scene in ${where}` : 'Scene', open: at && where ? roomAt(at) : sceneAt(s.id) };
    }),
  ];
  return all
    .flatMap((hit) => {
      const r = rank(q, words, hit.name, hit.sub);
      return r === null ? [] : [{ hit, r }];
    })
    .sort((a, b) => a.r - b.r || KINDS.indexOf(a.hit.kind) - KINDS.indexOf(b.hit.kind))
    .slice(0, most)
    .map((x) => x.hit);
}
