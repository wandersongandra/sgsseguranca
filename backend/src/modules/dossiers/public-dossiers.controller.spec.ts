import { BadRequestException } from '@nestjs/common';
import { PublicDossiersController } from './public-dossiers.controller';
import type { DossiersService } from './dossiers.service';
import type { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';

describe('PublicDossiersController', () => {
  let controller: PublicDossiersController;
  let dossiersService: Pick<DossiersService, 'validateByCode'>;
  let publicValidationGrantService: Pick<
    PublicValidationGrantService,
    'assertActiveToken'
  >;

  beforeEach(() => {
    dossiersService = {
      validateByCode: jest.fn(),
    };
    publicValidationGrantService = {
      assertActiveToken: jest.fn(),
    };

    controller = new PublicDossiersController(
      dossiersService as DossiersService,
      publicValidationGrantService as PublicValidationGrantService,
    );
  });

  it('valida dossie com grant/token ativo no contrato público', async () => {
    (dossiersService.validateByCode as jest.Mock).mockResolvedValue({
      valid: true,
      code: 'DOS-EMP-ABCDEF12',
    });
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-1',
      code: 'DOS-EMP-ABCDEF12',
      companyId: 'tenant-1',
    });

    await expect(
      controller.validateByCode({
        code: 'DOS-EMP-ABCDEF12',
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toEqual({
      valid: true,
      code: 'DOS-EMP-ABCDEF12',
    });
  });

  it('retorna inválido quando o grant/token é rejeitado', async () => {
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockRejectedValue(new Error('invalid_token'));

    await expect(
      controller.validateByCode({
        code: 'DOS-EMP-ABCDEF12',
        token: 'aaa.bbb.ccc',
      }),
    ).resolves.toEqual({
      valid: false,
      code: 'DOS-EMP-ABCDEF12',
      message: 'Código inválido ou expirado.',
    });
  });

  it('rejeita chamada sem codigo', async () => {
    await expect(
      controller.validateByCode({ code: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejeita token malformado antes de consultar grant', async () => {
    await expect(
      controller.validateByCode({
        code: 'DOS-EMP-ABCDEF12',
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
    (dossiersService.validateByCode as jest.Mock).mockResolvedValue({
      valid: true,
      code: 'DOS-EMP-ABCDEF12',
    });
    (
      publicValidationGrantService.assertActiveToken as jest.Mock
    ).mockResolvedValue({
      jti: 'grant-1',
      code: 'DOS-EMP-ABCDEF12',
      companyId: 'tenant-1',
    });

    await expect(
      controller.validateByCode({
        code: 'DOS-EMP-ABCDEF12',
        token: shortToken,
      }),
    ).resolves.toEqual({
      valid: true,
      code: 'DOS-EMP-ABCDEF12',
    });
    expect(publicValidationGrantService.assertActiveToken).toHaveBeenCalledWith(
      shortToken,
      'DOS-EMP-ABCDEF12',
      'dossier_public_validation',
    );
  });
});
