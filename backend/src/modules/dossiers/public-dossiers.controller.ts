import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../shared/decorators/public.decorator';
import { TenantOptional } from '../../shared/decorators/tenant-optional.decorator';
import { PublicValidationQueryDto } from '../../shared/dto/public-validation-query.dto';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { assertValidPublicValidationToken } from '../../shared/security/signed-token.util';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
} from '../../shared/security/public-validation.config';
import { DossiersService } from './dossiers.service';

@Controller('public/dossiers')
export class PublicDossiersController {
  constructor(
    private readonly dossiersService: DossiersService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
  ) {}

  @Get('validate')
  @Public()
  @TenantOptional()
  @Throttle({
    default: {
      limit: getPublicValidationThrottleLimit(),
      ttl: getPublicValidationThrottleTtlMs(),
    },
  })
  async validateByCode(@Query() query: PublicValidationQueryDto) {
    const { code, token } = query;
    if (!code?.trim()) {
      throw new BadRequestException(
        'Código do dossiê é obrigatório para validação.',
      );
    }

    const normalizedCode = code.trim().toUpperCase();
    if (!token || !token.trim()) {
      throw new BadRequestException('Token de validação ausente.');
    }
    const normalizedToken = assertValidPublicValidationToken(
      token,
      'Token de validação inválido.',
    );

    try {
      const payload = await this.publicValidationGrantService.assertActiveToken(
        normalizedToken,
        normalizedCode,
        'dossier_public_validation',
      );

      return this.dossiersService.validateByCode(
        normalizedCode,
        payload.companyId,
      );
    } catch {
      return {
        valid: false,
        code: normalizedCode,
        message: 'Código inválido ou expirado.',
      };
    }
  }
}
