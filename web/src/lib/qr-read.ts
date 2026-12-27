/**
 * Reads a square (QR) code in a picture (docs/HUE.md "Scanning the code on a lamp"). The one place a reader is plugged
 * in: today the browser's own BarcodeDetector, where it has one (Safari and Firefox have none).
 */

type Detector = { detect(image: ImageData): Promise<{ rawValue: string }[]> };
type DetectorClass = { new (options: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> };
type Reader = (image: ImageData) => Promise<string | null>;

const browserDetector = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

let fake: Reader | null = null;
let ready: Promise<boolean> | null = null;
let detector: Detector | null = null;

/** Whether this device can read a square code at all. */
export function qrReaderReady(): Promise<boolean> {
  if (fake) return Promise.resolve(true);
  return (ready ??= (async () => {
    try { return !!(await browserDetector()?.getSupportedFormats())?.includes('qr_code'); } catch { return false; }
  })());
}

/** The text of the code in the picture, or null. A Hue code wins over another one beside it on the same box. */
export async function readQr(image: ImageData): Promise<string | null> {
  if (fake) return fake(image);
  if (!(await qrReaderReady())) return null;
  try {
    detector ??= new (browserDetector()!)({ formats: ['qr_code'] });
    const found = await detector.detect(image);
    return (found.find((f) => /^\s*HUE:/i.test(f.rawValue)) ?? found[0])?.rawValue ?? null;
  } catch {
    return null;
  }
}

/** Test hook: with `read`, the reader is ready and reads what that says; without, the browser's again. */
export function resetQrReadForTests(read: Reader | null = null): void {
  fake = read;
  ready = null;
  detector = null;
}
