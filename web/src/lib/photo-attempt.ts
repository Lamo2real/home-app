/**
 * Which photo is being saved right now in the photo tour (src/ui/import/TourStep.tsx). When the page goes to
 * the background while a photo is saving (the owner opens another app) and comes back, iOS may have stopped
 * the upload half way: it is given up, so the camera button works again (docs/LAYOUT-IMPORT.md "Phone camera").
 */
export type Attempt = { id: number };

export function createPhotoAttempts() {
  let n = 0;
  let live: { id: number; hidden: boolean } | null = null;
  let lost: number | null = null; // the photo given up by `back`, until a new one starts
  return {
    /** A new photo starts saving (any older one is given up, for good). */
    start(): Attempt {
      lost = null;
      live = { id: ++n, hidden: false };
      return { id: live.id };
    },
    /** The page went to the background. */
    hidden() { if (live) live.hidden = true; },
    /**
     * The page is back. True when a photo was saving while it was away and is not done: it is given up, and
     * the caller says "That photo didn't save".
     */
    back(): boolean {
      if (!live?.hidden) return false;
      lost = live.id; // its result is dropped by `end`, but `late` may still take a good one
      live = null;
      return true;
    },
    /**
     * A photo given up by `back` finished after all (the upload went through while the page was away) and no
     * newer photo was started: true once, and the caller keeps it and takes back "That photo didn't save".
     */
    late(a: Attempt): boolean {
      if (lost !== a.id) return false;
      lost = null;
      return true;
    },
    /** The photo finished (or failed). True when it is still the one being saved, so its result counts. */
    end(a: Attempt): boolean {
      if (live?.id !== a.id) return false;
      live = null;
      return true;
    },
    get busy() { return live !== null; },
  };
}
