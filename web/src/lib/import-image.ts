/**
 * Every picture is re-encoded in the browser before it is uploaded (docs/LAYOUT-IMPORT.md, Backend):
 * JPEG, at most 2048 px on the long side. Drawing it on a canvas drops EXIF (and GPS with it); the
 * JPEG bytes are then checked segment by segment and any metadata segment left is cut out, so no
 * camera, time or place ever leaves the device.
 */

export const MAX_SIDE = 2048;
export const JPEG_QUALITY = 0.86;

/** Kinds of file the picker takes: any picture, HEIC (where the browser can open it), and PDF (page 1). */
export const ACCEPT = 'image/*,.heic,.heif,.pdf,application/pdf';

export type FileKind = 'image' | 'pdf' | 'other';

export function fileKind(f: { type: string; name: string }): FileKind {
  const name = f.name.toLowerCase();
  if (f.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/.test(name)) return 'image';
  return 'other';
}

/** The size to draw at: the long side at most `max`, never enlarged, whole pixels, at least 1. */
export function fitWithin(w: number, h: number, max = MAX_SIDE): { width: number; height: number } {
  if (!(w > 0) || !(h > 0)) return { width: 1, height: 1 };
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

// ---------- JPEG metadata ----------

const SOI = 0xd8, SOS = 0xda, EOI = 0xd9;
const APP0 = 0xe0, APP15 = 0xef, COM = 0xfe;

/** True when the bytes start like a JPEG. */
export const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === SOI;

/**
 * Removes every APP1..APP15 segment (EXIF, GPS, XMP, ICC, maker notes) and comments from a JPEG, keeping
 * APP0 (JFIF) and everything the image needs. Returns the input unchanged if it is not a JPEG.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (!isJpeg(bytes)) return bytes;
  const out: number[] = [0xff, SOI];
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) return bytes; // not where a marker should be: leave it alone
    const marker = bytes[i + 1]!;
    if (marker === 0xff) { i++; continue; } // fill byte
    if (marker === SOS || marker === EOI) {
      // The scan data and the end: copied as they are.
      for (let j = i; j < bytes.length; j++) out.push(bytes[j]!);
      return Uint8Array.from(out);
    }
    if (marker >= 0xd0 && marker <= 0xd7) { out.push(0xff, marker); i += 2; continue; }
    const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
    if (len < 2 || i + 2 + len > bytes.length) return bytes;
    const drop = (marker > APP0 && marker <= APP15) || marker === COM;
    if (!drop) for (let j = i; j < i + 2 + len; j++) out.push(bytes[j]!);
    i += 2 + len;
  }
  return Uint8Array.from(out);
}

/** True when the JPEG still carries an EXIF segment (or any APP1..APP15 segment). */
export function hasJpegMetadata(bytes: Uint8Array): boolean {
  if (!isJpeg(bytes)) return false;
  let i = 2;
  while (i + 3 < bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]!;
    if (marker === SOS || marker === EOI) return false;
    if ((marker > APP0 && marker <= APP15) || marker === COM) return true;
    i += 2 + ((bytes[i + 2]! << 8) | bytes[i + 3]!);
  }
  return false;
}

// ---------- re-encode ----------

export type Decoded = { width: number; height: number; source: CanvasImageSource; close?: () => void };
export type ReencodeDeps = {
  decode: (file: Blob) => Promise<Decoded>;
  encode: (src: Decoded, width: number, height: number, quality: number) => Promise<Blob>;
  /**
   * Turns a HEIC/HEIF into a picture `decode` can open, for a browser with no HEIC decoder of its own.
   * Only called when `decode` failed on a HEIC. None by default: every free HEIC decoder needs `eval` or
   * WebAssembly, which the site's CSP (script-src 'self') does not allow, so such a browser gets HeicUnreadable.
   */
  heic?: (file: Blob) => Promise<Blob>;
};
export type Reencoded = { blob: Blob; width: number; height: number };

/** Decodes with the photo's own orientation applied (a portrait phone photo stays portrait). */
async function browserDecode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { width: bmp.width, height: bmp.height, source: bmp, close: () => bmp.close() };
    } catch { /* fall back to an <img> (some formats only decode there) */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, source: img };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function browserEncode(src: Decoded, width: number, height: number, quality: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d canvas');
  ctx.fillStyle = '#fff'; // a transparent PNG becomes white paper, not black
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src.source, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', quality));
}

