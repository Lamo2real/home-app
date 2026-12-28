/**
 * Every kind of furniture, drawn (docs/MATERIALS.md "Furniture"): the real model where one is here and fits the
 * owner's size, else a piece made by code out of the shared materials. What only makes a room look lived in (books on
 * a table, a kettle, a tap) is marked as dressing: it is never picked, never in the way, and never counts in a size.
 *
 * A piece's back is at -z and its front at +z, its foot at y = 0; a TV hangs round its middle, and a bed's head is at +z.
 */
import * as THREE from 'three';
import type { Furniture } from '../../../../shared/contract';
import { M, RUG, TRIM } from '../materials/palette';
import { drawsPlain } from '../light/no-card';
import { Kit, block, bothSides, dressing, finite, mesh, roundBox, seeded } from '../materials/shapes';
import { inMetres } from '../materials/uv';
import type { Around } from './context';
import { mirrorMesh, screenGlass } from './mirror';
import { fitTo, haveModel, modelMeshes, type PieceId } from './models';

type Make = (k: Kit, w: number, h: number, d: number, a: Around, rnd: () => number, dress: Dress) => void;

/** What stands on a piece: code-made things in `kit`, models by name. */
class Dress {
  readonly kit = new Kit();
  readonly models: THREE.Object3D[] = [];
  /** Models that are part of the piece itself: a table's chairs. */
  readonly solid: THREE.Object3D[] = [];
  constructor(private readonly lamps: readonly [number, number][]) {}
  /** Whether a place on top is free of lamps. */
  free(x: number, z: number, r = 0.14) {
    return this.lamps.every(([lx, lz]) => Math.hypot(lx - x, lz - z) > r + 0.1);
  }
  /** A model standing at a place, if it is here and nothing else stands there. */
  put(id: PieceId, x: number, y: number, z: number, turn = 0, scale = 1, r = 0.12): boolean {
    if (!this.free(x, z, r)) return false;
    const g = modelMeshes(id, [scale, scale, scale]);
    if (!g) return false;
    g.position.set(x, y, z);
    g.rotation.y = turn;
    this.models.push(g);
    return true;
  }
}

const BOOKS = ['#8b4a36', '#3f5a6b', '#c2a477', '#5b6b4a', '#d9cfbf', '#6e3b3b', '#2f3b46', '#e6dfd2', '#a9674a', '#7c8a83', '#c9b79c', '#4a4440'];
const PAPER = '#e4dcc9';

/** A book standing (or, turned, lying): its spine to the front, its pages on top. `lean`: how far it tips, radians. */
function book(k: Kit, w: number, h: number, d: number, x: number, y: number, z: number, colour: string, lean = 0, flat = 0) {
  const g = new THREE.BoxGeometry(w, h, d), c = new Float32Array(72), spine = new THREE.Color(colour), page = new THREE.Color(PAPER);
  for (let i = 0; i < 24; i++) { const from = i >= 8 && i < 16 || i >= 20 ? page : spine; c[i * 3] = from.r; c[i * 3 + 1] = from.g; c[i * 3 + 2] = from.b; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  const lay = (s: THREE.BufferGeometry, c?: string) => {
    if (flat) s.rotateZ(Math.PI / 2).rotateY(flat).translate(x, y + w / 2, z);
    else s.translate(w / 2, h / 2, 0).rotateZ(lean).translate(x - w / 2, y, z);
    k.add(M.small, s, c);
  };
  lay(g);
  // Its title: a label on the spine, or two fine lines round it, by what the book is.
  const kind = Math.round(w * 4e4 + h * 1e4) % 5, light = spine.getHSL({ h: 0, s: 0, l: 0 }).l > 0.35, mark = (bw: number, bh: number, at: number, c: string) => lay(new THREE.PlaneGeometry(bw, bh).translate(0, at * h, d / 2 + 0.0007), c);
  if (w < 0.017 || kind === 4) return;
  if (kind < 2) mark(w * 0.7, h * 0.24, 0.16, light ? '#7d4f3b' : '#ddd2b8');
  else for (const at of [0.36, kind === 2 ? 0.3 : -0.38]) mark(w, 0.0032, at, light ? '#6a5a48' : '#c8a868');
}

/** A few books lying on each other. */
function stack(k: Kit, x: number, y: number, z: number, rnd: () => number, n = 3) {
  let at = y;
  for (let i = 0; i < n; i++) {
    const thick = 0.02 + rnd() * 0.018;
    book(k, thick, 0.25 - i * 0.02, 0.17, x, at, z, BOOKS[Math.floor(rnd() * BOOKS.length)]!, 0, 0.2 - rnd() * 0.45 || 0.1);
    at += thick;
  }
  return at;
}

const mug = (k: Kit, x: number, y: number, z: number, colour: string) => k.turned(M.small, [[0.001, 0.004], [0.034, 0], [0.038, 0.09], [0.034, 0.09], [0.031, 0.012], [0.001, 0.01]], x, y, z, 16, colour);
const jar = (k: Kit, x: number, y: number, z: number, r: number, h: number, colour: string) =>
  k.turned(M.small, [[0.001, 0], [r, 0], [r, h * 0.82], [r * 0.9, h * 0.86], [r * 0.9, h], [0.001, h]], x, y, z, 16, colour);

/** Four legs. `splay`: how far each foot stands out from under the top. */
function legs(piece: Kit, mat: THREE.Material, w: number, d: number, h: number, inset: number, r: number, splay = 0) {
  const k = piece.detail;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (w / 2 - inset), z = sz * (d / 2 - inset);
    if (!splay) k.post(mat, r * 0.8, h, x, 0, z, r, 12);
    else k.add(mat, new THREE.CylinderGeometry(r, r * 0.72, h, 12).applyMatrix4(new THREE.Matrix4().makeShear(0, 0, (-sx * splay) / h, (-sz * splay) / h, 0, 0)).translate(x, h / 2, z));
  }
}

/**
 * Fronts of a row of doors or drawers: each its own thin board, a dark gap round it, a handle. `rows`: heights of the
 * drawers from the top (none: one door).
 */
function fronts(piece: Kit, x0: number, x1: number, y0: number, y1: number, z: number, colour: string, how: { wide?: number; rows?: number[]; handle?: 'bar' | 'knob' | 'none'; frame?: boolean; mat?: THREE.Material } = {}) {
  const k = piece.detail, n = Math.max(1, Math.round((x1 - x0) / (how.wide ?? 0.6))), w = (x1 - x0) / n, gap = 0.003, thick = 0.018;
  for (let i = 0; i < n; i++) {
    const cx = x0 + w * (i + 0.5);
    const rows = how.rows ?? [1];
    let top = y1;
    for (const share of rows) {
      const h = (y1 - y0) * share, cy = top - h / 2;
      top -= h;
      k.box(how.mat ?? M.trim, w - gap * 2, h - gap * 2, thick, cx, cy - h / 2 + gap, z + thick / 2, 0.0025, colour);
      if (how.frame && w > 0.2 && h > 0.3) {
        // A frame round a door's middle, as painted doors have.
        const e = 0.065, t = 0.007, fz = z + thick + t / 2;
        for (const s of [-1, 1]) {
          k.box(M.trim, e, h - gap * 2, t, cx + s * (w / 2 - gap - e / 2), cy - h / 2 + gap, fz, 0.002, colour);
          k.box(M.trim, w - gap * 2 - e * 2, e, t, cx, cy + s * (h / 2 - gap - e / 2) - e / 2, fz, 0.002, colour);
        }
      }
      if (how.handle === 'none') continue;
      const out = z + thick + (how.frame ? 0.007 : 0);
      if (how.handle === 'knob') k.box(M.metal, 0.024, 0.024, 0.024, cx + (n > 1 ? (i % 2 ? -1 : 1) * (w / 2 - 0.05) : w / 2 - 0.05), cy - 0.012, out + 0.012, 0.008);
      else if (how.rows) k.box(M.metal, Math.min(0.22, w * 0.45), 0.012, 0.026, cx, cy + h / 2 - 0.05, out + 0.013, 0.004);
      else k.box(M.metal, 0.012, Math.min(0.2, h * 0.4), 0.026, cx + (n > 1 ? (i % 2 ? -1 : 1) : 1) * (w / 2 - 0.045), y1 - y0 > 1.2 ? 1.0 - 0.08 : cy + h / 2 - 0.05 - Math.min(0.2, h * 0.4), out + 0.013, 0.004);
    }
  }
}

/** Kitchen fronts: a soft grey-green below the worktop, white above it; `GAP` is what shows between them. */
const BASE = '#a9ada0', GAP = '#57534c';
const FRONT = '#e9e4da', CABINET = '#d6cdbf';

/** How deep a kitchen sink is, metres, and how round its corners are. */
const BOWL = 0.17;
/**
 * A steel sink with its tap, let into a worktop at height `y`: a rim lying on the stone, then one skin of steel down its walls,
 * round into its floor and to the drain. Less light gets down there: that is on its corners. `tap`: the tap stands no nearer to
 * the wall than this. `shallow`: no hole is sawn for it (a machine without a graphics card, a very small worktop).
 */
