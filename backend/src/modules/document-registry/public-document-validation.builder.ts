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
import { DocumentSite } from '../sites/entities/site.entity';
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
import { getBrazilCivilDateKey } from '../../shared/utils/document-calendar.util';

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

function formatDateKeyInSaoPaulo(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function toIsoEndOfDaySaoPaulo(value?: Date | string | null): string | null {
  if (!value) return null;
  let dayKey: string | null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (DATE_ONLY_RE.test(trimmed)) {
      dayKey = trimmed;
    } else {
      const parsed = new Date(trimmed);
      if (Number.isNaN(parsed.getTime())) return null;
      const iso = parsed.toISOString();
      dayKey = iso.endsWith('T00:00:00.000Z')
        ? iso.slice(0, 10)
        : formatDateKeyInSaoPaulo(parsed);
    }
  } else {
    if (Number.isNaN(value.getTime())) return null;
    const iso = value.toISOString();
    dayKey = iso.endsWith('T00:00:00.000Z')
      ? iso.slice(0, 10)
      : formatDateKeyInSaoPaulo(value);
  }
  const endOfDay = new Date(`${dayKey}T23:59:59.000-03:00`);
  return Number.isNaN(endOfDay.getTime()) ? null : endOfDay.toISOString();
}

function toIsoValidUntil(value?: Date | string | null): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (DATE_ONLY_RE.test(trimmed)) {
      return toIsoEndOfDaySaoPaulo(trimmed);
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

function normalizeLookupKey(value?: string | null): string {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

const STATUS_LABELS: Record<string, string> = {
  pendente: 'Pendente',
  aprovada: 'Aprovada',
  cancelada: 'Cancelada',
  encerrada: 'Encerrada',
  expirada: 'Expirada',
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
  investigacao: 'Em Investigação',
  em_investigacao: 'Em Investigação',
  fechada: 'Fechada',
  enviado: 'Enviado',
  aprovado: 'Aprovado',
  cancelado: 'Cancelado',
  em_andamento: 'Em Andamento',
  em_tratamento: 'Em Andamento',
  aguardando_validacao: 'Aguardando Validação',
  aguardando_validacao_final: 'Aguardando Validação',
  finalizada: 'Encerrada',
  concluida: 'Encerrada',
  conforme: 'Conforme',
  nao_conforme: 'Não Conforme',
  aguardando_fotos: 'Aguardando fotos',
  aguardando_analise: 'Aguardando análise',
  analisado: 'Analisado',
  em_edicao: 'Em edição',
  finalizado: 'Finalizado',
  exportado: 'Exportado',
};

const RISK_LEVEL_LABELS: Record<string, string> = {
  baixo: 'Baixo',
  low: 'Baixo',
  medio: 'Médio',
  medium: 'Médio',
  alto: 'Alto',
  high: 'Alto',
  critico: 'Crítico',
  critical: 'Crítico',
};

const SHIFT_LABELS: Record<string, string> = {
  manha: 'Manhã',
  tarde: 'Tarde',
  noite: 'Noite',
  integral: 'Integral',
  diurno: 'Diurno',
  noturno: 'Noturno',
};

const AUDIT_TYPE_LABELS: Record<string, string> = {
  interna: 'Interna',
  externa: 'Externa',
  cliente: 'Cliente',
  legal: 'Legal',
  sistema_gestao: 'Sistema de gestão',
  sistema_de_gestao: 'Sistema de gestão',
};

function formatMappedOrHumanLabel(
  raw: string | null | undefined,
  dictionary: Record<string, string>,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const mapped = dictionary[normalizeLookupKey(trimmed)];
  if (mapped) return mapped;
  if (
    trimmed.includes('_') ||
    trimmed === trimmed.toLowerCase() ||
    (/[A-ZÀ-Ý]{2,}/.test(trimmed) && trimmed === trimmed.toUpperCase())
  ) {
    const cleaned = trimmed.replace(/_/g, ' ').toLowerCase();
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return trimmed;
}

function formatStatusLabel(status?: string | null): string | null {
  return formatMappedOrHumanLabel(status, STATUS_LABELS);
}

function formatRiskLevelLabel(level?: string | null): string | null {
  return formatMappedOrHumanLabel(level, RISK_LEVEL_LABELS);
}

function formatShiftLabel(shift?: string | null): string | null {
  return formatMappedOrHumanLabel(shift, SHIFT_LABELS);
}

function formatAuditTypeLabel(auditType?: string | null): string | null {
  return formatMappedOrHumanLabel(auditType, AUDIT_TYPE_LABELS);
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

type BuilderContext = {
  entry: DocumentRegistryEntry;
  dataSource: DataSource;
  registryRepository: Repository<DocumentRegistryEntry>;
  type_label: string;
  code: string;
  defaultDocDate: string | null;
  defaultEmittedAt: string | null;
  file_hash: string | null;
};

type PayloadOverrides = Omit<
  Partial<PublicDocumentPayload>,
  'code' | 'file_hash'
> & {
  title?: string;
};

function createPayload(
  ctx: BuilderContext,
  overrides: PayloadOverrides,
): PublicDocumentPayload {
  return {
    type_label: overrides.type_label ?? ctx.type_label,
    title: overrides.title || ctx.entry.title,
    code: ctx.code,
    company_name: overrides.company_name ?? null,
    site_name: overrides.site_name ?? null,
    document_date: overrides.document_date ?? ctx.defaultDocDate,
    emitted_at: overrides.emitted_at ?? ctx.defaultEmittedAt,
    valid_until: overrides.valid_until ?? null,
    status_label: overrides.status_label ?? null,
    superseded_by: overrides.superseded_by ?? null,
    cancelled: overrides.cancelled ?? false,
    file_hash: ctx.file_hash,
    ...(overrides.details ? { details: overrides.details } : {}),
    ...(overrides.approvals ? { approvals: overrides.approvals } : {}),
  };
}

async function resolveSupersederPublicCode(
  registryRepository: Repository<DocumentRegistryEntry>,
  companyId: string,
  supersederId: string,
): Promise<string | null> {
  try {
    const reg = await registryRepository.findOne({
      where: {
        company_id: companyId,
        module: 'apr',
        entity_id: supersederId,
        status: DocumentRegistryStatus.ACTIVE,
      },
    });
    return reg?.document_code?.trim() || null;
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
    const candidates = await dataSource
      .getRepository(Apr)
      .createQueryBuilder('apr')
      .where('apr.company_id = :companyId', { companyId })
      .andWhere('(apr.id = :rootId OR apr.parent_apr_id = :rootId)', { rootId })
      .andWhere('apr.versao > :currentVersion', { currentVersion })
      .andWhere('apr.status != :cancelledStatus', {
        cancelledStatus: AprStatus.CANCELADA,
      })
      .orderBy('apr.versao', 'DESC')
      .getMany();

    for (const candidate of candidates) {
      const publicCode = await resolveSupersederPublicCode(
        registryRepository,
        companyId,
        candidate.id,
      );
      if (publicCode) {
        return `${publicCode}, versão ${candidate.versao ?? currentVersion + 1}`;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function collectAprApprovals(
  apr: Apr | null,
): PublicDocumentApproval[] | undefined {
  const steps = (apr?.approval_steps || [])
    .filter((step) => step.status === AprApprovalStepStatus.APPROVED)
    .slice()
    .sort((a, b) => a.level_order - b.level_order)
    .map((step) => ({
      title: step.title,
      name: step.approver_user?.nome || ERASED_PERSON_NAME,
      at: step.decided_at,
    }));

  if (steps.length > 0) {
    return sanitizeApprovals(steps);
  }
  if (!apr?.aprovado_em) {
    return undefined;
  }
  return sanitizeApprovals([
    {
      title: 'Aprovação',
      name: apr.aprovado_por?.nome || ERASED_PERSON_NAME,
      at: apr.aprovado_em,
    },
  ]);
}

function extractActiveDdsApprovals(records: DdsApprovalRecord[]) {
  if (records.length === 0) return [];
  const activeCycle = Math.max(...records.map((record) => record.cycle));
  return records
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
}

function resolveDdsFacilitatorDisplay(dds: Dds | null): string | null {
  const resolved = resolvePersonDisplay(
    dds?.facilitador,
    Boolean(dds?.facilitador_id),
  );
  if (resolved) return resolved;
  return dds?.facilitador ? ERASED_PERSON_NAME : null;
}

function resolvePtStatus(pt: Pt | null, validUntil: string | null) {
  const cancelled = isCancelledStatus(pt?.status);
  const expired =
    !cancelled &&
    pt?.status !== PtStatus.ENCERRADA &&
    Boolean(validUntil) &&
    new Date(validUntil as string).getTime() < Date.now();
  return {
    cancelled,
    status_label: expired ? 'Expirada' : formatStatusLabel(pt?.status),
  };
}

function resolvePtApprovals(pt: Pt | null) {
  if (pt?.aprovado_em == null) return undefined;
  return sanitizeApprovals([
    {
      title: 'Aprovação',
      name: pt.aprovado_por?.nome || ERASED_PERSON_NAME,
      at: pt.aprovado_em,
    },
  ]);
}

async function buildPtPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const pt = await dataSource.getRepository(Pt).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site', 'responsavel', 'aprovado_por'],
  });
  await safeRestoreRetainedNames(dataSource.manager, 'pt', pt);

  const validUntil = toIsoValidUntil(pt?.data_hora_fim);
  const status = resolvePtStatus(pt, validUntil);
  const isPet = Boolean(pt?.espaco_confinado);

  return createPayload(ctx, {
    type_label: isPet
      ? 'Permissão de Entrada e Trabalho (PET)'
      : ctx.type_label,
    title: pt?.titulo?.trim(),
    company_name: await resolveCompanyName(
      pt?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: pt?.site?.nome?.trim() || null,
    document_date: toIsoDate(pt?.data_hora_inicio),
    emitted_at: toIsoDate(pt?.pdf_generated_at),
    valid_until: validUntil,
    ...status,
    details: sanitizeDetails([
      {
        label: 'Responsável',
        value: resolvePersonDisplay(
          pt?.responsavel,
          Boolean(pt?.responsavel_id),
        ),
      },
      ...(isPet
        ? [
            {
              label: 'Espaço confinado',
              value: pt?.identificacao_espaco_confinado?.trim() || null,
            },
            {
              label: 'Objetivo da entrada',
              value: pt?.objetivo_entrada?.trim() || null,
            },
            {
              label: 'Motivo do encerramento',
              value: pt?.motivo_encerramento?.trim() || null,
            },
          ]
        : []),
    ]),
    approvals: resolvePtApprovals(pt),
  });
}

async function buildTrainingPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const training = await dataSource.getRepository(Training).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'user', 'responsavel_tecnico'],
  });
  await safeRestoreRetainedNames(dataSource.manager, 'training', training);

  return createPayload(ctx, {
    title: training?.nome?.trim(),
    company_name: await resolveCompanyName(
      training?.company,
      entry.company_id,
      dataSource,
    ),
    // Coluna com data e sem hora: à meia-noite UTC a página mostraria o dia
    // anterior ao que está impresso no certificado.
    document_date: toIsoDate(getBrazilCivilDateKey(training?.data_conclusao)),
    emitted_at: toIsoDate(training?.pdf_generated_at),
    valid_until: toIsoEndOfDaySaoPaulo(training?.data_vencimento),
    details: sanitizeDetails([
      {
        label: 'Trabalhador',
        value: resolvePersonDisplay(training?.user, Boolean(training?.user_id)),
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
  });
}

function buildAprDetails(apr: Apr | null) {
  const version = apr?.versao != null ? String(apr.versao) : null;
  const author = resolvePersonDisplay(
    apr?.elaborador,
    Boolean(apr?.elaborador_id),
  );
  return sanitizeDetails([
    { label: 'Número', value: apr?.numero },
    { label: 'Versão', value: version },
    { label: 'Elaborador', value: author },
  ]);
}

async function buildAprPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource, registryRepository } = ctx;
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

  const supersededBy = apr
    ? await resolveSupersedingApr(
        apr,
        entry.company_id,
        dataSource,
        registryRepository,
      )
    : null;

  return createPayload(ctx, {
    title: apr?.titulo?.trim(),
    company_name: await resolveCompanyName(
      apr?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: apr?.site?.nome?.trim() || null,
    document_date: toIsoDate(apr?.data_inicio),
    emitted_at: toIsoDate(apr?.pdf_generated_at),
    valid_until: toIsoValidUntil(apr?.data_fim),
    status_label: formatStatusLabel(apr?.status),
    superseded_by: supersededBy,
    cancelled: isCancelledStatus(apr?.status),
    details: buildAprDetails(apr),
    approvals: collectAprApprovals(apr),
  });
}

async function buildDdsPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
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
      .andWhere('dds.company_id = :companyId', { companyId: entry.company_id })
      .getRawOne<{ participant_count?: string | null }>(),
    approvalRepository.find({
      where: { company_id: entry.company_id, dds_id: entry.entity_id },
      relations: ['actor'],
      order: {
        cycle: 'ASC',
        level_order: 'ASC',
        event_at: 'ASC',
        created_at: 'ASC',
      },
    }),
  ]);

  const participantCount = Number(participantRow?.participant_count ?? 0);
  return createPayload(ctx, {
    title: dds?.tema?.trim(),
    company_name: await resolveCompanyName(
      dds?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: dds?.site?.nome?.trim() || null,
    document_date: toIsoDate(dds?.data),
    emitted_at: toIsoDate(dds?.pdf_generated_at),
    status_label: formatStatusLabel(dds?.status),
    details: sanitizeDetails([
      { label: 'Facilitador', value: resolveDdsFacilitatorDisplay(dds) },
      {
        label: 'Participantes',
        value: participantRow ? String(participantCount) : null,
      },
    ]),
    approvals: sanitizeApprovals(extractActiveDdsApprovals(approvalRecords)),
  });
}

async function buildArrPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const arr = await dataSource.getRepository(Arr).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site', 'responsavel'],
  });
  await safeRestoreRetainedNames(dataSource.manager, 'arr', arr);

  return createPayload(ctx, {
    title: arr?.titulo?.trim(),
    company_name: await resolveCompanyName(
      arr?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: arr?.site?.nome?.trim() || null,
    document_date: toIsoDate(arr?.data),
    emitted_at: toIsoDate(arr?.pdf_generated_at),
    status_label: formatStatusLabel(arr?.status),
    details: sanitizeDetails([
      {
        label: 'Responsável',
        value: resolvePersonDisplay(
          arr?.responsavel,
          Boolean(arr?.responsavel_id),
        ),
      },
      {
        label: 'Nível de risco',
        value: formatRiskLevelLabel(arr?.nivel_risco),
      },
    ]),
  });
}

