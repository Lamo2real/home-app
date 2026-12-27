/** The square code on a lamp and its reader (docs/HUE.md "Scanning the code on a lamp"). Every code here is made up. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseHueQr } from '../src/lib/hue-qr';
import { qrReaderReady, readQr, resetQrReadForTests } from '../src/lib/qr-read';

const Z = '00112233445566778899AABBCCDDEEFF0011';
const M = 'AABBCCDDEEFF0011';
const LAMP = { mac: 'aa:bb:cc:dd:ee:ff:00:11', code: Z };

describe('the square code on a lamp', () => {
  it('gives the address with colons and the code', () => {
    expect(parseHueQr(`HUE:Z:${Z} M:${M} D:L3B A:1184`)).toEqual(LAMP);
  });

  it('takes lower case, extra spaces, extra and reordered fields', () => {
    expect(parseHueQr(`  hue:z:${Z.toLowerCase()}   m:${M.toLowerCase()}  `)).toEqual(LAMP);
    expect(parseHueQr(`HUE: X:9 M: ${M}  Z: ${Z} A:1184\n`)).toEqual(LAMP);
  });

  it('says a Matter code is one', () => {
    expect(parseHueQr('MT:Y.K9000000000000000')).toEqual({ matter: true });
  });

  it('is nothing for other codes, and for a part that is missing or the wrong length', () => {
    for (const bad of ['', 'https://example.com', `Z:${Z} M:${M}`, `HUE:Z:${Z}`, `HUE:M:${M}`,
      `HUE:Z:${Z}0 M:${M}`, `HUE:Z:${Z.slice(1)} M:${M}`, `HUE:Z:${Z} M:${M}0`, `HUE:Z:${Z} M:${M.slice(1)}G`]) {
      expect(parseHueQr(bad)).toBeNull();
    }
  });
});

describe('the reader', () => {
  const image = {} as ImageData;
  afterEach(() => { resetQrReadForTests(); vi.unstubAllGlobals(); });

  it('is not ready in a browser with no detector, and reads nothing', async () => {
    expect(await qrReaderReady()).toBe(false);
    expect(await readQr(image)).toBeNull();
  });

  it('uses the browser’s detector, a Hue code first', async () => {
    vi.stubGlobal('BarcodeDetector', class {
      static getSupportedFormats = async () => ['qr_code'];
      detect = async () => [{ rawValue: 'MT:123' }, { rawValue: `HUE:Z:${Z} M:${M}` }];
    });
    expect(await qrReaderReady()).toBe(true);
    expect(await readQr(image)).toBe(`HUE:Z:${Z} M:${M}`);
  });

  it('is not ready where the detector reads no square codes, and a failing one reads nothing', async () => {
    vi.stubGlobal('BarcodeDetector', class { static getSupportedFormats = async () => ['ean_13']; });
    expect(await qrReaderReady()).toBe(false);
    resetQrReadForTests();
    vi.stubGlobal('BarcodeDetector', class {
      static getSupportedFormats = async () => ['qr_code'];
      detect = async () => { throw new Error('no'); };
    });
    expect(await readQr(image)).toBeNull();
  });
});
