/**
 * You, seen from behind (docs/WALK.md "The figure"). `Avatar` is all the rest of the engine knows of the figure, so a
 * character from a file can take its place: load() fetches it, setPose() says where it is and what it does, tick() eases
 * towards that. Until then this is a grown-up built from code, in a jumper, trousers and socks, no image files.
 *
 * Its feet are at the object's origin and it faces -z, as yaw 0 looks (lib/third-person.ts). lib/gait.ts says how the
 * body moves; here are its shapes, skinned over bones as a character from a file would be.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { reachTo, type Arm } from './person-reach';
import { AT_REST, hipJoint, LEG, moveOn, STAND, tipOf, type BodyPose, type Doing } from '../lib/gait';

/** Where the figure is and what it does now, and where it looks: from the way its body faces, radians. */
export type AvatarPose = Doing;

/** Where the middle of a shoe is, on the body: to its right, behind it (z), how high its sole is over the floor, m, and turned to the left, radians. */
export type Sole = { x: number; z: number; up: number; turn: number };

export interface Avatar {
  /** Goes in the scene. Everything in it casts a shadow; its materials may be faded (opacity) from outside. */
  readonly object: THREE.Object3D;
  /** The person from his file, not the figure built from code. */
  readonly person?: boolean;
  /** Ready to be drawn: at once for the one built here, after its file for one that has a file. Rejects when it can't be. */
  load(): Promise<void>;
  setPose(pose: AvatarPose): void;
  /** `dt` seconds on, towards the pose: true while something still moves. */
  tick(dt: number): boolean;
  /** His left and his right shoe as they are now; left out, he has them as one who stands. */
  soles?(): readonly Sole[];
  dispose(): void;
}

/** Before anyone says where it is. */
export const STANDING: AvatarPose = { pos: [0, 0], heading: 0, turn: 0, speed: 0, phase: 0, anim: 'idle', look: { yaw: 0, pitch: 0 } };

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smooth = (k: number) => { const t = clamp(k, 0, 1); return t * t * (3 - 2 * t); };

// ---------- shapes ----------

/** One ring of a loft: how high, half its width, how far it reaches to the front and to the back, where its middle is (z, x), and its tilt towards +x, degrees. */
type Ring = readonly [y: number, w: number, front: number, back: number, z?: number, x?: number, tilt?: number];
type Shape = (p: THREE.Vector3) => void;