async function buildDidPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const did = await dataSource.getRepository(Did).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site', 'responsavel'],
  });

  return createPayload(ctx, {
    title: did?.titulo?.trim(),
    company_name: await resolveCompanyName(
      did?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: did?.site?.nome?.trim() || null,
    document_date: toIsoDate(did?.data),
    status_label: formatStatusLabel(did?.status),
    details: sanitizeDetails([
      {
        label: 'Responsável',
        value: resolvePersonDisplay(
          did?.responsavel,
          Boolean(did?.responsavel_id),
        ),
      },
      { label: 'Turno', value: formatShiftLabel(did?.turno) },
    ]),
  });
}

function buildEpiDetails(assignment: EpiAssignment | null) {
  if (!assignment) return undefined;
  const workerName =
    assignment.nome_trabalhador?.trim() ||
    resolvePersonDisplay(assignment.user, Boolean(assignment.user_id));
  return sanitizeDetails([
    { label: 'Trabalhador', value: workerName },
    { label: 'Equipamento (EPI)', value: assignment.epi?.nome },
    { label: 'CA', value: assignment.ca },
  ]);
}

async function buildEpiPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const assignment = await dataSource.getRepository(EpiAssignment).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site', 'epi', 'user'],
  });

  return createPayload(ctx, {
    company_name: await resolveCompanyName(
      assignment?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: assignment?.site?.nome?.trim() || null,
    document_date: toIsoDate(assignment?.entregue_em),
    emitted_at: toIsoDate(assignment?.pdf_generated_at),
    status_label: formatStatusLabel(assignment?.status),
    details: buildEpiDetails(assignment),
  });
}

