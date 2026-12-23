/**
 * What the interface asks of the engine (docs/LOOK.md "The home makes room"): which way Home's camera first looks, so
 * the light on the buttons comes from the side the sun is on; where the home stands on the screen; and a move of the
 * picture, so the home steps out from under an open panel instead of being covered. All of it is plain projection:
 * nothing in the scene moves, and taps and lamp buttons follow by themselves.
 */
import * as THREE from 'three';
import { boxCorners } from '../camera-fit';
import type { Move, Rect } from '../../lib/make-room';

export type UiHooks = {
  /** Home's first camera angle round the upright axis, radians. */
  readonly heading: number;
  /** Where the home stands on the canvas, px, before any move of the picture. Null while the tour or a walk has the camera. */
  homeBox(): Rect | null;
  /** Moves and shrinks the picture (null: as it was). Off while the tour or a walk has the camera. */
  move(m: Move | null): void;
  readonly moved: Move | null;
  /** The camera without the move, for framing. */
  plain(): THREE.PerspectiveCamera;
};

export function uiHooks(e: {
  camera: THREE.PerspectiveCamera;
  size: () => { w: number; h: number };
  heading: () => number;
  bounds: () => THREE.Box3;
  /** Who has the camera, when it isn't Home. */
  taken: () => 'tour' | 'walk' | null;
  redraw: () => void;
}): UiHooks {
  let at: Move | null = null;
  const still = () => {
    const c = e.camera.clone();
    c.clearViewOffset();
    return c;
  };
  return {
    get heading() { return e.heading(); },
    get moved() { return at; },
    plain: () => (at && !e.taken() ? still() : e.camera),
    homeBox() {
      const { w, h } = e.size(), b = e.bounds();
      if (e.taken() || !w || !h || b.isEmpty()) return null;
      const c = still();
      c.updateMatrixWorld();
      const r: Rect = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
      for (const p of boxCorners(b)) {
        p.project(c);
        if (p.z > 1) return null; // behind the camera: too close to say
        const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h;
        r.l = Math.min(r.l, x); r.r = Math.max(r.r, x); r.t = Math.min(r.t, y); r.b = Math.max(r.b, y);
      }
      return r;
    },
    move(m) {
      const { w, h } = e.size();
      // The tour has an offset of its own; a walk has none.
      if (e.taken() === 'tour' || !w || !h) { at = null; return; }
      at = e.taken() ? null : m;
      if (!at || !m) e.camera.clearViewOffset();
      else {
        // A point p shows at mid + (p - mid) * k + (x, y): the canvas shows this window of the whole picture.
        const x = -((w / 2) * (1 - m.k) + m.x) / m.k, y = -((h / 2) * (1 - m.k) + m.y) / m.k;
        e.camera.setViewOffset(w, h, x, y, w / m.k, h / m.k);
      }
      e.redraw();
    },
  };
}
