import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager, Repository } from 'typeorm';
import {
  DocumentRegistryEntry,
  DocumentRegistryStatus,
} from '../../modules/document-registry/entities/document-registry.entity';
import { TenantService } from '../tenant/tenant.service';
import { PublicValidationGrant } from '../entities/public-validation-grant.entity';
import {
  createShortValidationToken,
  extractCompanyIdFromShortValidationToken,
  hashPublicValidationToken,
  isShortValidationTokenShape,
  ValidationTokenPayload,
  verifyValidationToken,
} from '../security/validation-token.util';

const DEFAULT_PUBLIC_VALIDATION_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7;
const MAX_PUBLIC_VALIDATION_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;

@Injectable()
export class PublicValidationGrantService {
  constructor(
    @InjectRepository(PublicValidationGrant)
    private readonly grantRepository: Repository<PublicValidationGrant>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly tenantService: TenantService,
  ) {}

  async issueToken(input: {
    code: string;
    companyId: string;
    portal?: string;
    documentId?: string | null;
    expiresInSeconds?: number;
  }): Promise<string> {
    const code = String(input.code || '')
      .trim()
      .toUpperCase();
    const companyId = String(input.companyId || '').trim();

    if (!code || !companyId) {
      throw new BadRequestException(
        'Código documental e empresa são obrigatórios para emitir token público.',
      );
    }

    if (this.isGlobalKillSwitchEnabled()) {
      throw new ServiceUnavailableException(
        'Validação pública temporariamente indisponível.',
      );
    }

    const grantId = randomUUID();
    const expiresInSeconds = this.resolveTokenTtlSeconds(
      input.expiresInSeconds,
    );
    const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);
    const portal = String(input.portal || 'public_validation').trim();
    const token = createShortValidationToken(companyId);
    const tokenHash = hashPublicValidationToken(token);

    await this.tenantService.run(
      { companyId, isSuperAdmin: false, siteScope: 'all' },
      () =>
        this.grantRepository.save(
          this.grantRepository.create({
            id: grantId,
            company_id: companyId,
            document_code: code,
            portal,
            document_id: input.documentId?.trim() || null,
            token_hash: tokenHash,
            expires_at: expiresAt,
            revoked_at: null,
            disabled_at: null,
            last_validated_at: null,
          }),
        ),
    );

