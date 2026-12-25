/**
 * One arrow that never changes (docs/SOUNDS-AND-CURSOR.md "Cursor"). CSS keeps it the default (styles/base.css); this keeps
 * what CSS can't: the browser's own drag of a link, a picture or marked words and the middle button's scrolling on Windows,
 * which bring pointers of their own, and the look of the arrow for the walk, where the browser hides the real one.
 */

/**
 * Stops the browser's own drags and its middle-button scrolling on this page. Lumen's drags (the Plan, the map's pin,
 * sliders) are pointer moves and go on; a middle click on a link still opens it in a new tab (that is the click, not the press).
 */
export function keepOneArrow(doc: Document = document): () => void {
  const stop = (e: Event) => e.preventDefault();
  const middle = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
  doc.addEventListener('dragstart', stop, true);
  doc.addEventListener('mousedown', middle, true);
  return () => {
    doc.removeEventListener('dragstart', stop, true);
    doc.removeEventListener('mousedown', middle, true);
  };
}

/** Fill and edge of the computer's own arrow: black with a white edge on a Mac, white with a black edge elsewhere. */
export const pointerLook = (ua: string): [fill: string, edge: string] => (/Mac OS X|Macintosh/.test(ua) ? ['#000', '#fff'] : ['#fff', '#000']);
