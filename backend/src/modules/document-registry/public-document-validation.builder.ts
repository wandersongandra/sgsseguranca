import { DataSource, EntityManager, Repository } from 'typeorm';
import type { RetainedNameModule } from '../../shared/entities/document-retained-name.entity';
import { AprApprovalStepStatus } from '../aprs/entities/apr-approval-step.entity';
import { Apr, AprStatus } from '../aprs/entities/apr.entity';
import { Arr } from '../arrs/entities/arr.entity';
import { Audit } from '../audits/entities/audit.entity';
import { Cat } from '../cats/entities/cat.entity';
import { Checklist } from '../checklists/entities/checklist.entity';
import { Company } from '../companies/entities/company.entity';
import {
  DdsApprovalAction,
  DdsApprovalRecord,
} from '../dds/entities/dds-approval-record.entity';
import { Dds } from '../dds/entities/dds.entity';
import { Did } from '../dids/entities/did.entity';
import { EpiAssignment } from '../epi-assignments/entities/epi-assignment.entity';
import { NonConformity } from '../nonconformities/entities/nonconformity.entity';
import {
  PhotographicReport,
  PhotographicReportStatus,
} from '../photographic-reports/entities/photographic-report.entity';
import { Pt, PtStatus } from '../pts/entities/pt.entity';
import { Rdo } from '../rdos/entities/rdo.entity';
import { Report } from '../reports/entities/report.entity';
import { Site } from '../sites/entities/site.entity';
import { Training } from '../trainings/entities/training.entity';
import {
  ERASED_PERSON_NAME,
  restoreRetainedNames,
} from '../users/document-people';
import { DocumentUser } from '../users/entities/user.entity';
import {
  DocumentRegistryEntry,
  DocumentRegistryStatus,
} from './entities/document-registry.entity';

export type PublicDocumentDetail = {
  label: string;
  value: string;
};

export type PublicDocumentApproval = {
  title: string;
  name: string;
  at: string;
};

export type PublicDocumentPayload = {
  type_label: string;
  title: string;
  code: string;
  company_name: string | null;
  site_name: string | null;
  document_date: string | null;
  emitted_at: string | null;
  valid_until: string | null;
  status_label: string | null;
  superseded_by: string | null;
  cancelled: boolean;
  file_hash: string | null;
  details?: PublicDocumentDetail[];
  approvals?: PublicDocumentApproval[];
};

export type PublicDocumentValidationResponse =
  | { valid: true; document: PublicDocumentPayload }
  | { valid: false; message: string };

const TYPE_LABELS: Record<DocumentRegistryEntry['module'], string> = {
  apr: 'APR — Análise Preliminar de Riscos',
  pt: 'Permissão de Trabalho (PT)',
  dds: 'Diálogo Diário de Segurança (DDS)',
  did: 'Diálogo de Início de Dia (DID)',
  arr: 'Análise Rápida de Risco (ARR)',
  epi: 'Ficha de Entrega de EPI',
  report: 'Relatório Mensal',
  photographic_report: 'Relatório Fotográfico',
  training: 'Treinamento',
  checklist: 'Checklist',
  cat: 'CAT — Comunicação de Acidente de Trabalho',
  dossier: 'Dossiê de Documentos',
  audit: 'Auditoria',
  nonconformity: 'Não Conformidade',
  rdo: 'RDO — Relatório Diário de Obra',
};

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDate(value?: Date | string | null): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (DATE_ONLY_RE.test(trimmed)) {
      return `${trimmed}T12:00:00.000Z`;
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return Number.isNaN(value.getTime()) ? null : value.toISOString();
}

function toIsoValidUntil(value?: Date | string | null): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (DATE_ONLY_RE.test(trimmed)) {
      const endOfDay = new Date(`${trimmed}T23:59:59.000-03:00`);
      return Number.isNaN(endOfDay.getTime()) ? null : endOfDay.toISOString();
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }
  return Number.isNaN(value.getTime()) ? null : value.toISOString();
}

function isCancelledStatus(status?: string | null): boolean {
  if (!status) return false;
  return /^cancelad[ao]$/i.test(status.trim());
}