async function buildReportPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const report = await dataSource.getRepository(Report).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company'],
  });
  const competence =
    report?.mes && report?.ano
      ? `${String(report.mes).padStart(2, '0')}/${report.ano}`
      : null;

  return createPayload(ctx, {
    title: report?.titulo?.trim(),
    company_name: await resolveCompanyName(
      report?.company,
      entry.company_id,
      dataSource,
    ),
    emitted_at: toIsoDate(report?.pdf_generated_at),
    status_label: 'Emitido',
    details: sanitizeDetails([{ label: 'Competência', value: competence }]),
  });
}

function isPhotographicReportCancelled(report: PhotographicReport | null) {
  if (!report) return false;
  return (
    report.status === PhotographicReportStatus.CANCELADO ||
    isCancelledStatus(report.status)
  );
}

async function buildPhotographicReportPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const report = await dataSource.getRepository(PhotographicReport).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company'],
  });

  return createPayload(ctx, {
    title: report?.project_name?.trim(),
    company_name: await resolveCompanyName(
      report?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: report?.unit_name?.trim() || report?.location?.trim() || null,
    document_date: toIsoDate(report?.start_date),
    emitted_at: toIsoDate(report?.pdf_generated_at),
    status_label: formatStatusLabel(report?.status),
    cancelled: isPhotographicReportCancelled(report),
    details: sanitizeDetails([
      { label: 'Atividade', value: report?.activity_type },
      { label: 'Responsável técnico', value: report?.responsible_name },
    ]),
  });
}

