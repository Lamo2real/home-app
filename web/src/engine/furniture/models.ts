/**
 * Furniture from real models (docs/MATERIALS.md "Furniture"): which piece takes which, whether it fits, and bringing it
 * in. The owner's size always wins: a model is stretched to it, by a quarter at most; past that, and until a model is
 * here, the piece is the code-built one (pieces.ts).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LEAF_MARK } from '../light/shaders';
import { PIECE_FILES } from '../materials/files';
import { RELIEF, ask, follow, kindAt, picture, queue, quiet, shine, want, whole, type Picture } from '../materials/library';
import { M, shareMaterial } from '../materials/palette';
import { bothSides, complete } from '../materials/shapes';
import { readPiece, unzip, type PackedPiece } from './pack';

export type PieceId = keyof typeof PIECE_FILES;
type Files = readonly [string, string];
type Mat = { rough: number; metal: number; color?: Files; normal?: Files; orm?: Files; ao?: boolean; two?: boolean; cut?: number };
type Model = { parts: { geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }[] };

/** How far a model may be stretched one way against another. */
export const STRETCH = 1.25;

/** Worn leather: duller than its picture says, its creases half as deep. Else every crease shows a window, like chrome. */
const WORN: Partial<Record<PieceId, Record<string, { rough: number; relief: number }>>> = {
  armchair: { pillow: { rough: 1.6, relief: 0.5 } },
  // Fine cloth. (Any deeper and what a graphics card does to a picture to keep it small shows as rows of blocks under a lamp.)
  sofa: { fabric: { rough: 1, relief: 1 } }, sofa_small: { fabric: { rough: 1, relief: 1 } },
};

const ready = new Map<PieceId, Model>();
const asked = new Set<PieceId>();
/** Asked for of an engine that is gone: the next one asks again. */
let again: PieceId[] = [];
follow({
  start() { for (const id of again.splice(0)) haveModel(id); },
  stop() {
    for (const m of ready.values()) for (const p of m.parts) p.geometry.dispose();
    again = [...new Set([...again, ...asked])];
    ready.clear();
    asked.clear();
  },
});

/** The size of a model's middle part, m: what the owner's size is held against. */
export const modelSize = (id: PieceId) => PIECE_FILES[id].size as unknown as readonly [number, number, number];

/**
 * How much to stretch a model to the owner's size, or null when it would look wrong: its footprint is made exact, and
 * its height too, but none of the three may differ from the footprint's own mean by more than a quarter.
 */
export function fitTo(id: PieceId, w: number, h: number, d: number): [number, number, number] | null {
  const [mw, mh, md] = modelSize(id), s = [w / mw, h / mh, d / md] as [number, number, number], mean = Math.sqrt(s[0] * s[2]);
  return s.every((k) => k / mean <= STRETCH && mean / k <= STRETCH) ? s : null;
}

/** Whether a model is here. Asks for it when it is not. */
export function haveModel(id: PieceId): boolean {
  if (ready.has(id)) return true;
  if (!asked.has(id)) { asked.add(id); void bring(id); }
  return false;
}

/**
 * Brings a model in: its shape, then its pictures, and only then is it shown, all at once: never grey first, and never
 * when a file is missing. Each step is a job of its own, so models waiting for pictures never hold the queue up.
 */
async function bring(id: PieceId) {
  const spec = PIECE_FILES[id] as unknown as { file: string; mats: Record<string, Mat> };
  const piece = await new Promise<PackedPiece | null>((done) => queue(async () => {
    const piece = await fetchPiece(spec.file).catch(() => null);
    if (piece) await quiet();
    done(piece);
    return false;
  }));
  if (!piece) return;
  const model = dress(id, piece);
  if ((await Promise.all(model.pictures.map(want))).includes(false)) return;
  queue(async () => { ready.set(id, model); return true; });
}

async function fetchPiece(file: string): Promise<PackedPiece | null> {
  const bytes = await unzip(await ask(`furniture/${file}`));
  return bytes && readPiece(bytes);
}

