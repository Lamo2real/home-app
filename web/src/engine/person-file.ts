/**
 * The file with the person you walk with (docs/WALK.md "The figure"), made by scripts/person.mjs: a plain glTF model
 * packed with gzip. The site's rules allow no WebAssembly and no fetching from a page's own memory, so the browser
 * unpacks it itself and its pictures are read straight from its bytes. Loaded on its own, never with the first view.
 */
import * as THREE from 'three';
import { GLTFLoader, type GLTFParser } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** The model as it is in the file, facing +z, and how each bone of its right hand is turned when it reaches for something. */
export type PersonFile = { body: THREE.Object3D; hand: Record<string, readonly [number, number, number, number]> };

/** gzip's first two bytes: a server that has unpacked it on the way sends the model itself. */
const isPacked = (b: Uint8Array) => b[0] === 0x1f && b[1] === 0x8b;

/** The file's bytes, unpacked. A page sent in its place (a host's "not found") is no model. */
export async function unpack(file: ArrayBuffer): Promise<ArrayBuffer> {
  if (!isPacked(new Uint8Array(file, 0, Math.min(2, file.byteLength)))) return file;
  return new Response(new Blob([file]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** three.js would fetch a picture inside the file from the page's memory, which the site's rules forbid: this decodes its bytes. */
function readPictures(p: GLTFParser) {
  type Inside = GLTFParser & {
    json: { images: { bufferView?: number; mimeType?: string }[] };
    textureLoader: { isImageBitmapLoader?: boolean };
    sourceCache: Record<number, Promise<THREE.Texture> | undefined>;
    loadImageSource(i: number, loader: unknown): Promise<THREE.Texture>;
  };
  const parser = p as Inside;
  // Safari before 17: three.js uses <img> by itself there, which is allowed.
  if (parser.textureLoader.isImageBitmapLoader) {
    parser.loadImageSource = (i) => {
      const known = parser.sourceCache[i];
      if (known) return known.then((t) => t.clone());
      const { bufferView, mimeType } = parser.json.images[i]!;
      return parser.sourceCache[i] = (parser.getDependency('bufferView', bufferView!) as Promise<ArrayBuffer>)
        .then((bytes) => createImageBitmap(new Blob([bytes], { type: mimeType }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
        .then((picture) => {
          const t = new THREE.Texture(picture);
          t.flipY = false;
          t.needsUpdate = true;
          return t;
        });
    };
  }
  return { name: 'pictures-from-bytes' };
}

/** Fetches it and reads it. Rejects when any of it is missing, a picture too: a person with no face is no person. */
export async function readPerson(url: string): Promise<PersonFile> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const loader = new GLTFLoader().register(readPictures);
  const { scene, parser } = await loader.parseAsync(await unpack(await res.arrayBuffer()), '');
  // three.js draws a material plain when its picture did not come: that would be a man of white wax.
  const pictured = new Set((parser.json.materials as { name: string; pbrMetallicRoughness?: { baseColorTexture?: unknown } }[]).filter((m) => m.pbrMetallicRoughness?.baseColorTexture).map((m) => m.name));
  let meshes = 0;
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (!m) return;
    meshes++;
    if (pictured.has(m.name) && !m.map?.image) throw new Error(`${url}: no picture for ${m.name}`);
  });
  if (!meshes || !scene.userData.hand) throw new Error(`${url}: no person in it`);
  return { body: scene, hand: scene.userData.hand as PersonFile['hand'] };
}
