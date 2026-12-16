/**
 * Floor textures for the Plan's picture look (docs/LAYOUT-EDITOR.md "The picture look"). Each one
 * is worked out pixel by pixel (lib/plan-floors.ts) onto a canvas once per floor and pixel density, turned into an image URL and
 * kept, so panning and zooming only move a pattern. Nothing is fetched. Sizes and keys are in
 * lib/plan-look.ts; colours follow the --plan-* tokens of UI-PLAN-002.
 */
import { useEffect, useState } from 'react';
import { carpetPixels, tilePixels, woodPixels, type Pixels } from '../../lib/plan-floors';
import { textureKey, texturePpm, TILE_M, zoomBucket, type FloorKind } from '../../lib/plan-look';

export type FloorTexture = { url: string; ppm: number };

const ready = new Map<string, FloorTexture>();
const making = new Map<string, Promise<FloorTexture | null>>();

/** Puts worked-out pixels (lib/plan-floors.ts) on the canvas. */
function putPixels(g: CanvasRenderingContext2D, px: Pixels) {
  const img = g.createImageData(px.w, px.h);
  img.data.set(px.data);
  g.putImageData(img, 0, 0);
}

function paint(floor: FloorKind, ppm: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const t = TILE_M[floor];
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(t.w * ppm));
  c.height = Math.max(1, Math.round(t.h * ppm));
  let g: CanvasRenderingContext2D | null = null;
  try { g = c.getContext('2d'); } catch { g = null; }
  if (!g) return null;
  // The canvas is a whole number of pixels: the painters work to its exact size.
  const W = c.width, H = c.height;
  if (typeof g.createImageData !== 'function') return null;
  if (floor === 'wood') putPixels(g, woodPixels(W, H));
  else if (floor === 'tile') putPixels(g, tilePixels(W, H, t.w, 0.3, [233, 229, 222], 3, false));
  else if (floor === 'stone') putPixels(g, tilePixels(W, H, t.w, 0.6, [220, 213, 201], 9, true));
  else putPixels(g, carpetPixels(W, H));
  return c;
}

/** Makes (or returns the kept) texture for a floor at a pixel density. Null where there is no canvas. */
export function floorTexture(floor: FloorKind, ppm: number, low: boolean): Promise<FloorTexture | null> {
  const key = textureKey(floor, ppm, low);
  const done = ready.get(key);
  if (done) return Promise.resolve(done);
  let job = making.get(key);
  if (!job) {
    job = new Promise<FloorTexture | null>((resolve) => {
      const c = paint(floor, ppm);
      if (!c) return resolve(null);
      const keep = (url: string) => { const t = { url, ppm: c.width / TILE_M[floor].w }; ready.set(key, t); resolve(t); };
      if (typeof c.toBlob === 'function' && typeof URL.createObjectURL === 'function') {
        c.toBlob((b) => (b ? keep(URL.createObjectURL(b)) : resolve(null)), 'image/png');
      } else {
        try { keep(c.toDataURL('image/png')); } catch { resolve(null); }
      }
    }).finally(() => making.delete(key));
    making.set(key, job);
  }
  return job;
}

const ZOOM_SETTLE_MS = 180;

/**
 * The textures for the floors in use at this zoom. While a sharper one is being made (after the
 * zoom settles) the last one stays, scaled, so nothing flashes; panning never makes new ones.
 */
export function useFloorTextures(floors: readonly FloorKind[], scale: number, low: boolean): Partial<Record<FloorKind, FloorTexture>> {
  const bucket = zoomBucket(scale);
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const want = [...new Set(floors)].sort();
  const sig = want.map((f) => textureKey(f, texturePpm(f, bucket, dpr, low), low)).join('|');
  const [have, setHave] = useState<Partial<Record<FloorKind, FloorTexture>>>(() => {
    const now: Partial<Record<FloorKind, FloorTexture>> = {};
    for (const f of want) { const t = ready.get(textureKey(f, texturePpm(f, bucket, dpr, low), low)); if (t) now[f] = t; }
    return now;
  });
  useEffect(() => {
    let live = true;
    const missing = want.filter((f) => !ready.has(textureKey(f, texturePpm(f, bucket, dpr, low), low)));
    const run = () => {
      for (const f of want) {
        floorTexture(f, texturePpm(f, bucket, dpr, low), low).then((t) => {
          if (live && t) setHave((h) => (h[f] === t ? h : { ...h, [f]: t }));
        });
      }
    };
    // The first textures come at once; sharper ones wait until the zoom has settled.
    const first = want.some((f) => !have[f]);
    const timer = setTimeout(run, missing.length && !first ? ZOOM_SETTLE_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [sig]);
  return have;
}

export function resetFloorTexturesForTests() { ready.clear(); making.clear(); }
