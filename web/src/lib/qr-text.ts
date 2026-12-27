/** One picture to the text of its QR code (docs/HUE.md "Scan a lamp"). Pure, so vitest reads it without a worker. */
import decodeQR from 'qr/decode.js';

/** A still photo may take longer than a camera frame: this is the most one picture may cost. */
const TIME_LIMIT_MS = 150;

export function qrText(image: { width: number; height: number; data: Uint8ClampedArray }): string | null {
  try {
    return decodeQR(image, { timeLimit: TIME_LIMIT_MS });
  } catch {
    return null; // the library throws when there is no code to read
  }
}
