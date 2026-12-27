import qrcode from 'qrcode-generator';
import { describe, expect, it } from 'vitest';
import { qrText } from '../src/lib/qr-text';

/** A picture of a QR code, black on white with the quiet border, as a camera would hand it over. */
function picture(text: string, dot = 6) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const modules = code.getModuleCount(), border = 4, width = (modules + border * 2) * dot;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const row = Math.floor(y / dot) - border, col = Math.floor(x / dot) - border;
      if (row >= 0 && col >= 0 && row < modules && col < modules && code.isDark(row, col)) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  }
  return { width, height: width, data };
}

describe('qrText', () => {
  it('reads a lamp code of the Hue shape (made-up values)', () => {
    const text = 'HUE:Z:000102030405060708090A0B0C0D0E0F1011 M:0011223344556677 D:L3B A:1184';
    expect(qrText(picture(text))).toBe(text);
  });

  it('says nothing was read for a blank picture', () => {
    expect(qrText({ width: 120, height: 120, data: new Uint8ClampedArray(120 * 120 * 4).fill(255) })).toBeNull();
  });
});
