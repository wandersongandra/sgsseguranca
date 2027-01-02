import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { queryToExcelBuffer } from '../../shared/utils/excel-export.util';
import {
  MedicalExam,
  type MedicalExamAnnexVExposure,
} from './entities/medical-exam.entity';
import { CreateMedicalExamDto } from './dto/create-medical-exam.dto';
import { UpdateMedicalExamDto } from './dto/update-medical-exam.dto';
import { TenantService } from '../../shared/tenant/tenant.service';
import {
  ResolvedSiteAccessScope,
  resolveSiteAccessScopeFromTenantService,
} from '../../shared/tenant/site-access-scope.util';
import { DocumentUser, User } from '../users/entities/user.entity';
import { assertTenantOwnedUserReference } from '../../shared/tenant/assert-tenant-owned-user-reference';
import {
  normalizeOffsetPagination,
  OffsetPage,
  toOffsetPage,
} from '../../shared/utils/offset-pagination.util';
import {
  CursorPaginatedResponse,
  decodeCursorToken,
  toCursorPaginatedResponse,
} from '../../shared/utils/cursor-pagination.util';
import { MetricsService } from '../../shared/observability/metrics.service';
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
} from '../../shared/security/field-encryption.util';
import { MEDICAL_EXAM_RETAINED_MODULES } from '../../shared/entities/document-retained-name.entity';
import {
  ERASED_PERSON_NAME,
  restoreRetainedNames,
} from '../users/document-people';
import { PrivilegedDbService } from '../../shared/database/privileged-db.service';
import { hashMedicalExamResult } from './medical-exam-security.util';
import { dropStaleRelations } from '../../shared/database/stale-relations.util';
import { getBrazilDateKey } from '../../shared/utils/document-calendar.util';

const MEDICAL_EXAM_EXPIRY_SOON_DAYS = 30;

type MedicalExamSummaryRow = {
  total?: string | number | null;
  expired?: string | number | null;
  expiringSoon?: string | number | null;
  valid?: string | number | null;
};

const TIPO_EXAME_LABEL: Record<string, string> = {
  admissional: 'Admissional',
  periodico: 'Periódico',
  retorno: 'Retorno ao Trabalho',
  demissional: 'Demissional',
  mudanca_funcao: 'Mudança de Função',
};

const RESULTADO_LABEL: Record<string, string> = {
  apto: 'Apto',
  inapto: 'Inapto',
  apto_com_restricoes: 'Apto c/ Restrições',
};

const EXPOSICAO_ANEXO_V_LABEL: Record<string, string> = {
  nenhuma: 'Nenhuma',
  substancia_quimica_cancerigena:
    'Substância química cancerígena (guarda de 40 anos)',
  radiacao_ionizante: 'Radiação ionizante (guarda de 30 anos)',
};

function getDateKey(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  if (typeof value === 'string') {
    const dateKey = value.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : null;
  }

  if (Number.isNaN(value.getTime())) {
    return null;
  }

  return value.toISOString().slice(0, 10);
}

function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map((part) => Number(part));
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatDateKeyToPtBr(value: Date | string | null | undefined): string {
  const dateKey = getDateKey(value);
  if (!dateKey) {
    return '';
  }

  const [year, month, day] = dateKey.split('-');
  return `${day}/${month}/${year}`;
}

@Injectable()
export class MedicalExamsService {
  constructor(
    @InjectRepository(MedicalExam)
    private readonly medicalExamsRepository: Repository<MedicalExam>,
    private readonly tenantService: TenantService,
    @Optional() private readonly metricsService?: MetricsService,
    @Optional() private readonly privilegedDb?: PrivilegedDbService,
  ) {}

  private getSiteAccessScopeOrThrow(): ResolvedSiteAccessScope {
    return resolveSiteAccessScopeFromTenantService(
      this.tenantService,
      'exames médicos',
    );
  }

