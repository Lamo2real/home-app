/**
 * Draws what dresses the walls (wall-plan.ts says what and where; docs/MATERIALS.md "On the walls"). It hangs in each
 * wall's own group, so it sinks with the wall in the dollhouse view and rises with it in the tour, and shows in the
 * real look only. One mesh for all painted woodwork of a wall, one for its curtains, one for its tiles.
 */
import * as THREE from 'three';
import type { Opening } from '../../../../shared/contract';
import { WALL_MARK } from '../light/shaders';
import { drawsPlain } from '../light/no-card';
import { plain, whole } from '../materials/library';
import { M, TRIM, WALL_COLOR } from '../materials/palette';
import { Kit, bothSides, dressing, seeded } from '../materials/shapes';
import { inMetres } from '../materials/uv';
import { mirrorMesh } from './mirror';
import { CASING, type Item, type Near, type Side } from './wall-plan';

const OAK = '#a98962';
/** A window's handle: satin nickel, dark enough to be seen on white paint. */
const HANDLE = '#8d8c89';

/** A box on one side of a wall: from `off` out of its face, `deep` further. x is its middle, y its foot. */
function on(k: Kit, mat: THREE.Material, t: number, s: Side, w: number, h: number, deep: number, x: number, y: number, off = 0, r = 0, colour?: string, steps = 1) {
  k.box(mat, w, h, deep, x, y, s * (t / 2 + off + deep / 2), r, colour, steps);
}

/**
 * A window's frame, set in the wall's middle: a fixed frame, the casement in it, and posts between the lights of a wide
 * one. The pane (engine/build.ts) stands inside it.
 */
export function windowFrame(k: Kit, o: Pick<Opening, 'at' | 'width'>, y0: number, y1: number, room: Side) {
  const x0 = o.at - o.width / 2, x1 = o.at + o.width / 2, w = o.width, h = y1 - y0, white = TRIM.white, F = 0.045, S = 0.04;
  const bar = (bw: number, bh: number, deep: number, x: number, y: number, z = 0) => k.box(M.trim, bw, bh, deep, x, y, z, 0.004, white);
  for (const x of [x0 + F / 2, x1 - F / 2]) bar(F, h, 0.09, x, y0);
  for (const y of [y0, y1 - F]) bar(w - F * 2, F, 0.09, o.at, y);
  const lights = Math.max(1, Math.round((w - 0.1) / 0.75)), each = (w - F * 2) / lights;
  for (let i = 0; i < lights; i++) {
    const a = x0 + F + each * i, b = a + each;
    if (i) bar(0.05, h - F * 2, 0.08, a, y0 + F);
    const ia = a + (i ? 0.022 : 0), ib = b - (i < lights - 1 ? 0.022 : 0), z = room * 0.008;
    for (const x of [ia + S / 2, ib - S / 2]) bar(S, h - F * 2, 0.056, x, y0 + F, z);
    for (const y of [y0 + F, y1 - F - S]) bar(ib - ia - S * 2, S, 0.056, (ia + ib) / 2, y, z);
    // The handle, on the side that opens: a plate screwed on the sash, a neck out of it, and the lever, shut: it points down.
    // Of two that meet, the one that opens first has it: two side by side look like one seen double.
    if (h > 0.6 && (lights < 2 || i % 2)) {
      const x = i % 2 ? ia + S / 2 : ib - S / 2, y = y0 + h * 0.42 + 0.06, face = room * 0.036;
      k.box(M.trim, 0.03, 0.135, 0.009, x, y - 0.0675, face + room * 0.0035, 0.0035, HANDLE);
      k.bar(M.trim, [x, y + 0.012, face], [x, y + 0.012, face + room * 0.044], 0.0085, 10, HANDLE);
      k.box(M.trim, 0.019, 0.132, 0.013, x, y - 0.108, face + room * 0.043, 0.006, HANDLE, 2);
    }
  }
}

/** How far a curtain and its rod hang from the wall's face, m: the folds stay clear of the window board and the frame. */
const HANGS = 0.098;

/** Where fold `u` (0..1 along the cloth) stands, -1 to 1: hung by hand, no two quite as wide. */
const foldAt = (u: number, folds: number, seed: number) => Math.sin(u * folds * Math.PI * 2 + seed + Math.sin(u * 5 + seed) * 0.5);
const foldsIn = (w: number) => Math.max(3, Math.round(w / 0.08));
/** How far under the top of a curtain's place (just under the rod) its cloth begins: it hangs from rings. */
const DROP = 0.021;
/** The rows of points down the cloth, m under its top: close together where it is gathered, and where the tape is sewn on. */
const HEADING = [0, 0.03, 0.074, 0.078, 0.082, 0.16, 0.28, 0.46, 0.7];

