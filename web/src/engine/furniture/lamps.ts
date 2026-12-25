/**
 * The lamps' models (docs/LIGHT-TYPES.md, docs/MATERIALS.md "Lamps"): cloth shades on a wire frame, opal glass, metal
 * and cable for all eleven types, at the sizes the owner set. Where the light comes from, its pool on the floor and the
 * real light are in engine/build.ts; the walk's camera knows how much room a lamp takes (lib/third-person.ts).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Fixture, Shade, ShadeStyle } from '../../../../shared/contract';
import { chandelierRadius, type ResolvedFixture } from '../../lib/catalog';
import { drawsPlain } from '../light/no-card';
import { RELIEF, use, whole } from '../materials/library';
import { M, TRIM } from '../materials/palette';
import { Kit, mesh, roundBox, seeded } from '../materials/shapes';
import { metreUv } from '../materials/uv';

/** A lamp's fields as drawn: defaults filled in, broken or out-of-range values held to their range. */
export type DrawnFixture = ResolvedFixture & { kind: Fixture['kind'] };

// Model dimensions, metres.
export const SPOT_PIVOT = 0.07;      // swivel below the ceiling mount
export const SPOT_REACH = 0.1;       // swivel to the lens
export const TRACK_PIVOT = 0.06;     // head swivel below the rail
export const TRACK_REACH = 0.08;
export const WALL_ARM = 0.05;        // back plate to the shade's edge
export const WALL_BARE = 0.09;       // back plate to a bare bulb
export const FLOOR_SHADE_BASE = 1.3; // floor lamp: underside of the shade
export const FLOOR_BARE = 1.52;      // floor lamp without a shade: the bulb
export const TABLE_SHADE_BASE = 0.24;
export const TABLE_BARE = 0.3;
/** A lamp this close under the ceiling is mounted on it, m; one further down hangs where it is. */
const MOUNTED = 0.3;
/** Whether a lamp is fixed right to the ceiling, which is this high. One on a cord hangs from it, and stays. */
export const onCeiling = (f: Pick<Fixture, 'kind' | 'position'>, ceiling: number) =>
  (f.kind === 'ceiling' || f.kind === 'recessed' || f.kind === 'spot' || f.kind === 'track') && f.position[1] >= ceiling - MOUNTED - 0.05;
const DEG = Math.PI / 180;

/** Where along the rail each track head sits (local x, centre 0), evenly spread with half a gap at each end. */
export function trackHeadOffsets(length: number, heads: number): number[] {
  const n = Math.max(1, Math.round(heads));
  return Array.from({ length: n }, (_, i) => -length / 2 + (length * (i + 0.5)) / n);
}

/** Where each chandelier arm ends (local [x, z]), the first along +x. */
export function chandelierArmEnds(arms: number): [number, number][] {
  const r = chandelierRadius(arms);
  return Array.from({ length: arms }, (_, i) => {
    const a = (i / arms) * Math.PI * 2;
    return [r * Math.cos(a), r * Math.sin(a)] as [number, number];
  });
}

// ---------- shades ----------

/**
 * A shade's outline, bottom to top, as [radius, height] pairs for a lathe: `diameter` across the
 * bottom (its widest), `height` tall.
 */
export function shadeProfile(style: ShadeStyle, diameter: number, height: number): [number, number][] {
  const R = diameter / 2, H = height;
  const curve = (n: number, f: (s: number) => [number, number]) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
  switch (style) {
    case 'cylinder': return [[R, 0], [R, H]];
    case 'drum': return [[R, 0], [R * 0.94, H]];
    case 'cone': return [[R, 0], [R * 0.3, H]];
    case 'empire': return [[R, 0], [R * 0.55, H]];
    case 'dome': return curve(10, (s) => { const a = s * Math.PI * 0.45; return [R * Math.cos(a), H * Math.sin(a) / Math.sin(Math.PI * 0.45)]; });
    case 'bell': return curve(10, (s) => [R * (0.42 + 0.58 * Math.pow(1 - s, 2.4)), H * s]);
    case 'globe': return curve(12, (s) => {
      const a0 = -Math.PI * 0.39, a1 = Math.PI * 0.42;
      const a = a0 + (a1 - a0) * s;
      const lo = Math.sin(a0), hi = Math.sin(a1);
      return [R * Math.cos(a), (H * (Math.sin(a) - lo)) / (hi - lo)];
    });
  }
}

