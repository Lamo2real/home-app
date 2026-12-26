import { describe, expect, it } from 'vitest';
import {
  blobBytes, fileKind, fitWithin, hasJpegMetadata, isHeic, MAX_SIDE, reencodeImage, reencodePdf, stripJpegMetadata, UnreadableImage,
  HeicUnreadable, UnreadablePdf, type ReencodeDeps, openPdf, pdfPage, pdfThumbs, ptToMm, MAX_PDF_PAGES, svgSize, svgAtSize, reencodeSvg,
  ACCEPT, type PdfDoc,
} from '../src/lib/import-image';

const seg = (marker: number, payload: number[]) => [0xff, marker, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** A generated JPEG-shaped byte string: JFIF, an EXIF block with a GPS tag, a comment, a table, the scan. */
function jpegWithExif(): Uint8Array {
  return Uint8Array.from([
    0xff, 0xd8,
    ...seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...seg(0xe1, [...ascii('Exif'), 0, 0, ...ascii('MM'), 0, 42, ...ascii('GPSLatitude 59.3293 N'), 0]),
    ...seg(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii('<x:xmpmeta/>')]),
    ...seg(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1]),
    ...seg(0xfe, ascii('taken at home')),
    ...seg(0xdb, [0, ...new Array(64).fill(1)]),
    0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x12, 0x34, 0xff, 0x00, 0x56,
    0xff, 0xd9,
  ]);
}

const text = (b: Uint8Array) => String.fromCharCode(...b);

