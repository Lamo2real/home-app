/**
 * The photo from above under the building (docs/BUILDING.md "How it is drawn"): how sharp Esri World Imagery's own
 * photo is at the home (its source), which zoom that is worth asking for, which tiles cover the ground around the
 * home in a sharp inner layer and a wide outer one, where each picture lies in metres from the site, how its edge
 * fades, and loading the tiles into one canvas a layer. Esri asks for its credit to be shown wherever the photo is.
 */
import type { Site } from '../../../shared/contract';
import { fromEnu, toEnu } from './building';

const IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer';
export const IMAGERY_URL = `${IMAGERY}/tile/{z}/{y}/{x}`;
/** Esri's own source table: how sharp its photo is at a point (the same host as the tiles). */
export const IMAGERY_IDENTIFY = `${IMAGERY}/identify`;
/** Esri's credit for World Imagery, as its item page gives it (2026). */
export const IMAGERY_CREDIT = 'Photo: Esri, Vantor, Earthstar Geographics, and the GIS User Community';
export const OUTLINE_CREDIT = 'Building outline © OpenStreetMap contributors';
/** A layer's tiles at most by default: a bigger area is asked at a lower zoom. */
export const MAX_TILES = 25;
/** The zooms Lumen asks for: never sharper than 19 (about 0.15 m at 59° N), never coarser than 17. */
export const ZOOM_RANGE = [17, 19] as const;
/** Without Esri's answer: zoom 18, about 0.3 m a pixel in the north of Europe. */
export const DEFAULT_ZOOM = 18;
const TILE_PX = 256;
/** The longer side of a photo's small copy, px. */
const LITTLE_PX = 128;
/** Metres a tile pixel covers at the equator at zoom 0 (Web Mercator). */
const PX0_M = 156543.034;

/**
 * A picture on the ground: its edges in metres east (west, east) and north (south, north) of the site. `roof`: false
 * for a made-up ground (the demo), which must not be laid on the roofs; a real photo from above is (by default).
 * `little`: the same picture small, painted straight into memory, for its colours (engine/light/surfaces.ts).
 */
export type GroundPhoto = { image: HTMLCanvasElement; little?: HTMLCanvasElement; west: number; east: number; south: number; north: number; roof?: boolean };
export type TileGrid = { z: number; x0: number; x1: number; y0: number; y1: number; west: number; east: number; south: number; north: number };

export const tileUrl = (z: number, x: number, y: number) => IMAGERY_URL.replace('{z}', String(z)).replace('{y}', String(y)).replace('{x}', String(x));

const tileX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
const tileY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
};
const tileLon = (x: number, z: number) => (x / 2 ** z) * 360 - 180;
const tileLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI;

/**
 * The tiles covering a square `radius` metres around `center` (metres east and north of the site) at `zoom`, or the
 * nearest lower zoom that needs no more than `maxTiles`, and where their picture lies (from the site).
 */
export function tileGrid(site: Pick<Site, 'lat' | 'lon'>, radius: number, zoom: number, maxTiles = MAX_TILES, center: readonly [number, number] = [0, 0]): TileGrid {
  const sw = fromEnu([center[0] - radius, center[1] - radius], site);
  const ne = fromEnu([center[0] + radius, center[1] + radius], site);
  for (let z = zoom; ; z--) {
    const x0 = Math.floor(tileX(sw.lon, z)), x1 = Math.floor(tileX(ne.lon, z));
    const y0 = Math.floor(tileY(ne.lat, z)), y1 = Math.floor(tileY(sw.lat, z));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > maxTiles && z > 1) continue;
    const [west, north] = toEnu(tileLat(y0, z), tileLon(x0, z), site);
    const [east, south] = toEnu(tileLat(y1 + 1, z), tileLon(x1 + 1, z), site);
    return { z, x0, x1, y0, y1, west, east, south, north };
  }
}

function loadTile(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // the canvas becomes a WebGL texture: it must not be tainted
    img.referrerPolicy = 'strict-origin-when-cross-origin';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`tile ${url} did not load`));
    img.src = url;
  });
}

