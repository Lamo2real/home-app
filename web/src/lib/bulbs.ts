/** One lamp with several bulbs (docs/HUE.md "One lamp, several bulbs"): a lamp on the plan shows `hueLightId` and the `bulbs` beside it. */
import type { Fixture } from '../../../shared/contract';

/** At most this many Hue lights in one lamp, the first one counted. */
export const MAX_BULBS = 12;

/** Every Hue light in this lamp, the first one first. None when no bulb was picked for it. */
export const bulbsOf = (f: Pick<Fixture, 'hueLightId' | 'bulbs'>): string[] =>
  (f.hueLightId ? [...new Set([f.hueLightId, ...(f.bulbs ?? [])])] : []);

/** The lamp on the plan this Hue light sits in. */
export const lampOf = <F extends Pick<Fixture, 'hueLightId' | 'bulbs'>>(fixtures: readonly F[], lightId: string): F | undefined =>
  fixtures.find((f) => bulbsOf(f).includes(lightId));
