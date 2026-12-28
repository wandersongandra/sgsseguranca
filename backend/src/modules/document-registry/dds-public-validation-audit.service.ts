import { Injectable, Logger, Optional } from '@nestjs/common';
import type { Request } from 'express';
import { DataSource } from 'typeorm';
import { MetricsService } from '../../shared/observability/metrics.service';
import {
  getPublicValidationThrottleLimit,
  getPublicValidationThrottleTtlMs,
  isPublicValidationBotBlockingEnabled,
} from '../../shared/security/public-validation.config';
import {
  SecurityAuditService,
  SecurityEventType,
  SecuritySeverity,
} from '../../shared/security/security-audit.service';
import { isLikelySignedToken } from '../../shared/security/signed-token.util';
import {
  extractCompanyIdFromShortValidationToken,
  isShortValidationTokenShape,
} from '../../shared/security/validation-token.util';
import { TenantService } from '../../shared/tenant/tenant.service';
import { getRequestIp } from '../../shared/utils/request-ip.util';
import { ForensicTrailService } from '../forensic-trail/forensic-trail.service';
import { DocumentRegistryEntry } from './entities/document-registry.entity';

export type DdsSuspiciousReason =
  | 'bot_user_agent'
  | 'missing_user_agent'
  | 'invalid_token'
  | 'code_mismatch'
  | 'legacy_without_token';

export type DdsValidationSecurityPayload = {
  request_tracked: true;
  token_protected: boolean;
  suspicious_request: boolean;
  suspicious_reasons: DdsSuspiciousReason[];
  rate_limit: string;
  portal: 'dds_public_validation';
  blocked: boolean;
};

export type DdsAuditSource =
  'public_dds_validate' | 'public_documents_validate';

