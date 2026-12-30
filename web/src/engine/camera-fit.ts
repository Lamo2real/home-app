/**
 * Framing the dollhouse camera (CONTRACT.md §6 Engine API; docs/BUILDING.md "The fly-in"): how far back it stands so
 * the home, or the whole building, is on screen and clear of the bars. Pure given a camera and the canvas size.
 */
import * as THREE from 'three';

/** The dollhouse camera's vertical field of view, degrees. Walking widens it to WALK.fov. */
export const BASE_FOV = 32;
/** The picture starts this far in front of the camera, m; walking has its own (lib/third-person.ts THIRD.near). */
export const NEAR = 0.1;
/**
 * From further off it starts further off too: `away` metres from what the camera looks at. With 10 cm the depth of a wall 60 m
 * away is a step of millimetres, and the tiles on it and the plaster behind them took turns: grey shards on a bathroom's wall.
 */
export const nearFor = (away: number): number => THREE.MathUtils.clamp(away * 0.025, NEAR, 1.5);

/** A camera spot and what it looks at. */
export type CameraView = { pos: THREE.Vector3; target: THREE.Vector3 };

/** A phone held sideways (styles/home.css "a phone held sideways"): one row of keys, scenes by name, the sky at the right. */
const LOW = 500;
/** The buttons' row is kept free only while the home still has this much height, px: a short phone needs it for itself. */
export const HOME_LEAST = 230;

/**
 * Where the home has to fit, in canvas pixels: under the keys at the top and the sky row, above the shelf of scenes,
 * and 24 px in from every edge, so a 48 px lamp button centred on any lamp is whole and tappable (docs/LOOK.md "Home").
 * `bar`: how far down the keys really reach, px, when that is known: on a narrow phone they can take a row more, and an
 * installed app keeps them clear of the camera hole. Below 0: a very small phone held sideways, where the keys stand at
 * both sides (styles/home.css) and the home has the whole height between them, down to one low row of scenes.
 * `row`: the height of the owner's buttons over the shelf of scenes (docs/SHORTCUTS.md), and of a tip over them; 0 where
 * there are none. On a screen too short for both (`HOME_LEAST`) the home keeps its size and the row lies over its foot.
 */
/** The phone's one bar and the space round it, px (styles/home.css .calm-bar). */
const CALM_BAR = 12 + 60 + 8;

export function fitInsets(w: number, h = Infinity, bar = 0, row = 0) {
  if (bar < 0) return { l: 112, r: 124, t: 26, b: 6 + 56 + 8 };
  const m = 24;
  if (h <= LOW && w > h) return { l: m, r: 240 + 16 + m, t: Math.max(8 + 48, bar) + 8 + m, b: 8 + 60 + 8 + row + m };
  // A phone held upright has one row at the top, mostly empty, and one low bar (ui/home/CalmBar.tsx).
  if (w < 480 && h > w) return { l: m, r: m, t: Math.max(12 + 48, bar) + 8 + m, b: CALM_BAR + m };
  const phone = w < 768;
  const top = Math.max(12 + 48 + (phone ? 8 + 60 : 0), bar) + 8 + 48 + 8; // the keys (two rows on a phone) and the sky row
  const bottom = phone ? 12 + 92 + 8 : 16 + 118 + 8; // the shelf of scenes and the space round it
  const spare = Math.max(0, h - (top + m) - (bottom + m) - HOME_LEAST);
  return { l: m, r: m, t: top + m, b: bottom + Math.min(row, spare) + m };
}

/**
 * How the home stands: turned a little, so two walls show, and on an upright phone with its long side running up the
 * screen. The taller the free space there, the straighter it stands and the more it is seen from above, so it fills the
 * height instead of leaving bare wall above and below. `near`: how much nearer than viewFor's first guess it may come.
 */
export function homeStance(size: { x: number; z: number }, w: number, h: number, bar = 0, row = 0) {
  const portrait = w / h < 0.9, ins = fitInsets(w, h, bar, row);
  const tall = portrait ? THREE.MathUtils.clamp(((h - ins.t - ins.b) / Math.max(1, w - ins.l - ins.r) - 0.75) / 0.4, 0, 1) : 0;
  const turn = -0.62 + 0.32 * tall;
  return { portrait, azimuth: portrait === (size.x >= size.z) ? turn + Math.PI / 2 : turn, polar: portrait ? 0.78 - 0.16 * tall : 0.86, near: 1 - 0.4 * tall };
}

