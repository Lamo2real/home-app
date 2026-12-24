/** Squeezes one picture after another, off the page's own time (squeeze.ts asks, encode.ts does it). */
import { ENCODE, pyramid, sortOf, type Level, type Way } from './encode';

export type Ask = { id: number; blob: Blob; colour: boolean; flip: boolean; size: number; ways: { colour: Way; two: Way } };
export type Answer = { id: number; way: Way | null; levels: Level[] };

const post = postMessage as unknown as (m: Answer, give: Transferable[]) => void;
onmessage = async ({ data: q }: MessageEvent<Ask>) => {
  let way: Way | null = null, levels: Level[] = [];
  try {
    const image = await createImageBitmap(q.blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const width = q.size || image.width, height = q.size || image.height, g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    if (q.flip) { g.translate(0, height); g.scale(1, -1); }
    g.drawImage(image, 0, 0, width, height);
    image.close();
    const p: Level = { data: new Uint8Array(g.getImageData(0, 0, width, height).data.buffer), width, height }, sort = width % 4 || height % 4 ? null : sortOf(p, q.colour);
    if (sort) {
      way = q.ways[sort];
      // Two plain numbers a point: the card makes the smaller copies itself.
      levels = (way === 'rg' ? [p] : pyramid(p, q.colour)).map(ENCODE[way]);
    }
  } catch { way = null; levels = []; }
  post({ id: q.id, way, levels }, levels.map((l) => l.data.buffer as ArrayBuffer));
};