    return token;
  }

  async assertActiveToken(
    token: string,
    expectedCode?: string,
    expectedPortal?: string | string[],
  ): Promise<ValidationTokenPayload> {
    if (this.isGlobalKillSwitchEnabled()) {
      throw new ForbiddenException(
        'Validação pública temporariamente desabilitada.',
      );
    }

    const normalizedToken = String(token || '').trim();
    const normalizedExpectedCode = String(expectedCode || '')
      .trim()
      .toUpperCase();
    const allowedPortals = this.normalizeExpectedPortals(expectedPortal);

    if (isShortValidationTokenShape(normalizedToken)) {
      return this.assertActiveShortToken(
        normalizedToken,
        normalizedExpectedCode,
        allowedPortals,
      );
    }

    return this.assertActiveJwtToken(
      normalizedToken,
      normalizedExpectedCode,
      allowedPortals,
    );
  }

  private async assertActiveShortToken(
    token: string,
    normalizedExpectedCode: string,
    allowedPortals: string[],
  ): Promise<ValidationTokenPayload> {
    const companyId = extractCompanyIdFromShortValidationToken(token);
    const tokenHash = hashPublicValidationToken(token);

    return this.tenantService.run(
      { companyId, isSuperAdmin: false, siteScope: 'all' },
      () =>
        this.dataSource.transaction(async (manager) => {
          const repository = manager.getRepository(PublicValidationGrant);
          const grant = await repository
            .createQueryBuilder('grant')
            .setLock('pessimistic_write')
            .where('grant.token_hash = :tokenHash', { tokenHash })
            .getOne();

          return this.validateGrantAndTouch(manager, repository, grant, {
            expectedCompanyId: companyId,
            expectedCode: normalizedExpectedCode,
            allowedPortals,
          });
        }),
    );
  }

  private async assertActiveJwtToken(
    token: string,
    normalizedExpectedCode: string,
    allowedPortals: string[],
  ): Promise<ValidationTokenPayload> {
    // O token vai impresso no QR e não pode ser trocado depois. A assinatura é
    // conferida aqui; o prazo, mais abaixo, pelo grant e pelo registro.
    const payload = verifyValidationToken(token, { ignoreExpiration: true });

    if (
      normalizedExpectedCode &&
      payload.code.toUpperCase() !== normalizedExpectedCode
    ) {
      throw new ForbiddenException('Token de validação inválido ou expirado.');
    }

    if (allowedPortals.length > 0 && !allowedPortals.includes(payload.portal)) {
      throw new ForbiddenException('Token de validação inválido ou expirado.');
    }

    return this.tenantService.run(
      { companyId: payload.companyId, isSuperAdmin: false, siteScope: 'all' },
      () =>
        this.dataSource.transaction(async (manager) => {
          const repository = manager.getRepository(PublicValidationGrant);
          const grant = await repository
            .createQueryBuilder('grant')
            .setLock('pessimistic_write')
            .where('grant.id = :id', { id: payload.jti })
            .getOne();

          return this.validateGrantAndTouch(manager, repository, grant, {
            expectedCompanyId: payload.companyId,
            expectedCode: payload.code.toUpperCase(),
            allowedPortals: [payload.portal],
          });
        }),
    );
  }

  private async validateGrantAndTouch(
    manager: EntityManager,
    repository: Repository<PublicValidationGrant>,
    grant: PublicValidationGrant | null,
    expected: {
      expectedCompanyId: string;
      expectedCode: string;
      allowedPortals: string[];
    },
  ): Promise<ValidationTokenPayload> {
    if (!grant || grant.revoked_at || grant.disabled_at) {
      throw new ForbiddenException('Token de validação inválido ou expirado.');
    }

    if (
      grant.company_id.toLowerCase() !==
        expected.expectedCompanyId.toLowerCase() ||
      (expected.expectedCode &&
        grant.document_code.toUpperCase() !== expected.expectedCode) ||
      (expected.allowedPortals.length > 0 &&
        !expected.allowedPortals.includes(grant.portal))
    ) {
      throw new ForbiddenException('Token de validação inválido ou expirado.');
    }

    if (
      grant.expires_at.getTime() <= Date.now() &&
      !(await this.isStoredOfficialDocument(manager, grant))
    ) {
      throw new ForbiddenException('Token de validação inválido ou expirado.');
    }

    grant.last_validated_at = new Date();
    await repository.save(grant);

    return {
      jti: grant.id,
      code: grant.document_code,
      companyId: grant.company_id,
      portal: grant.portal,
    };
  }

  /**
   * O prazo do grant só vale para rascunho. Documento oficial precisa ter a
   * validade verificável a qualquer tempo (NR-1, 1.6.4): o QR responde enquanto
   * o PDF estiver no registro e para quando a guarda termina ou o documento é
   * removido. Cancelar o grant continua valendo antes disso.
   */
  private async isStoredOfficialDocument(
    manager: EntityManager,
    grant: PublicValidationGrant,
  ): Promise<boolean> {
    if (!grant.document_id) {
      return false;
    }

    return manager.getRepository(DocumentRegistryEntry).exists({
      where: {
        // Todo portal impresso em PDF se chama `<módulo>_public_validation`.
        module: grant.portal.replace(/_public_validation$/, ''),
        entity_id: grant.document_id,
        company_id: grant.company_id,
        status: DocumentRegistryStatus.ACTIVE,
      },
    });
  }

  async revokeGrant(grantId: string): Promise<void> {
    await this.tenantService.run(
      { companyId: undefined, isSuperAdmin: true, siteScope: 'all' },
      () =>
        this.dataSource.transaction(async (manager) => {
          await manager
            .getRepository(PublicValidationGrant)
            .createQueryBuilder()
            .update(PublicValidationGrant)
            .set({ revoked_at: () => 'CURRENT_TIMESTAMP' })
            .where('id = :grantId', { grantId })
            .execute();
        }),
    );
  }

  async revokeCompanyCode(companyId: string, code: string): Promise<void> {
    const normalizedCompanyId = companyId.trim();
    await this.tenantService.run(
      { companyId: normalizedCompanyId, isSuperAdmin: false, siteScope: 'all' },
      () =>
        this.grantRepository
          .createQueryBuilder()
          .update(PublicValidationGrant)
          .set({ revoked_at: () => 'CURRENT_TIMESTAMP' })
          .where('company_id = :companyId', { companyId: normalizedCompanyId })
          .andWhere('document_code = :code', {
            code: code.trim().toUpperCase(),
          })
          .andWhere('revoked_at IS NULL')
          .execute(),
    );
  }

  private resolveTokenTtlSeconds(candidate?: number): number {
    const configured = Number(
      candidate ??
        this.configService.get<string>('PUBLIC_VALIDATION_TOKEN_TTL_SECONDS') ??
        DEFAULT_PUBLIC_VALIDATION_TOKEN_TTL_SECONDS,
    );

    if (!Number.isFinite(configured) || configured <= 0) {
      return DEFAULT_PUBLIC_VALIDATION_TOKEN_TTL_SECONDS;
    }

    return Math.min(
      Math.floor(configured),
      MAX_PUBLIC_VALIDATION_TOKEN_TTL_SECONDS,
    );
  }

  private isGlobalKillSwitchEnabled(): boolean {
    const raw = this.configService.get<boolean | string>(
      'PUBLIC_VALIDATION_KILL_SWITCH',
      false,
    );

    if (typeof raw === 'boolean') {
      return raw;
    }

    return (
      String(raw || '')
        .trim()
        .toLowerCase() === 'true'
    );
  }

  private normalizeExpectedPortals(
    expectedPortal?: string | string[],
  ): string[] {
    if (!expectedPortal) {
      return [];
    }

    return (Array.isArray(expectedPortal) ? expectedPortal : [expectedPortal])
      .map((portal) => portal.trim())
      .filter(Boolean);
  }
}