async function buildChecklistPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const checklist = await dataSource.getRepository(Checklist).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site', 'inspetor'],
  });

  return createPayload(ctx, {
    title: checklist?.titulo?.trim(),
    company_name: await resolveCompanyName(
      checklist?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: checklist?.site?.nome?.trim() || null,
    document_date: toIsoDate(checklist?.data),
    status_label: formatStatusLabel(checklist?.status),
    cancelled: isCancelledStatus(checklist?.status),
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
  });
}

async function buildCatPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const cat = await dataSource.getRepository(Cat).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site'],
  });

  return createPayload(ctx, {
    company_name: await resolveCompanyName(
      cat?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: cat?.site?.nome?.trim() || null,
    document_date: toIsoDate(cat?.data_ocorrencia),
    emitted_at: toIsoDate(cat?.pdf_generated_at),
    status_label: formatStatusLabel(cat?.status),
  });
}

async function buildDossierPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const isSite = entry.document_type.includes('site');
  let siteName: string | null = null;
  let subjectDetail: { label: string; value: string | null } | null = null;

  if (isSite) {
    const site = await dataSource.getRepository(DocumentSite).findOne({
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

  return createPayload(ctx, {
    company_name: await resolveCompanyName(
      undefined,
      entry.company_id,
      dataSource,
    ),
    site_name: siteName,
    status_label: 'Emitido',
    details: subjectDetail ? sanitizeDetails([subjectDetail]) : undefined,
  });
}

async function buildAuditPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const audit = await dataSource.getRepository(Audit).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site', 'auditor'],
  });

  return createPayload(ctx, {
    title: audit?.titulo?.trim(),
    company_name: await resolveCompanyName(
      audit?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: audit?.site?.nome?.trim() || null,
    document_date: toIsoDate(audit?.data_auditoria),
    emitted_at: toIsoDate(audit?.pdf_generated_at),
    status_label: 'Emitido',
    details: sanitizeDetails([
      { label: 'Tipo', value: formatAuditTypeLabel(audit?.tipo_auditoria) },
      {
        label: 'Auditor',
        value: resolvePersonDisplay(audit?.auditor, Boolean(audit?.auditor_id)),
      },
    ]),
  });
}

