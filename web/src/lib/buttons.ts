/**
 * What the owner's buttons and a room's light say (docs/SHORTCUTS.md): a tile's words, whether the lamps show a button
 * now, a room's one brightness and one warmth, and the sentence of the Undo bar. Pure.
 */
import type { AppScene, HomeState, Light, LumenZone, Shortcut, XY } from '../../../shared/contract';
import { FIXED_SHORTCUTS } from '../../../shared/contract';
import { kelvinToContractMirek, mirekToShownKelvin } from './color';
import { allGroups, groupById, HOME_GROUP, HOME_GROUP_NAME } from './groups';
import type { Look } from './looks';
import { activeScene } from './scenes';
import { shortcutFacts, shortcutName, type ShortcutContext, type ShortcutFacts } from './shortcuts';

/** A lamp as it shows or will show (`viewLight`). */
export type Shown = { light: Light; shown: { on: boolean; brightness: number; mirek: number | null; xy: XY | null } };

const near = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y) < 0.02;
const mean = (all: number[]) => all.reduce((a, b) => a + b, 0) / all.length;
const spread = (all: number[]) => (all.length ? Math.max(...all) - Math.min(...all) : 0);
const clampMirek = (mirek: number, l: Light) => Math.min(l.mirekRange[1], Math.max(l.mirekRange[0], mirek));

export type RoomLight = {
  brightness: number;
  /** No lamp is on. */
  off: boolean;
  brightMixed: boolean;
  kelvin: number;
  warmMixed: boolean;
  /** It shows a colour, not a white. */
  colour: boolean;
  xy: XY | null;
  mirek: number | null;
};

/**
 * One brightness and one warmth for several lamps: the mean of those that are on. `asked`: the Kelvin last asked for; it
 * stays the number shown while every lamp is as near to it as it can get.
 */
export function roomLight(lamps: readonly Shown[], asked?: number | null): RoomLight {
  const lit = lamps.filter((v) => v.shown.on && v.light.reachable);
  const dim = lit.filter((v) => v.light.supports.dimming).map((v) => v.shown.brightness);
  const whites = (lit.length ? lit : lamps).filter((v) => v.light.supports.ct);
  const inWhite = whites.filter((v) => !v.shown.xy && v.shown.mirek);
  const mireks = inWhite.map((v) => v.shown.mirek!);
  const atAsked = !!asked && !!inWhite.length && inWhite.length === whites.length
    && inWhite.every((v) => Math.abs(v.shown.mirek! - clampMirek(kelvinToContractMirek(asked), v.light)) <= 1);
  const first = lit[0]?.shown;
  return {
    brightness: dim.length ? Math.round(mean(dim)) : lit.length ? 100 : 1,
    off: !lit.length,
    brightMixed: spread(dim) > 1,
    kelvin: atAsked ? asked! : mireks.length ? mirekToShownKelvin(mean(mireks)) : 2700,
    warmMixed: !atAsked && !!mireks.length && (spread(mireks) > 4 || inWhite.length < whites.length),
    colour: !!lit.length && lit.every((v) => !!v.shown.xy),
    xy: first?.xy ?? null,
    mirek: first?.mirek ?? null,
  };
}

/** The Kelvin last asked of a room or group: lamps that stop short of it still show the number asked for. */
const askedFor = new Map<string, number>();
export const askedKelvin = (key: string): number | null => askedFor.get(key) ?? null;
export const askKelvin = (key: string, kelvin: number) => { askedFor.set(key, kelvin); };
export const resetAskedForTests = () => askedFor.clear();

/** "Living room is 40 % bright.", "All lamps are off.": what the Undo bar says after a change. `name` null: every lamp. */
export function changeWords(name: string | null, look: Look, colourName?: string): string {
  const who = name === null ? 'All lamps are' : `${name} is`;
  if (look.on === false) return `${who} off.`;
  if (look.brightness !== undefined && look.kelvin !== undefined) return `${who} ${Math.round(look.brightness)} % bright, ${look.kelvin} K.`;
  if (look.brightness !== undefined) return `${who} ${Math.round(look.brightness)} % bright.`;
  if (look.kelvin !== undefined) return `${who} ${look.kelvin} K.`;
  if (look.xy) return colourName ? `${who} ${colourName.toLowerCase()}.` : `${name ?? 'All lamps'}: new colour.`;
  return `${who} on.`;
}

