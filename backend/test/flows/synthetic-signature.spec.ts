import { inflateSync } from 'node:zlib';
import {
  SYNTHETIC_SIGNATURE_DATA_URL,
  SYNTHETIC_SIGNATURE_PNG,
} from './synthetic-signature';

describe('synthetic signature fixture', () => {
  it('is a transparent PNG with a visible fictional stroke', () => {
    expect(SYNTHETIC_SIGNATURE_DATA_URL).toMatch(/^data:image\/png;base64,/);
    expect(SYNTHETIC_SIGNATURE_PNG.subarray(0, 8)).toEqual(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    );
    expect(SYNTHETIC_SIGNATURE_PNG.readUInt32BE(16)).toBe(320);
    expect(SYNTHETIC_SIGNATURE_PNG.readUInt32BE(20)).toBe(120);

    let offset = 8;
    let imageData = Buffer.alloc(0);
    while (offset < SYNTHETIC_SIGNATURE_PNG.length) {
      const length = SYNTHETIC_SIGNATURE_PNG.readUInt32BE(offset);
      const type = SYNTHETIC_SIGNATURE_PNG.toString(
        'ascii',
        offset + 4,
        offset + 8,
      );
      if (type === 'IDAT') {
        imageData = Buffer.concat([
          imageData,
          SYNTHETIC_SIGNATURE_PNG.subarray(offset + 8, offset + 8 + length),
        ]);
      }
      offset += length + 12;
    }

    const scanlines = inflateSync(imageData);
    let transparentPixels = 0;
    let opaquePixels = 0;
    for (let row = 0; row < 120; row += 1) {
      const rowOffset = row * (320 * 4 + 1);
      expect(scanlines[rowOffset]).toBe(0);
      for (let column = 0; column < 320; column += 1) {
        const alpha = scanlines[rowOffset + 1 + column * 4 + 3];
        if (alpha === 0) transparentPixels += 1;
        if (alpha === 255) opaquePixels += 1;
      }
    }

    expect(transparentPixels).toBeGreaterThan(0);
    expect(opaquePixels).toBeGreaterThan(0);
  });
});