async function buildNonConformityPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const nc = await dataSource.getRepository(NonConformity).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site'],
  });

  return createPayload(ctx, {
    company_name: await resolveCompanyName(
      nc?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: nc?.site?.nome?.trim() || null,
    document_date: toIsoDate(nc?.data_identificacao),
    emitted_at: toIsoDate(nc?.pdf_generated_at),
    status_label: formatStatusLabel(nc?.status),
    cancelled: isCancelledStatus(nc?.status),
    details: sanitizeDetails([
      { label: 'Local / Setor', value: nc?.local_setor_area },
      { label: 'Classificação', value: formatRiskLevelLabel(nc?.risco_nivel) },
    ]),
  });
}

async function buildRdoPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  const { entry, dataSource } = ctx;
  const rdo = await dataSource.getRepository(Rdo).findOne({
    where: { id: entry.entity_id, company_id: entry.company_id },
    relations: ['company', 'site', 'responsavel'],
  });

  return createPayload(ctx, {
    company_name: await resolveCompanyName(
      rdo?.company,
      entry.company_id,
      dataSource,
    ),
    site_name: rdo?.site?.nome?.trim() || null,
    document_date: toIsoDate(rdo?.data),
    status_label: formatStatusLabel(rdo?.status),
    cancelled: isCancelledStatus(rdo?.status),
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
  });
}