/** The photo around the site in one canvas. Rejects only when no tile loads; a missing tile stays blank. */
export async function loadGroundPhoto(site: Pick<Site, 'lat' | 'lon'>, radius: number, zoom: number, maxTiles = MAX_TILES, center: readonly [number, number] = [0, 0]): Promise<GroundPhoto> {
  const g = tileGrid(site, radius, zoom, maxTiles, center);
  const canvas = document.createElement('canvas');
  canvas.width = (g.x1 - g.x0 + 1) * TILE_PX;
  canvas.height = (g.y1 - g.y0 + 1) * TILE_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2D canvas');
  const little = document.createElement('canvas'), k = LITTLE_PX / Math.max(canvas.width, canvas.height);
  little.width = Math.max(1, Math.round(canvas.width * k));
  little.height = Math.max(1, Math.round(canvas.height * k));
  const small = little.getContext('2d', { willReadFrequently: true });
  if (small) small.imageSmoothingQuality = 'high';
  const jobs: Promise<void>[] = [];
  for (let x = g.x0; x <= g.x1; x++) for (let y = g.y0; y <= g.y1; y++) {
    jobs.push(loadTile(tileUrl(g.z, x, y)).then((img) => {
      ctx.drawImage(img, (x - g.x0) * TILE_PX, (y - g.y0) * TILE_PX);
      small?.drawImage(img, (x - g.x0) * TILE_PX * k, (y - g.y0) * TILE_PX * k, TILE_PX * k, TILE_PX * k);
    }));
  }
  const done = await Promise.allSettled(jobs);
  if (!done.some((r) => r.status === 'fulfilled')) throw new Error('no photo tile loaded');
  return { image: canvas, ...(small && { little }), west: g.west, east: g.east, south: g.south, north: g.north };
}

