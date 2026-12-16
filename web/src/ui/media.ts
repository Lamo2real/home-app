/**
 * Media queries the screens follow (docs/INSTALL-AND-SETTINGS.md, docs/WALK.md): the phone breakpoint, a finger as
 * the main pointer. One guard here, since some browsers (and jsdom) have no matchMedia or no change events on it.
 */
import { useEffect, useState } from 'react';

/** A phone-sized window. The sidebar and desktop layouts start at 768 px. */
export const PHONE_QUERY = '(max-width: 767px)';
export const WIDE_QUERY = '(min-width: 768px)';
/** A finger or a pen, not a mouse. */
export const COARSE_QUERY = '(pointer: coarse)';

export function matchesNow(query: string): boolean {
  return typeof matchMedia === 'function' && !!matchMedia(query)?.matches;
}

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
