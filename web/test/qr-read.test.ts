/** Which reader reads a square code (docs/HUE.md "Scan a lamp"): the browser's own, else the library's worker. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWithLibrary } from '../src/lib/qr-library';
import { qrReaderReady, readQr, resetQrReadForTests } from '../src/lib/qr-read';

vi.mock('../src/lib/qr-library', () => ({ readWithLibrary: vi.fn(async () => 'from the library') }));

const image = {} as ImageData;
afterEach(() => { resetQrReadForTests(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('the reader', () => {
  it('is the library where the browser has none (iPhone)', async () => {
    vi.stubGlobal('Worker', class {});
    expect(await qrReaderReady()).toBe(true);
    expect(await readQr(image)).toBe('from the library');
  });

  it('is the browser’s own where it reads square codes', async () => {
    vi.stubGlobal('Worker', class {});
    vi.stubGlobal('BarcodeDetector', class {
      static getSupportedFormats = async () => ['qr_code'];
      detect = async () => [{ rawValue: 'MT:other' }, { rawValue: 'HUE:from the browser' }];
    });
    expect(await readQr(image)).toBe('HUE:from the browser');
    expect(readWithLibrary).not.toHaveBeenCalled();
  });

  it('is not ready with neither', async () => {
    vi.stubGlobal('Worker', undefined);
    expect(await qrReaderReady()).toBe(false);
    expect(await readQr(image)).toBeNull();
  });
});