/** How many metres one tile pixel covers on the ground at `lat` and `zoom`. */
export const pixelMetres = (lat: number, zoom: number) => (PX0_M * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;

/** How sharp Esri's own photo is at the home: metres a pixel, and the deepest zoom it has there. */
export type ImagerySource = { resolution: number; maxZoom: number };

/**
 * The zoom worth asking for: the first whose pixels are as fine as Esri's own photo there (asking deeper only makes
 * the same photo bigger, not sharper), within ZOOM_RANGE and no deeper than Esri has. Zoom 18 without an answer.
 * For example zoom 19 at 59° N where the source is finer than about 0.3 m, zoom 18 where it is 0.5 m.
 */
export function photoZoom(lat: number, source: ImagerySource | null): number {
  if (!source || !(source.resolution > 0)) return DEFAULT_ZOOM;
  const z = Math.ceil(Math.log2((PX0_M * Math.cos((lat * Math.PI) / 180)) / source.resolution) - 0.03);
  return Math.max(ZOOM_RANGE[0], Math.min(ZOOM_RANGE[1], Math.floor(source.maxZoom), z));
}

/** Esri's answer for the source at a point, or null when it is not one. */
export function parseSource(body: unknown): ImagerySource | null {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return null;
  for (const r of results) {
    const a = (r as { attributes?: Record<string, unknown> } | null)?.attributes;
    if (!a) continue;
    const resolution = Number(a['RESOLUTION (M)']);
    const maxZoom = Number(a.MaxMapLevel);
    if (Number.isFinite(resolution) && resolution > 0 && Number.isFinite(maxZoom) && maxZoom > 0) return { resolution, maxZoom };
  }
  return null;
}

/**
 * Asks Esri how sharp its photo is at the site. The point is sent to 4 decimals (about 10 m), as the tiles already
 * show the area; no credentials. Null on any failure or after `timeoutMs`, so the photo still comes at zoom 18.
 */
export async function findImagerySource(site: Pick<Site, 'lat' | 'lon'>, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<ImagerySource | null> {
  const lat = site.lat.toFixed(4), lon = site.lon.toFixed(4);
  const d = 0.001;
  const q = new URLSearchParams({
    geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', sr: '4326', layers: 'top', tolerance: '0',
    mapExtent: [site.lon - d, site.lat - d, site.lon + d, site.lat + d].map((v) => v.toFixed(4)).join(','),
    imageDisplay: '256,256,96', returnGeometry: 'false', f: 'json',
  });
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => ctl?.abort(), opts.timeoutMs ?? 4000);
  try {
    const res = await (opts.fetch ?? fetch)(`${IMAGERY_IDENTIFY}?${q}`, { credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin', signal: ctl?.signal });
    return res.ok ? parseSource(await res.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One layer of the ground photo: a square `radius` metres round `center` (metres east and north of the site) at
 * `zoom`, with at most `maxTiles`.
 */
export type PhotoLayer = { radius: number; zoom: number; maxTiles: number; center: [number, number] };
/** How far the wide outer layer reaches, metres: past the 300 m oblique view's edge. */
export const OUTER_RADIUS_M = 420;
/** The sharp layer reaches this far past the building's corners, metres. */
export const INNER_MARGIN_M = 40;
/** The building's extent on the ground: its outline's box in metres east and north of the site. */
export type BuildingBox = { west: number; east: number; south: number; north: number };

/** How many tiles a square `radius` metres round `center` takes at `zoom` (as tileGrid counts them). */
export function tilesFor(site: Pick<Site, 'lat' | 'lon'>, radius: number, zoom: number, center: readonly [number, number] = [0, 0]): number {
  const g = tileGrid(site, radius, zoom, Infinity, center);
  return (g.x1 - g.x0 + 1) * (g.y1 - g.y0 + 1);
}

/** The sharp layer grows (in 10 m steps) up to this far round the building while its tiles last: about what the 300 m
 *  oblique view sees sharp. */
export const INNER_MAX_M = 230;
/** Tiles per device: the most the sharp layer may have, the most the wide one may have, and both together. */
export const TILE_BUDGET = {
  desktop: { inner: 64, outer: 49, pool: 113 }, phone: { inner: 36, outer: 49, pool: 85 }, low: { inner: 16, outer: 16, pool: 32 },
} as const;

/**
 * The ground photo's two layers (docs/BUILDING.md "How it is drawn"): a sharp one centred on the building at the zoom
 * Esri's source is worth, as wide as its tiles allow (at least 40 m past the building's corners, at most INNER_MAX_M);
 * and a wide one under it, out past what a 300 m view sees, one zoom coarser and never coarser than 17 while the
 * device's tiles allow it. The wide layer is sized first (it keeps zoom 17 when it can), the sharp one takes the rest
 * of the tiles up to its own most. When the sharp layer would need more tiles than it has, it keeps its zoom and
 * covers what fits, never less than the building itself plus 10 m. The low quality path takes zoom 16 for the wide one.
 */
export function photoLayers(site: Pick<Site, 'lat' | 'lon'>, box: BuildingBox, zoom: number, device: 'desktop' | 'phone' | 'low'): [PhotoLayer, PhotoLayer] {
  const center: [number, number] = [(box.west + box.east) / 2, (box.south + box.north) / 2];
  const half = Math.hypot(box.east - box.west, box.north - box.south) / 2;
  const z = device === 'low' ? Math.min(zoom, 18) : zoom;
  const budget = TILE_BUDGET[device];
  const outer = device === 'low' ? 300 : OUTER_RADIUS_M;
  const least = Math.max(40, half + 10);
  const leastTiles = Math.min(budget.inner, tilesFor(site, least, z, center));
  // The wide layer: one zoom coarser, 17 at the least while it fits beside the smallest sharp layer; else 16.
  let outerZ = device === 'low' ? 16 : Math.max(17, z - 1);
  while (outerZ > 16 && tilesFor(site, outer, outerZ, center) > Math.min(budget.outer, budget.pool - leastTiles)) outerZ--;
  const outerTiles = tilesFor(site, outer, outerZ, center);
  const innerTiles = Math.max(leastTiles, Math.min(budget.inner, budget.pool - outerTiles));
  // The sharp layer: from 40 m past the corners, grown while the tiles last, or shrunk to fit (never under `least`).
  let inner = Math.max(60, half + INNER_MARGIN_M);
  while (inner > least && tilesFor(site, inner, z, center) > innerTiles) inner = Math.max(least, inner - 10);
  while (inner + 10 <= Math.max(INNER_MAX_M, half + INNER_MARGIN_M) && tilesFor(site, inner + 10, z, center) <= innerTiles) inner += 10;
  return [
    { radius: Math.ceil(inner), zoom: z, maxTiles: innerTiles, center },
    { radius: outer, zoom: outerZ, maxTiles: Math.max(outerTiles, 1), center },
  ];
}

/**
 * How much of the photo shows at a point of it, 0..1 (u, v: 0..1 across it): all of it in the middle, fading softly
 * to nothing over the outer `band` of a rounded square, so no straight edge ever shows against the sky.
 */
export function edgeFade(u: number, v: number, band = 0.28): number {
  const x = Math.abs(u * 2 - 1), y = Math.abs(v * 2 - 1);
  // A superellipse (p = 4): a square with soft corners.
  const r = (x ** 4 + y ** 4) ** 0.25;
  const t = Math.min(1, Math.max(0, (1 - r) / band));
  return t * t * (3 - 2 * t);
}
