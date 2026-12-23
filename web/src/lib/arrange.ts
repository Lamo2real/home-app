/**
 * Layers, lock and groups on the Plan (docs/LAYOUT-EDITOR.md "Layers, lock and groups", CONTRACT v1.19): which kinds
 * of thing are shown, hidden or locked on this device; locking one thing so it cannot be moved or deleted; groups of
 * furniture and lamps picked and moved together; and the drawing order of furniture and lamps. Pure.
 */
import type { HomeLayout } from '../../../shared/contract';
import type { ElementRef } from './layout-edit';

export type LayerId = 'walls' | 'rooms' | 'openings' | 'furniture' | 'lamps';

export const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'rooms', label: 'Rooms' },
  { id: 'walls', label: 'Walls' },
  { id: 'openings', label: 'Doors and windows' },
  { id: 'furniture', label: 'Furniture' },
  { id: 'lamps', label: 'Lamps' },
];

/** What this device shows: hidden layers are not drawn; locked ones are drawn but cannot be picked. */
export type LayerView = { hidden: LayerId[]; locked: LayerId[] };
export const ALL_SHOWN: LayerView = { hidden: [], locked: [] };
export const LAYERS_KEY = 'lumen.plan.layers';

export function layerOf(ref: ElementRef): LayerId {
  switch (ref.type) {
    case 'wall': return 'walls';
    case 'opening': return 'openings';
    case 'room': return 'rooms';
    case 'furniture': return 'furniture';
    case 'fixture': return 'lamps';
  }
}

/** Shown and not locked: it can be picked. */
export function pickable(view: LayerView, ref: ElementRef): boolean {
  const id = layerOf(ref);
  return !view.hidden.includes(id) && !view.locked.includes(id);
}

export function toggleLayer(view: LayerView, id: LayerId, what: 'hidden' | 'locked'): LayerView {
  const list = view[what];
  return { ...view, [what]: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] };
}

export function loadLayers(): LayerView {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYERS_KEY) ?? 'null') as Partial<LayerView> | null;
    const ok = (a: unknown): LayerId[] => (Array.isArray(a) ? a.filter((x): x is LayerId => LAYERS.some((l) => l.id === x)) : []);
    return { hidden: ok(raw?.hidden), locked: ok(raw?.locked) };
  } catch {
    return ALL_SHOWN;
  }
}

export function saveLayers(view: LayerView) {
  try { localStorage.setItem(LAYERS_KEY, JSON.stringify(view)); } catch { /* private mode: not kept */ }
}

/** The thing itself is locked (a door or window goes with its wall). */
export function isLocked(l: HomeLayout, ref: ElementRef): boolean {
  switch (ref.type) {
    case 'wall': return !!l.walls[ref.index]?.locked;
    case 'opening': return !!l.walls[ref.wall]?.locked;
    case 'room': return !!l.rooms.find((r) => r.id === ref.id)?.locked;
    case 'furniture': return !!l.furniture.find((f) => f.id === ref.id)?.locked;
    case 'fixture': return !!l.fixtures.find((f) => f.id === ref.id)?.locked;
  }
}

/** Everything locked in the layout (a wall's doors and windows are not listed apart). */
export function lockedRefs(l: HomeLayout): ElementRef[] {
  return [
    ...l.rooms.filter((r) => r.locked).map((r): ElementRef => ({ type: 'room', id: r.id })),
    ...l.walls.flatMap((w, i): ElementRef[] => (w.locked ? [{ type: 'wall', index: i }] : [])),
    ...l.furniture.filter((f) => f.locked).map((f): ElementRef => ({ type: 'furniture', id: f.id })),
    ...l.fixtures.filter((f) => f.locked).map((f): ElementRef => ({ type: 'fixture', id: f.id })),
  ];
}

/** Lock or unlock these (doors and windows lock with their wall). Absent means unlocked, so unlocking removes it. */
export function setLocked(l: HomeLayout, refs: ElementRef[], on: boolean): HomeLayout {
  const walls = new Set<number>(), rooms = new Set<string>(), furn = new Set<string>(), fix = new Set<string>();
  for (const r of refs) {
    if (r.type === 'wall') walls.add(r.index);
    else if (r.type === 'opening') walls.add(r.wall);
    else if (r.type === 'room') rooms.add(r.id);
    else if (r.type === 'furniture') furn.add(r.id);
    else fix.add(r.id);
  }
  const put = <T extends { locked?: boolean }>(x: T): T => {
    if (on) return x.locked ? x : { ...x, locked: true };
    if (!('locked' in x)) return x;
    const { locked: _gone, ...rest } = x;
    return rest as T;
  };
  return {
    ...l,
    walls: l.walls.map((w, i) => (walls.has(i) ? put(w) : w)),
    rooms: l.rooms.map((r) => (rooms.has(r.id) ? put(r) : r)),
    furniture: l.furniture.map((f) => (furn.has(f.id) ? put(f) : f)),
    fixtures: l.fixtures.map((f) => (fix.has(f.id) ? put(f) : f)),
  };
}

