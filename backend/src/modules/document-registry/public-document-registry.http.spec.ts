import {
  ForbiddenException,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
} from '../../shared/security/public-validation.config';
import { MetricsService } from '../../shared/observability/metrics.service';
import { SecurityAuditService } from '../../shared/security/security-audit.service';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { DdsPublicValidationAuditService } from './dds-public-validation-audit.service';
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
  const securityAudit = {
    emit: jest.fn(),
    bruteForceBlocked: jest.fn(),
  };
  const metricsService = {
    recordPublicValidation: jest.fn(),
    recordPublicValidationSuspicious: jest.fn(),
  };
  const forensicTrail = {
    append: jest.fn().mockResolvedValue({}),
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
        { provide: SecurityAuditService, useValue: securityAudit },
        { provide: MetricsService, useValue: metricsService },
        { provide: ForensicTrailService, useValue: forensicTrail },
        DdsPublicValidationAuditService,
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

describe('PublicDocumentRegistryController (http DDS audit & 503)', () => {
  let app: INestApplication;
  const documentRegistryService = {
    validatePublicDocument: jest.fn(),
  };
  const publicValidationGrantService = {
    assertActiveToken: jest.fn(),
  };
  const securityAudit = {
    emit: jest.fn(),
    bruteForceBlocked: jest.fn(),
  };
  const metricsService = {
    recordPublicValidation: jest.fn(),
    recordPublicValidationSuspicious: jest.fn(),
  };
  const forensicTrail = {
    append: jest.fn().mockResolvedValue({}),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PublicDocumentRegistryController],
      providers: [
        { provide: DocumentRegistryService, useValue: documentRegistryService },
        {
          provide: PublicValidationGrantService,
          useValue: publicValidationGrantService,
        },
        { provide: SecurityAuditService, useValue: securityAudit },
        { provide: MetricsService, useValue: metricsService },
        { provide: ForensicTrailService, useValue: forensicTrail },
        DdsPublicValidationAuditService,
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
      (_token: string, code: string) =>
        Promise.resolve({
          jti: `jti-${code}`,
          code,
          companyId: 'company-1',
          portal: code.startsWith('DDS-')
            ? 'dds_public_validation'
            : 'document_public_validation',
        }),
    );
    documentRegistryService.validatePublicDocument.mockImplementation(
      ({ code }: { code: string }) =>
        Promise.resolve({
          valid: true,
          document: {
            type_label: code.startsWith('DDS-')
              ? 'DDS — Diálogo Diário de Segurança'
              : 'Permissão de Trabalho (PT)',
            title: `Documento ${code}`,
            code,
            company_name: 'Empresa Teste',
            site_name: 'Obra Norte',
            document_date: '2026-04-01T12:00:00.000Z',
            emitted_at: '2026-04-01T13:00:00.000Z',
            valid_until: null,
            status_label: 'Auditado',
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

  it('grava trilha forense de DDS via HTTP sem expor telemetria no payload e retorna 503 para erro de banco ou kill switch', async () => {
    const httpServer = app.getHttpServer() as Parameters<typeof request>[0];
    const token = Buffer.from(
      '11111111111141118111111111111111abcdef0123456789abcdef0123456789',
      'hex',
    ).toString('base64url');

    const ddsResponse = await request(httpServer)
      .get('/public/documents/validate')
      .set('User-Agent', 'Mozilla/5.0')
      .query({ code: 'DDS-2026-HTTP01', token })
      .expect(200);

    expect(ddsResponse.body).toMatchObject({
      valid: true,
      document: { code: 'DDS-2026-HTTP01' },
    });
    expect(ddsResponse.body).not.toHaveProperty('validation_security');
    expect(forensicTrail.append).toHaveBeenCalledTimes(1);
    const [httpForensicEvent] = forensicTrail.append.mock.calls[0] as [
      {
        eventType: string;
        entityId: string;
        metadata: Record<string, unknown>;
      },
    ];
    expect(httpForensicEvent).toMatchObject({
      eventType: 'PUBLIC_VALIDATION_ATTEMPT',
      entityId: 'DDS-2026-HTTP01',
      metadata: {
        source: 'public_documents_validate',
        outcome: 'success',
      },
    });

    publicValidationGrantService.assertActiveToken.mockRejectedValueOnce(
      new ForbiddenException('Validação pública temporariamente desabilitada.'),
    );
    await request(httpServer)
      .get('/public/documents/validate')
      .query({ code: 'DDS-2026-HTTP01', token })
      .expect(503);

    documentRegistryService.validatePublicDocument.mockRejectedValueOnce(
      new Error('database unavailable'),
    );
    await request(httpServer)
      .get('/public/documents/validate')
      .query({ code: 'PT-2026-HTTP01', token })
      .expect(503);
  });
});
