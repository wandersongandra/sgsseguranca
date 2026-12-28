import { BadRequestException } from '@nestjs/common';
import { PublicDocumentRegistryController } from './public-document-registry.controller';
import type { DocumentRegistryService } from './document-registry.service';
import type { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';

describe('PublicDocumentRegistryController', () => {
  let controller: PublicDocumentRegistryController;
  let documentRegistryService: Pick<
    DocumentRegistryService,
    'validatePublicCode'
  >;
  let publicValidationGrantService: Pick<
    PublicValidationGrantService,
    'assertActiveToken'
  >;

  beforeEach(() => {
    documentRegistryService = {
      validatePublicCode: jest.fn(),
    };
    publicValidationGrantService = {
      assertActiveToken: jest.fn(),
    };

    controller = new PublicDocumentRegistryController(
      documentRegistryService as DocumentRegistryService,
      publicValidationGrantService as PublicValidationGrantService,
    );
  });

  it('retorna o payload público do documento governado', async () => {
    (documentRegistryService.validatePublicCode as jest.Mock).mockResolvedValue(
      {
        valid: true,
        code: 'PT-2026-11-ABCD1234',
      },
    );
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
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toEqual({
      valid: true,
      code: 'PT-2026-11-ABCD1234',
    });
  });

  it('aceita o portal epi_public_validation na validação pública', async () => {
    (documentRegistryService.validatePublicCode as jest.Mock).mockResolvedValue(
      {
        valid: true,
        code: 'EPI-1111111111111111',
      },
    );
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
    ).resolves.toEqual({
      valid: true,
      code: 'EPI-1111111111111111',
    });

    expect(publicValidationGrantService.assertActiveToken).toHaveBeenCalledWith(
      'aaa.bbb.ccc',
      'EPI-1111111111111111',
      expect.arrayContaining(['epi_public_validation']),
    );
  });

  it('aceita o portal apr_public_validation na validação pública', async () => {
    (documentRegistryService.validatePublicCode as jest.Mock).mockResolvedValue(
      {
        valid: true,
        code: 'APR-2026-ABCD1234',
      },
    );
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
    ).resolves.toEqual({
      valid: true,
      code: 'APR-2026-ABCD1234',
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

  it('retorna inválido quando o grant/token é rejeitado', async () => {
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
      code: 'PT-2026-11-ABCD1234',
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
    (documentRegistryService.validatePublicCode as jest.Mock).mockResolvedValue(
      {
        valid: true,
        code: 'PT-2026-11-ABCD1234',
      },
    );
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
    ).resolves.toEqual({
      valid: true,
      code: 'PT-2026-11-ABCD1234',
    });
  });
});
