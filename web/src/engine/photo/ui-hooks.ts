/**
 * What the interface asks of the engine (docs/LOOK.md "The home makes room"): which way Home's camera first looks, so
 * the light on the buttons comes from the side the sun is on; where the home stands on the screen; and a move of the
 * picture, so the home steps out from under an open panel instead of being covered. All of it is plain projection:
 * nothing in the scene moves, and taps and lamp buttons follow by themselves.
 */
import * as THREE from 'three';
import { boxCorners } from '../camera-fit';
import type { Move, Rect } from '../../lib/make-room';
import type { Sight } from '../../lib/room-sight';

/** How much of a room's walls has to show, m from the floor: its lamps and furniture; the wall tops may slip under the keys. */
const ROOM_TOP = 2.2;

export type UiHooks = {
  /** Home's first camera angle round the upright axis, radians. */
  readonly heading: number;
  /** Where the home stands on the canvas, px, before any move of the picture. Null while the tour or a walk has the camera. */
  homeBox(): Rect | null;
  /** Where a room stands on the canvas once the camera is where it is going, px, before any move of the picture. */
  roomBox(roomId: string): Rect | null;
  /** Where a point of the home (metres) stands on the canvas then, px, before any move of the picture. */
  spot(at: readonly [number, number, number]): { x: number; y: number } | null;
  /** Moves and shrinks the picture (null: as it was). Off while the tour or a walk has the camera. */
  move(m: Move | null): void;
  readonly moved: Move | null;
  /** The way Home's camera sees now, the move included, so a name can stand on the room it names (lib/room-sight.ts). */
  sight(): Sight | null;
  /** How far down the keys at the top of Home reach, px from the canvas's top: the home stands clear of them. */
  bar(px: number): void;
  /** How much the owner's buttons over the shelf of scenes cover, px: the home stands clear of them too. */
  row(px: number): void;
  /** The lamp whose panel is open (a fixture's id): by day its light is drawn stronger, so what the panel does can be seen. */
  lamp(id: string | null): void;
  /** Whether this lamp's own wall is cut away now, and the lamp with it: only its button says where it is. */
  cutAway(id: string): boolean;
  /** The camera flies in or out just now. */
  flying(): boolean;
  /** The camera without the move, for framing. */
  plain(): THREE.PerspectiveCamera;
};

/** A camera in plain numbers: a spot (x, y) px of a w x h canvas looks from `eye` along d + x * dx + y * dy. */
export function sightOf(c: THREE.PerspectiveCamera, w: number, h: number): Sight {
  c.updateMatrixWorld();
  const eye = c.getWorldPosition(new THREE.Vector3()), at = (x: number, y: number) => new THREE.Vector3(x, y, 0.5).unproject(c);
  const o = at(-1, 1), d = o.clone().sub(eye), k = 1 / d.length();
  const v = (p: THREE.Vector3, n: number) => p.multiplyScalar(n).toArray();
  return { eye: eye.toArray(), dx: v(at(1, 1).sub(o), k / w), dy: v(at(-1, -1).sub(o), k / h), d: v(d, k) };
}

export function uiHooks(e: {
  camera: THREE.PerspectiveCamera;
  size: () => { w: number; h: number };
  heading: () => number;
  bounds: () => THREE.Box3;
  room: (id: string) => readonly (readonly [number, number])[] | undefined;
  /** Where the camera is flying to, when it flies; `fov` when its lens changes on the way (out of a walk). */
  goal: () => { pos: THREE.Vector3; target: THREE.Vector3; fov?: number } | null;
  /** Who has the camera, when it isn't Home. */
  taken: () => 'tour' | 'walk' | null;
  redraw: () => void;
  bar?: (px: number) => void;
  row?: (px: number) => void;
  lamp?: (id: string | null) => void;
  /** The walls that are cut now: those on your side, and the one before that lamp (engine/home-cut.ts). */
  low?: () => ReadonlyMap<number, readonly [number, number] | 'all'>;
  /** Whether this lamp's own wall is cut away, and the lamp with it. */
  cutAway?: (id: string) => boolean;
  /** The camera flies in or out just now. */
  flying?: () => boolean;
  /** Takes the still view's tiny moves out of a copy of the camera, so names stand where they stood. */
  steady?: (c: THREE.PerspectiveCamera) => void;
  /** Ends a still view that is half made: it would put the camera's old frame back over the new one. */
  halt?: () => void;
}): UiHooks {
  let at: Move | null = null;
  const still = () => {
    const c = e.camera.clone();
    c.clearViewOffset();
    return c;
  };
  /** A copy of the camera where it is going, or where it stands. */
  const arrived = () => {
    const c = still(), to = e.goal();
    if (to) { c.position.copy(to.pos); c.lookAt(to.target); if (to.fov) { c.fov = to.fov; c.updateProjectionMatrix(); } }
    return c;
  };
  /** The points' box on the canvas seen by `c`; null when one of them is behind it. */
  const boxOf = (pts: THREE.Vector3[], c: THREE.PerspectiveCamera, w: number, h: number): Rect | null => {
    c.updateMatrixWorld();
    const r: Rect = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
    for (const p of pts) {
      p.project(c);
      if (p.z > 1) return null;
      const x = (p.x * 0.5 + 0.5) * w, y = (-p.y * 0.5 + 0.5) * h;
      r.l = Math.min(r.l, x); r.r = Math.max(r.r, x); r.t = Math.min(r.t, y); r.b = Math.max(r.b, y);
    }
    return r;
  };
  return {
    get heading() { return e.heading(); },
    get moved() { return at; },
    bar: (px) => e.bar?.(px),
    row: (px) => e.row?.(px),
    lamp: (id) => e.lamp?.(id),
    cutAway: (id) => e.cutAway?.(id) ?? false,
    flying: () => e.flying?.() ?? false,
    plain: () => (at && !e.taken() ? still() : e.camera),
    sight() {
      const { w, h } = e.size();
      if (e.taken() || !w || !h) return null;
      const c = e.camera.clone();
      e.steady?.(c);
      const low = e.low?.();
      return low?.size ? { ...sightOf(c, w, h), low: [...low] } : sightOf(c, w, h);
    },
    homeBox() {
      const { w, h } = e.size(), b = e.bounds();
      if (e.taken() || !w || !h || b.isEmpty()) return null;
      return boxOf(boxCorners(b), still(), w, h);
    },
    roomBox(id) {
      const { w, h } = e.size(), shape = e.room(id);
      if (e.taken() || !w || !h || !shape?.length) return null;
      return boxOf(shape.flatMap(([x, z]) => [new THREE.Vector3(x, 0, z), new THREE.Vector3(x, ROOM_TOP, z)]), arrived(), w, h);
    },
    spot(at) {
      const { w, h } = e.size();
      const b = e.taken() || !w || !h ? null : boxOf([new THREE.Vector3(...at)], arrived(), w, h);
      return b && { x: b.l, y: b.t };
    },
    move(m) {
      const { w, h } = e.size();
      // The tour has an offset of its own; a walk has none.
      if (e.taken() === 'tour' || !w || !h) { at = null; return; }
      e.halt?.();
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
