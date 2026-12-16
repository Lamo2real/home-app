import { COARSE_QUERY, matchesNow, PHONE_QUERY, useMediaQuery } from '../media';

/**
 * Touch screens (a phone-sized window, or a finger as the main pointer) get touch words: "Tap", never
 * Esc, Shift or double-click advice, which a phone can't do.
 */
export const TOUCH_QUERY = `${PHONE_QUERY}, ${COARSE_QUERY}`;

export const isTouchNow = () => matchesNow(TOUCH_QUERY);
export const useTouch = () => useMediaQuery(TOUCH_QUERY);

/** The plan's tool help, worded for the input in use. Pure, for tests. */
export function toolHelpText(tool: string, touch: boolean): string | undefined {
  const v = touch ? 'Tap' : 'Click';
  const lv = v.toLowerCase();
  switch (tool) {
    case 'wall':
      return touch
        ? 'Tap where a wall starts, then where it ends. Keep tapping to draw the next wall. Tap Done when you are finished. Ends snap to other walls within 15 cm.'
        : 'Click where a wall starts, then where it ends. Keep clicking to draw the next wall. Esc or a double-click finishes. Ends snap to other walls within 15 cm; hold Shift for 45° steps.';
    case 'room':
      return touch
        ? 'Drag a rectangle, or tap each corner and tap the first corner again to close the outline. Then type its exact size.'
        : 'Drag a rectangle, or click each corner and click the first corner again to close the outline (Enter also closes it). Then type its exact size.';
    case 'door':
    case 'window':
      return `${v} on a wall to add a ${tool}. It goes in a free spot on that wall. Then drag it along the wall, drag its square ends to make it wider or narrower, or type its size.`;
    case 'furniture':
      return `Pick a piece, then ${lv} the plan where it stands. Its size can be typed exactly afterwards.`;
    default:
      return undefined;
  }
}