/** Styles of opal glass; the others are cloth over a wire frame. */
const GLASS = new Set<ShadeStyle>(['dome', 'globe']);

let glowMap: THREE.DataTexture | null = null;
/** How far round a shade one repeat of its weave goes, metres. */
const WEAVE_M = 0.12;
/**
 * How brightly a lit shade glows from its foot to its top: most at the bulb's height, less towards the hems, through the
 * threads of the cloth. One small picture for every shade there is.
 */
function shadeGlow(): THREE.DataTexture {
  if (glowMap) return glowMap;
  const W = 128, H = 256, data = new Uint8Array(W * H * 4), rnd = seeded(41);
  // Each thread is a little thicker or thinner than the next, and thicker here and there along its way.
  const threads = (n: number) => Array.from({ length: n }, () => [rnd(), rnd() * Math.PI * 2, 1 + Math.floor(rnd() * 3)] as const);
  const up = threads(W / 2), across = threads(H / 2);
  // Linen is spun by hand: here and there a thick thread runs on for a few centimetres, and lets less light through.
  const slubs = Array.from({ length: 46 }, (_, n) => ({ up: n % 3 === 0, at: Math.floor(rnd() * 256), from: rnd(), long: 0.15 + 0.35 * rnd(), deep: 0.08 + 0.12 * rnd() }));
  for (let j = 0; j < H; j++) {
    const v = (j + 0.5) / H, near = Math.exp(-(((v - 0.42) / 0.33) ** 2)), hem = v < 0.022 || v > 0.978 ? 0.22 : 1;
    for (let i = 0; i < W; i++) {
      const [a, p, f] = up[i >> 1]!, [b, q, g] = across[j >> 1]!;
      const warp = a * 0.6 + 0.4 * Math.sin((j / H) * Math.PI * 2 * f + p), weft = b * 0.7 + 0.3 * Math.sin((i / W) * Math.PI * 2 * g + q);
      let slub = 0;
      for (const s of slubs) {
        const off = s.up ? i - (s.at % W) : j - s.at, run = ((s.up ? j / H : i / W) - s.from + 1) % 1;
        if (off >= 0 && off < 3 && run < s.long) slub = Math.max(slub, s.deep * Math.sin((run / s.long) * Math.PI));
      }
      const weave = 0.98 - 0.13 * warp - 0.17 * weft - slub + ((i + j) & 1 ? 0.03 : -0.03), k = (j * W + i) * 4;
      data.fill(Math.round(255 * Math.min(1, (0.3 + 0.7 * near) * hem * weave)), k, k + 3);
      data[k + 3] = 255;
    }
  }
  glowMap = new THREE.DataTexture(data, W, H);
  glowMap.wrapS = THREE.RepeatWrapping;
  glowMap.magFilter = THREE.LinearFilter;
  glowMap.minFilter = THREE.LinearMipmapLinearFilter;
  glowMap.generateMipmaps = true;
  glowMap.anisotropy = 4;
  glowMap.channel = 1; // its own coordinates: the weave has real sizes in the first ones
  glowMap.needsUpdate = true;
  return glowMap;
}

/**
 * A shade's own material: its colour, lit from inside by the lamp (see the engine's applyLamp). Cloth has its weave.
 * Nothing shows through it, neither the bulb nor its own far side: the light in the cloth is all there is to see.
 */
function shadeMaterial(s: Shade) {
  const glass = GLASS.has(s.style);
  use(M.linen);
  return glowing(whole(new THREE.MeshStandardMaterial({
    color: s.color, vertexColors: true, roughness: glass ? 0.38 : 0.95, metalness: 0, side: THREE.DoubleSide,
    normalMap: M.linen.normalMap, normalScale: RELIEF(glass ? 0 : 0.8),
    emissive: new THREE.Color('#000000'), emissiveIntensity: 0, emissiveMap: shadeGlow(),
  })));
}