/** A smooth skin over rings, closed at both ends. `e`: 2 is round, more is squarer. `shape` may move each point. */
function loft(rings: readonly Ring[], { around = 20, per = 3, e = 2.1, shape }: { around?: number; per?: number; e?: number; shape?: Shape } = {}): THREE.BufferGeometry {
  const up = rings[0]![0] < rings.at(-1)![0] ? rings : [...rings].reverse();
  const at = (i: number, k: number) => up[clamp(i, 0, up.length - 1)]![k] ?? 0;
  /** Between two rings, smoothly through all of them (Catmull-Rom). */
  const between = (i: number, t: number, k: number) => {
    const [a, b, c, d] = [at(i - 1, k), at(i, k), at(i + 1, k), at(i + 2, k)];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  };
  const pos: number[] = [], index: number[] = [], p = new THREE.Vector3();
  const put = (x: number, y: number, z: number) => { p.set(x, y, z); shape?.(p); pos.push(p.x, p.y, p.z); };
  const last = up.length - 1, rows = last * per + 1;
  for (let r = 0; r < rows; r++) {
    const i = Math.min(last - 1, Math.floor(r / per)), t = r / per - i;
    const [y, w, front, back, z, x, tilt] = [0, 1, 2, 3, 4, 5, 6].map((k) => between(i, t, k)) as [number, number, number, number, number, number, number];
    const over = Math.cos(tilt * DEG) * Math.max(0, w), rise = Math.sin(tilt * DEG) * Math.max(0, w);
    for (let j = 0; j < around; j++) {
      const a = (j / around) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
      const round = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / e);
      put(x + over * round(c), y + rise * round(c), z + Math.max(0, s > 0 ? back : front) * round(s));
    }
  }
  for (const i of [0, last]) put(at(i, 5), at(i, 0), at(i, 4) + (at(i, 3) - at(i, 2)) / 2);
  const low = rows * around, high = low + 1, top = low - around;
  for (let j = 0; j < around; j++) {
    const n = (j + 1) % around;
    index.push(low, j, n, high, top + n, top + j);
    for (let r = 0; r < low - around; r += around) index.push(r + j, r + around + j, r + n, r + n, r + around + j, r + around + n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

type P3 = readonly [number, number, number];
/** A piece of a finger: a capsule from a to b. */
function finger(a: P3, b: P3, r: number): THREE.BufferGeometry {
  const from = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(from);
  const g = new THREE.CapsuleGeometry(r, d.length(), 3, 8);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  g.translate(from.x + d.x / 2, from.y + d.y / 2, from.z + d.z / 2);
  g.deleteAttribute('uv');
  return g;
}

/** A round lump, as wide, tall and deep as asked, turned by `turn` as seen from behind. */
function lump(at: P3, size: P3, turn = 0): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(0.5, 12, 8).scale(size[0], size[1], size[2]).rotateZ(turn).translate(at[0], at[1], at[2]);
  g.deleteAttribute('uv');
  return g;
}

/** Lays a piece round the front of the head, which is `w` to each side and `d` deep there: straight, its ends would stand off the face. */
function laid(g: THREE.BufferGeometry, w: number, d: number): THREE.BufferGeometry {
  const p = g.attributes.position!, front = (x: number) => d * (1 - Math.min(1, Math.abs(x) / w) ** 2.1) ** (1 / 2.1);
  let mid = 0;
  for (let i = 0; i < p.count; i++) mid += p.getX(i) / p.count;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + front(mid) - front(p.getX(i)));
  g.computeVertexNormals();
  return g;
}

/** The same shape for the other side of the body. */
function mirrored(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = g.clone().scale(-1, 1, 1), i = m.index!;
  for (let k = 0; k < i.count; k += 3) { const a = i.getX(k); i.setX(k, i.getX(k + 1)); i.setX(k + 1, a); }
  m.computeVertexNormals();
  return m;
}

/** Soft folds in cloth: a few millimetres in and out, strongest round `y`, slanting round the limb. */
const folds = (y: number, reach: number, deep: number, slant = 1): Shape => (p) => {
  const k = Math.exp(-(((p.y - y) / reach) ** 2)) * deep, wave = Math.sin(p.y * 165 + slant * Math.sin(Math.atan2(p.z, Math.abs(p.x) - 0.1) + 1) * 2.2) * k;
  p.z += Math.sign(p.z) * wave;
  p.x += Math.sign(p.x - (Math.abs(p.x) > 0.05 ? Math.sign(p.x) * 0.12 : 0)) * wave * 0.6;
};
const all = (...shapes: Shape[]): Shape => (p) => { for (const f of shapes) f(p); };
const bump = (v: number, at: number, wide: number) => Math.exp(-(((v - at) / wide) ** 2));

// Everything is modelled standing straight, arms down, feet at the origin: heights are over the floor.
/** Over the hip joints, the point the upper body bends and turns round; the shoulders, elbows, wrists; the foot of the neck; the joint under the skull. */
const WAIST = STAND + 0.1, SHOULDER = [0.176, 1.372, 0.008] as const, ELBOW = [0.182, 1.09] as const, WRIST = 0.845;
const NECK = [0, 1.462, 0.006] as const, SKULL = [0, 1.524, -0.008] as const;
const KNEE = STAND - LEG.thigh, ANKLE = KNEE - LEG.shin;

