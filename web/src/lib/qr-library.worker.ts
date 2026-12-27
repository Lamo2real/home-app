/** The worker side of lib/qr-library.ts (docs/HUE.md "Scan a lamp"): one picture in, its QR text out. */
import { qrText } from './qr-text';

export type QrAsk = { id: number; width: number; height: number; data: Uint8ClampedArray };
export type QrAnswer = { id: number; text: string | null };

self.onmessage = (e: MessageEvent<QrAsk>) => {
  const { id, ...image } = e.data;
  const answer: QrAnswer = { id, text: qrText(image) };
  self.postMessage(answer);
};
