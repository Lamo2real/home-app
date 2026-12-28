/**
 * The colours a lamp can be given from scenes (docs/LOOK.md "The lamp panel", B5, B7): those of the scene that is on in
 * its room, or else those of the owner's own scenes. Pure; ui/lamp/SceneColours.tsx shows them.
 */
import type { AppScene, GroupId, HomeState, HueScene, LightTarget, LumenZone, XY } from '../../../shared/contract';
import { activeIn, sceneTargets } from './ready-scenes';

export const SCENE_COLOURS_MAX = 8;
/** What the row is called when no scene with a colour is on. */
export const OWN_SCENES = 'your scenes';

export type SceneColours = { from: string; colours: XY[] };

const near = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y) < 0.02;

/** The different colours among these, first seen first. Whites have none. `palette`: a Hue scene's own, read first. */
export function coloursIn(targets: readonly (LightTarget | undefined)[], palette: readonly XY[] = []): XY[] {
  const out: XY[] = [];
  for (const xy of [...palette, ...targets.flatMap((t) => (t?.on ? [...(t.gradient?.points ?? []), ...(t.xy ? [t.xy] : [])] : []))]) {
    if (out.length < SCENE_COLOURS_MAX && !out.some((c) => near(c, xy))) out.push({ x: xy.x, y: xy.y });
  }
  return out;
}

const targetsOf = (s: AppScene) => [...Object.values(s.lights ?? {}), ...Object.values(s.rooms ?? {}), ...Object.values(s.archetypes ?? {}), s.default];

/** The Hue app's scene playing or standing in this room or zone now, if any. */
export function hueSceneOn(home: HomeState, groupId: GroupId | null): HueScene | undefined {
  return home.hueScenes.find((s) => !!groupId && (s.roomId === groupId || s.zoneId === groupId) && !!s.status && s.status !== 'inactive');
}

/** From Lumen's scenes: the one the group shows now, else the owner's own. `home`: as it shows. Null: no colour to offer. */
export function sceneColours(scenes: AppScene[], home: HomeState, groupId: GroupId | null, zones: LumenZone[] = []): SceneColours | null {
  const id = groupId ? activeIn(scenes, home, groupId, zones) : null;
  const on = scenes.find((s) => s.id === id);
  const shown = on ? coloursIn(Object.values(sceneTargets(on, home, groupId, zones))) : [];
  if (on && shown.length) return { from: on.name, colours: shown };
  const own = coloursIn(scenes.filter((s) => !s.builtIn).flatMap(targetsOf));
  return own.length ? { from: OWN_SCENES, colours: own } : null;
}
