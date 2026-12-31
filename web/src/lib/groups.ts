/**
 * Groups of lamps (CONTRACT.md "v1.29 Groups"): Hue rooms, Hue zones, Lumen zones and the whole home, the owner's
 * order and what is hidden, and the shape of a group's command (docs/HUE.md "Being gentle"). Pure.
 */
import type { GroupId, HomePrefs, HomeState, Light, LightCommand, LumenZone, RoomArchetype } from '../../../shared/contract';
import { clamp } from './math';

export const HOME_GROUP: GroupId = 'home';
export const HOME_GROUP_NAME = 'Whole home';
/** Warm white (about 2500 K): what a white lamp shows when it is asked for a colour. */
export const WARM_WHITE = 400;

export type GroupKind = 'home' | 'room' | 'zone' | 'lumen';
export type Group = {
  id: GroupId; kind: GroupKind; name: string; archetype: RoomArchetype; lightIds: string[];
  /** Hue switches it with one command; a Lumen zone has none and goes lamp by lamp. */
  groupedLightId?: string;
};

type Zones = { zones?: LumenZone[] } | null | undefined;

/** Every group there is: the whole home, then Hue rooms, Hue zones and Lumen zones. Lamps that are gone are left out. */
export function allGroups(home: HomeState, prefs?: Zones): Group[] {
  const there = new Set(home.lights.map((l) => l.id));
  const known = (ids: string[]) => ids.filter((id) => there.has(id));
  return [
    { id: HOME_GROUP, kind: 'home', name: HOME_GROUP_NAME, archetype: 'other', lightIds: home.lights.map((l) => l.id), groupedLightId: home.allGroupedLightId },
    ...home.rooms.map((r): Group => ({ ...r, kind: 'room', lightIds: known(r.lightIds) })),
    ...(home.hueZones ?? []).map((r): Group => ({ ...r, kind: 'zone', lightIds: known(r.lightIds) })),
    ...(prefs?.zones ?? []).map((z): Group => ({ id: z.id, kind: 'lumen', name: z.name, archetype: z.archetype, lightIds: known(z.lightIds) })),
  ];
}

export const groupById = (home: HomeState, prefs: Zones, id: GroupId): Group | undefined => allGroups(home, prefs).find((g) => g.id === id);

/** The group Hue switches with this `grouped_light`. */
export const groupByGroupedLight = (home: HomeState, groupedLightId: string): Group | undefined =>
  allGroups(home).find((g) => g.groupedLightId === groupedLightId);

/** `items` with those named in `order` first, in that order; the rest follow as they were. Ids that are gone are skipped. */
export function inOrder<T>(items: readonly T[], order: readonly string[] | undefined, id: (x: T) => string): T[] {
  if (!order?.length) return [...items];
  const at = new Map(order.map((x, i) => [x, i]));
  return items.map((x, i) => [x, at.get(id(x)) ?? order.length + i] as const).sort((a, b) => a[1] - b[1]).map(([x]) => x);
}

/** The rooms and zones to list, in the owner's order (A8), without the hidden ones (A7) unless asked for. */
export function listedGroups(home: HomeState, prefs: HomePrefs, { hidden = false } = {}): Group[] {
  const gone = new Set(hidden ? [] : prefs.hiddenGroups);
  return inOrder(allGroups(home, prefs).filter((g) => g.kind !== 'home' && !gone.has(g.id)), prefs.groupOrder, (g) => g.id);
}

/** A group's lamps, in the owner's order (A20). */
export function groupLamps(home: HomeState, group: Group, prefs?: Pick<HomePrefs, 'lightOrder'> | null): Light[] {
  const byId = new Map(home.lights.map((l) => [l.id, l]));
  return inOrder(group.lightIds.map((id) => byId.get(id)).filter((l): l is Light => !!l), prefs?.lightOrder?.[group.id], (l) => l.id);
}

// ---------- a group's command ----------

const clampMirek = (mirek: number, l: Light) => clamp(mirek, l.mirekRange[0], l.mirekRange[1]);

/** What a lamp does with a command said to its group: what it can't do, it ignores. */
export function groupedAsHeard(c: LightCommand, l: Light): LightCommand {
  const out: LightCommand = { ...c, target: { type: 'light', id: l.id } };
  if (!l.supports.dimming) delete out.brightness;
  if (!l.supports.color) delete out.xy;
  if (!l.supports.ct) delete out.mirek;
  else if (out.mirek !== undefined) out.mirek = clampMirek(out.mirek, l);
  return out;
}

