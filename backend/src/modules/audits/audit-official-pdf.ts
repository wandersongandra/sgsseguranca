import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { getDocumentIsoCalendar } from '../../shared/utils/document-calendar.util';
import {
  applyStandardHeadersAndFooters,
  applyStandardInstitutionalHeader,
  applyStandardWinAnsiFallback,
  cleanWinAnsi,
  createStandardPdfContext,
  drawStandardAutoTable,
  drawStandardClosingBlock,
  drawStandardEvidenceGallery,
  drawStandardMetadataGrid,
  drawStandardNarrativeSection,
  extractCompanyCnpj,
  formatBrDate,
  formatBrDateTime,
  PT_PDF_LAYOUT,
  resolveCompanyNameWithoutCnpj,
  resolveSafeDisplayName,
  resolveStandardPdfLayout,
  STANDARD_PDF,
  type Rgb,
  type StandardHeaderOptions,
  type StandardPdfContext,
} from '../../shared/services/pdf-standard-jspdf';

type AutoTableFn = typeof autoTable;

// Espelho exato de complianceTheme + baseTone do navegador para paridade visual 0%
const AUDIT_TONE_BRAND: Rgb = [24, 81, 124];
const AUDIT_TONE_INFO: Rgb = [24, 101, 176];
const AUDIT_TONE_WARNING: Rgb = [180, 95, 20];
const AUDIT_TONE_DANGER: Rgb = [185, 28, 28];
const AUDIT_TONE_SUCCESS: Rgb = [27, 94, 62];
const AUDIT_TONE_MUTED: Rgb = [100, 116, 139];

const AUDIT_DANGER_TOKENS = [
  'critico',
  'critical',
  'alto risco',
  'risco alto',
  'nao conforme',
  'bloqueado',
  'atrasado',
  'expirado',
  'interditado',
  'interdicao',
  'vencido',
  'reprov',
  'nao atendido',
];

const AUDIT_WARNING_TOKENS = [
  'alto',
  'moderad',
  'medio',
  'em validacao',
  'parcial',
  'parcialmente',
  'vence hoje',
  'vence em',
  'pendente',
  'em andamento',
  'aguardando',
  'oportunidade de melhoria',
];

const AUDIT_SUCCESS_TOKENS = [
  'conforme',
  'aprovad',
  'encerrad',
  'baixo',
  'risco baixo',
  'regularizado',
  'ok',
  'sim',
  'valido',
  'concluid',
  'atendido',
];

const AUDIT_DATE_WARNING_DAYS = 7;
const AUDIT_DATE_INFO_DAYS = 14;

export type AuditPdfNonComplianceLike = {
  descricao?: string | null;
  requisito?: string | null;
  evidencia?: string | null;
  classificacao?: string | null;
};

export type AuditPdfActionPlanLike = {
  item?: string | null;
  acao?: string | null;
  responsavel?: string | null;
  prazo?: string | null;
  status?: string | null;
};

export type AuditPdfRiskLike = {
  perigo?: string | null;
  classificacao?: string | null;
  impactos?: string | null;
  medidas_controle?: string | null;
};

export type AuditPdfChecklistEvidenceLike = {
  id?: string | null;
  fileName?: string | null;
  mimeType?: string | null;
  size?: number | null;
  dataUrl?: string | null;
  capturedAt?: string | null;
  hash?: string | null;
};

export type AuditPdfChecklistAnswerLike = {
  sectionTitle?: string | null;
  question?: string | null;
  requirement?: string | null;
  criticality?: string | null;
  answer?: string | null;
  observation?: string | null;
  evidences?: AuditPdfChecklistEvidenceLike[] | null;
};

