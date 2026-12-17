/**
 * Headings for Settings and the pages inside it (docs/INSTALL-AND-SETTINGS.md §2), and the caps eyebrow that sits
 * over a title in the blueprint look (docs/TOUR.md "How the pages take it on").
 */
import { createContext, useContext } from 'react';
import type { ScreenId } from './routes';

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

/**
 * The caps line over each Settings screen's title: what the screen is about, three words at most, in words a
 * child knows. Caps are labels, never a sentence (docs/TOUR.md "Type").
 */
export const SCREEN_EYEBROW: Record<ScreenId, string> = {
  start: 'First steps',
  lights: 'Philips Hue',
  home: 'Rooms and lamps',
  sun: 'Sky outside',
  building: 'Around your home',
  app: 'Install',
  people: 'Sharing',
  me: 'Your account',
  help: 'Questions',
};

/** A caps eyebrow over a title. Decorative: the title after it says the same thing, so screen readers skip it. */
export function Eyebrow({ children }: { children: string }) {
  return <p className="caps eyebrow" aria-hidden="true">{children}</p>;
}