/** Cloth hanging in folds: `w` wide, from y0 to y1, its middle `z` from the wall's own middle. At its top it is gathered into narrow pleats on a tape. */
function curtain(w: number, y0: number, y1: number, x: number, z: number, s: Side, seed: number): THREE.BufferGeometry {
  const folds = foldsIn(w), n = folds * 12, h = y1 - DROP - y0, pos: number[] = [], uv: number[] = [], shade: number[] = [], index: number[] = [];
  const down = [...HEADING.filter((d) => d < h * 0.5), h * 0.6, h * 0.8, h], ease = THREE.MathUtils.smoothstep;
  for (const d of down) {
    const v = 1 - d / h, head = 1 - ease(d, 0.05, 0.3), sewn = d > 0.075 && d < 0.081 ? 0.84 : 1;
    let along = 0, px = 0, pz = 0;
    for (let i = 0; i <= n; i++) {
      const u = i / n, wave = foldAt(u, folds, seed), pleat = (0.5 + 0.5 * wave) ** 2.6;
      const deep = (0.03 + 0.006 * Math.sin(u * 9 + seed * 3)) * (0.78 + 0.22 * (1 - v)), gather = 1 - 0.07 * Math.sin(v * Math.PI) - 0.02 * v;
      const X = (u - 0.5) * w * gather, Z = THREE.MathUtils.lerp(wave * deep, -0.013 + 0.032 * pleat, head);
      if (i) along += Math.hypot(X - px, Z - pz);
      px = X; pz = Z;
      // Between two rings the top edge sags a little.
      pos.push(x + X, y0 + v * h - 0.009 * (1 - pleat) * (1 - ease(d, 0, 0.07)), s * (z + Z));
      uv.push(along, v * h);
      // Down between two folds less light gets in, seen from either side.
      const k = (0.62 + 0.38 * Math.min(1, THREE.MathUtils.lerp(0.5 + 0.5 * wave + 0.22, 0.3 + pleat, head))) * sewn;
      shade.push(k, k * 0.99, k * 0.97);
    }
  }
  for (let j = 0; j < down.length - 1; j++) for (let i = 0; i < n; i++) {
    const c = j * (n + 1) + i, d = c + 1, a = c + n + 1, b = a + 1;
    if (s > 0) index.push(a, b, d, a, d, c); else index.push(a, d, b, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return bothSides(inMetres(g));
}

/** A ring on the rod over every pleat, and the hook the cloth hangs from. `y1`: the curtain's place ends there, just under the rod. */
function rings(k: Kit, w: number, y1: number, x: number, z: number, s: Side, seed: number) {
  const folds = foldsIn(w), n = folds * 12, at = (i: number) => foldAt(i / n, folds, seed), rod = y1 + 0.015;
  for (let i = 1; i < n; i++) {
    if (at(i) < 0.7 || at(i) < at(i - 1) || at(i) <= at(i + 1)) continue;
    const X = x + (i / n - 0.5) * w * 0.98;
    k.add(M.trim, new THREE.TorusGeometry(0.018, 0.0028, 6, 16).rotateY(Math.PI / 2 + 0.25 * Math.sin(i * 7 + seed)).translate(X, rod - 0.006, s * z), TRIM.black);
    k.bar(M.trim, [X, rod - 0.023, s * z], [X, y1 - DROP - 0.012, s * (z + 0.014)], 0.0022, 5, TRIM.black);
  }
}

/** A flat shape on a wall, facing the room. `z`: how far out of the wall's face. */
const flat = (g: THREE.BufferGeometry, t: number, s: Side, x: number, y: number, z: number) => (s < 0 ? g.rotateY(Math.PI) : g).translate(x, y, s * (t / 2 + z));

/** A made print: a few plain shapes in quiet colours. */
function print(k: Kit, t: number, s: Side, x: number, y: number, w: number, h: number, n: number) {
  const paper = ['#efe7d8', '#e8e2d6', '#f1ece1'][n % 3]!, z0 = 0.0135;
  let z = z0;
  const lay = (g: THREE.BufferGeometry, colour: string, dx = 0, dy = 0) => { z += 0.0008; k.add(M.small, flat(g, t, s, x + s * dx, y + dy, z), colour); };
  lay(new THREE.PlaneGeometry(w, h), paper);
  const hill = (up: number, amp: number, phase: number) => {
    const g = new THREE.Shape([new THREE.Vector2(-w / 2, -h / 2)]);
    for (let i = 0; i <= 14; i++) { const u = i / 14; g.lineTo(-w / 2 + u * w, -h / 2 + h * (up + amp * Math.sin(u * 4 + phase))); }
    g.lineTo(w / 2, -h / 2);
    return new THREE.ShapeGeometry(g);
  };
  const arch = (r: number, inner: number, foot: number) => {
    const g = new THREE.Shape();
    g.moveTo(-r, -foot); g.lineTo(-r, 0); g.absarc(0, 0, r, Math.PI, 0, true); g.lineTo(r, -foot); g.lineTo(inner, -foot); g.lineTo(inner, 0); g.absarc(0, 0, inner, 0, Math.PI, false); g.lineTo(-inner, -foot);
    return new THREE.ShapeGeometry(g, 20);
  };
  switch (n % 6) {
    case 0: lay(new THREE.CircleGeometry(w * 0.17, 28), '#c9724a', w * 0.12, h * 0.17); lay(hill(0.42, 0.06, 0.5), '#b9c0b4'); lay(hill(0.3, 0.07, 2.4), '#7f9086'); lay(hill(0.17, 0.05, 4), '#4a5b57'); break;
    case 1: for (const [r, i, c] of [[0.36, 0.29, '#b8694a'], [0.27, 0.2, '#d8b48a'], [0.18, 0.11, '#6f7f78'], [0.09, 0.001, '#2f3f46']] as const) lay(arch(w * r, w * i, h * 0.24), c, 0, -h * 0.05); break;
    case 2: lay(new THREE.CircleGeometry(w * 0.24, 32), '#d3a878', -w * 0.1, h * 0.12); lay(new THREE.CircleGeometry(w * 0.17, 32), '#53686b', w * 0.13, -h * 0.02); lay(new THREE.PlaneGeometry(w * 0.5, h * 0.012), '#3a3734', 0, -h * 0.26); break;
    case 3: {
      lay(new THREE.PlaneGeometry(w * 0.012, h * 0.66), '#4d5a45');
      for (let i = 0; i < 9; i++) for (const q of [-1, 1]) {
        const leaf = new THREE.CircleGeometry(w * (0.12 - i * 0.006), 14).scale(1, 0.32, 1).translate(w * 0.115, 0, 0).rotateZ(0.6);
        lay(q < 0 ? leaf.rotateY(Math.PI).scale(1, 1, -1) : leaf, i % 2 ? '#66775a' : '#7c8c6e', 0, -h * 0.26 + i * h * 0.062);
      }
      break;
    }
    case 4: lay(new THREE.PlaneGeometry(w * 0.34, h * 0.5), '#5d6f78', -w * 0.13, h * 0.02); lay(new THREE.PlaneGeometry(w * 0.4, h * 0.22), '#c98f5c', w * 0.08, -h * 0.13); lay(new THREE.CircleGeometry(w * 0.11, 26), '#e2cfae', w * 0.12, h * 0.17); break;
    default: lay(hill(0.52, 0.03, 1), '#cfd6d4'); lay(hill(0.38, 0.09, 3), '#a9b6b6'); lay(hill(0.24, 0.06, 5), '#6c7f83'); lay(hill(0.12, 0.05, 1.4), '#38474c');
  }
}

/** One glazed tile up a wall, metres: the picture has eight of them in 1.2 m. */
const TILE = 0.15;
/** The joint between two tiles and the rounded edge a tile has, m. */
const JOINT = 0.003, BEVEL = 0.0024;
/** The joints' own grey, against the tiles' white: they lie deeper, where less light gets. */
const GROUT = 0.42;
/** How far a tile's glaze is domed: its middle is flat, its sides lean away. */
const DOME = 0.018;
/**
 * How much less light gets to a spot on a wall because of what stands or hangs close to it: most right at it, reaching furthest
 * down below it (the day and the lamps come from above) and least up over it, one running into the other round its corners.
 */
function shaded(by: readonly Near[], x: number, y: number): number {
  let k = 1;
  for (const b of by) {
    const dx = Math.max(b.x0 - x, x - b.x1, 0), up = Math.max(y - b.y1, 0), down = Math.max(b.y0 - y, 0), d = Math.hypot(dx, up + down);
    const under = d ? down / d : 0, over = d ? up / d : 0;
    k *= 1 - (0.3 + 0.18 * under - 0.04 * over) * Math.exp(-d / (0.12 + 0.05 * under - 0.05 * over));
  }
  return k;
}
/**
 * Every tile by itself, with a real joint round it: no two from the kiln are quite the same white, nor set quite as flat, so the
 * window in them breaks from tile to tile. The picture on it is the inside of one of its tiles: its own joints were drawn too
 * small to stand close to. `by`: what is near; the tiles there are cut finer, to grow darker towards it.
 */
function tileFaces(i: { x0: number; x1: number; y0: number; y1: number }, z: number, s: Side, by: readonly Near[]): THREE.BufferGeometry | null {
  const { x0, x1, y0, y1 } = i, a0 = Math.floor(x0 / TILE + 1e-6), a1 = Math.ceil(x1 / TILE - 1e-6), b0 = Math.floor(y0 / TILE + 1e-6), b1 = Math.ceil(y1 / TILE - 1e-6);
  if ((a1 - a0) * (b1 - b0) > 3000) return null; // a wall typed in as long as a street stays plain
  const pos: number[] = [], nor: number[] = [], col: number[] = [], uv: number[] = [], index: number[] = [];
  const quad = (p: number, q: number, w: number, v: number) => { if (s > 0) index.push(p, q, w, p, w, v); else index.push(p, w, q, p, v, w); };
  for (let b = b0; b < b1; b++) for (let a = a0; a < a1; a++) {
    const rnd = seeded(((a * 7919 + b * 104729 + 1e6) % 65521) + 1);
    for (let n = 0; n < 3; n++) rnd();
    const k = 0.915 + 0.095 * rnd() ** 0.7, warm = (rnd() - 0.5) * 0.034, nx = (rnd() - 0.5) * 0.044, ny = (rnd() - 0.5) * 0.044;
    // Where the wall's piece ends in the middle of a tile there is no edge: the next piece carries on.
    const l0 = a * TILE, d0 = b * TILE, l = Math.max(x0, l0), r = Math.min(x1, l0 + TILE), d = Math.max(y0, d0), u = Math.min(y1, d0 + TILE), h = JOINT / 2;
    const own = [l > l0 + 1e-4 ? 0 : 1, r < l0 + TILE - 1e-4 ? 0 : 1, d > d0 + 1e-4 ? 0 : 1, u < d0 + TILE - 1e-4 ? 0 : 1] as const;
    const L = l + h * own[0], R = r - h * own[1], D = d + h * own[2], U = u - h * own[3];
    if (R - L < 0.004 || U - D < 0.004) continue;
    const near = by.filter((q) => l < q.x1 + 0.36 && r > q.x0 - 0.36 && d < q.y1 + 0.2 && u > q.y0 - 0.5);
    // Right over the floor it is darker, as in any corner.
    const foot = d < 0.14, fine = near.length || foot;
    const put = (x: number, y: number, zz: number, tx: number, ty: number, m: number) => {
      const lit = m * (near.length ? shaded(near, x, y) : 1) * (foot ? 1 - 0.34 * Math.exp(-y / 0.04) : 1);
      pos.push(x, y, zz); nor.push(nx + tx, ny + ty, s); col.push(lit * (1 + warm), lit, lit * (1 - warm));
      // Metres on the picture: the middle nine tenths of its tile that has the same place.
      uv.push(l0 + TILE / 2 + (x - l0 - TILE / 2) * 0.9, d0 + TILE / 2 + (y - d0 - TILE / 2) * 0.9);
      return pos.length / 3 - 1;
    };
    const e = Math.min(BEVEL, (R - L) / 3, (U - D) / 3), il = L + e * own[0], ir = R - e * own[1], id = D + e * own[2], iu = U - e * own[3], n = fine ? 4 : 1, grid: number[] = [];
    for (let j = 0; j <= n; j++) for (let q = 0; q <= n; q++) grid.push(put(il + ((ir - il) * q) / n, id + ((iu - id) * j) / n, z, DOME * ((2 * q) / n - 1), DOME * ((2 * j) / n - 1), k));
    for (let j = 0; j < n; j++) for (let q = 0; q < n; q++) { const p = j * (n + 1) + q; quad(grid[p]!, grid[p + 1]!, grid[p + n + 2]!, grid[p + n + 1]!); }
    // Its edge turns down to the joint.
    const inner = [grid[0]!, grid[n]!, grid[(n + 1) * (n + 1) - 1]!, grid[n * (n + 1)]!], low = z - s * 0.0014;
    const outer = ([[L, D, -1, -1], [R, D, 1, -1], [R, U, 1, 1], [L, U, -1, 1]] as const).map(([x, y, q, w]) => put(x, y, low, q * 0.5 * own[q < 0 ? 0 : 1], w * 0.5 * own[w < 0 ? 2 : 3], k * 0.9));
    for (let q = 0; q < 4; q++) quad(outer[q]!, outer[(q + 1) % 4]!, inner[(q + 1) % 4]!, inner[q]!);
    // The joint behind it, as dark as the tile it goes round (else it would shine in a shade).
    if (fine) {
      const back: number[] = [];
      for (let j = 0; j <= n; j++) for (let q = 0; q <= n; q++) { back.push(put(l + ((r - l) * q) / n, d + ((u - d) * j) / n, z - s * 0.0013, 0, 0, GROUT)); }
      // (Nothing of it is seen behind the middle of the tile.)
      for (let j = 0; j < n; j++) for (let q = 0; q < n; q++) if (j === 0 || q === 0 || j === n - 1 || q === n - 1) { const p = j * (n + 1) + q; quad(back[p]!, back[p + 1]!, back[p + n + 2]!, back[p + n + 1]!); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.normalizeNormals();
  g.userData.laid = true;
  return inMetres(g);
}
/** The wall behind the tiles, in the joints' colour: one spot of the picture, the middle of a tile. */
function joints(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const n = g.getAttribute('position').count;
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).fill(TILE / 2), 2));
  g.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: n * 3 }, (_, i) => GROUT * [1, 0.985, 0.955][i % 3]!), 3));
  return inMetres(g);
}
/** What of a wall's own things keeps light off the tiles round it. */
function besideTiles(items: readonly Item[], s: Side): Near[] {
  return items.flatMap((i): Near[] => {
    if (!('s' in i) || i.s !== s) return [];
    if (i.k === 'ledge') return [{ x0: i.x - i.w / 2, x1: i.x + i.w / 2, y0: i.y - 0.02, y1: i.y + 0.02 }, { x0: i.x - 0.1, x1: i.x + 0.14, y0: i.y - 0.46, y1: i.y - 0.05 }];
    if (i.k === 'mirror') return [{ x0: i.x - i.w / 2, x1: i.x + i.w / 2, y0: i.y, y1: i.y + i.h }];
    if (i.k === 'towels') return [{ x0: i.x - 0.24, x1: i.x + 0.24, y0: i.y - 0.42, y1: i.y }];
    return [];
  });
}