export type AuditPdfSource = {
  id?: string;
  titulo?: string | null;
  data_auditoria?: string | Date | null;
  document_code?: string | null;
  tipo_auditoria?: string | null;
  company_id?: string | null;
  site_id?: string | null;
  auditor_id?: string | null;
  company?: {
    id?: string;
    razao_social?: string | null;
    cnpj?: string | null;
  } | null;
  site?: {
    id?: string;
    nome?: string | null;
  } | null;
  auditor?: {
    id?: string;
    nome?: string | null;
  } | null;
  representantes_empresa?: string | null;
  objetivo?: string | null;
  escopo?: string | null;
  referencias?: string[] | null;
  metodologia?: string | null;
  caracterizacao?: {
    cnae?: string | null;
    grau_risco?: string | null;
    num_trabalhadores?: number | null;
    turnos?: string | null;
    atividades_principais?: string | null;
  } | null;
  documentos_avaliados?: string[] | null;
  resultados_conformidades?: string[] | null;
  resultados_nao_conformidades?: AuditPdfNonComplianceLike[] | null;
  resultados_observacoes?: string[] | null;
  resultados_oportunidades?: string[] | null;
  avaliacao_riscos?: AuditPdfRiskLike[] | null;
  plano_acao?: AuditPdfActionPlanLike[] | null;
  checklist_respostas?: AuditPdfChecklistAnswerLike[] | null;
  conclusao?: string | null;
  created_at?: string | Date | null;
  updated_at?: string | Date | null;
};

export type OfficialAuditPdfOptions = {
  code?: string;
  validationUrl?: string;
  isDraft?: boolean;
  logoDataUrl?: string | null;
  generatedAt?: string | Date;
  docFactory?: () => jsPDF;
  onDocCreated?: (doc: jsPDF) => void;
};

type CellHookLike = {
  section?: string;
  column: { index: number };
  cell: {
    raw?: unknown;
    styles: {
      textColor?: Rgb;
      fontStyle?: string;
    };
  };
};

function normalizeLookupKey(value?: string | null): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function slugifySegment(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
}

export function buildAuditDocumentCode(
  audit: Pick<AuditPdfSource, 'id' | 'titulo' | 'data_auditoria'> &
    Partial<Pick<AuditPdfSource, 'document_code'>>,
): string {
  if (audit.document_code?.trim()) return audit.document_code.trim();
  const candidateDate = audit.data_auditoria
    ? new Date(audit.data_auditoria)
    : new Date();
  const resolvedDate = Number.isNaN(candidateDate.getTime())
    ? new Date()
    : candidateDate;
  const calendar = getDocumentIsoCalendar(resolvedDate);
  const reference = audit.id
    ? audit.id.slice(0, 8).toUpperCase()
    : cleanWinAnsi(audit.titulo)
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(0, 8)
        .toUpperCase();
  return `AUD-${calendar?.isoYear ?? resolvedDate.getUTCFullYear()}-${String(
    calendar?.isoWeek ?? 1,
  ).padStart(2, '0')}-${reference || `${Date.now()}`.slice(-6)}`;
}