describe('picture re-encode', () => {
  it('keeps the long side at most 2048 px and never enlarges', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(0, 600)).toEqual({ width: 1, height: 1 });
  });

  it('cuts EXIF, GPS, XMP, ICC and comments out of a JPEG, keeping the picture', () => {
    const src = jpegWithExif();
    expect(hasJpegMetadata(src)).toBe(true);
    const out = stripJpegMetadata(src);
    expect(hasJpegMetadata(out)).toBe(false);
    const s = text(out);
    expect(s).not.toContain('Exif');
    expect(s).not.toContain('GPS');
    expect(s).not.toContain('xmpmeta');
    expect(s).not.toContain('taken at home');
    expect(s).toContain('JFIF');
    // The scan data and the end marker are untouched.
    expect([...out.slice(-8)]).toEqual([0, 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9]);
    expect(out[0]).toBe(0xff);
    expect(out[1]).toBe(0xd8);
  });

  it('leaves bytes that are not a JPEG alone', () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
    expect(stripJpegMetadata(png)).toBe(png);
  });

  it('re-encodes through the canvas at the capped size and strips what the encoder left', async () => {
    const calls: [number, number, number][] = [];
    let closed = false;
    const deps: ReencodeDeps = {
      decode: async () => ({ width: 4000, height: 3000, source: {} as CanvasImageSource, close: () => { closed = true; } }),
      // An encoder that (wrongly) keeps EXIF: the strip must still catch it.
      encode: async (_s, w, h, q) => { calls.push([w, h, q]); return new Blob([jpegWithExif() as BlobPart], { type: 'image/jpeg' }); },
    };
    const out = await reencodeImage(new Blob(['x']), deps);
    expect(out.width).toBe(MAX_SIDE);
    expect(out.height).toBe(1536);
    expect(calls[0]![0]).toBe(2048);
    expect(out.blob.type).toBe('image/jpeg');
    expect(hasJpegMetadata(await blobBytes(out.blob))).toBe(false);
    expect(closed).toBe(true);
  });

  it('says what to do when a picture does not open here', async () => {
    const deps: ReencodeDeps = { decode: async () => { throw new Error('no heic'); }, encode: async () => new Blob() };
    await expect(reencodeImage(new Blob(['x']), deps)).rejects.toBeInstanceOf(UnreadableImage);
    await expect(reencodeImage(new Blob(['x']), deps)).rejects.toThrow('Take a screenshot of it');
  });

  it('knows a PDF from a picture', () => {
    expect(fileKind({ type: 'application/pdf', name: 'plan.pdf' })).toBe('pdf');
    expect(fileKind({ type: '', name: 'PLAN.PDF' })).toBe('pdf');
    expect(fileKind({ type: 'image/heic', name: 'IMG_1.HEIC' })).toBe('image');
    expect(fileKind({ type: '', name: 'plan.heic' })).toBe('image');
    expect(fileKind({ type: 'text/plain', name: 'notes.txt' })).toBe('other');
  });

  it('a HEIC this browser cannot open says so, with what to do instead', async () => {
    const deps: ReencodeDeps = { decode: async () => { throw new Error('no HEIC decoder here'); }, encode: async () => new Blob() };
    const heic = new File([Uint8Array.from([0, 0, 0, 24, ...ascii('ftypheic')]) as BlobPart], 'IMG_1.HEIC', { type: '' });
    await expect(reencodeImage(heic, deps)).rejects.toBeInstanceOf(HeicUnreadable);
    await expect(reencodeImage(heic, deps)).rejects.toThrow('take a screenshot of it');
  });

  it('decodes a HEIC with a given decoder when the browser cannot, then re-encodes it the same way', async () => {
    const heicHead = Uint8Array.from([0, 0, 0, 24, ...ascii('ftypheic'), 0, 0, 0, 0]);
    const converted = new Blob(['jpeg'], { type: 'image/jpeg' });
    const seen: Blob[] = [];
    const deps: ReencodeDeps = {
      decode: async (b) => {
        if (b !== converted) throw new Error('no HEIC decoder here');
        return { width: 4032, height: 3024, source: {} as CanvasImageSource };
      },
      encode: async () => new Blob([jpegWithExif() as BlobPart], { type: 'image/jpeg' }),
      heic: async (b) => { seen.push(b); return converted; },
    };
    const file = new Blob([heicHead as BlobPart, 'rest'], { type: '' });
    const out = await reencodeImage(file, deps);
    expect(seen).toEqual([file]);
    expect([out.width, out.height]).toEqual([2048, 1536]);
    expect(hasJpegMetadata(await blobBytes(out.blob))).toBe(false);
  });

  it('does not try the HEIC decoder on other pictures, and still says what to do if it fails', async () => {
    let tried = 0;
    const deps: ReencodeDeps = {
      decode: async () => { throw new Error('nope'); }, encode: async () => new Blob(),
      heic: async () => { tried++; throw new Error('bad heic'); },
    };
    await expect(reencodeImage(new Blob(['not a heic']), deps)).rejects.toBeInstanceOf(UnreadableImage);
    expect(tried).toBe(0);
    await expect(reencodeImage(new File(['x'], 'IMG_1.HEIC', { type: 'image/heic' }), deps)).rejects.toBeInstanceOf(HeicUnreadable);
    expect(tried).toBe(1);
  });

  it('knows a HEIC by its bytes, type or name', () => {
    expect(isHeic(Uint8Array.from([0, 0, 0, 24, ...ascii('ftypmif1')]))).toBe(true);
    expect(isHeic(Uint8Array.from([0, 0, 0, 24, ...ascii('ftypisom')]))).toBe(false);
    expect(isHeic(new Uint8Array(), { type: 'image/heif' })).toBe(true);
    expect(isHeic(new Uint8Array(), { name: 'a.heic' })).toBe(true);
  });

  it('draws page 1 of a PDF at 2048 px on the long side and re-encodes it like a photo', async () => {
    const asked: number[] = [];
    const out = await reencodePdf(new Blob(['%PDF-1.4']), {
      pdf: async (bytes) => {
        asked.push(bytes.length);
        return { pages: 1, close: () => {}, render: async (page, max) => { asked.push(page, max); return { width: 2048, height: 1448, source: {} as CanvasImageSource, pageMm: [420, 297] }; } };
      },
      encode: async () => new Blob([jpegWithExif() as BlobPart], { type: 'image/jpeg' }),
    });
    expect(asked).toEqual([8, 1, 2048]);
    expect([out.width, out.height, out.pages]).toEqual([2048, 1448, 1]);
    expect(out.pageMm).toEqual([420, 297]);
    expect(out.blob.type).toBe('image/jpeg');
    expect(hasJpegMetadata(await blobBytes(out.blob))).toBe(false);
  });

  it('says to take a screenshot when a PDF will not open', async () => {
    const p = reencodePdf(new Blob(['locked']), { pdf: async () => { throw new Error('PasswordException'); }, encode: async () => new Blob() });
    await expect(p).rejects.toBeInstanceOf(UnreadablePdf);
    await expect(reencodePdf(new Blob(['x']), { pdf: async () => { throw new Error('x'); }, encode: async () => new Blob() }))
      .rejects.toThrow('take a screenshot of the plan');
  });

  it('turns PDF points into millimetres (A4 is 595 × 842 pt)', () => {
    expect(ptToMm(595.28)).toBeCloseTo(210, 0);
    expect(ptToMm(841.89)).toBeCloseTo(297, 0);
  });

  it('opens a PDF with many pages: small pictures of the first 20, then the page the owner picks, with its size on paper', async () => {
    const drawn: [number, number][] = [];
    let closed = 0;
    const doc: PdfDoc = {
      pages: 25, close: () => { closed++; },
      render: async (page, max) => { drawn.push([page, max]); return { width: max, height: Math.round(max * 0.7), source: {} as CanvasImageSource, pageMm: [420, 297] }; },
    };
    const encode = async () => new Blob([jpegWithExif() as BlobPart], { type: 'image/jpeg' });
    const opened = await openPdf(new Blob(['%PDF']), { pdf: async () => doc, encode });
    expect(opened.pages).toBe(25);
    const thumbs = await pdfThumbs(opened, { encode });
    expect(thumbs).toHaveLength(MAX_PDF_PAGES);
    expect(drawn.slice(0, 2)).toEqual([[1, 240], [2, 240]]);
    const page = await pdfPage(opened, 3, { encode });
    expect(drawn.at(-1)).toEqual([3, 2048]);
    expect(page.pageMm).toEqual([420, 297]);
    expect(hasJpegMetadata(await blobBytes(page.blob))).toBe(false);
    expect(closed).toBe(0);
  });

  it('a PDF with no pages, or a page that will not draw, says to take a screenshot', async () => {
    let closed = 0;
    const empty: PdfDoc = { pages: 0, close: () => { closed++; }, render: async () => { throw new Error('x'); } };
    await expect(openPdf(new Blob(['%PDF']), { pdf: async () => empty, encode: async () => new Blob() })).rejects.toBeInstanceOf(UnreadablePdf);
    expect(closed).toBe(1);
    await expect(pdfPage({ ...empty, pages: 2 }, 2, { encode: async () => new Blob() })).rejects.toBeInstanceOf(UnreadablePdf);
  });
});

