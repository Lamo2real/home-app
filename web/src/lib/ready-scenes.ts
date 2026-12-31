/**
 * Ready-made scenes in their kinds (docs/MODES.md "Ready-made", CONTRACT.md v1.29 D8, D9), and which scene a zone or a
 * group of Lumen's own shows. Pure. The seven of lib/scenes.ts are "Every day", ids unchanged; the others ship here with
 * one setting for every lamp. A change to any of them is kept in `HomePrefs.readyScenes`; removing it puts it back.
 */
import type { AppScene, GroupId, HomePrefs, HomeState, Light, LightTarget, LumenZone, XY } from '../../../shared/contract';
import { kelvinToContractMirek, kelvinToRgb, rgbToHex, xyToRgb } from './color';
import { groupById } from './groups';
import { activeScene, matches, planScene, readyScenes } from './scenes';

export const SCENE_KINDS = ['Every day', 'Cosy', 'Day', 'Night', 'Colours'] as const;
export type SceneKind = typeof SCENE_KINDS[number];

export type ReadyMade = { kind: SceneKind; about: string; scene: AppScene };

const white = (kind: SceneKind, id: string, name: string, brightness: number, kelvin: number, about: string): ReadyMade => ({
  kind, about,
  scene: { id: `ready-${id}`, name, builtIn: true, swatch: rgbToHex(kelvinToRgb(kelvin)), default: { on: true, brightness, mirek: kelvinToContractMirek(kelvin) } },
});
const colour = (kind: SceneKind, id: string, name: string, brightness: number, xy: XY, about: string): ReadyMade => ({
  kind, about,
  scene: { id: `ready-${id}`, name, builtIn: true, swatch: rgbToHex(xyToRgb(xy)), default: { on: true, brightness, xy } },
});

/** The lamp plays it by itself; one that cannot shows the still, warm white (lib/scenes.ts `ending`). */
const moving = (effect: string, id: string, name: string, brightness: number, kelvin: number, about: string): ReadyMade => {
  const made = white('Cosy', id, name, brightness, kelvin, about);
  return { ...made, scene: { ...made.scene, default: { ...made.scene.default!, effect: { name: effect } } } };
};

// The colours are those of the beads (ui/look/words.ts), so a scene and a colour picked by hand match.
export const EXTRA_SCENES: readonly ReadyMade[] = [
  moving('fire', 'fire', 'Fireplace', 60, 2000, 'Moves like a real fire'),
  moving('candle', 'candle', 'Candle night', 40, 2200, 'Flickers like candles'),
  white('Cosy', 'sofa', 'Cosy sofa', 35, 2700, 'Soft and warm'),
  colour('Cosy', 'sunset', 'Sunset', 50, { x: 0.56, y: 0.4 }, 'Orange, like the sky'),
  white('Day', 'morning', 'Morning', 70, 3500, 'A gentle start'),
  white('Day', 'bright', 'Bright day', 100, 5000, 'Bright, like outside'),
  white('Day', 'homework', 'Homework', 100, 4000, 'Clear, to read and write'),
  white('Day', 'tidy', 'Tidy up', 100, 4500, 'See every corner'),
  white('Night', 'sleepy', 'Sleepy', 10, 2200, 'Very low and warm'),
  white('Night', 'story', 'Story time', 25, 2400, 'Warm, for a story'),
  colour('Colours', 'sea', 'Sea', 50, { x: 0.17, y: 0.32 }, 'Light blue'),
  colour('Colours', 'forest', 'Forest', 40, { x: 0.21, y: 0.65 }, 'Green'),
  colour('Colours', 'party', 'Party', 70, { x: 0.27, y: 0.11 }, 'Purple'),
  colour('Colours', 'berry', 'Berry', 50, { x: 0.42, y: 0.19 }, 'Pink'),
];

/** Every ready-made scene as the owner has changed it, "Every day" first. */
export function readyMade(changes: HomePrefs['readyScenes'] = {}): ReadyMade[] {
  return [
    ...readyScenes(changes).map((scene): ReadyMade => ({ kind: 'Every day', about: '', scene })),
    ...EXTRA_SCENES.map((r) => (changes[r.scene.id] ? { ...r, scene: { ...r.scene, ...changes[r.scene.id] } } : r)),
  ];
}

const EXTRA_IDS: ReadonlySet<string> = new Set(EXTRA_SCENES.map((r) => r.scene.id));
/** The two that move: they stand on Home's shelf beside "Every day", where a lamp can play them. */
export const MOVING_SCENES: Readonly<Record<string, string>> = { 'ready-fire': 'fire', 'ready-candle': 'candle' };
export const canPlay = (sceneId: string, lights: readonly Light[]): boolean => !!MOVING_SCENES[sceneId] && lights.some((l) => l.effects?.includes(MOVING_SCENES[sceneId]!));
/** One of the ready-made scenes outside "Every day". Home's shelf shows one only while it is on. */
export const isExtraScene = (id: string): boolean => EXTRA_IDS.has(id);

/** Every scene there is to pick: "Every day", then the owner's own, then the other ready-made ones. */
export function allScenes(changes: HomePrefs['readyScenes'], own: readonly AppScene[]): AppScene[] {
  const made = readyMade(changes).map((r) => r.scene);
  return [...made.filter((s) => !isExtraScene(s.id)), ...own, ...made.filter((s) => isExtraScene(s.id))];
}

const lampsIn = (home: HomeState, ids: string[]) => ids.map((id) => home.lights.find((l) => l.id === id)).filter((l): l is Light => !!l);

/** What each lamp of a group (null or 'home': every lamp) would show in this scene, as it can do it. */
export function sceneTargets(scene: AppScene, home: HomeState, groupId: GroupId | null, zones: LumenZone[] = []): Record<string, LightTarget> {
  return Object.fromEntries(planScene(scene, home, groupId, undefined, zones).expected);
}

/**
 * Which scene a room, a zone or a group of Lumen's own shows now. A room and the whole home are `activeScene`
 * (lib/scenes.ts); a zone's lamps are matched here, one by one.
 */
export function activeIn(scenes: AppScene[], home: HomeState, groupId: GroupId | null, zones: LumenZone[] = []): string | null {
  if (!groupId || groupId === 'home' || home.rooms.some((r) => r.id === groupId)) return activeScene(scenes, home, groupId === 'home' ? null : groupId);
  const lamps = lampsIn(home, groupById(home, { zones }, groupId)?.lightIds ?? []);
  if (!lamps.length) return null;
  if (lamps.every((l) => !l.on)) return scenes.some((s) => s.id === 'off') ? 'off' : null;
  return scenes.find((s) => {
    const all = Object.entries(sceneTargets(s, home, groupId, zones));
    return all.length > 0 && all.every(([id, t]) => lamps.some((l) => l.id === id && matches(l, t)));
  })?.id ?? null;
}