/** Only those that may change now: not locked themselves, and their layer not locked or hidden. */
export function changeable(l: HomeLayout, refs: ElementRef[], view: LayerView = ALL_SHOWN): ElementRef[] {
  return refs.filter((r) => !isLocked(l, r) && pickable(view, r));
}

const groupKey = (l: HomeLayout, ref: ElementRef): string | undefined =>
  ref.type === 'furniture' ? l.furniture.find((f) => f.id === ref.id)?.group
    : ref.type === 'fixture' ? l.fixtures.find((f) => f.id === ref.id)?.group
      : undefined;

/** Everything in the same group as `ref` (furniture and lamps), or just `ref`. */
export function groupOf(l: HomeLayout, ref: ElementRef): ElementRef[] {
  const g = groupKey(l, ref);
  if (!g) return [ref];
  const out: ElementRef[] = [
    ...l.furniture.filter((f) => f.group === g).map((f): ElementRef => ({ type: 'furniture', id: f.id })),
    ...l.fixtures.filter((f) => f.group === g).map((f): ElementRef => ({ type: 'fixture', id: f.id })),
  ];
  return out.length > 1 ? out : [ref];
}

/** Each ref with the rest of its group, once each, in order. */
export function withGroups(l: HomeLayout, refs: ElementRef[]): ElementRef[] {
  const out: ElementRef[] = [];
  const seen = new Set<string>();
  for (const r of refs) for (const x of groupOf(l, r)) {
    const k = JSON.stringify(x);
    if (!seen.has(k)) { seen.add(k); out.push(x); }
  }
  return out;
}

const groupable = (r: ElementRef): r is Extract<ElementRef, { type: 'furniture' | 'fixture' }> => r.type === 'furniture' || r.type === 'fixture';

/** Two or more pieces of furniture or lamps can be grouped. */
export function canGroup(refs: ElementRef[]): boolean {
  return refs.filter(groupable).length >= 2;
}

/** Some of these are in a group. */
export function inAnyGroup(l: HomeLayout, refs: ElementRef[]): boolean {
  return refs.some((r) => !!groupKey(l, r));
}

/** Puts the furniture and lamps among `refs` into one new group `id` (leaving any group they were in). */
export function groupThese(l: HomeLayout, refs: ElementRef[], id: string): HomeLayout {
  const items = refs.filter(groupable);
  if (items.length < 2 || !id || id.length > 64) return l;
  const furn = new Set(items.filter((r) => r.type === 'furniture').map((r) => r.id));
  const fix = new Set(items.filter((r) => r.type === 'fixture').map((r) => r.id));
  return {
    ...l,
    furniture: l.furniture.map((f) => (furn.has(f.id) ? { ...f, group: id } : f)),
    fixtures: l.fixtures.map((f) => (fix.has(f.id) ? { ...f, group: id } : f)),
  };
}

/** Takes apart every group any of `refs` is in. */
export function ungroup(l: HomeLayout, refs: ElementRef[]): HomeLayout {
  const keys = new Set(refs.map((r) => groupKey(l, r)).filter((g): g is string => !!g));
  if (!keys.size) return l;
  const drop = <T extends { group?: string }>(x: T): T => {
    if (!x.group || !keys.has(x.group)) return x;
    const { group: _gone, ...rest } = x;
    return rest as T;
  };
  return { ...l, furniture: l.furniture.map(drop), fixtures: l.fixtures.map(drop) };
}

/**
 * Drawing order for furniture and lamps: later is drawn on top. To the front moves the picked ones to the end of
 * their list, to the back to the start, each keeping their order among themselves. Rugs always sit under the rest.
 */
export function reorder(l: HomeLayout, refs: ElementRef[], where: 'front' | 'back'): HomeLayout {
  const furn = new Set(refs.filter((r) => r.type === 'furniture').map((r) => (r as { id: string }).id));
  const fix = new Set(refs.filter((r) => r.type === 'fixture').map((r) => (r as { id: string }).id));
  if (!furn.size && !fix.size) return l;
  const move = <T extends { id: string }>(list: T[], ids: Set<string>): T[] => {
    if (!ids.size) return list;
    const picked = list.filter((x) => ids.has(x.id)), rest = list.filter((x) => !ids.has(x.id));
    const next = where === 'front' ? [...rest, ...picked] : [...picked, ...rest];
    return next.every((x, i) => x === list[i]) ? list : next;
  };
  const furniture = move(l.furniture, furn), fixtures = move(l.fixtures, fix);
  return furniture === l.furniture && fixtures === l.fixtures ? l : { ...l, furniture, fixtures };
}

/** Can these be put in front of or behind others: some furniture or lamps. */
export function canReorder(refs: ElementRef[]): boolean {
  return refs.some(groupable);
}
