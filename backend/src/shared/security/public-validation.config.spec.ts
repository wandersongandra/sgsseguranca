import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { PublicAprEvidenceController } from '../../modules/aprs/public-apr-evidence.controller';
import { PublicAprVerificationController } from '../../modules/aprs/public-apr-verification.controller';
import { PublicCatsController } from '../../modules/cats/public-cats.controller';
import { PublicChecklistsController } from '../../modules/checklists/public-checklists.controller';
import { PublicDdsValidationController } from '../../modules/dds/public-dds-validation.controller';
import { PublicDocumentRegistryController } from '../../modules/document-registry/public-document-registry.controller';
import { PublicDossiersController } from '../../modules/dossiers/public-dossiers.controller';
import { PublicSignaturesController } from '../../modules/signatures/public-signatures.controller';
import { ResilientThrottlerService } from '../throttler/resilient-throttler.service';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
} from './public-validation.config';

const PUBLIC_VALIDATION_ROUTES = [
  [
    'public/documents/validate',
    PublicDocumentRegistryController.prototype,
    'validateByCode',
  ],
  [
    'public/dds/validate',
    PublicDdsValidationController.prototype,
    'validateByCode',
  ],
  ['public/aprs/verify', PublicAprVerificationController.prototype, 'verify'],
  ['public/evidence/verify', PublicAprEvidenceController.prototype, 'verify'],
  ['public/cats/validate', PublicCatsController.prototype, 'validateByCode'],
  [
    'public/checklists/validate',
    PublicChecklistsController.prototype,
    'validateByCode',
  ],
  [
    'public/dossiers/validate',
    PublicDossiersController.prototype,
    'validateByCode',
  ],
  ['public/signature/verify', PublicSignaturesController.prototype, 'verify'],
] as const;

function readThrottleMetadata(
  prototype: object,
  methodName: string,
  metadataKey: string,
): number {
  const handler: unknown = Object.getOwnPropertyDescriptor(
    prototype,
    methodName,
  )?.value;
  if (typeof handler !== 'function') {
    throw new Error(`Método ausente: ${methodName}`);
  }
  const value: unknown = Reflect.getMetadata(metadataKey, handler);
  return typeof value === 'number' ? value : Number.NaN;
}

describe('public validation rate limit config', () => {
  const originalLimit = process.env.PUBLIC_VALIDATION_THROTTLE_LIMIT;

  afterEach(() => {
    if (originalLimit === undefined) {
      delete process.env.PUBLIC_VALIDATION_THROTTLE_LIMIT;
    } else {
      process.env.PUBLIC_VALIDATION_THROTTLE_LIMIT = originalLimit;
    }
  });

  it('usa 30 req/min como padrão em getPublicValidationThrottleLimit', () => {
    delete process.env.PUBLIC_VALIDATION_THROTTLE_LIMIT;
    expect(getPublicValidationThrottleLimit()).toBe(30);
    expect(getPublicValidationThrottleTtlMs()).toBe(60_000);
  });

  it.each(PUBLIC_VALIDATION_ROUTES)(
    'aplica limite mínimo de 30 req/min em %s',
    (_route, prototype, methodName) => {
      expect(
        readThrottleMetadata(prototype, methodName, 'THROTTLER:LIMITdefault'),
      ).toBe(30);
      expect(
        readThrottleMetadata(prototype, methodName, 'THROTTLER:TTLdefault'),
      ).toBe(60_000);
    },
  );

  it('usa 30 como fallback de PUBLIC_VALIDATE no ResilientThrottlerService', async () => {
    delete process.env.PUBLIC_VALIDATION_THROTTLE_LIMIT;
    const evalMock = jest
      .fn()
      .mockResolvedValueOnce([30, 60])
      .mockResolvedValueOnce([31, 60]);
    const configService = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
    } as unknown as ConfigService;
    const service = new ResilientThrottlerService(configService, {
      getClient: () => ({ eval: evalMock }),
    } as never);

    await expect(
      service.checkLimit(
        {
          path: '/public/documents/validate',
          url: '/public/documents/validate',
        } as Request,
        'ip:127.0.0.1',
      ),
    ).resolves.toEqual({ isBlocked: false });

    await expect(
      service.checkLimit(
        {
          path: '/public/documents/validate',
          url: '/public/documents/validate',
        } as Request,
        'ip:127.0.0.1',
      ),
    ).resolves.toMatchObject({ isBlocked: true });
  });
});
