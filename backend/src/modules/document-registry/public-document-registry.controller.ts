import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Query,
  Req,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../shared/decorators/public.decorator';
import { TenantOptional } from '../../shared/decorators/tenant-optional.decorator';
import { DdsPublicValidationAuditService } from './dds-public-validation-audit.service';
import { DocumentRegistryService } from './document-registry.service';
import { Throttle } from '@nestjs/throttler';
import { PublicValidationQueryDto } from '../../shared/dto/public-validation-query.dto';
import { PublicValidationGrantService } from '../../shared/services/public-validation-grant.service';
import { assertValidPublicValidationToken } from '../../shared/security/signed-token.util';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
} from '../../shared/security/public-validation.config';

const JWT_REJECTION_ERROR_NAMES = new Set([
  'TokenExpiredError',
  'JsonWebTokenError',
  'NotBeforeError',
]);

const DOCUMENT_REGISTRY_VALIDATION_PORTALS = [
  'document_public_validation',
  'apr_public_validation',
  'dds_public_validation',
  'cat_public_validation',
  'checklist_public_validation',
  'dossier_public_validation',
  'pt_public_validation',
  'did_public_validation',
  'arr_public_validation',
  'rdo_public_validation',
  'nonconformity_public_validation',
  'audit_public_validation',
  'training_public_validation',
  // `report_public_validation` pertence ao módulo `report` (relatórios
  // gerenciais). O Relatório Fotográfico é outro módulo e precisa do seu
  // próprio portal — reusar aquele faria o token de um valer no outro.
  'report_public_validation',
  'photographic_report_public_validation',
  'epi_public_validation',
];

@Controller('public/documents')
export class PublicDocumentRegistryController {
  constructor(
    private readonly documentRegistryService: DocumentRegistryService,
    private readonly publicValidationGrantService: PublicValidationGrantService,
    private readonly ddsPublicValidationAuditService: DdsPublicValidationAuditService,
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
    @Req() req?: Request,
  ) {
    const { code, token } = query;
    if (!code || !code.trim()) {
      throw new BadRequestException('Código ausente.');
    }

    const normalizedCode = code.trim().toUpperCase();
    const auditContext = this.ddsPublicValidationAuditService.inspectRequest(
      req,
      token,
    );
    const isDdsByCode =
      this.ddsPublicValidationAuditService.isDdsValidationRequest(
        normalizedCode,
      );

    if (isDdsByCode && auditContext.shouldBlockBot) {
      await this.ddsPublicValidationAuditService.recordBlockedBot({
        code: normalizedCode,
        companyId: null,
        suspiciousReasons: auditContext.suspiciousReasons,
        tokenProtected: Boolean(token?.trim()),
        token,
        source: 'public_documents_validate',
        ip: auditContext.ip,
        userAgent: auditContext.userAgent,
      });
      return {
        valid: false,
        message: 'Validação indisponível para esta origem.',
      };
    }

    if (!token || !token.trim()) {
      if (isDdsByCode) {
        this.ddsPublicValidationAuditService.recordMissingToken(null);
      }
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
        DOCUMENT_REGISTRY_VALIDATION_PORTALS,
      );
      const isDds = this.ddsPublicValidationAuditService.isDdsValidationRequest(
        normalizedCode,
        payload.portal,
      );

      if (isDds && !isDdsByCode && auditContext.shouldBlockBot) {
        await this.ddsPublicValidationAuditService.recordBlockedBot({
          code: normalizedCode,
          companyId: payload.companyId,
          suspiciousReasons: auditContext.suspiciousReasons,
          tokenProtected: true,
          token: normalizedToken,
          source: 'public_documents_validate',
          ip: auditContext.ip,
          userAgent: auditContext.userAgent,
        });
        return {
          valid: false,
          message: 'Validação indisponível para esta origem.',
        };
      }

      const result = await this.documentRegistryService.validatePublicDocument({
        code: normalizedCode,
        companyId: payload.companyId,
      });

      if (isDds) {
        await this.ddsPublicValidationAuditService.recordSuccess({
          code: normalizedCode,
          companyId: payload.companyId,
          suspiciousReasons: auditContext.suspiciousReasons,
          outcome: result.valid ? 'success' : 'module_mismatch',
          source: 'public_documents_validate',
          req,
          ip: auditContext.ip,
          userAgent: auditContext.userAgent,
        });
      }

      return result;
    } catch (error) {
      if (!this.isRejectedTokenOrCodeError(error)) {
        throw new ServiceUnavailableException(
          'Validação pública temporariamente indisponível.',
        );
      }

      if (isDdsByCode) {
        await this.ddsPublicValidationAuditService.recordInvalidToken({
          code: normalizedCode,
          companyId: null,
          suspiciousReasons: auditContext.suspiciousReasons,
          tokenProtected: true,
          token: normalizedToken,
          source: 'public_documents_validate',
          req,
          ip: auditContext.ip,
          userAgent: auditContext.userAgent,
        });
      }

      return {
        valid: false,
        message: 'Código inválido ou expirado.',
      };
    }
  }

  private isRejectedTokenOrCodeError(error: unknown): boolean {
    if (error instanceof ServiceUnavailableException) {
      return false;
    }
    if (error instanceof ForbiddenException) {
      return !/temporariamente desabilitada/i.test(error.message);
    }
    if (
      error instanceof UnauthorizedException ||
      error instanceof NotFoundException ||
      error instanceof BadRequestException
    ) {
      return true;
    }
    if (!(error instanceof Error)) {
      return false;
    }
    return (
      JWT_REJECTION_ERROR_NAMES.has(error.name) ||
      error.message === 'payload inválido no validation token'
    );
  }
}