function basin(solid: Kit, x: number, y: number, z: number, w: number, d: number, dress: Dress, tap = -Infinity, shallow = false) {
  if (shallow) {
    solid.box(M.chrome, w, 0.006, d, x, y - 0.002, z, 0.002);
    dress.kit.box(M.small, w - 0.05, 0.003, d - 0.05, x, y + 0.0035, z, 0.001, '#6d7072');
  } else {
    // In from the size, height over the worktop, how round (metres), how light.
    const R = 0.055, rings: [inside: number, up: number, round: number, light: number][] = [[0, 0, 0.03, 0.7], [0.0004, 0.0022, 0.03, 1], [0.002, 0.003, 0.03, 1], [0.016, 0.003, R, 1], [0.0185, 0.0018, R, 0.98], [0.02, -0.003, R, 0.9]];
    for (const q of [0.15, 0.35, 0.6, 0.8]) rings.push([0.02 + 0.008 * q, -BOWL * q, R, 0.88 - 0.34 * q]);
    for (let i = 1; i <= 5; i++) { const a = (i / 5) * Math.PI / 2, bend = BOWL * 0.2; rings.push([0.028 + bend * (1 - Math.cos(a)), -BOWL + bend * (1 - Math.sin(a)), R, 0.54 - 0.1 * Math.sin(a)]); }
    rings.push([Math.min(w, d) * 0.3, -BOWL - 0.003, 0.05, 0.56], [Math.min(w, d) / 2 - 0.046, -BOWL - 0.006, 0.045, 0.5]);
    const PER = 6, N = PER * 4 + 4, pos: number[] = [], col: number[] = [], index: number[] = [], own = new THREE.Color('#c3c6c8');
    rings.forEach(([inside, up, round, light], j) => {
      const hw = w / 2 - inside, hd = d / 2 - inside, r = Math.min(round, hw, hd);
      for (let i = 0; i < N; i++) {
        const corner = Math.floor(i / (PER + 1)), a = (corner + (i % (PER + 1)) / PER) * Math.PI / 2, sx = corner === 0 || corner === 3 ? 1 : -1, sz = corner < 2 ? 1 : -1;
        pos.push(x + sx * (hw - r) + r * Math.cos(a), y + up, z + sz * (hd - r) + r * Math.sin(a));
        col.push(own.r * light, own.g * light, own.b * light);
        if (j) { const p = j * N + i, q = j * N + ((i + 1) % N); index.push(p - N, p, q, p - N, q, q - N); }
      }
    });
    // Its floor, shut at the drain.
    const last = (rings.length - 1) * N;
    for (let i = 1; i < N - 1; i++) index.push(last, last + i + 1, last + i);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3)).setIndex(index);
    g.computeVertexNormals();
    solid.add(M.steel, g);
    // The strainer: a ring, a dark well and its basket.
    dress.kit.post(M.chrome, 0.043, 0.003, x, y - BOWL - 0.005, z, 0.04, 28);
    dress.kit.post(M.small, 0.031, 0.0012, x, y - BOWL - 0.0018, z, 0.031, 24, '#2b2c2d');
    dress.kit.post(M.chrome, 0.012, 0.007, x, y - BOWL - 0.0015, z, 0.009, 16);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; dress.kit.bar(M.chrome, [x + 0.011 * Math.cos(a), y - BOWL + 0.0005, z + 0.011 * Math.sin(a)], [x + 0.031 * Math.cos(a), y - BOWL + 0.0005, z + 0.031 * Math.sin(a)], 0.0022, 6); }
  }
  const tz = Math.max(z - d / 2 - 0.035, tap);
  dress.kit.post(M.chrome, 0.027, 0.006, x, y, tz, 0.026, 24);
  dress.kit.post(M.chrome, 0.021, 0.075, x, y, tz, 0.0195, 24);
  dress.kit.pipe(M.chrome, [[x, y + 0.06, tz], [x, y + 0.2, tz], [x, y + 0.3, tz + 0.03], [x, y + 0.31, tz + 0.1], [x, y + 0.27, tz + 0.17], [x, y + 0.22, tz + 0.18]], 0.0115, 16);
  // Its mouth, and the lever on its side.
  dress.kit.bar(M.chrome, [x, y + 0.225, tz + 0.179], [x, y + 0.198, tz + 0.181], 0.0135, 16);
  dress.kit.bar(M.chrome, [x + 0.016, y + 0.05, tz], [x + 0.034, y + 0.05, tz], 0.013, 16);
  dress.kit.bar(M.chrome, [x + 0.03, y + 0.052, tz], [x + 0.088, y + 0.082, tz + 0.012], 0.005, 10);
}

/** A worktop with its sink's hole sawn out of it, its edges just taken off. `hole`: middle and size. */
function sawnTop(w: number, t: number, d: number, y: number, [hx, hz, hw, hd]: readonly [number, number, number, number]): THREE.BufferGeometry {
  const e = 0.003, s = new THREE.Shape(), rect = (p: THREE.Path, x: number, z: number, a: number, b: number) => p.moveTo(x - a, z - b).lineTo(x + a, z - b).lineTo(x + a, z + b).lineTo(x - a, z + b).lineTo(x - a, z - b);
  rect(s, 0, 0, w / 2 - e, d / 2 - e);
  const hole = new THREE.Path();
  rect(hole, hx, -hz, hw / 2 + e, hd / 2 + e);
  s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: t - 2 * e, bevelEnabled: true, bevelThickness: e, bevelSize: e, bevelSegments: 1, curveSegments: 1 });
  return g.rotateX(-Math.PI / 2).translate(0, y + e, 0);
}

/** A fridge opens beside the worktop: a round steel bar on each of its two doors, on two feet, and its maker's plate. `z`: its doors. */
function fridgeHandles(k: Kit, w: number, h: number, z: number, out: number) {
  const x = w / 2 - 0.055, split = h * 0.36;
  for (const [a, b] of [[split - 0.05 - Math.min(0.34, split * 0.5), split - 0.05], [split + 0.05, split + 0.05 + Math.min(0.62, h * 0.32)]] as const) {
    k.bar(M.steel, [x, a, z + out], [x, b, z + out], 0.0085, 14);
    for (const y of [a + 0.035, b - 0.035]) k.bar(M.steel, [x, y, z - 0.002], [x, y, z + out], 0.006, 10);
  }
  k.box(M.steel, 0.07, 0.012, 0.002, -w / 2 + 0.085, h - 0.09, z + 0.0006, 0.0006);
}