describe('SVG floor plans', () => {
  it('knows an SVG, and the picker takes SVG, WebP and PDF', () => {
    expect(fileKind({ type: 'image/svg+xml', name: 'plan.svg' })).toBe('svg');
    expect(fileKind({ type: '', name: 'PLAN.SVG' })).toBe('svg');
    expect(fileKind({ type: 'image/webp', name: 'plan.webp' })).toBe('image');
    expect(fileKind({ type: 'image/png', name: 'plan.png' })).toBe('image');
    for (const t of ['image/*', '.svg', '.webp', '.pdf', '.heic']) expect(ACCEPT.split(',')).toContain(t);
  });

  it('reads its size from width and height, else the viewBox; real units give the size on paper', () => {
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">')).toEqual({ width: 800, height: 600 });
    expect(svgSize("<svg viewBox='0 0 1000 500'><rect/></svg>")).toEqual({ width: 1000, height: 500 });
    expect(svgSize('<svg width="400" viewBox="0 0 1000 500">')).toEqual({ width: 400, height: 200 });
    const a3 = svgSize('<?xml version="1.0"?><svg width="420mm" height="297mm" viewBox="0 0 420 297">')!;
    expect(a3.pageMm).toEqual([420, 297]);
    expect(a3.width).toBeCloseTo((420 * 96) / 25.4);
    expect(svgSize('<svg width="100%" height="100%">')).toBeNull();
    expect(svgSize('<html>not an svg</html>')).toBeNull();
  });

  it('draws it at the new size, adding a viewBox when it had none', () => {
    const out = svgAtSize('<svg width="100" height="50" fill="red"><g/></svg>', { width: 100, height: 50 }, 2048, 1024);
    expect(out).toBe('<svg width="2048" height="1024" viewBox="0 0 100 50" fill="red"><g/></svg>');
    const kept = svgAtSize("<svg viewBox='0 0 10 5' width='10'><g/></svg>", { width: 10, height: 5 }, 2048, 1024);
    expect(kept).toBe("<svg width=\"2048\" height=\"1024\" viewBox='0 0 10 5'><g/></svg>");
  });

  it('rasterizes a small SVG sharp at 2048 px and re-encodes it like a photo', async () => {
    const seen: string[] = [];
    const out = await reencodeSvg(new Blob(['<svg width="210mm" height="148.5mm"><path d="M0 0H10"/></svg>'], { type: 'image/svg+xml' }), {
      svg: async (text, width, height) => { seen.push(text); return { width, height, source: {} as CanvasImageSource }; },
      encode: async () => new Blob([jpegWithExif() as BlobPart], { type: 'image/jpeg' }),
    });
    expect([out.width, out.height]).toEqual([2048, 1448]);
    expect(out.pageMm).toEqual([210, 148.5]);
    expect(seen[0]).toContain('width="2048" height="1448"');
    expect(hasJpegMetadata(await blobBytes(out.blob))).toBe(false);
  });

  it('an SVG with no size, or one that will not draw, says to take a screenshot', async () => {
    const encode = async () => new Blob();
    await expect(reencodeSvg(new Blob(['<svg><g/></svg>']), { encode })).rejects.toBeInstanceOf(UnreadableImage);
    await expect(reencodeSvg(new Blob(['<svg viewBox="0 0 1 1"/>']), { encode, svg: async () => { throw new Error('x'); } })).rejects.toBeInstanceOf(UnreadableImage);
  });
});

describe('an SVG with no namespace', () => {
  it('gets one, so the browser draws it', async () => {
    const seen: string[] = [];
    const draw = async (svg: string) => reencodeSvg(new Blob([svg], { type: 'image/svg+xml' }), {
      svg: async (text, width, height) => { seen.push(text); return { width, height, source: {} as CanvasImageSource }; },
      encode: async () => new Blob([jpegWithExif() as BlobPart], { type: 'image/jpeg' }),
    });
    await draw('<svg width="100" height="50"><path d="M0 0H10"/></svg>');
    await draw('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"/>');
    for (const text of seen) expect(text.match(/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/g)).toHaveLength(1);
  });
});
