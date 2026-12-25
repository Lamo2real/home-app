/** Built-in scenes (CONTRACT.md §4). Values follow the contract: brightness 0..100, mirek 153..500. */
import type { AppScene, HomeState, Light, LightCommand, LightTarget, Room } from '../../../shared/contract';

/** Warm white shared by Evening and Dinner, so the two read as one family (mirek 400 ≈ 2500 K). */
export const WARM_WHITE = 400;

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

export function resolveTarget(scene: AppScene, light: Light, room: Room | undefined): LightTarget | null {
  return (
    scene.lights?.[light.id] ??
    (room ? scene.rooms?.[room.id] : undefined) ??
    (room ? scene.archetypes?.[room.archetype] : undefined) ??
    scene.default ??
    null
  );
}

/** Clamp a target to what the bulb can do. Colour bulbs that can't do xy fall back to warm white. */
export function fitTarget(t: LightTarget, light: Light): LightTarget {
  const out: LightTarget = { on: t.on };
  if (!t.on) return out;
  if (t.brightness !== undefined && light.supports.dimming) out.brightness = Math.min(100, Math.max(0, t.brightness));
  if (t.xy && light.supports.color) out.xy = t.xy;
  else if (t.mirek !== undefined && light.supports.ct) {
    out.mirek = Math.min(light.mirekRange[1], Math.max(light.mirekRange[0], t.mirek));
  } else if (t.xy && light.supports.ct) out.mirek = WARM_WHITE;
  return out;
}

const sameTarget = (a: LightTarget, b: LightTarget) =>
  a.on === b.on && a.brightness === b.brightness && a.mirek === b.mirek &&
  a.xy?.x === b.xy?.x && a.xy?.y === b.xy?.y;

export type ScenePlan = { commands: LightCommand[]; expected: Map<string, LightTarget> };

/**
 * Turn a scene into commands. When every light in a room resolves to the same target
 * and the room has a grouped light, send one grouped command (gentle on the bridge).
 * With `shown` (the home as it will be once pending commands land), lamps already there are skipped.
 */
export function planScene(scene: AppScene, home: HomeState, roomId: string | null = null, shown?: HomeState): ScenePlan {
  const plan = planAll(scene, home, roomId);
  if (!shown) return plan;
  // CONTRACT v1.8: a lamp already showing its target needs no call (the Hue budget is shared).
  const now = new Map(shown.lights.map((l) => [l.id, l]));
  const done = (id: string) => { const l = now.get(id); const t = plan.expected.get(id); return !!l && !!t && matches(l, t); };
  const commands = plan.commands.filter((c) => c.target.type === 'light'
    ? !done(c.target.id)
    : !(home.rooms.find((r) => r.groupedLightId === c.target.id)?.lightIds ?? []).every(done));
  const expected = new Map([...plan.expected].filter(([id]) => !done(id)));
  return { commands, expected };
}

function planAll(scene: AppScene, home: HomeState, roomId: string | null): ScenePlan {
  const commands: LightCommand[] = [];
  const expected = new Map<string, LightTarget>();
  const rooms = roomId ? home.rooms.filter((r) => r.id === roomId) : home.rooms;
  const byId = new Map(home.lights.map((l) => [l.id, l]));
  const handled = new Set<string>();

  for (const room of rooms) {
    const lights = room.lightIds.map((id) => byId.get(id)).filter((l): l is Light => !!l);
    const targets = lights.map((l) => {
      const t = resolveTarget(scene, l, room);
      return t ? fitTarget(t, l) : null;
    });
    lights.forEach((l, i) => {
      const t = targets[i];
      if (t) expected.set(l.id, t);
      handled.add(l.id);
    });
    const first = targets[0];
    const uniform = !!first && targets.every((t) => t && sameTarget(t, first));
    if (uniform && room.groupedLightId && lights.length > 1) {
      commands.push(toCommand({ type: 'grouped_light', id: room.groupedLightId }, first));
    } else {
      lights.forEach((l, i) => {
        const t = targets[i];
        if (t) commands.push(toCommand({ type: 'light', id: l.id }, t));
      });
    }
  }

  if (!roomId) {
    // Lights not in any room still follow the default.
    for (const l of home.lights) {
      if (handled.has(l.id)) continue;
      const t = resolveTarget(scene, l, undefined);
      if (!t) continue;
      const fitted = fitTarget(t, l);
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
  }
  return c;
}

/** Does the reported light match what we asked for? Tolerances from CONTRACT.md §3. */
export function matches(light: Light, t: LightTarget): boolean {
  if (light.on !== t.on) return false;
  if (!t.on) return true;
  if (t.brightness !== undefined && Math.abs(light.brightness - t.brightness) > 1) return false;
  if (t.mirek !== undefined && (light.mirek === null || Math.abs(light.mirek - t.mirek) > 2)) return false;
  if (t.xy && (!light.xy || Math.abs(light.xy.x - t.xy.x) > 0.01 || Math.abs(light.xy.y - t.xy.y) > 0.01)) return false;
  return true;
}

/**
 * The home as it will be once every sent command confirms: each light with a pending target shows
 * that target. The scene chips read this, so the chip lights up with the lamps, not a second later.
 */
export function intendedHome(home: HomeState, pending: Record<string, { target: LightTarget }>): HomeState {
  if (!Object.keys(pending).length) return home;
  const lights = home.lights.map((l) => {
    const t = pending[l.id]?.target;
    if (!t) return l;
    return { ...l, on: t.on, brightness: t.brightness ?? l.brightness, mirek: t.mirek ?? l.mirek, xy: t.xy ?? l.xy };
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