/**
 * The bulb shows through as a soft bright middle: where you look straight through the shade it is right behind the cloth, towards the
 * sides the light has come further and slantwise, so it is weaker and deeper in colour.
 */
function glowing<T extends THREE.MeshStandardMaterial>(m: T): T {
  m.userData.shade = true; // (a window mirrors it brighter than the rest: mirrors.ts)
  if (drawsPlain()) return m;
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
	float shFace = abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) ), shLit = mix( 0.4, 1.0, smoothstep( 0.1, 0.98, shFace ) );
	vec3 shHue = emissive / max( max( emissive.r, max( emissive.g, emissive.b ) ), 1e-4 );
	totalEmissiveRadiance *= shLit * pow( max( shHue, vec3( 0.02 ) ), vec3( 1.3 * ( 1.0 - shLit * vEmissiveGlow ) ) );`.replace('vEmissiveGlow', 'emissiveColor.g'));
  };
  m.customProgramCacheKey = () => 'lit-shade';
  return m;
}

/** The shade itself, with a hem round both openings of a cloth one. */
function shadeGeometry(s: Shade): THREE.BufferGeometry {
  const profile = shadeProfile(s.style, s.diameter, s.height), parts: THREE.BufferGeometry[] = [], bands: number[] = [], round = Math.max(1, Math.round((Math.PI * s.diameter) / WEAVE_M));
  const add = (g: THREE.BufferGeometry, v?: number) => {
    const own = (g.getAttribute('uv') as THREE.BufferAttribute).clone();
    for (let i = 0; i < own.count; i++) own.setXY(i, own.getX(i) * round, v ?? own.getY(i));
    metreUv(g, { metres: (M.linen.userData.metres as number | undefined) ?? 1, grain: null });
    g.setAttribute('uv1', own);
    parts.push(g);
  };
  add(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-3), y)), 40));
  if (!GLASS.has(s.style) && s.height > 0.05) for (const [[r, y], v, side] of [[profile[0]!, 0.01, 1], [profile[profile.length - 1]!, 0.99, -1]] as const) {
    const t = 0.0022, tall = Math.min(0.012, s.height * 0.07);
    add(new THREE.TorusGeometry(Math.max(r - t * 0.6, t), t, 6, 40).rotateX(Math.PI / 2).translate(0, y + side * t, 0), v);
    // A woven band sewn round it, darker than the cloth: it draws the shade's edge, also against a white wall or door.
    add(new THREE.CylinderGeometry(r + 0.0016, r + 0.0016, tall, 40, 1, true).translate(0, y + (side * tall) / 2, 0), v);
    bands.push(parts.length - 1);
  }
  for (const [i, p] of parts.entries()) p.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(p.getAttribute('position').count * 3).fill(bands.includes(i) ? 0.3 : 1), 3));
  if (parts.length === 1) return parts[0]!;
  const g = mergeGeometries(parts)!;
  for (const p of parts) p.dispose();
  return g;
}

// ---------- bulbs ----------

/** The part of a lamp that glows. `offColor`: how it looks when it is off. */
export const emissive = (offColor?: string, roughness = 0.45) => {
  const m = whole(new THREE.MeshStandardMaterial({
    color: offColor ?? '#f3ede3', emissive: new THREE.Color('#000000'), emissiveIntensity: 1, roughness,
  }));
  if (offColor) m.userData.off = offColor;
  return m;
};

/** A pear-shaped bulb round (0, 0, 0), `r` at its widest; `up` when its cap is above it (it hangs). */
function pear(r: number, up: boolean): THREE.BufferGeometry {
  const p: [number, number][] = [[0.45, -1.42], [0.47, -1.2], [0.62, -0.88], [0.88, -0.45], [1, 0], [0.93, 0.38], [0.71, 0.71], [0.38, 0.93], [0.002, 1]];
  const g = new THREE.LatheGeometry(p.map(([x, y]) => new THREE.Vector2(x * r, y * r)), 20);
  return up ? g.rotateX(Math.PI) : g;
}

// ---------- the lamps ----------

/** Something turned, its axis from `at` along `dir`: [radius, how far along]. */
function along(k: Kit, mat: THREE.Material, profile: [number, number][], at: THREE.Vector3, dir: THREE.Vector3, colour?: string) {
  const g = new THREE.LatheGeometry(profile.map(([r, v]) => new THREE.Vector2(Math.max(r, 1e-4), v)), 24);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  k.add(mat, g.translate(at.x, at.y, at.z), colour);
}

/** A spotlight's can, its closed back round and its lens set in behind a rim, `reach` from the swivel to the lens. */
const can = (r: number, reach: number): [number, number][] => [
  [0.001, -0.022], [r * 0.62, -0.02], [r * 0.9, -0.01], [r, 0.004], [r, reach - 0.014], [r * 1.08, reach - 0.01], [r * 1.08, reach], [r * 0.92, reach], [r * 0.86, reach - 0.007], [0.001, reach - 0.007],
];

/** The wire that holds a shade: a ring round the lamp holder and three spokes out to the shade. */
function spider(k: Kit, mat: THREE.Material, r0: number, y0: number, r1: number, y1: number, x = 0, z = 0) {
  if (r1 < r0 + 0.01) return;
  for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2 + 0.4; k.bar(mat, [x + Math.cos(a) * r0, y0, z + Math.sin(a) * r0], [x + Math.cos(a) * r1, y1, z + Math.sin(a) * r1], 0.0014, 5); }
}

/** A cap against the ceiling that a cord or a stem comes out of. */
const rose = (r: number, up: number): [number, number][] => [[0.004, up - r * 0.6], [r * 0.35, up - r * 0.58], [r * 0.86, up - r * 0.3], [r, up - r * 0.08], [r, up]];

/**
 * Draws a lamp into its group: the metal and cable, the shade, and what glows. `src`: where its light comes from in its
 * own frame. `up`: how far above it the ceiling is.
 */
export function drawLamp(group: THREE.Group, d: DrawnFixture, src: readonly [number, number, number], up: number) {
  const { shade } = d, k = new Kit(Math.round(d.length * 10 + d.arms));
  const glow = emissive(d.kind === 'recessed' ? '#2a2521' : undefined, d.kind === 'ceiling' ? 0.3 : 0.45);
  const shades: THREE.MeshStandardMaterial[] = [], mounted = up > 0.004 && up <= MOUNTED;
  const put = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, cast = false) => {
    const m = mesh(geo, mat, cast);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  /** Adds the shade with its underside at (x, y, z); answers its top's height and radius. */
  const addShade = (s: Shade, y: number, z = 0): { top: number; r: number } => {
    const material = shadeMaterial(s), p = shadeProfile(s.style, s.diameter, s.height);
    shades.push(material);
    put(shadeGeometry(s), material, 0, y, z, true);
    return { top: y + s.height, r: p[p.length - 1]![0] };
  };
  const black = TRIM.black;

  switch (d.kind) {
    case 'ceiling': {
      // An opal glass bowl in a slim metal ring.
      const y = mounted ? up : 0.03, R = 0.195, deep = 0.078, bowl: [number, number][] = [];
      for (let i = 0; i <= 9; i++) { const a = (i / 9) * Math.PI * 0.5; bowl.push([R * Math.sin(a) ** 0.82, y - 0.016 - deep * Math.max(0, Math.cos(a)) ** 1.15]); }
      // The light of a lit lamp shows from above too, where the home is seen without its ceilings.
      const under = new THREE.LatheGeometry(bowl.map(([r, v]) => new THREE.Vector2(r, v)), 44), over = new THREE.CylinderGeometry(R + 0.006, R + 0.006, 0.002, 44).translate(0, y - 0.001, 0);
      put(mergeGeometries([under, over])!, glow);
      under.dispose(); over.dispose();
      k.turned(M.brass, [[R - 0.004, y - 0.022], [R + 0.006, y - 0.022], [R + 0.008, y - 0.019], [R + 0.008, y - 0.002], [R + 0.0065, y]], 0, 0, 0, 44);
      break;
    }
    case 'recessed': {
      // Flush in the ceiling: a thin white ring round a lens that is dark when off.
      k.turned(M.ceramic, [[0.036, -0.0012], [0.041, -0.0052], [0.047, -0.006], [0.055, -0.003], [0.056, 0]], 0, 0, 0, 36);
      k.build(group);
      if (mounted) k.post(M.trim, 0.052, up, 0, 0, 0, 0.052, 32, TRIM.white);
      put(new THREE.CylinderGeometry(0.039, 0.039, 0.003, 28), glow, 0, -0.0015);
      break;
    }
    case 'spot': {
      const top = mounted ? up : 0, t = d.tilt * DEG, dir = new THREE.Vector3(0, -Math.sin(t), Math.cos(t)), pivot = new THREE.Vector3(0, -SPOT_PIVOT, 0);
      k.turned(M.metal, [[0.004, -0.02], [0.032, -0.019], [0.042, -0.012], [0.042, top], [0.001, top]], 0, 0, 0, 28);
      k.post(M.metal, 0.0065, SPOT_PIVOT - 0.016, 0, -SPOT_PIVOT, 0, 0.0065, 12);
      k.bar(M.metal, [-0.036, -SPOT_PIVOT, 0], [0.036, -SPOT_PIVOT, 0], 0.006, 10);
      along(k, M.metal, can(0.033, SPOT_REACH), pivot, dir);
      const lens = new THREE.CylinderGeometry(0.0285, 0.0285, 0.002, 24);
      lens.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
      put(lens, glow, ...pivot.addScaledVector(dir, SPOT_REACH - 0.005).toArray());
      break;
    }
    case 'track': {
      put(new THREE.BoxGeometry(d.length, 0.022, 0.035), M.metal, 0, -0.011);
      const t = d.tilt * DEG, dir = new THREE.Vector3(0, -Math.sin(t), Math.cos(t)), turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      if (mounted) for (const s of d.length > 0.5 ? [-0.36, 0.36] : [0]) k.post(M.metal, 0.014, up, s * d.length, 0, 0, 0.014, 14);
      // The rail runs along local x; every head aims across it, along the facing. All lenses share one shape.
      const lens = new THREE.CylinderGeometry(0.0255, 0.0255, 0.002, 20).applyQuaternion(turn);
      for (const x of trackHeadOffsets(d.length, d.heads)) {
        const pivot = new THREE.Vector3(x, -TRACK_PIVOT, 0);
        k.box(M.metal, 0.06, 0.012, 0.03, x, -0.033, 0, 0.003);
        k.post(M.metal, 0.0055, TRACK_PIVOT - 0.03, x, -TRACK_PIVOT, 0, 0.0055, 10);
        along(k, M.metal, can(0.029, TRACK_REACH), pivot, dir);
        put(lens, glow, ...pivot.addScaledVector(dir, TRACK_REACH - 0.005).toArray());
      }
      break;
    }
    case 'pendant': {
      const cord = (from: number) => {
        const top = Math.max(from + 0.02, up);
        k.bar(M.trim, [0, from, 0], [0, top, 0], 0.0032, 8, black);
        if (up > from + 0.06) k.turned(M.trim, rose(0.05, up), 0, 0, 0, 28, black);
      };
      if (shade) {
        const s = addShade(shade, -shade.height * 0.6), cap = Math.min(s.r + 0.006, 0.05), holder = Math.max(s.top - 0.09, 0.03);
        // A narrow opening is closed by a metal cap; a wide one shows the wire that holds the shade.
        if (s.r < 0.06) k.turned(M.brass, [[cap, s.top - 0.012], [cap, s.top - 0.004], [cap * 0.7, s.top + 0.004], [0.014, s.top + 0.018], [0.011, s.top + 0.04], [0.003, s.top + 0.042]], 0, 0, 0, 24);
        else spider(k, M.trim, 0.018, s.top - 0.014, s.r - 0.002, s.top - 0.006);
        k.post(M.trim, 0.019, Math.max(s.top - 0.01 - holder, 0.02), 0, holder, 0, 0.017, 16, black);
        cord(s.r < 0.06 ? s.top + 0.04 : s.top - 0.02);
        put(pear(0.032, true), glow);
      } else {
        k.turned(M.brass, [[0.017, 0.048], [0.02, 0.052], [0.02, 0.092], [0.012, 0.104], [0.003, 0.106]], 0, 0, 0, 20);
        cord(0.104);
        put(pear(0.045, true), glow);
      }
      break;
    }
    case 'chandelier': {
      const R = chandelierRadius(d.arms), top = Math.max(0.12, up);
      k.turned(M.brass, rose(0.06, top), 0, 0, 0, 28);
      k.bar(M.brass, [0, 0.04, 0], [0, top - 0.02, 0], 0.0055, 10);
      k.turned(M.brass, [[0.001, -0.128], [0.011, -0.122], [0.015, -0.11], [0.007, -0.096], [0.012, -0.088], [0.034, -0.066], [0.044, -0.042], [0.036, -0.018], [0.016, -0.002], [0.012, 0.016], [0.021, 0.03], [0.009, 0.046], [0.001, 0.048]], 0, 0, 0, 28);
      const flame = new THREE.LatheGeometry(([[0.009, 0.014], [0.0125, 0.024], [0.0165, 0.036], [0.015, 0.05], [0.0085, 0.066], [0.0005, 0.078]] as const).map(([r, y]) => new THREE.Vector2(r, y)), 14);
      const sGeo = shade ? shadeGeometry(shade) : null, sMat = shade ? shadeMaterial(shade) : null;
      if (sMat) shades.push(sMat);
      for (const [x, z] of chandelierArmEnds(d.arms)) {
        const c = x / R, s = z / R, at = (r: number, y: number) => [c * r, y, s * r] as [number, number, number];
        k.pipe(M.brass, [at(0.03, -0.045), at(R * 0.34, -0.078), at(R * 0.72, -0.078), at(R * 0.96, -0.05), at(R, -0.02)], 0.0055, 7);
        k.turned(M.brass, [[0.004, -0.03], [0.013, -0.026], [0.023, -0.01], [0.025, -0.003], [0.001, -0.003]], x, 0, z, 16);
        k.post(M.trim, 0.0105, 0.02, x, -0.004, z, 0.0105, 12, '#efe9dc');
        put(flame, glow, x, 0, z);
        if (shade && sGeo && sMat) {
          put(sGeo, sMat, x, 0.025 - shade.height * 0.35, z, true);
          const r = shadeProfile(shade.style, shade.diameter, shade.height)[0]![0];
          spider(k, M.brass, 0.01, 0.006, r - 0.002, 0.025 - shade.height * 0.35 + 0.004, x, z);
        }
      }
      break;
    }
    case 'wall': {
      // A back plate on the wall face (the lamp's local z = 0 plane); the arm reaches into the room along +z.
      const sz = src[2], low = shade ? Math.max(-0.085, -shade.height * 0.45 - 0.012) : -0.058;
      k.add(M.brass, roundBox(0.085, 0.15, 0.016, 0.008, 3).translate(0, 0, 0.008));
      k.pipe(M.brass, [[0, -0.045, 0.014], [0, low, sz * 0.45], [0, low, sz * 0.82], [0, low + 0.02, sz], [0, -0.03, sz]], 0.0065, 10);
      k.turned(M.brass, [[0.006, -0.062], [0.017, -0.056], [0.018, -0.032], [0.013, -0.028]], 0, 0, sz, 18);
      if (shade) spider(k, M.brass, 0.016, -0.04, shade.diameter / 2 - 0.002, -shade.height * 0.45 + 0.004, 0, sz);
      // Its own place is in the middle of the plate, where a tap looks for it.
      k.noShadow(M.brass);
      const from = group.children.length;
      k.build(group);
      for (const m of group.children.slice(from) as THREE.Mesh[]) { m.geometry.translate(0, 0, -0.008); m.position.z = 0.008; }
      if (shade) addShade(shade, -shade.height * 0.45, sz);
      put(pear(shade ? 0.028 : 0.036, false), glow, 0, 0, sz);
      break;
    }
    case 'floor_lamp': {
      const by = src[1];
      k.turned(M.metal, [[0.001, 0], [0.138, 0], [0.141, 0.004], [0.141, 0.013], [0.134, 0.02], [0.024, 0.026], [0.017, 0.032], [0.014, 0.05], [0.001, 0.05]], 0, 0, 0, 40);
      k.post(M.brass, 0.0095, by - 0.09, 0, 0.04, 0, 0.0095, 14);
      k.turned(M.brass, [[0.0095, by - 0.082], [0.018, by - 0.076], [0.019, by - 0.036], [0.014, by - 0.032], [0.001, by - 0.032]], 0, 0, 0, 18);
      if (shade) {
        addShade(shade, FLOOR_SHADE_BASE);
        spider(k, M.brass, 0.018, by - 0.05, shade.diameter / 2 - 0.002, FLOOR_SHADE_BASE + 0.004);
      }
      put(pear(shade ? 0.032 : 0.045, false), glow, 0, by);
      break;
    }
    case 'table_lamp': {
      const by = src[1];
      k.turned(M.ceramic, [[0.001, 0], [0.056, 0], [0.06, 0.005], [0.071, 0.035], [0.083, 0.075], [0.086, 0.1], [0.08, 0.13], [0.06, 0.16], [0.034, 0.18], [0.021, 0.19], [0.019, 0.2], [0.001, 0.201]], 0, 0, 0, 36);
      k.post(M.brass, 0.0085, Math.max(by - 0.05 - 0.196, 0.004), 0, 0.196, 0, 0.0085, 14);
      k.turned(M.brass, [[0.0085, by - 0.066], [0.017, by - 0.06], [0.018, by - 0.032], [0.013, by - 0.028], [0.001, by - 0.028]], 0, 0, 0, 18);
      if (shade) {
        addShade(shade, TABLE_SHADE_BASE);
        spider(k, M.brass, 0.017, by - 0.045, shade.diameter / 2 - 0.002, TABLE_SHADE_BASE + 0.004);
      }
      put(pear(shade ? 0.027 : 0.034, false), glow, 0, by);
      break;
    }
    case 'strip': {
      // The light line, in a slim aluminium channel.
      put(new THREE.BoxGeometry(d.length, 0.01, 0.016), glow, d.length / 2);
      k.box(M.trim, d.length, 0.004, 0.022, d.length / 2, 0.005, 0, 0, TRIM.steel);
      break;
    }
    default: {
      // A bare globe: on a cord from the ceiling when that is near, else standing in its holder.
      const hangs = up > 0.1 && up < 1.3, s = hangs ? 1 : -1;
      put(new THREE.SphereGeometry(0.048, 28, 18), glow);
      k.turned(M.brass, hangs ? [[0.021, 0.041], [0.019, 0.06], [0.001, 0.061]] : [[0.001, -0.061], [0.019, -0.06], [0.021, -0.041]], 0, 0, 0, 20);
      k.post(M.trim, 0.0215, 0.036, 0, hangs ? 0.058 : -0.094, 0, 0.0215, 18, black);
      if (hangs) { k.bar(M.trim, [0, s * 0.09, 0], [0, up, 0], 0.0032, 8, black); k.turned(M.trim, rose(0.045, up), 0, 0, 0, 26, black); }
    }
  }
  if (!k.empty) {
    if (d.kind !== 'floor_lamp' && d.kind !== 'table_lamp') k.noShadow(M.metal, M.brass, M.trim, M.ceramic);
    k.build(group);
  }
  // The tour's outlines show a lamp by its shade or its glass, not by its cord, wire and rings; a spotlight by its can.
  if (d.kind !== 'spot' && d.kind !== 'track') group.traverse((o) => { const m = (o as THREE.Mesh).material; if (m === M.metal || m === M.trim || m === M.gloss) o.userData.bpThin = true; });
  return { emitters: [glow], shades };
}