export const BROWSER_DEPS: ReencodeDeps = { decode: browserDecode, encode: browserEncode };

/** Thrown when the browser cannot open the picture. */
export class UnreadableImage extends Error {
  code = 'unreadable_image';
  constructor() { super("This picture doesn't open here. Take a screenshot of it and add that."); }
}

/** Thrown when this browser cannot open a HEIC photo (Chrome, Edge, Firefox and Windows have no HEIC decoder). */
export class HeicUnreadable extends Error {
  code = 'unreadable_heic';
  constructor() { super("This browser can't open HEIC photos. Add it from an iPhone or a Mac (Safari), or take a screenshot of it and add that."); }
}

/** Thrown when a PDF cannot be opened (locked with a password, broken, or no pages). */
export class UnreadablePdf extends Error {
  code = 'unreadable_pdf';
  constructor() { super("This PDF doesn't open here. Open it, take a screenshot of the plan, and add that."); }
}

/** True for a HEIC/HEIF file: by its type, its name, or its `ftyp` box (the bytes say so even when the name doesn't). */
export function isHeic(head: Uint8Array, f: { type?: string; name?: string } = {}): boolean {
  if (/^image\/hei[cf]/.test(f.type ?? '') || /\.hei[cf]$/i.test(f.name ?? '')) return true;
  if (head.length < 12) return false;
  const box = String.fromCharCode(...head.subarray(4, 12));
  return /^ftyp(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(box);
}

/** A blob's bytes (FileReader where Blob.arrayBuffer is missing: older WebKit). */
export async function blobBytes(b: Blob): Promise<Uint8Array> {
  if (typeof b.arrayBuffer === 'function') return new Uint8Array(await b.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(b);
  });
}

/** Re-encodes any picture the browser can open to a clean JPEG of at most `max` px on the long side. */
export async function reencodeImage(file: Blob, deps: ReencodeDeps = BROWSER_DEPS, max = MAX_SIDE): Promise<Reencoded> {
  let decoded: Decoded;
  try { decoded = await deps.decode(file); } catch {
    // No HEIC decoder in this browser: use the given one if there is one, else say what to do instead.
    const head = (await blobBytes(file.slice(0, 16))).subarray(0, 16);
    if (!isHeic(head, file as Partial<File>)) throw new UnreadableImage();
    if (!deps.heic) throw new HeicUnreadable();
    try { decoded = await deps.decode(await deps.heic(file)); } catch { throw new HeicUnreadable(); }
  }
  return encodeDecoded(decoded, deps, max);
}

async function encodeDecoded(decoded: Decoded, deps: Pick<ReencodeDeps, 'encode'>, max: number): Promise<Reencoded> {
  try {
    const { width, height } = fitWithin(decoded.width, decoded.height, max);
    const raw = await deps.encode(decoded, width, height, JPEG_QUALITY);
    const bytes = stripJpegMetadata(await blobBytes(raw));
    return { blob: new Blob([bytes as BlobPart], { type: 'image/jpeg' }), width, height };
  } finally {
    decoded.close?.();
  }
}

// ---------- PDF ----------

/** Draws page 1 of a PDF with its long side `max` px. */
export type PdfRender = (bytes: Uint8Array, max: number) => Promise<Decoded>;

/** pdf.js (Apache-2.0), loaded only when a PDF is added, so the app stays small. */
const browserPdf: PdfRender = async (bytes, max) => {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const one = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: max / Math.max(one.width, one.height) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({ canvas, viewport }).promise;
    return { width: canvas.width, height: canvas.height, source: canvas };
  } finally {
    void task.destroy();
  }
};

/**
 * Page 1 of a floor plan PDF as a clean JPEG, long side `max` px (docs/LAYOUT-IMPORT.md step 1). It goes
 * through the same encode and metadata strip as a photo. A PDF that won't open throws UnreadablePdf.
 */
export async function reencodePdf(file: Blob, deps: Pick<ReencodeDeps, 'encode'> & { pdf?: PdfRender } = BROWSER_DEPS, max = MAX_SIDE): Promise<Reencoded> {
  let decoded: Decoded;
  try { decoded = await (deps.pdf ?? browserPdf)(await blobBytes(file), max); } catch { throw new UnreadablePdf(); }
  return encodeDecoded(decoded, deps, max);
}
