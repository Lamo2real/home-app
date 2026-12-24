/**
 * The street's pictures and models, all from Lumen's own site and all loaded late (docs/STREET.md "Files"). Until one
 * arrives, or if it never does, a plain stand-in of the same mean colour is used, so the street is always whole.
 */
import * as THREE from 'three';
import { squeezedLayers, squeezeFile, wear, type Squeezed } from '../pictures/squeeze';
import { gunzip, readPack, type PackMesh } from './pack';

/** A new folder number for every change: these files are kept for a year. */
export const GROUND_FILES = '/assets/ground/1/', STREET_FILES = '/assets/street/1/';
export const setOf = (low: boolean) => (low ? 'lo/' : 'hi/');

export async function picture(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = 'async';
  if (/^https:/.test(url)) img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  return img;
}

const packs = new Map<string, Promise<Map<string, PackMesh>>>();
/** A file of meshes. Asked for once; a failed one may be asked for again. */
export function pack(name: string): Promise<Map<string, PackMesh>> {
  let p = packs.get(name);
  if (!p) {
    p = fetch(`${STREET_FILES}${name}.pack`).then(async (r) => { if (!r.ok) throw new Error(`${name}: ${r.status}`); return readPack(await gunzip(await r.arrayBuffer())); });
    p.catch(() => packs.delete(name));
    packs.set(name, p);
  }
  return p;
}

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const FLAT: [number, number, number] = [128, 128, 255];

/** One small square of a colour, in place of a picture that has not come yet. */
export function plain(color: string | null): THREE.Texture {
  const [r, g, b] = color ? rgb(color) : FLAT, t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
export async function tile(url: string, colour: boolean, anisotropy: number): Promise<THREE.Texture> {
  const tight = await squeezeFile(url, colour, { flip: true }), t = new THREE.Texture();
  if (tight) wear(t, tight); else t.image = await picture(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Several pictures of one size as the layers of one texture. */
export function plainLayers(colors: readonly (string | null)[]): THREE.DataArrayTexture {
  const d = new Uint8Array(colors.length * 4);
  colors.forEach((c, i) => d.set([...(c ? rgb(c) : FLAT), 255], i * 4));
  return layered(d, 1, colors.length, !!colors[0], 1);
}
function layered(d: Uint8Array, size: number, n: number, colour: boolean, anisotropy: number): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(d, size, size, n);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = size > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = size > 1;
  t.anisotropy = anisotropy;
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
export async function layers(urls: readonly string[], size: number, colour: boolean, anisotropy: number): Promise<THREE.Texture> {
  const tight = await Promise.all(urls.map((u) => squeezeFile(u, colour, { size })));
  if (tight.every((s): s is Squeezed => !!s && s.way === tight[0]!.way)) {
    const t = squeezedLayers(tight);
    t.anisotropy = anisotropy;
    if (colour) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  }
  const d = new Uint8Array(size * size * 4 * urls.length), canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  if (!c) throw new Error('no canvas');
  for (let i = 0; i < urls.length; i++) {
    c.drawImage(await picture(urls[i]!), 0, 0, size, size);
    d.set(c.getImageData(0, 0, size, size).data, i * size * size * 4);
    // Let the page breathe between two pictures.
    await new Promise((r) => setTimeout(r));
  }
  return layered(d, size, urls.length, colour, anisotropy);
}

const LINEAR = Uint16Array.from({ length: 256 }, (_, i) => { const v = i / 255; return Math.round(65535 * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); });
/** A mesh out of a file, ready for the street's own materials. */
export function geometryOf(m: PackMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), n = m.position.length / 3;
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3, true));
  // Colours as the light sees them, so models and shapes made by code share one material.
  const tone = new Uint16Array(n * 4).fill(65535);
  if (m.color) for (let i = 0; i < tone.length; i++) tone[i] = i % 4 === 3 ? m.color[i]! * 257 : LINEAR[m.color[i]!]!;
  g.setAttribute('tone', new THREE.BufferAttribute(tone, 4, true));
  g.setAttribute('look', new THREE.BufferAttribute(m.look ?? new Uint8Array(n * 4), 4, false));
  if (m.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  return g;
}
