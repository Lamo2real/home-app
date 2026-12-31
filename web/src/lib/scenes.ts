/** Built-in scenes (CONTRACT.md §4). Values follow the contract: brightness 0..100, mirek 153..500. */
import type { AppScene, GroupId, HomePrefs, HomeState, Light, LightCommand, LightEffect, LightTarget, LumenZone, Room } from '../../../shared/contract';
import { groupById, HOME_GROUP, WARM_WHITE } from './groups';

/** Warm white shared by Evening and Dinner, so the two read as one family (mirek 400 ≈ 2500 K). */
export { WARM_WHITE };

export const BUILT_IN_SCENES: AppScene[] = [
  {
    id: 'reading', name: 'Reading', builtIn: true, swatch: '#ffd9a8', timeOfDay: 'night',
    default: { on: true, brightness: 35, mirek: 333 },
    archetypes: {
      living_room: { on: true, brightness: 80, mirek: 300 },
      bedroom: { on: true, brightness: 70, mirek: 320 },
      office: { on: true, brightness: 80, mirek: 300 },
    },
  },
  {
    id: 'work', name: 'Work', builtIn: true, swatch: '#f4f1ea', timeOfDay: 'afternoon',
    default: { on: true, brightness: 60, mirek: 250 },
    archetypes: {
      office: { on: true, brightness: 100, mirek: 200 },
      kitchen: { on: true, brightness: 90, mirek: 230 },
    },
  },
  {
    id: 'movie', name: 'Movie', builtIn: true, swatch: '#5a5bd8', timeOfDay: 'night',
    default: { on: false },
    archetypes: {
      living_room: { on: true, brightness: 8, xy: { x: 0.1691, y: 0.0441 } },
      hallway: { on: true, brightness: 4, mirek: 450 },
    },
  },
  {
    id: 'evening', name: 'Evening', builtIn: true, swatch: '#ffb35c', timeOfDay: 'sunset',
    default: { on: true, brightness: 40, mirek: WARM_WHITE },
    archetypes: {
      living_room: { on: true, brightness: 55, mirek: WARM_WHITE },
      bathroom: { on: true, brightness: 50, mirek: 350 },
      hallway: { on: true, brightness: 25, mirek: WARM_WHITE },
    },
  },
  {
    id: 'dinner', name: 'Dinner', builtIn: true, swatch: '#ffa04d', timeOfDay: 'sunset',
    default: { on: false },
    archetypes: {
      dining: { on: true, brightness: 70, mirek: WARM_WHITE },
      living_room: { on: true, brightness: 15, mirek: WARM_WHITE },
      kitchen: { on: true, brightness: 50, mirek: WARM_WHITE },
      hallway: { on: true, brightness: 15, mirek: 450 },
    },
  },
  {
    id: 'night', name: 'Night light', builtIn: true, swatch: '#b8562c', timeOfDay: 'night',
    default: { on: false },
    archetypes: {
      hallway: { on: true, brightness: 3, mirek: 500 },
      bathroom: { on: true, brightness: 5, mirek: 500 },
    },
  },
  { id: 'off', name: 'All off', builtIn: true, swatch: '#2a2420', default: { on: false } },
];

/** The ready-made scenes as the owner has changed them (D9, `HomePrefs.readyScenes`); removing a change resets one. */
export function readyScenes(changes: HomePrefs['readyScenes'] = {}): AppScene[] {
  return BUILT_IN_SCENES.map((s) => {
    const c = changes[s.id];
    if (!c) return s;
    // A new setting for the whole home replaces the ones by kind of room, which would win over it.
    const { archetypes, ...rest } = s;
    return { ...rest, ...(c.default ? {} : { archetypes }), ...c };
  });
}

export function resolveTarget(scene: AppScene, light: Light, room: Room | undefined): LightTarget | null {
  return (
    scene.lights?.[light.id] ??
    (room ? scene.rooms?.[room.id] : undefined) ??
    (room ? scene.archetypes?.[room.archetype] : undefined) ??
    scene.default ??
    null
  );
}