const FURNITURE: Record<string, Make> = {
  rug: (k, w, _h, d) => {
    k.box(M.rug, w, 0.012, d, 0, 0, 0, 0.004).noShadow(M.rug);
    // A pale band woven in a hand's width from the edge: the same wool, lighter on its corners.
    const e = Math.min(0.09, w * 0.08, d * 0.08), t = Math.min(0.03, w * 0.03), pale = new THREE.Color('#e6dfd3'), wool = new THREE.Color(RUG);
    const band = (bw: number, bd: number, x: number, z: number) => {
      const g = roundBox(bw, 0.002, bd, 0).translate(x, 0.0125, z), c = new Float32Array(g.getAttribute('position').count * 3);
      for (let i = 0; i < c.length; i += 3) { c[i] = pale.r / wool.r; c[i + 1] = pale.g / wool.g; c[i + 2] = pale.b / wool.b; }
      k.add(M.rug, g.setAttribute('color', new THREE.BufferAttribute(c, 3)));
    };
    if (Math.min(w, d) > 0.6) for (const s of [-1, 1]) {
      band(w - e * 2, t, 0, s * (d / 2 - e));
      band(t, d - e * 2 - t, s * (w / 2 - e), 0);
    }
  },
  sofa: (k, w, h, d) => {
    k.box(M.fabric, w, 0.3, d, 0, 0.1, 0, 0.04, undefined, 2);
    k.box(M.fabric, w, h - 0.1, 0.2, 0, 0.1, -d / 2 + 0.1, 0.07, undefined, 3);
    for (const s of [-1, 1]) k.box(M.fabric, 0.18, 0.5, d, s * (w / 2 - 0.09), 0.1, 0, 0.06, undefined, 3);
    const n = w > 1.9 ? 3 : 2, cw = (w - 0.36) / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 0.18 + cw * (i + 0.5);
      k.box(M.fabric, cw - 0.01, 0.15, d - 0.22, x, 0.38, 0.1, 0.055, undefined, 3);
      k.add(M.fabric, roundBox(cw - 0.03, 0.36, 0.16, 0.07, 3).rotateX(-0.16).translate(x, 0.66, -d / 2 + 0.27));
    }
    legs(k, M.woodDark, w, d, 0.1, 0.09, 0.02);
  },
  armchair: (k, w, h, d) => {
    k.box(M.fabricWarm, w, 0.26, d, 0, 0.14, 0, 0.05, undefined, 2);
    k.box(M.fabricWarm, w, h - 0.14, 0.18, 0, 0.14, -d / 2 + 0.09, 0.07, undefined, 3);
    for (const s of [-1, 1]) k.box(M.fabricWarm, 0.14, 0.46, d, s * (w / 2 - 0.07), 0.14, 0, 0.055, undefined, 3);
    k.box(M.fabricWarm, w - 0.3, 0.14, d - 0.2, 0, 0.36, 0.09, 0.055, undefined, 3);
    legs(k, M.woodDark, w, d, 0.15, 0.08, 0.02);
  },
  coffee_table: (k, w, h, d, _a, rnd, dress) => {
    k.box(M.woodLight, w, 0.032, d, 0, h - 0.032, 0, 0.012, undefined, 2);
    if (h > 0.25) k.box(M.woodLight, w - 0.14, 0.016, d - 0.14, 0, 0.13, 0, 0.004);
    legs(k, M.woodLight, w, d, h - 0.03, 0.05, 0.018, 0.02);
    onTable(dress, w, h, d, rnd);
  },
  dining_table: (k, w, h, d, a, _rnd, dress) => {
    k.box(M.woodLight, w, 0.034, d, 0, h - 0.034, 0, 0.012, undefined, 2);
    const apron = 0.07;
    if (h > 0.4) for (const s of [-1, 1]) {
      k.detail.box(M.woodLight, w - 0.24, apron, 0.02, 0, h - 0.034 - apron, s * (d / 2 - 0.09), 0.003);
      k.detail.box(M.woodLight, 0.02, apron, d - 0.2, s * (w / 2 - 0.11), h - 0.034 - apron, 0, 0.003);
    }
    legs(k, M.woodLight, w, d, h - 0.03, 0.09, 0.032, 0.035);
    dress.put('bowl', w > 1.2 ? -w * 0.12 : 0, h, 0, 0.4, 1.15, 0.16);
    if (a.ownChairs === false) return;
    const chairs = Math.max(2, Math.round(w / 0.6)), fit = fitTo('chair', 0.44, 0.86, 0.48);
    for (let i = 0; i < chairs; i++) for (const s of [-1, 1]) {
      if (a.chairsOff?.includes(i * 2 + (s > 0 ? 1 : 0))) continue;
      const x = -w / 2 + (w / chairs) * (i + 0.5), z = s * (d / 2 + 0.22), model = fit && haveModel('chair') ? modelMeshes('chair', fit) : null;
      if (model) { model.position.set(x, 0, z); model.rotation.y = s > 0 ? Math.PI : 0; dress.solid.push(model); }
      else chair(k, 0.44, 0.82, 0.46, x, z, s > 0 ? -1 : 1);
    }
  },
  chair: (k, w, h, d, a, _r, dress) => {
    if (a.atDesk) { deskChair(k, w, h, d); return; }
    // Its own legs are four pieces: the tour's outlines leave each out by its size.
    const legs = new Kit();
    chair(k, w, h, d, 0, 0, 1, (leg) => { leg(legs); dress.solid.push(...legs.build().children); });
  },
  tv_console: (k, w, h, d, a, rnd, dress) => {
    const foot = Math.min(0.1, h * 0.25);
    k.box(M.woodLight, w, 0.022, d, 0, h - 0.022, 0, 0.004);
    k.box(M.woodLight, w, 0.02, d - 0.01, 0, foot, 0, 0.003);
    for (const s of [-1, 1]) k.box(M.woodLight, 0.022, h - foot - 0.022, d - 0.004, s * (w / 2 - 0.011), foot, 0, 0.003);
    k.box(M.woodLight, w - 0.05, h - foot - 0.05, d - 0.05, 0, foot + 0.02, -0.02, 0);
    const n = Math.max(2, Math.round(w / 0.62)), cw = (w - 0.05) / n;
    for (let i = 0; i < n; i++) k.box(M.woodLight, cw - 0.006, h - foot - 0.05, 0.016, -w / 2 + 0.025 + cw * (i + 0.5), foot + 0.024, d / 2 - 0.016, 0.002);
    legs(k, M.metal, w, d, foot, 0.08, 0.012);
    onConsole(dress, w, h, d, a, rnd);
  },
  tv: (k, w, h, d, a, _r, dress) => {
    // Its glass lies in a thin frame, a little in front of it.
    const thick = Math.max(0.012, d * 0.45), out = drawsPlain() ? 0 : 0.0012;
    k.box(M.screen, w, h, thick - out, 0, -h / 2, d / 2 - out - (thick - out) / 2, 0.004);
    if (out) dress.models.push(screenGlass(w - 0.014, h - 0.014, a.before ?? null).translateZ(d / 2));
    k.box(M.screen, w * 0.62, h * 0.6, d * 0.6, 0, -h * 0.34, -d / 2 + d * 0.3, 0.004);
    if (!a.foot) return;
    dress.kit.box(M.metal, 0.07, a.foot, 0.024, 0, -a.foot, -d / 2 + 0.012, 0.004);
    dress.kit.box(M.metal, Math.min(0.5, w * 0.4), 0.012, 0.24, 0, -a.foot, -d / 2 + 0.125, 0.005);
  },
  bookshelf: (k, w, h, d, _a, rnd, dress) => bookshelf(k, w, h, d, rnd, dress),
  plant: (k, w, h, _d, _a, rnd) => {
    k.turned(M.pot, [[0.001, 0], [w * 0.24, 0], [w * 0.31, h * 0.27], [w * 0.28, h * 0.27], [w * 0.27, h * 0.24], [0.001, h * 0.24]], 0, 0, 0, 28);
    for (let i = 0; i < 9; i++) {
      const r = w * (0.18 + rnd() * 0.16), a = rnd() * Math.PI * 2;
      const leaf = new THREE.IcosahedronGeometry(r, 1);
      leaf.scale(1, 1.25, 1).translate(Math.cos(a) * w * 0.18, h * (0.45 + rnd() * 0.5), Math.sin(a) * w * 0.18);
      k.add(rnd() > 0.5 ? M.leaf : M.leafDark, leaf);
    }
  },
  counter: (k, w, h, d, a, rnd, dress) => counter(k, w, h, d, a, rnd, dress),
  island: (k, w, h, d, _a, rnd, dress) => {
    k.box(M.woodLight, w - 0.1, h - 0.03 - 0.09, d - 0.14, 0, 0.09, 0, 0.003);
    k.box(M.woodLight, w - 0.16, 0.09, d - 0.22, 0, 0, 0, 0.002, '#2a2726');
    for (const s of [-1, 1]) k.box(M.woodLight, 0.024, h - 0.03, d - 0.06, s * (w / 2 - 0.045), 0, 0, 0.003);
    k.box(M.counterTop, w, 0.03, d, 0, h - 0.03, 0, 0.005);
    if (!dress.put('bowl', w * 0.18, h, 0, 0.7, 1.05, 0.16)) stack(dress.kit, w * 0.18, h, 0, rnd, 2);
    dress.kit.add(M.woodLight, roundBox(0.34, 0.018, 0.22, 0.006).rotateY(0.25).translate(-w * 0.22, h + 0.009, -0.03));
  },
  fridge: (k, w, h, d) => {
    // Its handles reach the size; the doors stand a little behind them, on a dark rubber seal.
    const out = Math.min(0.034, d * 0.1), thick = Math.min(0.05, d * 0.12), z = d / 2 - out - thick / 2, split = h * 0.36, foot = Math.min(0.05, h * 0.03);
    k.box(M.appliance, w, h, d - out - thick - 0.006, 0, 0, -(out + thick + 0.006) / 2, 0.008, undefined, 2);
    k.box(M.trim, w - 0.024, h - foot - 0.02, 0.012, 0, foot + 0.01, d / 2 - out - thick - 0.004, 0, '#4d4c4a');
    k.box(M.trim, w - 0.03, foot - 0.008, 0.02, 0, 0.004, d / 2 - out - thick - 0.012, 0.002, '#77756f');
    for (const [y0, y1] of [[foot, split - 0.004], [split + 0.004, h]] as const) k.box(M.appliance, w, y1 - y0, thick, 0, y0, z, 0.009, undefined, 3);
    if (w < 0.35 || h < 1) return;
    fridgeHandles(k, w, h, d / 2 - out, out - 0.009);
  },
  bench: (k, w, h, d, _a, _rnd, dress) => {
    k.box(M.woodLight, w, 0.034, d, 0, h - 0.034, 0, 0.01, undefined, 2);
    if (h > 0.3) k.box(M.woodLight, w - 0.12, 0.014, d - 0.1, 0, h * 0.32, 0, 0.003);
    for (const s of [-1, 1]) {
      for (const z of [-1, 1]) k.detail.box(M.metal, 0.02, h - 0.034, 0.02, s * (w / 2 - 0.05), 0, z * (d / 2 - 0.04), 0.003);
      k.detail.box(M.metal, 0.02, 0.02, d - 0.1, s * (w / 2 - 0.05), h * 0.3, 0, 0.003);
    }
    // A cushion at one end, shoes on the slats below.
    dress.kit.box(M.fabricWarm, Math.min(0.44, w * 0.4), 0.06, d - 0.03, -w / 2 + Math.min(0.26, w * 0.24), h, 0, 0.025, undefined, 2);
    if (h > 0.3 && w > 0.7) for (const [x, colour, sole] of [[-0.3, '#2f3337', '#e8e4da'], [0.02, '#dcd6ca', '#f2efe8'], [0.32, '#6b4630', '#2a211b']] as const) for (const s of [-1, 1]) shoe(dress.kit, x * w + s * 0.052, h * 0.32 + 0.014, 0, colour, sole);
  },
  bed: (k, w, h, d) => {
    k.box(M.woodLight, w + 0.06, 0.2, d + 0.02, 0, 0.1, 0, 0.012, undefined, 2);
    legs(k, M.woodDark, w, d, 0.1, 0.08, 0.025);
    k.box(M.fabric, w + 0.08, 1.02, 0.08, 0, 0, d / 2 + 0.02, 0.03, undefined, 3);
    k.box(M.linen, w - 0.02, 0.2, d - 0.06, 0, 0.3, 0.01, 0.06, undefined, 3);
    for (const s of [-1, 1]) k.add(M.linen, roundBox(w / 2 - 0.12, 0.12, 0.4, 0.055, 3).rotateX(-0.1).translate(s * (w / 4), h - 0.045, d / 2 - 0.28));
    k.box(M.fabricLight, w + 0.05, 0.1, d * 0.66, 0, h - 0.1, -d * 0.16, 0.045, undefined, 3);
  },
  nightstand: (k, w, h, d, _a, rnd, dress) => {
    const foot = Math.min(0.12, h * 0.25);
    k.box(M.woodLight, w, h - foot, d - 0.02, 0, foot, -0.01, 0.005);
    fronts(k, -w / 2 + 0.012, w / 2 - 0.012, foot + 0.012, h - 0.02, d / 2 - 0.02, FRONT, { wide: 9, rows: [0.5, 0.5] });
    legs(k, M.woodLight, w, d, foot, 0.05, 0.016, 0.015);
    bedside(dress, w, h, d, rnd);
  },
  wardrobe: (k, w, h, d) => {
    // Oak doors in an oak case, on a dark foot set back.
    k.box(M.woodLight, w, h - 0.06, d - 0.022, 0, 0.06, -0.011, 0.002);
    k.box(M.trim, w - 0.04, 0.06, d - 0.06, 0, 0, -0.01, 0, TRIM.black);
    fronts(k, -w / 2 + 0.004, w / 2 - 0.004, 0.064, h - 0.022, d / 2 - 0.022, '#ffffff', { wide: 0.5, mat: M.woodLight });
    k.box(M.woodLight, w, 0.02, d, 0, h - 0.02, 0, 0.002);
  },
  desk: (k, w, h, d, _a, _rnd, dress) => desk(k, w, h, d, dress),
  bathtub: (k, w, h, d, _a, _rnd, dress) => bathtub(k, dress.kit, w, h, d),
  sink: (k, w, h, d, _a, _rnd, dress) => {
    const top = Math.min(0.12, h * 0.2);
    k.box(M.woodLight, w - 0.02, Math.max(h - top - 0.1, 0.05), d - 0.03, 0, Math.min(0.1, h * 0.3), -0.01, 0.004);
    k.box(M.ceramic, w, top, d, 0, h - top, 0, 0.02, undefined, 3);
    dress.kit.pipe(M.chrome, [[0, h, -d / 2 + 0.06], [0, h + 0.1, -d / 2 + 0.06], [0, h + 0.12, -d / 2 + 0.12], [0, h + 0.09, -d / 2 + 0.17]], 0.011, 10);
  },
  toilet: (k, w, h, d) => {
    k.box(M.ceramic, w * 0.8, h, d * 0.7, 0, 0, 0.05, 0.08, undefined, 3);
    k.box(M.ceramic, w, 0.3, 0.16, 0, h - 0.05, -d / 2 + 0.08, 0.03, undefined, 3);
  },
  // Wall-hung: the back (-z) is against the wall, the glass faces +z.
  mirror: (k, w, h, d, _a, _r, dress) => {
    k.box(M.metal, w, h, d, 0, 0, 0, 0.003);
    const glass = mirrorMesh(w - 0.03, h - 0.03);
    glass.position.set(0, h / 2, d / 2 + 0.003);
    dress.models.push(glass);
  },
  // Like a wardrobe, but low: doors under a top that overhangs a little.
  cabinet: (k, w, h, d, a, rnd, dress) => {
    const top = Math.min(0.026, h * 0.1), foot = Math.min(0.08, h * 0.12);
    k.box(M.trim, w, Math.max(h - top - foot, 0.004), Math.max(d - 0.02, 0.004), 0, foot, -0.01, 0.003, CABINET);
    if (foot > 0.02) k.box(M.trim, Math.max(w - 0.05, 0.004), foot, Math.max(d - 0.06, 0.004), 0, 0, -0.02, 0, '#8d8579');
    if (h > 0.2 && w > 0.2) fronts(k, -w / 2 + 0.004, w / 2 - 0.004, foot + 0.004, h - top - 0.004, d / 2 - 0.02, CABINET, { wide: 0.5, frame: true, handle: 'knob' });
    k.box(M.woodLight, w + 0.02, top, d, 0, h - top, 0, 0.004);
    onConsole(dress, w, h, d, a, rnd);
  },
  // One stone slab: a wall shelf, or a stone top on a low cabinet.
  shelf: (k, w, h, d) => { k.box(M.counterTop, w, h, d, 0, 0, 0, 0.004); },
  // The round door faces +z, the control strip runs along the top front.
  washing_machine: (k, w, h, d) => {
    k.box(M.appliance, w, h, d, 0, 0, 0, 0.012, undefined, 2);
    const r = Math.max(Math.min(w, h) * 0.3, 0.01), cy = h * 0.45;
    k.add(M.basin, new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.012, 28).rotateX(Math.PI / 2).translate(0, cy, d / 2 + 0.004));
    k.add(M.metal, new THREE.TorusGeometry(r * 0.88, Math.min(0.014, r * 0.3), 8, 32).translate(0, cy, d / 2 + 0.003));
    k.box(M.metal, Math.max(w - 0.06, 0.004), Math.min(0.07, h * 0.1), 0.006, 0, h - Math.min(0.08, h * 0.1) - 0.015, d / 2 + 0.002, 0.001).noShadow(M.metal, M.basin);
  },
};