  private applyUserSiteScope(
    query: {
      andWhere: (
        condition: string,
        params?: Record<string, unknown>,
      ) => unknown;
    },
    userAlias: string,
    scope: ResolvedSiteAccessScope,
  ) {
    if (scope.hasCompanyWideAccess) {
      return;
    }

    if (scope.siteIds.length === 0) {
      query.andWhere('1 = 0');
      return;
    }

    // Same rule as assertTenantOwnedUserReference: the user's primary site or
    // one of the user's site links must be inside the actor's authorized sites.
    query.andWhere(
      // Identifiers are quoted on purpose: `user` is a reserved word in
      // PostgreSQL and TypeORM only rewrites `alias.property` when a space,
      // `=`, `,` or `)` follows it, so a bare `user.id` before a line break
      // reached the database as invalid SQL.
      `("${userAlias}"."site_id" IN (:...scopeSiteIds) OR EXISTS (
        SELECT 1 FROM user_sites scope_user_site
        WHERE scope_user_site.user_id = "${userAlias}"."id"
          AND scope_user_site.company_id = :scopeCompanyId
          AND scope_user_site.site_id IN (:...scopeSiteIds)
      ))`,
      { scopeSiteIds: scope.siteIds, scopeCompanyId: scope.companyId },
    );
  }

  private async assertUserInCurrentScope(
    userId: string,
    scope: ResolvedSiteAccessScope,
  ): Promise<void> {
    await assertTenantOwnedUserReference(
      this.medicalExamsRepository.manager.getRepository(User),
      userId,
      scope,
    );
  }

  /**
   * O auditor precisa ser da empresa. Quem já estava no registro não é conferido
   * de novo: se a pessoa saiu, o exame continua editável.
   */
  private async assertAuditorInCompany(
    dto: Pick<UpdateMedicalExamDto, 'auditado_por_id'>,
    companyId: string,
    current?: Pick<MedicalExam, 'auditado_por_id'>,
  ): Promise<void> {
    if (
      dto.auditado_por_id &&
      dto.auditado_por_id !== current?.auditado_por_id
    ) {
      await assertTenantOwnedUserReference(
        this.medicalExamsRepository.manager.getRepository(User),
        dto.auditado_por_id,
        { companyId, hasCompanyWideAccess: true, siteIds: [] },
      );
    }
  }

