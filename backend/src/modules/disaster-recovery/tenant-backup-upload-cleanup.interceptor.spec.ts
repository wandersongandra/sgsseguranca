import 'reflect-metadata';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { mkdirSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { resolveSgsTempDirectory } from '../../shared/temp-directory.util';
import { cleanupStaleTempUploads } from '../../shared/interceptors/file-upload.interceptor';
import { TenantBackupUploadCleanupInterceptor } from './tenant-backup-upload-cleanup.interceptor';

describe('TenantBackupUploadCleanupInterceptor', () => {
  const uploadDirectory = path.resolve(
    resolveSgsTempDirectory(),
    'tenant-backups',
  );

  async function createUploadedFile() {
    mkdirSync(uploadDirectory, { recursive: true });
    const filePath = path.join(uploadDirectory, `${randomUUID()}.json.gz`);
    await fs.writeFile(filePath, 'synthetic test file');
    return { filePath, file: { path: filePath } as Express.Multer.File };
  }

  function createContext(file: Express.Multer.File): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => ({ file }) }),
    } as unknown as ExecutionContext;
  }

  it('removes the uploaded file after a successful handler', async () => {
    const { filePath, file } = await createUploadedFile();
    const interceptor = new TenantBackupUploadCleanupInterceptor();
    const next: CallHandler = { handle: () => of({ accepted: true }) };

    try {
      await expect(
        lastValueFrom(interceptor.intercept(createContext(file), next)),
      ).resolves.toEqual({ accepted: true });
      await expect(fs.access(filePath)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      await fs.unlink(filePath).catch(() => undefined);
    }
  });

  it('removes the uploaded file when a downstream pipe or handler rejects', async () => {
    const { filePath, file } = await createUploadedFile();
    const interceptor = new TenantBackupUploadCleanupInterceptor();
    const next: CallHandler = {
      handle: () => throwError(() => new Error('invalid restore request')),
    };

    try {
      await expect(
        lastValueFrom(interceptor.intercept(createContext(file), next)),
      ).rejects.toThrow('invalid restore request');
      await expect(fs.access(filePath)).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      await fs.unlink(filePath).catch(() => undefined);
    }
  });

  it('creates and scans the dedicated stale-upload directory safely', async () => {
    const relativeDirectory = path.join('tenant-backups', randomUUID());
    const directoryPath = path.resolve(
      resolveSgsTempDirectory(),
      relativeDirectory,
    );

    try {
      const result = await cleanupStaleTempUploads({
        directory: relativeDirectory,
      });

      expect(result.scannedFiles).toBe(0);
    } finally {
      await fs.rmdir(directoryPath).catch(() => undefined);
    }
  });
});