/** The back of a jumper: the shoulder blades, the hollow of the spine between them, and a little slack over the hem. */
const back: Shape = (p) => {
  if (p.z <= 0) return;
  p.z += 0.007 * bump(Math.abs(p.x), 0.075, 0.04) * bump(p.y, 1.29, 0.08) - 0.007 * bump(p.x, 0, 0.022) * bump(p.y, 1.2, 0.16);
};
const jumper = () => loft([
  [0.876, 0.162, 0.104, 0.126], [0.868, 0.178, 0.121, 0.144], [0.9, 0.18, 0.125, 0.147], [0.916, 0.178, 0.124, 0.143], [0.965, 0.174, 0.121, 0.132], [1.02, 0.167, 0.116, 0.12],
  [1.09, 0.161, 0.111, 0.109], [1.17, 0.16, 0.112, 0.108], [1.25, 0.166, 0.117, 0.114], [1.315, 0.173, 0.114, 0.116], [1.362, 0.172, 0.101, 0.11],
  [1.396, 0.155, 0.085, 0.098], [1.424, 0.12, 0.071, 0.085], [1.447, 0.081, 0.061, 0.072], [1.464, 0.062, 0.057, 0.063], [1.492, 0.0585, 0.056, 0.0585], [1.497, 0.053, 0.05, 0.053],
], { around: 36, e: 2.25, shape: all(back, folds(0.965, 0.05, 0.0028), folds(1.1, 0.05, 0.0014, 3)) });

/** The right sleeve, out of the shoulder and down. */
const sleeve = () => loft([
  [1.362, 0.036, 0.046, 0.05, 0.006, 0.085, 72], [1.359, 0.045, 0.056, 0.061, 0.007, 0.118, 60], [1.344, 0.0505, 0.061, 0.067, 0.008, 0.147, 43], [1.316, 0.0525, 0.062, 0.067, 0.008, 0.168, 23],
  [1.275, 0.051, 0.06, 0.065, 0.008, 0.176, 8], [1.215, 0.048, 0.056, 0.06, 0.008, 0.179, 2], [1.15, 0.0455, 0.052, 0.056, 0.008, 0.181], [1.09, 0.0435, 0.049, 0.052, 0.008, 0.182],
  [1.02, 0.0435, 0.047, 0.05, 0.007, 0.182], [0.95, 0.04, 0.043, 0.045, 0.006, 0.182], [0.902, 0.038, 0.041, 0.042, 0.006, 0.182], [0.892, 0.0335, 0.036, 0.037, 0.006, 0.182],
  [0.856, 0.0325, 0.035, 0.036, 0.006, 0.182], [0.851, 0.027, 0.029, 0.03, 0.006, 0.182],
], { around: 22, shape: all(folds(1.09, 0.05, 0.0032), folds(0.93, 0.025, 0.0022), folds(1.29, 0.04, 0.002, 2)) });

const seat = () => loft([
  [0.785, 0.008, 0.02, 0.03], [0.808, 0.024, 0.052, 0.07], [0.838, 0.056, 0.077, 0.1], [0.875, 0.11, 0.087, 0.108], [0.92, 0.142, 0.09, 0.106], [0.965, 0.152, 0.096, 0.104], [1.01, 0.156, 0.1, 0.106], [1.05, 0.145, 0.092, 0.096],
], { around: 28, e: 2.3 });

/** The right trouser leg, from inside the seat to its hem. */
const trouser = () => loft([
  [0.99, 0.045, 0.055, 0.06, 0, 0.078], [0.96, 0.066, 0.078, 0.086, 0, 0.081], [0.91, 0.077, 0.09, 0.104, 0, 0.084], [0.86, 0.0845, 0.097, 0.114, 0, 0.087],
  [0.8, 0.084, 0.093, 0.104, 0, 0.089], [0.7, 0.077, 0.085, 0.088, 0, 0.09], [0.59, 0.068, 0.075, 0.073, 0, 0.09], [KNEE, 0.063, 0.069, 0.066, 0, 0.09],
  [0.42, 0.061, 0.063, 0.069, 0, 0.09], [0.32, 0.059, 0.06, 0.067, 0, 0.09], [0.2, 0.056, 0.058, 0.061, 0, 0.09], [0.126, 0.057, 0.065, 0.062, 0, 0.09],
  [0.108, 0.057, 0.065, 0.062, 0, 0.09], [0.11, 0.047, 0.05, 0.05, 0, 0.09],
], { around: 24, shape: all(folds(0.5, 0.05, 0.003), folds(0.16, 0.045, 0.0042), folds(0.83, 0.05, 0.002, 2)) });

