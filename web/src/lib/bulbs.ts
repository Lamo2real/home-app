/** One lamp with several bulbs (docs/HUE.md "One lamp, several bulbs"): a lamp on the plan shows `hueLightId` and the `bulbs` beside it. */
import type { Fixture } from '../../../shared/contract';

/** At most this many Hue lights in one lamp, the first one counted. */
export const MAX_BULBS = 12;

/** Every Hue light in this lamp, the first one first. None when no bulb was picked for it. */
export const bulbsOf = (f: Pick<Fixture, 'hueLightId' | 'bulbs'>): string[] =>
  (f.hueLightId ? [...new Set([f.hueLightId, ...(f.bulbs ?? [])])] : []);

/** The lamp on the plan this Hue light sits in. (Asked for every lamp of every list, so it makes nothing new.) */
export const lampOf = <F extends Pick<Fixture, 'hueLightId' | 'bulbs'>>(fixtures: readonly F[], lightId: string): F | undefined =>
  fixtures.find((f) => !!f.hueLightId && (f.hueLightId === lightId || !!f.bulbs?.includes(lightId)));

/** The longest name of a joined lamp (CONTRACT.md v1.36). */
export const NAME_MAX = 60;

type Named = Pick<Fixture, 'hueLightId' | 'bulbs' | 'name'>;

/** The owner's own name for lamps joined as one, or null: a lamp with one bulb has only the name Hue gives it. */
export const joinedName = (f: Named | undefined): string | null => (f?.hueLightId && f.bulbs?.length && f.name) || null;

/** What a Hue light is called where lamps are shown: the name of the joined lamp it is part of, else its own. */
export const lampName = (fixtures: readonly Named[], light: { id: string; name: string }): string =>
  joinedName(lampOf(fixtures, light.id)) ?? light.name;

/** "6 lamps in one" for lamps the owner joined, "2 bulbs" for one lamp that has several. */
export const manyWords = (f: Named | undefined, n: number): string => (joinedName(f) ? `${n} lamps in one` : `${n} bulbs`);
