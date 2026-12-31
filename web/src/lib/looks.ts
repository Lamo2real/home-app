/**
 * How lamps look, as data (CONTRACT.md "v1.29"): one look said to a group, what the lamps showed before a change
 * (Undo, O4), and the copy of a scene an automation keeps (docs/AUTOMATIONS.md). Pure; the store sends.
 */
import type {
  AppScene, Automation, AutoLook, HomeState, Light, LightCommand, LightTarget, LumenZone, XY,
} from '../../../shared/contract';
import { kelvinToContractMirek } from './color';
import { compress, groupById, type Group } from './groups';
import { fitTarget, resolveTarget, runningEffect, toCommand } from './scenes';

/** What can be asked of a group. `kelvin` (typed) wins over `mirek`; anything left out stays as each lamp has it. */
export type Look = { on?: boolean; brightness?: number; kelvin?: number; mirek?: number; xy?: XY };

export type Planned = { commands: LightCommand[]; expected: Map<string, LightTarget> };

/** One look for every lamp of a group, each kept inside what it can do; one group command where that means the same. */
export function planLook(home: HomeState, group: Group, look: Look, transitionMs: number): Planned {
  const byId = new Map(home.lights.map((l) => [l.id, l]));
  const lamps = group.lightIds.map((id) => byId.get(id)).filter((l): l is Light => !!l);
  const mirek = look.kelvin !== undefined ? kelvinToContractMirek(look.kelvin) : look.mirek;
  const coloured = mirek !== undefined || !!look.xy;
  const expected = new Map<string, LightTarget>();
  for (const l of lamps) {
    if (look.on === false) { expected.set(l.id, { on: false }); continue; }
    const t = fitTarget({ on: true, brightness: look.brightness, mirek: look.xy ? undefined : mirek, xy: look.xy }, l);
    if (coloured && runningEffect(l)) t.effect = { name: 'no_effect' };
    expected.set(l.id, t);
  }
  const commands = [...expected].map(([id, t]) => toCommand({ type: 'light', id }, t, transitionMs));
  return { commands: compress(commands, home, [group]), expected };
}

/**
 * Who a slider's look is for. Dragging the brightness of a group Hue has no command for (a Lumen group, a room not
 * linked) goes lamp by lamp, to the lamps that can dim: a plug or an on and off lamp is not switched on by it.
 */
export function draggedGroup(home: HomeState, group: Group, look: Look): Group {
  const brightnessOnly = look.brightness !== undefined && look.mirek === undefined && look.kelvin === undefined && !look.xy;
  if (group.groupedLightId || !brightnessOnly) return group;
  const dims = new Set(home.lights.filter((l) => l.supports.dimming).map((l) => l.id));
  return { ...group, lightIds: group.lightIds.filter((id) => dims.has(id)) };
}

/** A lamp as it is now, or as it will be once `pending` lands: what Undo sends back. */
export function lampState(l: Light, pending?: LightTarget): LightTarget {
  if (!(pending?.on ?? l.on)) return { on: false };
  const out: LightTarget = { on: true };
  if (l.supports.dimming) out.brightness = pending?.brightness ?? l.brightness;
  const asked = !!pending && (!!pending.xy || pending.mirek !== undefined);
  const gradient = pending?.gradient ?? (!asked && l.gradient?.points.length ? { points: l.gradient.points, mode: l.gradient.mode } : undefined);
  const xy = pending?.xy ?? (pending?.mirek === undefined && l.colorMode === 'xy' ? l.xy ?? undefined : undefined);
  const mirek = pending?.mirek ?? l.mirek ?? undefined;
  const effect = pending?.effect ?? l.effect;
  // What moves has its own colours: a white sent with it would only stop it (lib/scenes.ts).
  if (effect && effect.name !== 'no_effect') { out.effect = effect; return out; }
  if (gradient) out.gradient = gradient;
  else if (xy) out.xy = xy;
  else if (mirek !== undefined && l.supports.ct) out.mirek = mirek;
  return out;
}

/**
 * The commands that put lamps back as `before` had them. `now`: the home as it is (or will be), so an effect started
 * since is ended. Lamps that are gone are left out; lamps that all go back alike are said to their group.
 */
export function planBack(before: ReadonlyMap<string, LightTarget>, home: HomeState, now: HomeState, transitionMs: number): Planned {
  const lamps = new Map(now.lights.map((l) => [l.id, l]));
  const expected = new Map<string, LightTarget>();
  for (const [id, t] of before) {
    const l = lamps.get(id);
    if (!l) continue;
    expected.set(id, t.on && !t.effect && runningEffect(l) ? { ...t, effect: { name: 'no_effect' } } : t);
  }
  const commands = [...expected].map(([id, t]) => toCommand({ type: 'light', id }, t, transitionMs));
  return { commands: compress(commands, home), expected };
}

/** Why a lamp did not do what was asked, by the code of its command's result, in plain words. */
export const REASONS: Record<string, string> = {
  unreachable: 'Not responding. Check that the lamp has power.',
  timeout: "Didn't confirm in time. It may still change.",
  rejected: 'The bridge refused the change.',
  not_found: 'This light is no longer on the bridge.',
  rate_limited: 'Hue is busy. Try again in a moment.',
  busy: 'Hue is busy. Try again in a moment.',
  unavailable: "Hue isn't answering right now. Try again.",
  unauthorized: 'Hue needs to be connected again in Settings.',
  offline: "You're offline. The change wasn't sent.",
};

// ---------- the scene an automation carries ----------

/** A scene as it is now for these lamps, which the worker can run without knowing any scene. */
export function lookFromScene(scene: AppScene, home: HomeState, lightIds: readonly string[]): AutoLook {
  const lights: Record<string, LightTarget> = {};
  for (const l of home.lights) {
    if (!lightIds.includes(l.id)) continue;
    const t = resolveTarget(scene, l, home.rooms.find((r) => r.lightIds.includes(l.id)));
    if (t) lights[l.id] = fitTarget(t, l);
  }
  return { kind: 'lights', name: scene.name, sceneId: scene.id, lights };
}

/** The lamps an automation lights: those of its groups and those named, without those that go off (`offLightIds`). */
export function targetLamps(a: Pick<Automation, 'targets'>, home: HomeState, zones: LumenZone[] = []): string[] {
  const ids = new Set(a.targets.lightIds);
  for (const g of a.targets.groupIds) for (const id of groupById(home, { zones }, g)?.lightIds ?? []) ids.add(id);
  for (const id of a.targets.offLightIds ?? []) ids.delete(id);
  return [...ids];
}

/**
 * The automation with every copy of this scene taken again (the owner changed it), or null when it carries none.
 */
export function withScene(a: Automation, scene: AppScene, home: HomeState, zones: LumenZone[] = []): Automation | null {
  let changed = false;
  const lamps = targetLamps(a, home, zones);
  const again = (look: AutoLook): AutoLook => {
    if (look.kind !== 'lights' || look.sceneId !== scene.id) return look;
    const taken = lookFromScene(scene, home, lamps);
    // A scene that now sets none of these lamps: the old copy stays, as the API takes no empty one.
    if (taken.kind === 'lights' && !Object.keys(taken.lights).length) return look;
    changed = true;
    return taken;
  };
  const next: Automation = a.kind === 'day' ? { ...a, slots: a.slots.map((s) => ({ ...s, look: again(s.look) })) }
    : a.kind === 'schedule' || a.kind === 'timer' ? { ...a, look: again(a.look) } : a;
  return changed ? next : null;
}
