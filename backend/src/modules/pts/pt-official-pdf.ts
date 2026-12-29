import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  applyStandardHeadersAndFooters,
  applyStandardInstitutionalHeader,
  applyStandardWinAnsiFallback,
  cleanWinAnsi,
  createStandardPdfContext,
  drawStandardAutoTable,
  drawStandardChecklistTable,
  drawStandardClosingBlock,
  drawStandardEvidenceGallery,
  drawStandardMetadataGrid,
  drawStandardNarrativeSection,
  drawStandardParticipantTable,
  extractCompanyCnpj,
  formatBrDate,
  formatBrDateTime,
  PT_PDF_LAYOUT,
  resolveCompanyNameWithoutCnpj,
  resolveStandardPdfLayout,
  type StandardHeaderOptions,
  type StandardMetadataField,
  type StandardPdfContext,
  type StandardSignatureEntry,
} from '../../shared/services/pdf-standard-jspdf';
import { resolveServerSignatureTypeLabel } from '../../shared/services/pdf-signature-labels';
import {
  PtChecklistFieldName,
  PtChecklistItemLike,
  summarizePtChecklistSection,
} from './pt-checklist-rules';
import {
  formatCountLabel,
  getPtReadinessDisplay,
  isClosedPtStatus,
} from './pt-display';

type AutoTableFn = typeof autoTable;

const RESIDUAL_RISK_LABELS: Record<string, string> = {
  low: 'Baixo',
  baixo: 'Baixo',
  medium: 'Médio',
  medio: 'Médio',
  high: 'Alto',
  alto: 'Alto',
  critical: 'Crítico',
  critico: 'Crítico',
  aceitavel: 'Aceitável',
  atencao: 'Atenção',
  substancial: 'Substancial',
};

function formatPtResidualRiskLabel(
  value?: string | number | null,
  fallback = '-',
): string {
  if (value === undefined || value === null || value === '') return fallback;
  const raw = String(value).trim();
  if (!raw) return fallback;
  const key = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return RESIDUAL_RISK_LABELS[key] ?? cleanWinAnsi(raw);
}

function formatPtDateTime(value?: string | Date | null): string {
  return formatBrDateTime(value, { defaultMidnightForDateOnly: true });
}

function slugifyPtPdfSegment(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toUpperCase();
}