/** Free space round the edges of the canvas, px: what fitDistance keeps the points out of. */
export type FitInsets = { l: number; r: number; t: number; b: number };

/** The eight corners of a box. */
export function boxCorners(b: THREE.Box3): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) pts.push(new THREE.Vector3(x, y, z));
  return pts;
}

const fitCam = new THREE.PerspectiveCamera();
const fitV = new THREE.Vector3();

/**
 * The smallest distance (not less than `base`) at which every point projects inside the free area of a `w` x `h`
 * canvas, seen by `camera` (at BASE_FOV, with its view offset) from the given angles round `center`. `insets`: the
 * free area's edges (the Home bars by default; the tour passes its HUD and card, docs/TOUR.md "Phone and computer").
 */
export function fitDistance(
  camera: THREE.PerspectiveCamera, w: number, h: number,
  center: THREE.Vector3, polar: number, azimuth: number, base: number, pts: THREE.Vector3[], insets?: FitInsets,
): number {
  if (!w || !h) return base;
  const ins = insets ?? fitInsets(w, h);
  if (w - ins.l - ins.r < 40 || h - ins.t - ins.b < 40) return base; // too small to fit anything: keep the old framing
  fitCam.copy(camera);
  fitCam.fov = BASE_FOV;
  // Fitting may need to stand further off than the far plane is now (a big building on a narrow phone): never let
  // the far plane say a point does not fit, or the search runs away to tens of kilometres.
  fitCam.far = Math.max(camera.far, 1e6);
  fitCam.updateProjectionMatrix();
  const fits = (d: number) => {
    fitCam.position.setFromSphericalCoords(d, polar, azimuth).add(center);
    fitCam.lookAt(center);
    fitCam.updateMatrixWorld();
    for (const p of pts) {
      fitV.copy(p).project(fitCam);
      if (fitV.z > 1) return false;
      const x = (fitV.x * 0.5 + 0.5) * w, y = (-fitV.y * 0.5 + 0.5) * h;
      if (x < ins.l || x > w - ins.r || y < ins.t || y > h - ins.b) return false;
    }
    return true;
  };
  if (fits(base)) return base;
  let lo = base, hi = base * 1.5;
  for (let i = 0; i < 8 && !fits(hi); i++) { lo = hi; hi *= 1.5; }
  if (!fits(hi)) return hi;
  for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
  return hi;
}

/** How low the camera goes round the building, radians from straight above: on an upright phone a little less, or the roof across the street hides the street. */
export const LOWEST = { wide: 1.22, tall: 1.1 } as const;
/**
 * Outside, how far under the building's middle the camera looks, metres. The whole of it on screen: at its middle. Nearer than
 * that (`fit`, where it just fits the free part of the screen) not all of it can be seen, and what the scene bar would
 * cover is the foot and the pavement it stands on: so it looks lower, all the more the lower the camera itself is.
 * `half`: half the building's height.
 */
export function aimDown(polar: number, dist: number, fit: number, half: number): number {
  const near = THREE.MathUtils.clamp((fit / Math.max(dist, 1) - 1) / 0.3, 0, 1), low = THREE.MathUtils.smoothstep(polar, 0.8, LOWEST.wide);
  return half * near * (0.62 + 0.3 * low);
}

/** How much this is the view from the street, 0..1: from the air you may go as near as you like, down here the houses across the street would stand in the picture. */
export const fromStreet = (polar: number): number => THREE.MathUtils.smoothstep(polar, 1, 1.09);
/** Outside, what the bars leave free: under the keys and over the shelf of scenes, a little in from the sides. */
export function outsideInsets(w: number, h = Infinity, row = 0, bar = 0): FitInsets {
  const ins = fitInsets(w, h, 0, row);
  if (w < 480 && h > w) return { l: 14, r: 14, t: Math.max(ins.t - 10, bar + 8), b: ins.b - 10 };
  return { l: 14, r: 14, t: Math.max(12, ins.t - 72), b: Math.max(12, ins.b - 10) };
}