/** Only on `light` (CONTRACT "v1.29 Commands"), or never said to a group by Lumen. */
const LAMP_ONLY = ['gradient', 'effect', 'timedEffect', 'alert'] as const;

const sameWords = (a: LightCommand, b: LightCommand) => a.on === b.on && a.brightness === b.brightness && a.mirek === b.mirek
  && a.xy?.x === b.xy?.x && a.xy?.y === b.xy?.y && a.transitionMs === b.transitionMs && !a.follow === !b.follow;

/** The one command for `groupedLightId` that means to every lamp what its own (`each`, in the lamps' order) means, or null. */
function asOne(lamps: Light[], each: LightCommand[], groupedLightId: string): LightCommand | null {
  if (each.some((c) => LAMP_ONLY.some((k) => c[k] !== undefined))) return null;
  const one: LightCommand = { target: { type: 'grouped_light', id: groupedLightId } };
  for (const { target: _t, ...words } of each) Object.assign(one, words);
  return lamps.every((l, i) => sameWords(each[i]!, groupedAsHeard(one, l))) ? one : null;
}

/** Lamp commands by lamp id; a later one for the same lamp adds to the earlier. */
function byLamp(commands: readonly LightCommand[]): Map<string, LightCommand> {
  const out = new Map<string, LightCommand>();
  for (const c of commands) {
    if (c.target.type !== 'light') continue;
    const all = { ...out.get(c.target.id), ...c };
    // A later switch off, or a light asked for, ends an earlier plain "on" (`follow`).
    if (!c.follow && (c.on === false || c.brightness !== undefined || c.mirek !== undefined || c.xy)) delete all.follow;
    out.set(c.target.id, all);
  }
  return out;
}

/**
 * Lamp commands with the lamps of one group (the largest of `groups` that fits) said as one `grouped_light` command:
 * a group fits when Hue switches it, it has two lamps or more, and one command means the same to every one of them.
 */
export function compress(commands: LightCommand[], home: HomeState, groups: readonly Group[] = allGroups(home)): LightCommand[] {
  const own = byLamp(commands);
  const lamps = new Map(home.lights.map((l) => [l.id, l]));
  for (const g of [...groups].sort((a, b) => b.lightIds.length - a.lightIds.length)) {
    if (!g.groupedLightId || g.lightIds.length < 2 || !g.lightIds.every((id) => own.has(id) && lamps.has(id))) continue;
    const one = asOne(g.lightIds.map((id) => lamps.get(id)!), g.lightIds.map((id) => own.get(id)!), g.groupedLightId);
    if (!one) continue;
    const inside = new Set(g.lightIds);
    return [one, ...commands.filter((c) => !(c.target.type === 'light' && inside.has(c.target.id)))];
  }
  return commands;
}

/**
 * A batch as Hue can take it (CONTRACT "v1.29 Pacing"): at most one `grouped_light` command, the largest; the lamps of
 * any other go one by one. Every lamp alike: the whole home's one. `open` false (a group heard something less than a
 * second ago): none, all lamp by lamp.
 */
export function oneGroup(commands: LightCommand[], home: HomeState | null, open: boolean): LightCommand[] {
  if (!home) return commands;
  const lamps = new Map(home.lights.map((l) => [l.id, l]));
  const lampsOf = (c: LightCommand) => (groupByGroupedLight(home, c.target.id)?.lightIds ?? []).map((id) => lamps.get(id)!);
  const spread = (c: LightCommand) => (c.target.type === 'light' ? [c] : lampsOf(c).map((l) => groupedAsHeard(c, l)));
  const all = home.allGroupedLightId;
  if (open && all && home.lights.length > 1 && commands.length > 1) {
    const own = byLamp(commands.flatMap(spread));
    if (home.lights.every((l) => own.has(l.id))) {
      const one = asOne(home.lights, home.lights.map((l) => own.get(l.id)!), all);
      if (one) return [one];
    }
  }
  const grouped = commands.filter((c) => c.target.type === 'grouped_light');
  const keep = open ? [...grouped].sort((a, b) => lampsOf(b).length - lampsOf(a).length)[0] : undefined;
  return commands.flatMap((c) => {
    if (c.target.type === 'light' || c === keep) return [c];
    const each = spread(c);
    return each.length ? each : [c]; // a group this home does not know is the server's to answer for
  });
}
