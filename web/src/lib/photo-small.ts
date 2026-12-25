/**
 * A photograph at the size it is shown (docs/LOOK.md "Photographs"): the ones the app takes are up to 1080 px wide, and on a
 * small card or a key the browser skips most of their points, which leaves jagged edges. So a smaller one is made on this
 * device, kept in memory only, once for each size.
 */
import { onForget } from './photo-store';

const made = new Map<string, Promise<string | null>>();
const SIZES = [120, 180, 270, 400, 560, 760];
/** Smaller ones in memory at once. */
const KEEP = 60;
// Signed out, or another account: they show somebody's home, so they go with the photographs.
onForget(() => { made.forEach((m) => void m.then((u) => u && URL.revokeObjectURL(u))); made.clear(); });

/** The width a mount of `w` by `h` screen points needs of a picture as wide as `ratio` times its height: one of a few. Null: the picture itself will do. */
export function smallWidth(w: number, h: number, ratio: number, natural: number): number | null {
  const need = Math.max(w, h * ratio), size = SIZES.find((x) => x >= need);
  return need > 0 && size && size * 1.35 < natural ? size : null;
}

/** `grow`: how much larger than its mount it is drawn, where only a part of it shows. The address of a smaller one of `url`, shown by `img` now; null, at once, when it is small enough or this browser cannot make one. */
export function smallerPhoto(img: HTMLImageElement, url: string, grow = 1): Promise<string | null> | null {
  if (!url.startsWith('blob:') || typeof createImageBitmap !== 'function') return null;
  const dpr = (window.devicePixelRatio || 1) * grow, W = img.naturalWidth, H = img.naturalHeight;
  const width = smallWidth(img.clientWidth * dpr, img.clientHeight * dpr, W / Math.max(1, H), W);
  if (!width) return null;
  const key = `${url} ${width}`;
  let job = made.get(key);
  if (!job) {
    job = make(img, width, Math.round((width * H) / W)).catch(() => null);
    made.set(key, job);
    if (made.size > KEEP) { const [old, was] = made.entries().next().value!; made.delete(old); void was.then((u) => u && URL.revokeObjectURL(u)); }
  }
  return job;
}

async function make(img: HTMLImageElement, w: number, h: number): Promise<string | null> {
  const bits = await createImageBitmap(img, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')?.drawImage(bits, 0, 0);
  bits.close();
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
  return blob && URL.createObjectURL(blob);
}
