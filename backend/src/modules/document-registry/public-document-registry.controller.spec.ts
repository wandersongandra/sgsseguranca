import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { JsonWebTokenError, TokenExpiredError } from 'jsonwebtoken';
import type { MetricsService } from '../../shared/observability/metrics.service';
import type { SecurityAuditService } from '../../shared/security/security-audit.service';
import type { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { DdsPublicValidationAuditService } from './dds-public-validation-audit.service';
import { PublicDocumentRegistryController } from './public-document-registry.controller';
import type { DocumentRegistryService } from './document-registry.service';
import type { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';

describe('PublicDocumentRegistryController', () => {
  let controller: PublicDocumentRegistryController;
  let documentRegistryService: Pick<
    DocumentRegistryService,
    'validatePublicCode' | 'validatePublicDocument'
  >;
  let publicValidationGrantService: Pick<
    PublicValidationGrantService,
    'assertActiveToken'
  >;
  let securityAudit: Pick<SecurityAuditService, 'emit' | 'bruteForceBlocked'>;
  let metricsService: Pick<
    MetricsService,
    'recordPublicValidation' | 'recordPublicValidationSuspicious'
  >;
  let forensicTrail: Pick<ForensicTrailService, 'append'>;
  let ddsPublicValidationAuditService: DdsPublicValidationAuditService;
  const previousBlockSuspiciousUa =
    process.env.PUBLIC_VALIDATION_BLOCK_SUSPICIOUS_UA;

  beforeEach(() => {
    process.env.PUBLIC_VALIDATION_BLOCK_SUSPICIOUS_UA = 'false';
    documentRegistryService = {
      validatePublicCode: jest.fn(),
      validatePublicDocument: jest.fn(),
    };
    publicValidationGrantService = {
      assertActiveToken: jest.fn(),
    };
    securityAudit = {
      emit: jest.fn(),
      bruteForceBlocked: jest.fn(),
    };
    metricsService = {
      recordPublicValidation: jest.fn(),
      recordPublicValidationSuspicious: jest.fn(),
    };
    forensicTrail = {
      append: jest.fn().mockResolvedValue({}),
    };
    ddsPublicValidationAuditService = new DdsPublicValidationAuditService(
      securityAudit as SecurityAuditService,
      metricsService as MetricsService,
      forensicTrail as ForensicTrailService,
    );

    controller = new PublicDocumentRegistryController(
      documentRegistryService as DocumentRegistryService,
      publicValidationGrantService as PublicValidationGrantService,
      ddsPublicValidationAuditService,
    );
  });

  afterEach(() => {
    if (previousBlockSuspiciousUa === undefined) {
      delete process.env.PUBLIC_VALIDATION_BLOCK_SUSPICIOUS_UA;
    } else {
      process.env.PUBLIC_VALIDATION_BLOCK_SUSPICIOUS_UA =
        previousBlockSuspiciousUa;
    }
  });

  function makeRequest(overrides?: Partial<Request>): Request {
    return {
      method: 'GET',
      url: '/public/documents/validate',
      originalUrl: '/public/documents/validate?code=DDS-2026-ABCD1234',
      ip: '127.0.0.1',
      socket: { remoteAddress: '127.0.0.1' } as Request['socket'],
      headers: {
        'user-agent': 'Mozilla/5.0',
      },
      ...overrides,
    } as Request;
  }

  it('retorna apenas o contrato enxuto { valid, document } sem IDs internos nem telemetria', async () => {
    const publicDocument = {
      type_label: 'Permissão de Trabalho (PT)',
      title: 'PT Trabalho em Altura',
      code: 'PT-2026-11-ABCD1234',
      company_name: 'Empresa Teste Ltda',
      site_name: 'Obra Centro',
      document_date: '2026-04-01T12:00:00.000Z',
      emitted_at: '2026-04-01T13:00:00.000Z',
      valid_until: '2026-04-02T18:00:00.000Z',
      status_label: 'Aprovada',
      superseded_by: null,
      cancelled: false,
      file_hash: 'a'.repeat(64),
      details: [{ label: 'Responsável', value: 'Maria Técnica' }],
      approvals: [
        {
          title: 'Aprovação',
          name: 'Eng. Carlos',
          at: '2026-04-01T12:30:00.000Z',
        },
      ],
    };
    (
      documentRegistryService.validatePublicDocument as jest.Mock
    ).mockResolvedValue({
      valid: true,
      document: publicDocument,
    });
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-1',
      code: 'PT-2026-11-ABCD1234',
      companyId: 'tenant-1',
    });

    const response = await controller.validateByCode({
      code: 'PT-2026-11-ABCD1234',
      token: 'aaa.bbb.ccc',
    });

    expect(response).toEqual({
      valid: true,
      document: publicDocument,
    });
    expect(response).not.toHaveProperty('code');
    expect(response).not.toHaveProperty('validation_security');
    expect(response).not.toHaveProperty('approval_timeline');
    expect(response).not.toHaveProperty('final_document');
    expect(documentRegistryService.validatePublicDocument).toHaveBeenCalledWith(
      {
        code: 'PT-2026-11-ABCD1234',
        companyId: 'tenant-1',
      },
    );
  });

  it('aceita o portal epi_public_validation na validação pública', async () => {
    (
      documentRegistryService.validatePublicDocument as jest.Mock
    ).mockResolvedValue({
      valid: true,
      document: {
        type_label: 'Ficha de Entrega de EPI',
        title: 'Ficha EPI',
        code: 'EPI-1111111111111111',
        company_name: 'Empresa Teste Ltda',
        site_name: null,
        document_date: '2026-04-01T12:00:00.000Z',
        emitted_at: '2026-04-01T12:00:00.000Z',
        valid_until: null,
        status_label: 'Entregue',
        superseded_by: null,
        cancelled: false,
        file_hash: 'b'.repeat(64),
      },
    });
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-epi-1',
      code: 'EPI-1111111111111111',
      companyId: 'tenant-1',
    });

    await expect(
      controller.validateByCode({
        code: 'EPI-1111111111111111',
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toMatchObject({
      valid: true,
      document: {
        code: 'EPI-1111111111111111',
      },
    });

    expect(publicValidationGrantService.assertActiveToken).toHaveBeenCalledWith(
      'aaa.bbb.ccc',
      'EPI-1111111111111111',
      expect.arrayContaining(['epi_public_validation']),
    );
  });

  it('aceita o portal apr_public_validation na validação pública', async () => {
    (
      documentRegistryService.validatePublicDocument as jest.Mock
    ).mockResolvedValue({
      valid: true,
      document: {
        type_label: 'APR — Análise Preliminar de Riscos',
        title: 'APR Altura',
        code: 'APR-2026-ABCD1234',
        company_name: 'Empresa Teste Ltda',
        site_name: 'Obra Sul',
        document_date: '2026-04-01T12:00:00.000Z',
        emitted_at: '2026-04-01T12:30:00.000Z',
        valid_until: '2026-04-10T23:59:59.000-03:00',
        status_label: 'Aprovada',
        superseded_by: null,
        cancelled: false,
        file_hash: 'c'.repeat(64),
      },
    });
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-apr-1',
      code: 'APR-2026-ABCD1234',
      companyId: 'tenant-1',
    });

    await expect(
      controller.validateByCode({
        code: 'APR-2026-ABCD1234',
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toMatchObject({
      valid: true,
      document: {
        code: 'APR-2026-ABCD1234',
      },
    });

    expect(publicValidationGrantService.assertActiveToken).toHaveBeenCalledWith(
      'aaa.bbb.ccc',
      'APR-2026-ABCD1234',
      expect.arrayContaining(['apr_public_validation']),
    );
  });

  it('rejeita chamada sem código', async () => {
    await expect(
      controller.validateByCode({ code: '   ', token: 'token' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('retorna inválido quando o grant/token é rejeitado sem expor código ou telemetria', async () => {
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockRejectedValue(
      new ForbiddenException('Token de validação inválido ou expirado.'),
    );

    await expect(
      controller.validateByCode({
        code: 'PT-2026-11-ABCD1234',
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toEqual({
      valid: false,
      message: 'Código inválido ou expirado.',
    });
    expect(forensicTrail.append).not.toHaveBeenCalled();
  });

  it('retorna inválido para JWT expirado ou adulterado sem disparar 503', async () => {
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockRejectedValueOnce(new TokenExpiredError('jwt expired', new Date()));

    await expect(
      controller.validateByCode({
        code: 'PT-2026-11-ABCD1234',
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toEqual({
      valid: false,
      message: 'Código inválido ou expirado.',
    });

    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockRejectedValueOnce(new JsonWebTokenError('invalid signature'));

    await expect(
      controller.validateByCode({
        code: 'PT-2026-11-ABCD1234',
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toEqual({
      valid: false,
      message: 'Código inválido ou expirado.',
    });
  });

  it('responde 503 quando o kill switch de validação pública está ativo', async () => {
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockRejectedValue(
      new ForbiddenException('Validação pública temporariamente desabilitada.'),
    );

    await expect(
      controller.validateByCode(
        {
          code: 'DDS-2026-ABCD1234',
          token: 'aaa.bbb.ccc',
        },
        makeRequest(),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(forensicTrail.append).not.toHaveBeenCalled();
  });

  it('responde 503 quando ocorre erro de banco ao validar token ou documento', async () => {
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

    await expect(
      controller.validateByCode(
        {
          code: 'PT-2026-11-ABCD1234',
          token: 'aaa.bbb.ccc',
        },
        makeRequest(),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValueOnce({
      jti: 'grant-1',
      code: 'DDS-2026-ABCD1234',
      companyId: 'tenant-1',
      portal: 'dds_public_validation',
    });
    (
      documentRegistryService.validatePublicDocument as jest.Mock
    ).mockRejectedValueOnce(new Error('QueryFailedError: connection reset'));

    await expect(
      controller.validateByCode(
        {
          code: 'DDS-2026-ABCD1234',
          token: 'aaa.bbb.ccc',
        },
        makeRequest(),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(forensicTrail.append).not.toHaveBeenCalled();
  });

  it('registra trilha forense, métricas e sinais de auditoria quando DDS válido é consultado via /public/documents/validate', async () => {
    const publicDocument = {
      type_label: 'DDS — Diálogo Diário de Segurança',
      title: 'DDS Trabalho em Altura',
      code: 'DDS-2026-ABCD1234',
      company_name: 'Empresa Teste Ltda',
      site_name: 'Obra Centro',
      document_date: '2026-04-01T12:00:00.000Z',
      emitted_at: '2026-04-01T13:00:00.000Z',
      valid_until: null,
      status_label: 'Auditado',
      superseded_by: null,
      cancelled: false,
      file_hash: 'e'.repeat(64),
    };
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-dds-1',
      code: 'DDS-2026-ABCD1234',
      companyId: 'tenant-1',
      portal: 'dds_public_validation',
    });
    (
      documentRegistryService.validatePublicDocument as jest.Mock
    ).mockResolvedValue({
      valid: true,
      document: publicDocument,
    });

    const response = await controller.validateByCode(
      {
        code: 'DDS-2026-ABCD1234',
        token: 'aaa.bbb.ccc',
      },
      makeRequest(),
    );

    expect(response).toEqual({
      valid: true,
      document: publicDocument,
    });
    expect(metricsService.recordPublicValidation).toHaveBeenCalledWith(
      'tenant-1',
      'dds',
      'success',
    );
    expect(forensicTrail.append).toHaveBeenCalledTimes(1);
    const [successEvent] = (forensicTrail.append as jest.Mock).mock
      .calls[0] as [
      {
        eventType: string;
        module: string;
        entityId: string;
        companyId: string | null;
        ip: string | null;
        userAgent: string | null;
        metadata: Record<string, unknown>;
      },
    ];
    expect(successEvent).toMatchObject({
      eventType: 'PUBLIC_VALIDATION_ATTEMPT',
      module: 'dds_public_validation',
      entityId: 'DDS-2026-ABCD1234',
      companyId: 'tenant-1',
      ip: '127.0.0.1',
      userAgent: 'Mozilla/5.0',
      metadata: {
        document_ref: 'DDS-2026-ABCD1234',
        outcome: 'success',
        blocked: false,
        token_protected: true,
        source: 'public_documents_validate',
      },
    });
  });

  it('registra trilha forense e métricas de token inválido para DDS em /public/documents/validate', async () => {
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockRejectedValue(
      new ForbiddenException('Token de validação inválido ou expirado.'),
    );

    const response = await controller.validateByCode(
      {
        code: 'DDS-2026-ABCD1234',
        token: 'aaa.bbb.ccc',
      },
      makeRequest({ headers: { 'user-agent': 'PostmanRuntime/7.0' } }),
    );

    expect(response).toEqual({
      valid: false,
      message: 'Código inválido ou expirado.',
    });
    expect(metricsService.recordPublicValidation).toHaveBeenCalledWith(
      null,
      'dds',
      'invalid_token',
    );
    expect(
      metricsService.recordPublicValidationSuspicious,
    ).toHaveBeenCalledWith('dds', 'bot_user_agent', null);
    expect(
      metricsService.recordPublicValidationSuspicious,
    ).toHaveBeenCalledWith('dds', 'invalid_token', null);
    expect(securityAudit.emit).toHaveBeenCalled();
    expect(forensicTrail.append).toHaveBeenCalledTimes(1);
    const [invalidEvent] = (forensicTrail.append as jest.Mock).mock
      .calls[0] as [
      {
        eventType: string;
        module: string;
        entityId: string;
        metadata: {
          outcome: string;
          suspicious: boolean;
          reasons: string[];
          source: string;
        };
      },
    ];
    expect(invalidEvent).toMatchObject({
      eventType: 'PUBLIC_VALIDATION_ATTEMPT',
      module: 'dds_public_validation',
      entityId: 'DDS-2026-ABCD1234',
      metadata: {
        outcome: 'invalid_token',
        suspicious: true,
        source: 'public_documents_validate',
      },
    });
    expect(invalidEvent.metadata.reasons).toContain('bot_user_agent');
    expect(invalidEvent.metadata.reasons).toContain('invalid_token');
  });

  it('bloqueia bot suspeito de DDS em /public/documents/validate quando bloqueio está habilitado', async () => {
    process.env.PUBLIC_VALIDATION_BLOCK_SUSPICIOUS_UA = 'true';

    const response = await controller.validateByCode(
      {
        code: 'DDS-2026-ABCD1234',
        token: 'aaa.bbb.ccc',
      },
      makeRequest({ headers: { 'user-agent': 'curl/7.0' } }),
    );

    expect(response).toEqual({
      valid: false,
      message: 'Validação indisponível para esta origem.',
    });
    expect(
      publicValidationGrantService.assertActiveToken,
    ).not.toHaveBeenCalled();
    expect(securityAudit.bruteForceBlocked).toHaveBeenCalled();
    expect(forensicTrail.append).toHaveBeenCalledTimes(1);
    const [blockedEvent] = (forensicTrail.append as jest.Mock).mock
      .calls[0] as [
      {
        eventType: string;
        metadata: Record<string, unknown>;
      },
    ];
    expect(blockedEvent).toMatchObject({
      eventType: 'PUBLIC_VALIDATION_ATTEMPT',
      metadata: {
        outcome: 'blocked',
        blocked: true,
        source: 'public_documents_validate',
      },
    });
  });

  it('rejeita token malformado antes de consultar grant', async () => {
    await expect(
      controller.validateByCode({
        code: 'PT-2026-11-ABCD1234',
        token: 'token-bruto',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(
      publicValidationGrantService.assertActiveToken,
    ).not.toHaveBeenCalled();
  });

  it('aceita token curto de 43 caracteres sem pontos', async () => {
    const shortToken = Buffer.from(
      '11111111111141118111111111111111abcdef0123456789abcdef0123456789',
      'hex',
    ).toString('base64url');
    (
      documentRegistryService.validatePublicDocument as jest.Mock
    ).mockResolvedValue({
      valid: true,
      document: {
        type_label: 'Permissão de Trabalho (PT)',
        title: 'PT Altura',
        code: 'PT-2026-11-ABCD1234',
        company_name: 'Empresa Teste',
        site_name: null,
        document_date: '2026-04-01T12:00:00.000Z',
        emitted_at: '2026-04-01T12:00:00.000Z',
        valid_until: '2026-04-02T12:00:00.000Z',
        status_label: 'Aprovada',
        superseded_by: null,
        cancelled: false,
        file_hash: 'd'.repeat(64),
      },
    });
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-1',
      code: 'PT-2026-11-ABCD1234',
      companyId: 'tenant-1',
    });

    await expect(
      controller.validateByCode({
        code: 'PT-2026-11-ABCD1234',
        token: shortToken,
      }),
    ).resolves.toMatchObject({
      valid: true,
      document: {
        code: 'PT-2026-11-ABCD1234',
      },
    });
  });

  it('retorna type_label de PET e detalhes NR-33 quando o documento validado é uma PET', async () => {
    const shortToken = Buffer.from(
      '11111111111141118111111111111111abcdef0123456789abcdef0123456790',
      'hex',
    ).toString('base64url');
    (
      documentRegistryService.validatePublicDocument as jest.Mock
    ).mockResolvedValue({
      valid: true,
      document: {
        type_label: 'Permissão de Entrada e Trabalho (PET)',
        title: 'Entrada em Tanque TQ-01',
        code: 'PT-2026-099',
        company_name: 'Empresa Teste',
        site_name: 'Unidade Norte',
        document_date: '2026-04-01T08:00:00.000Z',
        emitted_at: '2026-04-01T18:00:00.000Z',
        valid_until: '2026-04-01T16:00:00.000Z',
        status_label: 'Encerrada',
        superseded_by: null,
        cancelled: false,
        file_hash: 'e'.repeat(64),
        details: [
          { label: 'Espaço confinado', value: 'Tanque TQ-01' },
          { label: 'Objetivo da entrada', value: 'Limpeza técnica' },
          { label: 'Motivo do encerramento', value: 'Atividades concluídas' },
        ],
      },
    });
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-pet-1',
      code: 'PT-2026-099',
      companyId: 'tenant-1',
    });

    const petValidation = await controller.validateByCode({
      code: 'PT-2026-099',
      token: shortToken,
    });
    expect(petValidation).toMatchObject({
      valid: true,
      document: {
        type_label: 'Permissão de Entrada e Trabalho (PET)',
        status_label: 'Encerrada',
      },
    });
    if ('document' in petValidation && petValidation.document) {
      expect(petValidation.document.details).toEqual(
        expect.arrayContaining([
          { label: 'Espaço confinado', value: 'Tanque TQ-01' },
          { label: 'Objetivo da entrada', value: 'Limpeza técnica' },
          { label: 'Motivo do encerramento', value: 'Atividades concluídas' },
        ]),
      );
    } else {
      throw new Error('Esperado documento válido na validação da PET');
    }
  });
});