function formatStatusLabel(status?: string | null): string | null {
  if (!status) return null;
  const trimmed = status.trim();
  if (!trimmed) return null;
  const map: Record<string, string> = {
    rascunho: 'Rascunho',
    publicado: 'Publicado',
    auditado: 'Auditado',
    arquivado: 'Arquivado',
    arquivada: 'Arquivada',
    alinhado: 'Alinhado',
    executado: 'Executado',
    analisada: 'Analisada',
    tratada: 'Tratada',
    entregue: 'Entregue',
    devolvido: 'Devolvido',
    substituido: 'Substituído',
    aberta: 'Aberta',
    investigacao: 'Em investigação',
    fechada: 'Fechada',
    enviado: 'Enviado',
    aprovado: 'Aprovado',
    cancelado: 'Cancelado',
  };
  return map[trimmed.toLowerCase()] ?? trimmed;
}

function sanitizeDetails(
  items: Array<{ label: string; value?: string | null }>,
): PublicDocumentDetail[] | undefined {
  const result: PublicDocumentDetail[] = [];
  for (const item of items) {
    const value = item.value?.trim();
    if (value) {
      result.push({ label: item.label, value });
    }
  }
  return result.length > 0 ? result : undefined;
}

function sanitizeApprovals(
  items: Array<{
    title?: string | null;
    name?: string | null;
    at?: Date | string | null;
  }>,
): PublicDocumentApproval[] | undefined {
  const result: PublicDocumentApproval[] = [];
  for (const item of items) {
    const title = item.title?.trim();
    const at = toIsoDate(item.at);
    const name = item.name?.trim() || ERASED_PERSON_NAME;
    if (title && at) {
      result.push({ title, name, at });
    }
  }
  return result.length > 0 ? result : undefined;
}

function resolvePersonDisplay(
  user?: { nome?: string | null } | null,
  hasUserReference?: boolean,
): string | null {
  const nome = user?.nome?.trim();
  if (nome) return nome;
  return hasUserReference ? ERASED_PERSON_NAME : null;
}

async function safeRestoreRetainedNames(
  manager: EntityManager | undefined,
  module: RetainedNameModule,
  entity: { id: string } | null | undefined,
): Promise<void> {
  if (!manager || !entity) return;
  try {
    await restoreRetainedNames(manager, module, [entity]);
  } catch {
    // Em mocks unitários parciais o repositório de nomes retidos pode estar ausente.
  }
}

async function resolveCompanyName(
  entityCompany: { razao_social?: string | null } | null | undefined,
  companyId: string,
  dataSource: DataSource,
): Promise<string | null> {
  const direct = entityCompany?.razao_social?.trim();
  if (direct) return direct;
  try {
    const company = await dataSource.getRepository(Company).findOne({
      where: { id: companyId },
    });
    return company?.razao_social?.trim() || null;
  } catch {
    return null;
  }
}

async function resolveSupersedingApr(
  apr: Apr,
  companyId: string,
  dataSource: DataSource,
  registryRepository: Repository<DocumentRegistryEntry>,
): Promise<string | null> {
  try {
    const rootId = apr.parent_apr_id ?? apr.id;
    const currentVersion = Number(apr.versao ?? 1);
    const superseder = await dataSource
      .getRepository(Apr)
      .createQueryBuilder('apr')
      .where('apr.company_id = :companyId', { companyId })
      .andWhere('(apr.id = :rootId OR apr.parent_apr_id = :rootId)', { rootId })
      .andWhere('apr.versao > :currentVersion', { currentVersion })
      .andWhere('apr.status != :cancelledStatus', {
        cancelledStatus: AprStatus.CANCELADA,
      })
      .orderBy('apr.versao', 'DESC')
      .getOne();

    if (!superseder) return null;

    let publicCode: string | null = null;
    try {
      const reg = await registryRepository.findOne({
        where: {
          company_id: companyId,
          module: 'apr',
          entity_id: superseder.id,
          status: DocumentRegistryStatus.ACTIVE,
        },
      });
      publicCode = reg?.document_code?.trim() || null;
    } catch {
      publicCode = null;
    }

    const codeLabel =
      publicCode ||
      superseder.verification_code?.trim() ||
      superseder.numero?.trim();
    if (!codeLabel) return null;

    return `${codeLabel}, versão ${superseder.versao ?? currentVersion + 1}`;
  } catch {
    return null;
  }
}

