import { mkdir, access, writeFile, utimes } from 'fs/promises';
import { createHash } from 'node:crypto';
import * as path from 'path';
import {
  assertUploadedVideoAndHash,
  assertUploadedPdf,
  assertUploadedVideo,
  cleanupStaleTempUploads,
  cleanupUploadedTempFile,
  createGovernedVideoUploadOptions,
  GOVERNED_VIDEO_MAX_FILE_SIZE_BYTES,
  inspectUploadedFileBuffer,
  createTemporaryUploadOptions,
  readUploadedFileBuffer,
  resetTempUploadCleanupStateForTests,
  validateFileMagicBytes,
} from './file-upload.interceptor';
import { resolveSgsTempDirectory } from '../temp-directory.util';

describe('file-upload.interceptor helpers', () => {
  const tempDir = resolveSgsTempDirectory();

  it('uses disk storage and the shared governed video size limit', () => {
    const options = createGovernedVideoUploadOptions();

    expect(options.storage).toBeDefined();
    expect(options.limits).toMatchObject({ fileSize: 75 * 1024 * 1024 + 1 });
  });

  it.each([
    'unsafe/relative.pdf',
    'unsafe\\relative.pdf',
    'unsafe\nname.pdf',
    'payload.svg',
    'payload.HTML',
    '',
  ])('rejects unsafe upload name %p before the route filter', (originalname) => {
    const routeFilter = jest.fn((_req, _file, cb) => cb(null, true));
    const options = createTemporaryUploadOptions({ fileFilter: routeFilter });
    const callback = jest.fn();

    options.fileFilter?.(
      {} as Express.Request,
      { originalname, mimetype: 'application/pdf' } as Express.Multer.File,
      callback,
    );

    expect(callback).toHaveBeenCalledWith(null, false);
    expect(routeFilter).not.toHaveBeenCalled();
  });

  it('preserves the route-specific filter for a safe upload name', () => {
    const routeFilter = jest.fn((_req, _file, cb) => cb(null, true));
    const options = createTemporaryUploadOptions({ fileFilter: routeFilter });
    const callback = jest.fn();

    options.fileFilter?.(
      {} as Express.Request,
      {
        originalname: 'document.pdf',
        mimetype: 'application/pdf',
      } as Express.Multer.File,
      callback,
    );

    expect(routeFilter).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(null, true);
  });

  afterEach(() => {
    resetTempUploadCleanupStateForTests();
  });

  it('reuses the in-memory multer buffer when available', async () => {
    const buffer = Buffer.from('%PDF-1.4\nbody\n%%EOF');
    const file = {
      buffer,
      mimetype: 'application/pdf',
      originalname: 'memory.pdf',
      size: buffer.length,
    } as Express.Multer.File;

    const resolved = await readUploadedFileBuffer(file);

    expect(resolved).toBe(buffer);
  });

  it('hydrates PDF buffer from a temporary disk file and cleans it up', async () => {
    await mkdir(tempDir, { recursive: true });
    const filePath = path.join(
      tempDir,
      `jest-upload-${Date.now()}-${Math.random().toString(16).slice(2)}.pdf`,
    );
    const buffer = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
    await writeFile(filePath, buffer);

    const file = {
      path: filePath,
      mimetype: 'application/pdf',
      originalname: 'disk.pdf',
      size: buffer.length,
    } as Express.Multer.File;

    const asserted = await assertUploadedPdf(file);

    expect(asserted.buffer).toBeDefined();
    expect(asserted.buffer.equals(buffer)).toBe(true);

    await cleanupUploadedTempFile(asserted);

    await expect(access(filePath)).rejects.toThrow();
  });

  it('inspects PDF uploads after magic byte validation when inspection is provided', async () => {
    const buffer = Buffer.from('%PDF-1.4\nbody\n%%EOF');
    const file = {
      buffer,
      mimetype: 'application/pdf',
      originalname: 'inspected.pdf',
      size: buffer.length,
    } as Express.Multer.File;
    const inspection = {
      inspect: jest.fn().mockResolvedValue({ clean: true }),
    };

    await expect(assertUploadedPdf(file, undefined, inspection)).resolves.toBe(
      file,
    );

    expect(inspection.inspect).toHaveBeenCalledWith(buffer, 'inspected.pdf');
  });

  it('inspects video uploads after magic byte validation when inspection is provided', async () => {
    const buffer = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypisom', 'ascii'),
      Buffer.alloc(16),
    ]);
    const file = {
      buffer,
      mimetype: 'video/mp4',
      originalname: 'inspected.mp4',
      size: buffer.length,
    } as Express.Multer.File;
    const inspection = {
      inspect: jest.fn().mockResolvedValue({ clean: true }),
    };

    await expect(
      assertUploadedVideo(file, undefined, inspection),
    ).resolves.toBe(file);

    expect(inspection.inspect).toHaveBeenCalledWith(buffer, 'inspected.mp4');
  });

  it('does not hydrate a disk-backed video into the Multer buffer during inspection', async () => {
    await mkdir(tempDir, { recursive: true });
    const filePath = path.join(
      tempDir,
      `jest-stream-video-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`,
    );
    const video = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypisom', 'ascii'),
      Buffer.alloc(16),
    ]);
    await writeFile(filePath, video);

    const file = {
      path: filePath,
      mimetype: 'video/mp4',
      originalname: 'streamed.mp4',
      size: video.length,
    } as Express.Multer.File;
    const inspection = {
      inspect: jest.fn().mockResolvedValue({ clean: true }),
      inspectStream: jest.fn(async (stream: NodeJS.ReadableStream) => {
        for await (const _chunk of stream as AsyncIterable<Buffer>) {
          // The scanner must consume the entire stream before approving it.
        }
        return { clean: true, provider: 'clamav' };
      }),
    };

    try {
      await expect(
        assertUploadedVideo(file, undefined, inspection),
      ).resolves.toBe(file);

      expect(file.buffer === undefined).toBe(true);
      expect(inspection.inspectStream).toHaveBeenCalledTimes(1);
      expect(inspection.inspect).not.toHaveBeenCalled();
    } finally {
      await cleanupUploadedTempFile(file);
    }
  });

  it('returns the digest of the complete disk-backed stream', async () => {
    await mkdir(tempDir, { recursive: true });
    const filePath = path.join(
      tempDir,
      `jest-stream-hash-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`,
    );
    const video = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypisom', 'ascii'),
      Buffer.alloc(16),
    ]);
    await writeFile(filePath, video);

    const file = {
      path: filePath,
      mimetype: 'video/mp4',
      originalname: 'hash.mp4',
      size: video.length,
    } as Express.Multer.File;
    const inspection = {
      inspect: jest.fn(),
      inspectStream: jest.fn(async (stream: NodeJS.ReadableStream) => {
        for await (const _chunk of stream as AsyncIterable<Buffer>) {
          // The scanner consumes the same bytes used to calculate the digest.
        }
        return { clean: true, provider: 'clamav' };
      }),
    };

    try {
      await expect(
        assertUploadedVideoAndHash(file, undefined, inspection),
      ).resolves.toEqual({
        file,
        sizeBytes: video.length,
        fileHash: createHash('sha256').update(video).digest('hex'),
      });
      expect(file.buffer).toBeUndefined();
    } finally {
      await cleanupUploadedTempFile(file);
    }
  });

  it('rejects an oversized video before opening or inspecting it', async () => {
    const inspection = {
      inspect: jest.fn(),
      inspectStream: jest.fn(),
    };
    const file = {
      path: path.join(tempDir, 'file-not-opened.mp4'),
      mimetype: 'video/mp4',
      originalname: 'large.mp4',
      size: GOVERNED_VIDEO_MAX_FILE_SIZE_BYTES + 1,
    } as Express.Multer.File;

    await expect(
      assertUploadedVideoAndHash(file, undefined, inspection),
    ).rejects.toThrow('Vídeo excede tamanho máximo');
    expect(inspection.inspectStream).not.toHaveBeenCalled();
  });

  it('propagates inspection failures for generic uploaded buffers', async () => {
    const buffer = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
    const file = { originalname: 'blocked.jpg' } as Express.Multer.File;
    const error = new Error('scanner unavailable');
    const inspection = { inspect: jest.fn().mockRejectedValue(error) };

    await expect(
      inspectUploadedFileBuffer(buffer, file, inspection),
    ).rejects.toThrow('scanner unavailable');
  });

  it('recognizes webp magic bytes for safe image uploads', () => {
    const webpHeader = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x2a, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP', 'ascii'),
      Buffer.from('VP8 ', 'ascii'),
    ]);

    expect(() =>
      validateFileMagicBytes(webpHeader, ['image/webp']),
    ).not.toThrow();
  });

  it('removes stale temporary uploads and preserves fresh files', async () => {
    await mkdir(tempDir, { recursive: true });
    const staleFilePath = path.join(
      tempDir,
      `jest-stale-upload-${Date.now()}-${Math.random().toString(16).slice(2)}.pdf`,
    );
    const freshFilePath = path.join(
      tempDir,
      `jest-fresh-upload-${Date.now()}-${Math.random().toString(16).slice(2)}.pdf`,
    );
    const buffer = Buffer.from('%PDF-1.4\ncleanup-test\n%%EOF');
    const now = Date.now();
    const staleTimestamp = new Date(now - 10 * 60 * 1000);
    const freshTimestamp = new Date(now - 5 * 1000);
    const logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    await writeFile(staleFilePath, buffer);
    await writeFile(freshFilePath, buffer);
    await utimes(staleFilePath, staleTimestamp, staleTimestamp);
    await utimes(freshFilePath, freshTimestamp, freshTimestamp);

    const result = await cleanupStaleTempUploads({
      directory: tempDir,
      ttlMs: 60 * 1000,
      now,
      logger,
    });

    await expect(access(staleFilePath)).rejects.toThrow();
    await expect(access(freshFilePath)).resolves.toBeUndefined();
    expect(result.removedFiles).toBeGreaterThanOrEqual(1);
    expect(result.failedFiles).toBe(0);
    expect(logger.log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'temp_upload_cleanup_completed',
        removedFiles: result.removedFiles,
      }),
    );

    await cleanupUploadedTempFile({
      path: freshFilePath,
    } as Express.Multer.File);
  });
});
