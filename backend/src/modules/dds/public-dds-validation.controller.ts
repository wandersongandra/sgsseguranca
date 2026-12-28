import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../shared/decorators/public.decorator';
import { TenantOptional } from '../../shared/decorators/tenant-optional.decorator';
import { PublicValidationQueryDto } from '../../shared/dto/public-validation-query.dto';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { assertValidPublicValidationToken } from '../../shared/security/signed-token.util';
import { TenantService } from '../../shared/tenant/tenant.service';
import { DdsPublicValidationAuditService } from '../document-registry/dds-public-validation-audit.service';
import { DocumentRegistryService } from '../document-registry/document-registry.service';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
} from '../../shared/security/public-validation.config';

@Controller('public/dds')
export class PublicDdsValidationController {
  constructor(
    private readonly documentRegistryService: DocumentRegistryService,
    private readonly ddsPublicValidationAuditService: DdsPublicValidationAuditService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
    private readonly tenantService: TenantService,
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
  async validateByCode(
    @Query() query: PublicValidationQueryDto,
    @Req() req: Request,
  ) {
    const { code, token } = query;
    if (!code || !code.trim()) {
      this.ddsPublicValidationAuditService.recordInvalidCodeMetric();
      throw new BadRequestException('Código ausente.');
    }

    const normalizedCode = code.trim().toUpperCase();
    const auditContext = this.ddsPublicValidationAuditService.inspectRequest(
      req,
      token,
    );
    let resolvedCompanyId: string | null = null;

    if (auditContext.shouldBlockBot) {
      await this.ddsPublicValidationAuditService.recordBlockedBot({
        code: normalizedCode,
        companyId: resolvedCompanyId,
        suspiciousReasons: auditContext.suspiciousReasons,
        tokenProtected: Boolean(token?.trim()),
        token,
        source: 'public_dds_validate',
        ip: auditContext.ip,
        userAgent: auditContext.userAgent,
      });

      return {
        valid: false,
        code: normalizedCode,
        message: 'Validação indisponível para esta origem.',
        validation_security: {
          ...auditContext.baseSecurityPayload,
          blocked: true,
        },
      };
    }

    if (!token || !token.trim()) {
      this.ddsPublicValidationAuditService.recordMissingToken(
        resolvedCompanyId,
      );
      throw new BadRequestException('Token de validação ausente.');
    }
    const normalizedToken = assertValidPublicValidationToken(
      token,
      'Token de validação inválido.',
    );

    let payload: { jti: string; code: string; companyId: string };
    try {
      payload = await this.publicValidationGrantService.assertActiveToken(
        normalizedToken,
        normalizedCode,
        'dds_public_validation',
      );
      resolvedCompanyId = payload.companyId;
    } catch {
      const invalidReasons =
        await this.ddsPublicValidationAuditService.recordInvalidToken({
          code: normalizedCode,
          companyId: resolvedCompanyId,
          suspiciousReasons: auditContext.suspiciousReasons,
          tokenProtected: true,
          token: normalizedToken,
          source: 'public_dds_validate',
          req,
          ip: auditContext.ip,
          userAgent: auditContext.userAgent,
        });

      return {
        valid: false,
        code: normalizedCode,
        message: 'Código inválido ou expirado.',
        validation_security: {
          ...auditContext.baseSecurityPayload,
          suspicious_request: true,
          suspicious_reasons: invalidReasons,
        },
      };
    }

    /*
     * assertActiveToken já valida vínculo token↔código. Mantemos apenas o
     * fluxo de auditoria e validação documental após essa verificação.
     */
    return this.tenantService.run(
      {
        companyId: payload.companyId,
        isSuperAdmin: false,
        siteScope: 'all',
      },
      async () => {
        const result = await this.documentRegistryService.validatePublicCode({
          code: normalizedCode,
          companyId: payload.companyId,
          expectedModule: 'dds',
        });
        await this.ddsPublicValidationAuditService.recordSuccess({
          code: normalizedCode,
          companyId: payload.companyId,
          suspiciousReasons: auditContext.suspiciousReasons,
          outcome: 'success',
          source: 'public_dds_validate',
          req,
          ip: auditContext.ip,
          userAgent: auditContext.userAgent,
        });

        return {
          ...result,
          validation_security: auditContext.baseSecurityPayload,
        };
      },
    );
  }
}
