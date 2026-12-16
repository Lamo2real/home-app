/**
 * The photo from above under the building (docs/BUILDING.md "How it is drawn"): which Esri World Imagery tiles
 * cover the ground around the home, where that picture lies in metres from the site, and loading the tiles into
 * one canvas the engine lays on the ground. Esri asks for its credit to be shown wherever the photo is.
 */
import type { Site } from '../../../shared/contract';
import { fromEnu, toEnu } from './building';

export const IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const IMAGERY_CREDIT = 'Photo: Esri, Maxar, Earthstar Geographics';
export const OUTLINE_CREDIT = 'Building outline © OpenStreetMap contributors';
/** The photo's tiles at most: a bigger area is asked at a lower zoom. */
export const MAX_TILES = 25;
const TILE_PX = 256;

/** A picture on the ground: its edges in metres east (west, east) and north (south, north) of the site. */
export type GroundPhoto = { image: HTMLCanvasElement; west: number; east: number; south: number; north: number };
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
 * The tiles covering a square `radius` metres around the site at `zoom`, or the nearest lower zoom that needs no
 * more than MAX_TILES, and where their picture lies.
 */
export function tileGrid(site: Pick<Site, 'lat' | 'lon'>, radius: number, zoom: number): TileGrid {
  const sw = fromEnu([-radius, -radius], site);
  const ne = fromEnu([radius, radius], site);
  for (let z = zoom; ; z--) {
    const x0 = Math.floor(tileX(sw.lon, z)), x1 = Math.floor(tileX(ne.lon, z));
    const y0 = Math.floor(tileY(ne.lat, z)), y1 = Math.floor(tileY(sw.lat, z));
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_TILES && z > 1) continue;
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
export async function loadGroundPhoto(site: Pick<Site, 'lat' | 'lon'>, radius: number, zoom: number): Promise<GroundPhoto> {
  const g = tileGrid(site, radius, zoom);
  const canvas = document.createElement('canvas');
  canvas.width = (g.x1 - g.x0 + 1) * TILE_PX;
  canvas.height = (g.y1 - g.y0 + 1) * TILE_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2D canvas');
  const jobs: Promise<void>[] = [];
  for (let x = g.x0; x <= g.x1; x++) for (let y = g.y0; y <= g.y1; y++) {
    jobs.push(loadTile(tileUrl(g.z, x, y)).then((img) => ctx.drawImage(img, (x - g.x0) * TILE_PX, (y - g.y0) * TILE_PX)));
  }
  const done = await Promise.allSettled(jobs);
  if (!done.some((r) => r.status === 'fulfilled')) throw new Error('no photo tile loaded');
  return { image: canvas, west: g.west, east: g.east, south: g.south, north: g.north };
}
