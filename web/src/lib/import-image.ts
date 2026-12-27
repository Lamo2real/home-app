/**
 * Every picture is re-encoded in the browser before it is uploaded (docs/LAYOUT-IMPORT.md, Backend):
 * JPEG, at most 2048 px on the long side. Drawing it on a canvas drops EXIF (and GPS with it); the
 * JPEG bytes are then checked segment by segment and any metadata segment left is cut out, so no
 * camera, time or place ever leaves the device.
 */

export const MAX_SIDE = 2048;
const JPEG_QUALITY = 0.86;

/** Kinds of file the picker takes: any picture (PNG, JPG, WebP…), HEIC (where the browser can open it), SVG and PDF. */
export const ACCEPT = 'image/*,.heic,.heif,.webp,.svg,image/svg+xml,.pdf,application/pdf';

type FileKind = 'image' | 'svg' | 'pdf' | 'other';

export function fileKind(f: { type: string; name: string }): FileKind {
  const name = f.name.toLowerCase();
  if (f.type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (f.type === 'image/svg+xml' || name.endsWith('.svg')) return 'svg';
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
const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === SOI;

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

type Decoded = { width: number; height: number; source: CanvasImageSource; close?: () => void };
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
type Reencoded = { blob: Blob; width: number; height: number };

/** Decodes with the photo's own orientation applied (a portrait phone photo stays portrait). */
export async function browserDecode(file: Blob): Promise<Decoded> {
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

const BROWSER_DEPS: ReencodeDeps = { decode: browserDecode, encode: browserEncode };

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

async function encodeDecoded(decoded: Decoded, deps: Pick<ReencodeDeps, 'encode'>, max: number, quality = JPEG_QUALITY): Promise<Reencoded> {
  try {
    const { width, height } = fitWithin(decoded.width, decoded.height, max);
    const raw = await deps.encode(decoded, width, height, quality);
    const bytes = stripJpegMetadata(await blobBytes(raw));
    return { blob: new Blob([bytes as BlobPart], { type: 'image/jpeg' }), width, height };
  } finally {
    decoded.close?.();
  }
}

// ---------- PDF ----------

/** One PDF page, drawn, with its size on paper (pdf.js gives points: 1/72 inch). */
type PdfPage = Decoded & { pageMm?: [number, number] };
/** An open PDF: how many pages, and a page drawn with its long side `max` px. */
export type PdfDoc = { pages: number; render: (page: number, max: number) => Promise<PdfPage>; close: () => void };
type PdfOpener = (bytes: Uint8Array) => Promise<PdfDoc>;

export const ptToMm = (pt: number) => (pt * 25.4) / 72;

/** pdf.js (Apache-2.0), loaded only when a PDF is added, so the app stays small. */
const browserPdf: PdfOpener = async (bytes) => {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data: bytes });
  let doc: Awaited<typeof task.promise>;
  try { doc = await task.promise; } catch (e) { void task.destroy(); throw e; }
  return {
    pages: doc.numPages,
    async render(n, max) {
      const page = await doc.getPage(n);
      const one = page.getViewport({ scale: 1 }); // points, rotation applied
      const viewport = page.getViewport({ scale: max / Math.max(one.width, one.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      await page.render({ canvas, viewport }).promise;
      return { width: canvas.width, height: canvas.height, source: canvas, pageMm: [ptToMm(one.width), ptToMm(one.height)] };
    },
    close: () => { void task.destroy(); },
  };
};

type PdfDeps = Pick<ReencodeDeps, 'encode'> & { pdf?: PdfOpener };

/** Opens a floor plan PDF. One that won't open (locked with a password, broken, no pages) throws UnreadablePdf. */
export async function openPdf(file: Blob, deps: PdfDeps = BROWSER_DEPS): Promise<PdfDoc> {
  let doc: PdfDoc;
  try { doc = await (deps.pdf ?? browserPdf)(await blobBytes(file)); } catch { throw new UnreadablePdf(); }
  if (!(doc.pages >= 1)) { doc.close(); throw new UnreadablePdf(); }
  return doc;
}

/** The most pages the page picker shows. */
export const MAX_PDF_PAGES = 20;
const THUMB_SIDE = 240;

/** Small pictures of the first pages, for "Which page is your plan?". */
export async function pdfThumbs(doc: PdfDoc, deps: Pick<ReencodeDeps, 'encode'> = BROWSER_DEPS, max = THUMB_SIDE): Promise<Blob[]> {
  const out: Blob[] = [];
  for (let n = 1; n <= Math.min(doc.pages, MAX_PDF_PAGES); n++) {
    try { out.push((await encodeDecoded(await doc.render(n, max), deps, max, 0.7)).blob); } catch { throw new UnreadablePdf(); }
  }
  return out;
}

/**
 * One page of a floor plan PDF as a clean JPEG, long side `max` px (docs/LAYOUT-IMPORT.md step 1), with the
 * page's size on paper. It goes through the same encode and metadata strip as a photo.
 */
export async function pdfPage(doc: PdfDoc, page: number, deps: Pick<ReencodeDeps, 'encode'> = BROWSER_DEPS, max = MAX_SIDE): Promise<Reencoded & { pageMm?: [number, number] }> {
  let drawn: PdfPage;
  try { drawn = await doc.render(page, max); } catch { throw new UnreadablePdf(); }
  const r = await encodeDecoded(drawn, deps, max);
  return drawn.pageMm ? { ...r, pageMm: drawn.pageMm } : r;
}

/** Page 1 of a PDF, for a one-page plan. */
export async function reencodePdf(file: Blob, deps: PdfDeps = BROWSER_DEPS, max = MAX_SIDE): Promise<Reencoded & { pageMm?: [number, number]; pages: number }> {
  const doc = await openPdf(file, deps);
  try { return { ...(await pdfPage(doc, 1, deps, max)), pages: doc.pages }; } finally { doc.close(); }
}

// ---------- SVG ----------

const PX_PER: Record<string, number> = { '': 1, px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72, pc: 16 };
const MM_PER: Record<string, number> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6 };

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function length(v: string | null): { value: number; unit: string } | null {
  const m = v ? /^\s*([0-9]*\.?[0-9]+(?:e[-+]?\d+)?)\s*(px|mm|cm|in|pt|pc)?\s*$/i.exec(v) : null;
  if (!m) return null;
  const value = Number(m[1]);
  return value > 0 ? { value, unit: (m[2] ?? '').toLowerCase() } : null;
}

/**
 * An SVG's own size: its width and height (in CSS px), else its viewBox. `pageMm` when both are in real units
 * (mm, cm, in, pt): like a PDF page, that size on paper turns a printed 1:100 into a scale. Null when it has none.
 */
export function svgSize(text: string): { width: number; height: number; pageMm?: [number, number] } | null {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!tag) return null;
  const w = length(attr(tag, 'width')), h = length(attr(tag, 'height'));
  const vb = attr(tag, 'viewBox')?.trim().split(/[\s,]+/).map(Number);
  const box = vb && vb.length === 4 && vb[2]! > 0 && vb[3]! > 0 ? { width: vb[2]!, height: vb[3]! } : null;
  let width: number, height: number;
  if (w && h) { width = w.value * PX_PER[w.unit]!; height = h.value * PX_PER[h.unit]!; }
  else if (box && w) { width = w.value * PX_PER[w.unit]!; height = (width * box.height) / box.width; }
  else if (box && h) { height = h.value * PX_PER[h.unit]!; width = (height * box.width) / box.height; }
  else if (box) ({ width, height } = box);
  else return null;
  const physical = w && h && MM_PER[w.unit] && MM_PER[h.unit];
  return physical ? { width, height, pageMm: [w.value * MM_PER[w.unit]!, h.value * MM_PER[h.unit]!] } : { width, height };
}

/**
 * The SVG text with its root drawn at `width` × `height` px: a viewBox keeps the drawing filling it (one is added
 * from the old size when it had none), so a small icon-sized SVG is drawn sharp at full size.
 */
export function svgAtSize(text: string, own: { width: number; height: number }, width: number, height: number): string {
  return text.replace(/<svg\b[^>]*>/i, (tag) => {
    let t = tag.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, '');
    if (attr(t, 'viewBox') === null) t = t.replace(/<svg\b/i, `<svg viewBox="0 0 ${own.width} ${own.height}"`);
    return t.replace(/<svg\b/i, `<svg width="${width}" height="${height}"`);
  });
}

/** Without the namespace a browser does not draw an SVG at all (one copied out of a web page has none). */
const withNamespace = (svg: string) =>
  svg.replace(/<svg\b[^>]*>/i, (tag) => (attr(tag, 'xmlns') === null ? tag.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"') : tag));

async function svgDecode(text: string, width: number, height: number): Promise<Decoded> {
  const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { width, height, source: img };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * An SVG floor plan drawn in the browser (as an <img>: no script in it runs) with its long side MAX_SIDE px,
 * then re-encoded like a photo. One with no size, or one the browser can't draw, throws UnreadableImage.
 */
export async function reencodeSvg(
  file: Blob, deps: Pick<ReencodeDeps, 'encode'> & { svg?: (text: string, width: number, height: number) => Promise<Decoded> } = BROWSER_DEPS, max = MAX_SIDE,
): Promise<Reencoded & { pageMm?: [number, number] }> {
  const text = new TextDecoder().decode(await blobBytes(file));
  const own = svgSize(text);
  if (!own) throw new UnreadableImage();
  const k = max / Math.max(own.width, own.height); // vector: drawn at full size, small ones too
  const width = Math.max(1, Math.round(own.width * k)), height = Math.max(1, Math.round(own.height * k));
  let decoded: Decoded;
  try { decoded = await (deps.svg ?? svgDecode)(withNamespace(svgAtSize(text, own, width, height)), width, height); } catch { throw new UnreadableImage(); }
  const r = await encodeDecoded(decoded, deps, max);
  return own.pageMm ? { ...r, pageMm: own.pageMm } : r;
}
