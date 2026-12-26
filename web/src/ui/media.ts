/**
 * Media queries the screens follow (docs/INSTALL-AND-SETTINGS.md, docs/WALK.md): the phone breakpoint, a finger as
 * the main pointer. One guard here, since some browsers (and jsdom) have no matchMedia or no change events on it.
 */
import { useEffect, useState } from 'react';

/** A phone-sized window. The sidebar and desktop layouts start at 768 px. */
export const PHONE_QUERY = '(max-width: 767px)';
export const WIDE_QUERY = '(min-width: 768px)';
/**
 * Room for Settings' list and the chosen screen side by side. An upright tablet (768 to 1023 px) has the side keys too,
 * which leave no room for both; a phone on its side has narrow ones, so it keeps the two.
 */
export const SPLIT_QUERY = '(min-width: 1024px), (min-width: 768px) and (max-height: 500px)';
/** A finger or a pen, not a mouse. */
export const COARSE_QUERY = '(pointer: coarse)';

export function matchesNow(query: string): boolean {
  return typeof matchMedia === 'function' && !!matchMedia(query)?.matches;
}

/**
 * A phone with very few cores: a cheaper look and smaller pictures. Safari says 4 on every iPhone (WebKit rounds anything
 * under 8 down to it, so a page cannot tell devices apart), so 4 is no sign of a slow one; those step down by
 * themselves (engine/light/pace.ts).
 */
export const lowEnd = () => matchesNow(PHONE_QUERY) && (navigator.hardwareConcurrency || 8) < 4;

/** Whether `query` matches, kept up to date as the window or the pointer changes. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchesNow(query));
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(query);
    if (!mq?.addEventListener) return;
    const on = () => setMatches(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}