/** The right sock: lofted along the foot [ahead of the ankle, half width, bottom, top], laid down, and its shaft up the shin. */
function sock(): THREE.BufferGeometry[] {
  const along: Ring[] = ([
    [-0.063, 0.01, -0.052, -0.034], [-0.056, 0.026, -0.072, -0.012], [-0.036, 0.033, -0.0795, 0.02], [-0.004, 0.0355, -0.08, 0.034], [0.03, 0.037, -0.078, 0.02],
    [0.07, 0.041, -0.077, -0.008], [0.11, 0.0455, -0.0795, -0.028], [0.135, 0.0455, -0.08, -0.034], [0.158, 0.042, -0.0795, -0.041], [0.176, 0.031, -0.077, -0.049], [0.186, 0.013, -0.071, -0.058],
  ] as const).map(([s, w, lo, hi]) => [s, w, (hi - lo) / 2, (hi - lo) / 2, (hi + lo) / 2]);
  const foot = loft(along, { around: 20, e: 2.5 }).rotateX(-Math.PI / 2).translate(0.09, ANKLE, 0);
  const shaft = loft([[-0.045, 0.031, 0.034, 0.035], [0, 0.034, 0.037, 0.037], [0.05, 0.036, 0.039, 0.039], [0.1, 0.037, 0.04, 0.04]]).translate(0.09, ANKLE, 0);
  return [foot, shaft];
}

/** The right hand, hanging at rest: its palm to the thigh, the thumb ahead, the fingers curled. */
function hand(): THREE.BufferGeometry[] {
  const palm = loft([
    [0.03, 0.018, 0.0235, 0.0235], [-0.008, 0.018, 0.0255, 0.0255], [-0.038, 0.0165, 0.035, 0.036], [-0.07, 0.015, 0.0385, 0.0375], [-0.086, 0.0105, 0.035, 0.034],
  ], { around: 16, per: 2, e: 2.6 });
  const fingers = ([[-0.029, 0.058, 0.0084], [-0.0098, 0.065, 0.0087], [0.0098, 0.061, 0.0084], [0.0275, 0.048, 0.0074]] as const).flatMap(([z, long, r]) => {
    const middle = [-0.009, -0.079 - long * 0.5, z * 0.95] as const;
    return [finger([0, -0.077, z], middle, r), finger(middle, [-0.03, -0.079 - long * 0.86, z * 0.9], r * 0.92)];
  });
  const joint = [-0.013, -0.056, -0.044] as const;
  const parts = [palm, ...fingers, finger([-0.004, -0.02, -0.024], joint, 0.0112), finger(joint, [-0.021, -0.083, -0.046], 0.0092)];
  return parts.map((g) => g.translate(ELBOW[0], WRIST, 0.006));
}