function chair(k: Kit, w: number, h: number, d: number, x = 0, z = 0, face = 1, leg: (make: (k: Kit) => void) => void = (make) => make(k.detail)) {
  const top = 0.45, r = 0.015;
  k.box(M.woodDark, w, 0.022, d - 0.02, x, top - 0.022, z + face * 0.01, 0.01, undefined, 2);
  for (const s of [-1, 1]) {
    const px = x + s * (w / 2 - 0.03);
    leg((q) => q.post(M.woodDark, r * 0.8, top - 0.02, px, 0, z + face * (d / 2 - 0.035), r, 10));
    leg((q) => q.post(M.woodDark, r * 0.8, h - 0.02, px, 0, z - face * (d / 2 - 0.02), r * 0.85, 10));
  }
  for (const y of [h - 0.09, h - 0.21]) k.box(M.woodDark, w - 0.05, y > h - 0.15 ? 0.09 : 0.05, 0.016, x, y, z - face * (d / 2 - 0.02), 0.006);
}

/** A desk chair: five feet on castors, a gas lift, a cushioned seat and back. */
function deskChair(k: Kit, w: number, h: number, d: number) {
  const seat = 0.46, r = Math.min(w, d) / 2 - 0.03;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3, x = Math.cos(a) * r, z = Math.sin(a) * r;
    k.detail.bar(M.metal, [0, 0.1, 0], [x, 0.065, z], 0.014, 8);
    k.detail.add(M.metal, new THREE.CylinderGeometry(0.026, 0.026, 0.02, 12).rotateX(Math.PI / 2).rotateY(-a).translate(x, 0.026, z));
  }
  k.detail.post(M.metal, 0.024, seat - 0.16, 0, 0.09, 0, 0.018, 12);
  k.detail.box(M.metal, w * 0.4, 0.03, d * 0.4, 0, seat - 0.07, 0, 0.006);
  k.box(M.fabric, w - 0.08, 0.07, d - 0.1, 0, seat - 0.04, 0.02, 0.032, undefined, 3);
  k.detail.box(M.metal, 0.05, h - seat - 0.12, 0.014, 0, seat - 0.05, -d / 2 + 0.035, 0.004);
  k.add(M.fabric, roundBox(w - 0.1, h - seat - 0.1, 0.05, 0.024, 3).rotateX(-0.08).translate(0, seat + 0.1 + (h - seat - 0.1) / 2, -d / 2 + 0.05));
}

/** A low shoe, its toe at +z: a sole, a soft upper that falls towards the toe, and the dark opening for the foot. */
function shoe(k: Kit, x: number, y: number, z: number, colour: string, under: string) {
  const long = 18, round = 12, pos: number[] = [], col: number[] = [], index: number[] = [], [upper, sole, inside] = [colour, under, '#1d1a18'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color, THREE.Color];
  const put = (px: number, py: number, pz: number, c: THREE.Color) => { pos.push(x + px, y + py, z + pz); col.push(c.r, c.g, c.b); };
  for (let i = 0; i <= long; i++) {
    const t = i / long, ball = THREE.MathUtils.smoothstep(t, 0.25, 0.7);
    // Rounded at the heel and, longer, at the toe.
    const end = Math.sqrt(Math.max(0, 1 - Math.max(0, 1 - t / 0.13, (t - 0.74) / 0.26) ** 2)), w = (0.032 + 0.013 * ball) * end, h = (0.082 - 0.036 * ball) * (0.45 + 0.55 * end), pz = (t - 0.5) * 0.27;
    put(-w * 1.06, 0, pz, sole); put(-w * 1.06, 0.02, pz, sole);
    for (let j = 0; j <= round; j++) {
      const a = Math.PI * (1 - j / round), cx = Math.cos(a), foot = t > 0.08 && t < 0.42 && Math.abs(cx) < 0.7;
      put(Math.sign(cx) * Math.abs(cx) ** 0.75 * w, 0.02 + (h - 0.02) * Math.sin(a) ** 0.7 - (foot ? 0.022 : 0), pz, foot ? inside : upper);
    }
    put(w * 1.06, 0.02, pz, sole); put(w * 1.06, 0, pz, sole);
  }
  const n = round + 5;
  for (let i = 0; i < long; i++) for (let j = 0; j < n - 1; j++) { const q = i * n + j; index.push(q, q + n + 1, q + 1, q, q + n, q + n + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 3)).setIndex(index);
  g.computeVertexNormals();
  k.add(M.small, g);
}

function onTable(dress: Dress, w: number, h: number, d: number, rnd: () => number) {
  if (w < 0.6 || !dress.free(-w * 0.2, 0)) return;
  stack(dress.kit, -w * 0.2, h, d * 0.06, rnd, 3);
  dress.put('vase_b', w * 0.22, h, -d * 0.12, 0.5, 0.8, 0.12);
  mug(dress.kit, w * 0.04, h, d * 0.26, '#e9e3d8');
}

function onConsole(dress: Dress, w: number, h: number, d: number, a: Around, rnd: () => number) {
  if (w < 0.7 || h > 1.3 || d < 0.2) return;
  if (!a.window) dress.put('plant_small', w / 2 - 0.2, h, 0, 1.1, Math.min(1.1, d / 0.24), 0.12);
  dress.put('vase_a', -w / 2 + 0.18, h, -d * 0.05, 0.3, a.window ? 0.6 : 0.8, 0.12);
  if (dress.free(-w / 2 + 0.44, 0.02, 0.14)) stack(dress.kit, -w / 2 + 0.44, h, 0.02, rnd, 2);
}

function bedside(dress: Dress, w: number, h: number, d: number, rnd: () => number) {
  for (const [x, z] of [[w * 0.2, d * 0.18], [-w * 0.2, d * 0.18]] as const) {
    if (!dress.free(x, z, 0.02)) continue;
    book(dress.kit, 0.022, 0.19, 0.125, x, h, z, BOOKS[Math.floor(rnd() * BOOKS.length)]!, 0, 0.35);
    return;
  }
}

/** Shelves full of books, with a few boxes, bowls and gaps between them, as they are at home. */
function bookshelf(k: Kit, w: number, h: number, d: number, rnd: () => number, dress: Dress) {
  const board = Math.min(0.022, w * 0.1, h * 0.1), rows = Math.max(1, Math.round((h - 0.06) / 0.34)), plinth = Math.min(0.06, h * 0.05);
  const cols = w > 1.15 ? 2 : 1, inner = (w - board) / cols, step = (h - plinth - board) / rows;
  for (let i = 0; i <= cols; i++) k.box(M.woodDark, board, h, d, -w / 2 + board / 2 + inner * i, 0, 0, 0.002);
  for (let i = 0; i <= rows; i++) k.box(M.woodDark, w - board * 2, board, d - 0.008, 0, plinth + step * i, 0.002, 0.002);
  k.box(M.woodDark, w - board, h - plinth, 0.008, 0, plinth, -d / 2 + 0.006, 0);
  k.box(M.woodDark, w - board * 2, plinth, 0.012, 0, 0, d / 2 - 0.03, 0);
  const deep = Math.min(d * 0.7, 0.22);
  // A shelf typed in as big as a house has its lower shelves full, not a hundred thousand books.
  let left = 1500;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x0 = -w / 2 + board + inner * c + 0.006, x1 = x0 + inner - board - 0.012, y = plinth + step * r + board, room = step - board;
    if (x1 - x0 < 0.1 || room < 0.08 || left <= 0) continue;
    const zBook = d / 2 - 0.02 - deep / 2 - 0.012 - rnd() * 0.01;
    let x = x0;
    // The lowest shelf holds boxes; one shelf in five ends in a lying stack with something on it.
    if (r === 0 && x1 - x0 > 0.5 && c === 0) {
      const n = 2, bw = (x1 - x0 - 0.02) / n;
      for (let i = 0; i < n; i++) k.box(M.small, bw - 0.014, room * 0.72, d * 0.8, x0 + bw * (i + 0.5) + 0.01, y, 0.01, 0.01, i ? '#b9a88f' : '#c6b69d', 2);
      continue;
    }
    const stop = x1 - (rnd() > 0.45 ? (x1 - x0) * (0.18 + rnd() * 0.22) : 0.01);
    let tone = Math.floor(rnd() * BOOKS.length);
    while (x < stop - 0.05) {
      const bw = 0.016 + rnd() * rnd() * 0.045, bh = Math.min(room - 0.012, 0.17 + rnd() * 0.12);
      // Series: a few books of one colour in a row.
      if (rnd() > 0.55) tone = Math.floor(rnd() * BOOKS.length);
      if (x + bw > stop || left-- <= 0) break;
      book(k, bw, bh, deep * (0.82 + rnd() * 0.18), x + bw / 2, y, zBook, BOOKS[tone]!);
      x += bw + 0.0015;
    }
    const gap = x1 - x;
    if (gap > 0.09 && x > x0 + 0.1) {
      const bh = Math.min(room - 0.03, 0.22), lean = Math.min(0.32, gap / bh - 0.1);
      if (lean > 0.08) { book(k, 0.024, bh, deep * 0.9, x + bh * Math.sin(lean) + 0.02, y, zBook, BOOKS[(tone + 3) % BOOKS.length]!, lean); x += bh * Math.sin(lean) + 0.05; }
    }
    if (x1 - x > 0.2) {
      const cx = (x + x1) / 2 + 0.01;
      if (rnd() > 0.5) { const top = stack(k, cx, y, zBook, rnd, 3); if (y + room - top > 0.1) jar(k, cx, top, zBook, 0.035, Math.min(0.09, y + room - top - 0.02), '#d8c7ad'); }
      else if (!(room > 0.3 && dress.put(rnd() > 0.5 ? 'vase_b' : 'plant_small', cx, y, zBook + 0.02, rnd() * 3, 0.8))) jar(k, cx, y, zBook, 0.05, Math.min(0.17, room - 0.04), rnd() > 0.5 ? '#8a9a94' : '#d9cdb8');
    }
  }
}