/** The effect running now, or null. */
export const runningEffect = (l: Light): LightEffect | null => (l.effect && l.effect.name !== 'no_effect' ? l.effect : null);

/** Clamp a target to what the bulb can do. Colour bulbs that can't do xy fall back to warm white. */
export function fitTarget(t: LightTarget, light: Light): LightTarget {
  const out: LightTarget = { on: t.on };
  if (!t.on) return out;
  if (t.brightness !== undefined && light.supports.dimming) out.brightness = Math.min(100, Math.max(0, t.brightness));
  if (t.effect && (t.effect.name === 'no_effect' ? !!light.effects : light.effects?.includes(t.effect.name))) out.effect = t.effect;
  if (t.gradient && light.gradient) {
    const { points, mode } = t.gradient;
    out.gradient = { points: points.slice(0, light.gradient.maxPoints), ...(mode && light.gradient.modes.includes(mode) ? { mode } : {}) };
    return out;
  }
  // A gradient on a lamp that has none shows as its first colour.
  const xy = t.xy ?? t.gradient?.points[0];
  if (xy && light.supports.color) out.xy = xy;
  else if (t.mirek !== undefined && light.supports.ct) {
    out.mirek = Math.min(light.mirekRange[1], Math.max(light.mirekRange[0], t.mirek));
  } else if (xy && light.supports.ct) out.mirek = Math.min(light.mirekRange[1], Math.max(light.mirekRange[0], WARM_WHITE));
  return out;
}

const sameTarget = (a: LightTarget, b: LightTarget) =>
  a.on === b.on && a.brightness === b.brightness && a.mirek === b.mirek &&
  a.xy?.x === b.xy?.x && a.xy?.y === b.xy?.y;
/** A gradient and an effect are said lamp by lamp, never to a group. */
const lampOnly = (t: LightTarget) => !!t.gradient || !!t.effect;

export type ScenePlan = { commands: LightCommand[]; expected: Map<string, LightTarget> };

/**
 * Turn a scene into commands. When every light in a room resolves to the same target
 * and the room has a grouped light, send one grouped command (gentle on the bridge).
 * With `shown` (the home as it will be once pending commands land), lamps already there are skipped.
 * `groupId`: a room, a zone (`zones`: Lumen's own), 'home' or null for the whole home.
 */
export function planScene(scene: AppScene, home: HomeState, groupId: GroupId | null = null, shown?: HomeState, zones?: LumenZone[]): ScenePlan {
  const plan = planAll(scene, home, groupId, zones);
  if (!shown) return plan;
  // CONTRACT v1.8: a lamp already showing its target needs no call (the Hue budget is shared).
  const now = new Map(shown.lights.map((l) => [l.id, l]));
  const done = (id: string) => { const l = now.get(id); const t = plan.expected.get(id); return !!l && !!t && matches(l, t); };
  const commands = plan.commands.filter((c) => c.target.type === 'light'
    ? !done(c.target.id)
    : !(groupsOf(home).find((r) => r.groupedLightId === c.target.id)?.lightIds ?? []).every(done));
  const expected = new Map([...plan.expected].filter(([id]) => !done(id)));
  return { commands, expected };
}

const groupsOf = (home: HomeState): Room[] => [...home.rooms, ...(home.hueZones ?? [])];

