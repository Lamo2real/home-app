/** Headings for Settings and the pages inside it (docs/INSTALL-AND-SETTINGS.md §2). */
import { createContext, useContext } from 'react';

export type HeadingTag = 'h2' | 'h3' | 'h4' | 'h5';

/**
 * The level for section headings inside a page or a Settings screen, so the outline never skips a level
 * (§2 rule 7, "real headings"). A page with its own h1 (/get-app) uses 2; Settings sets it to one below
 * the screen's title: 2 on the phone (title h1), 3 on desktop (title h2 under "Settings" h1).
 */
const Level = createContext<2 | 3 | 4>(2);

export const SubHeadingLevel = Level.Provider;

/** The tag for a section heading here, and for one nested `depth` levels below it. */
export function useHeading(depth = 0): HeadingTag {
  const level = useContext(Level) + depth;
  return `h${Math.min(5, level)}` as HeadingTag;
}