function buildPtPdfFilename(
  title: string,
  date?: string | Date | null,
): string {
  const safeTitle = slugifyPtPdfSegment(title || 'PT').slice(0, 44) || 'PT';
  const safeDate = formatBrDate(date).replace(/\//g, '-');
  return `PT_${safeTitle}_${safeDate}.pdf`;
}

export type PtPdfChecklistItem = PtChecklistItemLike & {
  secao?: 'basica' | 'adicional';
};

export type PtPdfEvidencePhoto = {
  ref?: string;
  fase: string;
  legenda?: string;
  uploaded_at?: string | Date | null;
};

export type PtPdfAtmosphericReading = {
  id?: string;
  hora?: string;
  oxigenio?: number;
  inflamaveis_lel?: number;
  co?: number;
  h2s?: number;
  instrumento?: string;
  responsavel?: string;
};

export type PtPdfSignatureInput = {
  id?: string;
  user_id?: string | null;
  type?: string | null;
  signature_data?: string | null;
  signature_hash?: string | null;
  signed_at?: string | Date | null;
  created_at?: string | Date | null;
  user?: {
    nome?: string | null;
    funcao?: string | null;
  } | null;
};

export type PtPdfSource = {
  id: string;
  numero?: string | null;
  titulo?: string | null;
  descricao?: string | null;
  data_hora_inicio?: string | Date | null;
  data_hora_fim?: string | Date | null;
  status?: string | null;
  company_id?: string | null;
  company?: {
    razao_social?: string | null;
    cnpj?: string | null;
    logo_url?: string | null;
  } | null;
  site_id?: string | null;
  site?: { nome?: string | null } | null;
  apr_id?: string | null;
  apr?: { numero?: string | null; titulo?: string | null } | null;
  responsavel_id?: string | null;
  responsavel?: { nome?: string | null } | null;
  executantes?: Array<{
    id?: string | null;
    nome?: string | null;
    funcao?: string | null;
  }> | null;
  trabalho_altura?: boolean;
  espaco_confinado?: boolean;
  trabalho_quente?: boolean;
  eletricidade?: boolean;
  escavacao?: boolean;
  initial_risk?: string | number | null;
  residual_risk?: string | null;
  probability?: number | null;
  severity?: number | null;
  exposure?: number | null;
  control_evidence?: boolean;
  control_description?: string | null;
  contato_emergencia?: string | null;
  ponto_encontro?: string | null;
  vigia?: { nome?: string | null } | null;
  vigia_nome?: string | null;
  plano_resgate?: string | null;
  epis_obrigatorios?: string[] | null;
  analise_risco_rapida_checklist?: PtPdfChecklistItem[] | null;
  analise_risco_rapida_observacoes?: string | null;
  recomendacoes_gerais_checklist?: PtPdfChecklistItem[] | null;
  trabalho_altura_checklist?: PtPdfChecklistItem[] | null;
  trabalho_eletrico_checklist?: PtPdfChecklistItem[] | null;
  trabalho_quente_checklist?: PtPdfChecklistItem[] | null;
  trabalho_espaco_confinado_checklist?: PtPdfChecklistItem[] | null;
  trabalho_escavacao_checklist?: PtPdfChecklistItem[] | null;
  medicoes_atmosfericas?: PtPdfAtmosphericReading[] | null;
  fotos_evidencia?: PtPdfEvidencePhoto[] | null;
  encerrado_por?: { nome?: string | null } | null;
  data_hora_real_fim?: string | Date | null;
  condicao_area_encerramento?: string | null;
  observacoes_encerramento?: string | null;
  aprovado_por_id?: string | null;
  aprovado_em?: string | Date | null;
  aprovado_motivo?: string | null;
  reprovado_por_id?: string | null;
  reprovado_em?: string | Date | null;
  reprovado_motivo?: string | null;
  auditado_por_id?: string | null;
  auditado_por?: { nome?: string | null } | null;
  data_auditoria?: string | Date | null;
  resultado_auditoria?: string | null;
  notas_auditoria?: string | null;
  final_pdf_hash_sha256?: string | null;
  created_at?: string | Date | null;
};

export type PtBlueprintOptions = {
  resolveEvidencePhotoDataUrl?: (photoIndex: number) => Promise<string | null>;
  finalPdfHash?: string | null;
};

export type OfficialPtPdfOptions = PtBlueprintOptions & {
  code?: string;
  validationCode?: string;
  validationUrl?: string;
  isDraft?: boolean;
  logoDataUrl?: string | null;
  generatedAt?: Date | string;
  docFactory?: () => jsPDF;
  onDocCreated?: (doc: jsPDF) => void;
};

type PtChecklistGroup = {
  title: string;
  field: PtChecklistFieldName;
  enabled: boolean;
  items?: PtPdfChecklistItem[];
};

type PtReadinessBlocker = {
  issue: string;
  action: string;
};

type PtReadinessSummary = {
  blockers: PtReadinessBlocker[];
  unanswered: number;
  adverse: number;
  pendingSignatures: number;
  requiredSignatureCount: number;
  signedCount: number;
  beforeEvidenceCount: number;
  atmosphericReadingsCount: number;
  selectedActivities: string[];
  ready: boolean;
  monitoringLabel: string;
};

const PT_EVIDENCE_FASE_LABELS: Record<string, string> = {
  antes: 'Antes da atividade',
  durante: 'Durante a atividade',
  depois: 'Depois da atividade',
};

export function buildPtDocumentCode(
  pt: Pick<
    PtPdfSource,
    'id' | 'numero' | 'titulo' | 'data_hora_inicio' | 'created_at'
  >,
): string {
  const numero = String(pt.numero ?? '').trim();
  if (numero) {
    return numero;
  }

  const rawDate = pt.data_hora_inicio ?? pt.created_at;
  const candidateDate = rawDate ? new Date(rawDate) : new Date();
  const year = Number.isNaN(candidateDate.getTime())
    ? new Date().getFullYear()
    : candidateDate.getFullYear();
  const reference = String(pt.id || pt.titulo || 'PT')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-8)
    .toUpperCase();

  return `PT-${year}-${reference || String(Date.now()).slice(-6)}`;
}

function hasMeaningfulChecklistContent(items?: PtPdfChecklistItem[]): boolean {
  return (
    items?.some(
      (item) => Boolean(item.resposta) || Boolean(item.justificativa?.trim()),
    ) ?? false
  );
}

function buildCriticality(pt: PtPdfSource): string {
  const hazardCount = [
    pt.trabalho_altura,
    pt.espaco_confinado,
    pt.trabalho_quente,
    pt.eletricidade,
    pt.escavacao,
  ].filter(Boolean).length;

  if (hazardCount >= 2) return 'Crítica (atividades simultâneas)';
  if (hazardCount === 1) return 'Alta';
  return 'Padrão';
}

function resolveVisibleChecklistGroups(pt: PtPdfSource): PtChecklistGroup[] {
  const groups: PtChecklistGroup[] = [
    {
      title: 'Checklist trabalho em altura',
      field: 'trabalho_altura_checklist',
      enabled: Boolean(pt.trabalho_altura),
      items: pt.trabalho_altura_checklist ?? undefined,
    },
    {
      title: 'Checklist trabalho elétrico',
      field: 'trabalho_eletrico_checklist',
      enabled: Boolean(pt.eletricidade),
      items: pt.trabalho_eletrico_checklist ?? undefined,
    },
    {
      title: 'Checklist trabalho a quente',
      field: 'trabalho_quente_checklist',
      enabled: Boolean(pt.trabalho_quente),
      items: pt.trabalho_quente_checklist ?? undefined,
    },
    {
      title: 'Checklist espaço confinado',
      field: 'trabalho_espaco_confinado_checklist',
      enabled: Boolean(pt.espaco_confinado),
      items: pt.trabalho_espaco_confinado_checklist ?? undefined,
    },
    {
      title: 'Checklist escavação',
      field: 'trabalho_escavacao_checklist',
      enabled: Boolean(pt.escavacao),
      items: pt.trabalho_escavacao_checklist ?? undefined,
    },
  ];
  const hasSelectedActivity = groups.some((group) => group.enabled);
  return groups.filter((group) => {
    if (!group.items?.length) return false;
    if (group.enabled) return true;
    return !hasSelectedActivity && hasMeaningfulChecklistContent(group.items);
  });
}

