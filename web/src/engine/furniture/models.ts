/**
 * Furniture from real models (docs/MATERIALS.md "Furniture"): which piece takes which, whether it fits, and bringing it
 * in. The owner's size always wins: a model is stretched to it, by a quarter at most; past that, and until a model is
 * here, the piece is the code-built one (pieces.ts).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LEAF_MARK } from '../light/shaders';
import { PIECE_FILES } from '../materials/files';
import { RELIEF, ask, follow, kindAt, picture, queue, shine, want, whole, type Picture } from '../materials/library';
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
  sofa: { fabric: { rough: 1, relief: 0.7 } }, sofa_small: { fabric: { rough: 1, relief: 0.7 } },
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
    done(await fetchPiece(spec.file).catch(() => null));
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
