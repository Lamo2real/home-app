/**
 * The ground of the street (docs/STREET.md "The ground"): the carriageway, the pavement 12 cm over it, a granite kerb
 * between them, painted lines, drains and covers, and the plain ground further out. Where the road ends is a map of
 * distances, so its edge is a clean curve however close you stand. Up close the ground wears tiling pictures; from
 * high up, where there is a photo from above, it is green where the photo is. Past the near part lie flat streets and green.
 */
import * as THREE from 'three';
import type { GroundPhoto } from '../../lib/aerial';
import { FINE, groundNet, RECESS, wallFoot } from '../../lib/street-ground';
import { groundAt, ownHouses, type AreaKind, type P2, type StreetSpec } from '../../lib/street-spec';
import { KERB_M } from '../../lib/street-sizes';
import { drawsPlain } from '../light/no-card';
import { reliefZ } from '../pictures/squeeze';
import { GROUND_FILES, layers, picture, plainLayers, setOf } from './assets';
import { boundsOf } from './houses';
import { outside, type Quality, type StreetLight } from './light';
import { areaOf, contours, EDGE_RAMP, fillRing, hasKerb, readMap, roadMap, shareRing, simplify, toLine, type Area } from './maps';

export { KERB_M, wallFoot };
const LAYERS = ['asphalt', 'slabs', 'setts', 'gravel', 'grass'] as const;
/** Metres one picture covers, its own mean colour, and the colour it should have here. */
const TILE = { asphalt: [2.5, '#747473', '#5e5f60'], slabs: [1.8, '#908c85', '#a29d95'], setts: [1, '#8a8680', '#85817b'], gravel: [2, '#aeaaa1', '#a2998a'], grass: [1.4, '#5e6a3a', '#5b6146'] } as const;
/** Kinds of ground that are no picture but a look of their own, in the order of their place in `stOver`. */
const OWN_LOOK: readonly AreaKind[] = ['bed', 'water', 'rock'];
/** The most pieces of line all car parks of one street are painted with. */
const BAY_PIECES = 1500;
const inside = (ring: readonly P2[], [x, y]: P2): boolean => ring.reduce((odd, a, i) => { const b = ring[(i + 1) % ring.length]!; return a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) ? !odd : odd; }, false);
const lin = (hex: string) => new THREE.Color(hex);

type Mesh = { p: number[]; n: number[]; a: number[]; i: number[] };
const mesh = (m: Mesh, name: string, size: number): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.n, 3));
  g.setAttribute(name, new THREE.Float32BufferAttribute(m.a, size));
  g.setIndex(m.i);
  return g;
};

/**
 * What a road is made of and what years do to it: chips of stone in the tar, long thin cracks that were filled with tar, small holes cut square and
 * closed again, a joint where the parking lane was laid on its own, grey-brown dirt that the rain leaves by the kerb. All of it fine or with a
 * sharp edge: broad soft clouds look like soot, and like the shadow of a house.
 */
/**
 * A pavement is laid in strips: slabs where people walk, small stones between them and the houses. Here and there somebody dug, and closed the hole
 * with asphalt, straight along the joints.
 */
const PAVED = /* glsl */ `if (vLevel > 0.5 && stKerb < 7.0) {
    float e = 0.02 + 0.5 * fwidth(stKerb), back = smoothstep(2.32 - e, 2.32 + e, stKerb) * (1.0 - smoothstep(5.4, 5.6, stKerb)), along_ = dot(stG, stAlong), px = fwidth(along_);
    float strip = stW[1] * back; stW[2] += strip; stW[1] -= strip;
    // A patch keeps to the slabs: along the kerb on one side and the other, and cut straight across the way. Along the world's own axes it would lie askew on a street that runs at another angle.
    float u_ = along_ / 12.6 + 0.37, id = floor(u_), lo = floor((0.08 + 0.4 * stHash(vec2(id, 3.0))) * 42.0) * 0.3, len = 1.2 + floor(stHash(vec2(id, 14.0)) * 11.0) * 0.3, p = fract(u_) * 12.6 - lo;
    float near_ = 0.72 + 0.3 * floor(stHash(vec2(id, 8.0)) * 3.0), far_ = min(2.32, near_ + 0.9 + 0.3 * floor(stHash(vec2(id, 20.0)) * 4.0));
    float dug = step(0.6, stHash(vec2(id, 31.0))) * smoothstep(-px, px, min(p, len - p)) * smoothstep(-e, e, min(stKerb - near_, far_ - stKerb)), from1 = stW[1] * dug; stW[1] -= from1; stW[0] += from1;
  }`;

/** Which way the street at the home runs, as a unit way on the ground: that of its piece of line nearest the home's pin; east without a street. */
export function streetWay(spec: StreetSpec): [number, number] {
  let best = Infinity, way: [number, number] = [1, 0];
  for (const s of spec.streets.filter(hasKerb)) for (let i = 0; i + 1 < s.line.length; i++) {
    const a = s.line[i]!, b = s.line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), d = toLine([a, b], 0, 0).d;
    if (l > 0.5 && d < best) { best = d; way = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; }
  }
  return way;
}

const WORN = /* glsl */ `{
      float chips = stNoise(stG * 29.0) - 0.5, grit = stNoise(stG * 11.0 + 3.0) - 0.5;
      stC *= 1.0 + 0.42 * chips * (1.0 - smoothstep(0.012, 0.045, stPxm)) + 0.24 * grit * (1.0 - smoothstep(0.03, 0.09, stPxm)) + 0.16 * (stNoise(stG * 5.3 + 19.0) - 0.5) * (1.0 - smoothstep(0.07, 0.2, stPxm));
      // Each stretch between two joints came out of another lorry: hardly another grey, with an edge.
      vec2 tileAt = stG * vec2(0.043, 0.057) + vec2(1.7, 5.3); float load = stHash(floor(tileAt) + 61.0); stC *= 0.92 + 0.16 * load;
      vec2 seamAt = (0.5 - abs(fract(tileAt) - 0.5)) / vec2(0.043, 0.057); stC *= 1.0 - 0.34 * stLine(min(seamAt.x, seamAt.y), 0.03, stPxm);
      float dark = 0.0, far_ = 0.7 * (1.0 - smoothstep(0.008, 0.02, stPxm)); // from the air they would be lines of a pen: there they are gone
      // Long cracks across the way and along it, filled with a thin line of tar: each wanders a little and ends somewhere.
      for (int k = 0; k < 2; k++) {
        vec2 p = (k == 0 ? stG : stG.yx) + float(k) * 41.0, size = vec2(7.3, 11.9), f = fract(p / size), id = floor(p / size) + float(k) * 19.0;
        float bend_ = 1.5 * (stNoise(vec2(p.y * 0.33, id.x * 7.0 + 3.0)) - 0.5) + 0.34 * (stNoise(vec2(p.y * 1.9, id.x * 5.0)) - 0.5), off_ = abs((f.x - 0.3 - 0.4 * stHash(id + 2.0)) * size.x - bend_);
        float ends_ = 0.1 + 0.36 * stHash(id + 7.0), last_ = 0.92 - 0.36 * stHash(id + 11.0);
        dark = max(dark, far_ * (0.25 + 0.4 * stNoise(vec2(p.y * 1.1, id.x * 3.0 + 8.0))) * step(0.6, stHash(id + 23.0)) * stLine(off_, 0.022, stPxm) * smoothstep(ends_, ends_ + 0.08, f.y) * (1.0 - smoothstep(last_ - 0.08, last_, f.y)));
      }
      // Where the parking lane was laid on its own, a joint runs along the street.
      dark = max(dark, 0.45 * smoothstep(0.42, 0.55, stN1) * stLine(abs(along - 2.12 - 0.05 * (stN3 - 0.5)), 0.014, stPxm));
      stC *= 1.0 - 0.5 * dark;
      // Small holes, cut square and closed again.
      vec2 cutAt = stG * vec2(0.17, 0.21) + vec2(8.1, 2.7), cutF = fract(cutAt), cutId = floor(cutAt); float cut = step(0.76, stHash(cutId + 3.0));
      vec2 lo = 0.08 + 0.4 * vec2(stHash(cutId + 9.0), stHash(cutId + 15.0)), hi = lo + 0.12 + 0.26 * vec2(stHash(cutId + 21.0), stHash(cutId + 27.0)), in2 = min(cutF - lo, hi - cutF) / vec2(0.17, 0.21); float inCut = min(in2.x, in2.y);
      stC *= 1.0 + cut * smoothstep(-stPxm, stPxm, inCut) * (stHash(cutId + 33.0) < 0.65 ? -0.11 : 0.08); stC *= 1.0 - 0.15 * cut * stLine(abs(inCut), 0.02, stPxm);
      float dirt = (1.0 - smoothstep(0.2, 0.95, along + 0.5 * (stN3 - 0.5) + 0.25 * grit)); stC = mix(stC, stC * vec3(0.76, 0.74, 0.71), (0.6 - 0.3 * stNight) * dirt);
      if (stA == 2) stC = mix(stC, vec3(dot(stC, vec3(0.3, 0.6, 0.1))) * vec3(1.02, 1.0, 0.98), 0.7); // the small stones by the kerb: grey granite
      // A few drips of oil where cars stand, no larger than a hand.
      float drop = smoothstep(0.86, 0.9, stNoise(stG * 4.6 + 44.0)); stC *= 1.0 - 0.18 * drop * (1.0 - smoothstep(1.4, 2.0, along)) * (1.0 - smoothstep(0.012, 0.03, stPxm));
      // Rain runs along the kerb to the drains: a dark line of wet dirt, broken here and there, and pale dust next to it. Rubber leaves a thin darker lane in each wheel's track.
      float gut = (1.0 - smoothstep(0.42, 0.62, along)) * smoothstep(0.34, 0.6, stNoise(stG * 0.42 + 90.0) + 0.25 * grit); stC *= 1.0 - 0.3 * gut;
      stC *= 1.0 + 0.16 * smoothstep(0.55, 0.8, along) * (1.0 - smoothstep(0.9, 1.5, along)) * stNoise(stG * vec2(0.8, 0.7) + 33.0);
    }`;