function normalizeAnswer(value?: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function resolveAtmosphericMonitoringLabel(
  items?: PtPdfChecklistItem[],
): string {
  const checklist = items || [];
  const findAnswer = (id: string) =>
    normalizeAnswer(checklist.find((item) => item.id === id)?.resposta);

  if (findAnswer('monitoramento_continuo') === 'sim') return 'Contínuo';
  if (findAnswer('monitoramento_periodico') === 'sim') return 'Periódico';
  if (findAnswer('monitoramento_durante') === 'sim') {
    return 'Durante a atividade';
  }
  return 'Não definido no checklist';
}

function collectSelectedActivities(pt: PtPdfSource): string[] {
  const labels: Array<[boolean | undefined, string]> = [
    [pt.trabalho_altura, 'Trabalho em altura'],
    [pt.espaco_confinado, 'Espaço confinado'],
    [pt.trabalho_quente, 'Trabalho a quente'],
    [pt.eletricidade, 'Eletricidade'],
    [pt.escavacao, 'Escavação'],
  ];
  return labels
    .filter(([enabled]) => Boolean(enabled))
    .map(([, label]) => label);
}

function countSignatureProgress(
  pt: PtPdfSource,
  signatures: PtPdfSignatureInput[],
): { required: number; signed: number; pending: number } {
  const workerIds = [
    pt.responsavel_id,
    ...(pt.executantes || []).map((executante) => executante.id),
  ].filter(Boolean) as string[];
  const uniqueWorkerIds = Array.from(new Set(workerIds));
  const signedIds = new Set(
    signatures
      .map((signature) => signature.user_id)
      .filter((userId): userId is string => Boolean(userId)),
  );
  const signed = uniqueWorkerIds.filter((userId) =>
    signedIds.has(userId),
  ).length;
  return {
    required: uniqueWorkerIds.length,
    signed,
    pending: Math.max(0, uniqueWorkerIds.length - signed),
  };
}

function appendCoreFieldBlockers(
  pt: PtPdfSource,
  selectedActivities: string[],
  pendingSignatures: number,
  beforeEvidenceCount: number,
  blockers: PtReadinessBlocker[],
): void {
  const rules: Array<[boolean, string, string]> = [
    [
      !String(pt.numero || '').trim(),
      'Número da PT ausente.',
      'Definir o número operacional antes da emissão.',
    ],
    [
      !String(pt.titulo || '').trim(),
      'Título da atividade ausente.',
      'Informar um título claro para a frente de serviço.',
    ],
    [
      !pt.site_id,
      'Obra/site não definido.',
      'Vincular a PT a uma obra válida do tenant.',
    ],
    [
      !pt.responsavel_id,
      'Responsável de liberação ausente.',
      'Definir o responsável que autoriza a atividade.',
    ],
    [
      selectedActivities.length === 0,
      'Nenhum tipo de trabalho crítico selecionado.',
      'Marcar os tipos de trabalho aplicáveis ou classificar a PT como geral.',
    ],
    [
      (pt.executantes?.length || 0) === 0,
      'Sem executantes vinculados.',
      'Vincular a equipe executante antes da liberação.',
    ],
    [
      pendingSignatures > 0,
      `${formatCountLabel(pendingSignatures, 'assinatura pendente', 'assinaturas pendentes')}.`,
      'Coletar todas as assinaturas obrigatórias da equipe e do responsável.',
    ],
    [
      beforeEvidenceCount === 0,
      'Sem evidência fotográfica da condição inicial.',
      'Anexar ao menos uma evidência da área antes do início.',
    ],
  ];

  for (const [condition, issue, action] of rules) {
    if (condition) blockers.push({ issue, action });
  }
}

function appendNr33AndChecklistBlockers(
  pt: PtPdfSource,
  atmosphericReadingsCount: number,
  rapidRiskSummary: { unanswered: number; adverse: number },
  unanswered: number,
  adverse: number,
  blockers: PtReadinessBlocker[],
): void {
  const vigiaName = String(pt.vigia?.nome || pt.vigia_nome || '').trim();
  const rules: Array<[boolean, string, string]> = [
    [
      Boolean(pt.espaco_confinado) && atmosphericReadingsCount === 0,
      'Espaço confinado sem leitura atmosférica registrada.',
      'Registrar medições antes da entrada e manter monitoramento durante a atividade.',
    ],
    [
      Boolean(pt.espaco_confinado) &&
        !String(pt.contato_emergencia || '').trim(),
      'Contato de emergência ausente para NR-33.',
      'Informar brigada, telefone ou ramal de acionamento.',
    ],
    [
      Boolean(pt.espaco_confinado) && !String(pt.plano_resgate || '').trim(),
      'Plano de resgate ausente para NR-33.',
      'Descrever o método de resgate e a equipe de apoio.',
    ],
    [
      Boolean(pt.espaco_confinado) && !vigiaName,
      'Vigia NR-33 não identificado.',
      'Definir vigia dedicado sem atividade concorrente.',
    ],
    [
      rapidRiskSummary.adverse > 0 || rapidRiskSummary.unanswered > 0,
      'Há pendências ou respostas bloqueantes na análise rápida.',
      'Corrigir os itens impeditivos ou registrar a medida de controle no próprio item.',
    ],
    [
      unanswered > 0,
      `${formatCountLabel(unanswered, 'item de checklist sem resposta', 'itens de checklist sem resposta')}.`,
      'Concluir os itens pendentes antes da liberação final.',
    ],
    [
      adverse > 0,
      `${formatCountLabel(adverse, 'resposta bloqueante exige revisão', 'respostas bloqueantes exigem revisão')} (medida de controle ou motivo de N/A).`,
      "Revisar os itens marcados com bloqueio, preencher a medida de controle ou justificar 'Não aplicável'.",
    ],
  ];

  for (const [condition, issue, action] of rules) {
    if (condition) blockers.push({ issue, action });
  }
}

function buildReadinessSummary(
  pt: PtPdfSource,
  visibleChecklistGroups: PtChecklistGroup[],
  signatures: PtPdfSignatureInput[],
): PtReadinessSummary {
  const selectedActivities = collectSelectedActivities(pt);
  const summarize = (
    field: PtChecklistFieldName,
    items?: PtPdfChecklistItem[],
  ) =>
    summarizePtChecklistSection(field, items, pt, {
      includeMissingCatalogItems: false,
    });

  const checklistSummaries = visibleChecklistGroups.map((group) =>
    summarize(group.field, group.items),
  );
  const rapidRiskSummary = summarize(
    'analise_risco_rapida_checklist',
    pt.analise_risco_rapida_checklist ?? undefined,
  );
  const recommendationSummary = summarize(
    'recomendacoes_gerais_checklist',
    pt.recomendacoes_gerais_checklist ?? undefined,
  );

  const unanswered =
    rapidRiskSummary.unanswered +
    recommendationSummary.unanswered +
    checklistSummaries.reduce((total, item) => total + item.unanswered, 0);
  const adverse =
    rapidRiskSummary.adverse +
    recommendationSummary.adverse +
    checklistSummaries.reduce((total, item) => total + item.adverse, 0);

  const signatureProgress = countSignatureProgress(pt, signatures);
  const beforeEvidenceCount =
    pt.fotos_evidencia?.filter((photo) => photo.fase === 'antes').length || 0;
  const atmosphericReadingsCount = pt.medicoes_atmosfericas?.length || 0;
  const blockers: PtReadinessBlocker[] = [];

  appendCoreFieldBlockers(
    pt,
    selectedActivities,
    signatureProgress.pending,
    beforeEvidenceCount,
    blockers,
  );
  appendNr33AndChecklistBlockers(
    pt,
    atmosphericReadingsCount,
    rapidRiskSummary,
    unanswered,
    adverse,
    blockers,
  );

  return {
    blockers,
    unanswered,
    adverse,
    pendingSignatures: signatureProgress.pending,
    requiredSignatureCount: signatureProgress.required,
    signedCount: signatureProgress.signed,
    beforeEvidenceCount,
    atmosphericReadingsCount,
    selectedActivities,
    ready: blockers.length === 0,
    monitoringLabel: resolveAtmosphericMonitoringLabel(
      pt.trabalho_espaco_confinado_checklist ?? undefined,
    ),
  };
}

function renderRapidRiskAndRecommendations(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  pt: PtPdfSource,
): void {
  const rapidRiskItems = pt.analise_risco_rapida_checklist ?? [];
  const rapidRiskSections: Array<{
    title: string;
    secao: 'basica' | 'adicional';
  }> = [
    { title: 'Análise de risco rápida — Verificações', secao: 'basica' },
    {
      title: 'Análise de risco rápida — Verificações adicionais',
      secao: 'adicional',
    },
  ];
  for (const section of rapidRiskSections) {
    const items = rapidRiskItems.filter((item) => item.secao === section.secao);
    if (!items.length) continue;
    drawStandardChecklistTable(
      ctx,
      autoTableFn,
      section.title,
      items.map((item) => ({
        question: item.pergunta,
        answer: item.resposta,
        justification: item.justificativa,
      })),
    );
  }
  if (pt.analise_risco_rapida_observacoes) {
    drawStandardNarrativeSection(
      ctx,
      'Análise de risco rápida — Observações',
      pt.analise_risco_rapida_observacoes,
    );
  }

  const recomendacoesItems = pt.recomendacoes_gerais_checklist ?? [];
  if (recomendacoesItems.length) {
    drawStandardChecklistTable(
      ctx,
      autoTableFn,
      'Recomendações gerais',
      recomendacoesItems.map((item) => ({
        question: item.pergunta,
        answer: item.resposta,
        justification: item.justificativa,
      })),
    );
  }
}

function renderChecklistGroups(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  visibleChecklistGroups: PtChecklistGroup[],
): void {
  for (const group of visibleChecklistGroups) {
    const items = group.items ?? [];
    const sections = Array.from(
      new Set(items.map((item) => item.section).filter(Boolean)),
    ) as string[];

    if (!sections.length) {
      drawStandardChecklistTable(
        ctx,
        autoTableFn,
        group.title,
        items.map((item) => ({
          question: item.pergunta,
          answer: item.resposta,
          justification: item.justificativa,
        })),
      );
      continue;
    }

    for (const section of sections) {
      drawStandardChecklistTable(
        ctx,
        autoTableFn,
        `${group.title} — ${cleanWinAnsi(section)}`,
        items
          .filter((item) => item.section === section)
          .map((item) => ({
            question: item.pergunta,
            answer: item.resposta,
            justification: item.justificativa,
          })),
      );
    }

    const unsectioned = items.filter((item) => !item.section);
    if (unsectioned.length) {
      drawStandardChecklistTable(
        ctx,
        autoTableFn,
        group.title,
        unsectioned.map((item) => ({
          question: item.pergunta,
          answer: item.resposta,
          justification: item.justificativa,
        })),
      );
    }
  }
}

function renderEmergencySection(
  ctx: StandardPdfContext,
  pt: PtPdfSource,
): void {
  const vigiaLabel = pt.vigia?.nome || pt.vigia_nome;
  const fireWatchLabel = pt.trabalho_quente
    ? 'Previsto pelo checklist de trabalho a quente'
    : undefined;
  const hasEmergencyInfo = Boolean(
    pt.trabalho_altura ||
    pt.contato_emergencia ||
    pt.ponto_encontro ||
    vigiaLabel ||
    fireWatchLabel ||
    pt.epis_obrigatorios?.length ||
    pt.plano_resgate,
  );
  if (!hasEmergencyInfo) return;

  drawStandardMetadataGrid(
    ctx,
    'Emergência, resgate e EPIs',
    [
      { label: 'Contato de emergência', value: pt.contato_emergencia },
      { label: 'Ponto de encontro', value: pt.ponto_encontro },
      { label: 'Vigia NR-33', value: vigiaLabel },
      { label: 'Vigia de incêndio', value: fireWatchLabel },
      {
        label: 'EPIs obrigatórios',
        value: pt.epis_obrigatorios?.length
          ? pt.epis_obrigatorios.join(' • ')
          : undefined,
      },
    ],
    2,
  );
  if (pt.plano_resgate) {
    drawStandardNarrativeSection(ctx, 'Plano de resgate', pt.plano_resgate);
  }
}

function renderAtmosphericSection(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  pt: PtPdfSource,
  monitoringLabel: string,
): void {
  if (!pt.espaco_confinado || !pt.medicoes_atmosfericas?.length) return;
  const readings = pt.medicoes_atmosfericas;
  const firstReading = readings[0];
  const lastReading = readings[readings.length - 1];
  const { contentWidth: tableWidth } = resolveStandardPdfLayout(ctx);

  drawStandardMetadataGrid(
    ctx,
    'Controle atmosférico e monitoramento',
    [
      { label: 'Leituras registradas', value: readings.length },
      { label: 'Regime de monitoramento', value: monitoringLabel },
      {
        label: 'Primeira leitura',
        value: firstReading
          ? `${cleanWinAnsi(firstReading.hora)} • ${cleanWinAnsi(firstReading.responsavel)}`
          : undefined,
      },
      {
        label: 'Última leitura',
        value: lastReading
          ? `${cleanWinAnsi(lastReading.hora)} • ${cleanWinAnsi(lastReading.responsavel)}`
          : undefined,
      },
    ],
    2,
  );

  drawStandardAutoTable(ctx, autoTableFn, {
    title: 'Medições atmosféricas (NR-33)',
    head: [
      [
        '#',
        'Hora',
        'O2 (%)',
        'LEL (%)',
        'CO (ppm)',
        'H2S (ppm)',
        'Instrumento',
        'Responsável',
      ],
    ],
    body: readings.map((reading, index) => [
      index + 1,
      cleanWinAnsi(reading.hora),
      reading.oxigenio ?? '-',
      reading.inflamaveis_lel ?? '-',
      reading.co ?? '-',
      reading.h2s ?? '-',
      cleanWinAnsi(reading.instrumento),
      cleanWinAnsi(reading.responsavel),
    ]),
    semanticColumns: false,
    overrides: {
      tableWidth,
      styles: { fontSize: 7.4, cellPadding: 2 },
      columnStyles: {
        0: { cellWidth: 7 },
        1: { cellWidth: 13 },
        2: { cellWidth: 14 },
        3: { cellWidth: 14 },
        4: { cellWidth: 18 },
        5: { cellWidth: 18 },
        6: { cellWidth: 43 },
        7: { cellWidth: tableWidth - 127 },
      },
    },
  });

  drawStandardNarrativeSection(
    ctx,
    'Critério operacional de parada',
    'Qualquer alteração de atmosfera, perda de ventilação, falha de comunicação ou mudança relevante de cenário exige interrupção imediata, evacuação segura e revalidação da PT/APR antes do reinício.',
  );
}

function renderClosureDetails(ctx: StandardPdfContext, pt: PtPdfSource): void {
  if (pt.status !== 'Encerrada') return;

  drawStandardMetadataGrid(
    ctx,
    'Encerramento e devolução da área',
    [
      { label: 'Encerrado por', value: pt.encerrado_por?.nome },
      {
        label: 'Término real',
        value: pt.data_hora_real_fim
          ? formatPtDateTime(pt.data_hora_real_fim)
          : undefined,
      },
      {
        label: 'Condição da área',
        value: pt.condicao_area_encerramento,
      },
    ],
    2,
  );
  if (pt.observacoes_encerramento) {
    drawStandardNarrativeSection(
      ctx,
      'Observações de encerramento',
      pt.observacoes_encerramento,
    );
  }
}

function renderApprovalChainSection(
  ctx: StandardPdfContext,
  pt: PtPdfSource,
): void {
  if (!pt.aprovado_por_id && !pt.reprovado_por_id) return;

  const entries: Array<[boolean, StandardMetadataField]> = [
    [
      Boolean(pt.aprovado_por_id),
      { label: 'Aprovado por (ID)', value: pt.aprovado_por_id },
    ],
    [
      Boolean(pt.aprovado_em),
      { label: 'Aprovado em', value: formatPtDateTime(pt.aprovado_em) },
    ],
    [
      Boolean(pt.aprovado_motivo),
      { label: 'Motivo da aprovação', value: pt.aprovado_motivo },
    ],
    [
      Boolean(pt.reprovado_por_id),
      { label: 'Reprovado por (ID)', value: pt.reprovado_por_id },
    ],
    [
      Boolean(pt.reprovado_em),
      { label: 'Reprovado em', value: formatPtDateTime(pt.reprovado_em) },
    ],
    [
      Boolean(pt.reprovado_motivo),
      { label: 'Motivo da reprovação', value: pt.reprovado_motivo },
    ],
  ];

  const approvalFields = entries
    .filter(([present]) => present)
    .map(([, field]) => field);

  if (approvalFields.length) {
    drawStandardMetadataGrid(ctx, 'Cadeia de aprovação', approvalFields, 2);
  }
}

function renderSecurityAuditSection(
  ctx: StandardPdfContext,
  pt: PtPdfSource,
): void {
  if (!pt.auditado_por_id && !pt.data_auditoria) return;

  const auditor = pt.auditado_por?.nome || pt.auditado_por_id;
  const entries: Array<[boolean, StandardMetadataField]> = [
    [Boolean(auditor), { label: 'Auditado por', value: auditor }],
    [
      Boolean(pt.data_auditoria),
      { label: 'Data da auditoria', value: formatBrDate(pt.data_auditoria) },
    ],
    [
      Boolean(pt.resultado_auditoria),
      { label: 'Resultado', value: pt.resultado_auditoria },
    ],
  ];

  const auditFields = entries
    .filter(([present]) => present)
    .map(([, field]) => field);

  if (auditFields.length) {
    drawStandardMetadataGrid(ctx, 'Auditoria de segurança', auditFields, 2);
  }
  if (pt.notas_auditoria) {
    drawStandardNarrativeSection(ctx, 'Notas de auditoria', pt.notas_auditoria);
  }
}

function renderClosureAndAuditSections(
  ctx: StandardPdfContext,
  pt: PtPdfSource,
): void {
  renderClosureDetails(ctx, pt);
  renderApprovalChainSection(ctx, pt);
  renderSecurityAuditSection(ctx, pt);
}

function mapSignatureEntries(
  signatures: PtPdfSignatureInput[],
): StandardSignatureEntry[] {
  return signatures.map((signature) => {
    const role = String(signature.user?.funcao || '').trim();
    return {
      label: resolveServerSignatureTypeLabel(signature.type),
      name: cleanWinAnsi(signature.user?.nome || 'Signatário'),
      role: role ? cleanWinAnsi(role) : '',
      date: formatPtDateTime(signature.signed_at || signature.created_at),
      imageData: signature.signature_data ?? null,
      signatureType: signature.type ?? undefined,
      signatureHash: signature.signature_hash ?? null,
    };
  });
}

function renderIdentificationAndReadinessSections(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  pt: PtPdfSource,
  readiness: PtReadinessSummary,
  checklistTotal: number,
): void {
  const isClosed = isClosedPtStatus(pt.status);
  const readinessDisplay = getPtReadinessDisplay(pt.status, readiness.ready);
  const validityWindow = `${formatPtDateTime(pt.data_hora_inicio)} até ${formatPtDateTime(pt.data_hora_fim)}`;

  drawStandardMetadataGrid(
    ctx,
    'Identificação e liberação',
    [
      {
        label: 'Empresa',
        value:
          resolveCompanyNameWithoutCnpj(
            pt.company?.razao_social,
            pt.company?.cnpj,
          ) || '-',
      },
      {
        label: 'CNPJ',
        value:
          extractCompanyCnpj(pt.company?.razao_social, pt.company?.cnpj) || '-',
      },
      { label: 'Número', value: pt.numero },
      { label: 'Título', value: pt.titulo },
      { label: 'Site/Obra', value: pt.site?.nome },
      { label: 'Responsável', value: pt.responsavel?.nome },
      { label: 'Criticidade', value: buildCriticality(pt) },
      { label: 'Vigência', value: validityWindow },
      { label: 'Status', value: pt.status },
      ...(isClosed
        ? []
        : [{ label: 'Prontidão', value: readinessDisplay.statusLabel }]),
      {
        label: 'Assinaturas',
        value: `${readiness.signedCount}/${readiness.requiredSignatureCount || 0}`,
      },
    ],
    2,
  );

  drawStandardMetadataGrid(
    ctx,
    'Prontidão operacional',
    [
      {
        label: 'Atividades críticas',
        value: readiness.selectedActivities.length
          ? readiness.selectedActivities.join(' • ')
          : 'PT geral',
      },
      {
        label: 'Checklist respondido',
        value: `${checklistTotal - readiness.unanswered}/${checklistTotal || 0}`,
      },
      { label: 'Respostas críticas', value: readiness.adverse },
      { label: 'Assinaturas pendentes', value: readiness.pendingSignatures },
      {
        label: 'Evidências fase inicial',
        value: readiness.beforeEvidenceCount,
      },
      { label: 'Leituras NR-33', value: readiness.atmosphericReadingsCount },
    ],
    3,
  );

  if (!readinessDisplay.suppressBlockers && readiness.blockers.length) {
    const { contentWidth } = resolveStandardPdfLayout(ctx);
    drawStandardAutoTable(ctx, autoTableFn, {
      title: 'Bloqueios antes da liberação',
      head: [['Pendência', 'Ação requerida']],
      body: readiness.blockers.map((blocker) => [
        blocker.issue,
        blocker.action,
      ]),
      semanticColumns: false,
      overrides: {
        tableWidth: contentWidth,
        styles: { fontSize: 7.6, cellPadding: 2.1 },
        columnStyles: {
          0: { cellWidth: contentWidth * 0.36 },
          1: { cellWidth: contentWidth * 0.64 },
        },
      },
    });
  }
}

function renderCategoriesGrid(ctx: StandardPdfContext, pt: PtPdfSource): void {
  const fields: Array<[string, boolean | undefined]> = [
    ['Trabalho em altura', pt.trabalho_altura],
    ['Espaço confinado', pt.espaco_confinado],
    ['Trabalho a quente', pt.trabalho_quente],
    ['Eletricidade', pt.eletricidade],
    ['Escavação', pt.escavacao],
  ];
  drawStandardMetadataGrid(
    ctx,
    'Categorias de trabalho autorizadas',
    fields.map(([label, enabled]) => ({
      label,
      value: enabled ? 'Sim' : 'Não',
    })),
    3,
  );
}

function renderRiskAndCategorySections(
  ctx: StandardPdfContext,
  pt: PtPdfSource,
): void {
  const aprReference = cleanWinAnsi(pt.apr?.numero || pt.apr_id);
  const riskInitial =
    typeof pt.initial_risk === 'string'
      ? formatPtResidualRiskLabel(pt.initial_risk)
      : (pt.initial_risk ?? '-');

  drawStandardMetadataGrid(
    ctx,
    'Risco, APR e controles',
    [
      { label: 'APR vinculada', value: aprReference },
      { label: 'Executantes', value: pt.executantes?.length || 0 },
      { label: 'Risco inicial', value: riskInitial },
      {
        label: 'Risco residual',
        value: formatPtResidualRiskLabel(pt.residual_risk),
      },
      { label: 'Probabilidade', value: pt.probability ?? '-' },
      { label: 'Severidade', value: pt.severity ?? '-' },
      { label: 'Exposição', value: pt.exposure ?? '-' },
      {
        label: 'Evidência de controle',
        value: pt.control_evidence ? 'Registrada' : 'Não registrada',
      },
    ],
    2,
  );

  if (pt.control_description) {
    drawStandardNarrativeSection(
      ctx,
      'Controles críticos e condições de liberação',
      pt.control_description,
    );
  }

  renderCategoriesGrid(ctx, pt);
}

export async function drawPtBlueprint(
  ctx: StandardPdfContext,
  autoTableFn: AutoTableFn,
  pt: PtPdfSource,
  signatures: PtPdfSignatureInput[],
  code: string,
  validationUrl: string,
  options?: PtBlueprintOptions,
): Promise<void> {
  const visibleChecklistGroups = resolveVisibleChecklistGroups(pt);
  const checklistTotal = visibleChecklistGroups.reduce(
    (total, group) => total + (group.items?.length || 0),
    0,
  );
  const readiness = buildReadinessSummary(
    pt,
    visibleChecklistGroups,
    signatures,
  );

  renderIdentificationAndReadinessSections(
    ctx,
    autoTableFn,
    pt,
    readiness,
    checklistTotal,
  );
  renderRiskAndCategorySections(ctx, pt);
  renderEmergencySection(ctx, pt);
  drawStandardNarrativeSection(
    ctx,
    'Escopo da atividade autorizada',
    pt.descricao,
  );
  renderRapidRiskAndRecommendations(ctx, autoTableFn, pt);

  drawStandardParticipantTable(
    ctx,
    autoTableFn,
    `Equipe executante (${pt.executantes?.length || 0})`,
    (pt.executantes || []).map((executor) => ({
      name: executor.nome,
      role: executor.funcao,
    })),
  );

  renderChecklistGroups(ctx, autoTableFn, visibleChecklistGroups);
  renderAtmosphericSection(ctx, autoTableFn, pt, readiness.monitoringLabel);

  const evidencePhotos = pt.fotos_evidencia ?? [];
  if (evidencePhotos.length) {
    await drawStandardEvidenceGallery(ctx, {
      title: 'Evidências fotográficas da área',
      items: evidencePhotos.map((photo) => ({
        title: PT_EVIDENCE_FASE_LABELS[photo.fase] ?? photo.fase,
        description: photo.legenda,
        meta: photo.uploaded_at
          ? formatPtDateTime(photo.uploaded_at)
          : undefined,
      })),
      resolveImageDataUrl: options?.resolveEvidencePhotoDataUrl
        ? (_item, index) => options.resolveEvidencePhotoDataUrl!(index)
        : undefined,
    });
  }

  renderClosureAndAuditSections(ctx, pt);

  await drawStandardClosingBlock(ctx, {
    signatures: mapSignatureEntries(signatures),
    code,
    hash: options?.finalPdfHash ?? undefined,
    validationUrl,
    title: 'Autenticidade e assinaturas',
    subtitle: 'Confira esta PT pelo QR Code ou pelo link.',
    isDraft: Boolean(ctx.isDraft),
  });
}

function createPtDoc(options?: OfficialPtPdfOptions): jsPDF {
  if (options?.docFactory) {
    return options.docFactory();
  }
  return new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });
}