/** Creases in a made bed's cover: where each begins (m from the bed's middle), which way it runs, how long, how wide, how high. */
const CREASES = [
  [-0.7, -0.05, 0.5, 0.75, 0.045, 0.011], [-0.42, 0.12, -0.35, 0.6, 0.04, 0.009], [0.05, 0.16, 0.25, 0.85, 0.05, 0.012], [0.3, -0.02, -0.6, 0.7, 0.04, 0.01], [-0.85, -0.45, 0.2, 0.7, 0.05, 0.01],
  [-0.15, -0.3, -0.45, 0.95, 0.05, 0.012], [0.35, -0.42, 0.4, 0.55, 0.04, 0.009], [-0.8, -0.85, 0.15, 0.8, 0.05, 0.011], [0.0, -0.95, 0.5, 0.6, 0.045, 0.01], [0.4, -0.8, -0.2, 0.6, 0.05, 0.012], [-0.45, -1.0, 0.75, 0.5, 0.04, 0.009],
] as const;
/** How high the cover stands at a place on the bed, m: soft folds that end in nothing, as cloth has once it is smoothed by hand. */
const coverAt = (x: number, z: number) => {
  let y = 0;
  for (const [cx, cz, turn, long, wide, high] of CREASES) {
    const c = Math.cos(turn), s = Math.sin(turn), along = ((x - cx) * c + (z - cz) * s) / long, off = -(x - cx) * s + (z - cz) * c - 0.05 * Math.sin(along * 4 + cx * 9);
    if (along > 0 && along < 1 && Math.abs(off) < wide * 3) y += high * Math.sin(along * Math.PI) ** 0.8 * (Math.exp(-((off / wide) ** 2)) - 0.45 * Math.exp(-(((off - wide * 1.5) / wide) ** 2)));
  }
  return y;
};
/** The folds a blanket across the foot of a bed has, along its whole length and down both sides of the bed. `q`: the way across the bed and down. */
const RUNS = [[-0.76, 0.06, 0.9], [-0.55, 0.07, 1], [-0.36, 0.055, 0.7]] as const;
const blanketAt = (q: number, z: number) => RUNS.reduce((sum, [at, wide, high], i) => sum + high * 0.012 * (0.6 + 0.4 * Math.sin(q * (1.1 + i * 0.4) + i * 2.1)) * Math.exp(-(((z - at - 0.03 * Math.sin(q * 1.4 + i * 1.3)) / wide) ** 2)), 0);

/** The bed's model is as smooth as if it had been ironed: folds in its cover and its blanket, each with its own shade (docs/MATERIALS.md "Furniture"). */
function slept(material: string, g: THREE.BufferGeometry) {
  const blanket = material === 'throw', part = blanket ? 0.6 : 1; // heavy wool lies flatter than the cover under it
  if (!blanket && material !== 'linen') return;
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), c = g.getAttribute('color'), e = 0.006, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), top = THREE.MathUtils.smoothstep(n.getY(i), 0.55, 0.9);
    // The cover ends where it is turned back below the pillows.
    const cover = blanket ? top : top * THREE.MathUtils.smoothstep(-z, -0.34, -0.2) * THREE.MathUtils.smoothstep(y, 0.42, 0.5);
    const q = x + Math.sign(x) * (0.6 - y) * 1.0, own = blanket ? blanketAt(q, z) : 0, f = cover ? coverAt(x, z) * part : 0;
    if (!cover && !blanket) continue;
    v.set(n.getX(i), n.getY(i), n.getZ(i));
    const fx = cover ? ((coverAt(x + e, z) * part - f) / e) * cover : 0, fz = cover ? ((coverAt(x, z + e) * part - f) / e) * cover : 0, bz = blanket ? (blanketAt(q, z + e) - own) / e : 0;
    p.setXYZ(i, x + v.x * own, y + v.y * own + f * cover, z + v.z * own);
    v.set(v.x - fx, v.y, v.z - fz - bz).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
    const lit = 1 + 0.16 * THREE.MathUtils.clamp(f / 0.008, -1, 0.35) * cover - (blanket ? 0.1 * THREE.MathUtils.clamp(1 - own / 0.006, 0, 1) - 0.03 : 0);
    c.setXYZ(i, c.getX(i) * lit, c.getY(i) * lit, c.getZ(i) * lit);
  }
}

/**
 * No two leaves of a plant are of one green: the young ones at the top and at the ends are light and yellow, the old ones low down and inside
 * deep and dull (docs/MATERIALS.md "Furniture"). A leaf is what hangs together in the model; each gets its own shade on its corners.
 */
function grown(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'), c = g.getAttribute('color'), index = g.index, n = p.count;
  if (!index || !c) return;
  // Corners at one place are one (a seam in the picture parts them), and a face joins its three.
  const own = new Int32Array(n).map((_, i) => i), root = (i: number): number => { while (own[i] !== i) i = own[i] = own[own[i]!]!; return i; };
  // (A place is one number, in tenths of a millimetre: written out as words this took a slow machine a quarter of a second, in the middle of the tour.)
  const at = new Map<number, number>(), step = (v: number) => Math.round(v * 1e4) + 65536;
  for (let i = 0; i < n; i++) { const k = (step(p.getX(i)) * 131072 + step(p.getY(i))) * 131072 + step(p.getZ(i)), was = at.get(k); if (was === undefined) at.set(k, i); else own[root(i)] = root(was); }
  for (let i = 0; i < index.count; i += 3) { const a = root(index.getX(i)); own[root(index.getX(i + 1))] = a; own[root(index.getX(i + 2))] = a; }
  const sum = new Float64Array(n * 4);
  for (let i = 0; i < n; i++) { const r = root(i) * 4; sum[r]! += p.getX(i); sum[r + 1]! += p.getY(i); sum[r + 2]! += p.getZ(i); sum[r + 3]!++; }
  g.computeBoundingBox();
  const box = g.boundingBox!, mx = (box.min.x + box.max.x) / 2, mz = (box.min.z + box.max.z) / 2, half = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 || 1, high = box.max.y - box.min.y || 1;
  for (let i = 0; i < n; i++) {
    const r = root(i) * 4, m = sum[r + 3]!, x = sum[r]! / m, y = sum[r + 1]! / m, z = sum[r + 2]! / m, luck = Math.abs(Math.sin(x * 91.7 + y * 47.3 + z * 133.1) * 43758.5) % 1;
    const young = THREE.MathUtils.clamp(0.5 * ((y - box.min.y) / high) + 0.5 * (Math.hypot(x - mx, z - mz) / half) + 0.7 * (luck - 0.5), 0, 1), tone = 0.74 + 0.42 * young;
    c.setXYZ(i, c.getX(i) * tone * (0.84 + 0.38 * young), c.getY(i) * tone, c.getZ(i) * tone * (1.12 - 0.3 * young));
  }
}

