import { BadRequestException } from '@nestjs/common';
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

  beforeEach(() => {
    documentRegistryService = {
      validatePublicCode: jest.fn(),
      validatePublicDocument: jest.fn(),
    };
    publicValidationGrantService = {
      assertActiveToken: jest.fn(),
    };

    controller = new PublicDocumentRegistryController(
      documentRegistryService as DocumentRegistryService,
      publicValidationGrantService as PublicValidationGrantService,
    );
  });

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
    ).mockRejectedValue(new Error('invalid_token'));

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
});