function planAll(scene: AppScene, home: HomeState, groupId: GroupId | null, zones?: LumenZone[]): ScenePlan {
  const commands: LightCommand[] = [];
  const expected = new Map<string, LightTarget>();
  const whole = !groupId || groupId === HOME_GROUP;
  const byId = new Map(home.lights.map((l) => [l.id, l]));
  const handled = new Set<string>();
  const roomOf = (l: Light) => home.rooms.find((r) => r.lightIds.includes(l.id));
  const zone = whole || home.rooms.some((r) => r.id === groupId) ? undefined : groupById(home, { zones }, groupId);
  const groups = whole ? home.rooms : zone ? [zone] : home.rooms.filter((r) => r.id === groupId);

  const ending = (l: Light, t: LightTarget): LightTarget => {
    const fitted = fitTarget(t, l);
    // What moves has its own colours: a white sent with it would only stop it again.
    if (fitted.effect && fitted.effect.name !== 'no_effect') { delete fitted.mirek; delete fitted.xy; }
    // A scene without an effect ends the one running.
    return fitted.on && !fitted.effect && runningEffect(l) ? { ...fitted, effect: { name: 'no_effect' } } : fitted;
  };

  for (const group of groups) {
    const lights = group.lightIds.map((id) => byId.get(id)).filter((l): l is Light => !!l);
    const targets = lights.map((l) => {
      // A zone's lamps keep what the scene says for the room each is in.
      const t = resolveTarget(scene, l, zone ? roomOf(l) : (group as Room));
      return t ? ending(l, t) : null;
    });
    lights.forEach((l, i) => {
      const t = targets[i];
      if (t) expected.set(l.id, t);
      handled.add(l.id);
    });
    const first = targets[0];
    const uniform = !!first && !lampOnly(first) && targets.every((t) => t && !lampOnly(t) && sameTarget(t, first));
    if (uniform && group.groupedLightId && lights.length > 1) {
      commands.push(toCommand({ type: 'grouped_light', id: group.groupedLightId }, first));
    } else {
      lights.forEach((l, i) => {
        const t = targets[i];
        if (t) commands.push(toCommand({ type: 'light', id: l.id }, t));
      });
    }
  }

  if (whole) {
    // Lights not in any room still follow the default.
    for (const l of home.lights) {
      if (handled.has(l.id)) continue;
      const t = resolveTarget(scene, l, undefined);
      if (!t) continue;
      const fitted = ending(l, t);
      expected.set(l.id, fitted);
      commands.push(toCommand({ type: 'light', id: l.id }, fitted));
    }
  }
  return { commands, expected };
}

/** Whether a scene leaves no lamp on there: in one room, or (null) in the whole home. Its card says so in words. */
export function goesDark(scene: AppScene, home: HomeState, roomId: string | null = null): boolean {
  const { expected } = planAll(scene, home, roomId);
  return expected.size > 0 && [...expected.values()].every((t) => !t.on);
}

/** Whether a scene can change nothing in this room now: it has no lamp there that it lights, and the room is dark already. */
export function nothingToDo(scene: AppScene, home: HomeState, roomId: string): boolean {
  return scene.id !== 'off' && goesDark(scene, home, roomId) && !home.lights.some((l) => l.on && home.rooms.some((r) => r.id === roomId && r.lightIds.includes(l.id)));
}

export function toCommand(target: LightCommand['target'], t: LightTarget, transitionMs = 600): LightCommand {
  const c: LightCommand = { target, on: t.on, transitionMs };
  if (t.on) {
    if (t.brightness !== undefined) c.brightness = t.brightness;
    if (t.mirek !== undefined) c.mirek = t.mirek;
    if (t.xy) c.xy = t.xy;
    if (target.type === 'light') {
      if (t.gradient) c.gradient = t.gradient;
      if (t.effect) c.effect = t.effect;
    }
  }
  return c;
}

/** Does the reported light match what we asked for? Tolerances from CONTRACT.md §3. */
export function matches(light: Light, t: LightTarget): boolean {
  if (light.on !== t.on) return false;
  if (!t.on) return true;
  if (t.brightness !== undefined && Math.abs(light.brightness - t.brightness) > 1) return false;
  if (t.mirek !== undefined && (light.mirek === null || Math.abs(light.mirek - t.mirek) > 2)) return false;
  if (t.xy && (!light.xy || !sameColour(light.xy, t.xy))) return false;
  if (t.gradient) {
    const g = light.gradient;
    if (!g || (t.gradient.mode && g.mode !== t.gradient.mode) || g.points.length !== t.gradient.points.length
      || !t.gradient.points.every((p, i) => sameColour(g.points[i]!, p))) return false;
  }
  if (t.effect && (runningEffect(light)?.name ?? 'no_effect') !== t.effect.name) return false;
  return true;
}