function dress(id: PieceId, piece: PackedPiece): Model & { pictures: Picture[] } {
  const mats = PIECE_FILES[id].mats as unknown as Record<string, Mat>, pictures: Picture[] = [];
  // Parts without a picture (enamel, chrome, a wooden foot) are one mesh, told apart by their corners.
  const plain: THREE.BufferGeometry[] = [];
  const parts = piece.parts.flatMap((p) => {
    const mat = mats[p.material]!;
    if (!mat.color && !mat.normal && !mat.orm && !mat.cut) {
      const n = p.geometry.getAttribute('position').count, uv = new Float32Array(n * 2).fill(0.5), at = kindAt(mat.rough, mat.metal);
      for (let i = 0; i < n; i++) uv[i * 2] = at;
      p.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      plain.push(mat.two ? bothSides(p.geometry) : p.geometry);
      return [];
    }
    if (id === 'bed') slept(p.material, p.geometry);
    if (id === 'plant' && p.material === 'leaves') grown(p.geometry);
    const m = materialOf(mat, WORN[id]?.[p.material]);
    pictures.push(...m.pictures);
    const geometry = complete(p.geometry, m.material);
    return [{ geometry: mat.two ? bothSides(geometry) : geometry, material: m.material }];
  });
  if (plain.length) {
    const geometry = plain.length > 1 ? mergeGeometries(plain)! : plain[0]!;
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    geometry.userData.shared = true;
    parts.push({ geometry, material: M.gloss });
  }
  return { parts, pictures };
}

/** A model's meshes, stretched; null while it is not here. Its shapes and materials are shared by every copy. */
export function modelMeshes(id: PieceId, scale: readonly [number, number, number] = [1, 1, 1]): THREE.Group | null {
  const m = ready.get(id);
  if (!m) return null;
  const g = new THREE.Group();
  for (const p of m.parts) {
    const o = new THREE.Mesh(p.geometry, p.material);
    o.castShadow = o.receiveShadow = true;
    g.add(o);
  }
  g.scale.set(...scale);
  return g;
}

const made = new Map<string, THREE.MeshStandardMaterial>();

/** A model's material. Pieces that share their pictures share it too. */
function materialOf(mat: Mat, worn?: { rough: number; relief: number }): { material: THREE.MeshStandardMaterial; pictures: Picture[] } {
  const pic = (f: Files | undefined, colour: boolean) => (f ? picture([`furniture/${f[0]}`, `furniture/${f[1]}`], colour) : null);
  const color = pic(mat.color, true), normal = pic(mat.normal, false), orm = pic(mat.orm, false);
  const key = JSON.stringify(mat);
  let m = made.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color: '#ffffff', roughness: mat.rough, metalness: mat.metal, map: color?.tex ?? null, normalMap: normal?.tex ?? null, normalScale: RELIEF(),
      roughnessMap: orm?.tex ?? null, metalnessMap: orm && mat.metal > 0 ? orm.tex : null, aoMap: mat.ao ? orm?.tex ?? null : null,
      alphaTest: mat.cut ?? 0,
    });
    // Leaves let most of the light through: what they send back is deep green, never pale, even in the sun.
    if (mat.color?.[0].includes('leaves')) { m.color.setRGB(0.48, 0.62, 0.34); m.roughness *= 1.6; m.aoMapIntensity = LEAF_MARK; }
    if (worn) { m.roughness *= worn.rough; m.metalness = 0; m.normalScale.multiplyScalar(worn.relief); }
    whole(m);
    shine(m, mat.metal === 1 && !orm ? 2 : 1);
    made.set(key, shareMaterial(m));
  }
  return { material: m, pictures: [color, normal, orm].filter((p) => p !== null) };
}

/** Tests only: puts a model in place without fetching it, or forgets them all. */
export function setModelForTests(id: PieceId, bytes: Uint8Array) {
  ready.set(id, dress(id, readPiece(bytes)));
}
export function resetModelsForTests() {
  ready.clear();
  asked.clear();
  again = [];
}