export const isFixed = (id: string) => id === FIXED_SHORTCUTS.leaving || id === FIXED_SHORTCUTS.home;

/** A tile's name: the room alone when the button still has the name it was given, for the line under it says the rest. */
export function tileName(s: Shortcut, context: ShortcutContext): string {
  if (s.action.type !== 'set' || s.name !== shortcutName(s.action, context)) return s.name;
  return shortcutFacts(s.action, context).where;
}

/** The line under a tile's name. */
export function tileLine(s: Shortcut, facts: ShortcutFacts): string {
  if (s.action.type !== 'set') return facts.on ? 'Scene' : 'Off';
  if (!facts.on) return 'Off';
  const parts = [
    facts.brightness !== undefined ? `${Math.round(facts.brightness)} %` : '',
    facts.kelvin !== undefined ? `${facts.kelvin} K` : '',
    facts.xy ? 'Colour' : '',
  ].filter(Boolean);
  return parts.join(' · ') || 'On';
}

/** The sentence after a button was pressed. */
export function ranWords(s: Shortcut, context: ShortcutContext): string {
  const f = shortcutFacts(s.action, context);
  const all = f.where === HOME_GROUP_NAME;
  if (!f.on) return changeWords(all ? null : f.where, { on: false });
  if (s.action.type === 'set' && s.name === shortcutName(s.action, context)) {
    return changeWords(all ? null : f.where, { brightness: f.brightness, kelvin: f.kelvin, xy: f.xy });
  }
  return `${s.name} is on.`;
}

/** Whether the lamps show what a button asks for. `views`: every lamp of the home as it shows. */
export function buttonShows(
  s: Shortcut, views: readonly Shown[], home: HomeState, zones: LumenZone[], scenes: readonly AppScene[],
): boolean {
  const a = s.action;
  if (a.type === 'hueScene') {
    const got = home.hueScenes.find((x) => x.id === a.sceneId)?.status;
    return !!got && got !== 'inactive';
  }
  const groupId = a.groupId ?? HOME_GROUP;
  const ids = new Set((groupId === HOME_GROUP ? allGroups(home, { zones })[0] : groupById(home, { zones }, groupId))?.lightIds);
  const lamps = views.filter((v) => ids.has(v.light.id) && v.light.reachable);
  if (!lamps.length) return false;
  if (a.type === 'scene') {
    const scene = scenes.find((x) => x.id === a.sceneId);
    if (!scene) return false;
    // The group's lamps as they show, asked whether they are this scene (lib/scenes.ts).
    const lights = lamps.map(({ light, shown }) => ({
      ...light, on: shown.on, brightness: shown.brightness, mirek: shown.mirek, xy: shown.xy, colorMode: shown.xy ? 'xy' as const : 'ct' as const,
    }));
    return activeScene([scene], { ...home, lights }, null) === scene.id;
  }
  if (!a.on) return lamps.every((v) => !v.shown.on);
  return lamps.every(({ light, shown }) => shown.on
    && (a.brightness === undefined || !light.supports.dimming || Math.abs(shown.brightness - a.brightness) <= 1.5)
    && (a.kelvin === undefined || !light.supports.ct || (!!shown.mirek && !shown.xy && Math.abs(shown.mirek - clampMirek(kelvinToContractMirek(a.kelvin), light)) <= 1))
    && (!a.xy || !light.supports.color || (!!shown.xy && near(shown.xy, a.xy))));
}

/** A card dragged sideways: the whole width of the card is the whole way from 1 to 100 %. */
export const dragLevel = (start: number, dx: number, width: number): number =>
  Math.round(Math.min(100, Math.max(1, start + (dx / Math.max(1, width)) * 100)));