/** The head over the joint under the skull, chin to crown; the eyes are 8.6 cm up. */
const HEAD: readonly Ring[] = [
  [-0.036, 0.02, 0.018, 0.03, -0.052], [-0.029, 0.034, 0.034, 0.05, -0.044], [-0.012, 0.0455, 0.054, 0.07, -0.028], [0.012, 0.055, 0.07, 0.078, -0.016],
  [0.038, 0.0625, 0.08, 0.086, -0.008], [0.066, 0.0685, 0.085, 0.094, -0.002], [0.098, 0.072, 0.088, 0.099, 0.002], [0.128, 0.0728, 0.088, 0.101, 0.004],
  [0.155, 0.067, 0.08, 0.096, 0.006], [0.177, 0.0535, 0.063, 0.078, 0.009], [0.191, 0.0355, 0.042, 0.051, 0.012], [0.1985, 0.0165, 0.019, 0.023, 0.014], [0.2003, 0.004, 0.004, 0.005, 0.015],
];
const EYE = 0.086;
/** Nose, brow, eye sockets, lips and chin, out of (or into) the front of the head. */
const face: Shape = (p) => {
  if (p.z > -0.02) return;
  const { y } = p, x = Math.abs(p.x), at = (cx: number, cy: number, wx: number, wy: number) => bump(x, cx, wx) * bump(y, cy, wy);
  const down = clamp((0.1 - y) / 0.045, 0, 1), nose = down * smooth((y - 0.037) / 0.016) * bump(x, 0, 0.0085 + 0.006 * smooth((down - 0.5) / 0.4));
  p.z -= 0.02 * nose + 0.0035 * at(0.024, 0.107, 0.022, 0.009) - 0.008 * at(0.031, EYE, 0.014, 0.011) + 0.003 * at(0.045, 0.058, 0.018, 0.018)
    + 0.005 * at(0, 0.017, 0.02, 0.0075) - 0.002 * at(0, 0.0165, 0.02, 0.0018) + 0.005 * at(0, -0.02, 0.02, 0.012);
};
/** The hairline over the joint, m, by the angle from straight ahead (degrees): brow, temple, before the ear, over it, behind it, nape. */
const HAIRLINE = [[0, 0.148], [36, 0.143], [60, 0.122], [77, 0.07], [88, 0.092], [106, 0.07], [126, 0.03], [150, 0.01], [180, 0.004]] as const;
/** Short hair: the head's own shape pushed out of its middle over the hairline, fuller towards the crown, close at the nape, in soft locks. */
const hair: Shape = (p) => {
  const a = Math.abs(Math.atan2(p.x, -p.z)) / DEG, i = Math.max(1, HAIRLINE.findIndex(([d]) => d >= a));
  const [d0, h0] = HAIRLINE[i - 1]!, [d1, h1] = HAIRLINE[i]!, line = h0 + (h1 - h0) * smooth((a - d0) / (d1 - d0));
  // Up through the skin at an even slope: the edge falls on the line, also between two rows of points.
  const over = clamp((p.y - line) / 0.016, -1, 1), high = smooth((p.y - 0.05) / 0.13);
  const swirl = Math.atan2(p.x, -p.z) + 7 * p.y;
  const locks = (0.0021 * Math.sin(swirl * 13) + 0.0011 * Math.sin(swirl * 29 + 40 * p.y)) * smooth((p.y - line) / 0.06) * (1 - 0.8 * smooth((p.y - 0.17) / 0.03));
  const out = over * (0.004 + (over > 0 ? 0.007 * smooth((p.y - line) / 0.08) + 0.013 * high + locks : 0));
  const y = Math.max(0, p.y - 0.09), z = p.z - 0.008, r = Math.hypot(p.x, y, z) || 1;
  p.x += (p.x / r) * out; p.y += (y / r) * out; p.z += (z / r) * out;
};
/** Eyes that look ahead under their lids, and brows. */
const sockets = (part: 'white' | 'lid' | 'dark') => [1, -1].flatMap((s) => {
  const x = s * 0.0305, on = (at: P3, size: P3, turn = 0) => laid(lump(at, size, turn), 0.072, 0.088);
  if (part === 'white') return [on([x, EYE, -0.0737], [0.0235, 0.0115, 0.011])];
  if (part === 'lid') return [on([x, EYE + 0.0048, -0.0744], [0.029, 0.0075, 0.0125])];
  return [on([x, EYE - 0.0008, -0.0779], [0.0098, 0.0092, 0.0036]), on([x + s * 0.002, EYE + 0.0225, -0.0797], [0.03, 0.005, 0.0075], -s * 0.02)];
});
const ears = () => [1, -1].flatMap((s) => [lump([s * 0.0745, 0.068, 0.01], [0.013, 0.054, 0.032], -s * 0.17), lump([s * 0.0795, 0.071, 0.014], [0.009, 0.046, 0.018], -s * 0.17)]);

