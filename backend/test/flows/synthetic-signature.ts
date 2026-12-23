import { deflateSync } from 'node:zlib';

const WIDTH = 400;
const HEIGHT = 80;
const STROKE = [20, 43, 68, 255] as const;

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;

  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));

  return Buffer.concat([length, typeBuffer, data, checksum]);
}

function drawSegment(
  pixels: Buffer,
  start: readonly [number, number],
  end: readonly [number, number],
): void {
  let [x, y] = start;
  const [endX, endY] = end;
  const deltaX = Math.abs(endX - x);
  const stepX = x < endX ? 1 : -1;
  const deltaY = -Math.abs(endY - y);
  const stepY = y < endY ? 1 : -1;
  let error = deltaX + deltaY;

  while (true) {
    for (let offsetY = -2; offsetY <= 2; offsetY += 1) {
      for (let offsetX = -2; offsetX <= 2; offsetX += 1) {
        if (offsetX * offsetX + offsetY * offsetY > 5) continue;

        const pixelX = x + offsetX;
        const pixelY = y + offsetY;
        if (pixelX < 0 || pixelX >= WIDTH || pixelY < 0 || pixelY >= HEIGHT) {
          continue;
        }

        const offset = (pixelY * WIDTH + pixelX) * 4;
        pixels.set(STROKE, offset);
      }
    }

    if (x === endX && y === endY) break;

    const doubledError = 2 * error;
    if (doubledError >= deltaY) {
      error += deltaY;
      x += stepX;
    }
    if (doubledError <= deltaX) {
      error += deltaX;
      y += stepY;
    }
  }
}

function createSignaturePng(): Buffer {
  const pixels = Buffer.alloc(WIDTH * HEIGHT * 4);
  const strokes: readonly (readonly [number, number])[] = [
    [20, 56],
    [40, 28],
    [58, 56],
    [76, 40],
    [96, 52],
    [116, 24],
    [136, 56],
    [156, 42],
    [176, 48],
    [198, 28],
    [220, 54],
    [242, 44],
    [264, 46],
    [288, 22],
    [310, 50],
    [332, 36],
    [354, 44],
    [378, 24],
  ];

  for (let index = 1; index < strokes.length; index += 1) {
    drawSegment(pixels, strokes[index - 1], strokes[index]);
  }

  const scanlines = Buffer.alloc((WIDTH * 4 + 1) * HEIGHT);
  for (let row = 0; row < HEIGHT; row += 1) {
    const targetOffset = row * (WIDTH * 4 + 1);
    pixels.copy(
      scanlines,
      targetOffset + 1,
      row * WIDTH * 4,
      (row + 1) * WIDTH * 4,
    );
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 6;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export const SYNTHETIC_SIGNATURE_PNG = createSignaturePng();
export const SYNTHETIC_SIGNATURE_DATA_URL = `data:image/png;base64,${SYNTHETIC_SIGNATURE_PNG.toString('base64')}`;
