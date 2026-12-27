/**
 * Reading a QR code where the browser cannot (iPhone Safari has no BarcodeDetector): the `qr` package in a
 * worker, so the camera picture stays smooth (docs/HUE.md "Scan a lamp"). Nothing read here is kept or logged.
 */
import type { QrAnswer, QrAsk } from './qr-library.worker';

let worker: Worker | null = null;
let next = 0;
const waiting = new Map<number, (text: string | null) => void>();

function reader(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./qr-library.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<QrAnswer>) => {
    waiting.get(e.data.id)?.(e.data.text);
    waiting.delete(e.data.id);
  };
  // A worker that cannot start or dies answers "nothing read": typing the 6 characters still works.
  worker.onerror = () => {
    for (const answer of waiting.values()) answer(null);
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** The text of the QR code in this picture, or null when none can be read. */
export function readWithLibrary(image: ImageData): Promise<string | null> {
  return new Promise((resolve) => {
    const id = ++next;
    waiting.set(id, resolve);
    const ask: QrAsk = { id, width: image.width, height: image.height, data: image.data };
    reader().postMessage(ask);
  });
}