// ---------- the figure ----------

/** Which two bones move a point, and the second one's share. */
type Hold = readonly [a: number, b: number, share: number];
type Skinned = { g: THREE.BufferGeometry; hold: (p: THREE.Vector3) => Hold };
const BONE = { hips: 0, chest: 1, neck: 2, head: 3 } as const;
/** The bones of one side, 0 left and 1 right. */
const legBone = (i: number) => 4 + i * 4, armBone = (i: number) => 12 + i * 3;

/** Pieces of one cloth in one mesh over the bones. */
function skin(parts: readonly Skinned[], material: THREE.Material, bones: THREE.Skeleton): THREE.SkinnedMesh {
  const p = new THREE.Vector3();
  const g = mergeGeometries(parts.map(({ g, hold }) => {
    const at = g.getAttribute('position'), index = new Uint16Array(at.count * 4), weight = new Float32Array(at.count * 4);
    for (let i = 0; i < at.count; i++) {
      const [a, b, share] = hold(p.fromBufferAttribute(at, i));
      index.set([a, b], i * 4); weight.set([1 - share, share], i * 4);
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
    return g;
  }))!;
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false; // its box is that of standing straight
  mesh.bind(bones, new THREE.Matrix4());
  return mesh;
}

/**
 * Its back is to the lamps you walk towards, and at night they may all be off: everything on it has a little light of its
 * own, so you never lose yourself. Dark things have as much as they need to be seen: else only a jumper would be left of you.
 */
const ownLight = (c: THREE.Color) => Math.max(0.05, 0.008 / (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b));
const cloth = (color: string, roughness = 0.95) => new THREE.MeshStandardMaterial({
  color, roughness, metalness: 0,
  // Fades grain by grain, not see-through (you never see into a head), and fading it changes a number, not its shader.
  alphaHash: true,
  emissive: color, emissiveIntensity: ownLight(new THREE.Color(color)),
});

const FOOT = new THREE.Quaternion(), EULER = new THREE.Euler();
const ARM: Arm = { upper: SHOULDER[1] - ELBOW[1], lower: ELBOW[1] - WRIST, hand: 0.15 };

class BuiltFigure implements Avatar {
  readonly object = new THREE.Group();
  private readonly bones: THREE.Bone[] = [];
  private readonly skeleton: THREE.Skeleton;
  private pose: AvatarPose = STANDING;
  /** What is eased: how much it walks, runs and turns, where the head looks, and where its feet are. */
  private moving = AT_REST;

  constructor() {
    this.object.name = 'you';
    /** A bone at a place given from the figure's own origin. */
    const bone = (parent: THREE.Object3D, at: P3): THREE.Bone => {
      const b = new THREE.Bone();
      parent.add(b);
      b.position.set(...at).sub(parent.getWorldPosition(new THREE.Vector3()));
      b.updateMatrixWorld(true);
      this.bones.push(b);
      return b;
    };
    bone(this.object, [0, STAND, 0]);
    bone(bone(bone(this.object, [0, WAIST, 0]), NECK), SKULL);
    for (const s of [-1, 1]) {
      const x = s * LEG.hip, hip = bone(this.object, [x, STAND, 0]);
      hip.rotation.order = 'ZXY';
      bone(bone(bone(hip, [x, KNEE, 0]), [x, ANKLE, 0]), [x, ANKLE - LEG.ankle, -LEG.ball]);
    }
    for (const s of [-1, 1]) {
      const shoulder = bone(this.bones[BONE.chest]!, [s * SHOULDER[0], SHOULDER[1], SHOULDER[2]]);
      shoulder.rotation.order = 'ZXY';
      bone(bone(shoulder, [s * ELBOW[0], ELBOW[1], SHOULDER[2]]), [s * ELBOW[0], WRIST, SHOULDER[2]]);
    }
    const skeleton = this.skeleton = new THREE.Skeleton(this.bones);

    const both = (g: THREE.BufferGeometry, hold: (i: number, p: THREE.Vector3) => Hold): Skinned[] =>
      [mirrored(g), g].map((side, i) => ({ g: side, hold: (p) => hold(i, p) }));
    const to = (b: number) => (): Hold => [b, b, 0];
    /** From one bone to the next, softly over `soft` metres either side of `at`. */
    const over = (v: number, at: number, soft: number) => smooth((at + soft - v) / (2 * soft));
    const alongLeg = (i: number, p: THREE.Vector3): Hold => {
      const b = legBone(i);
      if (p.y > 0.7) return [BONE.hips, b, over(p.y, STAND - 0.05, 0.085)];
      return p.y > 0.3 ? [b, b + 1, over(p.y, KNEE, 0.055)] : [b + 1, b + 2, over(p.y, ANKLE + 0.012, 0.028)];
    };
    const alongFoot = (i: number, p: THREE.Vector3): Hold => [legBone(i) + 2, legBone(i) + 3, over(p.z, -LEG.ball, 0.014)];
    const alongArm = (i: number, p: THREE.Vector3): Hold => {
      const b = armBone(i);
      return p.y > 1.2 ? [BONE.chest, b, Math.min(over(p.y, 1.352, 0.075), 1) * smooth((Math.abs(p.x) - 0.1) / 0.06)] : [b, b + 1, over(p.y, ELBOW[1], 0.05)];
    };
    /** The hem goes along with each thigh a little; from the waist up the jumper turns with the chest. */
    const alongBody = (p: THREE.Vector3): Hold => p.y > 0.97
      ? [BONE.hips, BONE.chest, smooth((p.y - 0.97) / 0.1)]
      : [BONE.hips, legBone(p.x > 0 ? 1 : 0), 0.45 * smooth((0.97 - p.y) / 0.09) * smooth(Math.abs(p.x) / 0.09)];
    const skull = (...g: THREE.BufferGeometry[]): Skinned[] => g.map((x) => ({ g: x.translate(...SKULL), hold: to(BONE.head) }));
    const neck = loft([[1.43, 0.053, 0.051, 0.056, 0.006], [1.47, 0.051, 0.05, 0.055, 0.002], [1.51, 0.0485, 0.049, 0.055, -0.002], [1.57, 0.047, 0.047, 0.058, -0.002]]);
    const [foot, shaft] = sock();
    this.object.add(
      skin([{ g: jumper(), hold: alongBody }, ...both(sleeve(), alongArm)], cloth('#7b8b95'), skeleton),
      skin([{ g: seat(), hold: to(BONE.hips) }, ...both(trouser(), alongLeg)], cloth('#3a4352'), skeleton),
      skin([...both(foot!, alongFoot), ...both(shaft!, alongLeg), ...skull(...sockets('white'))], cloth('#c3bdb2'), skeleton),
      skin([
        { g: neck, hold: (p) => [BONE.neck, BONE.head, smooth((p.y - 1.49) / 0.06)] },
        ...skull(loft(HEAD, { around: 48, per: 3, shape: face }), ...ears(), ...sockets('lid')),
        ...hand().flatMap((g) => both(g, (i) => [armBone(i) + 2, armBone(i) + 2, 0])),
      ], cloth('#c4957a', 0.7), skeleton),
      skin(skull(loft(HEAD, { around: 64, per: 3, shape: hair }), ...sockets('dark')), cloth('#45342a', 0.75), skeleton),
      skin(skull(laid(lump([0, 0.0165, -0.0895], [0.04, 0.0095, 0.008]), 0.057, 0.072)), cloth('#aa6a5b', 0.7), skeleton),
    );
    this.tick(0);
  }

  async load() { /* built above */ }

  setPose(pose: AvatarPose) { this.pose = pose; }

  tick(dt: number): boolean {
    const { moving, body, busy } = moveOn(this.moving, this.pose, dt);
    this.moving = moving;
    this.apply(body);
    return busy;
  }

  /** Puts the body as it is now on the bones. */
  private apply(b: BodyPose) {
    const { pos, heading } = this.pose, { yaw: [yaw], pitch: [pitch] } = this.moving;
    const [hips, chest, neck, head] = this.bones as [THREE.Bone, THREE.Bone, THREE.Bone, THREE.Bone];
    this.object.position.set(pos[0], 0, pos[1]);
    this.object.rotation.y = heading;
    hips.position.set(b.hips.x, b.hips.up, 0);
    hips.rotation.set(0, b.hips.yaw, b.hips.roll);
    chest.position.set(b.hips.x, b.hips.up + WAIST - STAND, 0);
    // The head does most of the looking round, the neck and the shoulders the rest; and it stays level when the body leans.
    const twist = b.twist + yaw * 0.16;
    chest.rotation.set(-b.lean, twist, b.bank);
    neck.rotation.set(b.lean * 0.4 + pitch * 0.3, (yaw - twist) * 0.4, 0);
    head.rotation.set(b.lean * 0.6 + pitch * 0.7, (yaw - twist) * 0.6, -b.bank * 0.6);
    b.legs.forEach((l, i) => {
      const [hip, knee, foot, toes] = this.bones.slice(legBone(i)) as [THREE.Bone, THREE.Bone, THREE.Bone, THREE.Bone], h = hipJoint(b.hips, i as 0 | 1);
      hip.position.set(h.x, h.up, -h.fwd);
      hip.rotation.set(l.swing, 0, l.out);
      knee.rotation.x = -l.knee;
      foot.quaternion.copy(hip.quaternion).multiply(knee.quaternion).invert().multiply(FOOT.setFromEuler(EULER.set(tipOf(l), l.turn, 0, 'YXZ')));
      toes.rotation.x = l.toes;
    });
    b.arms.forEach((a, i) => {
      const [shoulder, elbow] = this.bones.slice(armBone(i)) as [THREE.Bone, THREE.Bone];
      shoulder.rotation.set(a.swing, a.inward, a.out);
      elbow.rotation.x = a.elbow;
    });
    const { reach } = this.pose;
    if (reach?.k) {
      // From the shoulder as it hangs to where its hand should be, `k` of the way.
      this.object.updateMatrixWorld(true);
      const [shoulder, elbow] = this.bones.slice(armBone(1)) as [THREE.Bone, THREE.Bone], frame = this.object.getWorldQuaternion(new THREE.Quaternion()).invert();
      const [upper, lower] = reachTo(this.object.worldToLocal(shoulder.getWorldPosition(new THREE.Vector3())), this.object.worldToLocal(new THREE.Vector3(...reach.at)), ARM);
      const inFrame = frame.multiply(chest.getWorldQuaternion(new THREE.Quaternion())).invert();
      shoulder.quaternion.slerp(inFrame.multiply(upper), reach.k);
      elbow.quaternion.slerp(upper.clone().invert().multiply(lower), reach.k);
    }
    // The skin follows here and now. three.js does it once a frame, but takes a frame after one that drew the shadows for
    // the same one: without a new shadow pass the body would be drawn where it was a frame ago, after a cut far off.
    this.object.updateMatrixWorld(true);
    this.skeleton.update();
  }

  dispose() {
    for (const o of this.object.children) {
      if (!(o instanceof THREE.SkinnedMesh)) continue;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
      o.skeleton.dispose(); // one for all of them: the first call frees it
    }
  }
}

/** The figure you walk with. A character from a file goes here: its load() fetches it, and lib/gait.ts moves it on its own legs. */
export const makeAvatar = (): Avatar => new BuiltFigure();

/** How high its eyes are over the floor, m: tests hold it to WALK.eye. */
export const AVATAR_EYE = SKULL[1] + EYE;