const sameColour = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) <= 0.01 && Math.abs(a.y - b.y) <= 0.01;

/**
 * The home as it will be once every sent command confirms: each light with a pending target shows
 * that target. The scene chips read this, so the chip lights up with the lamps, not a second later.
 */
export function intendedHome(home: HomeState, pending: Record<string, { target: LightTarget }>): HomeState {
  if (!Object.keys(pending).length) return home;
  const lights = home.lights.map((l) => {
    const t = pending[l.id]?.target;
    if (!t) return l;
    return {
      ...l, on: t.on, brightness: t.brightness ?? l.brightness, mirek: t.mirek ?? l.mirek, xy: t.xy ?? l.xy,
      ...(t.gradient && l.gradient ? { gradient: { ...l.gradient, ...t.gradient } } : {}),
      // A colour asked for takes a gradient's place.
      ...(!t.gradient && l.gradient && (t.xy || t.mirek !== undefined) ? { gradient: { ...l.gradient, points: [] } } : {}),
      ...(t.effect ? { effect: t.effect.name === 'no_effect' ? null : t.effect } : {}),
    };
  });
  return { ...home, lights };
}

/** Which scene, if any, the home (or a room) is showing right now. */
export function activeScene(scenes: AppScene[], home: HomeState, roomId: string | null = null): string | null {
  // Every lamp in view is off: that is "All off", never a scene that just happens to leave this room dark.
  const ids = roomId ? (home.rooms.find((r) => r.id === roomId)?.lightIds ?? []) : home.lights.map((l) => l.id);
  const lamps = ids.map((id) => home.lights.find((l) => l.id === id)).filter((l): l is Light => !!l);
  if (lamps.length > 0 && lamps.every((l) => !l.on)) return scenes.some((s) => s.id === 'off') ? 'off' : null;
  for (const s of scenes) {
    const { expected } = planScene(s, home, roomId);
    if (expected.size === 0) continue;
    let all = true;
    for (const [id, t] of expected) {
      const l = home.lights.find((x) => x.id === id);
      if (!l || !matches(l, t)) { all = false; break; }
    }
    if (all) return s.id;
  }
  return null;
}

/** Which scene each room shows now, for a home that shows none as a whole. */
export type RoomScenes = {
  /** Scene id to the names of the rooms that show it; All off is not one of them. */
  on: Map<string, string[]>;
  /** Rooms with a light on that is no scene's. */
  own: string[];
  /** How many rooms have every light off. */
  dark: number;
};
export function roomScenes(scenes: AppScene[], home: HomeState): RoomScenes {
  const out: RoomScenes = { on: new Map(), own: [], dark: 0 };
  for (const r of home.rooms) {
    if (!home.lights.some((l) => r.lightIds.includes(l.id))) continue;
    const id = activeScene(scenes, home, r.id);
    if (id === 'off') out.dark++;
    else if (id) out.on.set(id, [...(out.on.get(id) ?? []), r.name]);
    else out.own.push(r.name);
  }
  return out;
}

/** "Living room", "Living room and Dining", "4 rooms". */
export const roomList = (names: readonly string[]): string => (names.length > 3 ? `${names.length} rooms` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '');

/** The same in words: "Evening is on in Living room. Dining has its own light. 5 rooms are dark." */
export function roomScenesText(r: RoomScenes, scenes: readonly AppScene[]): string {
  const said = [...r.on].map(([id, rooms]) => `${scenes.find((s) => s.id === id)?.name ?? 'A scene'} is on in ${roomList(rooms)}.`);
  if (r.own.length) said.push(`${roomList(r.own)} ${r.own.length > 1 ? 'have their' : 'has its'} own light.`);
  if (r.dark && said.length) said.push(`${r.dark} ${r.dark > 1 ? 'rooms are' : 'room is'} dark.`);
  return said.join(' ');
}