export function buildAuditPdfFilename(
  titulo?: string | null,
  date?: string | Date | null,
): string {
  const safeTitle =
    slugifySegment(cleanWinAnsi(titulo || 'AUDITORIA')).slice(0, 44) ||
    'AUDITORIA';
  const safeDate = formatBrDate(date).replace(/\//g, '-');
  return `AUDITORIA_${safeTitle}_${safeDate}.pdf`;
}

function joinBulletedList(
  values?: Array<string | null | undefined> | null,
): string | undefined {
  const normalized = (values ?? [])
    .map((value) => cleanWinAnsi(value).trim())
    .filter((value) => value.length > 0 && value !== '-');

  return normalized.length > 0
    ? normalized.map((value, index) => `${index + 1}. ${value}`).join('\n')
    : undefined;
}

function formatRiskEntries(
  values?: AuditPdfRiskLike[] | null,
): string | undefined {
  const normalized = (values ?? [])
    .map((item, index) => {
      const risk = {
        perigo: cleanWinAnsi(item.perigo).trim(),
        classificacao: cleanWinAnsi(item.classificacao).trim(),
        impactos: cleanWinAnsi(item.impactos).trim(),
        medidas_controle: cleanWinAnsi(item.medidas_controle).trim(),
      };
      return { index, risk };
    })
    .filter(({ risk }) =>
      Object.values(risk).some((value) => value.trim().length > 0),
    )
    .map(({ index, risk }) =>
      [
        `${index + 1}. Perigo: ${risk.perigo}`,
        `Classificação: ${risk.classificacao}`,
        `Impactos: ${risk.impactos}`,
        `Medidas de controle: ${risk.medidas_controle}`,
      ].join('\n'),
    );

  return normalized.length > 0 ? normalized.join('\n\n') : undefined;
}

function formatChecklistAnswer(value?: string | null): string {
  if (value === 'sim') return 'Sim';
  if (value === 'nao') return 'Não';
  return 'N/A';
}

function formatChecklistCriticality(value?: string | null): string {
  if (value === 'critica') return 'Crítica';
  if (value === 'alta') return 'Alta';
  if (value === 'media') return 'Média';
  if (value === 'baixa') return 'Baixa';
  return cleanWinAnsi(value);
}

function buildChecklistRows(values?: AuditPdfChecklistAnswerLike[] | null) {
  return (values ?? [])
    .filter((answer) => {
      const question = cleanWinAnsi(answer.question).trim();
      return question.length > 0 && question !== '-';
    })
    .map((answer, index) => ({
      item: `${index + 1}. ${cleanWinAnsi(answer.sectionTitle)}: ${cleanWinAnsi(answer.question)}`,
      requirement: cleanWinAnsi(answer.requirement),
      evidence: [
        `Resposta: ${formatChecklistAnswer(answer.answer)}`,
        answer.observation ? `Observação: ${answer.observation}` : undefined,
        answer.evidences?.length
          ? `Fotos anexadas: ${answer.evidences.length}`
          : undefined,
      ]
        .filter(Boolean)
        .join('\n'),
      classification: formatChecklistCriticality(answer.criticality),
    }));
}

function buildChecklistEvidenceItems(
  values?: AuditPdfChecklistAnswerLike[] | null,
) {
  return (values ?? []).flatMap((answer) =>
    (answer.evidences ?? [])
      .filter((evidence) =>
        cleanWinAnsi(evidence.dataUrl).startsWith('data:image/'),
      )
      .map((evidence) => ({
        title: `${cleanWinAnsi(answer.sectionTitle)} - ${cleanWinAnsi(answer.question)}`,
        description: [
          `Resposta: ${formatChecklistAnswer(answer.answer)}`,
          answer.observation ? `Obs.: ${answer.observation}` : undefined,
        ]
          .filter(Boolean)
          .join(' | '),
        meta: [
          cleanWinAnsi(evidence.fileName),
          cleanWinAnsi(answer.requirement),
          evidence.capturedAt
            ? `Capturada em: ${formatBrDate(evidence.capturedAt)}`
            : undefined,
        ]
          .filter(Boolean)
          .join(' | '),
        source: evidence.dataUrl ?? undefined,
      })),
  );
}

function parseSemanticDate(value: string): Date | null {
  const normalized = value.trim();
  if (!normalized) return null;

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(normalized);
  if (brMatch) {
    const [, d, m, y] = brMatch;
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  return null;
}

function normalizeDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function shouldApplyAuditSemantic(
  header: string,
  columnIndex: number,
  columns?: number[],
): boolean {
  if (Array.isArray(columns)) {
    return columns.includes(columnIndex);
  }
  const h = normalizeLookupKey(header);
  return (
    h.includes('status') ||
    h.includes('nivel') ||
    h.includes('classific') ||
    h.includes('prazo') ||
    h.includes('vencimento') ||
    h.includes('resposta') ||
    h.includes('risco') ||
    h.includes('criticidade')
  );
}

function resolveAuditSemanticCellStyle(
  value: string,
  headerValue: string,
  now: Date,
): { textColor: Rgb; fontStyle: 'bold' | 'normal' } | null {
  const v = normalizeLookupKey(value);
  const header = normalizeLookupKey(headerValue);

  if (header.includes('prazo') || header.includes('vencimento')) {
    const parsed = parseSemanticDate(value);
    if (parsed) {
      const msPerDay = 24 * 60 * 60 * 1000;
      const delta = Math.floor(
        (normalizeDay(parsed).getTime() - normalizeDay(now).getTime()) /
          msPerDay,
      );
      if (delta < 0) return { textColor: AUDIT_TONE_DANGER, fontStyle: 'bold' };
      if (delta === 0 || delta <= AUDIT_DATE_WARNING_DAYS) {
        return { textColor: AUDIT_TONE_WARNING, fontStyle: 'bold' };
      }
      if (delta <= AUDIT_DATE_INFO_DAYS) {
        return { textColor: AUDIT_TONE_INFO, fontStyle: 'bold' };
      }
      return { textColor: AUDIT_TONE_SUCCESS, fontStyle: 'bold' };
    }
  }

  if (AUDIT_DANGER_TOKENS.some((t) => v.includes(t))) {
    return { textColor: AUDIT_TONE_DANGER, fontStyle: 'bold' };
  }
  if (AUDIT_WARNING_TOKENS.some((t) => v.includes(t))) {
    return { textColor: AUDIT_TONE_WARNING, fontStyle: 'bold' };
  }
  if (AUDIT_SUCCESS_TOKENS.some((t) => v.includes(t))) {
    return { textColor: AUDIT_TONE_SUCCESS, fontStyle: 'bold' };
  }
  if (v === 'n/a' || v === 'na' || v === '-') {
    return { textColor: AUDIT_TONE_MUTED, fontStyle: 'normal' };
  }
  return null;
}

function createSemanticDidParseCell(
  head: string[],
  now: Date,
  columns?: number[],
) {
  return (data: CellHookLike) => {
    if (data.section !== 'body') return;
    const headerValue = String(head[data.column.index] ?? '');
    if (!shouldApplyAuditSemantic(headerValue, data.column.index, columns)) {
      return;
    }
    const raw = typeof data.cell.raw === 'string' ? data.cell.raw : '';
    const style = resolveAuditSemanticCellStyle(raw, headerValue, now);
    if (!style) return;
    data.cell.styles.textColor = style.textColor;
    data.cell.styles.fontStyle = style.fontStyle;
  };
}

function buildAuditContextFields(audit: AuditPdfSource, statusLabel: string) {
  const companyName = resolveCompanyNameWithoutCnpj(
    audit.company?.razao_social,
    audit.company?.cnpj,
  );
  const companyCnpj =
    extractCompanyCnpj(audit.company?.razao_social, audit.company?.cnpj) || '-';
  const nonConformitiesCount = audit.resultados_nao_conformidades?.length || 0;
  const actionPlanCount = audit.plano_acao?.length || 0;
  const ncTone: 'warning' | 'success' =
    nonConformitiesCount > 0 ? 'warning' : 'success';

  return [
    { label: 'Título', value: audit.titulo },
    { label: 'Tipo', value: audit.tipo_auditoria },
    { label: 'Data', value: formatBrDate(audit.data_auditoria) },
    { label: 'Status', value: statusLabel },
    { label: 'Empresa', value: companyName || '-' },
    { label: 'CNPJ', value: companyCnpj },
    { label: 'Auditor', value: audit.auditor?.nome },
    {
      label: 'Obra/Unidade',
      value: resolveSafeDisplayName(audit.site?.nome),
    },
    { label: 'Representantes', value: audit.representantes_empresa },
    {
      label: 'Não conformidades',
      value: String(nonConformitiesCount),
      tone: ncTone,
      textColor:
        nonConformitiesCount > 0 ? AUDIT_TONE_WARNING : AUDIT_TONE_SUCCESS,
    },
    { label: 'Plano de ação', value: String(actionPlanCount) },
  ];
}

function drawAuditComplianceTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  title: string,
  body: string[][],
  now: Date,
  columns: number[],
): void {
  if (!body.length) return;
  const head = ['Item', 'Requisito', 'Evidência', 'Classificação'];
  drawStandardAutoTable(ctx, autoTableFn, {
    title,
    head: [head],
    body,
    semanticColumns: false,
    overrides: {
      didParseCell: createSemanticDidParseCell(head, now, columns),
    },
  });
}

function drawAuditActionPlanTable(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  rows: AuditPdfActionPlanLike[],
  now: Date,
): void {
  if (!rows.length) return;
  const layout = resolveStandardPdfLayout(ctx);
  const tableWidth = layout.contentWidth;
  const actionColumnWidth = 88;
  const ownerColumnWidth = 34;
  const dueDateColumnWidth = 19;
  const statusColumnWidth =
    tableWidth - actionColumnWidth - ownerColumnWidth - dueDateColumnWidth;
  const head = ['Ação', 'Responsável', 'Prazo', 'Status'];

  drawStandardAutoTable(ctx, autoTableFn, {
    title: 'Plano de ação',
    head: [head],
    body: rows.map((item) => [
      `${cleanWinAnsi(item.item)} - ${cleanWinAnsi(item.acao)}`,
      cleanWinAnsi(item.responsavel),
      cleanWinAnsi(item.prazo),
      cleanWinAnsi(item.status),
    ]),
    semanticColumns: false,
    overrides: {
      tableWidth,
      styles: {
        font: 'helvetica',
        fontSize: 7.8,
        textColor: STANDARD_PDF.inkDark,
        lineColor: STANDARD_PDF.gridBorder,
        lineWidth: 0.18,
        cellPadding: 2.15,
        overflow: 'linebreak',
        valign: 'top',
      },
      columnStyles: {
        0: { cellWidth: actionColumnWidth },
        1: { cellWidth: ownerColumnWidth },
        2: { cellWidth: dueDateColumnWidth },
        3: { cellWidth: statusColumnWidth },
      },
      didParseCell: createSemanticDidParseCell(head, now),
    },
  });
}

export async function drawAuditBlueprint(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  audit: AuditPdfSource,
  code: string,
  validationUrl: string,
  options?: { statusLabel?: string; now?: Date },
): Promise<void> {
  const statusLabel = options?.statusLabel ?? 'Emitido';
  const now = options?.now ?? new Date();

  drawStandardMetadataGrid(
    ctx,
    'Contexto da auditoria',
    buildAuditContextFields(audit, statusLabel),
    2,
  );

  drawStandardMetadataGrid(
    ctx,
    'Caracterização operacional',
    [
      { label: 'CNAE', value: audit.caracterizacao?.cnae },
      { label: 'Grau de risco', value: audit.caracterizacao?.grau_risco },
      {
        label: 'Número de trabalhadores',
        value: audit.caracterizacao?.num_trabalhadores ?? null,
      },
      { label: 'Turnos', value: audit.caracterizacao?.turnos },
      {
        label: 'Atividades principais',
        value: audit.caracterizacao?.atividades_principais,
      },
    ],
    2,
  );

  drawStandardNarrativeSection(ctx, 'Objetivo', audit.objetivo);
  drawStandardNarrativeSection(ctx, 'Escopo', audit.escopo);
  drawStandardNarrativeSection(ctx, 'Metodologia', audit.metodologia);
  drawStandardNarrativeSection(
    ctx,
    'Referências consultadas',
    joinBulletedList(audit.referencias),
  );
  drawStandardNarrativeSection(
    ctx,
    'Documentos avaliados',
    joinBulletedList(audit.documentos_avaliados),
  );

  const checklistRows = buildChecklistRows(audit.checklist_respostas);
  if (checklistRows.length > 0) {
    drawAuditComplianceTable(
      ctx,
      autoTableFn,
      'Checklist de auditoria (Sim/Não/N/A)',
      checklistRows.map((row) => [
        row.item,
        row.requirement,
        row.evidence,
        row.classification,
      ]),
      now,
      [2, 3],
    );
  }

  await drawStandardEvidenceGallery(ctx, {
    title: 'Evidências fotográficas do checklist',
    items: buildChecklistEvidenceItems(audit.checklist_respostas),
    strict: false,
  });

  drawStandardNarrativeSection(
    ctx,
    'Conformidades identificadas',
    joinBulletedList(audit.resultados_conformidades),
  );

  drawAuditComplianceTable(
    ctx,
    autoTableFn,
    'Não conformidades identificadas',
    (audit.resultados_nao_conformidades || []).map((item, index) => [
      cleanWinAnsi(`NC ${index + 1}: ${item.descricao ?? ''}`),
      cleanWinAnsi(item.requisito),
      cleanWinAnsi(item.evidencia),
      cleanWinAnsi(item.classificacao),
    ]),
    now,
    [3],
  );

  drawStandardNarrativeSection(
    ctx,
    'Observações',
    joinBulletedList(audit.resultados_observacoes),
  );
  drawStandardNarrativeSection(
    ctx,
    'Oportunidades de melhoria',
    joinBulletedList(audit.resultados_oportunidades),
  );
  drawStandardNarrativeSection(
    ctx,
    'Avaliação de riscos',
    formatRiskEntries(audit.avaliacao_riscos),
  );

  drawAuditActionPlanTable(ctx, autoTableFn, audit.plano_acao || [], now);

  drawStandardNarrativeSection(ctx, 'Parecer final', audit.conclusao);

  await drawStandardClosingBlock(ctx, {
    code,
    validationUrl,
    title: 'Validação e autenticidade',
    subtitle: 'Confira esta auditoria pelo QR Code ou pelo link.',
    accentColor: AUDIT_TONE_BRAND,
    isDraft: Boolean(ctx.isDraft),
  });
}

export async function generateOfficialAuditPdf(
  audit: AuditPdfSource,
  options?: OfficialAuditPdfOptions,
): Promise<{ buffer: Buffer; filename: string }> {
  const isDraft = options?.isDraft === true;
  const code = options?.code?.trim() || buildAuditDocumentCode(audit);
  const validationUrl = isDraft
    ? ''
    : String(options?.validationUrl ?? '').trim();

  if (!isDraft && !validationUrl) {
    throw new Error(
      'URL de validação pública obrigatória para gerar o PDF oficial da auditoria.',
    );
  }

  const statusLabel = isDraft ? 'Rascunho' : 'Emitido';
  const generatedAt = options?.generatedAt ?? new Date();
  const doc = options?.docFactory
    ? options.docFactory()
    : new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  options?.onDocCreated?.(doc);
  applyStandardWinAnsiFallback(doc);

  const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
  ctx.isDraft = isDraft;
  const layout = resolveStandardPdfLayout(ctx);

  const companyName = resolveCompanyNameWithoutCnpj(
    audit.company?.razao_social,
    audit.company?.cnpj,
  );
  const headerOptions: StandardHeaderOptions = {
    title: 'RELATÓRIO DE AUDITORIA',
    code,
    isDocumentNumber: false,
    date: formatBrDate(audit.data_auditoria),
    dateLabel: 'Data',
    status: statusLabel,
    version: '1',
    companyName: cleanWinAnsi(companyName),
    logoBase64: options?.logoDataUrl ?? null,
    isDraft: ctx.isDraft,
    margin: layout.margin,
    contentWidth: layout.contentWidth,
    variant: 'pt',
  };
  ctx.y = applyStandardInstitutionalHeader(ctx, headerOptions);

  const now = generatedAt instanceof Date ? generatedAt : new Date(generatedAt);
  await drawAuditBlueprint(ctx, autoTable, audit, code, validationUrl, {
    statusLabel,
    now: Number.isNaN(now.getTime()) ? new Date() : now,
  });

  applyStandardHeadersAndFooters(ctx, headerOptions, {
    code,
    generatedAt: formatBrDateTime(generatedAt, {
      defaultMidnightForDateOnly: true,
    }),
    isDraft: ctx.isDraft,
    skipHeader: true,
    drawWatermark: ctx.isDraft,
  });

  const filename = buildAuditPdfFilename(audit.titulo, audit.data_auditoria);
  const buffer = Buffer.from(doc.output('arraybuffer'));
  return { buffer, filename };
}