/** From the air on a computer: room over the roof for the home's own sign; the lower shelf of scenes out here gives back that and more, so the building is as large as it can be whole. */
const SIGN = 40, SHELF = 62;
export function airInsets(w: number, h: number, polar: number, row = 0, bar = 0): FitInsets {
  const ins = outsideInsets(w, h, row, bar), up = w < 768 || h <= LOW ? 0 : 1 - fromStreet(polar);
  return { ...ins, t: ins.t + SIGN * up, b: ins.b - SHELF * up };
}

/** How much nearer than the whole building you ask to be before the camera goes in, as a share of that distance. */
export const HOLD = 0.72;
/**
 * From the air the camera rests a moment where the whole building just fits: a little nearer only cuts its roof off under
 * the keys. Ask for more and it goes in, as near as you like, with no jump. `want`: how far off you ask it to be.
 */
export const holdWhole = (want: number, fit: number): number => Math.max(want, Math.min(want / HOLD, fit));

/**
 * The whole building between the bars from this way: how far off the camera stands, and how far under `center` it looks so
 * that what is free above the roof and before the foot is the same. Null when the screen has no room.
 */
export function fitUpright(
  camera: THREE.PerspectiveCamera, w: number, h: number, center: THREE.Vector3, polar: number, azimuth: number, pts: readonly THREE.Vector3[], ins: FitInsets,
): { dist: number; down: number } | null {
  if (!pts.length || w - ins.l - ins.r < 40 || h - ins.t - ins.b < 40) return null;
  fitCam.copy(camera);
  fitCam.fov = BASE_FOV;
  fitCam.far = 1e6;
  fitCam.updateProjectionMatrix();
  const at = new THREE.Vector3(), middle = (ins.t + h - ins.b) / 2;
  let down = 0;
  const fits = (d: number) => {
    let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
    // A step down moves the picture up by as much, foreshortened: twice is enough to find the middle.
    for (let pass = 0; pass < 4; pass++) {
      at.copy(center).y -= down;
      fitCam.position.setFromSphericalCoords(d, polar, azimuth).add(at);
      fitCam.lookAt(at);
      fitCam.updateMatrixWorld();
      x0 = y0 = Infinity; x1 = y1 = -Infinity;
      for (const p of pts) {
        fitV.copy(p).project(fitCam);
        if (fitV.z > 1) return false;
        const x = (fitV.x * 0.5 + 0.5) * w, y = (-fitV.y * 0.5 + 0.5) * h;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (pass < 3) down += (((y0 + y1) / 2 - middle) * 2 * d * Math.tan((BASE_FOV * Math.PI) / 360)) / (h * Math.max(0.3, Math.sin(polar)));
    }
    return x0 >= ins.l && x1 <= w - ins.r && y0 >= ins.t - 1 && y1 <= h - ins.b + 1;
  };
  let lo = 1, hi = 40;
  for (let i = 0; i < 12; i++) { down = 0; if (fits(hi)) break; lo = hi; hi *= 1.5; }
  for (let i = 0; i < 16; i++) { const mid = (lo + hi) / 2; down = 0; if (fits(mid)) hi = mid; else lo = mid; }
  down = 0;
  return fits(hi) ? { dist: hi, down } : null;
}

/** A first guess at a view of something `span` metres across round `center`, for a screen of this aspect. */
export function viewFor(aspect: number, center: THREE.Vector3, span: number, polar: number, azimuth: number): CameraView {
  const vfov = (BASE_FOV * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(0.3, aspect));
  const fit = Math.min(vfov, hfov);
  const dist = (span * 0.55) / Math.tan(fit / 2) + 1.2;
  const pos = new THREE.Vector3().setFromSphericalCoords(dist, polar, azimuth).add(center);
  return { pos, target: center.clone() };
}

/** A room's bounding box in plan: its middle and its longer side, metres. */
export function roomBox(polygon: readonly (readonly [number, number])[]) {
  const xs = polygon.map((p) => p[0]);
  const zs = polygon.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, span: Math.max(x1 - x0, z1 - z0) };
}

