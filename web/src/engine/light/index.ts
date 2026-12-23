/**
 * What the other parts of the 3D scene use of the light (docs/LIVE-SUN.md "Joining the light"): the street, the building,
 * the rooms and the figure. three.js's own materials need nothing: they are lit by the sky, the sun and the rooms as they
 * are. These few say the rest.
 */
import { askForRender, onSkyChange, placeStreetLamps, sky, type SkyState, type StreetLamps } from './shared';

export { registerMaterial, type JoinOptions } from './materials';
export type { SkyState, StreetLamps } from './shared';
export { cutPlane } from './shared';
export { HomeLight, type LightHost } from './home-light';

/**
 * The sky as it stands now: the way to the sun, its colour and strength, the sky's light, how far into the night it is (0..1),
 * the haze's colour, and the exposure the outside is seen with. The same object always, never to be changed.
 */
export const skyState = (): Readonly<SkyState> => sky;

/** Calls `fn` now and whenever the sky changes; the result stops it. */
export function onSky(fn: (s: Readonly<SkyState>) => void): () => void {
  fn(sky);
  return onSkyChange(fn);
}

/** Asks for one more frame: something of yours changed. The still view starts afresh after it. */
export const requestRender = () => askForRender();

/**
 * Where the street's lamps are, so that they light the ground and the walls round them at night: each one's head, metres,
 * plan axes (x, y up, z). The 12 nearest to the building count. Null puts back the eight that stand round any block. May be
 * called before there is an engine, and again when the street changes.
 */
export const setStreetLamps = (at: StreetLamps) => placeStreetLamps(at);