function desk(k: Kit, w: number, h: number, d: number, dress: Dress) {
  k.box(M.woodLight, w, 0.026, d, 0, h - 0.026, 0, 0.006, undefined, 2);
  for (const s of [-1, 1]) {
    for (const z of [-1, 1]) k.detail.box(M.metal, 0.03, h - 0.026, 0.03, s * (w / 2 - 0.04), 0, z * (d / 2 - 0.04), 0.003);
    k.detail.box(M.metal, 0.024, 0.03, d - 0.1, s * (w / 2 - 0.04), h - 0.058, 0, 0.002);
    k.detail.box(M.metal, 0.024, 0.024, d - 0.1, s * (w / 2 - 0.04), 0.06, 0, 0.002);
  }
  // The screen stands at the back of a desk that faces the wall at +z: its picture looks at you, towards -z.
  const x = -0.15, z = d / 2 - 0.15;
  k.box(M.screen, 0.62, 0.36, 0.02, x, h + 0.12, z, 0.004);
  if (!drawsPlain()) dress.models.push(screenGlass(0.604, 0.344, false).translateX(x).translateY(h + 0.3).translateZ(z - 0.0112).rotateY(Math.PI));
  const t = dress.kit;
  t.box(M.metal, 0.05, 0.22, 0.014, x, h + 0.02, z + 0.022, 0.003);
  t.box(M.metal, 0.24, 0.01, 0.18, x, h, z + 0.01, 0.003);
  // A felt mat, with the keyboard and the mouse on it. You sit on its -z side: the space bar is there.
  const near = Math.min(0.3, d - 0.22), mat = h + 0.003;
  t.box(M.small, 0.7, 0.003, near, x + 0.1, h, z - 0.105 - near / 2, 0.001, '#5b5a57');
  t.box(M.small, 0.43, 0.012, 0.128, x, mat, z - 0.24, 0.004, '#c9c6bf');
  if (drawsPlain()) for (let r = 0; r < 4; r++) t.box(M.small, 0.405, 0.004, 0.022, x, mat + 0.0115, z - 0.283 + r * 0.0285, 0.0015, '#f3f1ec');
  else for (let r = 0; r < 5; r++) {
    // One key each, a row a little shifted from the next, wider ones at its ends.
    const row = r === 0 ? [1.4, 1.1, 1.1, 6, 1.1, 1.1, 1.4, 1] : r === 1 ? [2.2, ...Array<number>(10).fill(1), 2] : r === 2 ? [1.8, ...Array<number>(11).fill(1), 1.4] : r === 3 ? [1.5, ...Array<number>(12).fill(1), 0.7] : [...Array<number>(13).fill(1), 1.2];
    const unit = 0.406 / row.reduce((s, n) => s + n, 0);
    let left = x + 0.203;
    row.forEach((n, i) => {
      const kw = n * unit;
      t.box(M.small, kw - 0.0035, 0.0045, 0.0195, left - kw / 2, mat + 0.0115, z - 0.289 + r * 0.0243, 0.0014, (r === 0 && i !== 3) || i === 0 || i === row.length - 1 ? '#dcd9d1' : '#f4f2ed');
      left -= kw;
    });
  }
  t.add(M.small, roundBox(0.06, 0.03, 0.105, 0.013, 3).translate(x + 0.3, mat + 0.0145, z - 0.23), '#ebe8e1');
  t.box(M.small, 0.006, 0.0014, 0.016, x + 0.3, mat + 0.029, z - 0.262, 0.0006, '#8c8a85');
  // Its cable, down through a hole in the desk: behind it is the window's board.
  const hole = z + 0.045;
  t.post(M.small, 0.026, 0.0024, x + 0.2, h, hole, 0.025, 24, '#2c2b2a');
  t.pipe(M.small, [[x + 0.02, h + 0.16, z + 0.034], [x + 0.05, h + 0.06, z + 0.05], [x + 0.13, h + 0.006, z + 0.05], [x + 0.185, h + 0.012, hole], [x + 0.2, h - 0.01, hole], [x + 0.202, h - 0.16, hole - 0.02]], 0.0032, 6, TRIM.black);
  if (w > 1.1) {
    const side = dress.free(-w / 2 + 0.17, -0.02) ? -w / 2 + 0.17 : w / 2 - 0.2;
    if (dress.free(side, 0, 0.12)) { notes(t, side, h, -0.09); mug(t, side + 0.075, h, d / 2 - 0.2, '#5f7480'); pens(t, side - 0.06, h, d / 2 - 0.13); }
  }
}

/** An open notebook with a pen across it, written on one side: seen from the chair (-z) it is the right way up. */
function notes(k: Kit, x: number, y: number, z: number) {
  const turn = 0.16, lay = (g: THREE.BufferGeometry, c: string) => k.add(M.small, g.rotateY(turn).translate(x, y, z), c);
  lay(roundBox(0.29, 0.004, 0.205, 0.0015).translate(0, 0.002, 0), '#3d4a44');
  for (const s of [-1, 1]) {
    // A leaf's curve: up from the fold, then down to its edge.
    const leaf = (wide: number, long: number, at: number, z: number, over: number, c: string) => {
      const g = new THREE.PlaneGeometry(wide, long, 10, 1).rotateX(-Math.PI / 2).translate(s * 0.0695 + at, 0, z), p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setY(i, over + 0.008 + 0.0068 * Math.max(0, Math.sin(Math.PI * Math.min(1, ((p.getX(i) * s) / 0.1385) ** 0.55 || 0))) ** 0.8);
      g.computeVertexNormals();
      lay(g, c);
    };
    leaf(0.138, 0.194, 0, 0, 0, '#f3eee2');
    lay(roundBox(0.138, 0.006, 0.193, 0.001).translate(s * 0.0695, 0.0045, 0), '#ddd6c6');
    for (let i = 0; i < 9; i++) {
      const long = s > 0 ? 0.088 - 0.022 * Math.abs(Math.sin(i * 2.3)) : i < 3 ? 0.07 - 0.02 * i : 0;
      if (long) leaf(long, 0.0016, s * 0.0045 + (0.09 - long) / 2, 0.072 - i * 0.0172, 0.0005, '#6d7684');
    }
  }
  k.bar(M.small, [x - 0.1, y + 0.0185, z - 0.055], [x - 0.02, y + 0.0185, z + 0.055], 0.0042, 10, '#26282c');
  k.bar(M.chrome, [x - 0.02, y + 0.0185, z + 0.055], [x - 0.0125, y + 0.0185, z + 0.0655], 0.0032, 10);
}

/** Pens and pencils in a clay pot. */
function pens(k: Kit, x: number, y: number, z: number) {
  k.turned(M.small, [[0.001, 0], [0.034, 0.001], [0.036, 0.006], [0.036, 0.094], [0.0345, 0.096], [0.0325, 0.094], [0.032, 0.02], [0.001, 0.018]], x, y, z, 28, '#b9ab97');
  for (const [a, lean, long, c, tip] of [[0.4, 0.022, 0.165, '#c98a3a', '#e8cfa8'], [1.7, 0.02, 0.15, '#2d3f55', '#20242a'], [2.9, 0.023, 0.172, '#8d3b34', '#e8cfa8'], [4.1, 0.019, 0.144, '#2b2b2c', '#8c8c8c'], [5.3, 0.022, 0.158, '#5c7a66', '#e8cfa8']] as const) {
    const top: [number, number, number] = [x + Math.cos(a) * (lean + 0.012), y + long, z + Math.sin(a) * (lean + 0.012)], foot: [number, number, number] = [x - Math.cos(a) * 0.012, y + 0.022, z - Math.sin(a) * 0.012];
    k.bar(M.small, foot, top, 0.0038, 6, c);
    k.bar(M.small, top, [top[0] + Math.cos(a) * 0.002, top[1] + 0.011, top[2] + Math.sin(a) * 0.002], 0.0024, 6, tip);
  }
}