function resolveOfficialPtParams(
  pt: PtPdfSource,
  options?: OfficialPtPdfOptions,
) {
  const isDraft = options?.isDraft === true;
  const headerCode = options?.code?.trim() || buildPtDocumentCode(pt);
  const validationCode = options?.validationCode?.trim() || headerCode;
  const validationUrl = isDraft
    ? ''
    : String(options?.validationUrl ?? '').trim();

  if (!isDraft && !validationUrl) {
    throw new Error(
      'URL de validação pública obrigatória para gerar o PDF oficial da PT.',
    );
  }

  const companyName =
    resolveCompanyNameWithoutCnpj(pt.company?.razao_social, pt.company?.cnpj) ||
    'Empresa';

  return {
    isDraft,
    headerCode,
    validationCode,
    validationUrl,
    companyName,
    finalPdfHash: isDraft
      ? null
      : (options?.finalPdfHash ?? pt.final_pdf_hash_sha256 ?? null),
  };
}

export async function generateOfficialPtPdf(
  pt: PtPdfSource,
  signatures: PtPdfSignatureInput[],
  options?: OfficialPtPdfOptions,
): Promise<{ buffer: Buffer; filename: string }> {
  const resolved = resolveOfficialPtParams(pt, options);
  const doc = createPtDoc(options);
  options?.onDocCreated?.(doc);
  applyStandardWinAnsiFallback(doc);

  const ctx = createStandardPdfContext(doc, PT_PDF_LAYOUT);
  ctx.isDraft = resolved.isDraft;
  const ctxLayout = resolveStandardPdfLayout(ctx);

  const headerOptions: StandardHeaderOptions = {
    title: 'PERMISSÃO DE TRABALHO',
    code: resolved.headerCode,
    isDocumentNumber: true,
    date: formatPtDateTime(pt.data_hora_inicio),
    status: cleanWinAnsi(pt.status),
    version: '1',
    companyName: resolved.companyName,
    logoBase64: options?.logoDataUrl ?? null,
    isDraft: ctx.isDraft,
    margin: ctxLayout.margin,
    contentWidth: ctxLayout.contentWidth,
    variant: 'pt',
  };
  ctx.y = applyStandardInstitutionalHeader(ctx, headerOptions);

  await drawPtBlueprint(
    ctx,
    autoTable,
    pt,
    signatures,
    resolved.validationCode,
    resolved.validationUrl,
    {
      resolveEvidencePhotoDataUrl: options?.resolveEvidencePhotoDataUrl,
      finalPdfHash: resolved.finalPdfHash,
    },
  );

  applyStandardHeadersAndFooters(ctx, headerOptions, {
    code: resolved.validationCode,
    generatedAt: formatPtDateTime(options?.generatedAt ?? new Date()),
    isDraft: ctx.isDraft,
    skipHeader: true,
    drawWatermark: ctx.isDraft,
  });

  const filename = buildPtPdfFilename(
    cleanWinAnsi(pt.numero || resolved.headerCode),
    pt.data_hora_inicio,
  );
  const buffer = Buffer.from(doc.output('arraybuffer'));
  return { buffer, filename };
}