  private encryptExamSensitiveFields<
    T extends CreateMedicalExamDto | UpdateMedicalExamDto,
  >(payload: T, companyId: string): T {
    const resultado = payload.resultado;
    const allowedFields = [
      'tipo_exame',
      'resultado',
      'exposicao_anexo_v',
      'data_realizacao',
      'data_vencimento',
      'medico_responsavel',
      'crm_medico',
      'observacoes',
      'user_id',
      'auditado_por_id',
      'data_auditoria',
      'resultado_auditoria',
      'notas_auditoria',
    ] as const;
    const fields = [
      'medico_responsavel',
      'crm_medico',
      'observacoes',
      'resultado_auditoria',
      'notas_auditoria',
      'resultado',
    ] as const;

    const next: Record<string, unknown> = {};
    allowedFields.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(payload, field)) {
        next[field] = payload[field];
      }
    });
    fields.forEach((field) => {
      const value = next[field];
      if (typeof value === 'string') {
        next[field] = encryptSensitiveValue(value);
      } else if (value === null) {
        next[field] = null;
      }
    });

    if (typeof resultado === 'string') {
      next.resultado_hash = hashMedicalExamResult(companyId, resultado);
    } else if (resultado === null) {
      next.resultado_hash = null;
    }

    return next as T;
  }

  private decryptExamSensitiveFields(exam: MedicalExam): MedicalExam {
    delete exam.resultado_hash;
    exam.resultado = decryptSensitiveValue(exam.resultado) ?? exam.resultado;
    exam.medico_responsavel = decryptSensitiveValue(exam.medico_responsavel);
    exam.crm_medico = decryptSensitiveValue(exam.crm_medico);
    exam.observacoes = decryptSensitiveValue(exam.observacoes);
    exam.resultado_auditoria = decryptSensitiveValue(exam.resultado_auditoria);
    exam.notas_auditoria = decryptSensitiveValue(exam.notas_auditoria);
    return exam;
  }

  async create(dto: CreateMedicalExamDto): Promise<MedicalExam> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    if (dto.company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    await this.assertUserInCurrentScope(dto.user_id, scope);
    await this.assertAuditorInCompany(dto, tenantId);
    if (
      dto.data_realizacao &&
      dto.data_vencimento &&
      new Date(dto.data_vencimento) <= new Date(dto.data_realizacao)
    ) {
      throw new BadRequestException(
        'Data de vencimento deve ser posterior à data de realização.',
      );
    }
    const encryptedPayload = this.encryptExamSensitiveFields(dto, tenantId);
    const exam = this.medicalExamsRepository.create({
      ...encryptedPayload,
      exposicao_anexo_v: encryptedPayload.exposicao_anexo_v ?? 'nenhuma',
      company_id: tenantId,
    });
    const saved = await this.medicalExamsRepository.save(exam);
    this.metricsService?.incrementMedicalExamRegistered(
      saved.company_id,
      saved.tipo_exame,
    );
    return this.decryptExamSensitiveFields(saved);
  }

  private async restoreExamUserNames(exams: MedicalExam[]): Promise<void> {
    if (!this.medicalExamsRepository.manager || exams.length === 0) {
      return;
    }
    await restoreRetainedNames(
      this.medicalExamsRepository.manager,
      MEDICAL_EXAM_RETAINED_MODULES,
      exams,
    );
  }

  async findAll(opts?: {
    page?: number;
    limit?: number;
  }): Promise<OffsetPage<MedicalExam>> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    // maxLimit: 1000 — limite de segurança para evitar OOM em tenants grandes
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 1000,
    });

    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoinAndSelect('exam.user', 'user')
      .where('exam.deleted_at IS NULL')
      .orderBy('exam.data_vencimento', 'ASC')
      .skip(skip)
      .take(limit);

    qb.andWhere('exam.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);

    const [data, total] = await qb.getManyAndCount();
    data.forEach((item) => this.decryptExamSensitiveFields(item));
    await this.restoreExamUserNames(data);
    return toOffsetPage(data, total, page, limit);
  }

  // Carrega todos os registros para uso interno (exportações, relatórios).
  // Mantém o colaborador carregado para não quebrar o nome no Excel; take: 5000 como teto.
  async findAllForExport(): Promise<MedicalExam[]> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoinAndSelect('exam.user', 'user')
      .select([
        'exam.id',
        'exam.tipo_exame',
        'exam.resultado',
        'exam.exposicao_anexo_v',
        'exam.data_realizacao',
        'exam.data_vencimento',
        'exam.medico_responsavel',
        'exam.crm_medico',
        'exam.company_id',
        'exam.user_id',
        'exam.created_at',
        'user.id',
        'user.nome',
      ])
      .where('exam.deleted_at IS NULL')
      .orderBy('exam.data_vencimento', 'ASC')
      .take(5000);

    qb.andWhere('exam.company_id = :tenantId', { tenantId });
    if (!scope.hasCompanyWideAccess) {
      this.applyUserSiteScope(qb, 'user', scope);
    }

    const rows = await qb.getMany();
    rows.forEach((item) => this.decryptExamSensitiveFields(item));
    await this.restoreExamUserNames(rows);
    return rows;
  }

  async findPaginated(opts?: {
    page?: number;
    limit?: number;
    tipo_exame?: string;
    resultado?: string;
    user_id?: string;
  }): Promise<OffsetPage<MedicalExam>> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const { page, limit, skip } = normalizeOffsetPagination(opts, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoinAndSelect('exam.user', 'user')
      .where('exam.deleted_at IS NULL')
      .orderBy('exam.data_vencimento', 'ASC')
      .skip(skip)
      .take(limit);

    qb.andWhere('exam.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);
    if (opts?.tipo_exame)
      qb.andWhere('exam.tipo_exame = :tipo_exame', {
        tipo_exame: opts.tipo_exame,
      });
    if (opts?.resultado)
      qb.andWhere('exam.resultado_hash = :resultadoHash', {
        resultadoHash: hashMedicalExamResult(tenantId, opts.resultado),
      });
    if (opts?.user_id)
      qb.andWhere('exam.user_id = :user_id', { user_id: opts.user_id });

    const [data, total] = await qb.getManyAndCount();
    data.forEach((item) => this.decryptExamSensitiveFields(item));
    await this.restoreExamUserNames(data);
    return toOffsetPage(data, total, page, limit);
  }

  async findByCursor(opts?: {
    cursor?: string;
    limit?: number;
    tipo_exame?: string;
    resultado?: string;
    user_id?: string;
  }): Promise<CursorPaginatedResponse<MedicalExam>> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const { limit } = normalizeOffsetPagination(
      { page: 1, limit: opts?.limit },
      {
        defaultLimit: 20,
        maxLimit: 100,
      },
    );
    const decodedCursor = decodeCursorToken(opts?.cursor);
    if (opts?.cursor && !decodedCursor) {
      throw new BadRequestException(
        'Cursor inválido para listagem de exames médicos.',
      );
    }

    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoinAndSelect('exam.user', 'user')
      .where('exam.deleted_at IS NULL')
      .orderBy('exam.created_at', 'DESC')
      .addOrderBy('exam.id', 'DESC')
      .take(limit + 1);

    qb.andWhere('exam.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);
    if (opts?.tipo_exame)
      qb.andWhere('exam.tipo_exame = :tipo_exame', {
        tipo_exame: opts.tipo_exame,
      });
    if (opts?.resultado)
      qb.andWhere('exam.resultado_hash = :resultadoHash', {
        resultadoHash: hashMedicalExamResult(tenantId, opts.resultado),
      });
    if (opts?.user_id)
      qb.andWhere('exam.user_id = :user_id', { user_id: opts.user_id });

    if (decodedCursor) {
      qb.andWhere(
        '(exam.created_at < :cursorCreatedAt OR (exam.created_at = :cursorCreatedAt AND exam.id < :cursorId))',
        {
          cursorCreatedAt: decodedCursor.created_at,
          cursorId: decodedCursor.id,
        },
      );
    }

    const rows = await qb.getMany();
    rows.forEach((item) => this.decryptExamSensitiveFields(item));
    await this.restoreExamUserNames(rows);
    return toCursorPaginatedResponse({
      rows,
      limit,
      getCreatedAt: (row) => row.created_at,
    });
  }

  async findOne(id: string): Promise<MedicalExam> {
    const scope = this.getSiteAccessScopeOrThrow();
    if (scope.hasCompanyWideAccess) {
      const exam = await this.medicalExamsRepository.findOne({
        where: { id, company_id: scope.companyId },
        relations: ['user'],
      });
      if (!exam) {
        throw new NotFoundException(`Exame médico com ID ${id} não encontrado`);
      }
      this.decryptExamSensitiveFields(exam);
      await this.restoreExamUserNames([exam]);
      return exam;
    }

    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoinAndSelect('exam.user', 'user')
      .where('exam.id = :id', { id })
      .andWhere('exam.deleted_at IS NULL')
      .andWhere('exam.company_id = :tenantId', {
        tenantId: scope.companyId,
      })
      .andWhere('exam.deleted_at IS NULL');
    this.applyUserSiteScope(qb, 'user', scope);
    const exam = await qb.getOne();
    if (!exam) {
      throw new NotFoundException(`Exame médico com ID ${id} não encontrado`);
    }
    this.decryptExamSensitiveFields(exam);
    await this.restoreExamUserNames([exam]);
    return exam;
  }

  async update(id: string, dto: UpdateMedicalExamDto): Promise<MedicalExam> {
    if (dto.company_id !== undefined) {
      throw new BadRequestException(
        'company_id não é permitido no payload. O tenant autenticado define a empresa.',
      );
    }
    const exam = await this.findOne(id);
    if (dto.user_id && dto.user_id !== exam.user_id) {
      await this.assertUserInCurrentScope(
        dto.user_id,
        this.getSiteAccessScopeOrThrow(),
      );
    }
    await this.assertAuditorInCompany(dto, exam.company_id, exam);
    const realizacao = dto.data_realizacao ?? exam.data_realizacao;
    const vencimento = dto.data_vencimento ?? exam.data_vencimento;
    if (
      realizacao &&
      vencimento &&
      new Date(vencimento) <= new Date(realizacao)
    ) {
      throw new BadRequestException(
        'Data de vencimento deve ser posterior à data de realização.',
      );
    }
    const previousExposure: MedicalExamAnnexVExposure =
      exam.exposicao_anexo_v ?? 'nenhuma';
    const encryptedPayload = this.encryptExamSensitiveFields(
      dto,
      exam.company_id,
    );
    const nextExposure: MedicalExamAnnexVExposure =
      encryptedPayload.exposicao_anexo_v ?? previousExposure;
    const exposureChanged = nextExposure !== previousExposure;
    const shouldRecomputeRetainedNames =
      exposureChanged &&
      (await this.isUserAnonymizedInCompany(exam.company_id, exam.user_id));

    dropStaleRelations(Object.assign(exam, encryptedPayload));

    const saved = shouldRecomputeRetainedNames
      ? await this.medicalExamsRepository.manager.transaction(
          async (manager) => {
            const examRepo = manager.getRepository(MedicalExam);
            const persisted = await examRepo.save(exam);
            await this.recomputeRetainedMedicalExamModules({
              companyId: persisted.company_id,
              userId: persisted.user_id,
              updatedExamId: persisted.id,
              updatedExposure: nextExposure,
            });
            return persisted;
          },
        )
      : await this.medicalExamsRepository.save(exam);

    return this.findOne(saved.id);
  }

  private async isUserAnonymizedInCompany(
    companyId: string,
    userId: string,
  ): Promise<boolean> {
    if (!this.medicalExamsRepository.manager) {
      return false;
    }
    const userRow = await this.medicalExamsRepository.manager
      .getRepository(DocumentUser)
      .findOne({
        select: { id: true, nome: true },
        where: { id: userId, company_id: companyId },
      });
    return userRow?.nome === ERASED_PERSON_NAME;
  }

  private async recomputeRetainedMedicalExamModules(input: {
    companyId: string;
    userId: string;
    updatedExamId: string;
    updatedExposure: MedicalExamAnnexVExposure;
  }): Promise<void> {
    if (!this.privilegedDb) {
      throw new ServiceUnavailableException(
        'Conexão privilegiada indisponível para atualizar a retenção do exame médico (LGPD).',
      );
    }

    await this.privilegedDb.withRequiredPrivilegedClient(
      'recompute_medical_exam_retained_names',
      async (client) => {
        await client.query('BEGIN');
        try {
          await client.query("SET LOCAL app.is_super_admin = 'true'");
          await client.query(
            `
              WITH target_module AS (
                SELECT
                  CASE
                    WHEN EXISTS (
                      SELECT 1 FROM medical_exams m
                      WHERE m.company_id = $1::uuid
                        AND m.user_id = $2::uuid
                        AND m.deleted_at IS NULL
                        AND (
                          CASE WHEN m.id = $3::uuid THEN $4::varchar ELSE m.exposicao_anexo_v END
                        ) = 'substancia_quimica_cancerigena'
                    ) THEN 'medical_exam_carcinogen'
                    WHEN EXISTS (
                      SELECT 1 FROM medical_exams m
                      WHERE m.company_id = $1::uuid
                        AND m.user_id = $2::uuid
                        AND m.deleted_at IS NULL
                        AND (
                          CASE WHEN m.id = $3::uuid THEN $4::varchar ELSE m.exposicao_anexo_v END
                        ) = 'radiacao_ionizante'
                    ) THEN 'medical_exam_radiation'
                    ELSE 'medical_exam'
                  END AS next_module
              )
              UPDATE document_retained_names drn
              SET module = (SELECT next_module FROM target_module)
              WHERE drn.company_id = $1::uuid
                AND drn.user_id = $2::uuid
                AND drn.module = ANY($5::text[])
                AND drn.module <> (SELECT next_module FROM target_module)
            `,
            [
              input.companyId,
              input.userId,
              input.updatedExamId,
              input.updatedExposure,
              [...MEDICAL_EXAM_RETAINED_MODULES],
            ],
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      },
    );
  }

  async remove(id: string): Promise<void> {
    const exam = await this.findOne(id);
    await this.medicalExamsRepository.softDelete(exam.id);
  }

  async findExpirySummary() {
    const scope = this.getSiteAccessScopeOrThrow();
    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoin('exam.user', 'user')
      .where('exam.company_id = :tenantId', { tenantId: scope.companyId })
      .andWhere('exam.deleted_at IS NULL')
      // Quem saiu do cadastro continua no exame, mas não gera pendência.
      .andWhere('user.deletedAt IS NULL');

    if (!scope.hasCompanyWideAccess) {
      this.applyUserSiteScope(qb, 'user', scope);
    }

    const summary = (await qb
      .select('COUNT(*)', 'total')
      .addSelect(
        "COUNT(*) FILTER (WHERE exam.data_vencimento IS NOT NULL AND exam.data_vencimento < (now() AT TIME ZONE 'America/Sao_Paulo')::date)",
        'expired',
      )
      .addSelect(
        `COUNT(*) FILTER (
          WHERE exam.data_vencimento IS NOT NULL
            AND exam.data_vencimento >= (now() AT TIME ZONE 'America/Sao_Paulo')::date
            AND exam.data_vencimento <= (now() AT TIME ZONE 'America/Sao_Paulo')::date + ${MEDICAL_EXAM_EXPIRY_SOON_DAYS}
        )`,
        'expiringSoon',
      )
      .addSelect(
        `COUNT(*) FILTER (
          WHERE exam.data_vencimento IS NOT NULL
            AND exam.data_vencimento > (now() AT TIME ZONE 'America/Sao_Paulo')::date + ${MEDICAL_EXAM_EXPIRY_SOON_DAYS}
        )`,
        'valid',
      )
      .getRawOne()) as MedicalExamSummaryRow | null;

    return {
      total: Number(summary?.total ?? 0),
      expired: Number(summary?.expired ?? 0),
      expiringSoon: Number(summary?.expiringSoon ?? 0),
      valid: Number(summary?.valid ?? 0),
    };
  }

  async findExpiring(days: number): Promise<MedicalExam[]> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const todayKey = getBrazilDateKey();
    const futureKey = addDaysToDateKey(todayKey, days);

    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoinAndSelect('exam.user', 'user')
      .where('exam.deleted_at IS NULL')
      .andWhere('user.deletedAt IS NULL')
      .andWhere('exam.data_vencimento BETWEEN :today AND :future', {
        today: todayKey,
        future: futureKey,
      });

    qb.andWhere('exam.company_id = :tenantId', { tenantId });
    this.applyUserSiteScope(qb, 'user', scope);

    const rows = await qb.getMany();
    rows.forEach((item) => this.decryptExamSensitiveFields(item));
    return rows;
  }

  async dispatchExpiryNotifications(days: number) {
    const expiring = await this.findExpiring(days);
    return {
      dispatched: expiring.length,
      timestamp: new Date(),
    };
  }

  async exportExcel(): Promise<Buffer> {
    const scope = this.getSiteAccessScopeOrThrow();
    const tenantId = scope.companyId;
    const qb = this.medicalExamsRepository
      .createQueryBuilder('exam')
      .leftJoinAndSelect('exam.user', 'user')
      .select([
        'exam.id',
        'exam.tipo_exame',
        'exam.resultado',
        'exam.exposicao_anexo_v',
        'exam.data_realizacao',
        'exam.data_vencimento',
        'exam.medico_responsavel',
        'exam.crm_medico',
        'exam.company_id',
        'exam.user_id',
        'exam.created_at',
        'user.id',
        'user.nome',
      ])
      .where('exam.deleted_at IS NULL')
      .orderBy('exam.data_vencimento', 'ASC');
    qb.andWhere('exam.company_id = :tenantId', { tenantId });
    if (!scope.hasCompanyWideAccess) {
      this.applyUserSiteScope(qb, 'user', scope);
    }
    const todayKey = getBrazilDateKey();
    return queryToExcelBuffer(qb, 'Exames', async (exams) => {
      exams.forEach((item) => this.decryptExamSensitiveFields(item));
      await this.restoreExamUserNames(exams);
      return exams.map((e) => {
        const vencKey = getDateKey(e.data_vencimento);
        const expiringSoonKey = addDaysToDateKey(
          todayKey,
          MEDICAL_EXAM_EXPIRY_SOON_DAYS,
        );
        const statusVenc = !vencKey
          ? 'Sem vencimento'
          : vencKey < todayKey
            ? 'Vencido'
            : vencKey <= expiringSoonKey
              ? 'Vencendo em breve'
              : 'Em dia';
        return {
          Funcionário: e.user?.nome ?? '',
          Tipo: TIPO_EXAME_LABEL[e.tipo_exame] ?? e.tipo_exame,
          Resultado: RESULTADO_LABEL[e.resultado] ?? e.resultado,
          'Exposição Anexo V (NR-7)':
            EXPOSICAO_ANEXO_V_LABEL[e.exposicao_anexo_v ?? 'nenhuma'] ??
            'Nenhuma',
          'Data Realização': formatDateKeyToPtBr(e.data_realizacao),
          Vencimento: formatDateKeyToPtBr(e.data_vencimento),
          'Status Vencimento': statusVenc,
          Médico: e.medico_responsavel ?? '',
          CRM: e.crm_medico ?? '',
        };
      });
    });
  }
}