/** A kitchen run: cupboards and drawers under a stone top, with the sink, hob, oven and hood where they belong. */
function counter(k: Kit, w: number, h: number, d: number, a: Around, rnd: () => number, dress: Dress) {
  const c = a.counter ?? { sink: Math.min(w * 0.18, w / 2 - 0.32), hob: null, cupboards: [[-w / 2, w / 2]], panes: [], inset: 0 }, wall = -d / 2 + c.inset, plinth = Math.min(0.1, h * 0.12), top = 0.038, front = d / 2 - 0.045;
  // The sink hangs in its cupboard: the case is lower there, behind a rail under the worktop.
  const wide = Math.min(0.5, w - 0.1), deep = Math.min(0.38, d - 0.18), sunk = c.sink !== null && !drawsPlain() && wide > 0.2 && deep > 0.2 && h - top - plinth > BOWL + 0.05 ? c.sink : null;
  const cases: [number, number, number][] = sunk === null ? [[-w / 2, w / 2, 0]] : [[-w / 2, sunk - wide / 2, 0], [sunk - wide / 2, sunk + wide / 2, BOWL], [sunk + wide / 2, w / 2, 0]];
  for (const [p, q, less] of cases) if (q - p > 1e-3) k.box(M.trim, q - p, h - top - plinth - less, front + d / 2 - 0.004, (p + q) / 2, plinth, (front - d / 2) / 2 - 0.002, 0, BASE);
  k.box(M.trim, w - 0.006, h - top - plinth - 0.004, 0.004, 0, plinth, front - 0.002, 0, GAP);
  k.box(M.trim, w, plinth, d - 0.1, 0, 0, -0.05, 0, '#4b4843');
  if (sunk === null) k.box(M.counterTop, w + 0.01, top, d, 0, h - top, 0, 0.005, undefined, 2);
  else k.add(M.counterTop, sawnTop(w + 0.01, top, d, h - top, [sunk, 0.03, wide - 0.024, deep - 0.024]));
  // The fronts, an oven under the hob.
  const y0 = plinth + 0.004, y1 = h - top - 0.018, half = w / 2;
  const cuts: [number, number][] = c.hob === null ? [[-half, half]] : [[-half, c.hob - 0.3], [c.hob + 0.3, half]];
  for (const [p, q] of cuts) {
    if (q - p < 0.12) { if (q - p > 0.01) k.box(M.trim, q - p - 0.004, y1 - y0, 0.018, (p + q) / 2, y0, front + 0.009, 0.002, BASE); continue; }
    const drawers = c.sink === null || c.sink < p || c.sink > q;
    fronts(k, p, q, y0, y1, front, BASE, drawers ? { rows: [0.24, 0.38, 0.38] } : {});
  }
  if (c.hob !== null) {
    k.detail.box(M.trim, 0.594, y1 - y0, 0.012, c.hob, y0, front + 0.006, 0.001, '#4a4a4b');
    k.detail.box(M.blackGlass, 0.588, (y1 - y0) * 0.72, 0.02, c.hob, y0 + 0.03, front + 0.014, 0.004);
    k.detail.box(M.blackGlass, 0.588, 0.085, 0.02, c.hob, y1 - 0.09, front + 0.014, 0.003);
    k.detail.bar(M.chrome, [c.hob - 0.24, y0 + 0.03 + (y1 - y0) * 0.72 - 0.055, front + 0.058], [c.hob + 0.24, y0 + 0.03 + (y1 - y0) * 0.72 - 0.055, front + 0.058], 0.008);
    k.box(M.blackGlass, 0.58, 0.006, Math.min(0.5, d - 0.1), c.hob, h, 0.01, 0.002);
    for (const [x, z, r] of [[-0.14, -0.11, 0.085], [0.14, -0.11, 0.1], [-0.14, 0.13, 0.1], [0.14, 0.13, 0.075]] as const) {
      dress.kit.add(M.small, new THREE.RingGeometry(r - 0.003, r, 40).rotateX(-Math.PI / 2).translate(c.hob + x, h + 0.0068, z), '#6b6c6e');
    }
    if (d > 0.5) pan(dress.kit, c.hob - 0.14, h + 0.006, 0.12);
    // The hood: a slim steel box where the cupboards leave a gap, when nothing else is there.
    if (c.hood) {
      k.box(M.trim, 0.598, 0.62, 0.3, c.hob, 1.58, -d / 2 + 0.15, 0.002, FRONT);
      k.box(M.chrome, 0.598, 0.05, 0.34, c.hob, 1.53, -d / 2 + 0.17, 0.003);
    }
  }
  if (c.sink !== null) basin(k, c.sink, h, 0.03, wide, deep, dress, wall + 0.085, sunk === null);
  for (const [p, q] of c.cupboards) {
    // Its sides are as white as its doors; what is dark is only the gap between those.
    k.box(M.trim, q - p, 0.7, 0.317, (p + q) / 2, 1.5, -d / 2 + 0.1585, 0.001, FRONT);
    k.box(M.trim, q - p - 0.006, 0.694, 0.004, (p + q) / 2, 1.503, -d / 2 + 0.32, 0, GAP);
    fronts(k, p, q, 1.502, 2.198, -d / 2 + 0.322, FRONT, { handle: 'none' });
  }
  // On the worktop, away from the hob, the sink and any lamp: a board against the wall and spoons by the hob, a kettle by
  // the water.
  const taken = [c.sink, c.hob].filter((x) => x !== null);
  const spot = (r: number): number | null => {
    for (let x = -half + r + 0.03; x < half - r; x += 0.06) if (taken.every((t) => Math.abs(t - x) > 0.32 + r) && dress.free(x, -0.1, r)) { taken.push(x > 0 ? x - 0.25 + r : x + r - 0.25); return x; }
    return null;
  };
  const t = dress.kit, back = wall + 0.03, first = c.hob === null ? null : spot(0.16);
  if (first !== null) {
    // It leans on the wall, and lies flat in front of a window: standing there it would go through the window board.
    if (c.panes.some(([p, q]) => first + 0.15 > p && first - 0.15 < q)) t.add(M.woodLight, roundBox(0.26, 0.018, 0.36, 0.008).translate(first - 0.02, h + 0.009, 0));
    else t.add(M.woodLight, roundBox(0.26, 0.38, 0.018, 0.008).rotateX(-0.12).translate(first, h + 0.19, back + 0.035));
    jar(t, first + 0.2, h, back + 0.09, 0.045, 0.16, '#e9e3d8');
    for (let i = 0; i < 4; i++) t.bar(M.woodLight, [first + 0.2, h + 0.1, back + 0.09], [first + 0.17 + i * 0.022, h + 0.27 + rnd() * 0.03, back + 0.075 + (i % 2) * 0.035], 0.005, 6);
  }
  // Soap and a sponge behind the sink's corner, where there is room beside its tap.
  if (sunk !== null) {
    const side = sunk + wide / 2 - 0.05, at = Math.max(0.03 - deep / 2 - 0.04, back + 0.03);
    t.turned(M.small, [[0.001, 0], [0.028, 0.001], [0.0295, 0.008], [0.0295, 0.112], [0.026, 0.123], [0.0125, 0.129], [0.0125, 0.138], [0.001, 0.138]], side, h, at, 28, '#8a6a45');
    t.post(M.small, 0.0135, 0.016, side, h + 0.136, at, 0.0135, 20, TRIM.black);
    t.post(M.small, 0.004, 0.026, side, h + 0.15, at, 0.004, 10, TRIM.black);
    t.pipe(M.small, [[side, h + 0.172, at], [side - 0.004, h + 0.178, at + 0.014], [side - 0.008, h + 0.174, at + 0.042]], 0.0045, 8, TRIM.black);
    t.add(M.small, new THREE.CylinderGeometry(0.0298, 0.0298, 0.055, 28, 1, true).translate(side, h + 0.062, at), '#ece6d8');
    t.box(M.small, 0.095, 0.022, 0.062, side - 0.44, h, at + 0.005, 0.006, '#d8b94e', 2);
    t.box(M.small, 0.095, 0.007, 0.062, side - 0.44, h + 0.022, at + 0.005, 0.002, '#54704a');
  }
  // One kettle in a kitchen, by the water.
  const second = c.sink === null ? null : spot(0.1);
  if (second !== null) kettle(t, second + 0.02, h, back + 0.15);
}

function pan(k: Kit, x: number, y: number, z: number) {
  k.turned(M.metal, [[0.001, 0], [0.095, 0], [0.105, 0.05], [0.1, 0.05], [0.09, 0.008], [0.001, 0.008]], x, y, z, 28);
  k.bar(M.metal, [x - 0.1, y + 0.042, z + 0.02], [x - 0.27, y + 0.058, z + 0.09], 0.009);
}

function kettle(k: Kit, x: number, y: number, z: number) {
  k.turned(M.chrome, [[0.001, 0], [0.078, 0], [0.082, 0.02], [0.07, 0.14], [0.052, 0.185], [0.001, 0.19]], x, y, z, 28);
  k.pipe(M.small, [[x + 0.05, y + 0.18, z], [x + 0.115, y + 0.17, z], [x + 0.122, y + 0.09, z], [x + 0.078, y + 0.05, z]], 0.009, 8, TRIM.black);
  k.bar(M.chrome, [x - 0.05, y + 0.13, z], [x - 0.105, y + 0.175, z], 0.012);
  k.turned(M.small, [[0.016, 0], [0.014, 0.02], [0.001, 0.022]], x, y + 0.188, z, 14, TRIM.black);
}

/**
 * A bath as one skin of enamel at any size: up its outside from a foot set back, over a rim you could lay a hand on, and down
 * a steep inside to its floor. Less light gets in at the foot and down inside: that is on its corners. A tap on the rim's middle, at
 * the wall, the overflow under it and the drain in the floor. `tap`: what only dresses it, as over a basin.
 */
