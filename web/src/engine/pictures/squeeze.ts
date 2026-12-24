/**
 * Pictures in the graphics card's own small formats (docs/MATERIALS.md "Graphics memory"). The files stay as they are;
 * a worker turns each into what this machine's card reads. Where that cannot be (an old browser, no graphics card, a
 * picture that is see-through) the answer is null and the picture goes in as it always did.
 */
import * as THREE from 'three';
import { noCard } from '../light/no-card';
import type { Level, Way } from './encode';
import type { Answer, Ask } from './squeeze.worker';

export type Squeezed = { way: Way; levels: Level[] };

/** A relief that came with two numbers has nothing in its third: it follows from them. For a value already spread to -1 … 1. */
export const reliefZ = (v: string) => `if (${v}.z < -0.99) ${v}.z = sqrt(max(0.0, 1.0 - dot(${v}.xy, ${v}.xy)));`;
THREE.ShaderChunk.normal_fragment_maps = THREE.ShaderChunk.normal_fragment_maps.replace(/(vec3 mapN = [^;]+;)/, `$1 ${reliefZ('mapN')}`);

const FORMAT: Record<Exclude<Way, 'rg'>, THREE.CompressedPixelFormat> = { bc1: THREE.RGB_S3TC_DXT1_Format, bc5: THREE.RED_GREEN_RGTC2_Format, etc: THREE.RGB_ETC2_Format };
let ways: Ask['ways'] | null = null;

/** The engine tells its graphics card, before anything is made for it. */
export function squeezeFor(renderer: THREE.WebGLRenderer) {
  ways = null;
  const gl = renderer.getContext?.() as WebGL2RenderingContext | undefined, has = (n: string) => !!gl?.getExtension?.(`${n}`);
  if (!gl || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || noCard(gl)) return;
  const two = has('EXT_texture_compression_rgtc') ? 'bc5' : 'rg';
  if (has('WEBGL_compressed_texture_s3tc') && has('WEBGL_compressed_texture_s3tc_srgb')) ways = { colour: 'bc1', two };
  else if (has('WEBGL_compressed_texture_etc')) ways = { colour: 'etc', two };
}
/** What colours become on this machine; null: they stay as they are. */
export const colourWay = () => ways?.colour ?? null;

let worker: Worker | null = null, asked = 0, rest: ReturnType<typeof setTimeout> | undefined;
const waiting = new Map<number, (a: Squeezed | null) => void>();
/** It and its memory go when there has been nothing to do for a while. */
const REST_MS = 4000;

function stop() { worker?.terminate(); worker = null; for (const done of waiting.values()) done(null); waiting.clear(); }

/** One picture, squeezed. `flip`: its first row at the bottom, as three.js turns a picture of its own; `size`: that wide and high. */
export function squeeze(blob: Blob, colour: boolean, { flip = false, size = 0 } = {}): Promise<Squeezed | null> {
  if (!ways) return Promise.resolve(null);
  clearTimeout(rest);
  try {
    worker ??= Object.assign(new Worker(new URL('./squeeze.worker.ts', import.meta.url), { type: 'module' }), {
      onmessage: ({ data: a }: MessageEvent<Answer>) => {
        const done = waiting.get(a.id);
        waiting.delete(a.id);
        done?.(a.way ? { way: a.way, levels: a.levels } : null);
        if (!waiting.size) { clearTimeout(rest); rest = setTimeout(stop, REST_MS); }
      },
      // It cannot run here: from now on every picture goes in as it is.
      onerror: () => { ways = null; stop(); },
    });
  } catch { ways = null; return Promise.resolve(null); }
  const id = ++asked, q: Ask = { id, blob, colour, flip, size, ways };
  return new Promise((done) => { waiting.set(id, done); worker!.postMessage(q); });
}

/** The same for a file of ours. */
export async function squeezeFile(url: string, colour: boolean, o?: { flip?: boolean; size?: number }): Promise<Squeezed | null> {
  if (!ways) return null;
  const r = await fetch(url);
  return r.ok ? squeeze(await r.blob(), colour, o) : null;
}

/** Puts it into a texture in place of a picture. The texture must be off the card (`dispose`): its size changes. */
export function wear(t: THREE.Texture, { way, levels }: Squeezed) {
  const { width, height, data } = levels[0]!;
  t.flipY = false;
  t.unpackAlignment = 1;
  if (way === 'rg') {
    t.format = THREE.RGFormat; t.generateMipmaps = true; t.mipmaps = []; t.image = { data, width, height };
    (t as THREE.DataTexture & { isDataTexture: boolean }).isDataTexture = true;
  } else {
    t.format = FORMAT[way] as unknown as THREE.PixelFormat; t.generateMipmaps = false; t.mipmaps = levels as unknown as THREE.Texture['mipmaps']; t.image = { width, height };
    (t as THREE.CompressedTexture & { isCompressedTexture: boolean }).isCompressedTexture = true;
  }
  t.needsUpdate = true;
}
/** Back to what a plain texture is. */
export function bare(t: THREE.Texture) {
  const o = t as THREE.Texture & { isDataTexture?: boolean; isCompressedTexture?: boolean };
  if (!o.isDataTexture && !o.isCompressedTexture) return;
  delete o.isDataTexture; delete o.isCompressedTexture;
  t.format = THREE.RGBAFormat; t.generateMipmaps = true; t.mipmaps = []; t.unpackAlignment = 4;
}

/** Several of one size as the layers of one texture; empty room for `n` with `null`. */
export function squeezedLayers(all: readonly Squeezed[]): THREE.CompressedArrayTexture | THREE.DataArrayTexture {
  const { way, levels } = all[0]!, n = all.length, join = (l: number) => { const size = levels[l]!.data.length, d = new Uint8Array(size * n); all.forEach((s, i) => d.set(s.levels[l]!.data, i * size)); return d; };
  const { width, height } = levels[0]!;
  let t: THREE.CompressedArrayTexture | THREE.DataArrayTexture;
  if (way === 'rg') { t = new THREE.DataArrayTexture(join(0), width, height, n); t.format = THREE.RGFormat; t.generateMipmaps = true; t.unpackAlignment = 1; }
  else t = new THREE.CompressedArrayTexture(levels.map((l, i) => ({ data: join(i), width: l.width, height: l.height })) as unknown as ImageData[], width, height, n, FORMAT[way]);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
/** Room for `n` colour pictures of one size, to be filled one by one (`setLayer`). Null where they are not squeezed. */
export function roomFor(size: number, n: number): THREE.CompressedArrayTexture | null {
  const way = colourWay();
  if (!way) return null;
  const levels: Level[] = [];
  for (let s = size; ; s >>= 1) { levels.push({ data: new Uint8Array(Math.ceil(s / 4) ** 2 * 8), width: s, height: s }); if (s <= 1) break; }
  return squeezedLayers(Array.from({ length: n }, () => ({ way, levels }))) as THREE.CompressedArrayTexture;
}
export function setLayer(t: THREE.CompressedArrayTexture, layer: number, s: Squeezed) {
  s.levels.forEach((l, i) => { (t.mipmaps![i] as unknown as Level).data.set(l.data, layer * l.data.length); });
  t.addLayerUpdate(layer);
  t.needsUpdate = true;
}