async function buildDefaultPayload(
  ctx: BuilderContext,
): Promise<PublicDocumentPayload> {
  return createPayload(ctx, {
    company_name: await resolveCompanyName(
      undefined,
      ctx.entry.company_id,
      ctx.dataSource,
    ),
    status_label: 'Emitido',
  });
}

const MODULE_PAYLOAD_BUILDERS: Record<
  DocumentRegistryEntry['module'],
  (ctx: BuilderContext) => Promise<PublicDocumentPayload>
> = {
  pt: buildPtPayload,
  training: buildTrainingPayload,
  apr: buildAprPayload,
  dds: buildDdsPayload,
  arr: buildArrPayload,
  did: buildDidPayload,
  epi: buildEpiPayload,
  report: buildReportPayload,
  photographic_report: buildPhotographicReportPayload,
  checklist: buildChecklistPayload,
  cat: buildCatPayload,
  dossier: buildDossierPayload,
  audit: buildAuditPayload,
  nonconformity: buildNonConformityPayload,
  rdo: buildRdoPayload,
};

export async function buildPublicDocumentPayload(deps: {
  entry: DocumentRegistryEntry;
  dataSource: DataSource;
  registryRepository: Repository<DocumentRegistryEntry>;
}): Promise<PublicDocumentPayload> {
  const { entry, dataSource, registryRepository } = deps;
  const ctx: BuilderContext = {
    entry,
    dataSource,
    registryRepository,
    type_label: TYPE_LABELS[entry.module] ?? 'Documento SST',
    code: entry.document_code || '',
    defaultDocDate: toIsoDate(entry.document_date),
    defaultEmittedAt:
      toIsoDate(entry.finalized_at) || toIsoDate(entry.created_at),
    file_hash: entry.file_hash || null,
  };

  const builder = MODULE_PAYLOAD_BUILDERS[entry.module] ?? buildDefaultPayload;
  return builder(ctx);
}