function bathtub(k: Kit, tap: Kit, w: number, h: number, d: number) {
  const N = drawsPlain() ? 24 : 72, RIM = Math.min(0.042, d * 0.08), deep = Math.max(h * 0.24, Math.min(h * 0.5, 0.11)), hw = w / 2, hd = d / 2;
  // One ring each: how far in from the size at its ends and at its sides, how high, how square (a high number: squarer), how light.
  const rings: [ends: number, sides: number, y: number, square: number, light: number][] = [];
  const foot = Math.min(0.075, w * 0.05), slope = (y: number) => 1 - (y / h) ** 0.8;
  // Shut underneath: seen from below (light/contact.ts) it stands on the floor, and the floor is dark right round it.
  // Its last ring is there twice, so the underside does not turn the side's own light at its foot.
  rings.push([hw * 0.98, hd * 0.98, 0, 3.6, 0.3], [foot + 0.004, foot * 0.8 + 0.004, 0, 3.6, 0.3]);
  for (const [y, light] of [[0, 0.42], [0.012, 0.56], [0.05, 0.76], [0.12, 0.9], [0.24, 0.97], [0.42, 1], [0.62, 1], [0.8, 1], [0.93, 1]] as const) rings.push([foot * slope(y * h) + 0.004, foot * 0.8 * slope(y * h) + 0.004, y * h, 3.6, light]);
  const R = Math.min(0.011, RIM * 0.3);
  for (let i = 0; i <= 5; i++) { const a = (i / 5) * Math.PI / 2; rings.push([R * (1 - Math.cos(a)), R * (1 - Math.cos(a)), h - R + R * Math.sin(a), 3.8, 1]); }
  for (let i = 0; i <= 5; i++) { const a = (i / 5) * Math.PI / 2; rings.push([RIM + R * Math.sin(a) * 0.9, RIM + R * Math.sin(a) * 0.9, h - R + R * Math.cos(a), 3.8, 1 - 0.03 * i]); }
  const steps = 9, bend = Math.min(0.1, (h - deep) * 0.4);
  for (let i = 1; i <= steps; i++) { const q = i / steps, y = h - R - q * (h - R - deep - bend); rings.push([RIM + R + 0.1 * q * Math.min(1, w), RIM + R + 0.035 * q, y, 3.6, 0.9 - 0.2 * q]); }
  for (let i = 1; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; rings.push([RIM + R + 0.1 * Math.min(1, w) + bend * (1 - Math.cos(a)), RIM + R + 0.035 + bend * 0.9 * (1 - Math.cos(a)), deep + bend * (1 - Math.sin(a)), 3.4, 0.7 - 0.05 * Math.sin(a)]); }
  const last = rings[rings.length - 1]!, pos: number[] = [], col: number[] = [], index: number[] = [], own = new THREE.Color('#f6f4f0');
  for (const q of [0.55, 0.02]) rings.push([hw - (hw - last[0]) * q, hd - (hd - last[1]) * q, deep - 0.006 * (1 - q), 3, 0.72]);
  rings.forEach(([ends, sides, y, square, light], j) => {
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), p = 2 / square;
      pos.push((hw - ends) * Math.sign(c) * Math.abs(c) ** p, y, (hd - sides) * Math.sign(s) * Math.abs(s) ** p);
      col.push(own.r * light, own.g * light, own.b * light);
      if (j) { const b = j * N + i, e = j * N + ((i + 1) % N); index.push(b - N, b, e, b - N, e, e - N); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  k.add(drawsPlain() ? M.ceramic : M.enamel, g);
  if (w < 0.8 || d < 0.45 || h < 0.3) return;
  k.post(M.chrome, 0.026, 0.005, 0, deep - 0.004, 0, 0.024, 24);
  const z = -hd + RIM * 0.55;
  k.add(M.chrome, new THREE.CylinderGeometry(0.03, 0.03, 0.008, 24).rotateX(Math.PI / 2 - 0.1).translate(0, h - 0.1, -hd + RIM + R + 0.012));
  tap.post(M.chrome, 0.021, 0.006, 0, h, z, 0.021, 20);
  tap.pipe(M.chrome, [[0, h, z], [0, h + 0.09, z], [0, h + 0.125, z + 0.03], [0, h + 0.128, z + 0.1], [0, h + 0.1, z + 0.125]], 0.0125, 14);
  for (const s of [-1, 1]) { tap.post(M.chrome, 0.019, 0.045, s * 0.11, h, z, 0.016, 20); tap.bar(M.chrome, [s * 0.11, h + 0.04, z], [s * 0.155, h + 0.052, z], 0.0055, 10); }
}

// ---------- putting a piece together ----------

/** A tray, then glass on the front and both sides; the riser and head stand at the back (-z). */
function shower(w: number, h: number, d: number): THREE.Object3D {
  const g = new THREE.Group(), tray = Math.min(0.06, h * 0.2), gh = Math.max(h - tray, 0.004), t = 0.008;
  g.add(block(w, tray, d, M.ceramic, 0, 0, 0, 0.012));
  const pane = (pw: number, pd: number, x: number, z: number) => {
    const m = mesh(new THREE.BoxGeometry(pw, gh, pd), M.showerGlass, false);
    m.position.set(x, tray + gh / 2, z);
    g.add(m);
  };
  pane(w, t, 0, d / 2 - t / 2);
  for (const s of [-1, 1]) pane(t, Math.max(d - t, 0.004), s * (w / 2 - t / 2), -t / 2);
  const k = new Kit(), top = tray + Math.max(h * 0.9 - tray, 0.004), z = -d / 2 + 0.05;
  // Where the two doors meet, their handles, the riser, its head and the tap.
  k.box(M.chrome, 0.012, gh, 0.012, 0, tray, d / 2 - 0.006, 0);
  if (h > 1 && w > 0.4) for (const s of [-1, 1]) k.bar(M.chrome, [s * 0.05, h * 0.45, d / 2 + 0.02], [s * 0.05, h * 0.6, d / 2 + 0.02], 0.007);
  k.post(M.chrome, 0.011, top - tray, 0, tray, z);
  if (d > 0.4) k.bar(M.chrome, [0, top, z], [0, top, z + 0.2], 0.009);
  k.post(M.chrome, Math.min(0.11, w * 0.2), 0.012, 0, top - 0.012, z + Math.min(0.2, d * 0.2), Math.min(0.11, w * 0.2), 28);
  if (h > 1.4) k.box(M.chrome, 0.24, 0.045, 0.05, 0, 1.02, z + 0.02, 0.012);
  return k.noShadow(M.chrome).build(g);
}

/** Models that may stand for a kind: the one that has to be stretched least is taken. */
const MODELS: Record<string, PieceId[]> = {
  sofa: ['sofa', 'sofa_small'], armchair: ['armchair'], coffee_table: ['coffee_table', 'coffee_table_round'], tv_console: ['tv_console'],
  chair: ['chair'], nightstand: ['nightstand'], plant: ['plant', 'plant_low'], fridge: ['fridge'], bed: ['bed'],
  sink: ['sink'], toilet: ['toilet'], washing_machine: ['washing_machine'],
};
/** Models that may stand on a kind. */
const ON_TOP: Record<string, PieceId[]> = {
  coffee_table: ['vase_b'], tv_console: ['plant_small', 'vase_a'], cabinet: ['plant_small', 'vase_a'], dining_table: ['bowl', 'chair'],
  island: ['bowl'], bookshelf: ['vase_b', 'plant_small'], counter: ['plant_small'],
};

/** The size of a piece as drawn. */
export const sizeOr = (v: unknown, d: number) => (finite(v) && v > 0 ? Math.min(v, 50) : d);
const sizeOf = (f: Furniture) => [sizeOr(f.size?.[0], 0.6), sizeOr(f.size?.[1], 0.6), sizeOr(f.size?.[2], 0.6)] as const;

/** The model that fits a piece's size best, and how much it is stretched; null when none fits. */
export function modelFor(f: Furniture, a: Around = {}): { id: PieceId; scale: [number, number, number] } | null {
  if (f.kind === 'chair' && a.atDesk) return null;
  const [w, h, d] = sizeOf(f);
  let best: { id: PieceId; scale: [number, number, number] } | null = null, least = Infinity;
  for (const id of Object.prototype.hasOwnProperty.call(MODELS, f.kind) ? MODELS[f.kind]! : []) {
    const scale = fitTo(id, w, h, d), off = scale ? Math.max(...scale) / Math.min(...scale) : Infinity;
    if (scale && off < least - 0.01) { best = { id, scale }; least = off; }
  }
  return best;
}

/** The models a piece's drawing uses that are here now; the ones that are not are asked for. Part of what it depends on. */
export function modelsHere(f: Furniture, a: Around): PieceId[] {
  const own = modelFor(f, a), top = Object.prototype.hasOwnProperty.call(ON_TOP, f.kind) ? ON_TOP[f.kind]! : [];
  return [...(own ? [own.id] : []), ...top.filter((id) => id !== 'chair' || a.ownChairs !== false)].filter(haveModel);
}

/** Whether the catalogue has a drawing for this kind (unknown kinds draw as a neutral box). */
export function knownFurnitureKind(kind: string) {
  return kind === 'shower' || Object.prototype.hasOwnProperty.call(FURNITURE, kind);
}

/** Anything the catalogue does not know: a plain box on a slim recessed plinth, so it still reads as an object. */
function neutralBox(w: number, h: number, d: number) {
  const g = new THREE.Group(), base = Math.min(0.05, h * 0.15);
  g.add(block(Math.max(w - 0.04, w * 0.85), base, Math.max(d - 0.04, d * 0.85), M.neutralBase, 0, 0, 0, 0.005));
  g.add(block(w, h - base, d, M.neutral, 0, base, 0, 0.025));
  return g;
}

/** What a finger feels of a model at a spot: how far off, which way is out, its picture's place there and the colour on its corners. */
type Felt = { x: number; y: number; z: number; out: THREE.Vector3; uv: [number, number]; colour: [number, number, number]; material: THREE.Material };
/** Feels a model from above (`y` left out) or from behind (`z` left out): the first of it that is met there. */
type Feel = (x: number, at: { y: number } | { z: number }) => Felt | null;
/**
 * Its triangles are laid out once, in strips a hand wide from side to side, so a touch looks at a few hundred of them. (three's own
 * raycaster looks at all of them every time: dressing one sofa would stop the page for a fifth of a second.)
 */
function feeler(own: THREE.Object3D): Feel {
  own.updateMatrixWorld(true);
  const WIDE = 0.05, strips = new Map<number, number[]>(), parts: THREE.Mesh[] = [], from: number[] = [], pts: number[] = [], v = new THREE.Vector3();
  own.traverse((o) => {
    const m = o as THREE.Mesh, p = m.geometry?.getAttribute('position'), index = m.geometry?.index;
    if (!p) return;
    const n = index ? index.count : p.count;
    for (let i = 0; i + 2 < n; i += 3) {
      const t = from.length / 4;
      let lo = Infinity, hi = -Infinity;
      from.push(parts.length);
      for (let k = 0; k < 3; k++) {
        const c = index ? index.getX(i + k) : i + k;
        v.fromBufferAttribute(p, c).applyMatrix4(m.matrixWorld);
        from.push(c); pts.push(v.x, v.y, v.z);
        lo = Math.min(lo, v.x); hi = Math.max(hi, v.x);
      }
      for (let q = Math.floor(lo / WIDE); q <= Math.floor(hi / WIDE); q++) { const s = strips.get(q); if (s) s.push(t); else strips.set(q, [t]); }
    }
    parts.push(m);
  });
  return (x, at) => {
    const above = 'z' in at, up = above ? at.z : at.y, k = above ? 2 : 1, deep = above ? 1 : 2;
    let best = -1, near = above ? -Infinity : Infinity, bu = 0, bv = 0;
    for (const t of strips.get(Math.floor(x / WIDE)) ?? []) {
      const o = t * 9, ax = pts[o]!, ay = pts[o + k]!, bx = pts[o + 3]! - ax, by = pts[o + 3 + k]! - ay, cx = pts[o + 6]! - ax, cy = pts[o + 6 + k]! - ay, d = bx * cy - by * cx;
      if (Math.abs(d) < 1e-12) continue;
      const u = ((x - ax) * cy - (up - ay) * cx) / d, w = ((up - ay) * bx - (x - ax) * by) / d;
      if (u < -1e-6 || w < -1e-6 || u + w > 1 + 1e-6) continue;
      const far = pts[o + deep]! * (1 - u - w) + pts[o + 3 + deep]! * u + pts[o + 6 + deep]! * w;
      if (above ? far > near : far < near) { near = far; best = t; bu = u; bv = w; }
    }
    if (best < 0) return null;
    const o = best * 9, f = best * 4, m = parts[from[f]!]!, c = [from[f + 1]!, from[f + 2]!, from[f + 3]!], mix = [1 - bu - bv, bu, bv];
    const out = new THREE.Vector3(pts[o + 3]! - pts[o]!, pts[o + 4]! - pts[o + 1]!, pts[o + 5]! - pts[o + 2]!).cross(v.set(pts[o + 6]! - pts[o]!, pts[o + 7]! - pts[o + 1]!, pts[o + 8]! - pts[o + 2]!)).normalize();
    const of = (name: string, i: 0 | 1 | 2, none: number) => { const a = m.geometry.getAttribute(name); return a ? c.reduce((s, q, j) => s + a.getComponent(q, i) * mix[j]!, 0) : none; };
    return { x, y: above ? near : up, z: above ? up : near, out, uv: [of('uv', 0, 0), of('uv', 1, 0)], colour: [of('color', 0, 1), of('color', 1, 1), of('color', 2, 1)], material: m.material as THREE.Material };
  };
}

/**
 * A woollen throw over the back of a sofa, near one end, a little askew: it lies on the back's own shape, felt from above, and
 * falls from where that stands out furthest, in folds that open towards a fringed hem.
 */
function throwOver(dress: Dress, feel: Feel, w: number, d: number) {
  if (w < 1.5) return;
  const at = w * 0.24, wide = 0.56, line: [z: number, y: number][] = [];
  for (let i = 0; i <= 14; i++) {
    const z = -d / 2 + 0.012 + i * 0.03, y = feel(at, { z })?.y;
    if (y !== undefined) line.push([z, y]);
  }
  const back = line[0], crest = Math.max(...line.map((p) => p[1]));
  // It lies on the back only: from where that ends in front it would have to follow the seat.
  while (line.length && line[line.length - 1]![1] < crest - 0.3) line.pop();
  if (!back || line.length < 4 || crest < 0.5) return;
  // From the hem up, over the back and down in front. Behind, wool does not go back in under what stands out: it falls straight.
  const fall: [number, number][] = [];
  let out = back[0];
  for (let q = 0.03; q < Math.min(0.62, back[1] - 0.1); q += 0.035) {
    for (const x of [at - wide / 2, at, at + wide / 2]) out = Math.min(out, feel(x, { y: back[1] - q })?.z ?? out);
    fall.push([out - 0.006, back[1] - q]);
  }
  const path = [...fall.reverse(), ...line.map(([z, y]): [number, number] => [z, y + 0.008])], runs = [0];
  for (let i = 1; i < path.length; i++) runs.push(runs[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  const all = runs[runs.length - 1]!, hangs = runs[fall.length]!;
  /** The point `r` metres up from the lowest place, and which way is out from there. */
  const along = (r: number) => {
    let i = 1;
    while (i < path.length - 1 && runs[i]! < r) i++;
    const [z0, y0] = path[i - 1]!, [z1, y1] = path[i]!, l = Math.max(1e-4, runs[i]! - runs[i - 1]!), k = THREE.MathUtils.clamp((r - runs[i - 1]!) / l, 0, 1);
    return { z: z0 + (z1 - z0) * k, y: y0 + (y1 - y0) * k, oz: -(y1 - y0) / l, oy: (z1 - z0) / l };
  };
  // Folds: a few round ridges, no two as wide or as far from the next, that wander a little on their way down.
  const RIDGES = [[0.07, 0.05, 0.9], [0.24, 0.075, 1.25], [0.43, 0.05, 0.75], [0.6, 0.085, 1.35], [0.79, 0.05, 0.85], [0.94, 0.06, 1.1]] as const;
  const fold = (u: number, h: number) => RIDGES.reduce((s, [c, r, tall], i) => s + tall * Math.exp(-(((u - c - 0.035 * h * Math.sin(i * 2.4 + 1)) / r) ** 2)), 0);
  // Its last 16 cm have a row every centimetre, for the stripes.
  const cols = 56, rows = 54, pos: number[] = [], uv: number[] = [], col: number[] = [], index: number[] = [];
  // The same wool as the cushions', in a quiet grey-brown with two pale stripes before its end: lighter and darker on its corners.
  const wool = new THREE.Color('#b27e5c'), [brown, pale] = ['#7f7564', '#d3c9b6'].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color];
  const ink = (c: THREE.Color, lit: number) => col.push((c.r / wool.r) * lit, (c.g / wool.g) * lit, (c.b / wool.b) * lit);
  const hem: [number, number, number][] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    // Askew: one corner of the hem hangs lower than the other.
    const u = i / cols, low = 0.1 - 0.075 * u + 0.012 * Math.sin(u * 9), end = j < 16 ? j * 0.01 : 0.16 + (all - 0.26) * ((j - 16) / (rows - 16)), r = low + end, p = along(r), h = THREE.MathUtils.clamp((hangs - r) / hangs, 0, 1);
    const f = fold(u, h), high = 0.003 + (0.004 + 0.028 * h ** 0.8) * f, rim = Math.min(u, 1 - u) * wide;
    // Drawn together as it falls, and leaning with the way it was thrown.
    const x = at + (u - 0.5) * wide * (1 - 0.13 * h) + 0.045 * (1 - h) + 0.006 * h * Math.sin(u * 21);
    pos.push(x, p.y + p.oy * high, p.z + p.oz * high);
    uv.push(u * wide, r);
    const stripe = (end > 0.045 && end < 0.085) || (end > 0.105 && end < 0.125);
    ink(stripe ? pale : brown, (0.66 + 0.34 * THREE.MathUtils.smoothstep(f, 0.05, 0.95)) * (1 - 0.18 * (rim < 0.012 ? 1 : 0)) * (h > 0 ? 1 : 1.04));
    if (!j) hem.push([x, p.y + p.oy * high, p.z + p.oz * high]);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = j * (cols + 1) + i, b = a + 1, c = a + cols + 1; index.push(a, c, b, b, c, c + 1); }
  // The fringe: threads knotted together, each bunch hanging its own way.
  for (let i = 0; i <= cols; i += 2) {
    const [x, y, z] = hem[i]!, lean = 0.007 * Math.sin(i * 2.7), long = 0.055 + 0.009 * Math.sin(i * 1.9 + 1), n = pos.length / 3;
    for (const [q, half, lit] of [[-0.004, 0.0038, 0.95], [0.012, 0.0026, 0.7], [0.022, 0.0034, 1], [0.7, 0.0044, 0.95], [1, 0.004, 0.8]] as const) {
      const v = q < 0.1 ? q : long * q;
      for (const e of [-1, 1]) { pos.push(x + e * half + lean * (v / long), y - v, z - 0.002 - 0.004 * Math.sin(i * 1.3) * (v / long)); uv.push(x + e * half, v); ink(pale, lit); }
    }
    for (let k = 0; k < 4; k++) { const a = n + k * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  dress.kit.add(M.fabricWarm, bothSides(inMetres(g)));
}

/**
 * The seams of a sofa's back, which its model has not: three down it, where one width of cloth ends, and one along its foot, each two
 * rolled edges with a dark line between. One mesh, in the sofa's own cloth and with its own pattern running on, felt from the model.
 */
function seams(feel: Feel, w: number, h: number): THREE.Mesh | null {
  const pos: number[] = [], uv: number[] = [], col: number[] = [], index: number[] = [];
  let material: THREE.Material | null = null;
  // Metres to the side, how far it stands out, and how light it is.
  const HALF = 0.01, ACROSS = [[-HALF, 0.0005, 1], [-0.0046, 0.003, 1.02], [-0.0016, 0.0024, 0.78], [0, 0.0006, 0.4], [0.0016, 0.0024, 0.78], [0.0046, 0.003, 1.02], [HALF, 0.0005, 1]] as const;
  const what = (q: Felt | null): number[] | null => {
    material ??= q?.material ?? null;
    return q && q.material === material ? [q.x, q.y, q.z, q.out.x, q.out.y, q.out.z, ...q.uv, ...q.colour] : null;
  };
  // Felt at both edges only ; what lies between them is between them.
  const strip = (steps: number, at: (k: number, side: number) => Felt | null) => {
    let before = false;
    for (let j = 0; j <= steps; j++) {
      const a = what(at(j / steps, -HALF)), b = what(at(j / steps, HALF));
      if (a && b) {
        for (const [side, up, lit] of ACROSS) {
          const v = a.map((x, i) => x + (b[i]! - x) * (side / HALF + 1) * 0.5) as [number, number, number, number, number, number, number, number, number, number, number];
          pos.push(v[0] + v[3] * up, v[1] + v[4] * up, v[2] + v[5] * up);
          uv.push(v[6], v[7]);
          col.push(v[8] * lit, v[9] * lit, v[10] * lit);
        }
        const n = ACROSS.length, p = pos.length / 3 - n;
        if (before) for (let i = 0; i + 1 < n; i++) { const e = p - n + i, c = p + i; index.push(e, e + 1, c, e + 1, c + 1, c); }
      }
      before = !!a && !!b;
    }
  };
  const top = h * 0.98;
  for (const x of [-w * 0.26, 0, w * 0.26]) strip(18, (k, side) => feel(x - side, { y: 0.17 + (top - 0.17) * k ** 0.6 }));
  strip(20, (k, side) => feel(-w * 0.405 + w * 0.81 * k, { y: 0.19 + side }));
  if (!material || !index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, material);
  m.receiveShadow = true;
  return m;
}

/**
 * The top of a low bookcase or wardrobe in the cut home (engine/home-cut.ts), `y` its height: a bare board from above, it read as a box. So its
 * frame shows as fine joints round the edge and over the doors' meeting, and a little stands on it, as people do: folded blankets and a box, or books and a jar.
 */
export function lowTop(w: number, d: number, y: number, books: boolean): THREE.Group {
  const k = new Kit(), on = new Kit(), line = books ? '#3b231a' : '#7d5f42', J = 0.011, E = Math.min(0.055, w * 0.12, d * 0.12), H = 0.0015, dw = w - E * 2, dd = d - E * 2;
  for (const s of [-1, 1]) {
    k.box(M.trim, dw, H, J, 0, y, (s * dd) / 2, 0, line);
    k.box(M.trim, J, H, dd, (s * dw) / 2, y, 0, 0, line);
  }
  if (w > 0.7) k.box(M.trim, J, H, dd, 0, y, 0, 0, line);
  const group = new THREE.Group(), rnd = seeded(41);
  k.build(group);
  if (w < 0.6 || d < 0.24) return group;
  if (books) {
    const at = stack(on, -w * 0.27, y, 0, rnd, 4);
    jar(on, -w * 0.27, at, 0, 0.035, 0.09, '#e9e2d4');
    jar(on, w * 0.29, y, 0.01, 0.075, 0.2, '#7f918a');
    jar(on, w * 0.29 - 0.17, y, -0.01, 0.05, 0.12, '#d8c7ad');
  } else {
    // Blankets, each folded a little smaller than the one under it; a box with its lid.
    const deep = Math.min(0.36, d * 0.66);
    ['#ece5d8', '#b9785a', '#8f9d93'].forEach((c, i) => on.box(M.small, 0.44 - i * 0.03, 0.055, deep - i * 0.02, -w * 0.24, y + i * 0.056, 0, 0.022, c, 3));
    on.box(M.small, 0.36, 0.17, deep, w * 0.25, y, 0, 0.008, '#c9b795', 2);
    on.box(M.small, 0.38, 0.045, deep + 0.02, w * 0.25, y + 0.17, 0, 0.008, '#ddd0b6', 2);
    on.box(M.small, 0.08, 0.035, 0.003, w * 0.25, y + 0.08, deep / 2 + 0.001, 0, '#6b5c49');
  }
  const things = on.build();
  things.name = 'on-top';
  return group.add(things);
}

/** What stands on a model the code-built piece would have dressed the same. */
const TOPPED: Record<string, (dress: Dress, w: number, h: number, d: number, a: Around, rnd: () => number) => void> = {
  coffee_table: (x, w, h, d, _a, rnd) => onTable(x, w, h, d, rnd), tv_console: onConsole, nightstand: (x, w, h, d, _a, rnd) => bedside(x, w, h, d, rnd),
  fridge: (x, w, h, d) => fridgeHandles(x.kit, w, h, d / 2, 0.028),
};

/** Code-built kinds of many parts that together fill their box. A table or a chair is its top or its seat there. */
const FINE = new Set(['plant', 'sofa', 'armchair', 'tv_console', 'bookshelf', 'fridge', 'bed', 'nightstand', 'wardrobe', 'cabinet', 'island', 'bathtub', 'sink', 'toilet', 'washing_machine']);

/** A piece's drawing in its own frame, and whether it is made of many small parts (the tour shows those as one box). */
export function drawPiece(f: Furniture, a: Around = {}): { obj: THREE.Group; fine: boolean } {
  const [w, h, d] = sizeOf(f), obj = new THREE.Group();
  if (!knownFurnitureKind(f.kind)) return { obj: obj.add(neutralBox(w, h, d)), fine: false };
  if (f.kind === 'shower') return { obj: obj.add(shower(w, h, d)), fine: false };
  // The same piece looks the same on every build, two of a kind a little different.
  let seed = 7;
  for (const c of f.id) seed = (seed * 31 + c.charCodeAt(0)) % 65521;
  const rnd = seeded(seed + 1), dress = new Dress(a.lamps ?? []), model = modelFor(f, a);
  for (let i = 0; i < 3; i++) rnd();
  const own = model && haveModel(model.id) ? modelMeshes(model.id, model.scale) : null;
  if (own) {
    obj.add(own);
    TOPPED[f.kind]?.(dress, w, h, d, a, rnd);
    if (f.kind === 'sofa') {
      const feel = feeler(own), sewn = seams(feel, w, h);
      throwOver(dress, feel, w, d);
      if (sewn) obj.add(sewn);
    }
  } else {
    const k = new Kit(seed, FINE.has(f.kind));
    FURNITURE[f.kind]!(k, w, h, d, a, rnd, dress);
    k.build(obj);
    for (const m of dress.solid) obj.add(m);
  }
  const top = new THREE.Group();
  dress.kit.build(top);
  for (const m of dress.models) top.add(m);
  if (top.children.length) obj.add(dressing(top));
  return { obj, fine: !!own || FINE.has(f.kind) };
}