export async function buildPublicDocumentPayload(deps: {
  entry: DocumentRegistryEntry;
  dataSource: DataSource;
  registryRepository: Repository<DocumentRegistryEntry>;
}): Promise<PublicDocumentPayload> {
  const { entry, dataSource, registryRepository } = deps;
  const code = entry.document_code || '';
  const type_label = TYPE_LABELS[entry.module] ?? 'Documento SST';
  const defaultEmittedAt =
    toIsoDate(entry.finalized_at) || toIsoDate(entry.created_at);
  const defaultDocDate = toIsoDate(entry.document_date);
  const file_hash = entry.file_hash || null;

  switch (entry.module) {
    case 'pt': {
      const pt = await dataSource.getRepository(Pt).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site', 'responsavel', 'aprovado_por'],
      });
      await safeRestoreRetainedNames(dataSource.manager, 'pt', pt);
      const valid_until = toIsoValidUntil(pt?.data_hora_fim);
      const cancelled = isCancelledStatus(pt?.status);
      const isExpiredAtRead =
        !cancelled &&
        pt?.status !== PtStatus.ENCERRADA &&
        Boolean(valid_until) &&
        new Date(valid_until as string).getTime() < Date.now();
      const status_label = isExpiredAtRead
        ? 'Expirada'
        : formatStatusLabel(pt?.status);

      return {
        type_label,
        title: pt?.titulo?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          pt?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: pt?.site?.nome?.trim() || null,
        document_date: toIsoDate(pt?.data_hora_inicio) || defaultDocDate,
        emitted_at: toIsoDate(pt?.pdf_generated_at) || defaultEmittedAt,
        valid_until,
        status_label,
        superseded_by: null,
        cancelled,
        file_hash,
        details: sanitizeDetails([
          {
            label: 'Responsável',
            value: resolvePersonDisplay(
              pt?.responsavel,
              Boolean(pt?.responsavel_id),
            ),
          },
        ]),
        approvals:
          pt?.aprovado_em != null
            ? sanitizeApprovals([
                {
                  title: 'Aprovação',
                  name: pt.aprovado_por?.nome || ERASED_PERSON_NAME,
                  at: pt.aprovado_em,
                },
              ])
            : undefined,
      };
    }

    case 'training': {
      const training = await dataSource.getRepository(Training).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'user', 'responsavel_tecnico'],
      });
      await safeRestoreRetainedNames(dataSource.manager, 'training', training);
      return {
        type_label,
        title: training?.nome?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          training?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: null,
        document_date: toIsoDate(training?.data_conclusao) || defaultDocDate,
        emitted_at: toIsoDate(training?.pdf_generated_at) || defaultEmittedAt,
        valid_until: toIsoValidUntil(training?.data_vencimento),
        status_label: null,
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([
          {
            label: 'Trabalhador',
            value: resolvePersonDisplay(
              training?.user,
              Boolean(training?.user_id),
            ),
          },
          {
            label: 'Responsável técnico',
            value: resolvePersonDisplay(
              training?.responsavel_tecnico,
              Boolean(training?.responsavel_tecnico_id),
            ),
          },
          { label: 'Norma', value: training?.nr_codigo },
        ]),
      };
    }

    case 'apr': {
      const apr = await dataSource.getRepository(Apr).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: [
          'company',
          'site',
          'elaborador',
          'aprovado_por',
          'approval_steps',
          'approval_steps.approver_user',
        ],
      });
      await safeRestoreRetainedNames(dataSource.manager, 'apr', apr);
      const superseded_by = apr
        ? await resolveSupersedingApr(
            apr,
            entry.company_id,
            dataSource,
            registryRepository,
          )
        : null;
      const stepApprovals = (apr?.approval_steps || [])
        .filter((step) => step.status === AprApprovalStepStatus.APPROVED)
        .slice()
        .sort((a, b) => a.level_order - b.level_order)
        .map((step) => ({
          title: step.title,
          name: step.approver_user?.nome || ERASED_PERSON_NAME,
          at: step.decided_at,
        }));
      const fallbackApprovals =
        stepApprovals.length === 0 && apr?.aprovado_em
          ? [
              {
                title: 'Aprovação',
                name: apr.aprovado_por?.nome || ERASED_PERSON_NAME,
                at: apr.aprovado_em,
              },
            ]
          : stepApprovals;

      return {
        type_label,
        title: apr?.titulo?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          apr?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: apr?.site?.nome?.trim() || null,
        document_date: toIsoDate(apr?.data_inicio) || defaultDocDate,
        emitted_at: toIsoDate(apr?.pdf_generated_at) || defaultEmittedAt,
        valid_until: toIsoValidUntil(apr?.data_fim),
        status_label: formatStatusLabel(apr?.status),
        superseded_by,
        cancelled: isCancelledStatus(apr?.status),
        file_hash,
        details: sanitizeDetails([
          { label: 'Número', value: apr?.numero },
          {
            label: 'Versão',
            value: apr?.versao != null ? String(apr.versao) : null,
          },
          {
            label: 'Elaborador',
            value: resolvePersonDisplay(
              apr?.elaborador,
              Boolean(apr?.elaborador_id),
            ),
          },
        ]),
        approvals: sanitizeApprovals(fallbackApprovals),
      };
    }

    case 'dds': {
      const ddsRepository = dataSource.getRepository(Dds);
      const approvalRepository = dataSource.getRepository(DdsApprovalRecord);
      const [dds, participantRow, approvalRecords] = await Promise.all([
        ddsRepository.findOne({
          where: { id: entry.entity_id, company_id: entry.company_id },
          relations: ['company', 'site', 'facilitador'],
        }),
        ddsRepository
          .createQueryBuilder('dds')
          .leftJoin('dds.participants', 'participant')
          .select('COUNT(participant.id)', 'participant_count')
          .where('dds.id = :ddsId', { ddsId: entry.entity_id })
          .andWhere('dds.company_id = :companyId', {
            companyId: entry.company_id,
          })
          .getRawOne<{ participant_count?: string | null }>(),
        approvalRepository.find({
          where: {
            company_id: entry.company_id,
            dds_id: entry.entity_id,
          },
          relations: ['actor'],
          order: {
            cycle: 'ASC',
            level_order: 'ASC',
            event_at: 'ASC',
            created_at: 'ASC',
          },
        }),
      ]);

      const activeCycle =
        approvalRecords.length > 0
          ? Math.max(...approvalRecords.map((record) => record.cycle))
          : null;
      const ddsApprovals =
        activeCycle == null
          ? []
          : approvalRecords
              .filter(
                (record) =>
                  record.cycle === activeCycle &&
                  record.action === DdsApprovalAction.APPROVED,
              )
              .map((record) => ({
                title: record.title,
                name: record.actor?.nome || ERASED_PERSON_NAME,
                at: record.event_at,
              }));

      const participantCount = Number(participantRow?.participant_count ?? 0);
      return {
        type_label,
        title: dds?.tema?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          dds?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: dds?.site?.nome?.trim() || null,
        document_date: toIsoDate(dds?.data) || defaultDocDate,
        emitted_at: toIsoDate(dds?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(dds?.status),
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([
          {
            label: 'Facilitador',
            value:
              resolvePersonDisplay(
                dds?.facilitador,
                Boolean(dds?.facilitador_id),
              ) ?? (dds?.facilitador ? ERASED_PERSON_NAME : null),
          },
          {
            label: 'Participantes',
            value: participantRow ? String(participantCount) : null,
          },
        ]),
        approvals: sanitizeApprovals(ddsApprovals),
      };
    }

    case 'arr': {
      const arr = await dataSource.getRepository(Arr).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site', 'responsavel'],
      });
      await safeRestoreRetainedNames(dataSource.manager, 'arr', arr);
      return {
        type_label,
        title: arr?.titulo?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          arr?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: arr?.site?.nome?.trim() || null,
        document_date: toIsoDate(arr?.data) || defaultDocDate,
        emitted_at: toIsoDate(arr?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(arr?.status),
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([
          {
            label: 'Responsável',
            value: resolvePersonDisplay(
              arr?.responsavel,
              Boolean(arr?.responsavel_id),
            ),
          },
          { label: 'Nível de risco', value: arr?.nivel_risco },
        ]),
      };
    }

    case 'did': {
      const did = await dataSource.getRepository(Did).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site', 'responsavel'],
      });
      return {
        type_label,
        title: did?.titulo?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          did?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: did?.site?.nome?.trim() || null,
        document_date: toIsoDate(did?.data) || defaultDocDate,
        emitted_at: defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(did?.status),
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([
          {
            label: 'Responsável',
            value: resolvePersonDisplay(
              did?.responsavel,
              Boolean(did?.responsavel_id),
            ),
          },
          { label: 'Turno', value: did?.turno },
        ]),
      };
    }

    case 'epi': {
      const assignment = await dataSource.getRepository(EpiAssignment).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site', 'epi', 'user'],
      });
      const workerName =
        assignment?.nome_trabalhador?.trim() ||
        resolvePersonDisplay(assignment?.user, Boolean(assignment?.user_id));
      return {
        type_label,
        title: entry.title,
        code,
        company_name: await resolveCompanyName(
          assignment?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: assignment?.site?.nome?.trim() || null,
        document_date: toIsoDate(assignment?.entregue_em) || defaultDocDate,
        emitted_at: toIsoDate(assignment?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(assignment?.status),
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([
          { label: 'Trabalhador', value: workerName },
          { label: 'Equipamento (EPI)', value: assignment?.epi?.nome },
          { label: 'CA', value: assignment?.ca },
        ]),
      };
    }

    case 'report': {
      const report = await dataSource.getRepository(Report).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company'],
      });
      const competence =
        report?.mes && report?.ano
          ? `${String(report.mes).padStart(2, '0')}/${report.ano}`
          : null;
      return {
        type_label,
        title: report?.titulo?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          report?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: null,
        document_date: defaultDocDate,
        emitted_at: toIsoDate(report?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: 'Emitido',
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([{ label: 'Competência', value: competence }]),
      };
    }

    case 'photographic_report': {
      const report = await dataSource
        .getRepository(PhotographicReport)
        .findOne({
          where: { id: entry.entity_id, company_id: entry.company_id },
          relations: ['company'],
        });
      return {
        type_label,
        title: report?.project_name?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          report?.company,
          entry.company_id,
          dataSource,
        ),
        site_name:
          report?.unit_name?.trim() || report?.location?.trim() || null,
        document_date: toIsoDate(report?.start_date) || defaultDocDate,
        emitted_at: toIsoDate(report?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(report?.status),
        superseded_by: null,
        cancelled:
          report?.status === PhotographicReportStatus.CANCELADO ||
          isCancelledStatus(report?.status),
        file_hash,
        details: sanitizeDetails([
          { label: 'Atividade', value: report?.activity_type },
          { label: 'Responsável técnico', value: report?.responsible_name },
        ]),
      };
    }

    case 'checklist': {
      const checklist = await dataSource.getRepository(Checklist).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site', 'inspetor'],
      });
      return {
        type_label,
        title: checklist?.titulo?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          checklist?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: checklist?.site?.nome?.trim() || null,
        document_date: toIsoDate(checklist?.data) || defaultDocDate,
        emitted_at: defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(checklist?.status),
        superseded_by: null,
        cancelled: isCancelledStatus(checklist?.status),
        file_hash,
        details: sanitizeDetails([
          {
            label: 'Inspetor',
            value: resolvePersonDisplay(
              checklist?.inspetor,
              Boolean(checklist?.inspetor_id),
            ),
          },
          { label: 'Categoria', value: checklist?.categoria },
        ]),
      };
    }

    case 'cat': {
      const cat = await dataSource.getRepository(Cat).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site'],
      });
      return {
        type_label,
        title: entry.title,
        code,
        company_name: await resolveCompanyName(
          cat?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: cat?.site?.nome?.trim() || null,
        document_date: toIsoDate(cat?.data_ocorrencia) || defaultDocDate,
        emitted_at: toIsoDate(cat?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(cat?.status),
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([
          { label: 'Número', value: cat?.numero },
          { label: 'Tipo', value: cat?.tipo },
          { label: 'Gravidade', value: cat?.gravidade },
        ]),
      };
    }

    case 'dossier': {
      const isSite = entry.document_type.includes('site');
      let siteName: string | null = null;
      let subjectDetail: { label: string; value: string | null } | null = null;

      if (isSite) {
        const site = await dataSource.getRepository(Site).findOne({
          where: { id: entry.entity_id, company_id: entry.company_id },
        });
        siteName = site?.nome?.trim() || null;
      } else {
        const worker = await dataSource.getRepository(DocumentUser).findOne({
          where: { id: entry.entity_id, company_id: entry.company_id },
        });
        subjectDetail = {
          label: 'Colaborador',
          value: worker?.nome?.trim() || ERASED_PERSON_NAME,
        };
      }

      return {
        type_label,
        title: entry.title,
        code,
        company_name: await resolveCompanyName(
          undefined,
          entry.company_id,
          dataSource,
        ),
        site_name: siteName,
        document_date: defaultDocDate,
        emitted_at: defaultEmittedAt,
        valid_until: null,
        status_label: 'Emitido',
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: subjectDetail ? sanitizeDetails([subjectDetail]) : undefined,
      };
    }

    case 'audit': {
      const audit = await dataSource.getRepository(Audit).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site', 'auditor'],
      });
      return {
        type_label,
        title: audit?.titulo?.trim() || entry.title,
        code,
        company_name: await resolveCompanyName(
          audit?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: audit?.site?.nome?.trim() || null,
        document_date: toIsoDate(audit?.data_auditoria) || defaultDocDate,
        emitted_at: toIsoDate(audit?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: 'Emitido',
        superseded_by: null,
        cancelled: false,
        file_hash,
        details: sanitizeDetails([
          { label: 'Tipo', value: audit?.tipo_auditoria },
          {
            label: 'Auditor',
            value: resolvePersonDisplay(
              audit?.auditor,
              Boolean(audit?.auditor_id),
            ),
          },
        ]),
      };
    }

    case 'nonconformity': {
      const nc = await dataSource.getRepository(NonConformity).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site'],
      });
      return {
        type_label,
        title: entry.title,
        code,
        company_name: await resolveCompanyName(
          nc?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: nc?.site?.nome?.trim() || null,
        document_date: toIsoDate(nc?.data_identificacao) || defaultDocDate,
        emitted_at: toIsoDate(nc?.pdf_generated_at) || defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(nc?.status),
        superseded_by: null,
        cancelled: isCancelledStatus(nc?.status),
        file_hash,
        details: sanitizeDetails([
          { label: 'Local / Setor', value: nc?.local_setor_area },
          { label: 'Classificação', value: nc?.risco_nivel },
        ]),
      };
    }

    case 'rdo': {
      const rdo = await dataSource.getRepository(Rdo).findOne({
        where: { id: entry.entity_id, company_id: entry.company_id },
        relations: ['company', 'site', 'responsavel'],
      });
      return {
        type_label,
        title: entry.title,
        code,
        company_name: await resolveCompanyName(
          rdo?.company,
          entry.company_id,
          dataSource,
        ),
        site_name: rdo?.site?.nome?.trim() || null,
        document_date: toIsoDate(rdo?.data) || defaultDocDate,
        emitted_at: defaultEmittedAt,
        valid_until: null,
        status_label: formatStatusLabel(rdo?.status),
        superseded_by: null,
        cancelled: isCancelledStatus(rdo?.status),
        file_hash,
        details: sanitizeDetails([
          { label: 'Número', value: rdo?.numero },
          {
            label: 'Responsável',
            value: resolvePersonDisplay(
              rdo?.responsavel,
              Boolean(rdo?.responsavel_id),
            ),
          },
        ]),
      };
    }

    default:
      return {
        type_label,
        title: entry.title,
        code,
        company_name: await resolveCompanyName(
          undefined,
          entry.company_id,
          dataSource,
        ),
        site_name: null,
        document_date: defaultDocDate,
        emitted_at: defaultEmittedAt,
        valid_until: null,
        status_label: 'Emitido',
        superseded_by: null,
        cancelled: false,
        file_hash,
      };
  }
}