/**
 * A towel folded in three and hung over a rail at height `y`: thick, round at its folds, falling nearly flat as a folded one
 * does, so its hem is one straight thick edge from every side, with the flat woven band towels have. `front`, `back`: how far it hangs down on either side.
 */
function towel(k: Kit, x: number, y: number, z: number, w: number, front: number, back: number, s: Side, colour: string, seed: number, loose = 0) {
  const R = 0.02, THICK = 0.0105, ROUND = 40, over = Math.PI * R, all = back + over + front, rows: number[] = [];
  // Where along its length it is worked out: close together over the rail, at the band and at both hems.
  const hem = [0, 0.0005, 0.004, 0.012, 0.03], BAND = [0.062, 0.066, 0.096, 0.1];
  for (const v of [...hem, ...BAND]) rows.push(v, all - v);
  for (let i = 0; i <= 8; i++) rows.push(back + (over * i) / 8);
  for (let i = 1; i < 9; i++) rows.push(0.1 + ((back - 0.1) * i) / 9, back + over + ((front - 0.1) * i) / 9);
  rows.sort((a, b) => a - b);
  const pos: number[] = [], uv: number[] = [], col: number[] = [], index: number[] = [], ink = new THREE.Color(colour), linen = new THREE.Color('#f1ece3');
  rows.forEach((at, j) => {
    const up = at - back, side = up < 0 ? -1 : up > over ? 1 : 0, turn = THREE.MathUtils.clamp(up / over, 0, 1) * Math.PI;
    const down = side < 0 ? -up : side > 0 ? up - over : 0, end = Math.min(at, all - at), low = down / front;
    // The middle of the cloth here, and which way is out of it.
    const cy = Math.sin(turn) * R - down, cz = -Math.cos(turn) * R * (1 - 0.3 * Math.min(1, down / 0.12)), ny = Math.sin(turn), nz = -Math.cos(turn);
    const band = end > 0.064 && end < 0.098, thin = (0.55 + 0.45 * Math.sqrt(Math.min(1, end / 0.012))) * Math.min(1, end / 0.0005) * (band ? 0.8 : 1);
    for (let i = 0; i <= ROUND; i++) {
      const a = (i / ROUND) * Math.PI * 2, c = Math.cos(a), t = Math.sin(a), u = Math.sign(c) * Math.abs(c) ** 0.45;
      // Two folds lie on top of each other near one edge: a step in the cloth; and it sways.
      const step = 0.004 * (THREE.MathUtils.smoothstep(u, -0.52, -0.4) - THREE.MathUtils.smoothstep(u, 0.5, 0.56) * 0.6);
      const wave = (0.0012 + 0.0016 * low) * (Math.sin(u * 4.2 + seed) + 0.55 * Math.sin(u * 8.6 + seed * 2.3 + low * 1.4)) * (side || 0.25)
        // Hung up by one hand: it falls in soft folds, deeper the further down.
        + loose * low ** 0.6 * (Math.sin(u * 6.4 + seed + low * 0.5) + 0.45 * Math.sin(u * 13 + seed * 1.7 - low * 0.8)) * side;
      const out = Math.sign(t) * Math.abs(t) ** 0.6 * (THICK + (t > 0 ? step : 0)) * thin + wave * (side ? side * nz : 1);
      const wide = (w / 2) * (1 - 0.02 * Math.sin(Math.min(1, low * 1.1) * Math.PI) - 9 * loose * Math.min(1, low) ** 0.8);
      pos.push(x + u * wide, y + cy + ny * out, z + s * (cz + nz * out));
      uv.push(u * wide + (t < 0 ? 0.4 : 0), at);
      // Less light in the hollows, at its edges and on the side to the wall.
      const lit = (0.86 + 0.14 * THREE.MathUtils.clamp(0.5 + (wave * (side || 1)) / (0.012 + 2.4 * loose), 0, 1) - (loose ? 0.16 * THREE.MathUtils.clamp(0.4 - (wave * (side || 1)) / (3 * loose), 0, 1) : 0)) * (t < 0 ? 0.72 : 1) * (band ? 0.86 : 1) * (Math.abs(u + 0.46) < 0.05 && t > 0 ? 0.8 : 1);
      col.push((ink.r / linen.r) * lit, (ink.g / linen.g) * lit, (ink.b / linen.b) * lit);
      if (j && i) { const n = ROUND + 1, p = j * n + i, q = p - n; if (s > 0) index.push(q - 1, p - 1, p, q - 1, p, q); else index.push(q - 1, p, p - 1, q - 1, q, p); }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  k.add(M.linen, inMetres(g));
}

/** The soft dark round the foot of something small that stands on a board of this colour. */
function under(k: Kit, board: string, x: number, y: number, z: number, r: number, wide: number) {
  const g = new THREE.RingGeometry(r * 0.9, r + wide, 20, 3).rotateX(-Math.PI / 2), p = g.getAttribute('position'), c = new THREE.Color(board), col: number[] = [];
  for (let i = 0; i < p.count; i++) { const q = (Math.hypot(p.getX(i), p.getZ(i)) - r * 0.9) / (r * 0.1 + wide), m = 1 - 0.5 * (1 - q) ** 2; col.push(c.r * m, c.g * m, c.b * m); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  k.add(M.trim, g.translate(x, y, z));
}

/** Cloth in the round: `at(v, a)` is a point of it `v` (0..1) of the way down and `a` round it, and how much light reaches there. */
function tube(k: Kit, rows: number, n: number, s: Side, colour: string, at: (v: number, a: number) => readonly [x: number, y: number, z: number, lit: number]) {
  const pos: number[] = [], uv: number[] = [], col: number[] = [], index: number[] = [], ink = new THREE.Color(colour), linen = new THREE.Color('#f1ece3');
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= n; i++) {
    const [x, y, z, lit] = at(j / rows, (i / n) * Math.PI * 2);
    pos.push(x, y, z);
    uv.push((i / n) * 0.9, -y);
    col.push((ink.r / linen.r) * lit, (ink.g / linen.g) * lit, (ink.b / linen.b) * lit);
    if (j && i) { const p = j * (n + 1) + i, q = p - n - 1; if (s > 0) index.push(q - 1, q, p, q - 1, p, p - 1); else index.push(q - 1, p, q, q - 1, p - 1, p); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  k.add(M.linen, inMetres(g));
}

/**
 * A coat hung by its collar on a peg: the shoulders fall, the cloth gathers under the peg and opens into deep uneven folds
 * towards a hem that is not level; a collar, a front that laps over with buttons, and two empty sleeves that lie on its front.
 */
function coat(k: Kit, t: number, s: Side, x: number, y: number, long: number, colour: string, seed: number) {
  const ease = THREE.MathUtils.smoothstep, z0 = t / 2;
  /** Half its width and half its depth, `d` metres under the peg. */
  const wide = (d: number) => 0.045 + 0.045 * ease(d, 0, 0.05) + 0.075 * ease(d, 0.04, 0.24) - 0.016 * ease(d, 0.26, 0.5) + 0.04 * ease(d, 0.5, long);
  const deep = (d: number) => 0.022 + 0.018 * ease(d, 0, 0.12) + 0.024 * ease(d, 0.2, long);
  // Folds: a few, no two alike, running down and slowly wandering. Round on top and creased between, as heavy cloth hangs.
  const round = (q: number) => 2 * Math.abs(Math.sin(q)) ** 0.65 - 1;
  const fold = (a: number, d: number) => 0.6 * round(a * 1.5 + seed + d * 0.6) + 0.42 * round(a * 3.5 + seed * 2.7 - d * 0.9) + 0.2 * Math.sin(a * 11 + seed * 4.1 + d * 2.3);
  tube(k, 28, 60, s, colour, (v, a) => {
    const d = v * long, c = Math.cos(a), q = Math.sin(a), f = fold(a, d), amp = 0.006 + 0.026 * ease(d, 0.1, long), front = q > 0;
    const w = wide(d), px = c * (w + f * amp * 0.7);
    // The front laps over: a step in the cloth a little to one side, and a shadow in it.
    const lap = front ? 0.009 * ease(px, -0.034, -0.028) : 0, seam = front && d > 0.16 ? Math.exp(-(((px + 0.034) / 0.006) ** 2)) : 0;
    const pz = Math.max(0.004, 0.012 + deep(d) + q * deep(d) + (front ? f * amp : 0) + lap);
    const hem = 0.018 * Math.sin(a * 2 + seed) + 0.008 * f;
    return [x + px, y - d - hem * ease(d, long * 0.6, long), s * (z0 + pz), (0.8 + 0.2 * THREE.MathUtils.clamp(0.55 + f * 0.6, 0, 1)) * (front ? 1 : 0.6) * (1 - 0.5 * seam) * (v > 0.975 ? 0.8 : 1)];
  });
  // The collar, turned down round the neck and longer in front.
  tube(k, 6, 40, s, colour, (v, a) => {
    const c = Math.cos(a), q = Math.sin(a), point = q > 0 ? Math.abs(c) ** 0.7 * 0.055 * Math.min(1, q * 2) : 0, d = 0.012 + v * (0.055 + point), w = wide(d) + 0.006 + 0.012 * v;
    return [x + c * w, y - d + 0.012, s * (z0 + 0.012 + deep(d) + q * (deep(d) + 0.008 + 0.006 * v)), (v > 0.9 ? 0.7 : 0.94)];
  });
  for (const d of [0.27, 0.4, 0.53]) if (d < long - 0.18) {
    const z = 0.012 + 2 * deep(d) + 0.02;
    k.add(M.small, new THREE.CylinderGeometry(0.0105, 0.0105, 0.006, 14).rotateX(Math.PI / 2).translate(x - 0.008, y - d, s * (z0 + z)), '#2c241d');
  }
  // The sleeves: empty, so nearly flat. They come out of the shoulders and lie on the coat's own front all the way down, creased at
  // the elbow; one hangs a little longer than the other.
  for (const q of [-1, 1]) {
    const len = Math.min(0.62, long * 0.72) + (q > 0 ? 0.015 : 0);
    tube(k, 24, 20, s, colour, (v, a) => {
      const c = Math.cos(a), o = Math.sin(a), d = 0.045 + v * len, w = wide(d);
      const bend_ = Math.sin(v * 30 + seed + c * 2.2) * 0.006 * Math.exp(-(((v - 0.5) / 0.16) ** 2)) + 0.004 * Math.sin(a * 2 + v * 9 + seed);
      const r = 0.022 + 0.036 * ease(v, 0, 0.2) - 0.014 * v + bend_, in_ = 0.05 + 0.082 * ease(v, 0, 0.3) + 0.01 * Math.sin(v * 3 + seed), px = in_ + c * r;
      // Where the coat's front is behind this part of the sleeve.
      const turn = Math.acos(Math.min(1, in_ / w)), out = Math.max(0, fold(q > 0 ? turn : Math.PI - turn, d)) * (0.006 + 0.026 * ease(d, 0.1, long));
      const front = 0.016 + deep(d) * (1 + Math.sqrt(Math.max(0, 1 - (px / (w + 0.03)) ** 2))) + out;
      const lit = (0.8 + 0.2 * THREE.MathUtils.clamp(0.5 + bend_ * 80, 0, 1)) * (1 - 0.4 * Math.exp(-(((Math.abs(c) - 1) / 0.12) ** 2))) * (o < 0 ? 0.7 : 1) * (v > 0.965 ? 0.7 : 1);
      return [x + q * px, y - d - (1 - Math.abs(c)) * 0.004, s * (z0 + Math.max(0.004, front - 0.006 + (o > 0 ? o : o * 0.2) * r * 0.62 * ease(v, -0.05, 0.16))), lit];
    });
  }
}

/** As dull as the wall it lies on: with the woodwork's own sheen its far edge was paler than the wall, and a picture stood in a bright square. */
const SHADE = plain(whole(new THREE.MeshStandardMaterial({ roughness: 0.92 })), WALL_COLOR.inside, 0.92, WALL_MARK);

/**
 * The soft shade on the wall round a thing that stands out of it: dark in the corner where the two meet, gone `reach` m further out. In the
 * wall's own paint, on the mesh of what is painted white, so it costs no draw. `sides`: how dark at the left, right, top and bottom (0: none).
 */
function halo(k: Kit, t: number, s: Side, x0: number, x1: number, y0: number, y1: number, reach: number, sides: readonly [number, number, number, number]) {
  if (drawsPlain()) return;
  const pos: number[] = [], shade: number[] = [], wall = new THREE.Color(WALL_COLOR.inside), z = s * (t / 2 + 0.0015);
  // Four steps out: it falls off fast at first, as light does in a corner, and ends in nothing.
  const rings = [0, 0.18, 0.48, 1].map((q, i) => ({ d: q * reach, k: [1, 0.56, 0.18, 0][i]! })), out = sides.map((v) => (v ? 1 : 0));
  const at = (d: number) => [[x0 - d * out[0]!, y0 - d * out[3]!], [x1 + d * out[1]!, y0 - d * out[3]!], [x1 + d * out[1]!, y1 + d * out[2]!], [x0 - d * out[0]!, y1 + d * out[2]!]] as const;
  for (let r = 0; r < 3; r++) {
    const a = at(rings[r]!.d), b = at(rings[r + 1]!.d);
    for (const [i, side] of [[0, 3], [1, 1], [2, 2], [3, 0]] as const) {
      const dark = sides[side]!, j = (i + 1) % 4;
      if (!dark) continue;
      const c = [[a[i]!, r], [b[i]!, r + 1], [b[j]!, r + 1], [a[j]!, r]] as const;
      for (const q of s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
        const [p, ring] = c[q]!, v = 1 - dark * rings[ring]!.k;
        pos.push(p[0], p[1], z); shade.push(wall.r * v, wall.g * v * (0.985 + 0.015 * v), wall.b * v * (0.96 + 0.04 * v));
      }
    }
  }
  if (!pos.length) return;
  const g = new THREE.BufferGeometry(), n = pos.length / 3;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [0, 0, s]).flat(), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
  g.setIndex([...Array(n).keys()]); // as the boxes beside it: the kit would unpick them all for one shape without, and forget which is a door's leaf
  k.add(SHADE, g);
}

function draw(k: Kit, i: Item, t: number, seed: number, all: readonly Item[]) {
  const white = TRIM.white;
  switch (i.k) {
    case 'skirt': {
      const w = i.x1 - i.x0, x = (i.x0 + i.x1) / 2;
      on(k, M.trim, t, i.s, w, 0.09, 0.014, x, 0, 0, 0.005, white);
      return;
    }
    case 'casing': {
      const w = i.x1 - i.x0, c = CASING, deep = 0.016, r = 0.004;
      for (const x of [i.x0 - c / 2 + 0.006, i.x1 + c / 2 - 0.006]) on(k, M.trim, t, i.s, c, i.y1 - i.y0 + c - 0.006, deep, x, i.y0, 0, r, white);
      on(k, M.trim, t, i.s, w - 0.012, c, deep, (i.x0 + i.x1) / 2, i.y1 - 0.006, 0, r, white);
      halo(k, t, i.s, i.x0 - c + 0.006, i.x1 + c - 0.006, i.y0, i.y1 + c - 0.006, 0.055, [0.4, 0.4, 0.28, 0]);
      return;
    }
    case 'lining': {
      const w = i.x1 - i.x0, b = 0.014, deep = t + 0.004;
      for (const x of [i.x0 + b / 2, i.x1 - b / 2]) k.box(M.trim, b, i.y1, deep, x, 0, 0, 0, white);
      k.box(M.trim, w - b * 2, b, deep, (i.x0 + i.x1) / 2, i.y1 - b, 0, 0, white);
      // Where two floors meet: an oak strip over the seam.
      if (i.sill) k.box(M.trim, w - b * 2, 0.01, Math.min(deep, 0.12), (i.x0 + i.x1) / 2, 0, 0, 0.005, OAK);
      return;
    }
    case 'leaf': {
      const w = i.x1 - i.x0, x = (i.x0 + i.x1) / 2, off = 0.024, deep = 0.038, face = off + deep, rail = 0.105, r = 0.003, before = k.leaf;
      k.leaf = Math.round(i.x0 * 100) * 2 + (i.s > 0 ? 1 : 0) + 100_000; // its own number in this wall
      on(k, M.trim, t, i.s, w, i.y1 - 0.01, deep, x, 0.01, off, 0.002, white);
      // Two panels in their frame.
      for (const q of [-1, 1]) on(k, M.trim, t, i.s, rail, i.y1 - 0.01, 0.008, x + q * (w - rail) / 2, 0.01, face, r, white);
      for (const [y, h] of [[0.01, 0.2], [0.86, 0.14], [i.y1 - rail, rail]] as const) on(k, M.trim, t, i.s, w - rail * 2, h, 0.008, x, y, face, r, white);
      const lock = i.hinge === 'x0' ? i.x1 - 0.06 : i.x0 + 0.06, in_ = i.hinge === 'x0' ? -1 : 1, z = (d: number) => i.s * (t / 2 + face + 0.008 + d);
      k.box(M.trim, 0.042, 0.19, 0.007, lock, 0.93, z(0.0035), 0.003, TRIM.steel);
      k.bar(M.trim, [lock, 1.05, z(0)], [lock, 1.05, z(0.045)], 0.009, 10, TRIM.steel);
      k.bar(M.trim, [lock, 1.05, z(0.043)], [lock + in_ * 0.12, 1.05, z(0.043)], 0.009, 10, TRIM.steel);
      k.leaf = before;
      return;
    }
    case 'board': {
      const w = i.x1 - i.x0, x = (i.x0 + i.x1) / 2, thick = 0.028, from = 0.03, z = i.s * (from + t / 2) / 2;
      k.box(M.trim, w, thick, Math.max(0.01, t / 2 - from), x, i.y - 0.002, z, 0, white);
      on(k, M.trim, t, i.s, w + 0.14, thick, 0.05, x, i.y - 0.002, 0, 0.007, white);
      on(k, M.trim, t, i.s, w + 0.1, 0.045, 0.013, x, i.y - 0.047, 0, 0.003, white);
      // Under the board, which stands out 5 cm, it is darkest.
      halo(k, t, i.s, x - w / 2 - 0.05, x + w / 2 + 0.05, i.y - 0.047, i.y, 0.1, [0.25, 0.25, 0, 0.5]);
      return;
    }
    case 'radiator': {
      const w = i.x1 - i.x0, h = i.y1 - i.y0, x = (i.x0 + i.x1) / 2, c = TRIM.radiator, n = Math.max(3, Math.round(w / 0.042));
      on(k, M.trim, t, i.s, w, h, 0.05, x, i.y0, 0.03, 0.008, c);
      for (let j = 0; j < n; j++) on(k, M.trim, t, i.s, 0.024, h - 0.05, 0.009, i.x0 + (w / n) * (j + 0.5), i.y0 + 0.025, 0.079, 0.0045, c);
      on(k, M.trim, t, i.s, w - 0.03, 0.004, 0.034, x, i.y1, 0.038, 0, TRIM.line);
      halo(k, t, i.s, i.x0, i.x1, i.y0, i.y1, 0.14, [0.3, 0.3, 0.2, 0.42]);
      // Its valve and the pipe down to the floor.
      const z = i.s * (t / 2 + 0.055), v = i.x1 + 0.03;
      k.bar(M.trim, [i.x1 - 0.01, i.y0 + 0.045, z], [v, i.y0 + 0.045, z], 0.008, 8, TRIM.steel);
      k.bar(M.trim, [v, 0, z], [v, i.y0 + 0.05, z], 0.0075, 8, c);
      if (h > 0.2) k.box(M.trim, 0.036, 0.05, 0.036, v, i.y0 + 0.045, z, 0.01, white);
      return;
    }
    case 'rod': {
      const z = i.s * (t / 2 + HANGS);
      k.bar(M.trim, [i.x0, i.y, z], [i.x1, i.y, z], 0.0095, 10, TRIM.black);
      for (const x of [i.x0, i.x1]) k.add(M.trim, new THREE.SphereGeometry(0.017, 12, 8).translate(x, i.y, z), TRIM.black);
      for (const x of [i.x0 + 0.05, ...(i.mid ?? []), i.x1 - 0.05]) k.bar(M.trim, [x, i.y, i.s * (t / 2)], [x, i.y, z], 0.006, 8, TRIM.black);
      return;
    }
    case 'curtain': {
      const w = i.x1 - i.x0, x = (i.x0 + i.x1) / 2, z = t / 2 + HANGS, own = seed + i.x0 * 3.1;
      k.add(M.curtain, curtain(w, i.y0, i.y1, x, z, i.s, own));
      if (!drawsPlain()) rings(k, w, i.y1, x, z, i.s, own);
      return;
    }
    case 'switch':
      on(k, M.trim, t, i.s, 0.082, 0.082, 0.009, i.x, i.y - 0.041, 0, 0.003, '#f7f5f1');
      on(k, M.trim, t, i.s, 0.052, 0.052, 0.004, i.x, i.y - 0.026, 0.009, 0.0015, '#ffffff');
      return;
    case 'socket': {
      on(k, M.trim, t, i.s, 0.155, 0.082, 0.009, i.x, i.y - 0.041, 0, 0.003, '#f7f5f1');
      for (const q of [-1, 1]) {
        k.add(M.trim, flat(new THREE.CircleGeometry(0.0205, 20), t, i.s, i.x + q * 0.036, i.y, 0.0095), '#d9d5cc');
        for (const e of [-1, 1]) k.add(M.trim, flat(new THREE.CircleGeometry(0.0032, 8), t, i.s, i.x + q * 0.036 + e * 0.0095, i.y, 0.0102), '#3a3734');
      }
      return;
    }
    case 'tiles': {
      const g = new THREE.BoxGeometry(i.x1 - i.x0, i.y1 - i.y0, 0.009).translate((i.x0 + i.x1) / 2, (i.y0 + i.y1) / 2, i.s * (t / 2 + 0.0045));
      g.userData.laid = true;
      // Without a graphics card the tiles are the wall's own picture, as they were.
      const faces = drawsPlain() ? null : tileFaces(i, i.s * (t / 2 + 0.0106), i.s, [...(i.by ?? []), ...besideTiles(all, i.s)]);
      k.add(M.tileWall, faces ? joints(g) : g);
      if (faces) k.add(M.tileWall, faces);
      return;
    }
    case 'art': {
      const b = 0.018, frame = [TRIM.black, OAK, '#f1eee8'][i.n % 3]!, { x, y, w, h } = i;
      for (const q of [-1, 1]) {
        on(k, M.trim, t, i.s, b, h, 0.024, x + q * (w - b) / 2, y - h / 2, 0.002, 0.002, frame);
        on(k, M.trim, t, i.s, w - b * 2, b, 0.024, x, y + q * (h - b) / 2 - b / 2, 0.002, 0.002, frame);
      }
      on(k, M.trim, t, i.s, w - b, h - b, 0.01, x, y - (h - b) / 2, 0.002, 0, '#f6f3ec');
      halo(k, t, i.s, x - w / 2, x + w / 2, y - h / 2, y + h / 2, 0.06, [0.24, 0.24, 0.1, 0.36]);
      print(k, t, i.s, x, y, w * 0.68, h * 0.72, i.n);
      return;
    }
    case 'mirror':
      on(k, M.trim, t, i.s, i.w, i.h, 0.02, i.x, i.y, 0.002, 0.003, TRIM.black);
      return; // its glass: drawDressing
    case 'towels': {
      const z = i.s * (t / 2 + 0.07);
      k.bar(M.chrome, [i.x - 0.29, i.y, z], [i.x + 0.29, i.y, z], 0.009, 10);
      for (const q of [-1, 1]) k.bar(M.chrome, [i.x + q * 0.27, i.y, i.s * (t / 2)], [i.x + q * 0.27, i.y, z], 0.012, 10);
      towel(k, i.x - 0.12, i.y, z, 0.27, 0.56, 0.545, i.s, '#eae3d5', 3, 0.0045);
      towel(k, i.x + 0.155, i.y, z, 0.2, 0.42, 0.408, i.s, '#7f9a8f', 8, 0.005);
      return;
    }
    case 'ledge': {
      // An oak shelf on two brackets, with what stands by a bath; under it a rail with a towel over it.
      const { x, y, w } = i, deep = 0.13, z = (d: number) => i.s * (t / 2 + 0.01 + d);
      on(k, M.trim, t, i.s, w, 0.022, deep, x, y, 0.01, 0.004, OAK);
      for (const q of [-1, 1]) on(k, M.trim, t, i.s, 0.014, 0.026, 0.1, x + q * (w / 2 - 0.07), y - 0.026, 0.01, 0.003, TRIM.black);
      k.bar(M.trim, [x - w / 2 + 0.07, y - 0.045, z(0.085)], [x + w / 2 - 0.07, y - 0.045, z(0.085)], 0.007, 10, TRIM.black);
      const top = y + 0.022, put = (dx: number, profile: [number, number][], colour: string, d = 0.065) => {
        k.turned(M.small, profile, x + dx * w, top, z(d), 32, colour);
        under(k, OAK, x + dx * w, top + 0.0006, z(d), profile[1]![0], 0.02);
      };
      const bottle = (r: number, h: number): [number, number][] => [[0.001, 0], [r, 0.002], [r, h * 0.66], [r * 0.97, h * 0.69], [r * 0.86, h * 0.725], [r * 0.66, h * 0.752], [r * 0.45, h * 0.768], [r * 0.36, h * 0.79], [r * 0.36, h * 0.86], [r * 0.52, h * 0.862], [r * 0.52, h * 0.99], [r * 0.48, h], [0.001, h]];
      put(-0.38, bottle(0.031, 0.2), '#6b4326'); put(-0.26, bottle(0.029, 0.165), '#e9e4d8', 0.075); put(-0.155, bottle(0.024, 0.13), '#8fa195', 0.06);
      put(0.02, [[0.001, 0], [0.036, 0], [0.038, 0.085], [0.033, 0.085], [0.031, 0.01], [0.001, 0.01]], '#c9b9a2');
      for (const [a, c] of [[-0.35, '#5c8d9c'], [0.3, '#e6e1d6']] as const) k.bar(M.small, [x + 0.02 * w, top + 0.02, z(0.065)], [x + 0.02 * w + a * 0.07, top + 0.17, z(0.075)], 0.0045, 8, c);
      // Three rolled hand towels, their layers showing at the ends.
      const roll = [[0.001, 0.052], [0.006, 0.054], [0.0085, 0.05], [0.011, 0.055], [0.016, 0.055], [0.0185, 0.05], [0.021, 0.055], [0.0265, 0.054], [0.0285, 0.049], [0.031, 0.053], [0.035, 0.05], [0.0368, 0.043]] as const;
      const profile = [...roll, ...[...roll].reverse().map(([r, v]) => [r, -v] as const)].reverse().map(([r, v]) => new THREE.Vector2(r, v));
      for (const [dx, dy, c, turn] of [[0.24, 0.036, '#e9dfcd', 0.4], [0.375, 0.036, '#8faea4', 2], [0.307, 0.097, '#fbf6ec', 1.1]] as const) k.add(M.linen, new THREE.LatheGeometry(profile, 24).rotateY(turn).rotateX(Math.PI / 2).translate(x + dx * w, top + dy, z(0.066)), c);
      towel(k, x + 0.02, y - 0.045, z(0.085), 0.3, 0.45, 0.438, i.s, '#b5836a', 5, 0.0075);
      return;
    }
    case 'coats': {
      on(k, M.trim, t, i.s, i.w, 0.09, 0.018, i.x, i.y - 0.045, 0, 0.004, OAK);
      const n = Math.max(3, Math.round(i.w / 0.2));
      const peg = (j: number) => i.x - i.w / 2 + (i.w / n) * (j + 0.5);
      for (let j = 0; j < n; j++) k.bar(M.trim, [peg(j), i.y, i.s * (t / 2 + 0.016)], [peg(j), i.y + 0.012, i.s * (t / 2 + 0.075)], 0.009, 10, TRIM.black);
      coat(k, t, i.s, peg(0) + 0.05, i.y + 0.01, 0.92, '#a98658', 1);
      if (n > 3) coat(k, t, i.s, peg(2) + 0.02, i.y + 0.01, 0.78, '#35424e', 2.6);
      // A cloth bag on the last one.
      const bx = peg(n - 1), z = i.s * (t / 2 + 0.05), ease = THREE.MathUtils.smoothstep;
      k.pipe(M.small, [[bx - 0.09, i.y - 0.31, z], [bx - 0.045, i.y - 0.1, z], [bx, i.y + 0.02, z], [bx + 0.045, i.y - 0.1, z], [bx + 0.09, i.y - 0.31, z]], 0.007, 6, '#d8cdb8');
      // Half empty: its mouth sags between the straps, it creases there, and what is in it lies at the bottom.
      tube(k, 18, 40, i.s, '#cfc3ac', (v, a) => {
        const c = Math.cos(a), q = Math.sin(a), side = Math.sign(c) * Math.abs(c) ** 0.45, full = ease(v, 0.25, 0.8) * (1 - ease(v, 0.86, 1));
        const crease = (0.009 * Math.sin(c * 9 + v * 5) + 0.006 * Math.sin(c * 17 - v * 8 + 1)) * (1 - 0.6 * v) * ease(v, 0, 0.1);
        const wide = 0.135 + 0.022 * v - 0.02 * ease(v, 0.9, 1), deep = 0.012 + 0.036 * full;
        const sag = (0.026 * (1 - Math.min(1, Math.abs(Math.abs(side) - 0.62) * 2.4)) - 0.024) * (1 - v) + 0.012 * v * (1 - side * side);
        return [bx + side * wide, i.y - 0.3 - v * 0.34 + sag, i.s * (t / 2 + Math.max(0.004, 0.05 + q * deep + (q > 0 ? crease : 0))), (0.84 + 0.16 * THREE.MathUtils.clamp(0.5 + crease * 60, 0, 1)) * (v < 0.04 ? 0.8 : 1) * (q < 0 ? 0.7 : 1)];
      });
    }
  }
}

/** What stands out from the wall less than this throws no shadow, m: of a picture only the rim would, a hollow square on the wall. */
const FLAT = 0.03;

/** One wall's dressing as a group to hang in it; null when there is none. `t`: how thick the wall is. */
export function drawDressing(items: readonly Item[], t: number, seed: number): THREE.Group | null {
  if (!items.length) return null;
  const k = new Kit(seed);
  for (const i of items) {
    k.with = i.k === 'leaf' ? (i.hinge === 'x0' ? i.x0 - 0.05 : i.x1 + 0.05) : null;
    draw(k, i, t, seed, items);
  }
  const g = k.build();
  for (const i of items) if (i.k === 'mirror') {
    const glass = mirrorMesh(i.w - 0.016, i.h - 0.016, i.room);
    glass.position.set(i.x, i.y + i.h / 2, i.s * (t / 2 + 0.024));
    glass.rotation.y = i.s > 0 ? 0 : Math.PI;
    g.add(glass);
  }
  g.name = 'dressing';
  // None of it throws a shadow of its own; what stands far enough out from the wall is in the home's one shadow (light/caster.ts).
  g.traverse((o) => { o.castShadow = false; const m = (o as THREE.Mesh).material; if (m === M.curtain || m === M.trim) o.userData.leans = t / 2 + FLAT; });
  return dressing(g);
}
