import { INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
} from '../../shared/security/public-validation.config';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { DocumentRegistryService } from './document-registry.service';
import { PublicDocumentRegistryController } from './public-document-registry.controller';

describe('PublicDocumentRegistryController (http rate limit & contract)', () => {
  let app: INestApplication;
  const documentRegistryService = {
    validatePublicDocument: jest.fn(),
  };
  const publicValidationGrantService = {
    assertActiveToken: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([
          {
            ttl: getPublicValidationThrottleTtlMs(),
            limit: getPublicValidationThrottleLimit(),
          },
        ]),
      ],
      controllers: [PublicDocumentRegistryController],
      providers: [
        { provide: DocumentRegistryService, useValue: documentRegistryService },
        {
          provide: PublicValidationGrantService,
          useValue: publicValidationGrantService,
        },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    publicValidationGrantService.assertActiveToken.mockImplementation(
      (token: string, code: string) =>
        Promise.resolve({
          jti: `jti-${code}`,
          code,
          companyId: 'company-1',
          token,
        }),
    );
    documentRegistryService.validatePublicDocument.mockImplementation(
      ({ code }: { code: string }) =>
        Promise.resolve({
          valid: true,
          document: {
            type_label: code.startsWith('PT-')
              ? 'Permissão de Trabalho (PT)'
              : 'APR — Análise Preliminar de Riscos',
            title: `Documento ${code}`,
            code,
            company_name: 'Empresa Teste',
            site_name: 'Obra Norte',
            document_date: '2026-04-01T12:00:00.000Z',
            emitted_at: '2026-04-01T13:00:00.000Z',
            valid_until: null,
            status_label: 'Aprovada',
            superseded_by: null,
            cancelled: false,
            file_hash: 'a'.repeat(64),
          },
        }),
    );
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('permite validar dois documentos distintos no mesmo minuto e bloqueia apenas após 30 consultas', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const token = Buffer.from(
      '11111111111141118111111111111111abcdef0123456789abcdef0123456789',
      'hex',
    ).toString('base64url');

    for (let i = 0; i < 15; i += 1) {
      const pt = await request(httpServer)
        .get('/public/documents/validate')
        .query({ code: 'PT-2026-014', token })
        .expect(200);
      expect(pt.body).toMatchObject({
        valid: true,
        document: { code: 'PT-2026-014' },
      });

      const apr = await request(httpServer)
        .get('/public/documents/validate')
        .query({ code: 'APR-2026-014', token })
        .expect(200);
      expect(apr.body).toMatchObject({
        valid: true,
        document: { code: 'APR-2026-014' },
      });
    }

    await request(httpServer)
      .get('/public/documents/validate')
      .query({ code: 'PT-2026-014', token })
      .expect(429);
  });
});