export type Ground = { group: THREE.Group; triangles: number; load: (anisotropy: number) => Promise<void>; setPhotos: (photos: readonly GroundPhoto[], anisotropy: number) => void; dispose: () => void; roads: { map: Float32Array; area: Area } };

/** Built a piece at a time: whoever runs it may let the page draw in between. */
export function* buildGround(spec: StreetSpec, light: StreetLight, quality: Quality): Generator<void, Ground> {
  const group = new THREE.Group(), [half, cells, grid] = FINE[quality], fine = areaOf(half, cells), road = roadMap(spec, fine);
  yield;
  const y = (e: number, n: number) => groundAt(spec.ground, e, n);
  const slope = (e: number, n: number): [number, number, number] => { const s = 2, dx = (y(e + s, n) - y(e - s, n)) / (2 * s), dn = (y(e, n + s) - y(e, n - s)) / (2 * s), l = Math.hypot(dx, dn, 1); return [-dx / l, 1 / l, dn / l]; };
  const covered = new Uint8Array(cells * cells);
  // Only under the home's own house: the others may be taken out of the way (clear.ts), and then their plot shows.
  for (const o of ownHouses(spec)) fillRing(fine, o.rings, (i) => { covered[i] = 1; });

  // ---- the two levels
  const near: Mesh = { p: [], n: [], a: [], i: [] }, net = groundNet(spec, quality), n = net.n, at = new Map<number, number>();
  // Near the home building's walls a cell is cut finer (lib/street-ground.ts, which walking goes by too).
  const { foot, cut, step, isCut, high } = net, fineN = n * cut;
  const corner = (I: number, J: number, level: 0 | 1): number => {
    const k = ((J * (fineN + 1) + I) << 1) | level;
    let v = at.get(k);
    if (v === undefined) {
      const e = -half + I * step, o = -half + J * step;
      v = near.a.length; at.set(k, v);
      near.p.push(e, high(I, J) + level * KERB_M, -o); near.n.push(...slope(e, o)); near.a.push(level);
    }
    return v;
  };
  const hidden = (e: number, o: number) => { for (let q = 0; q < 9; q++) { const c = Math.floor((e + (q % 3) * grid * 0.5 - fine.x0) / fine.cell), r = Math.floor((o + Math.floor(q / 3) * grid * 0.5 - fine.y0) / fine.cell); if (!covered[Math.min(cells - 1, r) * cells + Math.min(cells - 1, c)]) return false; } return true; };
  const squares = (I: number, J: number, wide: number) => {
    const size = wide * step, d = readMap(road, fine, -half + I * step + size / 2, -half + J * step + size / 2), r = size * 0.75;
    for (const level of [0, 1] as const) {
      if (level ? d < -r : d > r + 0.1) continue;
      const a = corner(I, J, level), b = corner(I + wide, J, level), c = corner(I + wide, J + wide, level), f = corner(I, J + wide, level);
      near.i.push(a, b, c, a, c, f);
    }
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const under = hidden(-half + i * grid, -half + j * grid);
    if (!isCut(i, j)) { if (!under) squares(i * cut, j * cut, cut); }
    // Under the house it is still drawn a little way in: a garage or a gate set back in its wall would stand over a hole.
    else for (let v = 0; v < cut; v++) for (let u = 0; u < cut; u++) if (!under || foot.distance(-half + (i * cut + u + 0.5) * step, -half + (j * cut + v + 0.5) * step) < RECESS) squares(i * cut + u, j * cut + v, 1);
  }

  yield;

  // ---- what lies where: setts, gravel, grass, asphalt; nothing of these: slabs
  // Beds, water and rock have no picture of their own: they lie as a second layer over the one that comes nearest.
  const special = spec.areas.some((a) => OWN_LOOK.includes(a.kind)), kinds = new Uint8Array(cells * cells * 4), over = new Uint8Array(special ? cells * cells * 4 : 4);
  const put = (i: number, k: AreaKind) => {
    const o = i * 4, own = OWN_LOOK.indexOf(k);
    kinds[o] = k === 'setts' ? 255 : 0; kinds[o + 1] = k === 'gravel' || k === 'bed' ? 255 : 0; kinds[o + 2] = k === 'grass' ? 255 : 0; kinds[o + 3] = k === 'asphalt' || k === 'water' || k === 'rock' || k === 'parking' ? 255 : 0;
    if (special) for (let q = 0; q < 3; q++) over[o + q] = q === own ? 255 : 0;
  };
  {
    // Behind the pavement lies a yard: fine gravel.
    const paved = new Uint8Array(cells * cells), kerbs = spec.streets.filter(hasKerb);
    // A path is only another paving, and runs any way it likes: the cells along its edge take a share of it, or the edge would be saw teeth.
    const path = new Float32Array(cells * cells), laid: AreaKind[] = [];
    for (const s of spec.streets) {
      const reach = s.width / 2 + Math.max(...s.pavement) + 1, isRoad = kerbs.includes(s);
      for (let q = 0; q + 1 < s.line.length; q++) {
        const a = s.line[q]!, b = s.line[q + 1]!, i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - fine.x0) / fine.cell)), i1 = Math.min(cells - 1, Math.ceil((Math.max(a[0], b[0]) + reach - fine.x0) / fine.cell)), j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - fine.y0) / fine.cell)), j1 = Math.min(cells - 1, Math.ceil((Math.max(a[1], b[1]) + reach - fine.y0) / fine.cell));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const w = toLine([a, b], fine.x0 + (i + 0.5) * fine.cell, fine.y0 + (j + 0.5) * fine.cell), k = j * cells + i;
          if (isRoad) {
            if (w.d > s.width / 2 + s.pavement[w.side > 0 ? 0 : 1] + 0.4) continue;
            paved[k] = 1;
            if (w.d < s.width / 2 + 0.6) put(k, s.paving === 'setts' && w.d < s.width / 2 + 0.3 ? 'setts' : 'slabs');
          } else {
            const share = Math.min(1, (s.width / 2 - w.d) / (fine.cell * EDGE_RAMP) + 0.5);
            if (share > path[k]!) { path[k] = share; laid[k] = s.paving; }
          }
        }
      }
    }
    for (let i = 0; i < cells * cells; i++) if (!paved[i] && road[i]! > 0) put(i, 'gravel');
    // A kind laid over what is there already, as much of it as its share.
    const under = new Uint8Array(8);
    const lay = (i: number, k: AreaKind, share: number) => {
      under.set(kinds.subarray(i * 4, i * 4 + 4)); if (special) under.set(over.subarray(i * 4, i * 4 + 4), 4);
      put(i, k);
      for (let q = 0; q < 4; q++) { kinds[i * 4 + q] = Math.round(under[q]! * (1 - share) + kinds[i * 4 + q]! * share); if (special) over[i * 4 + q] = Math.round(under[4 + q]! * (1 - share) + over[i * 4 + q]! * share); }
    };
    // Where a house steps aside (clear.ts) lies a small garden and not bare sand: a lawn up to the bushes on its rim (crowd.ts), with a narrow gravel path across each way.
    for (const h of spec.houses) {
      const o = h.outline, box = boundsOf(o), mx = (box[0] + box[2]) / 2, my = (box[1] + box[3]) / 2;
      let long = 0, ux = 1, uy = 0;
      o.forEach((a, i) => { const b = o[(i + 1) % o.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > long) { long = l; ux = (b[0] - a[0]) / l; uy = (b[1] - a[1]) / l; } });
      const rim = [...o, o[0]!];
      fillRing(fine, [o], (i) => {
        if (paved[i] || path[i]! >= 0.5 || road[i]! <= 0) return;
        const e = fine.x0 + ((i % cells) + 0.5) * fine.cell, n = fine.y0 + (Math.floor(i / cells) + 0.5) * fine.cell, x = e - mx, y = n - my;
        // As for an area: the cells along the lawn's sides take only their share of it.
        const share = Math.min(1, Math.min(toLine(rim, e, n).d - 0.45, Math.abs(x * ux + y * uy) - 0.75, Math.abs(x * uy - y * ux) - 0.75) / (fine.cell * EDGE_RAMP) + 0.5);
        if (share > 0) lay(i, 'grass', share);
      });
    }
    // The paths over the yard and its gardens; a path never cuts a real pavement.
    path.forEach((share, i) => { if (share > 0 && !paved[i]) lay(i, laid[i]!, share); });
    // An area takes only its share of the cells on its edge: first of what lay there before all areas, then of the areas
    // before it, so two lawns side by side leave no seam.
    const maps = special ? [kinds, over] : [kinds], bare = maps.map((m) => m.slice()), taken = new Float32Array(cells * cells), old = new Float32Array(8);
    for (const a of spec.areas) shareRing(fine, a.ring, (i, share) => {
      if (paved[i] === 1 || road[i]! <= 0) return;
      const free = 1 - taken[i]!, left = Math.max(0, free - share), stay = taken[i]! > 0 ? Math.max(0, taken[i]! - Math.max(0, share - free)) / taken[i]! : 0;
      maps.forEach((m, t) => { for (let q = 0; q < 4; q++) old[t * 4 + q] = bare[t]![i * 4 + q]! * left + Math.max(0, m[i * 4 + q]! - bare[t]![i * 4 + q]! * free) * stay; });
      put(i, a.kind);
      maps.forEach((m, t) => { for (let q = 0; q < 4; q++) m[i * 4 + q] = Math.min(255, Math.round(old[t * 4 + q]! + m[i * 4 + q]! * share)); });
      taken[i] = Math.min(1, taken[i]! + share);
    });
  }
  const kindTex = new THREE.DataTexture(kinds, cells, cells, THREE.RGBAFormat), overTex = new THREE.DataTexture(over, special ? cells : 1, special ? cells : 1, THREE.RGBAFormat), roadTex = new THREE.DataTexture(halfOf(road), cells, cells, THREE.RedFormat, THREE.HalfFloatType);
  for (const t of [kindTex, overTex, roadTex]) { t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; }

  yield;

  // ---- the material of both levels
  const own = {
    stTiles: { value: plainLayers(LAYERS.map((k) => TILE[k][1])) as THREE.Texture }, stBumps: { value: plainLayers(LAYERS.map(() => null)) as THREE.Texture },
    stRoad: { value: roadTex }, stKinds: { value: kindTex }, stOver: { value: overTex }, stFine: { value: new THREE.Vector3(fine.x0, fine.y0, 1 / fine.size) },
    stScale: { value: LAYERS.map((k) => 1 / TILE[k][0]) }, stAlong: { value: new THREE.Vector2(...streetWay(spec)) },
    stTint: { value: LAYERS.map((k) => { const want = lin(TILE[k][2]), have = lin(TILE[k][1]); return new THREE.Vector3(want.r / have.r, want.g / have.g, want.b / have.b); }) },
    stPhoto: { value: null as THREE.Texture | null }, stPhotoAt: { value: new THREE.Vector4(0, 0, 0, 0) }, stPhotoTurn: { value: new THREE.Vector2(1, 0) },
    stWide: { value: null as THREE.Texture | null }, stWideAt: { value: new THREE.Vector4(0, 0, 0, 0) }, stWideTurn: { value: new THREE.Vector2(1, 0) },
  };
  const PHOTO = /* glsl */ `
varying float vStUp; uniform sampler2D stPhoto; uniform vec4 stPhotoAt; uniform vec2 stPhotoTurn; uniform sampler2D stWide; uniform vec4 stWideAt; uniform vec2 stWideTurn;
vec2 stPhotoUv(vec2 g, vec4 at, vec2 t) { vec2 q = g - at.xy; return vec2(t.x * q.x - t.y * q.y, t.y * q.x + t.x * q.y) * at.zw + 0.5; }
float stIn(vec2 uv) { vec2 e = min(uv, 1.0 - uv); return smoothstep(0.0, 0.12, min(e.x, e.y)); }
// The ground seen from high up, told by the photo where something grows: only its green is taken, never the picture
// itself, or every roof on it would lie painted flat on the ground beside its house. Only with height, and by day.
vec3 stGreen(vec3 c, vec3 p, float share) {
  float grows = smoothstep(0.0, 0.025, p.g - max(p.r, p.b)), dark = dot(p, vec3(0.3, 0.6, 0.1));
  return mix(c, vec3(0.085, 0.11, 0.045) * (0.6 + 2.4 * min(dark, 0.3)), grows * share);
}
vec3 stFromAbove(vec3 c, vec2 g, float share) {
  float high = share * smoothstep(26.0, 70.0, vStUp) * (1.0 - stNight); vec2 a = stPhotoUv(g, stWideAt, stWideTurn), b = stPhotoUv(g, stPhotoAt, stPhotoTurn);
  vec3 w = texture2D(stWide, a).rgb, p = texture2D(stPhoto, b).rgb;
  if (stWideAt.z > 0.0) c = stGreen(c, w, stIn(a) * high * 0.6);
  if (stPhotoAt.z > 0.0) c = stGreen(c, p, stIn(b) * high * 0.6);
  return c;
}
`;
  const UP = 'vStUp = cameraPosition.y - modelMatrix[3].y;';
  const ground = outside(new THREE.MeshStandardMaterial({ roughness: 0.95 }), light, {
    key: `ground-${quality}`, cars: true, off: 0.1, uniforms: own,
    vertexHead: 'attribute float level; varying float vLevel; varying vec3 vStE; varying vec3 vStO; varying float vStUp; varying vec3 vStEye;',
    vertex: `vStEye = transpose(mat3(modelMatrix)) * ((modelMatrix * vec4(vStP, 1.0)).xyz - cameraPosition); vLevel = level; vStE = normalMatrix * vec3(1.0, 0.0, 0.0); vStO = normalMatrix * vec3(0.0, 0.0, -1.0); ${UP}`,
    fragmentHead: /* glsl */ `
varying float vLevel; varying vec3 vStE; varying vec3 vStO; varying vec3 vStEye; uniform vec2 stAlong;
uniform highp sampler2DArray stTiles; uniform highp sampler2DArray stBumps; uniform sampler2D stRoad; uniform sampler2D stKinds; uniform sampler2D stOver; uniform vec3 stFine; uniform float stScale[5]; uniform vec3 stTint[5];
${PHOTO}
// A thin line: d metres from its middle, half_ its half width. Thinner than a pixel it only grows fainter.
float stLine(float d, float half_, float px) { return (1.0 - smoothstep(half_, half_ + px, d)) * min(1.0, 2.6 * half_ / max(px, 1e-4)); }
float stSpan2(float p, float a, float b, float w) { return smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); }
vec3 stBump; float stSoak; float stShine; float stGrain; float stPool; vec2 stRipple;
// What still water shows from a direction: its far bank, trees and houses over that, then the sky. Where the way would end
// decides how tall they are, so they stay in their places while the eye moves.
vec3 stMirrored(vec2 from, vec3 d) {
  vec2 way = normalize(d.xz + 1e-5), end = from + vec2(way.x, -way.y) * 26.0; float up = d.y / max(length(d.xz), 1e-3);
  float crowns = 0.05 + 0.5 * pow(stNoise(end * 0.13), 1.6) * (0.6 + 0.8 * stNoise(end * 0.7 + 8.0)), gap = stNoise(end * 0.23 + 17.0);
  vec3 sky = mix(stHaze, stZenith, pow(clamp(d.y, 0.0, 1.0), 0.6)), lit = stAcross + 0.12 * stHaze;
  vec3 wood = lit * (0.3 + 0.35 * stNoise(end * 1.3 + up * 9.0)) * mix(mix(vec3(0.42, 0.55, 0.2), vec3(0.5, 0.42, 0.34), stBare), vec3(0.95, 0.85, 0.74), smoothstep(0.5, 0.62, gap)), bank = lit * 0.4 * mix(vec3(0.4, 0.5, 0.18), vec3(0.42, 0.4, 0.24), stBare);
  return mix(mix(bank, wood, smoothstep(0.03, 0.07, up)), sky, smoothstep(crowns - 0.02, crowns + 0.04, up));
}`,
    color: /* glsl */ `
  vec2 stG = vec2(vStP.x, -vStP.z), stF = (stG - stFine.xy) * stFine.z;
  float stKerb = texture2D(stRoad, stF).r;
  if (vLevel > 0.5 ? stKerb < 0.2 : stKerb > 0.05) discard;
  vec4 stK = texture2D(stKinds, stF); vec3 stOv = texture2D(stOver, stF).rgb;
  // The gravel under a bed is no rim round it: what lies next to it goes on up to its edge.
  float stMown = stK.b; { float gone = min(stK.g - min(stK.g, 0.002), stOv.r); stK.g -= gone; if (stK.b >= stK.r) stK.b += gone; else stK.r += gone; stMown = mix(stMown, stK.b, 0.6); }
  float stW[5];
  if (vLevel > 0.5) { stW[0] = stK.a; stW[1] = max(0.0, 1.0 - stK.r - stK.g - stK.b - stK.a); stW[2] = stK.r; stW[3] = stK.g; stW[4] = stK.b; }
  else { stW[0] = 1.0 - stK.r; stW[1] = 0.0; stW[2] = stK.r; stW[3] = 0.0; stW[4] = 0.0; }
  // Small stones along the kerb on both sides: two rows of them where the rain runs, and a strip behind the kerbstone.
  { float stEdge = 0.02 + 0.5 * fwidth(stKerb), stRow = vLevel > 0.5 ? 1.0 - smoothstep(0.72 - stEdge, 0.72 + stEdge, stKerb) : smoothstep(-0.36 - stEdge, -0.36 + stEdge, stKerb); int stFrom = vLevel > 0.5 ? 1 : 0; stW[2] += stW[stFrom] * stRow; stW[stFrom] *= 1.0 - stRow; }
  ${drawsPlain() ? '' : PAVED}
  int stA = 0; for (int i = 1; i < 5; i++) if (stW[i] > stW[stA]) stA = i;
  int stB = stA == 0 ? 1 : 0; for (int i = 0; i < 5; i++) if (i != stA && stW[i] > stW[stB]) stB = i;
  vec2 stDx = dFdx(stG), stDy = dFdy(stG);
  float stFoot = length(vViewPosition), stMetresA = max(length(stDx), length(stDy));
  // A wander in the picture's place keeps the eye from finding where it repeats.
  float stN1 = stNoise(stG * 0.31), stN2 = stNoise(stG * 0.07 + 11.0), stN3 = stNoise(stG * 1.9 + 5.0);
  float sa = stScale[stA], sb = stScale[stB], mixB = stW[stB] / max(stW[stA] + stW[stB], 1e-3);
  // Where two kinds meet there is an edge, not a mist; grass grows over it here and there.
  mixB = clamp(0.5 + 3.2 * (mixB - 0.5 + (stA == 4 ? 0.2 : stB == 4 ? -0.2 : 0.0) * (stNoise(stG * 3.1 + 40.0) - 0.5)), 0.0, 1.0);
  vec3 stC = textureGrad(stTiles, vec3(stG * sa, float(stA)), stDx * sa, stDy * sa).rgb * stTint[stA];
  stBump = textureGrad(stBumps, vec3(stG * sa, float(stA)), stDx * sa, stDy * sa).xyz * 2.0 - 1.0; ${reliefZ('stBump')}
  if (mixB > 0.02) {
    stC = mix(stC, textureGrad(stTiles, vec3(stG * sb, float(stB)), stDx * sb, stDy * sb).rgb * stTint[stB], mixB);
    vec3 stBumpB = textureGrad(stBumps, vec3(stG * sb, float(stB)), stDx * sb, stDy * sb).xyz * 2.0 - 1.0; ${reliefZ('stBumpB')}
    stBump = mix(stBump, stBumpB, mixB);
  }
  // Gravel within a few steps: single stones, trodden earth and a little moss, or a yard is one pale sheet.
  if (vLevel > 0.5 && stW[3] > 0.02) {
    float w_ = stW[3] * (1.0 - smoothstep(0.05, 0.2, stMetresA)), stones = stNoise(stG * 23.0) - 0.5, lumps = stNoise(stG * 6.5 + 12.0) - 0.5;
    stC *= 1.0 + w_ * (0.6 * stones * (1.0 - smoothstep(0.012, 0.045, stMetresA)) + 0.4 * lumps);
    stC = mix(stC, stC * vec3(0.74, 0.68, 0.58), w_ * smoothstep(0.52, 0.72, stNoise(stG * 0.55 + 70.0) + 0.3 * (stNoise(stG * 3.0) - 0.5)));
    stC = mix(stC, vec3(0.055, 0.072, 0.028), 0.55 * w_ * smoothstep(0.66, 0.78, stNoise(stG * 0.8 + 31.0) + 0.4 * (stNoise(stG * 9.0) - 0.5)));
  }
  bool stRoadHere = vLevel < 0.5;
  // Old and new asphalt, oil where cars stand, dust along the kerb, slabs that were swapped one by one.
  if (stRoadHere) {
    float along = -stKerb, stPxm = max(length(stDx), length(stDy));
    ${drawsPlain() ? '' : 'stC = mix(vec3(0.112, 0.114, 0.117), stC, mix(0.6, 0.2, smoothstep(0.005, 0.018, stPxm))); // the picture has soft clouds half a metre wide: they are toned down, and WORN below puts in the grain'}
    stC *= ${drawsPlain() ? 'vec3(0.695, 0.69, 0.682)' : 'mix(vec3(0.54, 0.56, 0.585), vec3(0.575, 0.585, 0.6), stNight)'} * (0.985 + ${drawsPlain() ? '0.04 * (stN2 - 0.5) + 0.05 * (stN3 - 0.5)' : '0.015 * (stN2 - 0.5) + 0.02 * (stN3 - 0.5)'}); // a dark grey: a little cool of its own, or a low sun makes it sand
    // Where cars stand the asphalt is older and darker, with drips of oil.
    stC *= 1.0 - ${drawsPlain() ? '0.1 * (1.0 - smoothstep(2.05, 2.05 + max(0.06, stPxm), along)) * (0.6 + 0.8 * stN1) - 0.12 * (1.0 - smoothstep(0.7, 1.5, abs(along - 1.1) * 2.0)) * smoothstep(0.62, 0.8, stN3)' : '0.07 * (1.0 - smoothstep(2.12 - stPxm, 2.12 + stPxm, along))'};
    // Pieces laid anew: straight-edged, a little darker or paler than what lies round them, with a thin seam of tar.
    vec2 stLay = stG * vec2(0.094, 0.137) + vec2(3.3, 7.1), stLayF = fract(stLay), stLayId = floor(stLay);
    float laid = step(0.72, stHash(stLayId + 5.0)), a0 = 0.12 + 0.3 * stHash(stLayId), b0 = 0.1 + 0.35 * stHash(stLayId + 31.0), a1 = a0 + 0.2 + 0.32 * stHash(stLayId + 13.0), b1 = b0 + 0.18 + 0.3 * stHash(stLayId + 17.0);
    vec2 stIn2 = min(stLayF - vec2(a0, b0), vec2(a1, b1) - stLayF) / vec2(0.094, 0.137); float inLay = min(stIn2.x, stIn2.y);
    stC *= 1.0 + laid * smoothstep(-stPxm, stPxm, inLay) * (stHash(stLayId + 41.0) < 0.6 ? ${drawsPlain() ? '-0.16 : 0.12' : '-0.17 : 0.1'});
    stC *= 1.0 - ${drawsPlain() ? '0.4' : '0.26'} * laid * (1.0 - smoothstep(0.03, 0.045 + stPxm, abs(inLay))) * (1.0 - 0.6 * smoothstep(0.03, 0.12, stPxm));
    // Where wheels run it is polished a little paler, and between them a little darker, evenly along the way.
    float wheel = 1.0 - smoothstep(0.12, 0.62, abs(abs(along - 3.35) - 0.8)), oil = 1.0 - smoothstep(0.08, 0.6, abs(along - 3.35));
    ${drawsPlain() ? '' : `{ // Only along a straight way: where roads meet everybody turns as he likes, and the tracks end softly before it.
      float step1 = stFine.z; vec2 rise1 = vec2(texture2D(stRoad, stF + vec2(step1, 0.0)).r, texture2D(stRoad, stF + vec2(0.0, step1)).r) - stKerb, on1 = vec2(-rise1.y, rise1.x) / max(length(rise1), 1e-3) * 4.5 * step1;
      float same = 1.0 - smoothstep(0.35, 1.3, max(abs(texture2D(stRoad, stF + on1).r - stKerb), abs(texture2D(stRoad, stF - on1).r - stKerb))); wheel *= same; oil *= same; }`}
    stC *= 1.0 + ${drawsPlain() ? '0.07 * wheel - 0.05 * oil' : '(0.2 * wheel - 0.13 * oil) * (0.8 + 0.4 * stNoise(vec2(along * 1.7, 0.0) + stG * 0.21))'};
    ${drawsPlain() ? '' : WORN}
    // Old asphalt gives way where the wheels run: a net of hair cracks that branch and end. Finer than a pixel from the air, so there is none there.
    float tired = smoothstep(0.5, 0.72, stN1 * 0.55 + stNoise(stG * 0.19 + 2.0) * 0.45 + 0.1 * wheel) * (1.0 - smoothstep(0.006, 0.026, stPxm));
    if (tired > 0.01) {
      vec2 net = stG * 2.3 + 1.1 * vec2(stN3, stNoise(stG * 2.4 + 9.0)), cell = floor(net); float near1 = 9.0, near2 = 9.0;
      for (int gy = -1; gy <= 1; gy++) for (int gx = -1; gx <= 1; gx++) { vec2 c = cell + vec2(float(gx), float(gy)), w = c + vec2(stHash(c), stHash(c + 57.0)) - net; float l = length(w); if (l < near1) { near2 = near1; near1 = l; } else near2 = min(near2, l); }
      float hair = 1.0 - smoothstep(0.012, 0.04 + stPxm * 2.3, near2 - near1); // each piece of it fades in and out
      stC *= 1.0 - 0.26 * tired * hair * smoothstep(0.3, 0.6, stNoise(stG * 1.3 + 70.0));
    }
    // Trenches that were dug and closed again: long, straight, darker, with a seam round them.
    vec2 stCut = stG * vec2(0.055, 0.31) + 9.0, stCutF = fract(stCut); float stTrench = step(0.84, stHash(floor(stCut))) * stSpan2(stCutF.y, 0.2, 0.62, stPxm * 0.31) * stSpan2(stCutF.x, 0.1, 0.8, stPxm * 0.06);
    stC *= 1.0 - 0.16 * stTrench;
    stC = mix(stC, stC * ${drawsPlain() ? 'vec3(1.16, 1.1, 1.0)' : 'vec3(1.06, 1.05, 1.03)'}, (1.0 - smoothstep(0.0, 0.5, along)) * 0.8);
  } else {
    stC *= 0.88 + 0.2 * stN2 + 0.12 * (stN1 - 0.5) + 0.06 * (stN3 - 0.5);
    ${drawsPlain() ? 'if (stA == 1) { vec2 slab = floor(stG / 0.6); stC *= 0.94 + 0.12 * stHash(slab); stC *= 1.0 - 0.12 * smoothstep(0.62, 0.8, stN1); }' : `if (stA == 1) {
      // Slabs of one delivery are nearly one grey: the picture's own chequers are toned down. What differs is the stretch, laid in another year, and a slab swapped here and there.
      stC = mix(vec3(0.335, 0.325, 0.306) * (0.88 + 0.2 * stN2), stC, 0.42 * (1.0 - 0.6 * smoothstep(0.03, 0.12, stMetresA)));
      vec2 yearAt = stG / vec2(16.8, 14.4) + vec2(0.21, 0.83); stC *= 0.86 + 0.22 * stHash(floor(yearAt) + 17.0);
      stC *= 1.0 + 0.16 * (step(0.955, stHash(floor(stG / 0.3) + 5.0)) - step(stHash(floor(stG / 0.3) + 5.0), 0.045));
    } else if (stA == 2) stC *= 0.93 + 0.14 * stHash(floor(stG / vec2(8.4, 9.6)) + 23.0);
    else if (stA == 0) stC *= vec3(0.86, 0.85, 0.83) * (0.9 + 0.16 * stN3);
    // Feet and rain leave the middle of the way clean, and dirt along the kerb's stones and the houses.
    if (stA < 3 && stKerb < 7.0) stC *= 1.0 - 0.14 * (1.0 - smoothstep(0.7, 1.3, stKerb + 0.4 * (stN3 - 0.5))) - 0.1 * smoothstep(2.0, 2.9, stKerb + 0.5 * (stN3 - 0.5));`}
    if (stA == 4) {
      // A lawn is a dull green, straw-coloured in winter. Nothing that grows is one tone: paler where it is dry, darker
      // where clover took over, tufts, a trodden way across it, and a rim where the mower does not reach and earth shows.
      float g = dot(stC, vec3(0.3, 0.6, 0.1)); stC = mix(stC, g * vec3(1.1, 1.14, 0.66), 0.5); stC = mix(stC, g * vec3(1.3, 1.12, 0.74), 0.8 * stBare);
      float wide = stNoise(stG * 0.28 + 3.0), mid = stNoise(stG * 0.85 + 13.0), tuft = stNoise(stG * 3.7 + 23.0), blade = stNoise(stG * 11.0 + 2.0), dry = smoothstep(0.35, 0.8, 0.55 * wide + 0.45 * mid), clover = smoothstep(0.54, 0.66, 0.4 * stNoise(stG * 0.5 + 51.0) + 0.6 * stNoise(stG * 1.5 + 61.0));
      stC *= mix(vec3(0.94, 1.0, 0.96), vec3(1.24, 1.18, 1.06), dry);
      stC = mix(stC, stC * vec3(0.8, 0.9, 0.86), 0.7 * clover);
      stC *= (0.76 + 0.48 * tuft) * (0.82 + 0.36 * blade) * (0.9 + 0.2 * mid);
      vec3 earth = vec3(0.17, 0.135, 0.095) * (0.65 + 0.7 * tuft);
      float trod = (1.0 - smoothstep(0.015, 0.1, abs(stNoise(stG * 0.17 + 7.0) - 0.5))) * smoothstep(0.25, 0.6, 0.5 * mid + 0.5 * stN3), rim = 1.0 - smoothstep(0.62, 0.97, stMown + 0.16 * (tuft - 0.5)), thin = smoothstep(0.7, 0.86, 0.6 * stNoise(stG * 0.62 + 81.0) + 0.4 * tuft);
      stC = mix(stC, mix(earth, stC * vec3(1.3, 1.16, 1.05), 0.45), 0.6 * trod * (1.0 - 0.5 * stBare));
      stC = mix(stC, earth, max(0.55 * rim, 0.5 * thin * (1.0 - stBare)));
      stC = mix(stC, vec3(0.1, 0.08, 0.055) * (0.7 + 0.6 * stN3), 0.55 * stBare * smoothstep(0.66, 0.84, stNoise(stG * 0.5 + 31.0)));
    }
  }
  ${drawsPlain() ? '' : `// Where a lawn meets a gravel path a row of narrow stones holds it, sunk here and there; on the lawn's side of it feet have worn the grass to earth, on the other the gravel is dark with it.
  if (vLevel > 0.5 && stW[3] > 0.04 && stW[4] > 0.04 && stW[3] + stW[4] > 0.8) {
    float side_ = stW[4] / (stW[3] + stW[4]), e_ = 0.02 + 0.5 * fwidth(side_), worn_ = smoothstep(0.98, 0.62, side_ + 0.3 * (stNoise(stG * 1.7 + 27.0) - 0.5)) * step(0.5, side_);
    stC = mix(stC, vec3(0.19, 0.155, 0.11) * (0.75 + 0.5 * stN3), 0.75 * worn_);
    stC *= 1.0 - 0.28 * smoothstep(0.05, 0.36, side_) * (1.0 - step(0.5, side_));
    float stone_ = stSpan2(side_, 0.36, 0.56, e_) * smoothstep(0.2, 0.34, stNoise(stG * 0.9 + 63.0));
    stC = mix(stC, vec3(0.46, 0.445, 0.41) * (0.74 + 0.4 * stHash(floor(stG * 1.6) + 11.0)), 0.9 * stone_);
  }`}
  // A bed is dark earth with low plants, fewer in winter; rock is pale and cracked; water is dark and mirrors the sky.
  vec3 stO = stRoadHere ? vec3(0.0) : smoothstep(0.32, 0.68, stOv + vec3(0.24, 0.08, 0.16) * (stN3 - 0.5));
  float stGrit = dot(stC, vec3(0.34)), stFine2 = stNoise(stG * 5.3 + 7.0);
  if (stO.r > 0.01) {
    float plants = smoothstep(0.42, 0.62, stN3 * 0.55 + stFine2 * 0.45) * mix(0.85, 0.3, stBare);
    vec3 bed = mix(vec3(0.125, 0.092, 0.066), mix(vec3(0.078, 0.1, 0.044), vec3(0.12, 0.105, 0.05), stBare), plants) * (0.6 + 0.55 * stNoise(stG * 17.0)) * (0.75 + 0.5 * stFine2);
    stC = mix(stC, bed, stO.r);
  }
  if (stO.b > 0.01) {
    float crack = smoothstep(0.0, 0.07, abs(stNoise(stG * 0.45 + 3.0 * stN3) - 0.5)), moss = smoothstep(0.6, 0.8, stN1);
    stC = mix(stC, mix(vec3(0.27, 0.255, 0.24), vec3(0.15, 0.16, 0.1), moss * 0.6) * (0.55 + 0.45 * crack) * (0.7 + 0.45 * stN3 + 1.2 * stGrit), stO.b);
  }
  stPool = stO.g; stRipple = vec2(0.0);
  if (stO.g > 0.01) {
    stC *= 1.0 - 0.5 * smoothstep(0.02, 0.4, stO.g); // the wet rim
    stC = mix(stC, vec3(0.016, 0.026, 0.022) * (0.8 + 0.4 * stN1), stO.g);
    // Small waves, stronger where a breath of wind runs over it; far off they are finer than a pixel and only blur.
    float breeze = (0.03 + 0.09 * smoothstep(0.4, 0.75, stN1)) * (1.0 - smoothstep(0.4, 2.0, max(length(stDx), length(stDy))));
    stRipple = (vec2(stNoise(stG * vec2(1.3, 2.3) + 2.0), stNoise(stG * vec2(2.1, 1.2) + 9.0)) - 0.5) * breeze + (vec2(stNoise(stG * 7.1 + 4.0), stNoise(stG * 7.7 + 1.0)) - 0.5) * breeze * 0.5;
    stBump = normalize(mix(stBump, vec3(0.0, 0.0, 1.0), stO.g)); }
  // How high the eye is and how many metres of ground one pixel covers say whether the photo or the pictures speak.
  float stMetres = length(fwidth(stG)), stHigh = smoothstep(0.05, 0.2, stMetres);
  if (stPhotoAt.z + stWideAt.z > 0.0) stC = stFromAbove(stC, stG, stHigh);
  // ---- weather
  stSoak = 0.0; stGrain = 1.0 - smoothstep(14.0, 60.0, stFoot);
  if (stWet > 0.5) {
    float pool = smoothstep(0.6, 0.72, stN1 * 0.6 + stN2 * 0.4 + (stRoadHere ? 0.1 * (1.0 - smoothstep(0.0, 0.7, -stKerb)) : -0.02));
    stSoak = mix(0.35, 1.0, pool) * (stA == 4 ? 0.3 : 1.0);
    stC *= mix(0.62, 0.45, pool);
    stGrain *= 1.0 - pool;
  }
  if (stSnow > 0.5) {
    float track = stRoadHere ? smoothstep(1.9, 2.5, -stKerb) * (0.55 + 0.45 * sin(-stKerb * 3.6)) : 0.0;
    float lie = stRoadHere ? mix(0.9, 0.35, clamp(track + 0.2 * stN1, 0.0, 1.0)) : mix(0.98, 0.72, smoothstep(0.5, 0.85, stN1) * (stA == 1 ? 1.0 : 0.2));
    stC = mix(stC * 0.8, mix(vec3(0.8, 0.83, 0.88), vec3(0.56, 0.56, 0.55), stRoadHere ? 0.5 : 0.18 * stN3), lie);
    stBump = normalize(mix(stBump, vec3((stN3 - 0.5) * 0.35, (stN1 - 0.5) * 0.35, 1.0), lie));
  }
  stPool *= 1.0 - 0.9 * stSnow; stShine = stSoak * 1.6 * (1.0 - stPool); stSoak = mix(stSoak, 0.4, stPool);
  diffuseColor.rgb = stC;`,
    normal: /* glsl */ `
  normal = normalize(normal * max(stBump.z, 0.2) + (vStE * stBump.x + vStO * stBump.y) * stGrain);`,
    rough: 'roughnessFactor = mix(0.93, 0.28, stSoak);',
    mirror: 'stShine',
    // The lamps stand at the crossings: under each the dark road shows its pool as plainly as the pale pavement does, and next to lamps the moon counts for less. Between the pools the walls and windows round the road still light it: dim, and a warm grey.
    light: 'if (vLevel < 0.5) { stLamps *= vec3(1.45, 1.44, 1.42); stLamps += stLow * stGlowK * vec3(0.33, 0.306, 0.272); } stLit *= 1.0 - 0.45 * stNight;',
    // Dry asphalt is worn smooth: looking along it toward a street lamp a long soft sheen lies on it, wider than the lamp's own pool.
    last: /* glsl */ `
  if (vLevel < 0.5 && stNight > 0.02) {
    // What is left there of the night sky's blue made the middle of a crossing a navy hole: the eye sees dark asphalt as grey.
    vec3 stEyeW = vec3(0.2126, 0.7152, 0.0722), stGrey = vec3(1.07, 1.0, 0.92), stSum = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
    float stBlue = 0.85 * stMoon * smoothstep(-0.15, 0.1, (stSum.b - stSum.r) / max(dot(stSum, stEyeW), 1e-5));
    reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, dot(reflectedLight.directDiffuse, stEyeW) * stGrey, stBlue); reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, dot(reflectedLight.indirectDiffuse, stEyeW) * stGrey, stBlue);
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, dot(reflectedLight.indirectSpecular, stEyeW) * stGrey, 0.85 * stMoon);
    vec3 stEyeTo = -normalize(vStEye), stLampTo = normalize(vec3(stTo.x, 0.3 + 0.5 * length(stTo), -stTo.y));
    float stGloss = pow(max(normalize(stEyeTo + stLampTo).y, 0.0), 9.0) * (0.35 + 0.65 * pow(1.0 - clamp(stEyeTo.y, 0.0, 1.0), 2.0));
    reflectedLight.indirectSpecular += stLamp * (stFlat + 0.2 * length(stTo)) * stGloss * 0.009 * (0.95 + 0.1 * stN3);
  }`,
    glow: /* glsl */ `
  if (stPool > 0.01) {
    vec3 stLook = normalize(vStEye), stFlatUp = normalize(vec3(stRipple.x, 1.0, -stRipple.y)), stBack = reflect(stLook, stFlatUp); stBack.y = max(stBack.y, 0.004);
    float stRim = 0.03 + 0.97 * pow(1.0 - clamp(-stLook.y, 0.0, 1.0), 4.0);
    totalEmissiveRadiance += stPool * stRim * stMirrored(vec2(vStP.x, -vStP.z), stBack);
    diffuseColor.rgb *= 1.0 - stPool * stRim;
  }`,
  });
  const nearMesh = new THREE.Mesh(mesh(near, 'level', 1), ground);
  nearMesh.name = 'street-ground';
  group.add(nearMesh);

  // ---- the kerb
  const kerb: Mesh = { p: [], n: [], a: [], i: [] }, lines = contours(road, fine, 0, 2).map((l) => simplify(l, 0.05)), WIDE = 0.28;
  for (const line of lines) {
    const closed = Math.hypot(line[0]![0] - line.at(-1)![0], line[0]![1] - line.at(-1)![1]) < 1e-6;
    let run = 0;
    const m = line.length, dir = (i: number): P2 => { const a = line[i]!, b = line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    for (let i = 0; i < m; i++) {
      const p = line[i]!, d0 = i > 0 ? dir(i - 1) : closed ? dir(m - 2) : dir(0), d1 = i < m - 1 ? dir(i) : closed ? dir(0) : dir(m - 2);
      // The road is on the left, so the stone lies to the right of the way.
      let nx = d0[1] + d1[1], ny = -d0[0] - d1[0]; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
      const k = 1 / Math.max(0.5, nx * d1[1] - ny * d1[0]), g = y(p[0], p[1]), v = kerb.a.length / 2;
      if (i > 0) run += Math.hypot(p[0] - line[i - 1]![0], p[1] - line[i - 1]![1]);
      const qx = p[0] + nx * WIDE * k, qy = p[1] + ny * WIDE * k;
      kerb.p.push(p[0], g - 0.06, -p[1], p[0], g + KERB_M + 0.004, -p[1], p[0], g + KERB_M + 0.004, -p[1], qx, g + KERB_M + 0.006, -qy);
      kerb.n.push(-nx, 0.1, ny, -nx, 0.35, ny, 0, 1, 0, 0, 1, 0);
      kerb.a.push(run, 0, run, 0.18, run, 0.2, run, 0.5);
      if (i > 0) { const b = v - 4; kerb.i.push(b, b + 1, v, b + 1, v + 1, v, b + 2, b + 3, v + 2, b + 3, v + 3, v + 2); }
    }
  }
  const stone = outside(new THREE.MeshStandardMaterial({ roughness: 0.85, side: THREE.DoubleSide }), light, {
    key: 'kerb', cars: true, off: 0.12, vertexHead: 'attribute vec2 run; varying vec2 vRun;', vertex: 'vRun = run;', fragmentHead: 'varying vec2 vRun; float stSoak;',
    color: /* glsl */ `
  { float j = abs(fract(vRun.x / 1.05) - 0.5) * 1.05, w = fwidth(vRun.x), n = stNoise(vStP.xz * 9.0), id = stHash(vec2(floor(vRun.x / 1.05), 4.0));
    vec3 c = vec3(0.4, 0.39, 0.37) * (0.8 + 0.3 * id) * (0.85 + 0.3 * n);
    c *= 1.0 - 0.55 * (1.0 - smoothstep(0.008, 0.012 + w, j)) * (1.0 - smoothstep(0.03, 0.12, w));
    c *= mix(0.62, 1.0, smoothstep(0.0, 0.16, vRun.y));
    stSoak = stWet * 0.4; c *= 1.0 - 0.38 * stWet;
    if (stSnow > 0.5) c = mix(c, vec3(0.78, 0.81, 0.86), smoothstep(0.17, 0.24, vRun.y) * (0.75 + 0.2 * n));
    diffuseColor.rgb = c; }`,
    rough: 'roughnessFactor = mix(0.85, 0.35, stSoak);', mirror: 'stSoak',
  });
  const kerbMesh = new THREE.Mesh(mesh(kerb, 'run', 2), stone);
  kerbMesh.name = 'street-kerb';
  group.add(kerbMesh);

  yield;

  // ---- paint, covers and drains
  const marks: Mesh = { p: [], n: [], a: [], i: [] };
  const quad = (c: P2, ux: number, uy: number, l: number, w: number, kind: number, up = 0) => {
    const v = marks.a.length / 3;
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const e = c[0] + (ux * s * l - uy * t * w) / 2, o = c[1] + (uy * s * l + ux * t * w) / 2;
      marks.p.push(e, foot.height(e, o) + up + 0.012, -o); marks.n.push(0, 1, 0); marks.a.push(s, t, kind);
    }
    marks.i.push(v, v + 1, v + 2, v, v + 2, v + 3);
  };
  const far = (p: P2) => Math.max(Math.abs(p[0]), Math.abs(p[1])) > half - 4;
  for (const z of spec.crossings) {
    if (far(z.at)) continue;
    const w = (z.angle * Math.PI) / 180, ux = Math.sin(w), uy = Math.cos(w), k = Math.floor(z.length);
    for (let i = 0; i < k; i++) { const s = i - (k - 1) / 2; quad([z.at[0] + ux * s, z.at[1] + uy * s], uy, -ux, z.width, 0.5, 0); }
  }
  const kerbs = spec.streets.filter(hasKerb);
  for (const s of kerbs) {
    let next = 2, cover = 9, drain = 5, lid = 6, run = 0;
    for (let i = 0; i + 1 < s.line.length; i++) {
      const a = s.line[i]!, b = s.line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / (l || 1), uy = (b[1] - a[1]) / (l || 1);
      const on = (t: number, off: number): P2 => [a[0] + ux * (t - run) - uy * off, a[1] + uy * (t - run) + ux * off];
      const clear = (p: P2, m: number) => !far(p) && kerbs.every((o) => o === s || toLine(o.line, p[0], p[1]).d > o.width / 2 + m) && spec.crossings.every((z) => Math.hypot(z.at[0] - p[0], z.at[1] - p[1]) > z.width / 2 + 3);
      // The line runs in the middle of the way, and nowhere else: cars stand at the kerb, clear of it.
      while ((s.lanes || s.width >= 8.5) && next < run + l) { const p = on(next, 0); if (clear(p, 3)) quad(p, ux, uy, 1.6, 0.12, 0); next += 4.8; }
      while (cover < run + l) { const p = on(cover, (cover % 2 > 1 ? 1 : -1) * s.width * 0.12); if (clear(p, 0)) quad(p, ux, uy, 0.8, 0.8, 1); cover += 11 + (cover % 3) * 1.7; }
      while (drain < run + l) { for (const e of [1, -1]) { const p = on(drain + e * 3, e * (s.width / 2 - 0.26)); if (clear(p, 1.5)) quad(p, ux, uy, 0.46, 0.36, 2); } drain += 19; }
      while (lid < run + l) { const e = lid % 2 > 1 ? 1 : -1, p = on(lid, e * (s.width / 2 + s.pavement[e > 0 ? 0 : 1] * 0.55)); if (s.pavement[e > 0 ? 0 : 1] > 1.8 && clear(p, 4)) quad(p, ux, uy, 1.15, 0.72, 3, KERB_M); lid += 23.5; }
      run += l;
    }
  }
  // A car park: a row of bays with a line round it and one between each two cars, in short pieces so it follows the ground.
  const lots = spec.areas.filter((a) => a.kind === 'parking');
  let pieces = 0;
  const line = (a: P2, b: P2) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(l / 1.25), ux = (b[0] - a[0]) / (l || 1), uy = (b[1] - a[1]) / (l || 1);
    // Off the road the ground lies a kerb higher, and paint laid at the road's height would be under it.
    for (let i = 0; i < n && pieces < BAY_PIECES; i++, pieces++) { const t = (i + 0.5) / n, p: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; if (!far(p)) quad(p, ux, uy, l / n, 0.1, 0, readMap(road, fine, p[0], p[1]) > 0.1 ? KERB_M : 0); }
  };
  for (const { ring } of lots) {
    // The row runs along the ring's longest side.
    let ux = 1, uy = 0, long = 0;
    ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > long) { long = l; ux = (b[0] - a[0]) / l; uy = (b[1] - a[1]) / l; } });
    const along = ring.map((p) => p[0] * ux + p[1] * uy), across = ring.map((p) => p[1] * ux - p[0] * uy), u0 = Math.min(...along), u1 = Math.max(...along), v0 = Math.min(...across), v1 = Math.max(...across);
    // Deeper than a bay with room to turn it is a whole yard of asphalt, and says nothing about where its bays are.
    if (v1 - v0 < 2 || v1 - v0 > 7.5 || u1 - u0 < 2) continue;
    const at = (u: number, v: number): P2 => [u * ux - v * uy, u * uy + v * ux], bays = Math.max(1, Math.round((u1 - u0) / 2.5));
    line(at(u0, v0), at(u1, v0)); line(at(u0, v1), at(u1, v1));
    for (let i = 0; i <= bays; i++) line(at(u0 + ((u1 - u0) * i) / bays, v0), at(u0 + ((u1 - u0) * i) / bays, v1));
  }
  // Each car parked at a kerb stands in a place of its own: a line across at both ends, with a short foot toward the driving lane.
  const ends: P2[] = [];
  for (const c of spec.cars) {
    if (Math.hypot(...c.at) > 130 || lots.some((a) => inside(a.ring, c.at))) continue;
    const w = (c.angle * Math.PI) / 180, fx = Math.sin(w), fy = Math.cos(w), deep = (k: number) => readMap(road, fine, c.at[0] + fy * k, c.at[1] - fx * k), out = deep(1.2) < deep(-1.2) ? 1 : -1;
    for (const k of [1, -1]) {
      // Half way to the next car when there is one.
      let p: P2 = [c.at[0] + fx * k * 2.87, c.at[1] + fy * k * 2.87];
      const next = spec.cars.find((o) => o !== c && Math.hypot(o.at[0] - c.at[0] - fx * k * 5.75, o.at[1] - c.at[1] - fy * k * 5.75) < 1);
      if (next) p = [(c.at[0] + next.at[0]) / 2, (c.at[1] + next.at[1]) / 2];
      if (far(p) || ends.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.6) || spec.cars.some((o) => Math.hypot(o.at[0] - p[0], o.at[1] - p[1]) < 2.4) || spec.crossings.some((z) => Math.hypot(z.at[0] - p[0], z.at[1] - p[1]) < z.width / 2 + 1)) continue;
      ends.push(p);
      quad([p[0] + fy * out * 0.1, p[1] - fx * out * 0.1], fy, -fx, 1.9, 0.09, 0); quad([p[0] + fy * out * 1.05, p[1] - fx * out * 1.05], fx, fy, 0.5, 0.09, 0);
    }
  }
  const paint = outside(new THREE.MeshStandardMaterial({ roughness: 0.75, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), light, {
    key: 'marks', cars: true, off: 0.12, vertexHead: 'attribute vec3 mark; varying vec3 vMark;', vertex: 'vMark = mark;', fragmentHead: 'varying vec3 vMark; float stSoak;',
    color: /* glsl */ `
  { float n = stNoise(vStP.xz * 5.0), m = stNoise(vStP.xz * 24.0), a; vec3 c; float r = length(vMark.xy), px = fwidth(r);
    if (vMark.z < 0.5) { c = vec3(0.6, 0.6, 0.58) * (0.85 + 0.2 * n); a = 0.9 * mix(0.74, 1.0, smoothstep(0.1, 0.7, n * 0.6 + m * 0.4)); }
    else if (vMark.z < 1.5) { float ring = smoothstep(0.86 - px, 0.86, r), knob = step(0.5, fract(vMark.x * 4.5)) * step(0.5, fract(vMark.y * 4.5)); ring = smoothstep(0.8 - px, 0.8, r); c = mix(vec3(0.075, 0.07, 0.066) * (1.0 + 0.5 * knob * (1.0 - smoothstep(0.05, 0.2, px))), vec3(0.03), ring * (1.0 - smoothstep(0.88, 0.88 + px, r))); c = mix(c, vec3(0.2, 0.19, 0.175), smoothstep(0.88, 0.88 + px, r)); a = 1.0 - smoothstep(1.0 - px, 1.0, r); }
    else if (vMark.z > 2.5) { // a hatch in the pavement: slabs in an iron frame, or a ribbed plate
      vec2 e = (1.0 - abs(vMark.xy)) * vec2(0.575, 0.36); float rim = 1.0 - smoothstep(0.03, 0.045 + px * 0.3, min(e.x, e.y)), rib = step(0.5, fract(vMark.x * 9.0)) * (1.0 - smoothstep(0.02, 0.08, px));
      c = mix(vec3(0.15, 0.147, 0.142) * (0.9 + 0.25 * rib), vec3(0.055), rim); a = 0.95; }
    else { float bar = smoothstep(0.3, 0.42, abs(fract(vMark.x * 3.5) - 0.5) * 2.0); c = mix(vec3(0.012), vec3(0.11, 0.105, 0.1), mix(bar, 0.5, smoothstep(0.05, 0.3, fwidth(vMark.x) * 3.5))); a = 1.0; }
    stSoak = stWet * 0.5; c *= 1.0 - 0.35 * stWet; a *= 1.0 - stSnow * 0.93;
    diffuseColor = vec4(c, a); }`,
    rough: 'roughnessFactor = mix(0.75, 0.3, stSoak);', mirror: 'stSoak',
  });
  const markMesh = new THREE.Mesh(mesh(marks, 'mark', 3), paint);
  markMesh.name = 'street-marks';
  markMesh.renderOrder = 1;
  if (marks.i.length) group.add(markMesh);

  // ---- further out: plain ground, a little lower where it slips under the near part
  const wide: Mesh = { p: [], n: [], a: [], i: [] }, stops: number[] = [], END = 1700;
  for (let s = half - 8; s < END; s = s < 520 ? s + 45 : s * 1.3) stops.push(s);
  stops.push(END);
  const inner: number[] = []; for (let k = 1; k < 8; k++) inner.push(-(half - 8) + ((half - 8) * 2 * k) / 8);
  const axis = [...stops.map((s) => -s).reverse(), ...inner, ...stops], na = axis.length;
  for (const o of axis) for (const e of axis) { const rim = Math.max(Math.abs(e), Math.abs(o)) < half ? 0.5 : 0; wide.p.push(e, y(e, o) - 0.05 - rim, -o); wide.n.push(...slope(e, o)); wide.a.push(0); }
  for (let j = 0; j + 1 < na; j++) for (let i = 0; i + 1 < na; i++) {
    if (Math.max(Math.abs(axis[i]!), Math.abs(axis[i + 1]!)) < half && Math.max(Math.abs(axis[j]!), Math.abs(axis[j + 1]!)) < half) continue;
    const a = j * na + i; wide.i.push(a, a + 1, a + na + 1, a, a + na + 1, a + na);
  }
  const outer = outside(new THREE.MeshStandardMaterial({ roughness: 0.95 }), light, {
    key: 'outer', off: 0.2, uniforms: own, vertexHead: 'varying float vStUp;', vertex: UP, fragmentHead: PHOTO,
    color: /* glsl */ `
  { vec2 g = vec2(vStP.x, -vStP.z); float n = stNoise(g * 0.05), m = stNoise(g * 0.4);
    vec3 c = mix(vec3(0.17, 0.165, 0.155), vec3(0.12, 0.135, 0.075), smoothstep(0.55, 0.75, n)) * (0.85 + 0.3 * m);
    if (stPhotoAt.z + stWideAt.z > 0.0) c = stFromAbove(c, g, 1.0);
    c *= 1.0 - 0.35 * stWet; c = mix(c, vec3(0.74, 0.77, 0.82), 0.75 * stSnow);
    diffuseColor.rgb = c; }`,
    light: 'stOpen *= 0.72;',
  });
  const outerMesh = new THREE.Mesh(mesh(wide, 'level', 1), outer);
  outerMesh.name = 'street-outer';
  group.add(outerMesh);

  // Past the near part the streets, parks and water still show, or the houses out there would stand on blank ground: one
  // flat mesh, painted in the order it is laid (no depth of its own, so nothing in it flickers).
  const beyond: Mesh = { p: [], n: [], a: [], i: [] };
  const out = (e: number, n: number) => Math.max(Math.abs(e), Math.abs(n)) > half - 8;
  const flat = (ring: readonly P2[], color: readonly [number, number, number]) => {
    const f = fillRing2(ring), v = beyond.p.length / 3;
    for (const [e, n] of ring) { beyond.p.push(e, y(e, n) - 0.05, -n); beyond.n.push(0, 1, 0); beyond.a.push(...color); }
    for (const [a, b, c] of f) beyond.i.push(v + a!, v + b!, v + c!);
  };
  for (const a of spec.areas) if (a.ring.some(([e, n]) => out(e, n)) && a.kind !== 'bed') flat(a.ring, a.kind === 'water' ? [0.03, 0.05, 0.07] : a.kind === 'grass' ? [0.085, 0.105, 0.045] : [0.2, 0.19, 0.17]);
  // Every pavement first and then every carriageway: no pavement cuts a street where two meet.
  for (const pass of [0, 1]) for (const s of spec.streets) {
    if (!hasKerb(s)) continue;
    const w = s.width / 2 + (pass ? 0 : (s.pavement[0] + s.pavement[1]) / 2), color: [number, number, number] = pass ? [0.075, 0.078, 0.082] : [0.23, 0.22, 0.2];
    for (let i = 0; i + 1 < s.line.length; i++) {
      const a = s.line[i]!, b = s.line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.1) continue;
      const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, pieces = Math.ceil(l / 40);
      for (let k = 0; k < pieces; k++) {
        const s0 = (l * k) / pieces, s1 = (l * (k + 1)) / pieces, at = (t: number, side: number): P2 => [a[0] + ux * t - uy * side, a[1] + uy * t + ux * side];
        if (out(...at((s0 + s1) / 2, 0))) flat([at(s0, -w), at(s1, -w), at(s1, w), at(s0, w)], color);
      }
    }
  }
  const beyondMat = outside(new THREE.MeshStandardMaterial({ roughness: 0.95, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }), light, {
    key: 'beyond', off: 0.2, uniforms: {}, vertexHead: 'attribute vec3 tone; varying vec3 vTone;', vertex: 'vTone = tone;', fragmentHead: 'varying vec3 vTone;',
    color: 'diffuseColor.rgb = mix(vTone * (0.85 + 0.3 * stNoise(vStP.xz * 0.4)) * (1.0 - 0.35 * stWet), vec3(0.74, 0.77, 0.82), 0.75 * stSnow);',
    light: 'stOpen *= 0.8;',
  });
  const beyondMesh = new THREE.Mesh(mesh(beyond, 'tone', 3), beyondMat);
  beyondMesh.name = 'street-beyond';
  beyondMesh.renderOrder = 1;
  if (beyond.i.length) group.add(beyondMesh);

  let gone = false;
  const take = (u: { value: THREE.Texture | null }, t: THREE.Texture | null) => { if (gone) { t?.dispose(); return; } u.value?.dispose(); u.value = t; };
  /** The sharpest photo lies in the middle, a wide one round it. */
  const lay = (i: 0 | 1, image: TexImageSource | null, p: Pick<GroundPhoto, 'west' | 'east' | 'south' | 'north'> & { turn?: number }, anisotropy: number) => {
    const u = i ? own.stWide : own.stPhoto, at = i ? own.stWideAt.value : own.stPhotoAt.value, w = ((p.turn ?? 0) * Math.PI) / 180;
    if (!image) { take(u, null); at.set(0, 0, 0, 0); return; }
    const t = new THREE.Texture(image as HTMLImageElement);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy; t.needsUpdate = true;
    take(u, t);
    (i ? own.stWideTurn : own.stPhotoTurn).value.set(Math.cos(w), Math.sin(w));
    at.set((p.west + p.east) / 2, (p.south + p.north) / 2, 1 / (p.east - p.west), 1 / (p.north - p.south));
  };
  return {
    group, roads: { map: road, area: fine },
    triangles: (near.i.length + kerb.i.length + marks.i.length + wide.i.length + beyond.i.length) / 3,
    setPhotos(photos, anisotropy) {
      const sharp = [...photos].sort((a, b) => (a.east - a.west) / a.image.width - (b.east - b.west) / b.image.width);
      for (const i of [0, 1] as const) lay(i, sharp[i]?.image ?? null, sharp[i] ?? { west: 0, east: 1, south: 0, north: 1 }, anisotropy);
    },
    async load(anisotropy) {
      const low = quality === 'low', dir = GROUND_FILES + setOf(low), size = low ? 512 : 1024;
      await Promise.allSettled([
        layers(LAYERS.map((k) => `${dir}${k}-c.webp`), size, true, anisotropy).then((t) => take(own.stTiles, t)),
        // The bumps are soft: the small ones look the same and take a quarter of the memory.
        layers(LAYERS.map((k) => `${GROUND_FILES}${setOf(true)}${k}-n.webp`), low ? 256 : 512, false, anisotropy).then((t) => take(own.stBumps, t)),
        ...([0, 1] as const).map(async (i) => { const p = spec.photos[i]; if (p) lay(i, await picture(p.url), p, anisotropy); }),
      ]);
    },
    dispose() {
      gone = true;
      for (const t of [kindTex, overTex, roadTex, own.stTiles.value, own.stBumps.value, own.stPhoto.value, own.stWide.value]) t?.dispose();
      for (const o of [nearMesh, kerbMesh, markMesh, outerMesh, beyondMesh]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
    },
  };
}

const fillRing2 = (ring: readonly P2[]): number[][] => THREE.ShapeUtils.triangulateShape(ring.map(([e, n]) => new THREE.Vector2(e, n)), []);

function halfOf(m: Float32Array): Uint16Array { const out = new Uint16Array(m.length); for (let i = 0; i < m.length; i++) out[i] = THREE.DataUtils.toHalfFloat(m[i]!); return out; }