export type DdsRequestAuditContext = {
  ip: string | null;
  userAgent: string | null;
  suspiciousReasons: DdsSuspiciousReason[];
  baseSecurityPayload: DdsValidationSecurityPayload;
  shouldBlockBot: boolean;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUSPICIOUS_USER_AGENTS = [
  'bot',
  'crawler',
  'spider',
  'curl',
  'wget',
  'python-requests',
  'postman',
  'insomnia',
  'okhttp',
  'powershell',
];

@Injectable()
export class DdsPublicValidationAuditService {
  private readonly logger = new Logger(DdsPublicValidationAuditService.name);

  constructor(
    private readonly securityAudit: SecurityAuditService,
    private readonly metricsService: MetricsService,
    private readonly forensicTrail: ForensicTrailService,
    @Optional() private readonly dataSource?: DataSource,
    @Optional() private readonly tenantService?: TenantService,
  ) {}

  isDdsValidationRequest(
    code?: string | null,
    portal?: string | null,
  ): boolean {
    const normalizedCode = String(code || '')
      .trim()
      .toUpperCase();
    return (
      normalizedCode.startsWith('DDS-') || portal === 'dds_public_validation'
    );
  }

  inspectRequest(req?: Request, token?: string): DdsRequestAuditContext {
    const ip = req ? getRequestIp(req) : null;
    const userAgent = this.getRequestUserAgent(req);
    const suspiciousReasons = this.detectSuspiciousRequest(userAgent);
    const baseSecurityPayload = this.buildSecurityPayload(
      token,
      suspiciousReasons,
    );
    const shouldBlockBot =
      baseSecurityPayload.suspicious_request &&
      isPublicValidationBotBlockingEnabled() &&
      suspiciousReasons.includes('bot_user_agent');

    return {
      ip,
      userAgent,
      suspiciousReasons,
      baseSecurityPayload,
      shouldBlockBot,
    };
  }

  recordInvalidCodeMetric(): void {
    this.metricsService.recordPublicValidation(null, 'dds', 'invalid_code');
  }

  recordMissingToken(companyId: string | null): void {
    this.metricsService.recordPublicValidation(
      companyId,
      'dds',
      'invalid_token',
    );
    this.recordSuspiciousSignals(['legacy_without_token'], companyId);
  }

  async recordBlockedBot(input: {
    code: string;
    companyId: string | null;
    suspiciousReasons: DdsSuspiciousReason[];
    tokenProtected: boolean;
    token?: string;
    source: DdsAuditSource;
    ip: string | null;
    userAgent: string | null;
  }): Promise<void> {
    const companyId =
      input.companyId ??
      (await this.resolveVerifiedCompanyIdForDdsAttempt(
        input.code,
        input.token,
      ));
    this.metricsService.recordPublicValidation(companyId, 'dds', 'blocked');
    this.recordSuspiciousSignals(input.suspiciousReasons, companyId);
    this.securityAudit.bruteForceBlocked(
      input.ip ?? undefined,
      'dds_public_validation_bot',
    );
    await this.persistValidationTrace({
      code: input.code,
      companyId,
      suspiciousReasons: input.suspiciousReasons,
      tokenProtected: input.tokenProtected,
      source: input.source,
      ip: input.ip,
      userAgent: input.userAgent,
      outcome: 'blocked',
      blocked: true,
    });
  }

  async recordInvalidToken(input: {
    code: string;
    companyId: string | null;
    suspiciousReasons: DdsSuspiciousReason[];
    tokenProtected: boolean;
    token?: string;
    source: DdsAuditSource;
    req?: Request;
    ip: string | null;
    userAgent: string | null;
  }): Promise<DdsSuspiciousReason[]> {
    const companyId =
      input.companyId ??
      (await this.resolveVerifiedCompanyIdForDdsAttempt(
        input.code,
        input.token,
      ));
    this.metricsService.recordPublicValidation(
      companyId,
      'dds',
      'invalid_token',
    );
    const invalidReasons = Array.from(
      new Set([...input.suspiciousReasons, 'invalid_token' as const]),
    );
    this.recordSuspiciousSignals(invalidReasons, companyId);
    this.securityAudit.emit({
      event: SecurityEventType.BRUTE_FORCE_BLOCKED,
      severity: SecuritySeverity.WARNING,
      companyId,
      ip: input.ip,
      userAgent: input.userAgent,
      method: input.req?.method,
      path: input.req?.originalUrl ?? input.req?.url,
      metadata: {
        module: 'dds',
        reason: 'invalid_token',
        codePrefix: input.code.slice(0, 12),
      },
    });
    await this.persistValidationTrace({
      code: input.code,
      companyId,
      suspiciousReasons: invalidReasons,
      tokenProtected: input.tokenProtected,
      source: input.source,
      ip: input.ip,
      userAgent: input.userAgent,
      outcome: 'invalid_token',
      blocked: false,
    });
    return invalidReasons;
  }

  async recordSuccess(input: {
    code: string;
    companyId: string;
    suspiciousReasons: DdsSuspiciousReason[];
    outcome?: 'success' | 'module_mismatch';
    source: DdsAuditSource;
    req?: Request;
    ip: string | null;
    userAgent: string | null;
  }): Promise<void> {
    const outcome = input.outcome ?? 'success';
    this.metricsService.recordPublicValidation(input.companyId, 'dds', outcome);
    if (input.suspiciousReasons.length > 0) {
      this.recordSuspiciousSignals(input.suspiciousReasons, input.companyId);
      this.securityAudit.emit({
        event: SecurityEventType.SENSITIVE_DATA_READ,
        severity: SecuritySeverity.WARNING,
        companyId: input.companyId,
        ip: input.ip,
        userAgent: input.userAgent,
        method: input.req?.method,
        path: input.req?.originalUrl ?? input.req?.url,
        metadata: {
          module: 'dds',
          reason: input.suspiciousReasons.join(','),
          codePrefix: input.code.slice(0, 12),
        },
      });
    }
    await this.persistValidationTrace({
      code: input.code,
      companyId: input.companyId,
      suspiciousReasons: input.suspiciousReasons,
      tokenProtected: true,
      source: input.source,
      ip: input.ip,
      userAgent: input.userAgent,
      outcome,
      blocked: false,
    });
  }

  private extractClaimedCompanyId(token?: string): string | null {
    const trimmed = String(token || '').trim();
    if (!trimmed) {
      return null;
    }
    if (isShortValidationTokenShape(trimmed)) {
      try {
        const candidate = extractCompanyIdFromShortValidationToken(trimmed);
        return UUID_RE.test(candidate) ? candidate : null;
      } catch {
        return null;
      }
    }
    if (!isLikelySignedToken(trimmed)) {
      return null;
    }
    try {
      const payloadSegment = trimmed.split('.')[1];
      if (!payloadSegment) return null;
      const decoded: unknown = JSON.parse(
        Buffer.from(payloadSegment, 'base64url').toString('utf8'),
      );
      if (
        typeof decoded !== 'object' ||
        decoded === null ||
        !('companyId' in decoded)
      ) {
        return null;
      }
      const candidate =
        typeof decoded.companyId === 'string' ? decoded.companyId.trim() : '';
      return UUID_RE.test(candidate) ? candidate : null;
    } catch {
      return null;
    }
  }

  private async resolveVerifiedCompanyIdForDdsAttempt(
    code: string,
    token?: string,
  ): Promise<string | null> {
    const dataSource = this.dataSource;
    const tenantService = this.tenantService;
    if (!dataSource || !tenantService) {
      return null;
    }
    const candidateCompanyId = this.extractClaimedCompanyId(token);
    if (!candidateCompanyId) {
      return null;
    }
    const normalizedCode = code.trim().toUpperCase();
    try {
      const belongsToTenant = await tenantService.run(
        {
          companyId: candidateCompanyId,
          isSuperAdmin: false,
          siteScope: 'all',
        },
        () =>
          dataSource
            .getRepository(DocumentRegistryEntry)
            .createQueryBuilder('entry')
            .where('entry.company_id = :companyId', {
              companyId: candidateCompanyId,
            })
            .andWhere('UPPER(entry.document_code) = :code', {
              code: normalizedCode,
            })
            .getExists(),
      );
      return belongsToTenant ? candidateCompanyId : null;
    } catch {
      return null;
    }
  }

  private buildSecurityPayload(
    token: string | undefined,
    suspiciousReasons: DdsSuspiciousReason[],
  ): DdsValidationSecurityPayload {
    const limit = getPublicValidationThrottleLimit();
    const ttlMs = getPublicValidationThrottleTtlMs();
    const ttlSeconds = Math.max(1, Math.round(ttlMs / 1000));

    return {
      request_tracked: true,
      token_protected: Boolean(token?.trim()),
      suspicious_request: suspiciousReasons.length > 0,
      suspicious_reasons: [...suspiciousReasons],
      rate_limit: `${limit}/${ttlSeconds}s`,
      portal: 'dds_public_validation',
      blocked: false,
    };
  }

  private recordSuspiciousSignals(
    reasons: DdsSuspiciousReason[],
    companyId: string | null | undefined,
  ): void {
    for (const reason of reasons) {
      this.metricsService.recordPublicValidationSuspicious(
        'dds',
        reason,
        companyId,
      );
    }
  }

  private detectSuspiciousRequest(
    userAgent: string | null,
  ): DdsSuspiciousReason[] {
    if (!userAgent) {
      return ['missing_user_agent'];
    }
    const normalized = userAgent.toLowerCase();
    if (SUSPICIOUS_USER_AGENTS.some((token) => normalized.includes(token))) {
      return ['bot_user_agent'];
    }
    return [];
  }

  private getRequestUserAgent(req?: Request): string | null {
    const value = req?.headers?.['user-agent'];
    if (typeof value !== 'string' || value.trim().length === 0) {
      return null;
    }
    return value.trim().slice(0, 200);
  }

  private async persistValidationTrace(input: {
    code: string;
    companyId: string | null;
    outcome:
      'success' | 'legacy' | 'invalid_token' | 'module_mismatch' | 'blocked';
    suspiciousReasons: DdsSuspiciousReason[];
    blocked: boolean;
    tokenProtected: boolean;
    source: DdsAuditSource;
    ip: string | null;
    userAgent: string | null;
  }): Promise<void> {
    if (!input.companyId && this.dataSource?.options?.type === 'postgres') {
      this.logger.warn({
        event: 'dds_public_validation_forensic_skipped_no_tenant',
        outcome: input.outcome,
        codePrefix: input.code.slice(0, 12),
      });
      return;
    }

    try {
      await this.forensicTrail.append({
        eventType: 'PUBLIC_VALIDATION_ATTEMPT',
        module: 'dds_public_validation',
        entityId: input.code,
        companyId: input.companyId,
        ip: input.ip,
        userAgent: input.userAgent,
        metadata: {
          document_ref: input.code,
          outcome: input.outcome,
          suspicious: input.suspiciousReasons.length > 0,
          reasons: input.suspiciousReasons,
          blocked: input.blocked,
          token_protected: input.tokenProtected,
          source: input.source,
        },
      });
    } catch (error) {
      this.logger.warn({
        event: 'dds_public_validation_trace_failed',
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