/**
 * Where to look so the points' box on screen sits in the middle of the free area (docs/TOUR.md "Framing"): a room's
 * wall tops lean away from the camera, so its floor's middle is not the middle of what is seen. Slides `center` on the
 * ground (two passes) at distance `dist` from the given angles; the canvas and insets as fitDistance.
 */
export function centreOn(
  camera: THREE.PerspectiveCamera, w: number, h: number,
  center: THREE.Vector3, polar: number, azimuth: number, dist: number, pts: THREE.Vector3[], insets: FitInsets,
): THREE.Vector3 {
  const c = center.clone();
  if (!w || !h || !pts.length || !(dist > 0)) return c;
  fitCam.copy(camera);
  fitCam.fov = BASE_FOV;
  // Fitting may need to stand further off than the far plane is now (a big building on a narrow phone): never let
  // the far plane say a point does not fit, or the search runs away to tens of kilometres.
  fitCam.far = Math.max(camera.far, 1e6);
  fitCam.updateProjectionMatrix();
  const ppm = h / (2 * dist * Math.tan((BASE_FOV * Math.PI) / 360));
  const right = new THREE.Vector3(Math.cos(azimuth), 0, -Math.sin(azimuth));
  // The way the camera looks, along the ground (from the camera toward the target).
  const ahead = new THREE.Vector3(-Math.sin(azimuth), 0, -Math.cos(azimuth));
  const down = Math.max(0.2, Math.cos(polar));
  const fx = (insets.l + w - insets.r) / 2, fy = (insets.t + h - insets.b) / 2;
  for (let pass = 0; pass < 2; pass++) {
    fitCam.position.setFromSphericalCoords(dist, polar, azimuth).add(c);
    fitCam.lookAt(c);
    fitCam.updateMatrixWorld();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) {
      fitV.copy(p).project(fitCam);
      const x = (fitV.x * 0.5 + 0.5) * w, y = (-fitV.y * 0.5 + 0.5) * h;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const dx = (x0 + x1) / 2 - fx, dy = (y0 + y1) / 2 - fy;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return center.clone();
    // Right on screen is `right` on the ground; up on screen is `ahead`, foreshortened by how steeply it looks down.
    c.addScaledVector(right, dx / ppm).addScaledVector(ahead, -dy / (ppm * down));
  }
  return c;
}

/**
 * The home in the free part of the screen: where to look and from how far. Round its own middle when that fits; where
 * the bars take more on one side than the other (a short or a sideways phone), in the middle of what they leave, as
 * soon as it can stand nearer, so bigger, that way.
 */
export function fitHome(
  camera: THREE.PerspectiveCamera, w: number, h: number,
  center: THREE.Vector3, polar: number, azimuth: number, base: number, pts: THREE.Vector3[], bar = 0, row = 0,
): { center: THREE.Vector3; dist: number } {
  const ins = fitInsets(w, h, bar, row), dist = fitDistance(camera, w, h, center, polar, azimuth, base, pts, ins);
  if (dist <= base || w - ins.l - ins.r < 40 || h - ins.t - ins.b < 40) return { center, dist };
  if (h / 2 <= ins.t || h / 2 >= h - ins.b) {
    // The middle of the canvas is under a bar (the smallest phone, its keys on three rows): looking at the home's middle it
    // fits nowhere, and `dist` is hundreds of metres. So the nearest distance at which it fits in the middle of what is free.
    const at = (far: number) => centreOn(camera, w, h, center, polar, azimuth, far, pts, ins);
    let lo = base, hi = dist;
    for (let i = 0; i < 24; i++) { const far = (lo + hi) / 2; if (fitDistance(camera, w, h, at(far), polar, azimuth, far, pts, ins) === far) hi = far; else lo = far; }
    return { center: at(hi), dist: hi };
  }
  let c = center, d = dist;
  // Nearer changes how the walls lean, so the middle is found again from there.
  for (let i = 0; i < 3; i++) { c = centreOn(camera, w, h, c, polar, azimuth, d, pts, ins); d = fitDistance(camera, w, h, c, polar, azimuth, base, pts, ins); }
  return d < dist * 0.97 ? { center: c, dist: d } : { center, dist };
}
